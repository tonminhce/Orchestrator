// ================= Issue detail drawer =================
const issueClarifyJobs=new Map();
const issueCommentDrafts=new Map(),issueCommentSubmissions=new Set();
let issueDetailRequest=0;
let renderedIssueClarifyKey='';
let submittedClarifyDraft=null;
function issueClarifying(id){
  if(!!id&&issueClarifyJobs.has(id))return true;
  const issue=(state.data.issues||[]).find(i=>i.id===id)||state.issueDetailData?.issue;
  return issue?.id===id&&issue?.clarification?.status==='analyzing';
}
function closeIssueDrawer(){
  issueDetailRequest++;
  const id=state.issueDetailData?.issue?.id;
  const running=issueClarifying(id);
  const url=new URL(location.href);
  if(state.drawerOpen&&url.searchParams.get('issueId')===state.selectedIssue){
    url.searchParams.delete('issueId');
    history.replaceState(history.state,'',url);
  }
  state.drawerOpen=false;
  const d=$('#issueDetailDrawer');if(d){d.classList.remove('open','is-speckit-studio');d.setAttribute('aria-hidden','true')}
  if(running)toast("Clarification continues in the background");
}
async function openIssueDetail(id,tab,{scrollTop=0,saved=false}={}){
  if(!id)return;
  const issueId=String(id);
  if(state.currentView==='issues'){
    const url=new URL(location.href);
    if(url.searchParams.get('issueId')!==issueId){
      url.searchParams.set('issueId',issueId);
      history.replaceState(history.state,'',url);
    }
  }
  const request=++issueDetailRequest;
  state.drawerOpen=true;state.selectedIssue=issueId;state.issueDetailData=null;
  state.issueDetailTab=tab||'';
  const drawer=$('#issueDetailDrawer');
  if(drawer&&drawer.parentElement!==document.body)document.body.appendChild(drawer);
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden','false');
  const body=$('#issueDetailBody'),feedback=$('#issueDetailStatus');
  if(feedback)feedback.textContent=saved?'Requirement saved':'';
  body.innerHTML='<div class="detail-empty">Loading requirement details…</div>';
  try{
    const detail=await api(`/api/issues/${encodeURIComponent(issueId)}`);const issue=detail.issue;const comments=detail.comments||[];
    const localIssue=(state.data.issues||[]).find(i=>i.id===issueId);
    // Keep local view state, but deletion feedback must come from this fresh detail response.
    const permissions={deletionAllowed:issue.deletionAllowed,deletionRequiresForce:issue.deletionRequiresForce,deletionBlock:issue.deletionBlock,closureAllowed:issue.closureAllowed,operations:issue.operations};
    if(localIssue){Object.assign(issue,localIssue,permissions);Object.assign(localIssue,permissions)}
    const task=latestIssueTask(issue);
    const runId=task?.runId||latestIssueRun(issue, task)?.id;
    let requirement=null;
    try{requirement=await api(`/api/issues/${encodeURIComponent(issueId)}/requirement`,{silent:true})}catch(e){}
    let run=null;
    if(runId){
      try{run=await api(`/api/runs/${runId}`)}catch(e){}
      if(run?.id){
        if(!state.data.runs)state.data.runs=[];
        const rIdx=state.data.runs.findIndex(r=>r.id===run.id);
        if(rIdx>=0)state.data.runs[rIdx]={...state.data.runs[rIdx],...run};
        else state.data.runs=sortRunsDescending([run,...state.data.runs]);
        if(['queued','running','waiting'].includes(run.status))startLiveRun(run.id);
      }
    }
    let deletionTask=null;
    if(issue.deletionBlock?.taskId&&!issue.deletionBlock.runId){
      try{deletionTask=await api(`/api/tasks/${encodeURIComponent(issue.deletionBlock.taskId)}`,{silent:true})}catch(e){}
      if(deletionTask?.issueId!==issueId)deletionTask=null;
    }
    if(request!==issueDetailRequest)return;
    state.issueDetailData={issue,comments,run,task,requirement,deletionTask,images:detail.images||[]};
    const health=issueRunHealth(issue),stage=issueCurrentStage(issue),needsConfirm=clarificationNeedsConfirm(issue);
    if(!state.issueDetailTab)state.issueDetailTab=issueClarifying(issueId)||needsConfirm?'clarify':((health==='attention'||health==='active'||stage.key==='waiting')?'sop':'overview');
    $$('#issueDetailTabs .drawer-tab').forEach(b=>b.classList.toggle('active',b.dataset.dtab===state.issueDetailTab));
    renderIssueDetailTab();
    body.scrollTop=scrollTop;
    if(issueClarifying(issueId)){
      restoreIssueClarifyThinking(issueId);
      attachIssueClarifyStream(issueId);
    }
  }catch(e){if(request===issueDetailRequest)$('#issueDetailBody').innerHTML=`<div class="detail-empty">Load failed: ${escapeHTML(e.message)}</div>`}
}
function issueClarifyViewKey(issue,project){
  const c=issue?.clarification||{};
  return JSON.stringify({
    analyzing:!!issueClarifying(issue?.id),
    status:c.status||'',
    lastError:c.lastError||'',
    summary:c.summary||'',
    writeBack:c.writeBackStatus||'',
    writeBackError:c.writeBackError||'',
    questions:(c.questions||[]).map(q=>({question:q.question||'',multi:!!q.multiSelect,options:clarifyQuestionOptions(q)})),
    history:(c.history||[]).map(h=>({role:h.role||'',content:h.content||''})),
    source:issue?.source||'',
    external:issue?.externalRef?.externalUrl||'',
    confirm:!!clarificationNeedsConfirm(issue),
    blocked:issueExecutionBlocked(issue)||''
  });
}
function clarifyQuestionKey(questions){
  return (questions||[]).map(q=>`${q.question||''}\n${clarifyQuestionOptions(q).join('\n')}`).join('\n---\n');
}
function rememberSubmittedClarifyDraft(issue,msg){
  const questions=issue?.clarification?.questions||[];
  const captured=captureIssueClarifyDraft($('#issueDetailBody'));
  const reply=String(msg||'').trim();
  submittedClarifyDraft={
    issueId:issue?.id||'',
    questionKey:clarifyQuestionKey(questions),
    questions:captured?.questions||[],
    extra:captured?.extra||'',
    reply:isClarifyAutoPrompt(reply)?'':reply
  };
}
function clarifyAnswerDraft(issue){
  const saved=submittedClarifyDraft;
  if(!saved||saved.issueId!==issue?.id)return null;
  const status=issue?.clarification?.status||'';
  if(status==='ready'){submittedClarifyDraft=null;return null}
  if(!issueClarifying(issue.id)&&saved.questionKey!==clarifyQuestionKey(issue?.clarification?.questions)){
    submittedClarifyDraft=null;
    return null;
  }
  return saved;
}
function clarifySubmittedHTML(reply){
  const text=String(reply||'').trim();
  if(!text||isClarifyAutoPrompt(text))return '';
  return `<div class="clarify-submitted"><b>This round's answers have been submitted</b><p data-i18n-skip>${escapeHTML(text)}</p></div>`;
}
function clarifyQuestionCardsHTML(questions,saved){
  return (questions||[]).map((q,i)=>{
    const picked=saved?.questions?.[i];
    const options=clarifyQuestionOptions(q).map((opt,j)=>`<button type="button" class="issue-clarify-option${picked?.selected?.[j]?' selected':''}" data-multi="${!!q.multiSelect}" data-i18n-skip>${escapeHTML(opt)}</button>`).join('');
    return `<div class="issue-clarify-question"><b data-i18n-skip>${i+1}. ${escapeHTML(q.question)}</b><div class="issue-clarify-options">${options}</div><input class="issue-clarify-other" data-question="${i}" placeholder="Other: enter your own answer" value="${escapeHTML(picked?.other||'')}"></div>`;
  }).join('');
}
function captureIssueClarifyDraft(host){
  if(!host?.querySelectorAll)return null;
  const active=document.activeElement;
  const others=[...host.querySelectorAll('.issue-clarify-other')];
  const questions=[...host.querySelectorAll('.issue-clarify-question')].map(row=>({
    text:row.querySelector('b')?.textContent||'',
    selected:[...row.querySelectorAll('.issue-clarify-option')].map(b=>b.classList.contains('selected')),
    other:row.querySelector('.issue-clarify-other')?.value||''
  }));
  const extra=host.querySelector('#issueClarifyInput');
  if(!questions.length&&!extra)return null;
  let focus=null;
  if(active&&host.contains?.(active)){
    const sel=typeof active.selectionStart==='number'?{start:active.selectionStart,end:active.selectionEnd}:null;
    if(active.id==='issueClarifyInput')focus={kind:'extra',sel};
    else if(active.classList?.contains('issue-clarify-other'))focus={kind:'other',index:others.indexOf(active),sel};
  }
  return {questions,extra:extra?.value||'',focus,scroll:host.scrollTop||0};
}
function restoreIssueClarifySelection(el,sel){
  if(!el||!sel||typeof el.setSelectionRange!=='function')return;
  try{el.setSelectionRange(sel.start,sel.end)}catch{}
}
function restoreIssueClarifyDraft(host,draft){
  if(!host||!draft)return;
  const rows=[...host.querySelectorAll('.issue-clarify-question')];
  const same=rows.length===draft.questions.length&&rows.every((row,i)=>(row.querySelector('b')?.textContent||'')===draft.questions[i].text);
  if(!same)return;
  rows.forEach((row,i)=>{
    const saved=draft.questions[i];
    [...row.querySelectorAll('.issue-clarify-option')].forEach((b,j)=>b.classList.toggle('selected',!!saved.selected[j]));
    const other=row.querySelector('.issue-clarify-other');
    if(other)other.value=saved.other||'';
  });
  const extra=host.querySelector('#issueClarifyInput');
  if(extra)extra.value=draft.extra||'';
  if(host.scrollTop!=null)host.scrollTop=draft.scroll||0;
  if(draft.focus?.kind==='extra'&&extra){
    extra.focus?.();
    restoreIssueClarifySelection(extra,draft.focus.sel);
  }else if(draft.focus?.kind==='other'){
    const input=host.querySelectorAll('.issue-clarify-other')[draft.focus.index];
    if(input){input.focus?.();restoreIssueClarifySelection(input,draft.focus.sel)}
  }
}
function renderIssueDetailTab(){
  const data=state.issueDetailData;const host=$('#issueDetailBody');if(!data||!host)return;
  const issue=data.issue;if(!issue){host.innerHTML='<div class="detail-empty">Requirement not found</div>';renderedIssueClarifyKey='';return}
  const project=(state.data.projects||[]).find(p=>p.id===issue.projectId);
  $('#issueDetailKey').textContent=issueKeyLabel(issue);
  $('#issueDetailTitle').textContent=issue.title||'';
  $('#issueDetailSubtitle').textContent=`${project?.name||'—'} · ${issuePriorityLabel(issue.priority)} · ${issueStatusText(issue)} · Updated ${new Date(issue.updatedAt).toLocaleString()}`;
  // Answers live only in the input boxes. Skip re-render when questions have not changed so polling/run pushes don't clear in-progress input.
  const clarifyKey=state.issueDetailTab==='clarify'?issueClarifyViewKey(issue,project):'';
  if(clarifyKey&&clarifyKey===renderedIssueClarifyKey&&host.querySelector?.('.clarify-workspace'))return;
  const clarifyDraft=clarifyKey?captureIssueClarifyDraft(host):null;
  const expandedOperations=new Set(Array.from(host.querySelectorAll('details[data-issue-operation][open]'),el=>el.dataset.issueOperation));
  const operations=state.issueDetailTab==='operations'?operationsPane(issue):'';
  const panes={conversations:'<div class="detail-empty">Loading linked sessions…</div>',overview:overviewPane(issue,data),speckit:'<div class="detail-empty">Loading Spec Kit…</div>',operations,clarify:clarifyPane(issue,project),sop:sopPane(issue,data),artifacts:artifactsPane(data),delivery:deliveryPane(issue,data),acceptance:acceptancePane(issue,data),activity:activityPane(issue,data)};
  $('#issueDetailDrawer')?.classList.toggle('is-speckit-studio',state.issueDetailTab==='speckit');
  host.innerHTML=panes[state.issueDetailTab]||'<div class="detail-empty">No content</div>';
  window.AgentFlowHarnessIcons?.hydrate?.(host);
  if(!issueProjectWritable(issue.projectId)){
    const writes=['edit-issue','delete-issue','close-issue','reopen-issue','pause-run','resume-run',
      'dispatch-issue','retrigger-issue','rerun-from-here','pass-node','no-sop-bind','no-sop-run',
      'push-tapd','resync-tapd','sop-assignee','start-clarify','stop-clarify','reclarify','retry-clarify','continue-clarify'];
    host.querySelectorAll(writes.map(name=>'[data-'+name+']').join(',')).forEach(control=>{
      control.disabled=true;
      control.title='Read-only access to this project';
    });
  }
  host.querySelectorAll('details[data-issue-operation]').forEach(el=>{el.open=expandedOperations.has(el.dataset.issueOperation)});
  const commentForm=host.querySelector('[data-issue-comment]');
  if(commentForm){
    const input=commentForm.elements.body;
    input.oninput=()=>issueCommentDrafts.set(issue.id,input.value);
    commentForm.onsubmit=event=>{event.preventDefault();void submitIssueComment(issue.id,commentForm)};
  }
  if(state.issueDetailTab==='conversations')void renderIssueConversations(issue,host);
  if(state.issueDetailTab==='speckit')window.renderIssueSpecKitTab?.(issue,host);
  renderedIssueClarifyKey=clarifyKey;
  host.querySelectorAll('[data-edit-issue]').forEach(b=>b.onclick=()=>{
    const scrollTop=host.scrollTop;
    closeIssueDrawer();
    openIssue(issue);
    rememberIssueEditReturn(issue.id,scrollTop);
  });
  host.querySelectorAll('[data-dispatch-issue]').forEach(b=>b.onclick=()=>triggerIssue(b.dataset.dispatchIssue,b.dataset.workflow));
  host.querySelectorAll('[data-retrigger-issue]').forEach(b=>b.onclick=()=>retriggerIssue(b.dataset.retriggerIssue,b.dataset.workflow));
  host.querySelectorAll('[data-chat-issue]').forEach(b=>b.onclick=()=>openIssueInChatById(b.dataset.chatIssue));
  const noSOPWorkflow=()=>host.querySelector('[data-no-sop-workflow]')?.value||'';
  host.querySelectorAll('[data-no-sop-bind]').forEach(b=>b.onclick=()=>addIssueSOP(b.dataset.noSopBind,noSOPWorkflow()));
  host.querySelectorAll('[data-no-sop-run]').forEach(b=>b.onclick=()=>triggerIssue(b.dataset.noSopRun,noSOPWorkflow()));
  host.querySelectorAll('[data-rerun-from-here]').forEach(b=>b.onclick=()=>openRerunFromNode((b.dataset.run&&(state.data.runs||[]).find(r=>r.id===b.dataset.run))||data.run,b.dataset.rerunFromHere));
  host.querySelectorAll('[data-toggle-sop-row]').forEach(el=>el.onclick=e=>{
    if(e.target.closest('button,a,select,input,.user-combobox'))return;
    const id=el.dataset.toggleSopRow;
    state.issueSOPOpen=state.issueSOPOpen===id?'':id;
    renderIssueDetailTab();
  });
  bindUserSearches(host);
  host.querySelectorAll('[data-sop-assignee] input[type="hidden"]').forEach(input=>input.onchange=()=>setIssueSOPOwner(issue.id, input.closest('[data-sop-assignee]').dataset.sopAssignee, Number(input.value)||0));
  host.querySelectorAll('[data-push-tapd]').forEach(b=>b.onclick=()=>pushIssueToTAPDFromDetail(b.dataset.pushTapd));
  host.querySelectorAll('[data-resync-tapd]').forEach(b=>b.onclick=()=>resyncTAPDIssueById(b.dataset.resyncTapd));
  host.querySelectorAll('[data-reopen-issue]').forEach(b=>b.onclick=()=>reopenDeliveredIssue(b.dataset.reopenIssue));
  host.querySelectorAll('[data-delete-issue]').forEach(b=>b.onclick=()=>deleteIssueById(b.dataset.deleteIssue||issue.id));
  bindIssueDeletionContext(host);
  host.querySelectorAll('[data-close-issue]').forEach(b=>b.onclick=()=>closeIssueById(b.dataset.closeIssue||issue.id));
  host.querySelectorAll('[data-resume-run]').forEach(b=>b.onclick=()=>resumeRun(b.dataset.resumeRun,b));
  host.querySelectorAll('[data-pause-run]').forEach(b=>b.onclick=()=>pauseRun(b.dataset.pauseRun));
  host.querySelectorAll('[data-open-run]').forEach(b=>b.onclick=e=>{e.stopPropagation();openRunFromId(b.dataset.openRun,{forceRuns:true})});
  host.querySelectorAll('[data-open-logs]').forEach(b=>b.onclick=()=>openRunFromId(b.dataset.openLogs,{forceRuns:true}));
  host.querySelectorAll('[data-rerun-from-here]').forEach(b=>b.onclick=()=>openRerunFromNode(cachedRun(b.dataset.run),b.dataset.rerunFromHere));
  host.querySelectorAll('[data-export-logs]').forEach(b=>b.onclick=()=>downloadRunLogs(b.dataset.exportLogs));
  host.querySelectorAll('[data-artifact]').forEach(b=>b.onclick=()=>previewArtifact(data.run,b.dataset.artifact,b));
  host.querySelectorAll('[data-start-clarify]').forEach(b=>b.onclick=()=>openIssueClarification(true));
  host.querySelectorAll('[data-continue-clarify]').forEach(b=>b.onclick=()=>{
    const current=state.issueDetailData?.issue;
    if(current?.clarification?.lastError){retryIssueClarifyTurn();return;}
    sendIssueClarification();
  });
  host.querySelectorAll('[data-stop-clarify]').forEach(b=>b.onclick=()=>stopIssueClarification(issue.id));
  host.querySelectorAll('[data-retry-clarify]').forEach(b=>b.onclick=()=>retryIssueClarificationWriteBack());
  host.querySelectorAll('[data-retry-clarify-turn]').forEach(b=>b.onclick=()=>retryIssueClarifyTurn());
  host.querySelectorAll('[data-reclarify]').forEach(b=>b.onclick=()=>openIssueClarification(false,true));
  host.querySelectorAll('.issue-clarify-option').forEach(b=>b.onclick=()=>{
    if(b.dataset.multi==='true'){
      b.classList.toggle('selected');
    }else{
      const wasSelected=b.classList.contains('selected');
      b.parentElement.querySelectorAll('.issue-clarify-option').forEach(x=>x.classList.remove('selected'));
      if(!wasSelected)b.classList.add('selected');
    }
  });
  host.querySelectorAll('[data-clarify-model]').forEach(picker=>bindClarifyModelPicker(picker,issue));
  bindWaitingActions(host);
  if(state.issueDetailTab==='clarify'&&issueClarifying(issue.id))restoreIssueClarifyThinking(issue.id);
  if(clarifyDraft)restoreIssueClarifyDraft(host,clarifyDraft);
}
function drawerFact(label,value,title){return `<div class="detail-fact"><span>${label}</span><b title="${escapeHTML(title||value||'')}">${value===''||value==null?'—':value}</b></div>`}
function clarificationOverviewCard(issue){
  const c=issue.clarification||{},source=issue.source==='gongfeng'?'Gongfeng':issue.source==='tapd'?'TAPD':'Orqestra';
  if(issueClarifying(issue.id)||c.status==='analyzing'){
    return `<div class="clarify-overview"><span>…</span><div><b>${'Clarification is running in the background'}</b><small>${'Closing this page will not interrupt it. Click View to follow the progress.'}</small></div><button class="button ghost small" data-start-clarify>${'View'}</button></div>`;
  }
  if(c.status==='ready'&&c.summary){
    const failed=c.writeBackStatus==='failed';
    const pending=c.writeBackStatus==='pending';
    const cls=failed||pending?'failed':'ready';
    const title=failed?"Clarification complete, write-back failed":pending?"Clarification complete, write-back waiting for confirmation":`Clarified · ${c.writeBackStatus==='succeeded'?`Written back to ${source}`:"Summary saved"}`;
    return `<div class="clarify-overview ${cls}"><span>${failed||pending?'!':'✓'}</span><div><b>${title}</b><small>${escapeHTML((c.summary||'').slice(0,120))}${c.summary&&c.summary.length>120?'…':''}</small></div><button class="button ghost small" data-start-clarify>View</button></div>`;
  }
  if(c.status==='in_progress'){
    return `<div class="clarify-overview"><span>…</span><div><b>Clarification in progress</b><small>Continue answering the key questions; your progress is saved and does not block triggering the LOOP.</small></div><button class="button ghost small" data-start-clarify>Continue</button></div>`;
  }
  return `<div class="clarify-overview"><span>?</span><div><b>Unclear description?</b><small>Clarify key details using the original work item and code</small></div><button class="button ghost small" data-start-clarify>Help clarify</button></div>`;
}
function setIssueClarifyTab(){
  state.issueDetailTab='clarify';
  $$('#issueDetailTabs .drawer-tab').forEach(b=>b.classList.toggle('active',b.dataset.dtab==='clarify'));
}
const CLARIFY_AUTO_PROMPTS=[
  ["Check this work item's description and related code, and tell me what key information is missing.","Review the work item's description and relevant code, then identify the key information still missing."],
  ["Continue checking based on the existing clarification. What important information still needs to be added?",'Review the existing clarification and identify any important information still missing.']
];
function clarifyAutoPrompt(index){return CLARIFY_AUTO_PROMPTS[index]?.[1]||CLARIFY_AUTO_PROMPTS[index]?.[0]||'';}
function isClarifyAutoPrompt(text){return CLARIFY_AUTO_PROMPTS.some(prompt=>prompt.includes(text));}
function clarifyKickoffPending(issue){
  const c=issue?.clarification||{};
  if(c.status==='ready'||c.status==='in_progress')return false;
  return !(c.questions||[]).length;
}
function openIssueClarification(autoStart=false,restart=false){
  const issue=state.issueDetailData?.issue;if(!issue)return;
  setIssueClarifyTab();
  if(issueClarifying(issue.id)&&!restart){
    renderIssueDetailTab();
    restoreIssueClarifyThinking(issue.id);
    attachIssueClarifyStream(issue.id);
    return;
  }
  issue.clarification=issue.clarification||{};
  if(restart||!issue.clarification.status||issue.clarification.status==='needs_user'||issue.clarification.status==='analyzing'){
    if(restart)issue.clarification.questions=[];
  }
  renderIssueDetailTab();
  if(autoStart&&issue.clarification.status==='analyzing')attachIssueClarifyStream(issue.id);
  else if(autoStart&&clarifyKickoffPending(issue))void sendIssueClarification(clarifyAutoPrompt(0));
  else if(restart)void sendIssueClarification(clarifyAutoPrompt(1));
}
function collectIssueClarifyReply(){
  const parts=[];
  $$('.issue-clarify-question').forEach(row=>{
    const question=row.querySelector('b')?.textContent||'';
    const selected=[...row.querySelectorAll('.issue-clarify-option.selected')].map(x=>x.textContent.trim());
    const other=row.querySelector('.issue-clarify-other')?.value.trim();
    const answers=[...selected,...(other?[other]:[])];
    if(answers.length)parts.push(`${question} ${answers.join(', ')}`);
  });
  const extra=$('#issueClarifyInput')?.value.trim();
  if(extra)parts.push(extra);
  return parts.join('\n');
}
function retryIssueClarifyTurn(){
  const issue=state.issueDetailData?.issue;if(!issue)return;
  const last=(issue.clarification?.history||[]).filter(h=>h.role==='user').pop();
  sendIssueClarification(last?.content||clarifyAutoPrompt(0));
}
function issueClarifyThinking(ev,issueId){
  const job=issueId?issueClarifyJobs.get(issueId):null;
  if(job)job.thinking.push(ev);
  const box=$('#issueClarifyThinking');if(!box)return;
  if(job&&state.issueDetailData?.issue?.id!==issueId)return;
  appendIssueClarifyThought(box,ev);
}
function appendIssueClarifyThought(box,ev){
  if(ev.kind!=='tool'&&clarifyThoughtShouldHide(ev&&ev.text))return;
  box.hidden=false;
  const row=document.createElement('div');
  row.className=`think-row ${ev.kind==='tool'?'think-tool':(ev.kind==='status'?'think-status':'think-idea')}`;
  row.innerHTML=`<span class="think-icon">${ev.kind==='tool'?'🔍':(ev.kind==='status'?'⏳':'💭')}</span><span class="think-text">${escapeHTML(ev.kind==='tool'?`${clarifyToolLabel(ev.tool)}${ev.detail?' · '+ev.detail:''}`:(ev.text||''))}</span>`;
  box.appendChild(row);box.scrollTop=box.scrollHeight;
}
function restoreIssueClarifyThinking(issueId){
  const job=issueClarifyJobs.get(issueId),box=$('#issueClarifyThinking');
  if(!box)return;
  if(job){
    box.innerHTML='';
    job.thinking.forEach(ev=>appendIssueClarifyThought(box,ev));
  }
  const button=$('[data-continue-clarify]'),stop=$('[data-stop-clarify]'),hint=$('#issueClarifyHint');
  if(button){button.disabled=true;button.textContent="Analyzing…"}
  if(stop)stop.hidden=false;
  if(hint)hint.textContent="Analyzing in the background; closing the page won't interrupt it";
}
function stopIssueClarification(issueId){
  const job=issueClarifyJobs.get(issueId);
  if(job)job.stopping=true;
  api(`/api/issues/${encodeURIComponent(issueId)}/chat-clarify/cancel`,{method:'POST',body:'{}'}).catch(()=>{});
  if(job?.abort)job.abort.abort();
}
async function attachIssueClarifyStream(issueId){
  if(!issueId)return;
  const existing=issueClarifyJobs.get(issueId);
  if(existing?.abort&&!existing.abort.signal.aborted&&existing.attached)return;
  const abort=new AbortController();
  const job={abort,thinking:existing?.thinking||[],attached:true};
  issueClarifyJobs.set(issueId,{...job});
  renderIssues();
  try{
    const resp=await fetch(`/api/issues/${encodeURIComponent(issueId)}/chat-clarify`,{headers:{Accept:'text/event-stream','X-Orqestra-Language':lfLang()},signal:abort.signal});
    if(resp.status===404){
      issueClarifyJobs.delete(issueId);
      return;
    }
    if(!resp.ok){let em=`HTTP ${resp.status}`;try{const d=await resp.json();em=d.error||em}catch{}throw new Error(em)}
    const data=await consumeIssueClarifyStream(resp,issueId);
    await applyIssueClarifyDone(issueId,data);
  }catch(err){
    if(err.name==='AbortError'){
      const current=issueClarifyJobs.get(issueId);
      if(current?.stopping)toast("Stopped this clarification round");
      return;
    }
    toast(`Clarification failed: ${err.message}`,'err');
    setIssueClarifyLastError(issueId,err.message);
  }finally{
    finishIssueClarifyJob(issueId,abort);
  }
}
function finishIssueClarifyJob(issueId,abort){
  const current=issueClarifyJobs.get(issueId);
  if(current?.abort===abort)issueClarifyJobs.delete(issueId);
  if(state.drawerOpen&&state.issueDetailData?.issue?.id===issueId)renderIssueDetailTab();
  renderIssues();
}
function setIssueClarifyLastError(issueId,message){
  const issue=state.issueDetailData?.issue;
  if(issue?.id!==issueId)return;
  issue.clarification=issue.clarification||{};
  issue.clarification.lastError=message||'';
}
async function applyIssueClarifyDone(issueId,data){
  if(!data||data.error)throw new Error(data?.error||"Analysis returned no result");
  let updated=data.issue;
  if(!updated){
    try{const detail=await api(`/api/issues/${encodeURIComponent(issueId)}`);updated=detail.issue}catch{}
  }
  if(updated){
    const idx=(state.data.issues||[]).findIndex(x=>x.id===updated.id);if(idx>=0)state.data.issues[idx]=updated;
    if(state.issueDetailData?.issue?.id===issueId)state.issueDetailData.issue=updated;
  }
  if(state.drawerOpen&&state.issueDetailData?.issue?.id===issueId)renderIssueDetailTab();
  else{
    renderIssues();
    if($('#dashboardView')?.classList.contains('active'))renderDashboard();
  }
  const result=parseClarifyPayload(data);
  if(result.ready){
    const wb=updated?.clarification?.writeBackStatus;
    if(wb==='pending')toast("Clarification complete. Confirm the summary before writing back to the original issue",'ok');
    else if(wb==='succeeded')toast("Clarification complete and written back to the original issue",'ok');
    else toast("Clarification complete; summary saved",'ok');
  }
  else toast("Clarification updated. You can come back to add more",'ok');
}
async function consumeIssueClarifyStream(resp,issueId){
  const reader=resp.body.getReader(),decoder=new TextDecoder();let buffer='',done=null;
  const dispatch=(event,dataStr)=>{let payload={};try{payload=JSON.parse(dataStr)}catch{}if(event==='thought')issueClarifyThinking(payload,issueId);else if(event==='done')done=payload;else if(event==='error')done={error:payload.error||"Analysis failed"}};
  for(;;){
    const next=await reader.read();if(next.done)break;
    buffer+=decoder.decode(next.value,{stream:true});let idx;
    while((idx=buffer.indexOf('\n\n'))>=0){const chunk=buffer.slice(0,idx);buffer=buffer.slice(idx+2);let event='message',data='';chunk.split('\n').forEach(line=>{if(line.startsWith('event:'))event=line.slice(6).trim();else if(line.startsWith('data:'))data+=line.slice(5).trim()});if(data)dispatch(event,data)}
  }
  return done||{error:"Analysis returned no result"};
}
async function sendIssueClarification(initialMessage=''){
  const issue=state.issueDetailData?.issue;if(!issue)return;
  const issueId=issue.id;
  if(issueClarifyJobs.has(issueId)&&issueClarifyJobs.get(issueId)?.attached)return toast('Clarification is already running in the background');
  if(issue.clarification?.status==='analyzing'&&!initialMessage){
    attachIssueClarifyStream(issueId);
    return;
  }
  const picker=$('#issueDetailBody [data-clarify-model]');
  await picker?.modelPickerReady;
  if(state.issueDetailData?.issue?.id!==issueId||issueClarifyJobs.get(issueId)?.attached)return;
  if(picker&&!picker.isConnected&&(!initialMessage||!state.drawerOpen||state.issueDetailTab!=='clarify'))return;
  const model=picker?.querySelector('[data-feature-model]')?.value||undefined;
  if(!model&&!initialMessage)return toast("No selectable models; check executors in personal settings");
  const msg=initialMessage||collectIssueClarifyReply();
  if(!msg)return toast("Select or enter an answer first");
  const c=issue.clarification||(issue.clarification={});
  rememberSubmittedClarifyDraft(issue,msg);
  c.lastError='';
  const prev=c.history||[];
  const last=prev[prev.length-1];
  const history=(last&&last.role==='user'&&last.content===msg)?prev.slice():[...prev,{role:'user',content:msg}];
  c.status='analyzing';
  c.history=history;
  const idxSeed=(state.data.issues||[]).findIndex(x=>x.id===issueId);if(idxSeed>=0)state.data.issues[idxSeed].clarification=c;
  const abort=new AbortController();
  issueClarifyJobs.set(issueId,{abort,thinking:[],attached:true});
  renderIssueDetailTab();
  renderIssues();
  try{
    const resp=await fetch(`/api/issues/${encodeURIComponent(issueId)}/chat-clarify`,{method:'POST',headers:{'Content-Type':'application/json','Accept':'text/event-stream','X-Orqestra-Language':lfLang()},body:JSON.stringify({message:msg,history,model}),signal:abort.signal});
    if(!resp.ok){let em=`HTTP ${resp.status}`;try{const d=await resp.json();em=d.error||em}catch{}throw new Error(em)}
    const data=(resp.headers.get('Content-Type')||'').includes('text/event-stream')?await consumeIssueClarifyStream(resp,issueId):await resp.json();
    await applyIssueClarifyDone(issueId,data);
  }catch(err){
    if(c.status==='analyzing')c.status=(c.questions||[]).length?'in_progress':'needs_user';
    if(err.name==='AbortError'){
      const current=issueClarifyJobs.get(issueId);
      if(current?.stopping)toast("Stopped this clarification round");
      return;
    }
    toast(`Clarification failed: ${err.message}`,'err');
    setIssueClarifyLastError(issueId,err.message);
  }finally{
    finishIssueClarifyJob(issueId,abort);
  }
}
async function retryIssueClarificationWriteBack(){
  const issue=state.issueDetailData?.issue;if(!issue)return;
  try{
    const updated=await api(`/api/issues/${encodeURIComponent(issue.id)}/clarification`,{method:'POST',body:JSON.stringify({ready:true,retry:true})});
    state.issueDetailData.issue=updated;
    const idx=(state.data.issues||[]).findIndex(x=>x.id===updated.id);
    if(idx>=0)state.data.issues[idx]=updated;
    renderIssueDetailTab();
    renderIssues();
    toast(updated.clarification?.writeBackStatus==='succeeded'?"Written back as a comment on the original issue. You can trigger the requirement now!":updated.clarification?.writeBackStatus==='pending'?"Summary saved, not yet written back to the original issue":`Write-back still failed: ${updated.clarification?.writeBackError||"Unknown error"}`,updated.clarification?.writeBackStatus==='succeeded'?'ok':'err');
  }catch(e){toast(e.message,'err')}
}
async function closeIssueById(issueId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId);
  if(!issue)return toast("Requirement not found");
  if(issueManuallyClosed(issue)||issueTrackerClosed(issue))return toast("This requirement is already closed");
  if(!issueCanClose(issue))return toast('Stop clarification or the active LOOP before closing this requirement','err');
  const ok=await afConfirm({
    title:'Close requirement',
    message:`Close requirement “${issue.title||issue.id}”? You can still view it under the Closed status filter.`,
    confirmText:'Close'
  });
  if(!ok)return;
  try{
    const updated=await api(`/api/issues/${encodeURIComponent(issueId)}/close`,{method:'POST'});
    const idx=(state.data.issues||[]).findIndex(i=>i.id===issueId);
    if(idx>=0)state.data.issues[idx]=updated;
    if(state.issueDetailData?.issue?.id===issueId){
      state.issueDetailData.issue=updated;
      renderIssueDetailTab();
    }
    renderIssues();
    toast("Requirement closed",'ok');
  }catch(err){
    toast(err.message,'err');
  }
}
async function resyncTAPDIssueById(issueId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||state.issueDetailData?.issue;
  if(!issue)return toast("Requirement not found");
  if(issue.source!=='tapd'||!issue.externalRef?.externalId)return toast("Only TAPD requirements can be synced again");
  try{
    const updated=await api(`/api/issues/${encodeURIComponent(issueId)}/resync-tapd`,{method:'POST'});
    const idx=(state.data.issues||[]).findIndex(i=>i.id===issueId);
    if(idx>=0)state.data.issues[idx]=updated;
    if(state.issueDetailData?.issue?.id===issueId){
      state.issueDetailData.issue=updated;
      renderIssueDetailTab();
    }
    renderIssues();
    toast("Synced the latest content from TAPD",'ok');
  }catch(err){
    toast(err.message,'err');
  }
}
function issueProgressActionsHTML(issue,run,{includeIssueActions=false}={}){
  const writable=issueProjectWritable(issue.projectId);
  const workflowActions=[],logActions=[],issueActions=[];
  if(run){
    const runId=escapeHTML(run.id);
    if(writable&&!gongfengIssueClosed(issue)&&!run.pauseRequested)workflowActions.push(refreshRunSOPButtonHTML(run));
    if(writable&&!issueExecutionBlocked(issue)){
      if(run.status==='failed')workflowActions.push(triggerSOPButton(issue,{ghost:true,text:"Trigger entire LOOP from the start"}));
    }
    logActions.push(`<button class="button ghost small" data-open-logs="${runId}">View run &amp; logs</button>`);
    logActions.push(`<button class="button ghost small" data-export-logs="${runId}">Export all worker logs</button>`);
  }
  if(includeIssueActions&&writable){
    if(!issueManuallyClosed(issue))issueActions.push('<button class="button ghost small" data-edit-issue>Edit requirement</button>');
    if(issueCanPushTAPD(issue))issueActions.push(`<button class="button ghost small" data-push-tapd="${escapeHTML(issue.id)}">Sync to TAPD</button>`);
    if(issueCanClose(issue)&&issue.status!=='done'&&!issueManuallyClosed(issue)&&!issueTrackerClosed(issue)&&!deliveryLocked(issue))issueActions.push(`<button class="button ghost small" data-close-issue="${escapeHTML(issue.id)}">Close requirement</button>`);
    issueActions.push(issueDeleteControlHTML(issue));
    if(issue.source==='tapd'&&issue.externalRef?.externalId)issueActions.push(`<button class="button ghost small" data-resync-tapd="${escapeHTML(issue.id)}">Sync from TAPD</button>`);
  }
  if(includeIssueActions&&issue.externalRef?.externalUrl)issueActions.push(`<a class="button ghost small" href="${escapeHTML(safeURL(issue.externalRef.externalUrl))}" target="_blank" rel="noopener noreferrer">Open external link ↗</a>`);
  const group=(title,items)=>items.some(Boolean)?`<div class="issue-action-group"><span>${title}</span><div class="issue-action-group-buttons">${items.filter(Boolean).join('')}</div></div>`:'';
  const groups=[group("Workflow",workflowActions),group("Troubleshooting log",logActions),group("Requirements",issueActions)].filter(Boolean);
  return groups.length?`<div class="issue-action-groups">${groups.join('')}</div>`:'';
}
// When there is no task or run yet, do not label it "Direct run" (a run started directly from the workflow designer or API).
function issueTriggerLabel(issue,data,convo){
  if(convo)return "Conversation workspace";
  if(data.task||data.run)return taskTriggerInfo(data.task).label;
  return issueWithoutSOP(issue)?"Handled in chat":"Not triggered yet";
}
function overviewPane(issue,data){
  const project=(state.data.projects||[]).find(p=>p.id===issue.projectId),workflow=(state.data.workflows||[]).find(w=>w.id===(issue.workflowId||project?.workflowId)),repo=(state.data.repositories||[]).find(r=>r.id===(issue.repositoryId||project?.defaultRepositoryId));
  // Conversation workspaces are not LOOP runs: do not show run, log, or LOOP action controls.
  const convo=conversationWorkspaceIssue(issue,data.run);
  const run=convo?null:data.run,out=issueOutcome(issue),stage=issueCurrentStage(issue),task=data.task;
  const waitingId=run&&waitingNodeId(run);
  const isRunning=(run&&['queued','running','waiting'].includes(run.status))||(task&&['queued','dispatched','running'].includes(task.status));
  let actions='';
  if(convo)actions=conversationSessionButton(issue,data)+deliveryMRButtons(issue)+reopenDeliveredButton(issue,{cls:'button ghost small'});
  else if(issueManuallyClosed(issue)||deliveryLocked(issue))actions=reopenDeliveredButton(issue)+deliveryMRButtons(issue);
  else if(out.key==='waiting'&&run&&waitingId&&!gongfengIssueClosed(issue))actions=run.pauseRequested?pausedRunPanelHTML(run):humanDecisionPanelHTML(run.id,waitingId,run.nodes?.[waitingId],run.workflowSnapshot?.nodes?.find(n=>n.id===waitingId),run.workflowSnapshot?.nodes||[]);
  else if(run?.status==='failed')actions=issueExecutionBlocked(issue)?triggerSOPButton(issue):failedResumePanelHTML(run);
  else if(run?.status==='cancelled')actions=triggerSOPButton(issue);
  else if(canRetriggerIssue(issue,run))actions=retriggerButton(issue,run);
  else if(!isRunning&&out.key!=='active'&&out.key!=='closed')actions=triggerSOPButton(issue);
  if(run?.status==='running')actions+=`<button class="button ghost small" data-pause-run="${escapeHTML(run.id)}">Pause run</button>`;
  actions+=issueProgressActionsHTML(issue,run,{includeIssueActions:true});

  const ch=convo?conversationHeadState(issue):null;
  const actionRegion=`<div class="issue-outcome-actions" role="group" aria-label="${'Requirement actions'}">${actions}</div>`;
  const banner=ch?`<div class="issue-outcome conv-outcome ${escapeHTML(ch.tone)}"><span class="conv-outcome-kicker">Chat delivery</span><b>${escapeHTML(ch.label)}</b><p>${escapeHTML(ch.hint||'')}</p>${actionRegion}</div>`
    :`<div class="issue-outcome ${out.key}"><b>${escapeHTML(out.title)}</b><p>${escapeHTML(out.body)}</p>${actionRegion}</div>`;
  const facts=`<h3>${'Requirement information'}</h3><div class="detail-grid">${drawerFact("Assignee",escapeHTML(issueAssigneeName(issue)||"Unassigned"))}${drawerFact("Priority",issuePriorityLabel(issue.priority))}${drawerFact("Source",issueSourceLabel(issue))}${metricsIssueSource(issue)==='local'?drawerFact('TAPD reporting link',escapeHTML(issue.tapdId||'Unbound (still counted)')):''}${drawerFact("Trigger",escapeHTML(issueTriggerLabel(issue,data,convo)))}${drawerFact("Linked LOOP",convo?'None · edit directly in chat':(issueWithoutSOP(issue)?"No LOOP":escapeHTML(workflow?.name||"Not linked")))}${drawerFact("Repos",escapeHTML(repo?.name||"Not bound"))}${convo?drawerFact("Working branch",escapeHTML(conversationWorkBranchNames(issue,data)||'—')):drawerFact("Continue a branch",escapeHTML(storedIssueWorkBranch(issue)||'Create a new branch'))}</div>`;
  const description=issue.description?`<div class="markdown-body">${renderRequirementMarkdown(issue.description)}</div>`:'';
  const images=(data.images||[]).map(image=>{
    const url=`/api/issues/${encodeURIComponent(issue.id)}/images/${encodeURIComponent(image.id)}`;
    const name=escapeHTML(image.name||"Issue images");
    return `<li><a href="${url}" target="_blank" rel="noopener noreferrer"><img src="${url}" alt="${name}" loading="lazy"></a></li>`;
  }).join('');
  const gallery=images?`<ul class="issue-description-images" aria-label="Requirement images">${images}</ul>`:'';
  const content=description||gallery?`<div class="detail-desc issue-description">${description}${gallery}</div>`:'';
  return `<div class="detail-section">${banner}${facts}${content}${clarificationOverviewCard(issue)}</div>`;
}
function clarifyHistoryHTML(c){
  const rows=[];
  (c.history||[]).forEach(msg=>{
    const content=(msg.content||'').trim();
    if(!content)return;
    if(msg.role==='assistant'){
      let parsed={};try{parsed=JSON.parse(content)}catch{}
      const questions=(parsed.questions||[]).map(q=>`<li>${escapeHTML(q.question||'')}</li>`).join('');
      if(questions)rows.push(`<div class="clarify-turn ai"><span>Q</span><ul>${questions}</ul></div>`);
    }else if(!isClarifyAutoPrompt(content)){
      rows.push(`<div class="clarify-turn me"><span>A</span><p>${escapeHTML(content)}</p></div>`);
    }
  });
  if(!rows.length)return'';
  return `<details class="clarify-history"><summary>Clarification history (${rows.length})</summary><div class="clarify-turns">${rows.join('')}</div></details>`;
}
function clarifyPane(issue,project){
  const chatOnly=issueWithoutSOP(issue);
  const c=recoverClarifyView(issue.clarification||{}),source=issue.source==='gongfeng'?'Gongfeng issue':issue.source==='tapd'?'TAPD requirement':"Work item";
  if(c.status==='ready'&&submittedClarifyDraft?.issueId===issue.id)submittedClarifyDraft=null;
  const writeBack=c.writeBackStatus==='succeeded'?`Written back to ${source}`:c.writeBackStatus==='failed'?'Write-back failed':c.writeBackStatus==='skipped'?'Saved to Orqestra only':'';
  if(c.status==='ready'&&c.summary){
    const pending=c.writeBackStatus==='pending'&&(issue.source==='tapd'||issue.source==='gongfeng')&&issue.externalRef;
    const retry=c.writeBackStatus==='failed'?`<button class="button primary small" data-retry-clarify>Retry write-back</button>`:'';
    const confirm=pending?`<button class="button primary small" data-retry-clarify>Confirm write-back (add comment)</button>`:'';
    const external=issue.externalRef?.externalUrl?`<a class="button ghost small" href="${escapeHTML(safeURL(issue.externalRef.externalUrl))}" target="_blank" rel="noopener noreferrer">Open original ↗</a>`:'';
    const trigger=!pending&&!issueExecutionBlocked(issue)?triggerSOPButton(issue,{text:"Trigger requirement"}):'';
    const blockedHint=!pending&&issueExecutionBlocked(issue)?(issueTrackerClosed(issue)&&!issueManuallyClosed(issue)?closedTrackerHint(issue):deliveredHint(issue)):'';
    const stepGuide=pending?`<div class="clarify-next-step-callout"><div class="clarify-step-badge active"><span class="step-num">1</span><span>Confirm write-back (add comment)</span></div><span class="clarify-step-arrow">➔</span><div class="clarify-step-badge"><span class="step-num">2</span><span>${chatOnly?"Handle in chat":"Trigger requirement LOOP"}</span></div></div>`:'';
    const head=pending
      ?`<div class="clarify-ready-head"><span class="clarify-check warn">!</span><div><b>Confirm the clarification summary and write back</b><small>${chatOnly?'Confirm to add the conclusion as a comment on the original issue.':"Summary added to platform notes. After confirming write-back to the original issue (as a comment), you can trigger the requirement LOOP (the original description won't change)"}</small></div></div>${stepGuide}`
      :`<div class="clarify-ready-head"><span class="clarify-check">✓</span><div><b>Clarification complete${c.writeBackStatus==='succeeded'?` · Written back to ${source} comment`:''}</b><small class="${c.writeBackStatus==='failed'?'danger':''}">${escapeHTML(writeBack||"Summary saved to platform notes")}${chatOnly?'':'; ready to trigger the requirement LOOP'}</small></div></div>`;
    const actionTip=chatOnly?'':pending
      ?`<div class="clarify-action-hint">Confirm write-back (add comment) to trigger this requirement</div>`
      :(trigger?`<div class="clarify-action-hint ok">Click "Trigger requirement" to start execution</div>`:'');
    return `<div class="clarify-workspace">${head}${clarifyVisibleSummary(c.summary)?`<div class="clarify-summary">${escapeHTML(clarifyVisibleSummary(c.summary))}</div>`:''}${c.writeBackError?`<div class="clarify-error">${escapeHTML(c.writeBackError)}</div>`:''}${clarifyHistoryHTML(c)}<div class="clarify-actions">${confirm}${trigger}${blockedHint}${retry}${external}<button class="button ghost small" data-reclarify>Clarify another round</button>${actionTip}</div></div>`;
  }
  const questions=c.questions||[];
  const analyzing=issueClarifying(issue.id);
  const saved=clarifyAnswerDraft(issue);
  const questionHTML=analyzing?'':clarifyQuestionCardsHTML(questions,saved);
  const submittedHTML=analyzing?clarifySubmittedHTML(saved?.reply):'';
  if(c.status!=='in_progress'&&!analyzing){
    const intro=`<div class="clarify-orb">?</div><h3>Unclear description? Let's clarify together</h3><p>${chatOnly?'The analyst uses this issue and project code to identify questions that need a decision.':"Optional. The analyst only asks what blocks this item, using this project's code. You can start the LOOP without clarifying."}</p>`;
    return `<div class="clarify-workspace clarify-empty">${intro}<div class="clarify-start-row">${clarifyModelPickerHTML(false)}<button class="button primary" data-start-clarify>${'Start clarification'}</button></div></div>`;
  }
  const lastError=(!analyzing&&c.lastError)?`<div class="clarify-error req-clarify-retry"><span>${escapeHTML(c.lastError)}</span><button type="button" class="button primary small" data-retry-clarify-turn>Reanalyze</button></div>`:'';
  const rounds=(c.history||[]).filter(m=>m.role==='assistant').length;
  // Own text node so the sentence matches an English entry; a trailing count does not.
  const roundNote=(!analyzing&&!c.lastError)?`Clarified ${rounds||0} ${rounds===1?'round':'rounds'}.`:'';
  const nextHint=analyzing?"Analyzing in the background; closing details won't interrupt it":(c.lastError?"Last analysis didn't finish. You can rerun it":chatOnly?'Answer the questions and select Continue clarification to see the conclusion.':"After answering, click Continue clarifying. The analyst concludes when nothing blocks the work, and you can start the LOOP at any time.");
  const composerInput=analyzing?'':`<textarea id="issueClarifyInput" rows="3" placeholder="${questions.length?"Pick an answer above, or add details":"Add anything you think matters"}">${escapeHTML(saved?.extra||'')}</textarea>`;
  const issueLabel=issue.source==='gongfeng'?'issue':'requirement';
  const clarifyHeading=analyzing?`Analyzing this ${issueLabel}`:`Continue refining this ${issueLabel}`;
  return `<div class="clarify-workspace"><div class="clarify-intro"><span>AI</span><div><b>${clarifyHeading}</b><small>${analyzing?"Closing details won't interrupt it; reopen to keep following":"Each round asks only the 1–3 questions that matter, and only about this item"}</small></div>${clarifyModelPickerHTML(analyzing)}</div>${clarifyVisibleSummary(c.summary)?`<div class="clarify-summary compact">${escapeHTML(clarifyVisibleSummary(c.summary))}</div>`:''}${clarifyHistoryHTML(c)}${submittedHTML}${questionHTML}${lastError}<div id="issueClarifyThinking" class="req-thinking-stream" hidden></div><div class="issue-clarify-composer">${composerInput}<div><span id="issueClarifyHint">${nextHint}${roundNote?` <span>${roundNote}</span>`:''}</span><span><button class="button ghost small" data-stop-clarify ${analyzing?'':'hidden'}>Stop</button> <button class="button primary small" data-continue-clarify${analyzing?' disabled':''}>${analyzing?"Analyzing…":(c.lastError?"Reanalyze":"Continue clarifying")}</button></span></div></div></div>`;
}
function latestClarifyParsed(c){
  const rows=[...(c?.history||[])].reverse();
  for(const msg of rows){
    if(msg.role!=='assistant')continue;
    try{
      const parsed=JSON.parse(msg.content||'');
      if(parsed&&typeof parsed==='object'&&(parsed.questions||parsed.ready))return parsed;
    }catch{}
  }
  return null;
}
function clarifyVisibleSummary(s){
  const t=String(s||'').trim();
  if(!t)return '';
  const proto=clarifyExtractProtocol(t);
  if(proto&&( 'mcpCalls' in proto||'suggestedTitle' in proto||('summary' in proto&&'questions' in proto))){
    const head=t.charAt(0)==='{'||t.charAt(0)==='['?'':t.slice(0,t.indexOf('{')).trim();
    if(head&&!clarifyThoughtShouldHide(head))return head;
    const inner=String(proto.summary||'').trim();
    return inner&&!clarifyThoughtShouldHide(inner)?inner:'';
  }
  if(clarifyThoughtShouldHide(t))return '';
  return t;
}
function clarifyExtractProtocol(s){
  let t=String(s||'').trim();
  if(!t)return null;
  t=t.replace(/^```json\s*/i,'').replace(/^```\s*/,'').replace(/\s*```$/,'');
  const start=t.indexOf('{'),end=t.lastIndexOf('}');
  if(start<0||end<=start)return null;
  try{
    const m=JSON.parse(t.slice(start,end+1));
    return m&&typeof m==='object'?m:null;
  }catch{return null}
}
function recoverClarifyView(src){
  const c={...(src||{})};
  const proto=clarifyExtractProtocol(c.summary);
  if(proto){
    if(!(c.questions||[]).length&&Array.isArray(proto.questions)){
      c.questions=normalizeClarifyParsed(proto).questions;
    }
    c.summary=clarifyVisibleSummary(c.summary);
  }
  return c;
}
function clarifyThoughtShouldHide(s){
  let t=String(s||'').trim();
  if(!t)return false;
  t=t.replace(/^```json\s*/i,'').replace(/^```\s*/,'').replace(/\s*```$/,'');
  if(t.charAt(0)==='{'||t.charAt(0)==='[')return true;
  if(/"questions"\s*:/.test(t)&&(/"summary"\s*:/.test(t)||/"mcpCalls"\s*:/.test(t)))return true;
  const start=t.indexOf('{'),end=t.lastIndexOf('}');
  if(start<0||end<=start)return false;
  try{
    const m=JSON.parse(t.slice(start,end+1));
    if(!m||typeof m!=='object')return false;
    return 'mcpCalls' in m||'suggestedTitle' in m||('summary' in m&&'questions' in m);
  }catch{return false}
}
function plannedSOPNodes(lane,wf){
  if(lane?.stages?.length)return lane.stages;
  return (wf?.nodes||[]).map(n=>({nodeId:n.id,name:n.name||n.id,status:'pending'}));
}
// "Open session" for chat requirements: shown to authorized project members (read-only for non-creators), disabled if the session was deleted.
function conversationSessionButton(issue,data){
  const conv=data?.requirement?.conversation;
  const id=String(conv?.sessionId||issue.conversationSessionId||'').trim();
  if(!id)return '';
  if(conv?.sessionId&&conv.available===false)return '<button type="button" class="button ghost small" disabled title="The conversation that created this requirement has been deleted">Session deleted</button>';
  return `<a class="button primary small" href="${escapeHTML(issueConversationURL(issue,id))}" target="_blank" rel="noopener" title="Conversations you did not create open in read-only mode">Open session ↗</a>`;
}
// When the requirement snapshot hasn't loaded yet, read repos and work branches from workspace runs in the run list.
function conversationWorkspaceBranches(issue){
  const seen=new Set(),out=[];
  (state.data.runs||[]).filter(r=>r.kind==='workspace'&&r.executionContext?.issueId===issue.id).forEach(r=>{
    (r.repositories?.length?r.repositories:(r.repository?.name?[r.repository]:[])).forEach(rc=>{
      const key=`${rc.name}\u0000${rc.workBranch||''}`;
      if(!rc.name||seen.has(key))return;
      seen.add(key);out.push({repository:rc.name,webUrl:rc.webUrl,baseBranch:rc.baseBranch,workBranch:rc.workBranch});
    });
  });
  return out;
}
function conversationBranchList(issue,data){
  const conv=data?.requirement?.conversation;
  return conv?.branches?.length?conv.branches:conversationWorkspaceBranches(issue);
}
function conversationWorkBranchNames(issue,data){
  return [...new Set(conversationBranchList(issue,data).map(b=>b.workBranch).filter(Boolean))].join(', ');
}
// Keep slashes in branch names (matching GitHub and Gongfeng URLs); encode other characters as usual.
function gongfengRefPath(ref){return encodeURIComponent(String(ref||'')).replace(/%2F/gi,'/')}
function conversationRepoIsGitHub(webUrl){try{return new URL(String(webUrl||'')).hostname.toLowerCase()==='github.com'}catch{return false}}
function conversationRepoPlatform(webUrl){return conversationRepoIsGitHub(webUrl)?'GitHub':"Gongfeng"}
// Repo web URL + branch -> branch page; when a base branch exists, link to the compare page to inspect changes directly.
function gongfengBranchLinks(webUrl,work,base){
  const root=String(webUrl||'').trim().replace(/\.git$/,'').replace(/\/+$/,'');
  if(!root||!work||safeURL(root)==='#')return{tree:'',compare:''};
  const sep=conversationRepoIsGitHub(root)?'':'/-';
  return{tree:`${root}${sep}/tree/${gongfengRefPath(work)}`,compare:base&&base!==work?`${root}${sep}/compare/${gongfengRefPath(base)}...${gongfengRefPath(work)}`:''};
}
const conversationMRBadgeTone={merged:'success',integrated:'success',opened:'info',reopened:'info',closed:'neutral'};
// Summarize chat requirements by repository: work branch -> target branch, PR/MR, and status on one card, with direct links to the git platform.
function conversationRepoCards(issue,data){
  const branches=conversationBranchList(issue,data);
  const mrs=deliveryMRList(issue);
  const pathOf=url=>{try{return new URL(url).pathname.replace(/^\/+|\/+$/g,'').replace(/\.git$/,'')}catch{return ''}};
  const lower=s=>String(s||'').toLowerCase();
  const cards=branches.map(b=>({name:b.repository||"Repository",path:pathOf(b.webUrl),webUrl:b.webUrl,work:b.workBranch,base:b.baseBranch,mrs:[]}));
  mrs.forEach(mr=>{
    const project=String(mr.project||''),repo=lower(mr.repository||project.split('/').pop());
    let card=cards.find(c=>(project&&lower(c.path)===lower(project))||lower(c.name)===repo);
    if(!card){card={name:mr.repository||project.split('/').pop()||"Repository",path:project,webUrl:'',work:'',base:'',mrs:[]};cards.push(card)}
    const mrRoot=String(mr.url||'').match(/^(https?:\/\/.+?)\/(?:(?:-\/)?merge_requests|pull)\//)?.[1];
    if(!card.webUrl&&mrRoot)card.webUrl=mrRoot;
    if(!card.path)card.path=project;
    card.mrs.push(mr);
  });
  if(!cards.length)return '<div class="detail-empty compact">Workspace records were cleaned up; no repository or branch info available</div>';
  const directPush=String(issue.status||'').toLowerCase()==='in_review';
  const newTab='target="_blank" rel="noopener noreferrer"';
  return `<div class="conv-repos">${cards.map(c=>{
    const mr=c.mrs[c.mrs.length-1],state=String(mr?.state||'').toLowerCase();
    const target=mr?.targetBranch||c.base||'';
    const links=gongfengBranchLinks(c.webUrl,c.work,target);
    const platform=conversationRepoPlatform(c.webUrl),mrWord=platform==='GitHub'?'PR':'MR';
    const root=safeURL(String(c.webUrl||'').trim().replace(/\.git$/,'').replace(/\/+$/,''));
    const ns=c.path&&lower(c.path).endsWith(`/${lower(c.name)}`)?c.path.slice(0,-c.name.length):'';
    const nameHTML=`${ns?`<span>${escapeHTML(ns)}</span>`:''}<b>${escapeHTML(c.name)}</b>`;
    const repoPath=c.path||c.name;
    const name=root&&root!=='#'?`<a class="conv-repo-name" href="${escapeHTML(root)}" ${newTab} title="${escapeHTML(`Open repository ${repoPath} in ${platform}`)}">${nameHTML}</a>`:`<div class="conv-repo-name">${nameHTML}</div>`;
    const badge=mr?`<span class="hui-badge" data-size="sm" data-tone="${conversationMRBadgeTone[state]||'neutral'}"><span class="hui-badge-label">${mrWord} ${escapeHTML(deliveryMRStateText[state]||"Status unknown")}</span></span>`
      :`<span class="hui-badge" data-size="sm" data-tone="${directPush?'info':'muted'}"><span class="hui-badge-label">${directPush?"Pushed directly":`No ${mrWord} submitted`}</span></span>`;
    const work=c.work?(links.tree?`<a class="conv-branch" href="${escapeHTML(safeURL(links.tree))}" ${newTab} data-i18n-data data-i18n-data-attrs="title" title="${escapeHTML(`Open branch ${c.work} in ${platform}`)}">${escapeHTML(c.work)}</a>`:`<span class="conv-branch" data-i18n-data>${escapeHTML(c.work)}</span>`):'<span class="conv-branch is-empty">No working branch recorded</span>';
    const tail=!target?'':target===c.work?'<span class="conv-flow-note">Committed directly to this branch</span>':`<span class="conv-arrow" aria-hidden="true">→</span><span class="conv-branch is-base" title="Target branch">${escapeHTML(target)}</span>`;
    const flow=`<div class="conv-repo-flow">${work}${tail}</div>`;
    const acts=[
      ...c.mrs.map(m=>{const pr=/\/pull\/\d+/.test(String(m.url||'')),iid=m.iid||String(m.url).match(/(?:merge_requests|pull)\/(\d+)/)?.[1]||'';return `<a class="button ghost small" href="${escapeHTML(safeURL(m.url))}" ${newTab}>${escapeHTML(iid?(pr?`PR #${iid}`:`MR !${iid}`):(pr?"Open PR":"Open MR"))} ↗</a>`}),
      links.compare?`<a class="button ghost small" href="${escapeHTML(safeURL(links.compare))}" ${newTab} data-i18n-data-attrs="title" title="${escapeHTML(target)}...${escapeHTML(c.work)}">View changes ↗</a>`:''
    ].filter(Boolean).join('');
    return `<div class="conv-repo"><div class="conv-repo-head">${name}${badge}</div>${flow}${acts?`<div class="conv-repo-actions">${acts}</div>`:''}</div>`;
  }).join('')}</div>`;
}
// Stage card for chat requirements: green when merged, blue when in progress; neutral if closed without merging so it isn't treated as delivered.
function conversationHeadState(issue){
  const st=issueCurrentStage(issue);
  if(issueManuallyClosed(issue))return{tone:'',label:'Issue closed',hint:'Manually closed in Orqestra. Reopen it to continue.'};
  if(issueTrackerClosed(issue)&&!issueMergedDelivery(issue))return{tone:'',label:st.label,hint:"External work item closed"};
  if(deliveryLocked(issue)){
    const merged=issueMergedDelivery(issue);
    return{tone:merged?'closed':'',label:st.label,hint:st.label==="Merged into base"?"The MR submitted in the chat was merged into the integration branch but isn't in the default branch yet":merged?"The MR submitted in the chat was merged; the requirement is delivered":"The requirement has ended; reopen it to continue"};
  }
  const c=conversationIssueStage(issue);
  return{tone:c.ended?'':c.key,label:c.label,hint:c.hint};
}
// Chat requirements that edit code directly have no LOOP nodes, so show chat delivery: stage, session link, and per-repo branches/MRs.
function conversationDeliveryHTML(issue,data){
  const head0=conversationHeadState(issue);
  const actions=[conversationSessionButton(issue,data),reopenDeliveredButton(issue,{cls:'button ghost small'})].join('');
  const head=`<div class="issue-outcome conv-outcome ${escapeHTML(head0.tone)}"><span class="conv-outcome-kicker">Chat delivery</span><b>${escapeHTML(head0.label)}</b><p>${escapeHTML(head0.hint||'')}</p>${actions?`<div class="issue-outcome-actions">${actions}</div>`:''}</div>`;
  return `<div class="detail-section">${head}</div><div class="detail-section"><h3>Code delivery<span class="sub">Edited directly in the conversation workspace without a LOOP run</span></h3>${conversationRepoCards(issue,data)}</div>`;
}
// Code delivery for chat requirements: uses the same repo cards as execution progress, pointing delivery to the session rather than a nodeless workspace run.
function deliveryPane(issue,data){
  if(!conversationWorkspaceIssue(issue,data.run))return sopDeliveryPane(issue,data);
  return `<div class="detail-section"><h3>Repositories &amp; branches<span class="sub">Repositories checked out in the conversation workspace</span></h3>${conversationRepoCards(issue,data)}</div><div class="detail-section"><h3>Delivery method<span class="sub">Edited directly in the conversation workspace without a LOOP run</span></h3><div class="issue-outcome-actions">${conversationSessionButton(issue,data)||'<span class="muted">No linked session</span>'}</div></div>`;
}
function noSOPPaneHTML(issue){
  const opts=runnableWorkflowOptions();
  const blocked=issueExecutionBlocked(issue);
  const picker=opts.length
    ?`<div class="no-sop-switch"><select class="select" data-no-sop-workflow aria-label="Select LOOP">${opts.map(w=>`<option value="${escapeHTML(w.id)}" data-i18n-skip>${escapeHTML(w.name)}</option>`).join('')}</select><button class="button ghost small" data-no-sop-bind="${escapeHTML(issue.id)}">Bind only</button>${blocked?'':`<button class="button ghost small" data-no-sop-run="${escapeHTML(issue.id)}">Bind &amp; trigger</button>`}</div>`
    :'<p class="muted">No runnable LOOPs in this project yet.</p>';
  return `<div class="detail-section"><div class="issue-outcome conv-outcome"><span class="conv-outcome-kicker">No LOOP</span><b>This requirement does not use a LOOP</b><p>Clarify the requirement and edit code directly in chat; scheduled tasks will not auto-claim it.</p><div class="issue-outcome-actions"><button class="button primary small" data-chat-issue="${escapeHTML(issue.id)}">Handle in chat</button></div></div></div><div class="detail-section"><h3>Switch to LOOP delivery<span class="sub">Once bound, this requirement follows the LOOP and joins scheduled triggers</span></h3>${picker}</div>`;
}
function sopPane(issue,data){
  if(conversationWorkspaceIssue(issue,data.run))return conversationDeliveryHTML(issue,data);
  if(issueWithoutSOP(issue))return noSOPPaneHTML(issue);
  const snap=data.requirement||{};
  const lanes=snap.lanes||clientIssueLanes(issue);
  const overall=snap.overall||{};
  const out=issueOutcome(issue);
  const run=data.run;
  const workflow=(state.data.workflows||[]).find(w=>w.id===(issue.workflowId||defaultSOPForIssue(issue)));
  const waitingId=run&&waitingNodeId(run);
  const nodes=run?.workflowSnapshot?.nodes||workflow?.nodes||[];
  let actions='';
  if(issueManuallyClosed(issue)||deliveryLocked(issue))actions=reopenDeliveredButton(issue)+deliveryMRButtons(issue);
  else if(out.key==='waiting'&&waitingId&&!gongfengIssueClosed(issue))actions=run.pauseRequested?pausedRunPanelHTML(run):humanDecisionPanelHTML(run.id,waitingId,run.nodes?.[waitingId],nodes.find(n=>n.id===waitingId),nodes);
  else if(run?.status==='failed')actions=issueExecutionBlocked(issue)?triggerSOPButton(issue):failedResumePanelHTML(run);
  else if(run?.status==='cancelled')actions=triggerSOPButton(issue);
  if(run?.status==='running')actions+=`<button class="button ghost small" data-pause-run="${escapeHTML(run.id)}">Pause run</button>`;
  actions+=issueProgressActionsHTML(issue,run);
  const overallFacts=`<div class="req-overall ${out.key}"><b>${escapeHTML(out.title)}</b><p>${overall.runCount||0} total ${overall.runCount===1?'run':'runs'} · ${formatTokens(overall.tokens||0)} tokens · Cycle ${overall.cycleDurationMs?duration(overall.cycleDurationMs):'—'}</p>${actions?`<div class="issue-outcome-actions">${actions}</div>`:''}</div>`;
  const bound=lanes.filter(l=>!l.orphan);
  const orphans=lanes.filter(l=>l.orphan);
  const busy=bound.find(l=>['active','waiting','attention'].includes(l.status));
  const openId=state.issueSOPOpen||busy?.workflowId||bound[0]?.workflowId||issue.workflowId||'';
  const cards=bound.map((lane,idx)=>{
    const wf=(state.data.workflows||[]).find(w=>w.id===lane.workflowId);
    const laneRun=lane.latestRunId?(state.data.runs||[]).find(r=>r.id===lane.latestRunId):null;
    const open=openId===lane.workflowId;
    const stageRows=(stages,depth)=>(stages||[]).map(n=>`<div class="node-progress-row${depth?' is-child-stage':''}"${depth?` style="padding-left:${depth*20}px"`:''}><span class="node-name">${depth?'└ ':''}${escapeHTML(n.name||n.nodeId)}</span><div class="node-progress-track"><i style="width:${['succeeded','failed','skipped'].includes(n.status)?100:n.status==='running'||n.status==='waiting_approval'?55:0}%;background:${n.status==='succeeded'?'#34d399':n.status==='failed'?'#f87171':n.status==='waiting_approval'?'#fbbf24':n.status==='running'?'#5b8cff':'#64748b'}"></i></div><span class="status ${n.status}" style="flex-shrink:0">${statusText(n.status)||"Not started"}</span>${n.childRunId?`<button type="button" class="button ghost small" data-open-run="${escapeHTML(n.childRunId)}" title="View this child LOOP run">View</button>`:''}${!depth&&!issueManuallyClosed(issue)&&!issueTrackerClosed(issue)&&canRerunFromHere(laneRun,n.nodeId)?`<button type="button" class="button ghost small" data-rerun-from-here="${escapeHTML(n.nodeId)}" data-run="${escapeHTML(lane.latestRunId)}">Rerun from here</button>`:''}</div>${stageRows(n.children,depth+1)}`).join('');
    const nodeRows=stageRows(plannedSOPNodes(lane,wf),0);
    const singleSOP=effectiveIssueSOPBindings(issue).length<=1;
    const actionWorkflow=singleSOP&&String(issue.workflowId||'').trim()?issue.workflowId:lane.workflowId;
    const canStart=actionWorkflow&&!issueExecutionBlocked(issue)&&!clarificationNeedsConfirm(issue)&&!lane.started;
    const canRetriggerLane=actionWorkflow&&lane.started&&!issueManuallyClosed(issue)&&!issueTrackerClosed(issue)&&!clarificationNeedsConfirm(issue);
    const trigger=canStart?`<button class="button primary small" data-dispatch-issue="${escapeHTML(issue.id)}" data-workflow="${escapeHTML(actionWorkflow)}">Trigger</button>`:(canRetriggerLane?`<button class="button ghost small" data-retrigger-issue="${escapeHTML(issue.id)}" data-workflow="${escapeHTML(actionWorkflow)}">Retrigger</button>`:'');
    const ownerName=userDisplay(userById(lane.assigneeUserId||issue.assigneeUserId))||"Requirement owner";
    const hint=lane.started?`${lane.runCount||0} ${lane.runCount===1?'run':'runs'} · ${formatTokens(lane.tokens||0)}`:"Expand to see steps";
    return `<article class="req-lane-card req-sop-row ${escapeHTML(lane.status||'')} ${open?'is-open':''}" data-toggle-sop-row="${escapeHTML(lane.workflowId||'')}">
      <div class="req-sop-main">
        <span class="req-sop-idx">${idx+1}</span>
        <div class="req-sop-meta"><b>${escapeHTML(lane.label||lane.workflowName||wf?.name||'LOOP')}</b><small>${escapeHTML(sopLaneLabel(lane.lane))} · ${escapeHTML(laneStatusLabel(lane.status))} · ${escapeHTML(ownerName)} · ${escapeHTML(hint)}</small></div>
        <div class="req-sop-acts">${trigger}${lane.latestRunId?`<button class="button ghost small" data-open-run="${escapeHTML(lane.latestRunId)}">View</button>`:''}</div>
      </div>
      ${open?`<div class="req-sop-detail">${nodeRows||`<div class="detail-empty">${lane.started?"No steps":"This LOOP has no steps yet"}</div>`}</div>`:''}
    </article>`;
  }).join('');
  const orphanHtml=orphans.length?`<div class="req-orphan">${orphans.map(lane=>`<div class="req-orphan-row"><span>Also ran ${escapeHTML(lane.label||lane.workflowName||lane.workflowId)} · ${escapeHTML(laneStatusLabel(lane.status))}</span>${lane.latestRunId?`<button class="button ghost small" data-open-run="${escapeHTML(lane.latestRunId)}">View</button>`:''}</div>`).join('')}</div>`:'';
  if(!bound.length&&!orphans.length&&!workflow){
    return `<div class="detail-section"><div class="req-sop-empty"><p>No runnable LOOP configured for this requirement yet.</p></div></div>`;
  }
  return `<div class="detail-section">${overallFacts}<div class="req-sop-list">${cards||''}</div>${orphanHtml}</div>`;
}
function artifactsPane(data){
  const run=data.run;
  if((!run||!run.artifacts?.length)&&data.issue&&conversationWorkspaceIssue(data.issue,run))return '<div class="detail-empty">Chat requirements edit code directly in the session and do not produce LOOP node artifacts.<br>See "Code delivery" for changes and the session history for the process.</div>';
  if(!run||!run.artifacts?.length)return '<div class="detail-empty">No deliverables produced yet. Running the LOOP freezes immutable snapshots per the node artifact contract.</div>';
  const grouped=new Map();
  for(const artifact of run.artifacts){
    if(!grouped.has(artifact.nodeId))grouped.set(artifact.nodeId,[]);
    grouped.get(artifact.nodeId).push(artifact);
  }
  const wf=run.workflowSnapshot;
  const html=[...grouped].map(([nodeId,list])=>`<div class="detail-section"><h3>${escapeHTML(wf?.nodes?.find(n=>n.id===nodeId)?.name||'Delivery step')}</h3>${nodeArtifactsHTML(list,run.nodes?.[nodeId]||{})}</div>`).join('');
  return html+`<div class="detail-section"><h3>Run info</h3><div class="delivery-run" data-open-run="${escapeHTML(run.id)}"><span class="dot ${run.status}"></span><div style="flex:1;min-width:0"><div class="strong ellipsis">${escapeHTML(run.workflowSnapshot?.name||run.workflowId)}</div><div class="muted" style="font-size:10.5px">${run.id} · ${runDisplayStatus(run)} · ${duration(run.durationMs)}</div></div><button class="button ghost small">View run</button></div></div>`;
}
// Multi-repo requirements are grouped by repository; prefer the frozen repo context (with work branch) from the run, falling back to bound repos.
function deliveryRepositories(issue,run){
  const catalog=state.data.repositories||[],project=(state.data.projects||[]).find(p=>p.id===issue.projectId);
  const frozen=(run?.repositories?.length?run.repositories:(run?.repository?.repositoryId?[run.repository]:[]));
  const ids=[...new Set([...(issue.repositoryIds||[]),issue.repositoryId,...frozen.map(r=>r.repositoryId)].filter(Boolean))];
  if(!ids.length&&project?.defaultRepositoryId)ids.push(project.defaultRepositoryId);
  return ids.map(id=>{const repo=catalog.find(r=>r.id===id)||{},rc=frozen.find(r=>r.repositoryId===id)||{};return{id,name:repo.name||rc.name||id,project:repo.gongfengProjectId||rc.gongfengProjectId||'',defaultBranch:repo.defaultBranch||rc.defaultBranch||'',baseBranch:rc.baseBranch||repo.defaultBranch||rc.defaultBranch||'',workBranch:rc.workBranch||(ids.length===1?storedIssueWorkBranch(issue):'')||'',webUrl:repo.webUrl||rc.webUrl||''}});
}
function deliveryRepoFacts(issue,repos){
  if(!repos.length)return `<div class="detail-grid">${drawerFact("Repository","Not bound")}</div>`;
  const mrs=deliveryMRList(issue),multi=repos.length>1;
  return repos.map(r=>{
    const mr=mrs.find(m=>(m.repositoryId&&m.repositoryId===r.id)||(r.project&&String(m.project||'').toLowerCase()===r.project.toLowerCase()));
    const iid=mr&&(mr.iid||String(mr.url).match(/merge_requests\/(\d+)/)?.[1]);
    const link=(label,url)=>`<div class="detail-fact"><span>${label}</span><b><a href="${escapeHTML(safeURL(url))}" target="_blank" rel="noopener noreferrer">${escapeHTML(url===mr?.url&&iid?`!${iid}`:"Open")} ↗</a></b></div>`;
    const grid=`<div class="detail-grid">${multi?'':drawerFact("Repository",escapeHTML(r.name))}${drawerFact("Repository path",escapeHTML(r.project||'—'))}${drawerFact('Configured default branch',escapeHTML(r.defaultBranch||'—'))}${drawerFact('Target base branch',escapeHTML(r.baseBranch||'—'))}${drawerFact("Working branch",escapeHTML(r.workBranch||'To be created'))}${mr?link("Delivery PR",mr.url):''}${r.webUrl?link("Repository link",r.webUrl):''}</div>`;
    return multi?`<div class="delivery-repo"><div class="delivery-repo-name">${escapeHTML(r.name)}</div>${grid}</div>`:grid;
  }).join('');
}
// Code delivery for LOOP requirements.
function sopDeliveryPane(issue,data){
  const run=data.run,repos=deliveryRepositories(issue,run),frozen=run?.repositories?.length?run.repositories:(run?.repository?.name?[run.repository]:[]);
  const repoFacts=deliveryRepoFacts(issue,repos);
  const frozenBranches=[...new Set(frozen.map(r=>r.baseBranch).filter(Boolean))];
  const ctx=run?.executionContext;
  const statusLabel=run?runDisplayStatus(run):'—';
  const statusBadge=run?`<span class="status ${escapeHTML(runDisplayStatusClass(run))}">${escapeHTML(statusLabel)}</span>`:'—';
  const clarificationInput={
    included:'Includes a clarification conclusion',
    not_ready:'Conclusion was pending at launch',
    missing:'No conclusion at launch'
  }[ctx?.clarificationInput?.status];
  const runFacts=`<div class="detail-grid">${drawerFact('Run ID',run?run.id.slice(-14):'—')}${drawerFact('Task ID',data.task?data.task.id.slice(-10):'—')}${drawerFact("Trigger",escapeHTML(taskTriggerInfo(data.task).label))}${drawerFact("Status",statusBadge,statusLabel)}${drawerFact("Execution repository",escapeHTML(frozen.map(r=>r.name).filter(Boolean).join(', ')||'—'))}${drawerFact('Frozen target branch',escapeHTML(frozenBranches.join(', ')||'—'))}${clarificationInput?drawerFact('Clarification input',clarificationInput):''}${drawerFact('Trace ID',ctx?.traceId?ctx.traceId.slice(-14):'—')}</div>`;
  return `<div class="detail-section"><h3>Repositories &amp; branches${repos.length>1?`<span class="sub">${repos.length} repositories</span>`:''}</h3>${repoFacts}</div><div class="detail-section"><h3>Delivery run context<span class="sub">Frozen repositories and trace link at launch</span></h3>${run?runFacts+'<div style="margin-top:10px"><button class="button ghost small" data-open-run="'+escapeHTML(run.id)+'">View run details &amp; artifacts →</button></div>':'<div class="detail-empty">No delivery run started yet</div>'}</div>${run?.input?`<div class="detail-section"><h3>Task input</h3><div class="detail-desc">${escapeHTML(run.input)}</div></div>`:''}`;
}
// Execution order of a LOOP's nodes, same rule as orderNodesByEdges in
// internal/repo/requirement.go: stable topological sort over the edges, array
// order breaks ties, cycles fall back to array order. The editor appends a node
// added in a later LOOP version to the end of the array, so without this a gate
// inserted mid-flow is listed after the last node.
function nodesInExecutionOrder(wf){
  const nodes=wf?.nodes||[],edges=wf?.edges||[];
  if(nodes.length<2||!edges.length||nodes.some(n=>!n?.id))return nodes;
  const known=new Set(nodes.map(n=>n.id)),indegree=new Map(),children=new Map();
  for(const e of edges){
    if(e.source===e.target||!known.has(e.source)||!known.has(e.target))continue;
    indegree.set(e.target,(indegree.get(e.target)||0)+1);
    children.set(e.source,[...(children.get(e.source)||[]),e.target]);
  }
  const placed=new Set(),out=[];
  while(out.length<nodes.length){
    const next=nodes.find(n=>!placed.has(n.id)&&!(indegree.get(n.id)>0));
    if(!next){for(const n of nodes)if(!placed.has(n.id)){out.push(n);placed.add(n.id)}break}
    out.push(next);placed.add(next.id);
    for(const c of children.get(next.id)||[])indegree.set(c,indegree.get(c)-1);
  }
  return out;
}
function acceptancePane(issue,data){
  const run=data.run;
  if(conversationWorkspaceIssue(issue,run)){
    const mrs=deliveryMRButtons(issue);
    return `<div class="detail-section"><h3>Acceptance<span class="sub">Chat requirements have no LOOP acceptance gates</span></h3><div class="detail-desc">${mrs?"Review the MR; the requirement completes once it's merged into the default branch.":String(issue.status||'').toLowerCase()==='in_review'?"Changes were pushed straight to the shared branch. Close the requirement once you're satisfied to finish acceptance.":"Submit an MR in the chat; acceptance finishes once it's reviewed and merged."}</div>${mrs?`<div class="issue-outcome-actions">${mrs}</div>`:''}</div>`;
  }
  if(!run)return '<div class="detail-empty">Not executed yet; no acceptance info available.</div>';
  const wf=run.workflowSnapshot||(state.data.workflows||[]).find(w=>w.id===run.workflowId);
  const nodes=wf?.nodes||[];
  const gates=nodesInExecutionOrder(wf).map(n=>{const nr=run.nodes?.[n.id]||{},agent=(state.data.agents||[]).find(a=>a.id===n.agentId),verif=roleGates(agent);const isApproval=n.type==='approval';const manual=verif.some(g=>g.mode==='manual');const commands=verif.filter(g=>g.mode==='command');let verdict='—';
    if(nr.status==='succeeded')verdict=isApproval?"Approved":(commands.length||manual)?"Gate passed":"Done";
    if(nr.status==='skipped')verdict=statusText(nr.status);
    if(nr.status==='waiting_approval')verdict=turnsExhausted(nr)?"Awaiting retry decision":(isApproval?"Awaiting human decision":"Awaiting human acceptance");
    if(nr.status==='failed')verdict="Gate failed";
    if(nr.status==='running')verdict="Running";
    return {name:n.name||n.id,status:nr.status||'pending',verdict,commands:commands.length,manual,rejectTo:n.rejectTo,nodeId:n.id,nr,node:n};
  });
  const rows=gates.map(g=>`<div class="node-progress-row"><span class="node-name">${escapeHTML(g.name)}</span><span class="pill">${g.commands} ${g.commands===1?'command':'commands'} · ${g.manual?"Needs human":''}${g.rejectTo?' · Rejectable':''}</span><div style="flex:1"></div><span class="status ${g.status}">${escapeHTML(g.verdict)}</span></div>${g.status==='waiting_approval'?humanDecisionPanelHTML(run.id,g.nodeId,g.nr,g.node,nodes):''}`).join('');
  return `<div class="detail-section"><h3>Acceptance gates<span class="sub">Automated node verification and manual gates; failures can be rejected to a specified node</span></h3>${rows||'<div class="detail-empty">No verification gates configured for this LOOP</div>'}</div>`;
}
function formatActivityTime(ts){
  const d=new Date(ts);
  if(Number.isNaN(d.getTime()))return '—';
  const p=n=>String(n).padStart(2,'0');
  return `${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function activityEventLabel(type){
  return ({
    'run.started':"Started",'run.failed':"Run failed",'run.succeeded':"Finished",'run.cancelled':"Cancelled",
    'node.started':"Step started",'node.failed':"Step failed",'node.retry':"Preparing retry",'node.succeeded':"Step completed",'node.skipped':"Node skipped",'node.passed':"Step manually passed",
    'task.created':"Task created"
  }[type]||String(type||'').replace(/^node\./,"Step ·  ").replace(/^run\./,"Run ·  "));
}
function issueOperationLabel(action){
  return {create:"Requirement created",update:"Edit requirement",close:"Close requirement",reopen:"Reopen",dispatch:"LOOP triggered"}[action]||action||"Actions";
}
// Actions triggered by chat bots: actor is still the platform account used for execution; annotate which IM user initiated it.
// Use the display name if reported by the channel; otherwise use the ID (WeCom and Feishu only provide IDs), while the platform account carries the real name.
function issueOperationOrigin(op){
  const sender=(op?.actorSender||'').trim();
  if(!sender)return '';
  const channel={wecom:'WeCom',feishu:'Feishu',dingtalk:'DingTalk'}[op.actorChannel]||op.actorChannel||"Chat";
  const named=(op.actorSenderName||'').trim();
  return `${channel} ${named?`${named} (${sender})`:sender}`;
}
function issueOperationKey(op){return `${op.at}:${op.action}`}
function issueOperationEntries(issue){
  const stored=(issue?.operations||[]).map(op=>({
    id:issueOperationKey(op),
    t:new Date(op.at).getTime(),
    action:op.action||'',
    actor:op.actor||'',
    origin:issueOperationOrigin(op),
    label:issueOperationLabel(op.action),
    detail:op.detail||'',
    changes:Array.isArray(op.changes)?op.changes:[]
  })).filter(op=>!Number.isNaN(op.t));
  const inferred=[];
  if(issue?.createdAt&&!stored.some(op=>op.action==='create')){
    inferred.push({t:new Date(issue.createdAt).getTime(),action:'create',actor:'',origin:'',label:"Requirement created",detail:"Backfilled by creation time"});
  }
  if(issueManuallyClosed(issue)&&issue.deliveryUpdatedAt&&!stored.some(op=>op.action==='close')){
    inferred.push({t:new Date(issue.deliveryUpdatedAt).getTime(),action:'close',actor:'',origin:'',label:"Close requirement",detail:"Closed manually"});
  }
  return stored.concat(inferred).filter(op=>!Number.isNaN(op.t)).sort((a,b)=>b.t-a.t);
}
function operationsPane(issue){
  const rows=issueOperationEntries(issue).map(e=>{
    const who=e.origin?(e.actor?`${e.origin} (account ${e.actor})`:e.origin):e.actor;
    if(e.action==='update'&&(e.changes.length||e.detail)){
      const fields=e.changes.map(change=>change.field);
      const changes=e.changes.map(change=>`<div class="issue-audit-field"><b>${escapeHTML(change.field)}</b><div class="issue-audit-values">
        <div><small>${'Before'}</small><pre data-i18n-skip>${escapeHTML(change.before||'(Empty)')}</pre></div>
        <div><small>${'After'}</small><pre data-i18n-skip>${escapeHTML(change.after||'(Empty)')}</pre></div>
      </div>${change.truncated?`<small>${'An excerpt around the change was recorded.'}</small>`:''}</div>`).join('');
      const contents=changes||`<p>${'This earlier entry contains a change summary.'}</p><p class="issue-operation-detail" data-i18n-skip>${escapeHTML(e.detail)}</p>`;
      return `<div class="activity-row"><time>${formatActivityTime(e.t)}</time><b>${escapeHTML(e.label)}</b><div>${who?`<p>${escapeHTML(who)}</p>`:''}
        <details class="issue-audit-changes" data-issue-operation="${escapeHTML(e.id)}"><summary>${'View changes'}${fields.length?` · <span data-i18n-skip>${escapeHTML(fields.join(', '))}</span>`:''}</summary>${contents}</details></div></div>`;
    }
    const detail=[who,e.detail].filter(Boolean).join(' · ');
    return `<div class="activity-row"><time>${formatActivityTime(e.t)}</time><b>${escapeHTML(e.label)}</b><p class="issue-operation-detail">${escapeHTML(detail||'—')}</p></div>`;
  }).join('');
  return `<div class="detail-section"><h3>Operation log<span class="sub">Close, reopen, edit, and trigger actions are recorded here; chat-initiated actions note the IM user</span></h3>${rows?`<div class="activity-list">${rows}</div>`:'<div class="detail-empty compact">No operation records yet</div>'}</div>`;
}
function issueDiscussionWritable(issue){
  if(!state.authRequired||isPlatformAdmin())return true;
  const userId=Number(state.currentUser?.id)||0;
  const project=(state.data.projects||[]).find(item=>item.id===issue.projectId);
  if(!userId||state.currentUser?.isGuest||!project)return false;
  const members=project.members||[];
  return (!Number(project.ownerId)&&!members.length)||Number(project.ownerId)===userId||members.some(member=>Number(member.userId)===userId&&projectMemberRole(member.role)!=='viewer');
}
async function submitIssueComment(id,form){
  if(issueCommentSubmissions.has(id))return;
  const input=form.elements.body,body=input.value.trim(),button=form.querySelector('[type="submit"]'),status=form.querySelector('[role="status"]');
  if(!body){status.textContent='Enter a comment.';input.focus();return}
  issueCommentSubmissions.add(id);
  input.readOnly=true;button.disabled=true;status.textContent='';
  const url=`/api/issues/${encodeURIComponent(id)}`;
  try{
    const result=await api(`${url}/comments`,{method:'POST',body:JSON.stringify({body})});
    issueCommentDrafts.delete(id);
    input.value='';
    const data=state.issueDetailData;
    if(data?.issue?.id!==id||!state.drawerOpen)return;
    if(result?.comment)data.comments=[...(data.comments||[]).filter(comment=>comment.id!==result.comment.id),result.comment];
    else{
      const detail=await api(url,{silent:true});
      if(data!==state.issueDetailData||!state.drawerOpen)return;
      data.comments=detail.comments||[];
    }
    issueCommentSubmissions.delete(id);
    if(state.issueDetailTab==='activity')renderIssueDetailTab();
    $('#issueDetailBody [data-issue-comment] textarea')?.focus();
  }catch(error){
    if(form.isConnected)status.textContent=error.message;
    else toast(error.message,'err');
  }finally{
    issueCommentSubmissions.delete(id);
    input.readOnly=false;button.disabled=false;
    const current=state.issueDetailData?.issue?.id===id?$('#issueDetailBody [data-issue-comment]'):null;
    if(current&&current!==form){current.elements.body.readOnly=false;current.querySelector('[type="submit"]').disabled=false}
  }
}
function activityPane(issue,data){
  const comments=data.comments||[],task=data.task,run=data.run;
  const commentHtml=comments.slice().reverse().map(c=>`<div class="comment-row"><div class="muted" data-i18n-skip>${escapeHTML(c.authorType==='agent'?'Agent':c.authorId||'Member')} · ${new Date(c.createdAt).toLocaleString()}</div><p data-i18n-skip>${escapeHTML(c.body)}</p></div>`).join('')||'<div class="detail-empty compact">No comments yet</div>';
  const pending=issueCommentSubmissions.has(issue.id)?' disabled':'';
  const commentForm=issueDiscussionWritable(issue)
    ?`<form class="issue-comment-form" data-issue-comment><label for="issueCommentBody">${'Add a comment'}</label><textarea id="issueCommentBody" class="input" name="body" rows="3" aria-describedby="issueCommentHint" required${pending?' readonly':''}>${escapeHTML(issueCommentDrafts.get(issue.id)||'')}</textarea><div class="issue-comment-footer"><small id="issueCommentHint">${'Comments are saved in Orqestra.'}</small><button type="submit" class="button primary small"${pending}>${'Post comment'}</button></div><p role="status"></p></form>`
    :`<p class="muted" data-i18n-skip>${'Project members with write access can comment here.'}</p>`;
  const items=[];
  for(const item of [task,data.deletionTask].filter((t,i,all)=>t&&all.findIndex(x=>x?.id===t.id)===i)){
    items.push({t:new Date(item.createdAt).getTime(),type:'task.created',label:item.id===data.deletionTask?.id?"Task blocking deletion":"Task created",detail:`${taskStatusLabel(item.status)} · ${item.id}${item.agentId?' · '+item.agentId:''}`});
  }
  const recordedSkips=new Set();
  for(const e of run?.events||[]){
    items.push({t:new Date(e.timestamp).getTime(),type:e.type||'',label:activityEventLabel(e.type),detail:e.message||''});
    if(e.type==='node.skipped')recordedSkips.add(e.nodeId);
  }
  const nodeNames=new Map((run?.workflowSnapshot?.nodes||[]).map(node=>[node.id,node.name||node.id]));
  for(const [id,node] of Object.entries(run?.nodes||{})){
    if(node?.status!=='skipped'||!node.finishedAt||recordedSkips.has(id))continue;
    const detail=[nodeNames.get(id)||id,node.skipReason].filter(Boolean).join(' · ');
    items.push({t:new Date(node.finishedAt).getTime(),type:'node.skipped',label:activityEventLabel('node.skipped'),detail});
  }
  items.sort((a,b)=>b.t-a.t);
  const rows=items.map(e=>{
    const fail=/fail|error/i.test(e.type);
    const detail=e.detail.length>180?e.detail.slice(0,180)+'…':e.detail;
    return `<div class="activity-row${fail?' fail':''}"><time>${formatActivityTime(e.t)}</time><b>${escapeHTML(e.label)}</b><p title="${escapeHTML(e.detail)}">${escapeHTML(detail)}</p></div>`;
  }).join('');
  const empty=conversationWorkspaceIssue(issue,run)?"Chat requirements have no LOOP task. See the conversation for progress.":"No execution task yet";
  return `<div class="detail-section"><h3>Discussion &amp; comments</h3>${commentHtml}${commentForm}</div><div class="detail-section"><h3>Tasks &amp; run timeline</h3>${rows?`<div class="activity-list">${rows}</div>`:`<div class="detail-empty compact">${empty}</div>`}</div>`;
}


async function deleteIssueById(issueId){
  if(state.issueBulkDeleting)return toast("Bulk-deleting issues; please wait",'info');
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||state.issueDetailData?.issue;
  if(!issue||issue.id!==issueId)return toast("Requirement not found");
  if(!issueCanDelete(issue))return toast(issueDeletionBlock(issue).reason,'err');
  const force=issue.deletionRequiresForce===true;
  const title=force?"Force-delete requirement":"Delete requirement";
  const external=issue.source==='tapd'||issue.source==='gongfeng';
  if(!await afConfirm({title,message:`${title} "${issue.title||issue.id}"? ${issueDeletionWarning(force,external)}`,danger:true,confirmText:force?"Force delete":"Delete"}))return;
  try{
    await api(issueDeletePath(issueId,force),{method:'DELETE'});
    state.data.issues=(state.data.issues||[]).filter(i=>i.id!==issueId);
    state.issueSelection?.delete(issueId);
    if(state.issueDetailData?.issue?.id===issueId){closeIssueDrawer();state.issueDetailData=null;state.selectedIssue=null;}
    state.data.tasks=(state.data.tasks||[]).filter(t=>t.issueId!==issueId);
    await refreshRuns();
    renderIssues();
    toast("Requirement deleted",'ok');
  }catch(err){
    toast(err.message,'err');
    await refreshIssues();
  }
}

// Association does not expose private conversations to other project members.
async function renderIssueConversations(issue,host){
  const key=issue.id;host.dataset.conversationIssue=key;
  const link=(session)=>issueConversationURL(issue,session);
  host.innerHTML='<div class="detail-empty">Loading linked sessions…</div>';
  try{
    const rows=await api('/api/issues/'+encodeURIComponent(key)+'/conversations',{silent:true});
    if(state.issueDetailData?.issue?.id!==key||state.issueDetailTab!=='conversations')return;
    host.replaceChildren();
    const intro=document.createElement('p');intro.className='muted';intro.textContent="Only sessions you can access are shown. Private sessions remain visible only to yourself.";host.append(intro);
    const start=document.createElement('a');start.className='btn btn-primary';start.href=link('');start.target='_blank';start.rel='noopener';start.textContent="New session around this issue";host.append(start);
    if(!rows.length){const empty=document.createElement('p');empty.className='detail-empty';empty.textContent="No visible related sessions yet";host.append(empty)}
    rows.forEach(s=>{const a=document.createElement('a');a.href=link(s.id);a.target='_blank';a.rel='noopener';a.className='issue-conversation-link';a.style.cssText='display:block;padding:12px 0;border-bottom:1px solid var(--border,#eee)';const name=document.createElement('strong');name.textContent=s.title||"New chat";const meta=document.createElement('small');meta.style.cssText='display:block;color:var(--muted)';meta.textContent=(s.shared?"Shared run sessions":"Private sessions")+' · '+(s.participants||[]).length+" A person has spoken";a.append(name,meta);host.append(a)});
  }catch(e){if(state.issueDetailData?.issue?.id===key&&state.issueDetailTab==='conversations')host.textContent="Could not load the linked conversation: "+e.message}
}
