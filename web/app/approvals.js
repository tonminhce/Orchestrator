// ================= Needs review =================
function waitingNodeId(run){return run.status==='queued'?undefined:Object.keys(run.nodes||{}).find(id=>run.nodes[id]?.status==='waiting_approval')}
function turnsExhausted(nr){
  if(nr?.recoveryState)return nr.recoveryState==='retry_decision_required';
  return /max turns|turns exhausted|retry this step/i.test(`${nr?.error||''} ${nr?.activity||''}`);
}
function humanContextFieldHTML(question=false){
  const label=question?'Your answer (optional)':'Notes for the next steps (optional)';
  const placeholder=question?'Answer the items above and include any constraints or acceptance criteria':'Example: add the performance data before continuing';
  return `<label class="human-context-field"><span class="human-context-label" data-i18n-data>${escapeHTML(label)}</span><textarea data-human-context rows="3" data-i18n-data-attrs="placeholder" placeholder="${escapeHTML(placeholder)}"></textarea></label>`;
}
function readHumanContext(fromEl){
  const root=fromEl?.closest?.('[data-human-context-root], .approval-callout, .ap-card, .issue-outcome, .node-inspector, .human-decision');
  return String(root?.querySelector?.('[data-human-context]')?.value||'').trim();
}
function withHumanContext(payload){
  const context=String(payload?.context||'').trim();
  if(!context)return payload;
  const reason=String(payload.reason||'').trim();
  return {...payload, context, reason:reason?`${reason}\n\nHuman-supplied context:\n${context}`:context};
}
function reworkTarget(node,nodes,workflow){
  const id=String(node?.rejectTo||'').trim();
  if(!id)return null;
  return {id,name:workflowStepDisplayName(workflow,(nodes||[]).find(n=>n.id===id))||id};
}
function queuedRunActionBlocked(runId){if(cachedRun(runId)?.status!=='queued')return false;toast('This run is queued — cancel the queue first','err');return true}
function waitingActionButtons(runId,nodeId,nr,node,nodes,run=cachedRun(runId),small=true){
  if(!runAcceptsApproval(run)||nr?.status!=='waiting_approval'||runRecoveryKind(nr))return '';
  const size=small?' small':'';
  if(turnsExhausted(nr))return `<button class="button primary${size}" data-retry-node="${escapeHTML(runId)}" data-node="${escapeHTML(nodeId)}">Retry this step</button><button class="button danger-outline${size}" data-decline-retry="${escapeHTML(runId)}" data-node="${escapeHTML(nodeId)}">Don't retry</button>`;
  const target=reworkTarget(node,nodes,run?.workflowSnapshot);
  const rework=target?`<button class="button ghost${size}" data-reject="${escapeHTML(runId)}" data-node="${escapeHTML(nodeId)}" data-target="${escapeHTML(target.id)}" data-target-name="${escapeHTML(target.name)}" data-i18n-data>${('Send back to “'+escapeHTML(target.name)+'” and rerun downstream')}</button>`:'';
  const retryLabel=isScriptWorkflowNode(node)?"Retry the current node":"Add context and rerun this step";
  return `<button class="button primary${size}" data-approve="${escapeHTML(runId)}" data-node="${escapeHTML(nodeId)}">Approve and continue</button><button class="button ghost${size}" data-retry-node="${escapeHTML(runId)}" data-node="${escapeHTML(nodeId)}">${retryLabel}</button>${rework}`;
}
// approvalWaitReason explains why a human gate paused: which upstream steps are done and ready for review,
// which downstream step continues after approval, where rejection sends work back, and the node's approval instructions.
// Mirrors internal/domain/approval_reason.go and chatbot/src/runs.js. User data (LOOP name, step names, instructions)
// is embedded directly and marked data-i18n-data so fragment translation does not mangle it.
function approvalWaitReason(run,nodeId){
  const wf=run?.workflowSnapshot||{},nodes=wf.nodes||[],edges=wf.edges||[];
  const index=nodes.findIndex(n=>n.id===nodeId);
  if(index<0)return '';
  const node=nodes[index],label=id=>workflowStepDisplayName(wf,nodes.find(n=>n.id===id))||id;
  let up=edges.filter(e=>e.target===nodeId&&e.source).map(e=>e.source);
  let down=edges.filter(e=>e.source===nodeId&&e.target).map(e=>e.target);
  if(!edges.length){up=index>0?[nodes[index-1].id]:[];down=index+1<nodes.length?[nodes[index+1].id]:[]}
  up=up.filter(id=>run?.nodes?.[id]?.status==='succeeded');
  const wfName=String(wf.name?workflowDisplayName(wf):'').trim(),instructions=String(node.taskPrompt||'').trim();
  const enName=id=>`“${label(id)}”`;
  let en=`${wfName?`The LOOP “${wfName}”`:'This LOOP'} has a human approval gate at this step`;
  en+=up.length?`: ${up.map(enName).join(', ')} ${up.length>1?'are':'is'} done, and a member with access needs to check the results and approve`:', and a member with access needs to approve';
  en+=down.length?`. Approving continues to ${down.map(enName).join(', ')}`:'. Approving ends the run';
  if(node.rejectTo)en+=`; if it does not pass, send it back to ${enName(node.rejectTo)} to redo`;
  en+='.';
  if(instructions)en+=` Approval requirements: ${instructions}`;
  return en;
}
function approvalArtifactLinksHTML(run,node) {
  if (!node?.id || !run?.artifacts?.length) return '';
  const snapshot = run.workflowSnapshot || {};
  const incoming = new Map();
  for (const edge of snapshot.edges || []) {
    if (!incoming.has(edge.target)) incoming.set(edge.target, []);
    incoming.get(edge.target).push(edge.source);
  }
  const upstream = new Set([node.id]);
  for (const id of upstream) {
    for (const source of incoming.get(id) || []) upstream.add(source);
  }
  // Old linear snapshots may omit edges. The immediately preceding step is
  // also used by the approval explanation for those snapshots.
  if (!incoming.size) {
    const steps = snapshot.nodes || [];
    const index = steps.findIndex(step => step.id === node.id);
    if (index > 0) upstream.add(steps[index-1].id);
  }
  const links = run.artifacts.filter(artifact => {
    if (!upstream.has(artifact.nodeId)||artifact.stale||isRunRetrospectiveArtifact(artifact)) return false;
    const step = run.nodes?.[artifact.nodeId];
    return (artifact.nodeId === node.id || step?.status === 'succeeded') &&
      (!step?.attempt || !artifact.attempt || step.attempt === artifact.attempt);
  });
  if (!links.length) return '';
  return `<div class="callout-section"><strong class="callout-label">Deliverables for review</strong><div class="approval-artifacts">
    ${links.map(artifact => `<button type="button" class="button ghost small" data-review-run="${escapeHTML(run.id)}" data-review-artifact="${escapeHTML(artifact.id)}" title="${escapeHTML(artifact.path||artifact.name)}">${huiIcon('doc')}<span data-i18n-data>${escapeHTML(artifactDeliveryName(artifact))}</span></button>`).join('')}
  </div></div>`;
}
function approvalReviewLinksHTML(run,node){
  const artifacts=approvalArtifactLinksHTML(run,node);
  const hasRepositories=(run?.repositories||[]).length||run?.repository?.repositoryId||run?.repository?.name;
  const diff=hasRepositories?`<button type="button" class="button ghost small" data-review-diff="${escapeHTML(run.id)}" data-i18n-data>${huiIcon('doc')}${'Review committed code changes'}</button>`:'';
  return artifacts||diff?`<div class="approval-review-links">${artifacts}${diff}</div>`:'';
}
function bindReviewArtifactActions(root,run) {
  root.querySelectorAll('[data-review-diff]').forEach(button=>{
    button.onclick=()=>previewReviewDiff(button.dataset.reviewDiff,button);
  });
  root.querySelectorAll('[data-review-artifact]').forEach(button => {
    button.onclick = async () => {
      const {reviewRun,reviewArtifact} = button.dataset;
      let current = [run,cachedRun(reviewRun),...(state.approvalItems || [])].find(item =>
        item?.id === reviewRun && item.artifacts?.some(artifact => artifact.id === reviewArtifact));
      try {
        if (!current) current = await api(`/api/runs/${encodeURIComponent(reviewRun)}`,{silent:true});
        if (!current?.artifacts?.some(artifact => artifact.id === reviewArtifact)) throw new Error("The artifacts have changed. Refresh and try again.");
        await previewArtifact(current,reviewArtifact,button);
      } catch(error) { toast(error.message,'err'); }
    };
  });
}
function humanGateSectionsHTML(nr){
  const gate=nr?.gateResult;
  const sections=[];
  const reason=String(gate?.reason||nr?.error||nr?.feedback||'').trim();
  if(reason&&reason!==String(gate?.summary||'').trim()){
    const label=gate?.reason?'Agent assessment':'Execution details';
    sections.push(`<div class="callout-section"><strong class="callout-label" data-i18n-data>${label}</strong><p class="callout-text" data-i18n-data>${escapeHTML(reason)}</p></div>`);
  }
  const findings=(gate?.findings||[]).filter(f=>String(f.evidence||'').trim());
  if(findings.length){
    const items=findings.map(f=>`<li><b>${escapeHTML(f.title||'Item to review')}</b><p>${escapeHTML(f.evidence)}</p></li>`).join('');
    sections.push(`<div class="callout-section"><strong class="callout-label" data-i18n-data>${'Evidence by item'}</strong><ul class="callout-findings" data-i18n-data>${items}</ul></div>`);
  }
  return sections.length?`<details class="approval-evidence"><summary data-i18n-data>${'Review the evidence'}</summary><div class="approval-evidence-content">${sections.join('')}</div></details>`:'';
}
function clarificationEvidenceHTML(run,kind='approval'){
  const clarification=run?.executionContext?.clarificationInput;
  const label=clarification?.status==='included'&&clarification.source==='conversation'
    ?'This run included the clarification agreed in the conversation'
    :{
    included:'This run included the clarification summary',
    not_ready:'Clarification was unfinished when dispatched',
    missing:'No clarification summary was available for this run'
  }[clarification?.status];
  if(!label)return '';
  const cls=kind==='run'?'run-meta-chip run-clarification-evidence':'approval-clarification';
  return `<span class="${cls}" data-i18n-data>${label}${clarification.revision?` · <code>${escapeHTML(clarification.revision)}</code>`:''}</span>`;
}
function approvalQuestionHTML(nr,run,node){
  const gate=nr?.gateResult;
  const requested=String(gate?.actionRequired||'').trim();
  const exhausted=turnsExhausted(nr);
  const question=exhausted?'Retry this step?':requested;
  const summary=String(gate?.summary||'').trim();
  const items=(gate?.findings||[]).map(f=>String(f.title||'').trim()).filter(Boolean);
  const why=!question&&!summary&&!items.length&&node?.type==='approval'?approvalWaitReason(run,node.id):'';
  return `<div class="approval-question">
    ${question?`<b data-i18n-data>${'Your decision is needed'}</b><p data-i18n-data>${escapeHTML(question)}</p>`:''}
    ${summary&&summary!==question?`<div class="approval-summary"><b data-i18n-data>${'Result summary'}</b><p data-i18n-data>${escapeHTML(summary)}</p></div>`:''}
    ${items.length?`<div><b data-i18n-data>${'Items to answer'}</b><ul class="callout-findings" data-i18n-data>${items.map(item=>`<li>${escapeHTML(item)}</li>`).join('')}</ul></div>`:''}
    ${why?`<div class="callout-section"><strong class="callout-label" data-i18n-data>${'Why approval is needed'}</strong><p class="callout-text" data-i18n-data>${escapeHTML(why)}</p></div>`:''}
    ${!question&&!summary&&!items.length&&!why?`<p data-i18n-data>${'Review the deliverables and evidence before deciding how to continue.'}</p>`:''}
    ${clarificationEvidenceHTML(run)}
  </div>`;
}
function approvalActionScopeHTML(nr,node){
  const note=turnsExhausted(nr)
    ? 'Retry runs this step again. Declining marks it as failed.'
    : isScriptWorkflowNode(node)
      ? 'Approving continues the workflow. Retrying runs the current script again.'
      : 'Approving continues the workflow. Retrying includes your answer and runs the current step again.';
  return `<p class="approval-action-scope" data-i18n-data>${note}</p>`;
}
// The server rejects write actions from readers; hide the controls so a
// viewer does not have to click through a 403 to find out. Mirrors
// runWriteGuard/projectMemberWrites: the run's project is its execution
// context project, else its requirement's project; runs without a project,
// projects this client cannot see, and projects with neither an owner nor
// members are writable by any signed-in user.
function runWriteProjectId(run){
  const ctx=run?.executionContext||{};
  const own=String(ctx.projectId||'').trim();
  if(own)return own;
  const issue=ctx.issueId?(state.data?.issues||[]).find(i=>i.id===ctx.issueId):null;
  return String(issue?.projectId||'').trim();
}
function runDecisionBlock(run){
  if(!state.authRequired)return '';
  const user=state.currentUser;
  if(!user)return '';
  if(user.isGuest)return 'guest';
  if(user.isPlatformAdmin)return '';
  const projectId=runWriteProjectId(run);
  if(!projectId)return '';
  const project=(state.data?.projects||[]).find(p=>p.id===projectId);
  if(!project||(!Number(project.ownerId)&&!(project.members||[]).length))return '';
  const uid=Number(user.id);
  if(uid>0&&Number(project.ownerId)===uid)return '';
  const member=(project.members||[]).find(m=>Number(m.userId)===uid);
  if(!member)return 'outsider';
  return String(member.role||'').trim().toLowerCase()==='viewer'?'viewer':'';
}
function canDecideRun(run){return !runDecisionBlock(run)}
function runReadOnlyHTML(run){
  const text={
    guest:'Sign in to approve or cancel this run.',
    outsider:'You are not a member of this project, so you cannot approve or cancel this run.',
    viewer:'You are a read-only member of this project, so you cannot approve or cancel this run.',
  }[runDecisionBlock(run)]||'';
  return `<div class="human-decision"><div class="human-gate-brief"><div class="callout-section"><strong class="callout-label">Read-only</strong><p class="callout-text" data-i18n-data>${text}</p></div></div></div>`;
}
// Waiting starts when the gate asked a human, not when the run started.
function waitingSince(run,nodeId){
  const event=(run?.events||[]).findLast(e=>['gate.waiting','approval.waiting','agent.turns.exhausted','agent.loop.exhausted','node.paused'].includes(e.type)&&(!nodeId||e.nodeId===nodeId)&&Date.parse(e.timestamp)>0);
  if(event)return event.timestamp;
  const node=run?.nodes?.[nodeId];
  return [node?.finishedAt,run?.updatedAt,node?.startedAt,run?.createdAt].find(at=>Date.parse(at)>0)||'';
}
function waitingForText(run,nodeId){
  const since=Date.parse(waitingSince(run,nodeId));
  if(!(since>0))return 'Waiting start time unavailable';
  const seconds=Math.max(0,Math.floor((Date.now()-since)/1000));
  if(seconds<60)return 'Just started waiting';
  const plural=(n,one,many)=>`${n} ${n===1?one:many}`;
  if(seconds<3600){const n=Math.floor(seconds/60);return `Waiting ${n} min`}
  if(seconds<86400){const n=Math.floor(seconds/3600);return `Waiting ${plural(n,'hour','hours')}`}
  const n=Math.floor(seconds/86400);
  return `Waiting ${plural(n,'day','days')}`;
}
// "Stuck at" / "Paused at" is followed by a user-defined LOOP step name: mark the span data-i18n-data so fragment translation does not rewrite the step name.
function approvalStepMetaHTML(paused,stepName){
  const name=escapeHTML(stepName||'Approval');
  return `<span data-i18n-data>${paused?`Paused at “${name}”`:`Stuck at “${name}”`}</span>`;
}
const APPROVAL_REMINDER_DELAY_MS=60*60*1000;
function approvalOverdue(run,nodeId=waitingNodeId(run)){
  const start=Date.parse(waitingSince(run,nodeId));
  return Boolean(nodeId)&&!run.pauseRequested&&start>0&&Date.now()-start>=APPROVAL_REMINDER_DELAY_MS;
}

