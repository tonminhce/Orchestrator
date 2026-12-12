function issueProjectWritable(projectId){
  const userId=Number(state.currentUser?.id);
  if(!state.authRequired||!userId||isPlatformAdmin())return true;
  const project=(state.data?.projects||[]).find(item=>item.id===projectId);
  if(!project||(!project.ownerId&&!project.members?.length))return true;
  return Number(project.ownerId)===userId||!!project.members?.some(member=>
    Number(member.userId)===userId&&projectMemberRole(member.role)!=='viewer');
}
function issueCanClose(issue){
  return issue?.closureAllowed===true&&!issueClarifying(issue.id);
}
function issueCanDelete(issue){
  return issue?.deletionAllowed===true&&issueProjectWritable(issue.projectId)&&!issueClarifying(issue.id);
}
function issueDeletionBlock(issue){
  if(!issueProjectWritable(issue?.projectId))return{code:'viewer',reason:'Read-only access to this project'};
  if(issueClarifying(issue?.id))return{code:'clarifying',reason:"Clarification is running. Stop it before deleting."};
  if(issueCanDelete(issue))return null;
  return issue?.deletionBlock?.reason?issue.deletionBlock:{code:'unknown',reason:"Deletion rules could not be confirmed. Refresh and try again."};
}
function issueDeletePath(id,force){
  return `/api/issues/${encodeURIComponent(id)}${force?'?force=true':''}`;
}
function issueDeletionWarning(force,external){
  return `This requirement, its comments, and clarification records will be deleted. ${force?"Linked tasks, runs, logs, outputs, and workspaces will be removed as well. ":''}This cannot be undone.${external?" The original external record is kept, and a later sync may import it again.":''}`;
}
function issueDeletionContextHTML(issue,{menu=false}={}){
  const block=issueDeletionBlock(issue);
  if(!block)return '';
  const label=block.code==='clarifying'?"View clarification":block.runId?"View the related run":block.code==='active'||block.code==='succeeded'?"View tasks and history":"View requirement";
  return `<button type="button" class="${menu?'issue-popover-item':'button ghost small'}" data-issue-deletion-context="${escapeHTML(issue.id)}" aria-label="${escapeHTML(`${label}: ${issue.title||issue.id}, ${block.reason}`)}">${menu?huiIcon('arrow-right','popover-icon'):''}${label}</button>`;
}
function issueDeleteControlHTML(issue,{menu=false}={}){
  const block=issueDeletionBlock(issue),cls=menu?'issue-popover-item':'button ghost small';
  const reasonId=`issue-delete-reason-${menu?'menu':'detail'}-${issue.id}`;
  const label=!block&&issue.deletionRequiresForce?"Force delete":"Delete requirement";
  const button=`<button type="button" class="${cls}${block?'':' danger'}" ${menu?'data-action="delete"':`data-delete-issue="${escapeHTML(issue.id)}"`}${block?` disabled aria-describedby="${escapeHTML(reasonId)}"`:''}>${menu?huiIcon('trash','popover-icon'):''}${label}</button>`;
  if(!block)return button;
  return `<div class="issue-delete-control">${button}<p class="issue-delete-reason" id="${escapeHTML(reasonId)}">${escapeHTML(block.reason)}</p>${issueDeletionContextHTML(issue,{menu})}</div>`;
}
function bindIssueDeletionContext(root){
  root.querySelectorAll('[data-issue-deletion-context]').forEach(button=>button.onclick=e=>{
    e.stopPropagation();
    const id=button.dataset.issueDeletionContext;
    const detailIssue=state.issueDetailData?.issue?.id===id?state.issueDetailData.issue:null;
    const issue=(root.id==='issueDetailBody'?detailIssue:null)||(state.data.issues||[]).find(i=>i.id===id)||detailIssue;
    if(!issue)return;
    const block=issueDeletionBlock(issue);
    if(!block)return;
    hideIssueActionMenu();
    if(block.runId){closeIssueDrawer();openRunFromId(block.runId,{forceRuns:true})}
    else openIssueDetail(id,block.code==='clarifying'?'clarify':block.code==='active'||block.code==='succeeded'?'activity':'overview');
  });
}
const issueStatuses=[['backlog','Backlog'],['todo','Todo'],['in_progress','In progress'],['in_review','In review'],['done','Done'],['closed','Closed'],['blocked','Blocked'],['cancelled','Cancelled']];
function latestIssueTask(i){
  const tasks=(state.data.tasks||[]).filter(t=>t.issueId===i.id);
  if(tasks.length){
    tasks.sort((a,b)=>new Date(b.createdAt||0)-new Date(a.createdAt||0)||String(b.id).localeCompare(String(a.id)));
    return tasks[0];
  }
  return (state.data.tasks||[]).find(x=>x.id===i.latestTaskId)||null;
}
function latestIssueRun(i, task){
  const runs=state.data.runs||[];
  if(task){
    const hit=runs.find(x=>x.id===task.runId);
    if(hit)return hit;
  }
  // issueNumber is not unique: Gongfeng uses IID, TAPD uses per-project local numbers.
  // Matching on number steals another issue's succeeded run (e.g. gf #23 vs TAPD #23).
  const linked=runs.filter(r=>r.executionContext?.issueId===i.id&&!r.executionContext?.parentRunId);
  if(!linked.length)return null;
  linked.sort((a,b)=>new Date(b.createdAt||0)-new Date(a.createdAt||0));
  return linked[0];
}
function issueExecution(i){
  const p=(state.data.projects||[]).find(x=>x.id===i.projectId),task=latestIssueTask(i),run=latestIssueRun(i,task)||(state.issueDetailData?.run?.id&&state.issueDetailData.issue?.id===i.id?state.issueDetailData.run:null),workflowId=i.workflowId||defaultSOPForIssue(i),w=(state.data.workflows||[]).find(x=>x.id===workflowId);
  return {project:p,task,run,workflow:w}
}
const SOP_LANES=[{id:'product',label:"Product"},{id:'frontend',label:"Frontend"},{id:'backend',label:"Backend"},{id:'design',label:"Designer"},{id:'repair',label:"Fix"}];
function normalizeSOPLane(raw){
  const v=String(raw||'').trim().toLowerCase();
  if(['product',"Product",'prd'].includes(v))return 'product';
  if(['frontend','front',"Frontend"].includes(v))return 'frontend';
  if(['backend','back',"Backend"].includes(v))return 'backend';
  if(['design',"Designer",'uiux'].includes(v))return 'design';
  if(['repair','fix','issue','bugfix',"Fix","Bug"].includes(v))return 'repair';
  return 'other';
}
function inferSOPLane(wf){
  if(!wf)return 'other';
  if(wf.sopLane)return normalizeSOPLane(wf.sopLane);
  const hay=`${wf.id||''} ${wf.name||''} ${(wf.tags||[]).join(' ')}`.toLowerCase();
  if(/generic-product|(product.+(delivery|prd))/.test(hay))return 'product';
  if(/generic-frontend|(frontend.+delivery)/.test(hay))return 'frontend';
  if(/generic-design|(design.+delivery)/.test(hay))return 'design';
  if(/generic-backend|requirement-development|loopforge/.test(hay))return 'backend';
  if(/issue-fix|bugfix/.test(hay))return 'repair';
  return 'other';
}
function sopLaneLabel(lane){return ({product:"Product",frontend:"Frontend",backend:"Backend",design:"Designer",repair:"Fix",other:"Other"})[lane]||"Other"}
function laneStatusLabel(status){return ({not_started:"Not started",active:"In progress",waiting:"Needs review",attention:"Needs attention",succeeded:"Done",closed:"Completed"})[status]||status||"Not started"}
function isRequirementWorkItem(issue){
  const kind=String(issue?.kind||'').toLowerCase();
  const source=String(issue?.source||'').toLowerCase();
  if(source==='gongfeng'||kind==='issue')return false;
  return kind==='requirement'||source==='tapd'||source==='local'||source==='';
}
function projectSOPBindings(project){
  const listed=(project?.sopBindings||[]).filter(b=>String(b.workflowId||'').trim());
  if(listed.length)return listed.slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0));
  const wf=String(project?.workflowId||'').trim();
  return wf?[{id:'sop-default',workflowId:wf,order:1}]:[];
}
function normalizePlaybookList(books){
  const seen=new Set();
  const out=[];
  (books||[]).forEach((b,i)=>{
    const id=String(b.id||'').trim()||('pb-'+(i+1));
    if(seen.has(id))return;
    seen.add(id);
    const bindings=(b.bindings||[]).filter(x=>String(x.workflowId||'').trim()).map((x,j)=>({workflowId:x.workflowId,order:j+1,assigneeUserId:Number(x.assigneeUserId)||0,handoff:x.handoff||[],dependsOn:x.dependsOn||[]}));
    out.push({id,name:String(b.name||'').trim()||"Untitled bundle",default:!!b.default,bindings});
  });
  if(out.length&&!out.some(b=>b.default))out[0].default=true;
  let found=false;
  return out.map(b=>{
    if(b.default&&!found){found=true;return b}
    return {...b,default:false};
  });
}
function projectPlaybooks(project){
  const named=normalizePlaybookList(project?.sopPlaybooks);
  if(named.length)return named;
  const legacy=projectSOPBindings(project);
  if(!legacy.length)return [];
  return [{id:'default',name:"Default LOOP",default:true,bindings:legacy}];
}
function projectPlaybook(project,id){
  const books=projectPlaybooks(project);
  const want=String(id||'').trim();
  return books.find(b=>b.id===want)||books.find(b=>b.default)||books[0]||null;
}
function playbookNames(project,id){
  const book=arguments.length>1?projectPlaybook(project,id):projectPlaybook(project,projectPlaybooks(project).find(b=>b.default)?.id);
  return (book?.bindings||[]).map(b=>{
    const wf=(state.data.workflows||[]).find(w=>w.id===b.workflowId);
    return wf?.name||b.workflowId;
  }).filter(Boolean);
}
function materializePlaybook(draft){
  const bindings=projectSOPBindings(draft).map((b,i)=>({workflowId:b.workflowId,order:i+1,assigneeUserId:Number(b.assigneeUserId)||0}));
  draft.sopBindings=bindings;
  if(bindings.length)draft.workflowId=bindings[0].workflowId;
  return bindings;
}
// Requirements without a LOOP are clarified and edited in chat; once a LOOP is selected and triggered, the server clears this flag.
function issueWithoutSOP(issue){
  return String(issue?.sopMode||'').trim().toLowerCase()==='none';
}
function openIssueInChatById(issueId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||(state.issueDetailData?.issue?.id===issueId?state.issueDetailData.issue:null);
  if(!issue)return toast("Work item not found");
  openIssueInChat(issue);
}
function effectiveIssueSOPBindings(issue){
  const listed=(issue?.sopBindings||[]).filter(b=>String(b.workflowId||'').trim());
  if(listed.length)return listed.slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0));
  const wf=String(issue?.workflowId||'').trim();
  return wf?[{id:'sop-default',workflowId:wf,order:1,assigneeUserId:issue.assigneeUserId||0}]:[];
}
function clientIssueLanes(issue){
  if(state.issueDetailData?.requirement?.issue?.id===issue.id&&Array.isArray(state.issueDetailData.requirement.lanes)){
    return state.issueDetailData.requirement.lanes;
  }
  const bindings=effectiveIssueSOPBindings(issue);
  const tasks=(state.data.tasks||[]).filter(t=>t.issueId===issue.id);
  const runs=(state.data.runs||[]).filter(r=>r.executionContext?.issueId===issue.id&&!r.executionContext?.parentRunId);
  const by={};
  const ensure=(wfId,meta)=>{
    if(!by[wfId])by[wfId]={lane:meta.lane||'other',label:meta.label||wfId,workflowId:wfId,workflowName:meta.label||wfId,status:'not_started',started:false,runCount:0,tokens:0,assigneeUserId:meta.assigneeUserId||0,bindingId:meta.bindingId||'',handoff:meta.handoff||[],order:meta.order||0,dependsOn:meta.dependsOn||[]};
    return by[wfId];
  };
  bindings.forEach((b,i)=>{
    const wf=(state.data.workflows||[]).find(w=>w.id===b.workflowId)||{id:b.workflowId,name:b.workflowId};
    const lane=ensure(b.workflowId,{lane:inferSOPLane(wf),label:wf.name||b.workflowId,assigneeUserId:b.assigneeUserId,bindingId:b.id,handoff:b.handoff,order:b.order||i+1,dependsOn:b.dependsOn});
    if(!lane.stages?.length)lane.stages=plannedSOPNodes(null,wf);
  });
  runs.forEach(run=>{
    const wf=run.workflowSnapshot?.id?run.workflowSnapshot:(state.data.workflows||[]).find(w=>w.id===run.workflowId)||{id:run.workflowId,name:run.workflowId};
    const lane=ensure(run.workflowId,{lane:inferSOPLane(wf),label:wf.name||run.workflowId});
    lane.started=true;
    lane.runCount+=1;
    lane.tokens+=(run.usage?.totalTokens||0);
    lane.workflowId=run.workflowId;
    lane.workflowName=wf.name||run.workflowId;
    lane.latestRunId=run.id;
    const nodeFailed=Object.values(run.nodes||{}).some(n=>n?.status==='failed');
    const nodeWait=Object.values(run.nodes||{}).some(n=>n?.status==='waiting_approval');
    lane.status=run.status==='queued'?'active':nodeFailed||run.status==='failed'||run.status==='cancelled'?'attention':nodeWait||run.status==='waiting'?'waiting':run.status==='succeeded'?'succeeded':['running','queued'].includes(run.status)?'active':'active';
  });
  tasks.forEach(task=>{
    if(!task.workflowId)return;
    const wf=(state.data.workflows||[]).find(w=>w.id===task.workflowId)||{id:task.workflowId};
    const lane=ensure(task.workflowId,{lane:inferSOPLane(wf),label:wf.name||task.workflowId});
    if(!lane.workflowName)lane.workflowName=wf.name||task.workflowId;
    if(!lane.started&&['queued','dispatched','running'].includes(task.status)){lane.started=true;lane.status='active'}
  });
  const out=bindings.map(b=>by[b.workflowId]).filter(Boolean);
  Object.values(by).forEach(lane=>{
    if(out.some(x=>x.workflowId===lane.workflowId))return;
    if(lane.started){lane.orphan=true;out.push(lane)}
  });
  return collapseSingleSOPLane(bindings, by, runs, out);
}
function collapseSingleSOPLane(bindings, by, runs, out){
  if(bindings.length!==1)return out;
  const startedLanes=Object.values(by).filter(l=>l.started);
  if(startedLanes.length>1)return out;
  const started=runs.filter(r=>by[r.workflowId]?.started).slice().sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(b.id||'').localeCompare(String(a.id||'')));
  const latest=started.length?by[started[0].workflowId]:Object.values(by).find(l=>l.started);
  if(!latest)return out;
  const run=started[0];
  if(run?.workflowSnapshot?.name){
    latest.workflowName=run.workflowSnapshot.name;
    latest.label=run.workflowSnapshot.name;
  }
  latest.orphan=false;
  latest.bindingId=latest.bindingId||bindings[0].id||'';
  latest.assigneeUserId=latest.assigneeUserId||bindings[0].assigneeUserId||0;
  latest.order=bindings[0].order||latest.order||1;
  if(run)latest.latestRunId=run.id;
  return [latest];
}
function issueSOPLabel(issue){
  // Chat requirements have no LOOP; even after workspace cleanup, do not fall back to the default LOOP recorded at creation time.
  if(conversationWorkspaceIssue(issue))return "Conversation workspace";
  if(issueWithoutSOP(issue))return "No LOOP";
  const lanes=clientIssueLanes(issue).filter(l=>!l.orphan);
  if(lanes.length===1){
    const name=String(lanes[0].workflowName||lanes[0].label||'').trim();
    if(name&&name!==lanes[0].workflowId)return name;
  }
  const w=(state.data.workflows||[]).find(x=>x.id===issue?.workflowId);
  return w?.name||"Not linked";
}
function suggestedWorkflowForLane(lane,issue){
  const projectId=issue?.projectId||state.projectFilter;
  const workflows=state.data.workflows||[];
  const match=workflows.find(w=>!w.generic&&inferSOPLane(w)===lane&&(!w.projectId||w.projectId===projectId))||workflows.find(w=>w.generic&&inferSOPLane(w)===lane);
  return match?.id||'';
}
function issueSOPQuickAdds(issue,boundIds){
  return SOP_LANES.map(lane=>{
    const workflowId=suggestedWorkflowForLane(lane.id,issue);
    if(!workflowId||boundIds.has(workflowId))return null;
    const wf=(state.data.workflows||[]).find(w=>w.id===workflowId);
    return {lane:lane.id,label:lane.label,workflowId,name:wf?.name||lane.label};
  }).filter(Boolean);
}
function playbookStepNames(book){
  return (book?.bindings||[]).map(b=>{
    const wf=(state.data.workflows||[]).find(w=>w.id===b.workflowId);
    return wf?.name||b.workflowId;
  }).filter(Boolean);
}
function issueLaneDots(issue){
  const lanes=clientIssueLanes(issue).filter(l=>!l.orphan);
  if(lanes.length<2)return '';
  return `<span class="issue-lane-dots">${lanes.map(l=>`<i class="lane-dot ${escapeHTML(l.status||'not_started')}" title="${escapeHTML(l.label||l.workflowName||l.lane)} · ${escapeHTML(laneStatusLabel(l.status))}"></i>`).join('')}</span>`;
}
function issueOwnerSummary(i){
  const primary=issueAssigneeName(i)||"Unassigned";
  const extra=[...new Set((i.sopBindings||[]).map(b=>Number(b.assigneeUserId)||0).filter(id=>id&&id!==Number(i.assigneeUserId)))];
  return extra.length?`${primary} · +${extra.length}`:primary;
}
function issueHasFailedNode(run){
  return Object.values(run?.nodes||{}).some(n=>n?.status==='failed');
}
function issueRunHealth(i){
  const {task,run}=issueExecution(i);
  if(issueExecutionBlocked(i))return'closed';
  if(issueTrackerClosed(i))return'closed';
  if(conversationWorkspaceIssue(i,run))return deliveryLocked(i)||conversationIssueStage(i).key==='closed'?'closed':'active';
  if(run&&['queued','running','waiting'].includes(run.status))return'active';
  if(isGhostRun(run))return'active';
  if(run?.status==='succeeded')return'closed';
  // A run the user cancelled ended on purpose: it can be triggered again but is not a to-do.
  if(run?.status==='cancelled')return'not_started';
  if(run?.status==='failed'||issueHasFailedNode(run))return'attention';
  if(issueClarifying(i.id))return'active';
  if(clarificationNeedsConfirm(i))return'attention';
  if(task&&['queued','dispatched','running'].includes(task.status))return'active';
  if(!task||!run)return'not_started';
  return'not_started';
}
// "Needs attention" has one meaning everywhere (dashboard card, its list, project metric and
// the issue filter): a person has to act — approve a gate, confirm a
// clarification, or recover a failed or interrupted run.
function issueNeedsMe(i){
  const key=issueCurrentStage(i).key;
  return key==='waiting'||key==='confirm'||issueRunHealth(i)==='attention'||key!=='closed'&&issueAwaitsApproval(i);
}
// Same rule as "Awaiting my approval" (approvalItems): a waiting run holds a gate even when
// a parallel node failed and the stage shows the failure instead.
function issueAwaitsApproval(i){
  const {run}=issueExecution(i);
  return run?.status==='waiting'&&run.kind!=='workspace'&&run.workflowSnapshot?.collaborationMode!=='group';
}
function issueMatchesRunFilter(i,filter){
  if(filter==='attention')return issueNeedsMe(i);
  if(filter==='active')return issueRunHealth(i)==='active'&&!issueNeedsMe(i);
  return issueRunHealth(i)===filter;
}
function issueHealthRank(i){if(issueNeedsMe(i))return 0;return ({attention:0,active:1,not_started:2,closed:3}[issueRunHealth(i)]??4)}
function currentRunNode(i){
  const {run,workflow}=issueExecution(i);if(!run||run.status==='queued')return null;
  const defs=run.workflowSnapshot?.nodes||workflow?.nodes||[];
  const entries=Object.entries(run.nodes||{});
  const hit=entries.find(([,n])=>n.status==='failed')||entries.find(([,n])=>n.status==='waiting_approval')||entries.find(([,n])=>n.status==='running');
  if(!hit)return null;
  const node=defs.find(n=>n.id===hit[0]);
  const agent=(state.data.agents||[]).find(x=>x.id===node?.agentId);
  return {id:hit[0], nodeRun:hit[1], def:node, agent};
}
function issueActor(i){
  if(issueExecution(i).run?.status==='queued')return{kind:'active',title:"Pending",sub:"Starts automatically once a project slot is free"};
  const live=currentRunNode(i);
  const bound=(state.data.agents||[]).find(x=>x.id===i.assigneeId);
  if(live?.nodeRun?.status==='waiting_approval')return{kind:'waiting',title:"Awaiting your approval",sub:live.def?.name||"Human gate"};
  if(live?.nodeRun?.status==='failed')return{kind:'attention',title:"Needs attention",sub:`${live.def?.name||"Current step"} · Gate failed`};
  if(live?.nodeRun?.status==='running')return{kind:'active',title:live.agent?.name||'Agent running',sub:live.def?.name||"Running"};
  if(issueClarifying(i.id))return{kind:'active',title:"Analyzing clarification",sub:"Closing the page won't interrupt it"};
  const task=latestIssueTask(i);
  if(task&&['queued','dispatched','running'].includes(task.status))return{kind:'active',title:"Starting",sub:task.status==='queued'?"Pending":"Scheduling"};
  if(issueRunHealth(i)==='attention')return{kind:'attention',title:"Needs attention",sub:issueCurrentStage(i).hint||"Run failed or interrupted"};
  if(bound)return{kind:'bound',title:bound.name,sub:"Agent bound"};
  if(issueWithoutSOP(i))return{kind:'idle',title:"Not started",sub:"Clarify and change code in chat"};
  return{kind:'idle',title:"Not started",sub:"A LOOP step Agent takes over after triggering"};
}
function issueOutcome(i){
  const health=issueRunHealth(i),stage=issueCurrentStage(i);
  if(issueManuallyClosed(i))return{key:'closed',short:"Closed",title:"Requirement closed",body:"This requirement was closed manually in Orqestra. Reopen it to continue editing or running."};
  if(issueTrackerClosed(i)&&!issueMergedDelivery(i))return{key:'closed',short:"Closed",title:gongfengIssueClosed(i)?"Gongfeng is closed":"External work item closed",body:"Reopen the work item in the external system and wait for status sync before running."};
  if(deliveryLocked(i)){const label=deliveryLockedLabel(i);const short=label==="MR merged"?"Merged":label==="Merged into base"?"Merged into base":label==="Close"?"Close":"delivered";return{key:'closed',short,title:label,body:label==="MR merged"?"Linked MR merged into the default branch. To keep changing it, retrigger to start a new LOOP run.":label==="Merged into base"?"Linked MR merged into the integration branch, not yet the default branch. To keep changing it, retrigger to start a new LOOP run.":label==="Close"?"Requirement closed. To keep changing or running it, retrigger to start a new LOOP run.":"All LOOP steps passed. To make further changes, use Retrigger to start a new LOOP."};}
  if((i.status||'')==='done')return{key:'closed',short:stage.label==="Delivered"?"Delivered":"Done",title:stage.label==="Delivered"?"Delivered":"Requirement complete",body:stage.label==="Delivered"?"All LOOP steps passed. To make further changes, reopen first and then trigger a new LOOP.":"Requirement complete."};
  if(clarificationNeedsConfirm(i)){
    return{key:'confirm',short:"Needs review",title:"Confirm the clarification summary and write it back to the original issue",body:"Summary added to platform notes. After confirming write-back to the original issue (as a comment), you can trigger the requirement LOOP."};
  }
  if(conversationWorkspaceIssue(i)){const c=conversationIssueStage(i);return{key:c.ended?'idle':c.key==='closed'?'closed':'active',short:c.short,title:`Chat delivery · ${c.label}`,body:c.hint};}
  if(latestIssueRun(i)?.status==='cancelled')return{key:'idle',short:"Cancelled",title:"Run canceled",body:"This run has ended and its workspace was cleaned up, so it can't be retried from the original record. You can retrigger the whole LOOP."};
  if(health==='attention')return{key:'attention',short:"Failed",title:"Run failed",body:`Stopped at “${stage.label}”. Retry from the failed step or retrigger the whole LOOP.`};
  if(stage.key==='waiting')return{key:'waiting',short:"Needs review",title:"Awaiting approval",body:`“${stage.label}” needs approval before continuing.`};
  if(health==='active')return{key:'active',short:"In progress",title:"In progress",body:`Currently at “${stage.label}”.`};
  if(health==='closed')return{key:'closed',short:"Done",title:"Done",body:"All steps passed. If the result is wrong, retrigger the whole LOOP or rerun from a specific step."};
  if(issueWithoutSOP(i))return{key:'idle',short:"Not started",title:"Not started",body:"This requirement uses no LOOP: clarify and change code in chat; scheduled jobs won't pick it up."};
  return{key:'idle',short:"Not started",title:"Not started",body:"Runs per the LOOP after triggering. If no repository is bound, you'll confirm binding first."};
}
function issueIdForRun(runId){
  const run=(state.data.runs||[]).find(r=>r.id===runId)||(state.activeRun?.id===runId?state.activeRun:null);
  return run?.executionContext?.issueId||(state.data.tasks||[]).find(t=>t.runId===runId)?.issueId||null
}
function gongfengIssueClosed(i){
  return String(i?.source||'').toLowerCase()==='gongfeng' && String(i?.externalRef?.externalState||'').toLowerCase()==='closed';
}
function deliveryLocked(i){return String(i?.deliveryState||'').toLowerCase()==='merged'}
function issueManuallyClosed(i){return String(i?.status||'').toLowerCase()==='closed'&&String(i?.closeSource||'').toLowerCase()!=='external'}
function issueExternalState(i){return String(i?.externalRef?.externalState||'').trim().toLowerCase()}
function issueTrackerClosed(i){
  if(String(i?.status||'').toLowerCase()==='closed'&&String(i?.closeSource||'').toLowerCase()==='external')return true;
  if(gongfengIssueClosed(i))return true;
  const s=issueExternalState(i);
  return s==='closed'||s==="Closed";
}
function issueInPlanning(i){
  const s=issueExternalState(i);
  return s==='planned'||s==="Planning"||s==='planning';
}
function issueExternallyDone(i){
  return ['done',"done","Done","Merge","Merged"].includes(issueExternalState(i));
}
function deliveryMRLinked(i){return deliveryMRList(i).length>0}
// Pending MR: opened/reopened MRs not yet merged. Historical MRs with unknown state are excluded to avoid inflated counts.
function pendingDeliveryMRCount(i){return deliveryMRList(i).filter(m=>['opened','reopened'].includes(String(m.state||'').toLowerCase())).length}
// Multi-repo delivery has one MR per repo; legacy records only have deliveryMrUrl.
function deliveryMRList(i){
  const withRef=m=>{const hit=String(m.url).match(/^https?:\/\/[^/]+\/(.+?)(?:\/-)?\/merge_requests\/(\d+)/);return{...m,project:m.project||hit?.[1]||'',iid:m.iid||Number(hit?.[2])||0}};
  const list=(i?.deliveryMrs||[]).filter(m=>String(m?.url||'').trim());
  if(list.length)return list.map(withRef);
  const url=String(i?.deliveryMrUrl||'').trim();
  return url?[withRef({url,state:i?.deliveryMrState||''})]:[];
}
const deliveryMRStateText={merged:"Merged",integrated:"Merged into base",opened:"Pending merge",reopened:"Pending merge",closed:"Closed"};
function deliveryMRButtons(issue,{cls='button ghost small'}={}){
  const list=deliveryMRList(issue);
  return list.map(mr=>{
    const iid=mr.iid||String(mr.url).match(/merge_requests\/(\d+)/)?.[1]||'';
    const repo=mr.repository||String(mr.project||'').split('/').pop();
    const label=list.length>1?`Open MR · ${repo||"Repository"}${iid?` !${iid}`:''}`:"Open MR";
    const st=deliveryMRStateText[String(mr.state||'').toLowerCase()];
    return `<a class="${cls}" href="${escapeHTML(safeURL(mr.url))}" target="_blank" rel="noopener noreferrer" title="${escapeHTML([mr.project,st].filter(Boolean).join(' · ')||mr.url)}">${escapeHTML(label)} ↗</a>`;
  }).join('');
}
function deliveryLockedLabel(i){
  if(issueManuallyClosed(i))return "Close";
  const state=String(i?.deliveryMrState||'').toLowerCase();
  // Legacy manual closure wrote deliveryState=merged and deliveryMrState=closed without an MR link.
  if(!deliveryMRLinked(i))return state==='closed'?"Closed":"Delivered";
  switch(state){
    case 'merged':return "MR merged";
    case 'integrated':return "Merged into base";
    case 'closed':return "MR closed";
    default:return "Delivered";
  }
}
// Gongfeng closes the work item after merging an MR. When an actual merge result exists, prefer the MR state for display.
function issueMergedDelivery(i){
  if(!deliveryLocked(i))return false;
  const label=deliveryLockedLabel(i);
  return label==="MR merged"||label==="Merged into base";
}
// Requirements edited directly in chat: done in the chat workspace without dispatching a LOOP.
// Chat workspaces have no nodes so state follows MR delivery; workspace records may be cleaned up after session deletion, so source session is also recognized.
function conversationWorkspaceIssue(i,run=issueExecution(i).run){
  if(!i||latestIssueTask(i))return false;
  if(run&&run.kind!=='workspace')return false;
  const runs=(state.data.runs||[]).filter(r=>r.executionContext?.issueId===i.id&&!r.executionContext?.parentRunId);
  if(runs.some(r=>r.kind!=='workspace'))return false;
  return run?.kind==='workspace'||runs.length>0||!!String(i.conversationSessionId||'').trim();
}
function conversationIssueStage(i){
  const states=deliveryMRList(i).map(m=>String(m.state||'').toLowerCase());
  if(states.length){
    if(states.every(s=>s==='merged'))return{key:'closed',label:"MR merged",short:"Merged",width:100,hint:"The MR submitted in the chat was merged into the default branch"};
    if(states.every(s=>s==='merged'||s==='integrated'))return{key:'closed',label:"Merged into base",short:"Merged into base",width:100,hint:"The MR submitted in the chat was merged into the integration branch but isn't in the default branch yet"};
    if(states.every(s=>s==='closed'))return{key:'closed',ended:true,label:"MR closed",short:"MR closed",width:100,hint:"The MR was closed without merging; submit a new one in the chat to continue"};
    return{key:'active',label:"MR pending merge",short:"Pending merge",width:60,hint:"The chat submitted an MR; the requirement completes once it's merged into the default branch"};
  }
  const status=String(i?.status||'').toLowerCase();
  if(status==='done')return{key:'closed',label:"Done",short:"Done",width:100,hint:"Requirement complete"};
  if(status==='in_review')return{key:'active',label:"Pushed directly · Awaiting acceptance",short:"Awaiting acceptance",width:60,hint:"Changes were pushed directly to the shared branch with no MR; close the requirement after acceptance"};
  return{key:'active',label:"In development in chat",short:"In development",width:15,hint:"Change code directly in the chat workspace; submit an MR to move to pending merge"};
}
// Chat requirements have no LOOP nodes, so progress shows delivery stage text; merged or closed keeps the standard display.
// Closing an MR without merging (ended) is not delivery completion; the progress bar stays gray instead of green.
function conversationIssueProgress(i,run){
  if(issueManuallyClosed(i)||issueTrackerClosed(i)||deliveryLocked(i)||!conversationWorkspaceIssue(i,run))return null;
  const stage=conversationIssueStage(i);
  return{text:stage.short,width:stage.width,title:stage.hint,done:stage.key==='closed'&&!stage.ended,ended:!!stage.ended};
}
// Open the session linked to a requirement; project members see a read-only session, while private sessions remain visible only to their owner.
function issueConversationURL(issue,session){
  const url=new URL('/',location.origin);
  url.searchParams.set('projectId',issue.projectId);
  if(session)url.searchParams.set('chatSession',session);else url.searchParams.set('chatIssue',issue.id);
  url.hash='/collaboration';
  return url.href;
}
function deliveryBlockReason(i){
  if(issueManuallyClosed(i))return"Work item is closed. Reopen it before triggering a LOOP";
  if(!deliveryLocked(i))return'';
  const label=deliveryLockedLabel(i);
  if(label==="Closed"||label==="Close")return"Work item is closed. Reopen it before triggering a LOOP";
  return label==="Delivered"?"Work item is delivered. Reopen it before triggering a LOOP":`${label}. Reopen the work item before triggering a LOOP`;
}
function issueExecutionBlocked(i){
  if(issueTrackerClosed(i)&&!issueManuallyClosed(i))return"External work item is closed. Reopen it in the external system first";
  const blocked=deliveryBlockReason(i);
  if(blocked)return blocked;
  return'';
}
function closedTrackerHint(issue){const label=issue?.source==='gongfeng'?"Gongfeng":"External work item";return `<span class="muted" title="${label} is closed; cannot trigger LOOP">${label} closed</span>`}
function deliveredHint(issue){const label=deliveryLockedLabel(issue);return `<span class="muted" title="${escapeHTML(label)}; reopen in details before triggering">${escapeHTML(label)}</span>`}
function reopenDeliveredButton(issue,{cls='button primary small'}={}){if(issueTrackerClosed(issue)||(!issueManuallyClosed(issue)&&!deliveryLocked(issue)))return'';return `<button type="button" class="${cls}" data-reopen-issue="${escapeHTML(issue.id)}">Reopen</button>`}
function canRetriggerIssue(issue,run){
  if(!issue||issueManuallyClosed(issue)||issueTrackerClosed(issue))return false;
  if(clarificationNeedsConfirm(issue))return false;
  const current=run||latestIssueRun(issue);
  if(current&&['queued','running','waiting'].includes(current.status))return false;
  if(deliveryLocked(issue))return true;
  return ['succeeded','failed','cancelled'].includes(current?.status);
}
function retriggerButton(issue,run,{ghost=false,cls}={}){
  if(!canRetriggerIssue(issue,run))return'';
  const klass=cls||(ghost?'button ghost small':'button primary small');
  return `<button type="button" class="${klass}" data-retrigger-issue="${escapeHTML(issue.id)}" title="Start a new run of the entire LOOP from the beginning; history is retained">Retrigger</button>`;
}
function triggerSOPButton(issue,{ghost=false,cls='button primary small',text="Trigger"}={}){
  if(!issueProjectWritable(issue.projectId))return '';
  if(issueWithoutSOP(issue))return `<button class="${ghost?'button ghost small':cls}" data-chat-issue="${escapeHTML(issue.id)}" title="This requirement does not use a LOOP">Handle in chat</button>`;
  if(issueExecutionBlocked(issue))return issueTrackerClosed(issue)&&!issueManuallyClosed(issue)?closedTrackerHint(issue):deliveredHint(issue);
  if(clarificationNeedsConfirm(issue))return `<button class="${ghost?'button ghost small':cls}" data-start-clarify title="Confirm the clarification summary and write it back to the original issue first">Confirm summary</button>`;
  return `<button class="${ghost?'button ghost small':cls}" data-dispatch-issue="${escapeHTML(issue.id)}">${text}</button>`;
}
function issueActionButtons(i){
  if(!issueProjectWritable(i.projectId))return `<button type="button" class="issue-act" data-open-issue="${escapeHTML(i.id)}">View</button>`;
  const {task,run}=issueExecution(i),stage=issueCurrentStage(i),health=issueRunHealth(i);
  const more=`<button type="button" class="issue-act-more" data-issue-menu="${escapeHTML(i.id)}" title="More actions" aria-label="More actions"><svg class="agent-icon harness-icon" data-icon="more-horizontal" width="16" height="16" aria-hidden="true" focusable="false"></svg></button>`;
  // Chat workspaces have no nodes; View opens chat delivery in requirement details instead of an empty run page.
  if(conversationWorkspaceIssue(i,run))return `<button type="button" class="issue-act" data-open-issue="${escapeHTML(i.id)}" data-dtab="sop">View</button>${more}`;
  if(issueManuallyClosed(i)||deliveryLocked(i)||issueTrackerClosed(i))return `${run?`<button type="button" class="issue-act" data-view-run="${escapeHTML(run.id)}">View</button>`:''}${more}`;
  if(issueClarifying(i.id))return `<button type="button" class="issue-act" data-open-issue="${escapeHTML(i.id)}" data-dtab="clarify">View analysis</button>${more}`;
  if(clarificationNeedsConfirm(i))return `<button type="button" class="issue-act primary" data-open-issue="${escapeHTML(i.id)}" data-dtab="clarify">Confirm summary</button>${more}`;
  if(stage.key==='waiting')return `<button type="button" class="issue-act primary" data-open-issue="${escapeHTML(i.id)}" data-dtab="sop">${run?.pauseRequested?"Continue":"Review"}</button>${more}`;
  if(run?.status==='cancelled')return `${run?`<button type="button" class="issue-act" data-view-run="${escapeHTML(run.id)}">View</button>`:''}${more}`;
  if(run?.status==='failed'){
    return `<button type="button" class="issue-act danger" data-open-issue="${escapeHTML(i.id)}" data-dtab="sop" title="View failure details and choose a recovery option">Resolve failure</button>${more}`;
  }
  if(health==='active'||health==='attention')return `<button type="button" class="issue-act" data-view-run="${escapeHTML(run?.id||'')}">View</button>${more}`;
  if(health==='closed')return `${run?`<button type="button" class="issue-act" data-view-run="${escapeHTML(run.id)}">View</button>`:''}${more}`;
  if(issueWithoutSOP(i))return `<button type="button" class="issue-act primary" data-chat-issue="${escapeHTML(i.id)}" title="This requirement does not use a LOOP; clarify and edit code in chat">Open chat</button>${more}`;
  return `<button type="button" class="issue-act primary" data-trigger-issue="${escapeHTML(i.id)}" title="${i.workflowId?"Run the whole LOOP from the start":"No LOOP bound yet; you'll confirm binding when triggering"}">Trigger</button>${more}`;
}
function setIssueRunFilter(value,toggle=true){
  const next=toggle&&state.issueRunFilter===value?'':(value||'');
  state.issueRunFilter=next;
  resetListPage('issues');
  const sel=$('#issueRunFilter');if(sel)sel.value=next;
  if(next==='attention'&&state.issueView==='kanban')setIssueView('table',false);
  if(!$('#issuesView')?.classList.contains('active'))switchView('issues');
  else renderIssues();
}
let issueMenuPopover=null,issueMenuTrigger=null;
function ensureIssueMenuPopover(){
  if(issueMenuPopover)return issueMenuPopover;
  issueMenuPopover=document.createElement('div');
  issueMenuPopover.id='issueActionPopover';
  issueMenuPopover.className='issue-action-popover';
  issueMenuPopover.hidden=true;
  document.body.appendChild(issueMenuPopover);
  document.addEventListener('click',e=>{
    if(issueMenuPopover.hidden)return;
    if(issueMenuPopover.contains(e.target)||e.target.closest('[data-issue-menu]'))return;
    hideIssueActionMenu();
  });
  window.addEventListener('resize',hideIssueActionMenu,{passive:true});
  window.addEventListener('scroll',hideIssueActionMenu,{passive:true});
  document.addEventListener('keydown',e=>{
    if(issueMenuPopover.hidden)return;
    if(e.key==='Escape'){
      e.preventDefault();
      hideIssueActionMenu();
      issueMenuTrigger?.focus({preventScroll:true});
    }else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      e.preventDefault();
      const items=[...issueMenuPopover.querySelectorAll('button:not(:disabled)')];
      const current=items.indexOf(document.activeElement);
      const next=e.key==='Home'?0:e.key==='End'?items.length-1:(current+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;
      items[next]?.focus();
    }else if(e.key==='Tab'){
      hideIssueActionMenu();
      issueMenuTrigger?.focus({preventScroll:true});
    }
  });
  return issueMenuPopover;
}
function hideIssueActionMenu(){
  issueMenuTrigger?.setAttribute('aria-expanded','false');
  if(issueMenuPopover&&!issueMenuPopover.hidden){
    issueMenuPopover.hidden=true;
    issueMenuPopover.innerHTML='';
  }
}
function showIssueActionMenu(e,issueId){
  e.preventDefault();
  e.stopPropagation();
  const issue=(state.data?.issues||[]).find(i=>i.id===issueId);
  if(!issue)return;
  issueMenuTrigger?.setAttribute('aria-expanded','false');
  issueMenuTrigger=e.currentTarget;
  issueMenuTrigger.setAttribute('aria-expanded','true');
  issueMenuTrigger.setAttribute('aria-controls','issueActionPopover');
  const menu=ensureIssueMenuPopover();
  const isClosed=issue.status==='done'||issueManuallyClosed(issue)||deliveryLocked(issue);
  menu.innerHTML=`
    ${issueManuallyClosed(issue)?'':`<button type="button" class="issue-popover-item" data-action="edit">${huiIcon('edit','popover-icon')}Edit requirement</button>`}
    ${issueTrackerClosed(issue)||(!isClosed&&!issueCanClose(issue))?'':!isClosed?`<button type="button" class="issue-popover-item danger" data-action="close">${huiIcon('close','popover-icon')}Close requirement</button>`:`<button type="button" class="issue-popover-item" data-action="reopen">${huiIcon('undo','popover-icon')}Reopen</button>`}
    ${issueDeleteControlHTML(issue,{menu:true})}
  `;
  window.AgentFlowHarnessIcons?.hydrate?.(menu);
  const edit=menu.querySelector('[data-action="edit"]');
  if(edit)edit.onclick=ev=>{
    ev.stopPropagation();
    hideIssueActionMenu();
    openIssue(issue);
  };
  const deleteBtn=menu.querySelector('[data-action="delete"]');
  if(deleteBtn&&!deleteBtn.disabled)deleteBtn.onclick=ev=>{
    ev.stopPropagation();
    hideIssueActionMenu();
    deleteIssueById(issue.id);
  };
  bindIssueDeletionContext(menu);
  const closeBtn=menu.querySelector('[data-action="close"]');
  if(closeBtn){
    closeBtn.onclick=ev=>{
      ev.stopPropagation();
      hideIssueActionMenu();
      closeIssueById(issue.id);
    };
  }
  const reopenBtn=menu.querySelector('[data-action="reopen"]');
  if(reopenBtn){
    reopenBtn.onclick=ev=>{
      ev.stopPropagation();
      hideIssueActionMenu();
      reopenDeliveredIssue(issue.id);
    };
  }
  menu.hidden=false;
  menu.querySelector('button:not(:disabled)')?.focus();
  const btn=e.currentTarget;
  const rect=btn.getBoundingClientRect();
  const menuWidth=menu.offsetWidth||136;
  const menuHeight=menu.offsetHeight||72;
  let left=rect.right-menuWidth;
  left=Math.max(8,Math.min(left,window.innerWidth-menuWidth-8));
  let top=rect.bottom+4;
  if(top+menuHeight>window.innerHeight-8){
    top=rect.top-menuHeight-4;
  }
  menu.style.position='fixed';
  menu.style.left=`${Math.round(left)}px`;
  menu.style.top=`${Math.round(Math.max(8,top))}px`;
}
function bindIssueRowActions(root=document){
  bindIssueTriggers(root);
  root.querySelectorAll('[data-issue-menu]').forEach(button=>button.onclick=e=>showIssueActionMenu(e,button.dataset.issueMenu));
  root.querySelectorAll('[data-edit-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();const id=button.dataset.editIssue;openIssue((state.data.issues||[]).find(i=>i.id===id)||(id?{id}:null))});
  root.querySelectorAll('[data-open-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();openIssueDetail(button.dataset.openIssue,button.dataset.dtab||'sop')});
  root.querySelectorAll('[data-open-logs]').forEach(button=>button.onclick=e=>{e.stopPropagation();openRunFromId(button.dataset.openLogs,{forceRuns:true})});
  root.querySelectorAll('[data-open-run]').forEach(button=>button.onclick=e=>{e.stopPropagation();openRunFromId(button.dataset.openRun)});
  root.querySelectorAll('[data-view-run]').forEach(button=>button.onclick=e=>{e.stopPropagation();if(button.dataset.viewRun){switchView('runs');showRunDetail(button.dataset.viewRun)}});
  root.querySelectorAll('[data-resume-run]').forEach(button=>button.onclick=e=>{e.stopPropagation();resumeRun(button.dataset.resumeRun,button)});
  root.querySelectorAll('[data-pass-node]').forEach(button=>button.onclick=e=>{e.stopPropagation();passFailedNode(button.dataset.passNode,button.dataset.node,button)});
  root.querySelectorAll('[data-reopen-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();reopenDeliveredIssue(button.dataset.reopenIssue)});
  root.querySelectorAll('[data-retrigger-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();retriggerIssue(button.dataset.retriggerIssue)});
  root.querySelectorAll('[data-chat-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();openIssueInChatById(button.dataset.chatIssue)});
  root.querySelectorAll('[data-rerun-from-here]').forEach(button=>button.onclick=e=>{e.stopPropagation();openRerunFromNode(state.issueDetailData?.run,button.dataset.rerunFromHere)});
  root.querySelectorAll('[data-close-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();closeIssueById(button.dataset.closeIssue)});
}
// Lanes that decide a requirement's current stage. A LOOP the requirement no
// longer binds (orphan) is history once it has finished: the drawer lists it
// under "Also ran", and it must not override the bound LOOP that ran after it.
// Orphans still running or waiting are live work and keep counting. Mirrors
// requirementStatusLanes on the server: a bound lane only counts once it has a
// run, so a dispatch that never produced one cannot hide the orphan lane.
function issueStatusLanes(i){
  const lanes=clientIssueLanes(i).filter(l=>l.started);
  if(!lanes.some(l=>!l.orphan&&l.latestRunId))return lanes;
  return lanes.filter(l=>!l.orphan||l.status==='active'||l.status==='waiting');
}
function issueLaneStage(i){
  const lanes=issueStatusLanes(i);
  if(lanes.length<2)return null;
  const attn=lanes.find(l=>l.status==='attention');
  if(attn)return{key:'attention',label:`Failed · ${attn.label}`,hint:`${attn.label} needs attention`};
  const wait=lanes.find(l=>l.status==='waiting');
  if(wait)return{key:'waiting',label:`${wait.label} waiting`,hint:`${wait.label} awaiting approval`};
  const active=lanes.find(l=>l.status==='active');
  if(active)return{key:'active',label:`${active.label} running`,hint:`${active.label} is running`};
  if(lanes.every(l=>l.status==='succeeded'||l.status==='closed'))return{key:'closed',label:"Delivered",hint:"All lanes that ran have passed"};
  return{key:'active',label:lanes.map(l=>l.label).join(' / '),hint:"Multiple LOOPs in parallel"};
}
// Nested LOOP approval must surface on the requirement banner too: the top run
// only shows its LOOP node as "running", the waiting_approval lives in the
// child run, which the server snapshot already reports (overall.status).
function issueNestedWaitingStage(i){
  const snap=state.issueDetailData?.requirement;
  if(snap?.issue?.id!==i.id||snap.overall?.status!=='waiting')return null;
  const findWait=stages=>{
    for(const st of stages||[]){
      if(st.status==='waiting_approval')return st;
      const deep=findWait(st.children);
      if(deep)return deep;
    }
    return null;
  };
  for(const lane of snap.lanes||[]){
    if(!lane.started||lane.status!=='waiting')continue;
    const hit=findWait(lane.stages);
    if(hit)return{key:'waiting',label:hit.name&&hit.name!==hit.nodeId?hit.name:"Needs review",hint:"Awaiting human decision"};
  }
  return null;
}
function issueCurrentStage(i){
  const {task,run,workflow}=issueExecution(i);
  if(issueManuallyClosed(i))return{key:'closed',label:"Closed",hint:"Requirement was closed manually. Reopen it to trigger a LOOP again"};
  if(issueTrackerClosed(i)&&!issueMergedDelivery(i))return{key:'closed',label:gongfengIssueClosed(i)?"Gongfeng is closed":"Closed",hint:"External work item closed"};
  if(deliveryLocked(i))return{key:'closed',label:deliveryLockedLabel(i),hint:"Reopen to trigger a LOOP again"};
  if(conversationWorkspaceIssue(i,run))return conversationIssueStage(i);
  if(!run){
    if(issueClarifying(i.id))return{key:'active',label:"Analyzing clarification",hint:"Closing the page won't interrupt it; come back when it's done"};
    if(clarificationNeedsConfirm(i)){
      return{key:'confirm',label:"Summary to confirm",hint:"After confirming write-back to the original issue (as a comment), you can trigger the requirement"};
    }
    if(task&&['queued','dispatched','running'].includes(task.status)){
      return{key:'active',label:task.status==='queued'?"Pending":"Running",hint:'Task scheduled; preparing workspace and Agent environment'};
    }
    if((i.status||'')==='done')return{key:'closed',label:"Done",hint:"Requirement complete"};
    // Questions are waiting for answers. Informational only: it neither
    // counts as "Needs attention" nor blocks triggering the LOOP.
    if(i.clarification?.status==='in_progress'&&(i.clarification.questions||[]).length){
      return{key:'clarifying',label:"Needs clarification",hint:"Clarification questions are waiting for answers and do not block starting the LOOP"};
    }
    if(i.kind==='requirement'){
      const ready=i.clarification?.status==='ready';
      const multi=issueLaneStage(i);
      if(multi)return multi;
      return{key:'not_started',label:ready?"Clarification complete":"Waiting to run",hint:ready?"Ready for development LOOP":"No run yet"};
    }
    return{key:'not_started',label:"Waiting to run",hint:"No run yet"};
  }
  if(run.status==='queued')return{key:'active',label:"Pending",hint:"Starts automatically once a project slot is free"};
  const multi=issueLaneStage(i);
  if(multi)return multi;
  if(run.status==='succeeded'){
    if(String(i.deliveryState||'').toLowerCase()==='reopened')return{key:'active',label:issueStatusLabel(i.status),hint:"Reopened; current status follows the requirement status"};
    return{key:'closed',label:"Delivered",hint:"All steps passed"};
  }
  const nestedWait=issueNestedWaitingStage(i);
  if(nestedWait)return nestedWait;
  const definitions=run.workflowSnapshot?.nodes||workflow?.nodes||[],byID=new Map(definitions.map(n=>[n.id,n])),entries=Object.entries(run.nodes||{});
  const ghost=isGhostRun(run);
  const current=entries.find(([,n])=>n.status==='failed')||entries.find(([,n])=>n.status==='waiting_approval')||entries.find(([,n])=>n.status==='running')||entries.find(([,n])=>n.status==='pending_input')||entries.find(([,n])=>n.status==='cancelled');
  if(current){
    const [id,node]=current,name=byID.get(id)?.name||id;
    if(node.status==='failed')return{key:'attention',label:`Failed · ${name}`,hint:String(node.error||"Gate failed").slice(0,120)};
    if(node.status==='waiting_approval')return{key:'waiting',label:name===id?"Needs review":name,hint:"Awaiting human decision"};
    if(node.status==='cancelled')return{key:'attention',label:`Cancelled · ${name}`,hint:"You can retrigger the whole LOOP, but can't retry this run"};
    if(node.status==='running'||node.status==='pending_input'){
      const hint=ghost?"Run status is stale but a step is still running. Consider canceling":String(node.activity||'Agent running');
      return{key:'active',label:name,hint};
    }
    return{key:'active',label:name,hint:'Agent running'};
  }
  if(run.status==='failed')return{key:'attention',label:"Run failed",hint:"Open to see why it failed"};
  if(run.status==='cancelled')return{key:'attention',label:"Run canceled",hint:"You can retrigger the whole LOOP, but can't retry this run"};
  const last=[...entries].reverse().find(([,n])=>n.status==='succeeded');return{key:'not_started',label:last?(byID.get(last[0])?.name||last[0]):"Waiting to be scheduled",hint:last?"Waiting for next step":"Not started"}
}