function approvalReminderPreferenceKey(){
  const user=state.currentUser;
  return user?.id&&!user.isGuest?`agentflow.approvalReminders.v1.${user.id}`:'';
}
function approvalRemindersEnabled(key=approvalReminderPreferenceKey()){
  try{return Boolean(key&&localStorage.getItem(key)==='on'&&window.Notification?.permission==='granted')}
  catch{return false}
}
let approvalReminderInFlight=false;
async function checkApprovalReminders(){
  const key=approvalReminderPreferenceKey();
  if(!approvalRemindersEnabled(key)||approvalReminderInFlight)return;
  approvalReminderInFlight=true;
  try{
    const runs=await api('/api/runs?responsible=me',{silent:true});
    if(key!==approvalReminderPreferenceKey()||!approvalRemindersEnabled(key))return;
    const seen=new Map(JSON.parse(localStorage.getItem(key+'.seen')||'[]'));
    const waiting=new Map();
    let newlyPending=0,overdue=0;
    for(const run of runs||[]){
      const nodeId=waitingNodeId(run);
      if(run.status!=='waiting'||run.kind==='workspace'||run.workflowSnapshot?.collaborationMode==='group'||
        run.workflowId==='scheduled-baseline-align'||Number(run.executionContext?.responsibleUserId)!==Number(state.currentUser.id)||
        !nodeId||run.pauseRequested||!canDecideRun(run))continue;
      const node=run.nodes[nodeId];
      const marker=JSON.stringify([run.id,nodeId,node.attempt,node.reworkCount]);
      const late=approvalOverdue(run,nodeId);
      if(late&&seen.get(marker)!=='overdue')overdue++;
      if(!late&&!seen.has(marker))newlyPending++;
      waiting.set(marker,late||seen.get(marker)==='overdue'?'overdue':'pending');
    }
    if(newlyPending||overdue){
      const lines=[
        newlyPending?`${newlyPending} runs need your decision.`:'',
        overdue?`${overdue} runs have been waiting for at least an hour.`:'',
      ];
      const notification=new window.Notification('LOOP awaiting approval',{body:lines.filter(Boolean).join(' '),tag:key});
      notification.onclick=()=>{
        window.focus();
        switchView('approvals');
        notification.close();
      };
    }
    localStorage.setItem(key+'.seen',JSON.stringify([...waiting]));
  }catch{}finally{approvalReminderInFlight=false}
}
function paintApprovalReminderButton(){
  const button=$('#approvalReminderToggle');
  if(!button)return;
  let channel=$('#approvalChannelSetup');
  if(!channel){
    channel=document.createElement('button');
    channel.id='approvalChannelSetup';
    channel.type='button';
    channel.className='button ghost';
    channel.setAttribute('data-i18n-data','');
    channel.setAttribute('data-i18n-data-attrs','title');
    channel.onclick=()=>switchView('bots');
    button.after(channel);
  }
  channel.hidden=!approvalReminderPreferenceKey();
  channel.textContent='Set up channel reminders';
  channel.title='Select a Bot with a linked chat for the LOOP. If the step is still waiting after one hour, the chat gets another reminder even with this page closed.';
  button.hidden=typeof window.Notification?.requestPermission!=='function'||!approvalReminderPreferenceKey();
  if(button.hidden)return;
  const enabled=approvalRemindersEnabled();
  button.textContent=enabled?'Turn off browser reminders':'Enable browser reminders';
  button.title='While this page is open, get notified of assigned approvals and reminded after one hour.';
  button.setAttribute('aria-pressed',String(enabled));
}
function bindApprovalReminders(){
  const button=$('#approvalReminderToggle');
  if(!button||typeof window.Notification?.requestPermission!=='function'||button.dataset.bound)return;
  button.dataset.bound='true';
  button.onclick=async()=>{
    const key=approvalReminderPreferenceKey();
    if(!key)return;
    try{
      if(approvalRemindersEnabled(key)){
        localStorage.removeItem(key);
        paintApprovalReminderButton();
        return;
      }
      if(await window.Notification.requestPermission()!=='granted'){
        toast('Allow notifications in your browser’s site permissions.');
        return;
      }
      if(key!==approvalReminderPreferenceKey())return;
      localStorage.setItem(key,'on');
      paintApprovalReminderButton();
      void checkApprovalReminders();
    }catch{
      toast('Could not save the browser reminder preference.','err');
    }
  };
  window.addEventListener('focus',()=>void checkApprovalReminders());
  setInterval(()=>void checkApprovalReminders(),60000);
}
function humanDecisionPanelHTML(runId,nodeId,nr,node,nodes,run=cachedRun(runId)){
  if(run?.status==='queued')return '';
  if(run&&!run.pauseRequested&&runRecoveryKind(nr))return failedNodeRecoveryCalloutHTML(runId,node||{id:nodeId},nr,{run});
  const field=isScriptWorkflowNode(node)?'':humanContextFieldHTML(nr?.gateResult?.actionRequired||nr?.gateResult?.findings?.length||node?.taskPrompt);
  const buttons=waitingActionButtons(runId,nodeId,nr,node,nodes,run);
  const actions=canDecideRun(run)?(buttons?`${field}<div class="ap-buttons">${buttons}</div>${approvalActionScopeHTML(nr,node)}`:''):runReadOnlyHTML(run);
  return `<div class="human-decision" data-human-context-root>${approvalQuestionHTML(nr,run,node)}${approvalReviewLinksHTML(run,node)}${actions}${humanGateSectionsHTML(nr)}</div>`;
}
function failedNodeId(run){
  const nodes=run?.workflowSnapshot?.nodes||[];
  for(const n of nodes){if(run?.nodes?.[n.id]?.status==='failed')return n.id}
  for(const [id,nr] of Object.entries(run?.nodes||{})){if(nr?.status==='failed')return id}
  return '';
}
function isScriptWorkflowNode(node){return node?.type==='script'||node?.type==='command'}
function cachedRun(runId){
  const id=String(runId||'');
  const candidates=[state.activeRun,state.issueDetailData?.run,(state.data.runs||[]).find(r=>r.id===id)].filter(r=>r?.id===id);
  return candidates.find(r=>r?.workflowSnapshot?.nodes?.length)||candidates[0]||null;
}
function failedNodeDef(run){
  const id=failedNodeId(run);
  if(!id)return null;
  return (run?.workflowSnapshot?.nodes||[]).find(n=>n.id===id)||(state.data.workflows||[]).find(w=>w.id===run?.workflowId)?.nodes?.find(n=>n.id===id)||null;
}
function runRetryNeedsContext(run){
  if(!run||run.status==='cancelled')return false;
  const node=failedNodeDef(run);
  if(node)return !isScriptWorkflowNode(node);
  const nodes=(run?.workflowSnapshot?.nodes||[]).length?(run.workflowSnapshot.nodes):((state.data.workflows||[]).find(w=>w.id===run?.workflowId)?.nodes||[]);
  if(nodes.length&&nodes.every(isScriptWorkflowNode))return false;
  return true;
}
function nodeHasRoutingEdges(run,node){
  const edges=run?.workflowSnapshot?.edges||[];
  return edges.some(edge=>edge.source===node?.id&&edge.condition);
}
function nodeNeedsRoutingDecision(run,node){
  return nodeHasRoutingEdges(run,node)&&!run?.nodes?.[node?.id]?.routeDecision;
}
function canRecoverScript(run,node){
  const result=run?.nodes?.[node?.id];
  const failed=run?.status==='failed'&&result?.status==='failed';
  const paused=run?.status==='waiting'&&run.pauseRequested&&result?.status==='waiting_approval';
  return (failed||paused)&&!run.cancelRequested&&isScriptWorkflowNode(node)&&!nodeNeedsRoutingDecision(run,node)&&canDecideRun(run);
}
function advancedScriptRecoveryHTML(run,node){
  if(!canRecoverScript(run,node))return '';
  const label=run.pauseRequested?'Skip paused script':'Skip failed script';
  return `<details class="run-advanced-recovery"><summary data-i18n-data>${'Advanced recovery'}</summary><p data-i18n-data>${'Use this only after independently verifying the script’s required results. The override is recorded and downstream steps continue immediately.'}</p><button type="button" class="button danger-outline small" data-pass-node="${escapeHTML(run.id)}" data-node="${escapeHTML(node.id)}" data-i18n-data>${label}</button></details>`;
}
function runAcceptsApproval(run){
  return !run||(['running','waiting'].includes(run.status)&&!run.pauseRequested&&!run.cancelRequested);
}
function runRecoveryKind(result){
  if(!['waiting_approval','failed'].includes(result?.status))return '';
  if(result.recoveryState)return ['missing_node_result','repository_snapshot_mismatch'].includes(result.recoveryState)?result.recoveryState:'';
  if(result.failureKind)return result.failureKind;
  const detail=String(result.error||'');
  if(/origin differs from the frozen clone url/i.test(detail))return 'repository_snapshot_mismatch';
  if(!result.gateResult&&/(?:clear |^)submit_gate_result|without a terminal result/i.test(detail))return 'missing_node_result';
  return '';
}
function runRecoveryGuidance(result){
  switch(runRecoveryKind(result)){
    case 'missing_node_result':
      return {
        reason:'The executor exited before submitting a result that this step could verify.',
        next:'Check this attempt’s deliverables and Worker logs, then retry the step. If it happens again, check the role and gate configuration.'
      };
    case 'repository_snapshot_mismatch':
      return {
        reason:'The repository in the workspace points to a different remote than the address saved when this run started.',
        next:'If the project changed repositories or remotes, start a new run with the current binding. Retrying or updating the LOOP definition keeps the repository saved with this run. If the binding is still correct, repair the workspace before retrying this run.',
        newRun:true
      };
    default:
      return null;
  }
}
function failureDiagnosticsHTML(reason){
  return reason?`<details class="run-failure-diagnostics"><summary data-i18n-data>${'Technical diagnostics'}</summary><pre class="callout-error-pre" data-i18n-data>${escapeHTML(reason)}</pre></details>`:'';
}
function restartWithCurrentConfigButtonHTML(run){
  const issueId=run.executionContext?.issueId||issueIdForRun(run.id);
  const inIssue=issueId&&state.drawerOpen&&state.issueDetailData?.issue?.id===issueId;
  const text=issueId?(inIssue?'Dispatch again with current settings':'Open requirement and dispatch again'):'Start a new run with current settings';
  return `<button type="button" class="button primary small" data-run-recovery-new="${escapeHTML(run.id)}" data-i18n-data>${text}</button>`;
}
function restartWithCurrentConfig(runId){
  const run=cachedRun(runId);
  if(!run)return toast('Refresh the run details and try again','err');
  const issueId=run.executionContext?.issueId||issueIdForRun(run.id);
  if(issueId){
    if(state.drawerOpen&&state.issueDetailData?.issue?.id===issueId)return triggerIssue(issueId);
    return openIssueDetail(issueId,'sop');
  }
  const projectId=run.executionContext?.projectId||state.projectFilter||'';
  if(!runnableWorkflowOptions().some(workflow=>workflow.id===run.workflowId))return toast('The original LOOP is unavailable in this project. Choose an available workflow first.','err');
  return openRunModal(run.workflowId,{projectId});
}
function failedResumePanelHTML(run){
  const runId=run?.id||run;
  const node=run&&typeof run==='object'?failedNodeDef(run):null;
  const result=run?.nodes?.[node?.id];
  if(runRecoveryKind(result))return failedNodeRecoveryCalloutHTML(runId,node,result,{run});
  // Keep the label one whole string so text-node translation/concatenation never produces "retryFailed step".
  const retry=isScriptWorkflowNode(node)?"Retry failed step":"Add context and retry failed step";
  const field=isScriptWorkflowNode(node)?'':humanContextFieldHTML();
  return `<div class="human-decision" data-human-context-root>${field}<div class="ap-buttons"><button type="button" class="button primary small" data-resume-run="${escapeHTML(runId)}">${retry}</button></div></div>`;
}
function failedNodeRecoveryCalloutHTML(runId,node,nr,{run=cachedRun(runId),advanced=false}={}){
  const nodeTitle=escapeHTML(workflowStepDisplayName(run?.workflowSnapshot,node)||'Current step');
  const gate=nr?.gateResult;
  const recovery=runRecoveryGuidance(nr);
  const sections=[];
  if(recovery){
    sections.push(`<div class="callout-section"><strong class="callout-label" data-i18n-data>${'Failure cause'}</strong><p class="callout-text" data-i18n-data>${recovery.reason}</p></div><p class="callout-hint" data-i18n-data>${recovery.next}</p>`);
  }else if(gate){
    const agentOwnsFailure=gate.decision==='fail'||gate.decision==='rework';
    const reason=agentOwnsFailure?(gate.reason||nr?.error||"Not provided"):(nr?.error||"Not provided");
    sections.push(`<div class="callout-section"><strong class="callout-label">Failure reason</strong><p class="callout-text">${escapeHTML(reason)}</p>${credentialActionHTML(reason)}</div>`);
    if(!agentOwnsFailure){
      const terminalNote=gate.decision==='pass'?'pass: Agent considered the task complete, but the node’s objective verification failed':('Agent submitted '+escapeHTML(gate.decision||"Unknown final state")+', and the step subsequently failed');
      sections.push(`<div class="callout-section"><strong class="callout-label">Agent final state</strong><p class="callout-text">${terminalNote}</p></div>`);
    }
    if(gate.summary){
      sections.push(`<div class="callout-section"><strong class="callout-label">Summary</strong><p class="callout-text">${escapeHTML(gate.summary)}</p></div>`);
    }
    if(gate.findings&&gate.findings.length){
      const items=gate.findings.map(f=>`<li><b>${escapeHTML(f.title||"Failed checks")}</b>${f.evidence?`<p>${escapeHTML(f.evidence)}</p>`:''}</li>`).join('');
      sections.push(`<div class="callout-section"><strong class="callout-label">Failure evidence</strong><ul class="callout-findings">${items}</ul></div>`);
    }
  }else if(nr?.error){
    sections.push(`<div class="callout-section"><strong class="callout-label">Failure reason</strong><p class="callout-text" data-i18n-data>${escapeHTML(String(nr.error).split(/\r?\n/)[0])}</p>${credentialActionHTML(nr.error)}</div>`);
  }
  const isScript=isScriptWorkflowNode(node),waiting=nr?.status==='waiting_approval';
  if(!recovery){
    const hint=nodeNeedsRoutingDecision(run,node)?'This step selects a downstream branch. Retry it to generate a valid route.'
      :'Retry starts with this step and keeps completed upstream steps.';
    sections.push(`<p class="callout-hint" data-i18n-data>${hint}</p>`);
  }
  const field=isScript?'':humanContextFieldHTML();
  const retryAction=`data-retry-node="${escapeHTML(runId)}" data-node="${escapeHTML(node?.id||'')}"`;
  const retryLabel=recovery?.newRun?'Retry this run after repair':'Retry this step';
  const retry=`<button type="button" class="button ${recovery?.newRun?'ghost':'primary'} small" ${retryAction} data-i18n-data>${retryLabel}</button>`;
  const issue=(state.data.issues||[]).find(item=>item.id===(run?.executionContext?.issueId||issueIdForRun(runId)));
  const allowed=canDecideRun(run)&&!run?.cancelRequested&&!issueExecutionBlocked(issue);
  const actions=allowed?`${field}<div class="ap-buttons">${recovery?.newRun&&run?restartWithCurrentConfigButtonHTML(run):''}${retry}</div>${advanced?advancedScriptRecoveryHTML(run,node):''}`:'';
  return `<div class="approval-callout failed" data-human-context-root><div class="callout-head"><div class="callout-title-row"><span class="callout-badge failed">${'Execution problem'}</span><b class="callout-title" data-i18n-data>${waiting?'Execution recovery needed':'Step failed'}</b><span class="callout-node-name">${'Step: '}<b data-i18n-data>${nodeTitle}</b></span></div></div><div class="callout-content">${sections.join('')}</div>${actions}${failureDiagnosticsHTML(nr?.error)}</div>`;
}
async function passFailedNode(runId,nodeId,fromEl){
  if(!runId||!nodeId||fromEl?.disabled)return;
  if(queuedRunActionBlocked(runId))return;
  const issue=(state.data.issues||[]).find(i=>i.id===issueIdForRun(runId))||state.issueDetailData?.issue;
  const blocked=issueExecutionBlocked(issue);if(blocked)return toast(blocked,'err');
  // /api/runs (list) responses are summaries with an empty workflowSnapshot
  // (see publicRun(run, summary=true) server-side), and failed runs never
  // start the live SSE stream that would otherwise backfill state.data.runs
  // with the full snapshot. So prefer whichever cached copy of this run
  // actually carries workflowSnapshot.nodes instead of trusting list order.
  const run=cachedRun(runId);
  const node=run?.workflowSnapshot?.nodes?.find(n=>n.id===nodeId);
  if(!canRecoverScript(run,node))return toast('This step cannot be skipped in its current state. Refresh to check recovery options.','err');
  const result=run.nodes[nodeId];
  const expected={status:result.status,attempt:result.attempt||0,reworkCount:result.reworkCount||0};
  const name=node.name||nodeId;
  if(fromEl)fromEl.disabled=true;
  try{
    if(!await afConfirm({title:'Confirm script override',
      message:`Verify the required results for “${name}” before proceeding. This records an override and immediately continues downstream.`,
      messageData:true,confirmText:'Skip script and continue',isDanger:true}))return;
    await api(`/api/runs/${encodeURIComponent(runId)}/pass`,{method:'POST',body:JSON.stringify(withHumanContext({nodeId,expected,context:readHumanContext(fromEl)}))});
    toast('Override recorded. The run continues.','ok');
    startLiveRun(runId);
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});
    renderApprovals(true);
    if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop');
  }catch(e){toast(e.message,'err')}
  finally{if(fromEl)fromEl.disabled=false}
}
function restoredSOPResumeNode(run){
  if(!run?.pauseRequested||run.workflowSnapshot?.collaborationMode==='group')return null;
  const event=[...(run.events||[])].reverse().find(e=>e.type==='group.sop_restored');
  const nr=run.nodes?.[event?.nodeId];
  if(nr?.status!=='pending'||nr.activity!=="Switch back to the SOP and wait to continue")return null;
  return run.workflowSnapshot?.nodes?.find(n=>n.id===event.nodeId)||null;
}
function pausedWorkflowNodes(run){
  const current=run?.workflowSnapshot?.nodes?.length?run.workflowSnapshot:((state.data.workflows||[]).find(w=>w.id===run?.workflowId)||state.workflow||run?.workflowSnapshot||{});
  const nodes=current.nodes||[];
  let paused=nodes.filter(node=>{const nr=run?.nodes?.[node.id];return nr?.status==='waiting_approval'&&String(nr.activity||'').includes("Paused by user")});
  const restored=restoredSOPResumeNode(run);
  if(!paused.length&&restored)paused=[restored];
  if(!paused.length&&run?.pauseRequested){
    paused=nodes.filter(node=>run?.nodes?.[node.id]?.status==='waiting_approval');
  }
  return paused;
}
function isRunPausedForAgent(run){
  return pausedWorkflowNodes(run).some(node=>!isScriptWorkflowNode(node));
}
function refreshRunSOPButtonHTML(run){
  if(!run||!['waiting','failed','cancelled','succeeded'].includes(run.status)||
    Object.values(run.nodes||{}).some(n=>['running','pending_input'].includes(n?.status)))return '';
  const latest=(state.data.workflows||[]).find(w=>w.id===run.workflowId);
  if(!latest)return '';
  const snapshot=run.workflowSnapshot?.id?run.workflowSnapshot:cachedRun(run.id)?.workflowSnapshot;
  const current=snapshot?.id?snapshot:null;
  if(!current)return '';
  const same=
    (Number(latest.version||0)===Number(current.version||0)&&Number(latest.revision||0)===Number(current.revision||0));
  if(same)return '';
  const version=`v${latest.version||1} #${latest.revision||0}`;
  return `<button class="button ghost small" data-refresh-run-sop="${escapeHTML(run.id)}">Update to latest LOOP (${escapeHTML(version)})</button>`;
}
function pausedRunPanelHTML(run,{advanced=false}={}){
  const paused=pausedWorkflowNodes(run);
  const agentPaused=paused.some(node=>!isScriptWorkflowNode(node));
  const scriptPaused=paused.some(node=>isScriptWorkflowNode(node));
  const pausedScriptNode=paused.find(node=>isScriptWorkflowNode(node));
  const restored=restoredSOPResumeNode(run);
  const idlePause=!paused.length&&!restored;
  const detail=restored
    ? `The LOOP restarts from “${escapeHTML(restored.name||restored.id)}” and keeps the finished upstream results. Existing files and platform changes are not rolled back; later steps re-check the current workspace.`
    : idlePause
    ? 'No step was interrupted. Resuming continues with the steps that have not finished; if the LOOP already ran to the end, the run just completes.'
    : agentPaused
    ? `The agent resumes its existing CLI conversation when possible; if there was none before the pause, it starts again in the same workspace${scriptPaused?', while scripts keep the workspace and rerun from the start':''}. Extra context is only given to the agent.`
    : 'Resuming runs the paused script from the beginning in the current workspace.';
  const recovery=advanced&&pausedScriptNode&&!restored?advancedScriptRecoveryHTML(run,pausedScriptNode):'';
  const resumeLabel="Resume";
  return `<div class="approval-callout paused-run-callout" data-human-context-root><div class="callout-head"><div class="callout-title-row"><span class="callout-badge human">Run paused</span><b class="callout-title">LOOP execution paused</b></div></div><div class="callout-content"><p class="callout-text" data-i18n-data>${detail}</p></div>${agentPaused?humanContextFieldHTML():''}<div class="ap-buttons"><button class="button primary" data-resume-paused="${escapeHTML(run.id)}">${resumeLabel}</button>${refreshRunSOPButtonHTML(run)}</div>${recovery}</div>`;
}
function approvalCalloutHTML(node,nr,nodes,run=state.activeRun){
  nodes=nodes||state.activeRun?.workflowSnapshot?.nodes||[];
  if(run&&!run.pauseRequested&&runRecoveryKind(nr))return failedNodeRecoveryCalloutHTML(run.id,node,nr,{run});
  const field=isScriptWorkflowNode(node)?'':humanContextFieldHTML(nr?.gateResult?.actionRequired||nr?.gateResult?.findings?.length||node?.taskPrompt);
  const nodeTitle=escapeHTML(node?.name||node?.id||"Current step");
  const gate=nr?.gateResult;
  const buttons=waitingActionButtons(run?.id||'',node?.id||'',nr,node,nodes,run,false);
  const title=turnsExhausted(nr)?"Conversation rounds exhausted":(gate?.decision==='human'?"Awaiting human approval":"Needs human judgment");
  const actions=canDecideRun(run)?(buttons?`${field}<div class="ap-buttons">${buttons}</div>${approvalActionScopeHTML(nr,node)}`:''):runReadOnlyHTML(run);
  const approvalKey=JSON.stringify([node?.id,nr?.attempt||0,nr?.reworkCount||0,gate?.decision||'']);
  return `<div class="approval-callout human" data-human-context-root data-run-approval="${escapeHTML(approvalKey)}"><div class="callout-head"><div class="callout-title-row"><span class="callout-badge human">Needs review</span><b class="callout-title">${title}</b><span class="callout-node-name">${'Step: '}<b data-i18n-data>${nodeTitle}</b></span></div></div>${approvalQuestionHTML(nr,run,node)}${approvalReviewLinksHTML(run,node)}${actions}${humanGateSectionsHTML(nr)}</div>`;
}
async function retryWaitingNode(runId,nodeId,fromEl){
  if(queuedRunActionBlocked(runId))return;
  const issue=(state.data.issues||[]).find(i=>i.id===issueIdForRun(runId))||state.issueDetailData?.issue;
  const blocked=issueExecutionBlocked(issue);if(blocked)return toast(blocked,'err');
  const nr=cachedRun(runId)?.nodes?.[nodeId];
  const reason=turnsExhausted(nr)?"Human-approved retry after rounds exhausted":(nr?.status==='failed'||runRecoveryKind(nr)?"Resume execution and retry the current node":"Human-approved retry of this step");
  const context=readHumanContext(fromEl);
  try{await requestRunActivation(runId,'retry',withHumanContext({nodeId,reason,context}));const run=await syncRunControlState(runId);toast(runControlToast(run,"Retry confirmed"),'ok');renderApprovals(true);if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop')}catch(e){toast(e.message,'err')}
}
async function declineRetry(runId,nodeId){if(queuedRunActionBlocked(runId))return;if(!await afConfirm({title:"Confirm skip retry",message:"Skip retry? This step will fail and the entire LOOP will stop.",confirmText:"Don't retry",isDanger:true}))return;try{await api(`/api/runs/${runId}/decline-retry`,{method:'POST',body:JSON.stringify({nodeId})});toast("Retry skipped. Step failed",'ok');renderApprovals(true);if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop')}catch(e){toast(e.message,'err')}}
async function pauseRun(runId){
  if(queuedRunActionBlocked(runId))return;
  if(!await afConfirm({title:'Pause run',message:'Pause this run? Running steps will be safely interrupted and the workspace will be preserved so you can add context and resume later.',confirmText:'Pause'}))return;
  try{
    await api(`/api/runs/${encodeURIComponent(runId)}/pause`,{method:'POST'});
    patchCachedRun(runId,{pauseRequested:true});
    toast("Paused",'ok');
    startLiveRun(runId);
    paintRunControl(runId);
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});
  }catch(e){toast(e.message,'err')}
}
async function resumePausedRun(runId,fromEl){
  if(queuedRunActionBlocked(runId))return;
  const context=readHumanContext(fromEl);
  try{
    await requestRunActivation(runId,'resume',{context});
    const run=await syncRunControlState(runId);
    toast(runControlToast(run,"Run resumed"),'ok');
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});
    if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop');
  }catch(e){toast(e.message,'err')}
}
function patchCachedRun(runId,patch){
  if(!runId||!patch)return;
  if(state.activeRun?.id===runId)state.activeRun={...state.activeRun,...patch};
  if(state.issueDetailData?.run?.id===runId)state.issueDetailData.run={...state.issueDetailData.run,...patch};
  const i=(state.data.runs||[]).findIndex(r=>r.id===runId);
  if(i>=0)state.data.runs[i]={...state.data.runs[i],...patch};
}
function paintRunControl(runId){
  const run=state.activeRun?.id===runId?state.activeRun:(state.data.runs||[]).find(r=>r.id===runId);
  if(run&&state.selectedRun===runId)renderRunDetail(run);
  renderRuns();
  if(state.drawerOpen&&state.issueDetailData?.run?.id===runId)renderIssueDetailTab();
}
function bindPausedResumeActions(root){
  root.querySelectorAll('[data-resume-paused]').forEach(button=>{
    const field=button.closest('[data-human-context-root]')?.querySelector('[data-human-context]');
    const update=()=>{button.textContent=String(field?.value||'').trim()?"Add context and resume":"Resume"};
    field?.addEventListener('input',update);update();
    button.onclick=()=>resumePausedRun(button.dataset.resumePaused,button);
  });
}
async function refreshRunSOP(runId){
  let current;
  try{current=await api(`/api/runs/${encodeURIComponent(runId)}`,{silent:true})}catch(e){return toast(e.message,'err')}
  const latest=(state.data.workflows||[]).find(w=>w.id===current?.workflowId);
  if(!latest)return toast("Latest LOOP not found",'err');
  if(Number(latest.version||0)===Number(current.workflowSnapshot?.version||0)&&Number(latest.revision||0)===Number(current.workflowSnapshot?.revision||0))return toast("This Run already uses the latest LOOP");
  if(!await afConfirm({title:"Confirm LOOP update",message:"Update this Run to the latest LOOP? Completed steps with the same name and their artifacts are kept, new steps are queued, and the run environment stays the same.",confirmText:"Update"}))return;
  try{
    await api(`/api/runs/${encodeURIComponent(runId)}/refresh-sop`,{method:'POST'});
    const [run]=await Promise.all([api(`/api/runs/${encodeURIComponent(runId)}`),refreshIssues(),refreshRuns(true)]);
    if(run?.id){
      const index=(state.data.runs||[]).findIndex(r=>r.id===run.id);
      if(index>=0)state.data.runs[index]=run;
      if(state.selectedRun===runId){state.activeRun=run;renderRunDetail(run)}
    }
    if($('#approvalsView')?.classList.contains('active'))await renderApprovals(true);
    if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop');
    toast("Updated to latest LOOP",'ok');
  }catch(e){toast(e.message,'err')}
}
function bindWaitingActions(root){
  if(!root)return;
  bindReviewArtifactActions(root);
  root.querySelectorAll('[data-approve]').forEach(b=>b.onclick=()=>approveRun(b.dataset.approve,b.dataset.node,b));
  root.querySelectorAll('[data-reject]').forEach(b=>b.onclick=()=>rejectRun(b.dataset.reject,b.dataset.node,b));
  root.querySelectorAll('[data-retry-node]').forEach(b=>b.onclick=()=>retryWaitingNode(b.dataset.retryNode,b.dataset.node,b));
  root.querySelectorAll('[data-pass-node]').forEach(b=>b.onclick=()=>passFailedNode(b.dataset.passNode,b.dataset.node,b));
  root.querySelectorAll('[data-run-recovery-new]').forEach(b=>b.onclick=()=>restartWithCurrentConfig(b.dataset.runRecoveryNew));
  root.querySelectorAll('[data-decline-retry]').forEach(b=>b.onclick=()=>declineRetry(b.dataset.declineRetry,b.dataset.node));
  bindPausedResumeActions(root);
  root.querySelectorAll('[data-refresh-run-sop]').forEach(b=>b.onclick=()=>refreshRunSOP(b.dataset.refreshRunSop));
}
function approvalItems(){
  const waiting=scopedRuns((state.data.runs||[]).filter(r=>{
    if(r.status!=='waiting')return false;
    // Workspaces and retired groups never request LOOP approval.
    if(r.kind==='workspace'||r.workflowSnapshot?.collaborationMode==='group')return false;
    // Baseline alignment no longer waits for human confirmation; the engine merges it automatically and excludes it from Needs review.
    return r.workflowId!=='scheduled-baseline-align'&&r.workflowSnapshot?.id!=='scheduled-baseline-align';
  }));
  const uid=state.currentUser&&!state.currentUser.isGuest?Number(state.currentUser.id):0;
  // Signed-in users only see runs assigned to them; legacy/unowned runs with responsibleUserId 0 remain visible to everyone
  // so upgrades do not hide old runs (they can be cleaned up with "Cancel run").
  if(!uid)return waiting;
  return waiting.filter(r=>{const rid=Number(r.executionContext?.responsibleUserId||0);return rid===0||rid===uid});
}
// /api/bootstrap omits runs; fetch them once on initial load so the badge appears before opening Needs review.
async function preloadApprovalBadge(){try{const runs=await api('/api/runs',{silent:true});if(Array.isArray(runs)){state.data.runs=runs;updateApprovalBadge()}}catch{}}
async function cancelRunFlow(runId){
  if(!await afConfirm({title:"Confirm cancel",message:"Cancel this LOOP run? It will be removed from Needs review, and the requirement can be dispatched again.",confirmText:"Cancel run",isDanger:true}))return;
  try{await api(`/api/runs/${encodeURIComponent(runId)}/cancel`,{method:'POST'});toast("LOOP run canceled",'ok');await renderApprovals()}catch(e){toast(e.message,'err')}
}
function squadApprovalItems(){
  return scopedRuns((state.data.runs||[]).filter(r=>{
    if(r.status!=='waiting')return false;
    if(r.kind==='workspace'||r.workflowSnapshot?.collaborationMode==='group')return false;
    return r.workflowId!=='scheduled-baseline-align'&&r.workflowSnapshot?.id!=='scheduled-baseline-align';
  }));
}
function activeApprovalScope(){
  const s=state.approvalScope||'squad';
  return (s==='mine'||s==='squad'||s==='overdue')?s:'squad';
}
function filteredApprovalItems(){
  const scope=activeApprovalScope();
  if(scope==='mine')return approvalItems();
  const squad=squadApprovalItems();
  if(scope==='overdue')return squad.filter(r=>approvalOverdue(r));
  return squad;
}
async function claimApprovalReview(runId){
  try{
    await api(`/api/runs/${encodeURIComponent(runId)}/claim`,{method:'POST',body:JSON.stringify({})});
    toast('Review claimed — assigned to you','ok');
    await renderApprovals(false);
  }catch(e){toast(e.message,'err')}
}
async function parkApprovalSlot(runId){
  try{
    const res=await api(`/api/runs/${encodeURIComponent(runId)}/park-slot`,{method:'POST',body:JSON.stringify({reason:'Slot parked manually from Team Review Queue'})});
    toast(res?.parked?'Execution slot parked — workspace kept intact for resume':'Run slot is already parked or released','ok');
    await renderApprovals(false);
  }catch(e){toast(e.message,'err')}
}
async function promoteRunHoldout(runId){
  const title=await afPrompt({title:'Save as Holdout Scenario (Blind to Coder)',message:'Name the behavioral rule or regression check to lock into this project’s Holdout Verification Suite:',defaultValue:'Verify edge case caught in human review'});
  if(title===null||title===undefined||!String(title).trim())return;
  const check=await afPrompt({title:'Behavioral assertion (optional)',message:'Enter expected output markers (one per line; prefix with ! for forbidden patterns, e.g. !float64):',defaultValue:''});
  if(check===null||check===undefined)return;
  try{
    await api(`/api/runs/${encodeURIComponent(runId)}/promote-holdout`,{method:'POST',body:JSON.stringify({title:String(title).trim(),source:'review',checkType:'assertion',expectedContains:String(check||'')})});
    toast('Saved to project Holdout Suite (blind to Coder agents)','ok');
  }catch(e){toast(e.message,'err')}
}
async function promoteRunRule(runId){
  const name=await afPrompt({title:'Save as Rule (Review-to-Rule)',message:'Name the permanent Project Rule to enforce across future runs of this LOOP:',defaultValue:'Enforce pattern caught during human review'});
  if(name===null||name===undefined||!String(name).trim())return;
  const content=await afPrompt({title:'Rule instruction for autonomous agents',message:'Describe the exact constraint or coding standard future LOOP runs must follow:',defaultValue:String(name).trim()});
  if(content===null||content===undefined||!String(content).trim())return;
  try{
    const res=await api(`/api/runs/${encodeURIComponent(runId)}/promote-rule`,{method:'POST',body:JSON.stringify({name:String(name).trim(),content:String(content).trim()})});
    toast(`Promoted Rule “${res?.rule?.name||name}” + Evolution Lab signal`,'ok',undefined,{data:true});
  }catch(e){toast(e.message,'err')}
}
async function toggleRunHoldoutDetails(runId,btn){
  const box=document.querySelector(`[data-holdout-detail="${CSS.escape(runId)}"]`);
  if(!box)return;
  if(!box.hidden){box.hidden=true;if(btn)btn.textContent='Inspect holdouts';return}
  box.hidden=false;box.innerHTML='<span class="muted">Loading full maintainer diagnostics…</span>';
  if(btn)btn.textContent='Hide holdouts';
  try{
    const res=await api(`/api/runs/${encodeURIComponent(runId)}/holdout-evaluations`,{silent:true});
    const ev=(res?.evaluations||[])[0];
    if(!ev){box.innerHTML='<span class="muted">No holdout evaluation recorded for this run yet.</span>';return}
    box.innerHTML=(ev.results||[]).map(r=>`<div class="ap-ev-ho-row ${r.passed?'is-ok':'is-err'}"><b>${r.passed?'✓':'✗'} ${escapeHTML(r.title)}</b><span>${escapeHTML(r.diagnostic||'')}</span><small>${r.durationMs||0}ms</small></div>`).join('');
  }catch(e){box.innerHTML=`<span class="muted">${escapeHTML(e.message||'Failed to load holdout details')}</span>`}
}
async function approveRun(runId,nodeId,fromEl){if(queuedRunActionBlocked(runId))return;const run=cachedRun(runId),node=run?.nodes?.[nodeId];if(!runAcceptsApproval(run)||(node&&(node.status!=='waiting_approval'||runRecoveryKind(node)||turnsExhausted(node))))return toast('This step needs recovery or has already been handled. Refresh the run.','err');try{await api(`/api/runs/${encodeURIComponent(runId)}/approve`,{method:'POST',body:JSON.stringify(withHumanContext({nodeId,context:readHumanContext(fromEl)}))});toast("Approved. LOOP continues",'ok');await renderApprovals();if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop')}catch(e){toast(e.message,'err')}}
async function rejectRun(runId,nodeId,fromEl){if(queuedRunActionBlocked(runId))return;const target=String(fromEl?.dataset?.target||'').trim(),targetName=String(fromEl?.dataset?.targetName||target).trim();if(!target)return toast('This step has no upstream step to send work back to','err');const reason=await afPrompt({title:`Send work back to “${targetName}”`,titleData:true,message:`This resets “${targetName}” and everything after it. Enter the reason:`,messageData:true,defaultValue:'Verification failed — fix it upstream and resubmit'});if(reason===null||reason===undefined)return;try{await api(`/api/runs/${runId}/reject`,{method:'POST',body:JSON.stringify(withHumanContext({nodeId,targetId:target,reason,context:readHumanContext(fromEl)}))});toast(`Sent back to “${targetName}”. Rerunning downstream`,'ok',undefined,{data:true});await renderApprovals();if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop')}catch(e){toast(e.message,'err')}}
function approvalStatusBadgeHTML(paused){
  const [tone,icon,label]=paused?['neutral','pause',"Paused"]:['warn','pending-review',"Needs review"];
  return `<span class="hui-badge" data-tone="${tone}" data-stage-icon="${icon}">${huiIcon(icon)}<span class="hui-badge-label">${label}</span></span>`;
}
// ---------- Batch actions ----------
// Approval remains one decision per (run x node); batching simply calls the same
// /approve and /reject endpoints sequentially and collects results without merging or skipping checks.
function approvalKey(runId,nodeId){return `${runId}::${nodeId||''}`}
function approvalSelection(){
  if(!(state.approvalSelection instanceof Set))state.approvalSelection=new Set();
  return state.approvalSelection;
}
function approvalNodeDef(r){
  const nodeId=waitingNodeId(r);
  if(!nodeId)return null;
  return (r?.workflowSnapshot?.nodes||[]).find(n=>n.id===nodeId)||null;
}
function approvalSelectable(r){
  if(!r||r.status!=='waiting'||!runAcceptsApproval(r)||!canDecideRun(r))return false;
  const nodeId=waitingNodeId(r),nr=r.nodes?.[nodeId];
  return !!nodeId&&nr?.status==='waiting_approval'&&!turnsExhausted(nr)&&!runRecoveryKind(nr);
}
function approvalSelectedRuns(items){
  const selection=approvalSelection();
  return (items||[]).filter(r=>approvalSelectable(r)&&selection.has(approvalKey(r.id,waitingNodeId(r))));
}
function pruneApprovalSelection(items){
  const selection=approvalSelection(),valid=new Set((items||[]).filter(approvalSelectable).map(r=>approvalKey(r.id,waitingNodeId(r))));
  for(const key of [...selection])if(!valid.has(key))selection.delete(key);
  if(valid.size<2)selection.clear();
  return selection;
}
function approvalBatchEnabled(){return (state.approvalItems||[]).filter(approvalSelectable).length>=2}
function approvalSelectBoxHTML(r){
  if(!approvalSelectable(r)||!approvalBatchEnabled())return '';
  const key=approvalKey(r.id,waitingNodeId(r)),checked=approvalSelection().has(key)?' checked':'';
  return `<label class="ap-batch-check" title="Select for batch actions"><input type="checkbox" data-ap-select="${escapeHTML(r.id)}" data-ap-node="${escapeHTML(waitingNodeId(r))}"${checked} aria-label="Select this item for review"></label>`;
}
function approvalBatchBarHTML(items){
  const selectable=(items||[]).filter(approvalSelectable);
  if(selectable.length<2)return '';
  const chosen=approvalSelectedRuns(items),all=chosen.length===selectable.length,disabled=chosen.length?'':' disabled';
  return `<label class="ap-batch-check ap-batch-all"><input type="checkbox" data-ap-select-all${all?' checked':''}>${`Select all ${selectable.length} approvable`}</label><span class="ap-batch-count" data-ap-batch-count>${approvalBatchCountText(chosen.length)}</span><span class="ap-batch-tip">${'Each run is approved in turn; results are summed up'}</span><span class="ap-batch-actions"><button type="button" class="button ghost small" data-ap-batch-reject${disabled}>${'Send back upstream'}</button><button type="button" class="button primary small" data-ap-batch-approve${disabled}>${'Approve selected'}</button></span>`;
}
function approvalBatchCountText(n){return `${n} selected`}
// A bulk failure line pairs the LOOP name (user data, kept as typed) with the server error. The
// summary toast is marked as user data, so in English the error is translated here on its own.
function approvalFailureLine(run,err){
  const name=run?.workflowSnapshot?.name||run?.id||'',msg=String(err?.message||err||'');
  return `${name}: ${typeof window.lfTranslate==='function'?window.lfTranslate(msg):msg}`;
}
function refreshApprovalBatchUI(){
  const items=state.approvalItems||[],chosen=approvalSelectedRuns(items),selectable=items.filter(approvalSelectable);
  document.querySelectorAll('#approvalList [data-ap-select]').forEach(box=>{
    const on=approvalSelection().has(approvalKey(box.dataset.apSelect,box.dataset.apNode));
    box.checked=on;box.closest('.ap-card')?.classList.toggle('is-selected',on);
  });
  const all=document.querySelector('#approvalBatch [data-ap-select-all]');
  if(all)all.checked=selectable.length>0&&chosen.length===selectable.length;
  const count=document.querySelector('#approvalBatch [data-ap-batch-count]');
  if(count)count.textContent=approvalBatchCountText(chosen.length);
  document.querySelectorAll('#approvalBatch [data-ap-batch-approve],#approvalBatch [data-ap-batch-reject]').forEach(b=>{b.disabled=!chosen.length});
}
async function batchApproveApprovals(){
  const items=approvalSelectedRuns(state.approvalItems||[]);
  if(!items.length)return toast('Select the runs to approve first','err');
  if(!await afConfirm({title:`Approve ${items.length} ${items.length===1?'run':'runs'}`,message:`This approves the current human gate of ${items.length} ${items.length===1?'run':'runs'} one by one, and each continues downstream. Bulk approve does not carry any extra context typed on the cards.`,messageData:true,confirmText:`Approve ${items.length}`}))return;
  const passed=[],failed=[];
  for(const r of items){
    const nodeId=waitingNodeId(r);
    try{await api(`/api/runs/${encodeURIComponent(r.id)}/approve`,{method:'POST',body:JSON.stringify({nodeId})});passed.push(approvalKey(r.id,nodeId))}
    catch(e){failed.push(approvalFailureLine(r,e))}
  }
  passed.forEach(key=>approvalSelection().delete(key));
  await renderApprovals(false);
  if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop');
  if(!failed.length)return toast(`Approved ${passed.length} ${passed.length===1?'run':'runs'}`,'ok',undefined,{data:true});
  toast(`Approved ${passed.length}, ${failed.length} failed: ${failed.slice(0,3).join('; ')}${failed.length>3?'…':''}`,'err',undefined,{data:true});
}
async function batchRejectApprovals(){
  const items=approvalSelectedRuns(state.approvalItems||[]);
  if(!items.length)return toast('Select the runs to send back first','err');
  const nodesOf=r=>r.workflowSnapshot?.nodes||[];
  const withTarget=items.map(r=>({run:r,target:reworkTarget(approvalNodeDef(r),nodesOf(r),r.workflowSnapshot)})).filter(x=>x.target);
  if(!withTarget.length)return toast('None of the selected runs has an upstream step to send work back to — handle them one by one','err');
  const reason=await afPrompt({title:`Send back ${withTarget.length} ${withTarget.length===1?'run':'runs'}`,message:`Each run goes back to its own upstream step and has its downstream reset; ${items.length-withTarget.length} without a rework target will be skipped. Enter one reason for all of them:`,messageData:true,defaultValue:'Verification failed — fix it upstream and resubmit',multiline:true,confirmText:'Send back'});
  if(reason===null||reason===undefined||!String(reason).trim())return;
  const rejected=[],failed=[];
  for(const {run,target} of withTarget){
    const nodeId=waitingNodeId(run);
    try{await api(`/api/runs/${encodeURIComponent(run.id)}/reject`,{method:'POST',body:JSON.stringify({nodeId,targetId:target.id,reason:String(reason).trim()})});rejected.push(approvalKey(run.id,nodeId))}
    catch(e){failed.push(approvalFailureLine(run,e))}
  }
  rejected.forEach(key=>approvalSelection().delete(key));
  await renderApprovals(false);
  if(state.drawerOpen&&state.issueDetailData?.issue)openIssueDetail(state.issueDetailData.issue.id,'sop');
  const skipped=items.length-withTarget.length;
  toast(`Sent back ${rejected.length} ${rejected.length===1?'run':'runs'}${skipped?`, skipped ${skipped} (no rework target)`:''}${failed.length?`, ${failed.length} failed: ${failed.slice(0,3).join('; ')}`:''}`,failed.length?'err':'ok',undefined,{data:true});
}
function bindApprovalBatch(){
  const host=$('#approvalBatch');if(!host)return;
  const selectAll=host.querySelector('[data-ap-select-all]');
  if(selectAll)selectAll.onchange=()=>{
    const selection=approvalSelection();
    (state.approvalItems||[]).filter(approvalSelectable).forEach(r=>{
      const key=approvalKey(r.id,waitingNodeId(r));
      if(selectAll.checked)selection.add(key);else selection.delete(key);
    });
    refreshApprovalBatchUI();
  };
  const approve=host.querySelector('[data-ap-batch-approve]');if(approve)approve.onclick=()=>batchApproveApprovals();
  const reject=host.querySelector('[data-ap-batch-reject]');if(reject)reject.onclick=()=>batchRejectApprovals();
}

function approvalReviewerLabel(r){
  const rid=Number(r?.executionContext?.responsibleUserId||0);
  if(!rid)return {label:'Unassigned',isMe:false,id:0};
  const uid=state.currentUser&&!state.currentUser.isGuest?Number(state.currentUser.id):0;
  const u=typeof userById==='function'?userById(rid):null;
  const display=u?(typeof userDisplay==='function'?userDisplay(u):(u.chineseName||u.loginName||u.displayName||u.username||`User #${rid}`)):(rid===uid?(state.currentUser.chineseName||state.currentUser.loginName||state.currentUser.displayName||'You'):`User #${rid}`);
  return {label:display,isMe:uid>0&&rid===uid,id:rid};
}
function approvalEvidenceBundleHTML(r,nodeId){
  const dec=r?.nodes?.[nodeId]?.gateDecision;
  if(!dec||!dec.effectiveTier)return '';
  const tier=String(dec.effectiveTier||'show').toLowerCase();
  const tierTone=tier==='ship'?'success':tier==='ask'?'warn':'info';
  const tierLabel=tier==='ship'?'SHIP':tier==='ask'?'ASK':'SHOW';
  const diff=dec.diff;
  const diffChip=diff?.available
    ?`<span class="ap-ev-chip">${diff.filesChanged} ${diff.filesChanged===1?'file':'files'} · +${diff.linesAdded||0}/-${diff.linesDeleted||0} LOC</span>`
    :'<span class="ap-ev-chip muted">Diff unavailable</span>';
  const sensChip=diff?.sensitivePaths?.length?`<span class="ap-ev-chip is-warn" data-i18n-data>Sensitive: ${escapeHTML(diff.sensitivePaths.slice(0,2).join(', '))}${diff.sensitivePaths.length>2?'…':''}</span>`:'';
  const hoChip=dec.holdoutTotal>0
    ?`<span class="ap-ev-chip ${dec.holdoutFailed>0?'is-err':'is-ok'}">Holdouts ${dec.holdoutPassed}/${dec.holdoutTotal}</span><button type="button" class="ap-ev-inspect" data-inspect-holdouts="${escapeHTML(r.id)}">Inspect holdouts</button>`
    :'<span class="ap-ev-chip muted">0 holdouts</span>';
  const coChip=dec.codeOwners?.length?`<span class="ap-ev-chip" data-i18n-data>CODEOWNERS: ${escapeHTML(dec.codeOwners.join(', '))}</span>`:'';
  const reasons=(dec.reasons||[]).length?`<ul class="ap-ev-reasons">${dec.reasons.slice(0,4).map(x=>`<li data-i18n-data>${escapeHTML(x)}</li>`).join('')}</ul>`:'';
  return `<div class="ap-evidence" data-ap-evidence="${escapeHTML(r.id)}"><div class="ap-ev-bar"><span class="hui-badge" data-size="sm" data-tone="${tierTone}"><span class="hui-badge-label">${tierLabel}</span></span>${diffChip}${hoChip}${sensChip}${coChip}</div>${reasons}<div class="ap-ev-holdout-detail" data-holdout-detail="${escapeHTML(r.id)}" hidden></div></div>`;
}
// The decision / paused panels are shared with the issue drawer and run detail, so
// only the card shell changes here; #approvalsView CSS reorders their buttons.
function approvalCardHTML(r){
  const nodeId=waitingNodeId(r),node=r.workflowSnapshot?.nodes?.find(n=>n.id===nodeId);
  const task=(state.data.tasks||[]).find(t=>t.runId===r.id),issue=task&&(state.data.issues||[]).find(i=>i.id===task.issueId);
  const alignRun=r.workflowId==='scheduled-baseline-align'||r.workflowSnapshot?.id==='scheduled-baseline-align';
  const repoName=r.repository?.name;
  const title=alignRun
    ?`${repoName||'Scheduled task'} · ${'Confirm baseline alignment'}`
    :issue?.title||workflowDisplayName(r.workflowSnapshot||{})||r.workflowId;
  const titleAttribute=issue?.title&&!alignRun?'data-i18n-data':'data-i18n-skip';
  const key=alignRun?"Schedule baseline":issue?issueKeyFor(issue,(state.data.projects||[]).find(p=>p.id===issue.projectId)):"No linked requirement";
  const keyHTML=issue&&!alignRun?`<code class="ap-key">${escapeHTML(key)}</code>`:`<span class="ap-key">${escapeHTML(key)}</span>`;
  const sep='<span class="ap-sep" aria-hidden="true">·</span>';
  const sideButton=issue?`<button class="button ghost small" data-open-issue="${escapeHTML(issue.id)}">Open requirement</button>`:`<button class="button ghost small" data-open-logs="${escapeHTML(r.id)}">${alignRun?"View alignment details":"Troubleshoot logs"}</button>`;
  const reviewer=approvalReviewerLabel(r);
  const canClaim=canDecideRun(r)&&state.currentUser&&!state.currentUser.isGuest&&!reviewer.isMe;
  const claimButton=canClaim?`<button type="button" class="button ghost small" data-claim-run="${escapeHTML(r.id)}">Claim review</button>`:'';
  const canPark=canDecideRun(r)&&r.admissionState!=='parked'&&r.admissionState!=='released';
  const parkItem=canPark?`<button type="button" class="ap-menu-item" role="menuitem" data-park-run="${escapeHTML(r.id)}">${huiIcon('pause')}<span>Park slot</span></button>`:'';
  const parkedBadge=r.admissionState==='parked'?`<span class="hui-badge" data-tone="neutral">${huiIcon('pause')}<span class="hui-badge-label">Slot parked</span></span>`:'';
  const reviewerPill=`<span class="ap-reviewer-pill${reviewer.isMe?' is-me':''}" data-i18n-data>Reviewer: ${escapeHTML(reviewer.label)}</span>`;
  const more=canDecideRun(r)?`<div class="ap-more"><button type="button" class="ap-more-toggle" data-ap-more title="More actions" aria-label="More actions" aria-haspopup="menu" aria-expanded="false">${huiIcon('more-horizontal')}</button><div class="ap-more-menu" role="menu" hidden>${parkItem}<button type="button" class="ap-menu-item" role="menuitem" data-promote-holdout="${escapeHTML(r.id)}">${huiIcon('lock')}<span>Save as Holdout</span></button><button type="button" class="ap-menu-item" role="menuitem" data-promote-rule="${escapeHTML(r.id)}">${huiIcon('sandbox-shield')}<span>Save as Rule (Review-to-Rule)</span></button><button type="button" class="ap-menu-item danger" role="menuitem" data-cancel-run="${escapeHTML(r.id)}">${huiIcon('close')}<span>Cancel run</span></button></div></div>`:'';
  const decision=r.pauseRequested?(canDecideRun(r)?pausedRunPanelHTML(r):humanDecisionPanelHTML(r.id,nodeId,r.nodes?.[nodeId],node,r.workflowSnapshot?.nodes||[],r)):humanDecisionPanelHTML(r.id,nodeId,r.nodes?.[nodeId],node,r.workflowSnapshot?.nodes||[],r);
  const overdue=approvalOverdue(r,nodeId);
  const noteKey=`${approvalKey(r.id,nodeId)}:${r.nodes?.[nodeId]?.attempt??0}:${r.pauseRequested?'paused':'waiting'}`;
  const stepName=workflowStepDisplayName(r.workflowSnapshot,node);
  const evidence=approvalEvidenceBundleHTML(r,nodeId);
  return `<div class="ap-card${approvalSelectable(r)&&approvalSelection().has(approvalKey(r.id,waitingNodeId(r)))?' is-selected':''}" data-ap-note-key="${escapeHTML(noteKey)}"><div class="ap-card-head">${approvalSelectBoxHTML(r)}<div class="ap-main"><div class="ap-head"><b ${titleAttribute}>${escapeHTML(title)}</b>${approvalStatusBadgeHTML(r.pauseRequested)}${parkedBadge}</div><div class="ap-meta">${keyHTML}${sep}${approvalStepMetaHTML(r.pauseRequested,stepName)}${sep}${reviewerPill}${sep}<span${overdue?' class="approval-overdue"':''} data-i18n-data>${waitingForText(r,nodeId)}</span></div></div><div class="ap-side">${claimButton}${sideButton}${!r.pauseRequested?refreshRunSOPButtonHTML(r):''}${more}</div></div>${evidence}${decision?`<div class="ap-body">${decision}</div>`:''}</div>`;
}
function closeApprovalMoreMenus(except){
  document.querySelectorAll('#approvalsView .ap-more.is-open').forEach(more=>{
    if(more===except)return;
    more.classList.remove('is-open');
    more.querySelector('.ap-more-menu')?.setAttribute('hidden','');
    more.querySelector('[data-ap-more]')?.setAttribute('aria-expanded','false');
  });
}
let approvalMoreMenusBound=false;
function bindApprovalMoreMenus(host){
  host.querySelectorAll('[data-ap-more]').forEach(toggle=>toggle.onclick=()=>{
    const more=toggle.closest('.ap-more'),open=!more.classList.contains('is-open');
    closeApprovalMoreMenus(more);
    more.classList.toggle('is-open',open);
    more.querySelector('.ap-more-menu').hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
  });
  if(approvalMoreMenusBound)return;
  approvalMoreMenusBound=true;
  document.addEventListener('pointerdown',e=>{if(!(e.target instanceof Element)||!e.target.closest('#approvalsView .ap-more'))closeApprovalMoreMenus()});
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape')return;
    const open=document.querySelector('#approvalsView .ap-more.is-open');
    if(!open)return;
    const hadFocus=open.contains(document.activeElement);
    closeApprovalMoreMenus();
    if(hadFocus)open.querySelector('[data-ap-more]')?.focus();
  });
  document.addEventListener('scroll',e=>{if(!(e.target instanceof Element&&e.target.closest('.ap-more-menu')))closeApprovalMoreMenus()},true);
}
async function renderApprovals(background=false){
  if(!background){try{const [runs,tasks,issues]=await Promise.all([api('/api/runs'),api('/api/tasks'),api('/api/issues')]);state.data.runs=runs;state.data.tasks=tasks;state.data.issues=issues}catch(e){toast(e.message,'err')}}
  const scope=activeApprovalScope();
  const mineCount=approvalItems().length,squadAll=squadApprovalItems(),overdueAll=squadAll.filter(r=>approvalOverdue(r)).length;
  const scopeBar=$('#approvalScopeBar');
  if(scopeBar){
    scopeBar.querySelectorAll('[data-ap-scope]').forEach(btn=>{
      const on=btn.dataset.apScope===scope;
      btn.classList.toggle('active',on);
      btn.setAttribute('aria-selected',String(on));
      btn.onclick=()=>{if(state.approvalScope!==btn.dataset.apScope){state.approvalScope=btn.dataset.apScope;renderApprovals(true)}};
    });
    const setCount=(k,n)=>{const el=scopeBar.querySelector(`[data-ap-scope-count="${k}"]`);if(el)el.textContent=String(n)};
    setCount('mine',mineCount);setCount('squad',squadAll.length);setCount('overdue',overdueAll);
  }
  const items=(await Promise.all(filteredApprovalItems().map(async summary=>{
    const cached=cachedRun(summary.id);
    if(cached?.workflowSnapshot?.id && (cached.artifacts?.length||0)===(summary.artifactCount||0) &&
      cached.updatedAt===summary.updatedAt && cached.revision===summary.revision){
      return {...cached,...summary,workflowSnapshot:cached.workflowSnapshot,artifacts:cached.artifacts};
    }
    try{
      const full=await api(`/api/runs/${encodeURIComponent(summary.id)}`,{silent:true});
      if(full?.id){
        const index=(state.data.runs||[]).findIndex(r=>r.id===full.id);
        if(index>=0)state.data.runs[index]=full;
        return full;
      }
    }catch(e){}
    return summary;
  }))).filter(r=>r.status==='waiting');
  $('#approvalLiveState').classList.toggle('active',items.length>0);
  const updated=$('#approvalLiveState [data-updated]');if(updated)updated.textContent=`Updated ${new Date().toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'})}`;
  updateApprovalBadge();
  paintApprovalReminderButton();
  const overdue=items.filter(run=>approvalOverdue(run)).length;
  $('#approvalStats').innerHTML=`<span class="issue-stat"><b>${items.length}</b> ${items.length===1?'item':'items'} needing review</span>${overdue?`<span class="issue-stat approval-overdue" data-i18n-data>${`${overdue} waiting at least an hour`}</span>`:''}`;
  state.approvalItems=items;pruneApprovalSelection(items);
  const batch=$('#approvalBatch');
  if(batch){batch.innerHTML=approvalBatchBarHTML(items);batch.hidden=!batch.innerHTML;bindApprovalBatch()}
  const host=$('#approvalList');
  const drafts=new Map();
  host.querySelectorAll('[data-ap-note-key]').forEach(card=>{
    const field=card.querySelector('[data-human-context]');
    if(field)drafts.set(card.dataset.apNoteKey,{
      value:field.value,focused:document.activeElement===field,
      start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection
    });
  });
  host.innerHTML=items.map(approvalCardHTML).join('')||`<div class="approval-empty"><div class="empty-box"><span class="ap-empty-icon">${huiIcon('check')}</span><b>No requirements need your decision</b><p>Runs paused at a human approval step will appear here.</p></div></div>`;
  host.querySelectorAll('[data-ap-note-key]').forEach(card=>{
    const draft=drafts.get(card.dataset.apNoteKey);
    const field=card.querySelector('[data-human-context]');
    if(!draft||!field)return;
    field.value=draft.value;
    if(draft.focused){
      field.focus({preventScroll:true});
      field.setSelectionRange(draft.start,draft.end,draft.direction);
    }
  });
  host.querySelectorAll('[data-open-issue]').forEach(b=>b.onclick=()=>openIssueDetail(b.dataset.openIssue,'sop'));
  host.querySelectorAll('[data-open-logs]').forEach(b=>b.onclick=()=>openRunFromId(b.dataset.openLogs,{forceRuns:true}));
  host.querySelectorAll('[data-claim-run]').forEach(b=>b.onclick=()=>claimApprovalReview(b.dataset.claimRun));
  host.querySelectorAll('[data-park-run]').forEach(b=>b.onclick=()=>{closeApprovalMoreMenus();parkApprovalSlot(b.dataset.parkRun)});
  host.querySelectorAll('[data-promote-holdout]').forEach(b=>b.onclick=()=>{closeApprovalMoreMenus();promoteRunHoldout(b.dataset.promoteHoldout)});
  host.querySelectorAll('[data-promote-rule]').forEach(b=>b.onclick=()=>{closeApprovalMoreMenus();promoteRunRule(b.dataset.promoteRule)});
  host.querySelectorAll('[data-inspect-holdouts]').forEach(b=>b.onclick=()=>toggleRunHoldoutDetails(b.dataset.inspectHoldouts,b));
  host.querySelectorAll('[data-cancel-run]').forEach(b=>b.onclick=()=>{closeApprovalMoreMenus();cancelRunFlow(b.dataset.cancelRun)});
  bindApprovalMoreMenus(host);
  host.querySelectorAll('[data-ap-select]').forEach(box=>{box.onchange=()=>{const key=approvalKey(box.dataset.apSelect,box.dataset.apNode);if(box.checked)approvalSelection().add(key);else approvalSelection().delete(key);refreshApprovalBatchUI()}});
  bindWaitingActions(host);
}
