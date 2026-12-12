function setIssueView(view, rerender=true){
  state.issueView=view==='kanban'?'kanban':'table';
  localStorage.setItem('agentflow.issueView',state.issueView);
  $$('[data-issue-view]').forEach(b=>b.classList.toggle('active',b.dataset.issueView===state.issueView));
  if(rerender&&state.data)renderIssues();
}

function enhanceIssueFilters(){
  ['#issueStatusFilter','#issueAssigneeFilter','#issueRunFilter','#sourceFilter'].forEach(sel=>window.enhanceSelect?.($(sel)));
}

const issueFilterKeys=['issueStatusFilter','issueAssigneeFilter','issueRunFilter','sourceFilter'];
function captureIssueListSettings(){
  return {
    projectId:state.projectFilter,
    filters:Object.fromEntries(issueFilterKeys.map(key=>[key,state[key]||''])),
    query:state.issueQuery,
    search:$('#issueSearch')?.value||'',
    page:state.listPages?.issues||1,
    view:state.issueView
  };
}
function restoreIssueListSettings(snapshot){
  Object.assign(state,snapshot.filters,{issueQuery:snapshot.query});
  const search=$('#issueSearch');
  if(search)search.value=snapshot.search;
  state.listPages.issues=snapshot.page;
  setIssueView(snapshot.view,false);
  for(const key of issueFilterKeys){
    const select=$('#'+key);
    if(!select)continue;
    select.value=snapshot.filters[key];
    window.enhanceSelect?.(select)?.refresh?.();
  }
  renderIssues();
}
function clearIssueListFilters(){
  restoreIssueListSettings({
    filters:Object.fromEntries(issueFilterKeys.map(key=>[key,''])),
    query:'',search:'',page:1,view:state.issueView
  });
}

// Items keep the click handlers app.js assigns; the menu only adds open/close
// and keyboard behaviour around them.
function bindIssueHeadingMenu(){
  const trigger=$('#issueHeadingMore'),menu=$('#issueHeadingMenu');
  if(!trigger||!menu||trigger.dataset.menuBound)return;
  trigger.dataset.menuBound='1';
  const items=()=>[...menu.querySelectorAll('[role="menuitem"]')].filter(el=>!el.hidden&&!el.disabled);
  let open=false;
  const close=focusTrigger=>{
    if(!open)return;
    open=false;
    window.HuiSelect?.release(close);
    menu.classList.remove('is-open');
    menu.inert=true;
    trigger.setAttribute('aria-expanded','false');
    if(focusTrigger)trigger.focus();
  };
  const show=(focusLast=false)=>{
    if(open)return;
    window.HuiSelect?.claim(close);
    open=true;
    menu.inert=false;
    menu.classList.add('is-open');
    trigger.setAttribute('aria-expanded','true');
    const list=items();
    (focusLast?list[list.length-1]:list[0])?.focus();
  };
  trigger.addEventListener('click',e=>{e.stopPropagation();open?close(true):show()});
  trigger.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();show(e.key==='ArrowUp')}
  });
  menu.addEventListener('keydown',e=>{
    const list=items(),at=list.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();close(true)}
    else if(e.key==='Tab')close(false);
    else if(e.key==='ArrowDown'){e.preventDefault();list[(at+1)%list.length]?.focus()}
    else if(e.key==='ArrowUp'){e.preventDefault();list[(at-1+list.length)%list.length]?.focus()}
    else if(e.key==='Home'){e.preventDefault();list[0]?.focus()}
    else if(e.key==='End'){e.preventDefault();list[list.length-1]?.focus()}
  });
  menu.addEventListener('click',e=>{if(e.target.closest('[role="menuitem"]'))close(false)});
  document.addEventListener('pointerdown',e=>{if(open&&!trigger.contains(e.target)&&!menu.contains(e.target))close(false)});
  window.addEventListener('resize',()=>close(false),{passive:true});
}

function renderIssueAssigneeFilter(projectIssues=[]){
  const sel=$('#issueAssigneeFilter');if(!sel)return;
  const current=state.issueAssigneeFilter||'';
  const members=projectMembers(state.projectFilter);
  const userMap=new Map();
  members.forEach(m=>{
    const u=userById(m.userId);
    if(u)userMap.set(String(u.id), userDisplay(u));
  });
  projectIssues.forEach(i=>{
    if(i.assigneeUserId){
      const uid=String(i.assigneeUserId);
      if(!userMap.has(uid)){
        const u=userById(i.assigneeUserId);
        userMap.set(uid, u?userDisplay(u):`User ${uid}`);
      }
    }else if(i.assigneeId&&i.assigneeType==='agent'){
      const aid=String(i.assigneeId);
      if(!userMap.has(aid)){
        const a=(state.data.agents||[]).find(x=>x.id===aid);
        userMap.set(aid, a?.name?`Agent: ${a.name}`:`Agent: ${aid}`);
      }
    }
    (i.sopBindings||[]).forEach(b=>{
      const uid=Number(b.assigneeUserId)||0;
      if(!uid)return;
      const key=String(uid);
      if(userMap.has(key))return;
      const u=userById(uid);
      userMap.set(key, u?userDisplay(u):`User ${key}`);
    });
  });
  const owns=(i,id)=>String(i.assigneeUserId)===id||String(i.assigneeId)===id||(i.sopBindings||[]).some(b=>String(b.assigneeUserId)===id);
  const meta=n=>n?` data-meta="${n}"`:'';
  const unassigned=projectIssues.filter(i=>!i.assigneeUserId&&!i.assigneeId&&!(i.sopBindings||[]).some(b=>b.assigneeUserId)).length;
  let html=`<option value="">All assignees</option><option value="unassigned"${meta(unassigned)}${current==='unassigned'?' selected':''}>Unassigned</option>`;
  for(const [id, label] of userMap.entries()){
    html+=`<option value="${escapeHTML(id)}"${meta(projectIssues.filter(i=>owns(i,id)).length)}${current===id?' selected':''} data-i18n-skip>${escapeHTML(label)}</option>`;
  }
  sel.innerHTML=html;
  sel.value=current;
}

function normalizeIssueTitleSearch(value){
  return String(value||'').normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'');
}

// issueKeyFor is the requirement key shown everywhere (list, drawer, runs,
// approvals, search): Gongfeng and GitHub issues keep their tracker #iid, TAPD
// stories their TAPD ID, platform requirements <project key>-<number>.
// Tracker-synced issues store the tracker number in issue.number, so the
// project-key form would collide with platform requirements of the same number.
function issueKeyFor(issue,project){
  const ref=issue?.externalRef;
  if((issue?.source==='gongfeng'||issue?.source==='github')&&ref?.externalIid)return `#${ref.externalIid}`;
  if(issue?.source==='tapd'&&ref?.externalId)return String(ref.externalId);
  return `${project?.key||'ISS'}-${issue?.number||''}`;
}

function issueMatchesQuery(issue,project,query){
  const raw=String(query||'').trim().toLocaleLowerCase();
  if(!raw)return true;
  const title=String(issue?.title||''),normalizedTitle=normalizeIssueTitleSearch(title),normalizedQuery=normalizeIssueTitleSearch(raw);
  const titleTokens=raw.split(/[\s\p{P}\p{S}]+/u).map(normalizeIssueTitleSearch).filter(Boolean);
  if(normalizedQuery&&normalizedTitle.includes(normalizedQuery))return true;
  if(titleTokens.length&&titleTokens.every(token=>normalizedTitle.includes(token)))return true;
  const key=issueKeyFor(issue,project),external=issue?.externalRef?.externalId||issue?.externalRef?.externalIid||'';
  return `${key} ${title} ${issue?.description||''} ${external}`.toLocaleLowerCase().includes(raw);
}

function filteredIssues(){
  const projects=state.data.projects||[];
  const accessibleProjectIds=new Set(projects.map(p=>p.id));
  let issues=state.projectFilter
    ?(state.data.issues||[]).filter(i=>i.projectId===state.projectFilter)
    :(state.data.issues||[]).filter(i=>!i.projectId||accessibleProjectIds.has(i.projectId));
  if(state.sourceFilter)issues=issues.filter(i=>(i.source||'local')===state.sourceFilter);
  if(state.issueStatusFilter)issues=issues.filter(i=>issueMatchesStatusFilter(i,state.issueStatusFilter));
  if(state.issueAssigneeFilter){
    if(state.issueAssigneeFilter==='unassigned'){
      issues=issues.filter(i=>!i.assigneeUserId&&!i.assigneeId&&!(i.sopBindings||[]).some(b=>b.assigneeUserId));
    }else{
      issues=issues.filter(i=>String(i.assigneeUserId)===state.issueAssigneeFilter||String(i.assigneeId)===state.issueAssigneeFilter||(i.sopBindings||[]).some(b=>String(b.assigneeUserId)===state.issueAssigneeFilter));
    }
  }
  if(state.issueRunFilter==='mr')issues=issues.filter(i=>pendingDeliveryMRCount(i)>0);
  else if(state.issueRunFilter)issues=issues.filter(i=>issueMatchesRunFilter(i,state.issueRunFilter));
  if(state.issueQuery){
    issues=issues.filter(i=>issueMatchesQuery(i,projects.find(x=>x.id===i.projectId),state.issueQuery));
  }
  const priority={urgent:0,high:1,medium:2,low:3};
  return [...issues].sort((a,b)=>issueHealthRank(a)-issueHealthRank(b)||(priority[a.priority]??4)-(priority[b.priority]??4)||(b.number||0)-(a.number||0));
}
function issueListEmptyState({noProjects,filtered}){
  if(noProjects)return ["No joined projects","Create a project in “Project settings” first, or switch to “All” to request access to an existing project."];
  if(state.issueQuery)return ['No requirements match your search','Check the requirement ID or keyword, or clear filters and try again.'];
  if(state.issueRunFilter==='attention')return ["No work items need attention","Gates awaiting your approval, conclusions pending confirmation, and failed or interrupted work items are shown here."];
  if(state.issueRunFilter==='mr')return ["No requirements with an open pull request","Requirements with a pull request that has not been merged yet are shown here."];
  if(filtered)return ['No requirements match these filters','Change or clear the filters and try again.'];
  return ['This project has no requirements yet','Create a requirement or sync a connected GitHub repository.'];
}

function renderIssues(){
  const canCreate=issueProjectWritable(state.projectFilter);
  const newIssue=$('#newIssue');
  if(newIssue)newIssue.disabled=!canCreate;
  const tapdImport=document.querySelector("#importTAPDIssue");if(tapdImport)tapdImport.hidden=!currentProject()?.tapdWorkspaceId;
  watchClarifyingIssues();
  const accessibleProjectIds=new Set((state.data.projects||[]).map(p=>p.id));
  const projectIssues=state.projectFilter
    ?(state.data.issues||[]).filter(i=>i.projectId===state.projectFilter)
    :(state.data.issues||[]).filter(i=>!i.projectId||accessibleProjectIds.has(i.projectId));
  renderProjectContext(projectIssues, state.issueSnapshotReady);
  const firstDelivery=document.querySelector('#issuesView .issue-first-delivery');
  if(firstDelivery)firstDelivery.hidden=state.issueSnapshotReady&&(projectIssues.length>=3||projectIssues.some(i=>i.status==='done'||issueRunHealth(i)==='closed'));
  renderIssueAssigneeFilter(projectIssues);
  const loadStatus=$('#issueLoadStatus');
  const board=$('#issueBoard');
  if(loadStatus){
    const error=Boolean(state.issueSnapshotError);
    loadStatus.hidden=state.issueSnapshotReady&&!error&&!refreshIssuesPending;
    loadStatus.querySelector('[data-issue-load-message]').textContent=error
      ? state.issueSnapshotReady?'Refresh failed. Showing the last loaded requirements.':'Could not load requirements.'
      : state.issueSnapshotReady?'Refreshing requirements…':'Loading requirements…';
    const retry=loadStatus.querySelector('[data-issue-retry]');
    retry.hidden=!error;
    retry.onclick=()=>refreshIssues();
  }
  board.setAttribute('aria-busy',String(!state.issueSnapshotReady&&!state.issueSnapshotError));
  if(!state.issueSnapshotReady){
    board.classList.remove('kanban-mode');
    board.replaceChildren();
    renderIssueBulkActions([]);
    return;
  }
  const statusSel=$('#issueStatusFilter');if(statusSel&&statusSel.value!==state.issueStatusFilter)statusSel.value=state.issueStatusFilter||'';
  const issues=filteredIssues();
  syncIssueSelection(issues);
  const paged=state.issueView==='kanban'?null:paginateList('issues',issues);
  const visibleIssues=paged?paged.items:issues;
  renderIssueBulkActions(visibleIssues);
  $$('[data-issue-view]').forEach(b=>b.classList.toggle('active',b.dataset.issueView===state.issueView));
  board.classList.toggle('kanban-mode',state.issueView==='kanban');
  const noProjects=!(state.data.projects||[]).length;
  const filtered=!!(state.sourceFilter||state.issueAssigneeFilter||state.issueStatusFilter||state.issueRunFilter);
  const [emptyTitle,emptyHint]=issueListEmptyState({noProjects,filtered});
  const empty=`<div class="issue-table-empty">${huiIcon('search')}<b>${emptyTitle}</b><p>${emptyHint}</p></div>`;
  if(state.issueView==='kanban'){
    if(!issues.length&&(filtered||state.issueQuery||noProjects)){
      board.classList.remove('kanban-mode');
      board.innerHTML=`<div class="issue-table-card">${empty}</div>`;
    }else{
      board.innerHTML=renderIssueKanban(issues);
      bindIssueKanban();
    }
    bindIssueSelection(visibleIssues);
    return;
  }
  const keyWidth=issueKeyColumnWidth(paged.items);
  const pager=pagerHTML('issues',paged)||(paged.total?`<nav class="pager pager-summary" aria-label="Pagination"><span class="pager-meta">${paged.total} total</span></nav>`:'');
  board.innerHTML=`<div class="issue-table-card"><div class="issue-table-scroll"><div class="issue-table${state.issueSelectionMode?' issue-table-selectable':''}" data-page-anchor="issues" style="--issue-col-key:${keyWidth}"><div class="issue-table-row issue-table-head" role="row">${state.issueSelectionMode?`<div class="issue-select-cell">${issueSelectAllCheckbox("Select all deletable requirements on this page")}</div>`:''}<span>ID</span><span>Title</span><span>Source</span><span>Assignee</span><span>Repo</span><span>Priority</span><span>Linked LOOP</span><span>Status</span><span>Stage</span><span>Progress</span><span>Actions</span></div><div class="issue-table-body">${paged.items.map(issueRow).join('')||empty}</div></div></div>${pager}</div>`;
  $$('.issue-table-row[data-id]').forEach(el=>el.onclick=()=>openIssueDetail(el.dataset.id));
  bindIssueRowActions(board);
  bindPager(board);
  bindIssueSelection(visibleIssues);
}

let clarifyPoll=null;
function watchClarifyingIssues(){
  const busy=(state.data.issues||[]).some(i=>i.clarification?.status==='analyzing')||issueClarifyJobs.size>0;
  if(busy&&!clarifyPoll)clarifyPoll=setInterval(()=>{if(!document.hidden)refreshIssues()},4000);
  if(!busy&&clarifyPoll){clearInterval(clarifyPoll);clarifyPoll=null}
}

function issueKanbanCard(i){
  const {project:p,run,workflow:w}=issueExecution(i);
  const stage=issueCurrentStage(i);
  const progress=issueListProgress(i,run,w);
  const key=issueKeyLabel(i);
  const convo=conversationIssueProgress(i,run);
  // Conversation workspaces are cancelled after their session is deleted; that is not a failure.
  const isFailed=!conversationWorkspaceIssue(i,run)&&Boolean(run&&(['failed','cancelled'].includes(run.status)||issueHasFailedNode(run)));
  const needsConfirm=clarificationNeedsConfirm(i);
  const cardTone=needsConfirm?' needs-confirm':(isFailed?' needs-attention':'');
  return `<article class="kanban-card${cardTone}" draggable="${issueProjectWritable(i.projectId)}" data-id="${escapeHTML(i.id)}">
    <div class="kanban-card-top"><b>${escapeHTML(key)}</b>${issueSelectionCheckbox(i)}</div>
    <h4 title="${escapeHTML(i.title)}" data-i18n-data>${issueTitleMarkup(i.title)}</h4>
    <div class="kanban-card-meta">
      ${issuePriorityMarkup(i.priority)}
      <span class="kanban-stage ${stage.key}" title="${escapeHTML(stage.hint||'')}">${issueStageBadge(stage)}</span>
    </div>
    ${convo?`<div class="kanban-card-progress${convo.done?' done':convo.ended?' ended':''}" title="${escapeHTML(convo.title)}"><span>${escapeHTML(convo.text)}</span><div class="issue-progress-track"><i style="width:${convo.width}%"></i></div></div>`:`<div class="kanban-card-progress${progress.pct>=100&&!isFailed?' done':''}"><span>${progress.done}/${progress.total||'—'} · ${progress.pct}%</span><div class="issue-progress-track"><i style="width:${progress.pct}%"></i></div></div>`}
    <div class="kanban-card-actions">${issueActionButtons(i)}</div>
  </article>`;
}

function renderIssueKanban(issues){
  return `<div class="kanban-board">${issueStatuses.map(([status])=>{
    const col=issues.filter(i=>(i.status||'backlog')===status);
    return `<section class="kanban-column" data-status="${status}">
      <header>${huiIcon(issueStatusIcon(status))}<b>${issueStatusLabel(status)}</b><span>${col.length}</span></header>
      <div class="kanban-column-body">${col.map(issueKanbanCard).join('')||`<div class="kanban-empty">${huiIcon('check')}No cards</div>`}</div>
    </section>`;
  }).join('')}</div>`;
}

let kanbanDragMoved=false;
function bindIssueKanban(){
  $$('.kanban-card').forEach(card=>{
    card.ondragstart=e=>{
      kanbanDragMoved=false;
      e.dataTransfer.setData('text/plain',card.dataset.id);
      e.dataTransfer.effectAllowed='move';
      card.classList.add('dragging');
    };
    card.ondrag=()=>{kanbanDragMoved=true};
    card.ondragend=()=>card.classList.remove('dragging');
    card.onclick=()=>{if(kanbanDragMoved){kanbanDragMoved=false;return}openIssueDetail(card.dataset.id)};
  });
  bindIssueRowActions($('#issueBoard'));
  $$('.kanban-column').forEach(col=>{
    col.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='move';col.classList.add('drop-target')};
    col.ondragleave=e=>{if(!col.contains(e.relatedTarget))col.classList.remove('drop-target')};
    col.ondrop=async e=>{
      e.preventDefault();
      col.classList.remove('drop-target');
      const id=e.dataTransfer.getData('text/plain');
      const issue=(state.data.issues||[]).find(i=>i.id===id);
      const next=col.dataset.status;
      if(!issue||(issue.status||'backlog')===next)return;
      const prev=issue.status;
      issue.status=next;
      renderIssues();
      try{
        await persistIssue(issue);
        toast("Status updated",'ok');
      }catch(err){
        issue.status=prev;
        renderIssues();
        toast(err.message,'err');
      }
    };
  });
}
function issueStatusLabel(value){return ({backlog:"Backlog",todo:"Todo",in_progress:"In progress",in_review:"In review",done:"Done",blocked:"Blocked",cancelled:"Cancelled",closed:"Closed"}[value]||value||'—')}
function issueStatusIcon(value){return ({backlog:'circle',todo:'clock',in_progress:'user-hold',in_review:'pending-review',done:'check',closed:'close',blocked:'alert',cancelled:'close'}[value]||'circle')}
function huiIcon(name,cls=''){return `<svg class="agent-icon harness-icon${cls?` ${cls}`:''}" data-icon="${escapeHTML(name)}" width="14" height="14" aria-hidden="true" focusable="false"></svg>`}
// stage.key alone is not enough: "Closed" shares the closed key with merged deliveries.
function issueStageTone(stage){
  const key=stage?.key||'',label=String(stage?.label||'');
  if(key==='active')return /pending|queued/i.test(label)?{tone:'info',icon:'clock'}:{tone:'info',icon:'lamp'};
  if(key==='waiting')return {tone:'warn',icon:'user-hold'};
  if(key==='confirm')return {tone:'warn',icon:'pending-review'};
  if(key==='clarifying')return {tone:'warn',icon:'user-hold'};
  if(key==='attention')return {tone:'error',icon:'alert'};
  if(key==='closed')return ["Done","done","Delivered","MR merged","Merged into base"].includes(label)?{tone:'success',icon:'check'}:{tone:'neutral',icon:'close'};
  return {tone:'neutral',icon:'circle'};
}
function issueStageBadge(stage){
  const {tone,icon}=issueStageTone(stage);
  const mark=icon==='lamp'?'<span class="hui-lamp" aria-hidden="true"><i></i></span>':huiIcon(icon);
  return `<span class="hui-badge" data-tone="${tone}" data-stage-icon="${icon}">${mark}<span class="hui-badge-label">${escapeHTML(stage?.label||'')}</span></span>`;
}
function issuePriorityMarkup(value){
  const pri=value||'medium';
  const icon={urgent:'priority-bolt',high:'priority-high',medium:'priority-medium',low:'priority-low'}[pri]||'priority-medium';
  return `<span class="issue-priority ${escapeHTML(pri)}">${huiIcon(icon)}<span>${issuePriorityLabel(pri)}</span></span>`;
}
// Source: GitHub, Gongfeng, and TAPD are synced externally; everything else is created on the platform. Values match the source filter.
function issueSourceLabel(i){
  const s=metricsIssueSource(i);
  if(s==='github')return 'GitHub';
  if(s==='gongfeng')return "Gongfeng";
  if(s==='tapd')return 'TAPD';
  return "Platform";
}
function issueSourceMarkup(i){
  const s=metricsIssueSource(i)||'local';
  const tone=s==='github'?'github':s==='gongfeng'?'gongfeng':s==='tapd'?'tapd':'local';
  const label=issueSourceLabel(i);
  return `<span class="issue-source-chip tone-${tone}" title="Requirement source: ${escapeHTML(label)}">${escapeHTML(label)}</span>`;
}
// Matches the top bar and project members: reuse the unified avatar component (real avatar + initial fallback) instead of drawing initials manually.
function issueOwnerAvatar(i){
  if(!i.assigneeUserId&&i.assigneeId&&i.assigneeType==='agent')return `<span class="hui-avatar is-agent" aria-hidden="true">${huiIcon('robot')}</span>`;
  // Leave only the "Unassigned" text when no assignee is set, without an extra placeholder avatar frame.
  if(!i.assigneeUserId&&!i.assigneeId)return '';
  const user=i.assigneeUserId?userById(i.assigneeUserId):null;
  if(!user)return `<span class="hui-avatar is-empty" aria-hidden="true">${huiIcon('user')}</span>`;
  return `<span class="issue-assignee-avatar">${userAvatarHTML(user,48)}</span>`;
}
function issueStatusText(issue){
  return issueStatusLabel(issueStatusBucket(issue));
}
function issueWaitingToExecute(i){
  if(!i||issueManuallyClosed(i)||issueTrackerClosed(i)||deliveryLocked(i)||issueInPlanning(i)||issueFinished(i))return false;
  const status=i.status||'backlog';
  if(status==='done'||status==='cancelled')return false;
  if(status==='todo')return true;
  // "Todo" only supplements backlog items that have not started moving yet;
  // in-progress, in-review, and blocked items stay in their own status filters even without a Run.
  if(status!=='backlog')return false;
  const stage=issueCurrentStage(i);
  return stage.key==='not_started'||stage.key==='clarifying'||stage.label==="Waiting to run";
}
function issueFinished(i){
  if(!i)return false;
  if(issueMergedDelivery(i))return true;
  if(issueManuallyClosed(i)||issueTrackerClosed(i))return false;
  if(deliveryLocked(i))return deliveryLockedLabel(i)!=="Close";
  if(issueExternallyDone(i))return true;
  const {run}=issueExecution(i);
  if(run?.status==='succeeded')return true;
  return !run&&(i.status||'')==='done';
}
function issueStatusBucket(issue){
  if(!issue)return 'backlog';
  if((issue.status==='closed'||issueTrackerClosed(issue))&&!issueMergedDelivery(issue))return 'closed';
  const stage=issueCurrentStage(issue);
  if(stage.key==='closed'){
    const label=stage.label||'';
    if(label==="Closed"||label==="Close"||label==="MR closed"||label==="Gongfeng is closed")return 'closed';
    if(label==="Done"||label==="done"||label==="Delivered"||label==="MR merged"||label==="Merged into base")return 'done';
  }
  return issue.status||'backlog';
}
function issueMatchesStatusFilter(issue,filter){
  return !filter||issueStatusBucket(issue)===filter;
}
function issuePriorityLabel(value){return ({urgent:"Urgent",high:'High',medium:'Medium',low:'Low'}[value]||value||'—')}
function taskStatusLabel(value){return ({queued:"Pending",dispatched:"Scheduled",running:"Running",completed:"Done",failed:"Failed",cancelled:"Cancelled"}[value]||value||'—')}
function issueKeyLabel(i){
  return issueKeyFor(i,(state.data.projects||[]).find(x=>x.id===i?.projectId));
}
function issueKeyMarkup(i){
  const raw=String(issueKeyLabel(i)||'');
  const m=raw.match(/^(.*?)(\d+)$/);
  if(!m) return `<span class="issue-key-num">${escapeHTML(raw)}</span>`;
  return `<span class="issue-key-prefix">${escapeHTML(m[1])}</span><span class="issue-key-num">${escapeHTML(m[2])}</span>`;
}
function issueKeyColumnWidth(issues){
  let maxLen=0;
  for(const i of (issues||[])){
    const len=String(issueKeyLabel(i)||'').length;
    if(len>maxLen)maxLen=len;
  }
  if(maxLen>=10)return '120px';
  if(maxLen>=7)return '96px';
  return '76px';
}
function issueTagTone(tag){
  const t=String(tag||'').toLowerCase();
  if(/\bbug\b|defect|fault|error/.test(t)) return 'danger';
  if(/monitor|alert|inspect|patrol/.test(t)) return 'warn';
  if(/mr|review/.test(t)) return 'accent';
  if(/frontend|ui|ux|interaction/.test(t)) return 'cyan';
  return 'neutral';
}
function issueTitleMarkup(title){
  const tags=[];
  let rest=String(title||'');
  const re=/^\s*(?:\[([^[\]【】]{1,24})\]|【([^[\]【】]{1,24})】)\s*/;
  let m;
  while((m=rest.match(re))){tags.push(m[1]||m[2]);rest=rest.slice(m[0].length)}
  rest=rest.trim()||title||'';
  const pills=tags.map(t=>`<span class="issue-title-tag tone-${issueTagTone(t)}" title="${escapeHTML(t)}" data-i18n-skip>${escapeHTML(t)}</span>`).join('');
  return `${pills}<b title="${escapeHTML(title||'')}">${escapeHTML(rest)}</b>`;
}
function issueListProgress(i,run,w){
  const raw=run?runProgress(run):{done:0,total:w?.nodes?.length||0,pct:0};
  const forgedClose=deliveryLocked(i)&&String(i?.deliveryMrState||'').toLowerCase()==='closed'&&!deliveryMRLinked(i);
  if((deliveryLocked(i)&&!forgedClose)||gongfengIssueClosed(i)||run?.status==='succeeded'){
    const total=raw.total||w?.nodes?.length||Object.keys(run?.nodes||{}).length||raw.done||0;
    return {done:total||raw.done,total:total||raw.done,pct:100};
  }
  return raw;
}
function issueRow(i){
  const {project:p,run,workflow:w}=issueExecution(i),boundRepos=(state.data.repositories||[]).filter(x=>(i.repositoryIds||[]).includes(x.id)||x.id===i.repositoryId||(!((i.repositoryIds||[]).length||i.repositoryId)&&x.id===p?.defaultRepositoryId)),issueRepos=[boundRepos.find(x=>x.id===i.repositoryId),...boundRepos.filter(x=>x.id!==i.repositoryId)].filter(Boolean),repo=issueRepos[0],repoLabel=issueRepos.length>1?`${repo?.name||'Unbound'} +${issueRepos.length-1}`:repo?.name||"Not bound",health=issueRunHealth(i),stage=issueCurrentStage(i),progress=issueListProgress(i,run,w);
  const sop=issueSOPLabel(i);
  const laneDots=issueLaneDots(i);
  const convo=conversationIssueProgress(i,run);
  const isFailed=!conversationWorkspaceIssue(i,run)&&Boolean(run&&(['failed','cancelled'].includes(run.status)||issueHasFailedNode(run)));
  const needsConfirm=clarificationNeedsConfirm(i);
  let progressText=`${progress.pct}%`;
  let progressCls='';
  let progressTitle=`${progress.done}/${progress.total||0} nodes`;
  let trackWidth=progress.pct;
  if(convo){
    progressText=convo.text;
    progressCls=convo.done?' done':convo.ended?' ended':'';
    trackWidth=convo.width;
    progressTitle=convo.title;
  }else if(isFailed){
    progressText="Failed";
    progressCls=' fail';
    trackWidth=0;
    progressTitle=`Gate or script execution failed (${progress.done}/${progress.total||0} nodes)`;
  }else if(needsConfirm){
    progressText="Summary needs confirmation";
    progressCls=' confirm';
    trackWidth=100;
    progressTitle="Clarification complete. Confirm the conclusion before starting the LOOP";
  }else if(progress.pct>=100){
    progressCls=' done';
  }
  const rowTone=needsConfirm?' needs-confirm':(isFailed?' needs-attention':'');
  const owner=issueOwnerSummary(i);
  const pri=i.priority||'medium',status=issueStatusText(i);
  return `<div class="issue-table-row${rowTone}" role="row" data-id="${escapeHTML(i.id)}">${state.issueSelectionMode?`<div class="issue-select-cell">${issueSelectionCheckbox(i)}</div>`:''}<div class="issue-key-cell" title="${escapeHTML(String(issueKeyLabel(i)||''))}">${issueKeyMarkup(i)}</div><div class="issue-title-cell">${issueTitleMarkup(i.title)}</div><div class="issue-source-cell">${issueSourceMarkup(i)}</div><div class="issue-assignee-cell" title="${escapeHTML(owner)}">${issueOwnerAvatar(i)}<span class="issue-assignee-name">${escapeHTML(owner)}</span></div><div class="issue-repository-cell" title="${escapeHTML(issueRepos.map(r=>r.name).join(', ')||"Not bound")} · ${escapeHTML(i.baseBranch||repo?.defaultBranch||'')}">${escapeHTML(repoLabel)}</div><div class="issue-priority-cell">${issuePriorityMarkup(pri)}</div><div class="issue-workflow-cell" title="${escapeHTML(sop)}">${escapeHTML(sop)}${laneDots}</div><div class="issue-status-cell" title="${escapeHTML(status)}">${escapeHTML(status)}</div><div class="issue-stage-cell ${stage.key}" title="${escapeHTML(stage.hint)}">${issueStageBadge(stage)}</div><div class="issue-progress-cell${progressCls}" title="${escapeHTML(progressTitle)}"><b>${escapeHTML(progressText)}</b><span class="issue-progress-track"><i style="width:${trackWidth}%"></i></span></div><div class="issue-actions-cell">${issueActionButtons(i)}</div></div>`;
}

let refreshIssuesPending=null;
function refreshIssues(){
  if(refreshIssuesPending)return refreshIssuesPending;
  const opt={silent:true};
  state.issueSnapshotError='';
  refreshIssuesPending=Promise.all([api('/api/issues',opt),api('/api/tasks',opt),api('/api/runs',opt)])
    .then(results=>{
      const [issues,tasks,runs]=results.map(result=>result===null?[]:result);
      if(![issues,tasks,runs].every(Array.isArray))throw new Error('Invalid requirement data');
      Object.assign(state.data,{issues,tasks,runs});
      state.issueSnapshotReady=true;
      updateApprovalBadge();
      refreshOpenIssue(issues,runs,opt);
    })
    .catch(error=>{
      state.issueSnapshotError=error.message||'Could not load requirements';
      if(activeViewName()!=='issues')toast(state.issueSnapshotError,'err');
    })
    .finally(()=>{refreshIssuesPending=null;renderIssues();if(activeViewName()==='projects'&&typeof renderProjectAdmin==='function')renderProjectAdmin()});
  if(activeViewName()==='issues')renderIssues();
  return refreshIssuesPending;
}
async function refreshOpenIssue(issues,runs,opt){
  const detail=state.issueDetailData;
  if(!state.drawerOpen||!detail?.issue?.id)return;
  const id=detail.issue.id,item=issues.find(entry=>entry.id===id);
  if(!item)return;
  const previousChanges=new Map((detail.issue.operations||[]).filter(op=>op.changes?.length).map(op=>[issueOperationKey(op),op.changes]));
  const operations=item.operations?.map(op=>({...op,changes:op.changes||previousChanges.get(issueOperationKey(op))}))??detail.issue.operations;
  const issue={...item,operations};
  const task=latestIssueTask(issue);
  const runId=task?.runId||latestIssueRun(issue,task)?.id;
  const run=runId?runs.find(item=>item.id===runId):null;
  const keepClarifyStream=state.issueDetailTab==='clarify'&&detail.issue.clarification?.status==='analyzing'&&issue.clarification?.status==='analyzing';
  detail.issue=issue;
  detail.task=task;
  if(run){
    const previous=detail.run;
    detail.run=previous?.id===run.id&&previous.workflowSnapshot?.nodes?.length?{...previous,...run,workflowSnapshot:previous.workflowSnapshot}:run;
  }
  try{
    const snapshot=await api(`/api/issues/${encodeURIComponent(id)}/requirement`,opt);
    if(snapshot&&detail.issue===issue)detail.requirement=snapshot;
  }catch{}
  if(!keepClarifyStream&&state.drawerOpen&&state.issueDetailData===detail&&detail.issue===issue)renderIssueDetailTab();
}
function fillIssueRepositories(projectId,selected){
  const f=$('#issueForm'),project=(state.data.projects||[]).find(p=>p.id===projectId),repos=(state.data.repositories||[]).filter(r=>r.projectId===projectId),box=$('#issueRepoChecks');
  if(!box)return;
  const def=project?.defaultRepositoryId;
  const sel=Array.isArray(selected)?selected:(selected?[selected]:repos.map(r=>r.id));
  box.innerHTML=repos.map(r=>{
    const checked=sel.includes(r.id)?' checked':'';
    return `<label class="repo-check"><input type="checkbox" value="${escapeHTML(r.id)}"${checked}><span>${escapeHTML(r.name)} · ${escapeHTML(r.defaultBranch)}${r.id===def?" (default)":''}</span></label>`;
  }).join('');
}
function selectedIssueRepositoryIds(){
  return [...document.querySelectorAll('#issueRepoChecks input[type="checkbox"]:checked')].map(i=>i.value).filter(Boolean);
}
// Older records stored the configured main branch in baseBranch automatically.
// Apply compatibility only when reading saved issues, never to new form input.
function storedIssueWorkBranch(issue){
  const project=(state.data.projects||[]).find(p=>p.id===issue.projectId);
  const ids=[...new Set([...(issue.repositoryIds||[]),issue.repositoryId].filter(Boolean))];
  if(!ids.length&&project?.defaultRepositoryId)ids.push(project.defaultRepositoryId);
  if(ids.length!==1)return '';
  const repo=(state.data.repositories||[]).find(r=>r.id===ids[0]);
  if(issue.repositoryBranches)return String(issue.repositoryBranches[ids[0]]||'').trim();
  const branch=String(issue.baseBranch||'').trim();
  return branch===String(repo?.defaultBranch||'').trim()?'':branch;
}
function updateIssueBaseBranchInput(input,hint,repositoryIds){
  if(!input)return;
  const repos=(state.data.repositories||[]).filter(r=>(repositoryIds||[]).includes(r.id));
  const ids=JSON.stringify(repos.map(r=>r.id).sort());
  if(repos.length!==1||(input.dataset.repositoryIds&&input.dataset.repositoryIds!==ids))input.value='';
  input.dataset.repositoryIds=ids;
  input.disabled=repos.length!==1;
  const mainBranch=repos.length===1?repos[0].defaultBranch:'';
  input.placeholder=mainBranch?`Leave blank to branch from ${mainBranch}`:"Leave empty to create from each repository's configured main branch";
  if(hint)hint.textContent=repos.length!==1?"When specifying a continuation branch, select one repository; leave empty to create working branches from each repository's configured main branch.":"Leave empty to create a working branch from the configured default branch. If you fill one in, work continues on that branch and no new branch is created.";
}
function refreshIssueBaseBranchInput(){
  renderIssueRepositoryBranchInputs($('#issueForm')?.elements.baseBranch,$('#issueBaseBranchHint'),$('#issueRepositoryBranches'),selectedIssueRepositoryIds());
}
function selectedIssueRepositoryBranches(input,host){
  const branches={};
  let ids=[];try{ids=JSON.parse(input?.dataset.repositoryIds||'[]')}catch{}
  if(ids.length===1)branches[ids[0]]=input.value.trim();
  host?.querySelectorAll('[data-repository-branch]').forEach(el=>{branches[el.dataset.repositoryBranch]=el.value.trim()});
  return branches;
}
function renderIssueRepositoryBranchInputs(input,hint,host,repositoryIds,branches){
  if(!input||!host)return;
  branches=branches||selectedIssueRepositoryBranches(input,host);
  const repos=repositoryIds.map(id=>(state.data.repositories||[]).find(r=>r.id===id)).filter(Boolean);
  updateIssueBaseBranchInput(input,hint,repositoryIds);
  input.hidden=repos.length>1;
  if(repos.length===1)input.value=branches[repos[0].id]||'';
  host.hidden=repos.length<2;
  host.innerHTML=repos.length<2?'':repos.map(repo=>`<label class="repository-branch-row"><span>${escapeHTML(repo.name)}</span><input class="input" data-repository-branch="${escapeHTML(repo.id)}" aria-label="${escapeHTML(`Development branch for ${repo.name}`)}" value="${escapeHTML(branches[repo.id]||'')}" placeholder="${escapeHTML(repo.defaultBranch?`Leave blank to branch from ${repo.defaultBranch}`:"Leave empty to create from the configured main branch")}" autocomplete="off"></label>`).join('');
  if(repos.length>1&&hint)hint.textContent="Enter each repository's existing feature branch to continue development directly; repositories left empty create working branches from their configured main branch.";
}
function fillIssueAssignees(projectId,value=''){
  const f=$('#issueForm'),picker=$('#issueAssigneePicker');if(!f||!picker)return;
  const project=(state.data.projects||[]).find(p=>p.id===projectId),selected=Number(value)||Number(state.currentUser?.id)||Number(project?.ownerId)||0;
  picker.innerHTML=userCombobox('assigneeUserId',selected,"Use project Owner");
  bindUserSearches(f);
}
// Editing from the detail drawer goes back to it, on the tab it came from,
// after save or cancel; editing from the list stays on the list.
function rememberIssueEditReturn(issueId,scrollTop){state.issueEditReturn={id:String(issueId),tab:state.issueDetailTab||'',scrollTop}}
function takeIssueEditReturn(id){const back=state.issueEditReturn;state.issueEditReturn=null;return back&&(!id||back.id===String(id))?back:null}
function returnFromIssueEdit(id,saved=false){
  const back=takeIssueEditReturn(id);
  if(back)openIssueDetail(back.id,back.tab||undefined,{scrollTop:back.scrollTop,saved});
  return !!back;
}
// The close button, Escape and the backdrop all cancel the editor the same way.
function cancelIssueEdit(){$('#issueModal').classList.remove('open');returnFromIssueEdit()}
function openIssue(issue=null){
  if(issue&&issueManuallyClosed(issue))return toast('Reopen the requirement before editing','warn');
  state.issueEditReturn=null;
  state.selectedIssue=issue?.id||null;
  const f=$('#issueForm'),projects=state.data.projects||[];
  const v=issue||{id:'',projectId:state.projectFilter||projects[0]?.id||'',title:'',description:'',priority:'medium',status:'backlog',workflowId:'',repositoryId:'',repositoryIds:[],baseBranch:''};
  f.elements.projectId.innerHTML=projects.map(p=>`<option value="${escapeHTML(p.id)}" data-i18n-skip>${escapeHTML(projectDisplayName(p))}</option>`).join('');
  const defaultWorkflow=issueWithoutSOP(v)?'No LOOP':"Use source's default LOOP";
  f.elements.workflowId.innerHTML=`<option value="">${escapeHTML(defaultWorkflow)}</option>`+runnableWorkflowOptions().map(w=>`<option value="${escapeHTML(w.id)}" data-i18n-skip>${escapeHTML(workflowDisplayName(w))}</option>`).join('');
  ['id','projectId','title','description','priority','status','workflowId','baseBranch','tapdId'].forEach(k=>f.elements[k].value=v[k]||'');
  f.elements.baseBranch.value=storedIssueWorkBranch(v);
  f.elements.automationIgnored.checked=v.automationState==='ignored';
  fillIssueRepositories(v.projectId,(v.repositoryIds&&v.repositoryIds.length)?v.repositoryIds:(v.repositoryId?[v.repositoryId]:null));
  fillIssueAssignees(v.projectId,v.assigneeUserId||'');
  f.elements.workflowId.disabled=false;
  if(!f.elements.workflowId.value)f.elements.workflowId.value=defaultSOPForIssue(v);
  let workflowTouched=Boolean(v.workflowId);
  f.elements.workflowId.onchange=()=>{workflowTouched=true};
  delete f.elements.baseBranch.dataset.repositoryIds;
  renderIssueRepositoryBranchInputs(f.elements.baseBranch,$('#issueBaseBranchHint'),$('#issueRepositoryBranches'),selectedIssueRepositoryIds(),v.repositoryBranches||{[v.repositoryId]:storedIssueWorkBranch(v)});
  f.elements.projectId.onchange=()=>{fillIssueRepositories(f.elements.projectId.value);fillIssueAssignees(f.elements.projectId.value,'');renderIssueRepositoryBranchInputs(f.elements.baseBranch,$('#issueBaseBranchHint'),$('#issueRepositoryBranches'),selectedIssueRepositoryIds(),{})};
  $('#issueRepoChecks').onchange=refreshIssueBaseBranchInput;
  $('#issueModalTitle').textContent=issue?`${issueKeyFor(v,projects.find(p=>p.id===v.projectId))} ${v.title}`:"New work item";
  const task=(state.data.tasks||[]).find(t=>t.id===v.latestTaskId);
  let stateHtml=task?`Latest task ${escapeHTML(task.id)} · ${taskStatusLabel(task.status)} · Run ${escapeHTML(task.runId)}`:'';
  if(v.automationState==='ignored')stateHtml+=`${stateHtml?'<br>':''}Scheduled LOOP: <b>Ignored</b>`;
  if(v.deliveryState==='merged')stateHtml+=`${stateHtml?'<br>':''}Delivery status: <b>${escapeHTML(deliveryLockedLabel(v))}, reopen before triggering</b>`;
  if(v.externalRef){stateHtml+=`<br>External source: <b>${escapeHTML(v.externalRef.source)}</b> · <a href="${escapeHTML(safeURL(v.externalRef.externalUrl))}" target="_blank" rel="noopener noreferrer">${escapeHTML(v.externalRef.externalId)}</a> · Status: ${escapeHTML(v.externalRef.externalState||'—')}`}
  $('#issueTaskState').innerHTML=stateHtml;
  const reopenBtn=$('#reopenDeliveredIssue'),dispatchBtn=$('#dispatchIssue');
  if(reopenBtn){
    const locked=issue&&deliveryLocked(v);
    reopenBtn.hidden=!locked;
    reopenBtn.onclick=locked?()=>reopenDeliveredIssue(issue.id):null;
  }
  if(dispatchBtn)dispatchBtn.style.display=issue&&!issueExecutionBlocked(v)?'':'none';
  const isNew=!issue?.id,box=$('#issueSyncTargetBox'),note=$('#issueBoundNote');
  const manualBinding=$('#issueManualTapdBinding');
  const showManualBinding=()=>{if(manualBinding)manualBinding.hidden=true};
  if(box){
    box.hidden=true;
    box.querySelectorAll('input[name="syncTarget"]').forEach(el=>{
      el.checked=isNew&&el.value==='local';
      el.required=isNew;
      el.onchange=()=>{showManualBinding();if(!workflowTouched)f.elements.workflowId.value=defaultSOPForIssue({source:el.value,kind:el.value==='gongfeng'?'issue':'requirement'})};
    });
  }
  showManualBinding();
  if(note){note.hidden=isNew||!v.externalRef;const text=$('#issueBoundNoteText');if(text&&v.externalRef){const src=v.externalRef.source==='github'?'GitHub Issue':v.externalRef.source==='tapd'?'TAPD':v.externalRef.source==='gongfeng'?'Gongfeng issue':"External";const id=v.externalRef.externalIid||v.externalRef.externalId||'';text.innerHTML=`Linked to ${src} <b>${escapeHTML(String(id))}</b>. Saving updates only the platform record and will not write back to the external item.`}}
  const submit=document.querySelector('#issueForm button[type="submit"]');
  if(submit)submit.textContent=isNew?"Requirement created":"Save";
  $('#issueModal').classList.add('open');
}
function issueFromForm(){
  const f=$('#issueForm'),id=f.elements.id.value,old=canonicalIssue(id);
  const assigneeUserId=Number(f.elements.assigneeUserId?.value)||0;
  const syncTarget=document.querySelector('#issueForm [name="syncTarget"]:checked')?.value||'';
  const source=old.source||(id?'local':syncTarget);
  const selectedWorkflow=f.elements.workflowId.value;
  const workflowId=selectedWorkflow||defaultSOPForIssue({...old,source});
  const sopMode=selectedWorkflow&&issueWithoutSOP(old)?'sop':old.sopMode;
  const repositoryIds=selectedIssueRepositoryIds(),status=f.elements.status.value;
  const closeSource=status==='closed'?(old.status==='closed'?old.closeSource||'manual':'manual'):'';
  return {...old,id,projectId:f.elements.projectId.value,title:f.elements.title.value.trim(),description:f.elements.description.value,priority:f.elements.priority.value,status,closeSource,automationState:f.elements.automationIgnored.checked?'ignored':'eligible',source,workflowId,sopMode,repositoryId:repositoryIds[0]||'',repositoryIds,baseBranch:f.elements.baseBranch.value.trim(),repositoryBranches:selectedIssueRepositoryBranches(f.elements.baseBranch,$('#issueRepositoryBranches')),assigneeUserId,tapdId:source==='local'?f.elements.tapdId.value.trim():'',externalRef:trackerRefOf(old)||old.externalRef||undefined};
}

// parseGongfengRepoURL matches backend domain.ParseGongfengRepoURL: parses a pasted
// full repository URL or clone URL into a unified repository info object.
// repoDisplayPath shows host/path for a parsed repository, e.g. github.com/owner/name.
function repoDisplayPath(info,fallback=''){return info?.provider==='ssh'?(info.project||info.cloneUrl||fallback):info?.webUrl?String(info.webUrl).replace(/^https?:\/\//,''):String(fallback||'')}
function repoProviderLabel(info){
  const labels={ssh:'Git SSH',http:'Git HTTP',https:'Git HTTPS',github:'GitHub',gongfeng:"Gongfeng"};
  return labels[info?.provider]||'Git';
}
function parseGongfengRepoURL(raw){
  const sshInfo=globalThis.OrqestraGitSSH?.(raw);if(sshInfo)return sshInfo;
  if(globalThis.OrqestraExplicitHTTPClone(raw))return globalThis.OrqestraGitHTTPRepository(raw);
  const managed=globalThis.OrqestraGongfengRepository?.(raw,state.data?.gongfengHost);if(managed)return managed;
  let publicURL=String(raw||'').trim().replace(/^git clone /,'').replace(/^github:/,'https://github.com/').replace(/^(?:git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)/,'https://github.com/');
  if(publicURL.startsWith('github.com/'))publicURL='https://'+publicURL;
  try{const u=new URL(publicURL);if(u.hostname==='github.com'&&!u.username&&!u.password&&['http:','https:'].includes(u.protocol)){const parts=u.pathname.split('/').filter(Boolean),owner=parts[0],name=(parts[1]||'').replace(/\.git$/,'');if(parts.length>=2&&/^[A-Za-z0-9_.-]+$/.test(owner)&&/^[A-Za-z0-9_.-]+$/.test(name)&&!['.','..'].includes(owner)&&!['.','..'].includes(name))return {project:'github:'+owner+'/'+name,name,webUrl:'https://github.com/'+owner+'/'+name,cloneUrl:'https://github.com/'+owner+'/'+name+'.git',provider:'github'}}}catch(_){}

  return globalThis.OrqestraGitHTTPRepository(raw);
}
// fillRepositoryFromLink populates empty fields from the parsed result without overwriting explicitly entered values.
function fillRepositoryFromLink(url,fill){
  const info=parseGongfengRepoURL(url);
  if(!info)return false;
  fill.gongfengProjectId=['ssh','http','https'].includes(info.provider)?'':info.project;
  if(!String(fill.name||'').trim())fill.name=info.name;
  fill.webUrl=info.provider==='ssh'&&fill.cloneUrl===info.cloneUrl?fill.webUrl:info.webUrl;
  fill.cloneUrl=info.cloneUrl;
  return true;
}
function renderRepositoryCredentialHint(){
  const host=$('#repositoryCredentialHint');if(!host)return;
  const remote=parseGongfengRepoURL($('#repositoryForm')?.elements.repoUrl?.value),ssh=remote?.provider==='ssh',user=userById(state.currentUser?.id)||{};
  host.classList.toggle('git-ssh-missing',ssh);
  host.classList.toggle('repository-credential-hint',!ssh);
  if(ssh){host.setAttribute('role','alert');return renderGitSSHMissingHint(host,remote)}
  host.sshHintVersion=(host.sshHintVersion||0)+1;
  host.hidden=false;
  host.removeAttribute('role');
  const configured=!!user.gitHttpCredentialsConfigured;
  const title=configured?"Git access token configured":"You can save the repository now; code tasks also need a token";
  const message=configured?"Confirm the token can read and write the target repository. LOOPs use the assignee's token, or the project owner's token when no assignee is set.":"Configure a Git access token before analyzing a repository, accessing private code or submitting a PR. LOOPs use the assignee's token, or the project owner's token when no assignee is set.";
  host.dataset.configured=String(configured);
  host.innerHTML=`<div><b>${escapeHTML(title)}</b><p>${escapeHTML(message)}</p></div><button type="button" class="button ghost small" data-repository-configure-token>${configured?"Profile":"Configure Git access tokens"}</button>`;
  host.querySelector('[data-repository-configure-token]').onclick=()=>{
    $('#repositoryModal').classList.remove('open');gotoCredential('gitHttpCredentials');
  };
}
function renderRepositoryList(){renderRepositoryCredentialHint();const project=(state.data.projects||[]).find(p=>p.id===state.projectFilter),repos=(state.data.repositories||[]).filter(r=>r.projectId===state.projectFilter);$('#repositoryProjectHint').textContent=`Project: ${project?.name||'—'}. Paste a GitHub URL or Git SSH address; integration branch checks merge conflicts across LOOP runs (optional).`;$('#repositoryList').innerHTML=repos.map(r=>`<button type="button" data-edit-repo="${escapeHTML(r.id)}"><b data-i18n-skip>${escapeHTML(r.name)}</b><span>${escapeHTML(r.gongfengProjectId||r.cloneUrl)} · Default ${escapeHTML(r.defaultBranch||'master')} · Integration ${escapeHTML(r.integrateBranch||"Not configured")}</span><em>${project?.defaultRepositoryId===r.id?"Default repository":"Edit"}</em></button>`).join('')||'<p>No repositories bound to this project yet.</p>';$('#repositoryList').querySelectorAll('[data-edit-repo]').forEach(b=>b.onclick=()=>fillRepositoryForm((state.data.repositories||[]).find(r=>r.id===b.dataset.editRepo)))}
function fillRepositoryForm(repo={}){const f=$('#repositoryForm');['id','name','gongfengProjectId','webUrl','cloneUrl','localPath'].forEach(k=>{if(f.elements[k])f.elements[k].value=repo[k]||''});if(f.elements.repoUrl)f.elements.repoUrl.value=globalThis.OrqestraGitRepositoryReference(repo);
  const nameField=$('#repositoryNameField');if(nameField)nameField.hidden=!repo.id;f.elements.defaultBranch.value=repo.defaultBranch||'master';f.elements.integrateBranch.value=repo.integrateBranch||'';const project=(state.data.projects||[]).find(p=>p.id===state.projectFilter);f.elements.makeDefault.checked=!project?.defaultRepositoryId||project.defaultRepositoryId===repo.id;if(f.elements.repoUrl){f.elements.repoUrl.oninput=renderRepositoryCredentialHint;f.elements.repoUrl.onchange=()=>{renderRepositoryCredentialHint();const form=f.elements,fill={name:form.name.value,gongfengProjectId:form.gongfengProjectId.value,webUrl:form.webUrl.value,cloneUrl:form.cloneUrl.value};if(fillRepositoryFromLink(form.repoUrl.value,fill)){form.name.value=fill.name;form.gongfengProjectId.value=fill.gongfengProjectId;form.webUrl.value=fill.webUrl;form.cloneUrl.value=fill.cloneUrl}}};renderRepositoryCredentialHint()}
function openRepositoryModal(){if(!state.projectFilter)return toast("Select a project first");gitSSHKeyCache=null;fillRepositoryForm();renderRepositoryList();$('#repositoryModal').classList.add('open')}
async function saveRepository(e){e.preventDefault();const f=e.currentTarget,project=(state.data.projects||[]).find(p=>p.id===state.projectFilter);if(f.elements.repoUrl){const fill={name:f.elements.name.value,gongfengProjectId:f.elements.gongfengProjectId.value,webUrl:f.elements.webUrl.value,cloneUrl:f.elements.cloneUrl.value};if(fillRepositoryFromLink(f.elements.repoUrl.value,fill)){f.elements.name.value=fill.name;f.elements.gongfengProjectId.value=fill.gongfengProjectId;f.elements.webUrl.value=fill.webUrl;f.elements.cloneUrl.value=fill.cloneUrl}}const payload={id:f.elements.id.value,projectId:state.projectFilter,provider:(parseGongfengRepoURL(f.elements.repoUrl?.value)?.provider||'gongfeng'),name:f.elements.name.value.trim(),gongfengProjectId:f.elements.gongfengProjectId.value.trim(),webUrl:f.elements.webUrl.value.trim(),cloneUrl:f.elements.cloneUrl.value.trim(),defaultBranch:f.elements.defaultBranch.value.trim(),integrateBranch:f.elements.integrateBranch.value.trim(),localPath:f.elements.localPath.value.trim(),repoUrl:f.elements.repoUrl?f.elements.repoUrl.value.trim():''};try{const repo=await api('/api/repositories',{method:payload.id?'PUT':'POST',body:JSON.stringify(payload)}),idx=(state.data.repositories||[]).findIndex(r=>r.id===repo.id);if(idx>=0)state.data.repositories[idx]=repo;else(state.data.repositories||(state.data.repositories=[])).push(repo);if(f.elements.makeDefault.checked&&project){const saved=await api('/api/projects',{method:'PUT',body:JSON.stringify({...project,defaultRepositoryId:repo.id})});if(saved&&saved.id){const pi=(state.data.projects||[]).findIndex(p=>p.id===saved.id);if(pi>=0)state.data.projects[pi]=saved;project.defaultRepositoryId=repo.id}else project.defaultRepositoryId=repo.id}fillRepositoryForm(repo);renderRepositoryList();renderIssues();toast(repo.provider==='ssh'?"Repository saved. Checkout and push use a Git SSH key.":(userById(state.currentUser?.id)||{}).gitHubCredentialConfigured?'Git repository binding saved':"Repository saved. Configure a Git access token before code can be delivered.")}catch(err){toast(err.message)}}
function fillImportTAPDWorkflow(){
  const select=$('#importTAPDWorkflow');
  if(!select)return;
  const opts=runnableWorkflowOptions();
  const selected=defaultSOPForIssue({projectId:state.projectFilter,source:'tapd',kind:'requirement'});
  const chosen=opts.some(w=>w.id===selected)?selected:(opts[0]?.id||'');
  select.innerHTML=opts.map(w=>`<option value="${escapeHTML(w.id)}" ${w.id===chosen?'selected':''} data-i18n-skip>${escapeHTML(w.name)}</option>`).join('')||'<option value="">No LOOPs available</option>';
}
function fillImportTAPDRepository(){
  const host=$('#importTAPDRepository');
  if(!host)return;
  host.dataset.ids='[]';
  const branches=$('#importTAPDRepositoryBranches');if(branches)branches.innerHTML='';
  renderImportTAPDRepositoryPicker();
}
function selectedImportTAPDRepositoryIds(){
  try{return JSON.parse($('#importTAPDRepository')?.dataset.ids||'[]')}catch{return []}
}
function setImportTAPDRepositoryIds(ids){
  const host=$('#importTAPDRepository');
  if(!host)return;
  const repos=(state.data.repositories||[]).filter(r=>r.projectId===state.projectFilter);
  const known=new Set(repos.map(r=>r.id));
  host.dataset.ids=JSON.stringify([...new Set((ids||[]).filter(id=>known.has(id)))]);
  renderImportTAPDRepositoryPicker();
}
function renderImportTAPDRepositoryPicker(){
  const host=$('#importTAPDRepository');
  if(!host)return;
  const repos=(state.data.repositories||[]).filter(r=>r.projectId===state.projectFilter);
  const selected=selectedImportTAPDRepositoryIds();
  const chosen=new Set(selected);
  const leftover=repos.filter(r=>!chosen.has(r.id));
  const tags=selected.map(id=>{
    const name=repos.find(r=>r.id===id)?.name||id;
    return `<button type="button" class="repo-picker-tag" data-remove-repo="${escapeHTML(id)}">${escapeHTML(name)}<span aria-hidden="true">×</span></button>`;
  }).join('');
  const options=leftover.map(r=>`<option value="${escapeHTML(r.id)}" data-i18n-skip>${escapeHTML(r.name)}</option>`).join('');
  const placeholder=!repos.length?"No repos available":(!leftover.length?"All selected":"Select repository");
  host.innerHTML=`<div class="repo-picker-field">${tags}<select class="repo-picker-select"${leftover.length?'':' disabled'}><option value="">${placeholder}</option>${options}</select></div>`;
  host.querySelectorAll('[data-remove-repo]').forEach(b=>b.onclick=()=>setImportTAPDRepositoryIds(selected.filter(id=>id!==b.dataset.removeRepo)));
  const sel=host.querySelector('select');
  if(sel)sel.onchange=()=>{if(!sel.value)return;setImportTAPDRepositoryIds([...selected,sel.value])};
  renderIssueRepositoryBranchInputs($('#importTAPDBaseBranch'),$('#importTAPDBaseBranchHint'),$('#importTAPDRepositoryBranches'),selected);
}
function openImportTAPDModal(){
  if(!state.projectFilter)return toast("Select a project at the top first");
  const input=$('#importTAPDURL');if(input)input.value='';
  const baseBranch=$('#importTAPDBaseBranch');if(baseBranch)baseBranch.value='';
  fillImportTAPDWorkflow();
  fillImportTAPDRepository();
  $('#importTAPDModal').classList.add('open');
  setTimeout(()=>input?.focus(),0);
}
async function importTAPDStory(e){
  e.preventDefault();
  const url=$('#importTAPDURL')?.value.trim();
  if(!url)return toast("Paste a TAPD work item link or the shared text");
  if(!state.projectFilter)return toast("Select a project first");
  const repositoryIds=selectedImportTAPDRepositoryIds();
  if(!repositoryIds.length)return toast("Select at least one repository");
  const button=$('#confirmImportTAPD');
  try{
    if(button){button.disabled=true;button.textContent="Importing…"}
    const workflowId=$('#importTAPDWorkflow')?.value.trim();
    const baseBranch=$('#importTAPDBaseBranch')?.value.trim()||'';
    const repositoryBranches=selectedIssueRepositoryBranches($('#importTAPDBaseBranch'),$('#importTAPDRepositoryBranches'));
    const issue=await api('/api/issues/import-tapd',{method:'POST',body:JSON.stringify({projectId:state.projectFilter,url,workflowId:workflowId||undefined,repositoryIds,repositoryId:repositoryIds[0],baseBranch,repositoryBranches})});
    const idx=(state.data.issues||[]).findIndex(i=>i.id===issue.id);
    if(idx>=0)state.data.issues[idx]=issue;else (state.data.issues||(state.data.issues=[])).unshift(issue);
    $('#importTAPDModal').classList.remove('open');
    renderIssues();
    toast(`Imported TAPD work item: ${issue.title||issue.id}`,'ok');
    if(issue.id)openIssueDetail(issue.id);
  }catch(err){toast(err.message)}
  finally{if(button){button.disabled=false;button.textContent="Import"}}
}
function canonicalIssue(id){
  id=String(id||'').trim();
  if(!id)return {};
  return (state.data.issues||[]).find(i=>i.id===id)||(state.issueDetailData?.issue?.id===id?state.issueDetailData.issue:{})||{};
}
function trackerRefOf(issue){
  const ref=issue?.externalRef;
  if(ref&&(ref.externalId||ref.externalIid))return ref;
  return undefined;
}
async function persistIssue(issue){
  const id=String(issue.id||'').trim();
  const prior=canonicalIssue(id);
  const payload={...prior,...issue,id};
  if(prior.source)payload.source=prior.source;
  const bound=trackerRefOf(prior)||trackerRefOf(payload);
  if(bound)payload.externalRef=bound;
  else if(payload.externalRef&&!(payload.externalRef.externalId||payload.externalRef.externalIid))delete payload.externalRef;
  delete payload.syncTarget;
  delete payload.operations;
  const isNew=!id;
  if(isNew){
    const target=issue.syncTarget||document.querySelector('#issueForm [name="syncTarget"]:checked')?.value;
    if(!target)throw new Error("Choose how to create it");
    payload.syncTarget=target;
  }
  const saved=await api('/api/issues',{method:isNew?'POST':'PUT',body:JSON.stringify(payload)});
  rememberIssue(saved, id);
  return saved;
}
async function saveIssue(e){
  e.preventDefault();
  const button=e.currentTarget.querySelector('button[type="submit"]');
  try{
    button.disabled=true;
    button.textContent="Saving…";
    const saved=await persistIssue(issueFromForm());
    state.selectedIssue=saved.id;
    $('#issueModal').classList.remove('open');
    renderIssues();
    if(!returnFromIssueEdit(saved.id,true))toast("Requirement saved");
  }catch(err){toast(err.message)}
  finally{button.disabled=false;button.textContent="Save"}
}
async function dispatchIssue(){
  const button=$('#dispatchIssue'),form=$('#issueForm');
  if(button.disabled)return;
  button.disabled=true;
  try{
    const draft=issueFromForm(),blocked=issueExecutionBlocked(draft);
    if(blocked)return toast(blocked);
    if(issueWithoutSOP(draft))return toast('Choose a LOOP for this requirement before starting a run.');
    button.textContent='Saving…';
    const issue=await persistIssue(draft);
    form.elements.id.value=issue.id;
    const workflowId=issue.workflowId||defaultSOPForIssue(issue);
    const rerun=(state.data.tasks||[]).some(task=>task.issueId===issue.id&&task.workflowId===workflowId);
    const message=rerun?'The requirement is saved. Confirm to start a new run from the first step.':
      'The requirement is saved. Confirm to start the run.';
    if(!await confirmIssueDispatch(issue,{workflowId,rerun,message}))return;
    if(await dispatchIssueById(issue.id,rerun,workflowId))$('#issueModal').classList.remove('open');
  }catch(error){toast(error.message)}
  finally{
    button.disabled=false;
    button.textContent='Start LOOP';
  }
}
const issueDispatchInFlight=new Set();
async function dispatchIssueById(issueId,rerun=false,workflowId=''){
  if(issueDispatchInFlight.has(issueId))return null;
  const issue=(state.data.issues||[]).find(i=>i.id===issueId);
  const blocked=issueExecutionBlocked(issue);
  if(blocked){toast(blocked);return null}
  if(clarificationNeedsConfirm(issue)){
    openIssueDetail(issueId,'clarify');
    toast("Confirm the clarification summary before triggering the LOOP");
    return null;
  }
  issueDispatchInFlight.add(issueId);
  const sandboxStatus=sopSandboxPendingText(workflowId||issue?.workflowId||defaultSOPForIssue(issue));
  const dismiss=sandboxStatus?toast(sandboxStatus,'info',0):null;
  try{
    const task=await api(`/api/issues/${encodeURIComponent(issueId)}/dispatch`,{method:'POST',body:JSON.stringify({rerun,workflowId})});
    if(issue){
      issue.latestTaskId=task.id;
      issue.status='in_progress';
      if(issueWithoutSOP(issue)&&workflowId){issue.sopMode='';issue.workflowId=workflowId}
    }
    if(!state.data.tasks)state.data.tasks=[];
    const existingTaskIdx=state.data.tasks.findIndex(t=>t.id===task.id);
    if(existingTaskIdx>=0)state.data.tasks[existingTaskIdx]=task;
    else state.data.tasks.unshift(task);
    if(task.runId){
      startLiveRun(task.runId);
      try{
        const run=await api(`/api/runs/${encodeURIComponent(task.runId)}`,{silent:true});
        if(run?.id){
          if(!state.data.runs)state.data.runs=[];
          const index=state.data.runs.findIndex(r=>r.id===run.id);
          if(index>=0)state.data.runs[index]={...state.data.runs[index],...run};
          else state.data.runs=sortRunsDescending([run,...state.data.runs]);
        }
      }catch{}
    }
    renderIssues();
    await openIssueDetail(issueId,'sop');
    toast(rerun?"Rerun created":"LOOP started",'ok');
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});
    setTimeout(()=>refreshIssues(),2000);
    setTimeout(()=>refreshIssues(),10000);
    return task;
  }catch(err){
    if(/clarif/i.test(err.message||'')){state.issueDetailTab='clarify';openIssueDetail(issueId,'clarify')}
    toast(err.message,'err');
    return null;
  }finally{
    dismiss?.();
    issueDispatchInFlight.delete(issueId);
  }
}
function defaultSOPForIssue(issue){
  if(issueWithoutSOP(issue))return '';
  const projectId=issue?.projectId||state.projectFilter;
  const project=(state.data.projects||[]).find(p=>p.id===projectId);
  const projectSOP=(project?.workflowId||'').trim();
  const runnable=runnableWorkflowOptions();
  const inRunnable=id=>id&&runnable.some(w=>w.id===id);
  const knownSOP=id=>id&&(state.data.workflows||[]).some(w=>w.id===id);
  const projectFix=projectId?`${projectId}-issue-fix`:'';
  // When the project's default LOOP is a platform generic template (e.g. the generic backend delivery LOOP included in new projects),
  // Gongfeng bugs also default to it; older projects bound to production LOOPs keep their existing defaults.
  const projectSOPDef=(state.data.workflows||[]).find(w=>w.id===projectSOP);
  const genericSOP=!!projectSOPDef&&!!projectSOPDef.generic;
  if(issue?.source==='gongfeng'||issue?.kind==='issue'){
    if(projectFix&&knownSOP(projectFix))return projectFix;
    if(genericSOP)return projectSOP;
    return inRunnable('issue-fix-production')?'issue-fix-production':(runnable[0]?.id||'issue-fix-production');
  }
  const playbook=projectPlaybook(project);
  if(playbook?.bindings?.[0]&&(inRunnable(playbook.bindings[0].workflowId)||knownSOP(playbook.bindings[0].workflowId)))return playbook.bindings[0].workflowId;
  if(inRunnable(projectSOP))return projectSOP;
  if(projectSOP&&knownSOP(projectSOP))return projectSOP;
  return inRunnable('requirement-development-production')?'requirement-development-production':(runnable[0]?.id||'requirement-development-production');
}
function bindIssueTriggers(root=document){root.querySelectorAll('[data-trigger-issue]').forEach(button=>{button.onclick=e=>{e.stopPropagation();e.preventDefault();triggerIssue(button.dataset.triggerIssue)}})}
async function resumeRun(runId,fromEl){
  if(!runId)return toast("No run to continue");
  const issue=(state.data.issues||[]).find(i=>i.id===issueIdForRun(runId));
  const blocked=issueExecutionBlocked(issue);if(blocked)return toast(blocked);
  const run=cachedRun(runId);
  if(queuedRunActionBlocked(runId))return;
  if(run?.status==='cancelled')return toast("Canceled runs can't be retried");
  let context=readHumanContext(fromEl);
  if(!context && !fromEl?.closest?.('[data-human-context-root]') && runRetryNeedsContext(run)){
    const typed=await afPrompt({title:"Add execution context",message:"Optionally add context, then continue from the failed step (e.g. failing test names). Leave empty to retry as is; cancel to abort.",placeholder:"e.g. Fix a test case or adjust dependencies",defaultValue:''});
    if(typed===null)return;
    context=typed.trim();
  }
  try{
    await requestRunActivation(runId,'retry',withHumanContext({reason:"Resume from failure",context}));
    const current=await syncRunControlState(runId);
    toast(runControlToast(current,"Resumed from the failed step; completed steps won't rerun"));
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});
    const issueId=issueIdForRun(runId);
    if(state.drawerOpen&&issueId)openIssueDetail(issueId,'sop');
  }catch(err){toast(err.message)}
}
async function triggerIssue(issueId,workflowId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId);
  if(!issue)return toast("Work item not found");
  const blocked=issueExecutionBlocked(issue);if(blocked)return toast(blocked);
  if(clarificationNeedsConfirm(issue)){openIssueDetail(issueId,'clarify');return toast("Confirm the clarification summary before triggering the LOOP")}
  if(issueWithoutSOP(issue)&&!String(workflowId||'').trim()){openIssueDetail(issueId,'sop');return toast("This requirement uses no LOOP; choose a LOOP to run first")}
  const targetWorkflow=String(workflowId||'').trim()||issue.workflowId||defaultSOPForIssue(issue);
  const laneTask=(state.data.tasks||[]).find(t=>t.issueId===issue.id&&t.workflowId===targetWorkflow);
  const active=laneTask&&['queued','dispatched','running'].includes(laneTask.status);
  const message=active?'This LOOP already has an active task. Confirm to start another run.':
    laneTask?'Start a new run from the first step. To continue from a failed step, use Retry.':'';
  if(!await confirmIssueDispatch(issue,{workflowId:targetWorkflow,rerun:!!laneTask,message}))return;
  try{
    await dispatchIssueById(issue.id,!!laneTask,targetWorkflow);
  }catch(err){toast(err.message)}
}
const issueDispatchPreflights=new Set();
async function confirmIssueDispatch(issue,{workflowId,rerun=false,reopen=false,message=''}){
  if(issueDispatchPreflights.has(issue.id)||issueDispatchInFlight.has(issue.id))return false;
  issueDispatchPreflights.add(issue.id);
  try{
    return await afOpenDialog(modal=>{
      const workflow=(state.data?.workflows||[]).find(w=>w.id===workflowId);
      const start=$('#confirmOkBtn'),cancel=$('#confirmCancelBtn');
      $('#confirmTitle').textContent=rerun?'Run LOOP again':'Start LOOP';
      $('#confirmMessage').setAttribute('data-i18n-data','');
      $('#confirmMessage').textContent=[workflow?.name,message].filter(Boolean).join(' · ')||issue.title;
      setConfirmIcon('info','workflow');
      start.className='button primary';
      start.textContent='Start run';
      start.disabled=true;
      cancel.textContent='Cancel';
      const host=document.createElement('section');
      host.setAttribute('data-workflow-readiness','');
      host.setAttribute('aria-live','polite');
      modal.querySelector('.confirm-modal-footer').before(host);
      renderWorkflowStartPreflight(host,workflow,{
        showSteps:true,
        projectId:issue.projectId,
        loadCheck:async()=>{
          const result=await api(`/api/issues/${encodeURIComponent(issue.id)}/dispatch-preflight`,{method:'POST',silent:true,body:JSON.stringify({workflowId,rerun,reopen})});
          return {...result,issueDispatch:true};
        },
        onResult:ready=>{start.disabled=!ready}
      });
      return {focus:cancel,value:confirmed=>{
        const ready=!start.disabled;
        host.remove();
        start.disabled=false;
        return confirmed&&ready;
      }};
    });
  }finally{issueDispatchPreflights.delete(issue.id)}
}
async function saveIssueSOPS(issueId,bindings){
  const issue=await api(`/api/issues/${encodeURIComponent(issueId)}/sops`,{method:'PUT',body:JSON.stringify({bindings})});
  const idx=(state.data.issues||[]).findIndex(i=>i.id===issue.id);
  if(idx>=0)state.data.issues[idx]=issue;
  if(state.issueDetailData?.issue?.id===issue.id){
    state.issueDetailData.issue=issue;
    try{const snap=await api(`/api/issues/${encodeURIComponent(issue.id)}/requirement`,{silent:true});if(snap)state.issueDetailData.requirement=snap}catch(e){}
    renderIssueDetailTab();
  }
  renderIssues();
  return issue;
}
function currentIssueSOPBindings(issueId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||state.issueDetailData?.issue;
  return effectiveIssueSOPBindings(issue).map((b,i)=>({id:b.id||('sop-'+b.workflowId),workflowId:b.workflowId,order:i+1,assigneeUserId:Number(b.assigneeUserId)||0,handoff:b.handoff||[],dependsOn:b.dependsOn||[]}));
}
async function addIssueSOP(issueId,workflowId){
  workflowId=String(workflowId||'').trim();
  if(!workflowId)return toast("Select a LOOP to bind");
  const bindings=currentIssueSOPBindings(issueId);
  if(bindings.some(b=>b.workflowId===workflowId))return toast("This LOOP is already bound");
  bindings.push({workflowId,order:bindings.length+1,assigneeUserId:0,handoff:[]});
  try{await saveIssueSOPS(issueId,bindings);toast("Added ",'ok')}catch(err){toast(err.message)}
}
async function removeIssueSOP(issueId,workflowId){
  const bindings=currentIssueSOPBindings(issueId).filter(b=>b.workflowId!==workflowId);
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function moveIssueSOP(issueId,workflowId,dir){
  const bindings=currentIssueSOPBindings(issueId);
  const idx=bindings.findIndex(b=>b.workflowId===workflowId);
  const next=idx+dir;
  if(idx<0||next<0||next>=bindings.length)return;
  const swap=bindings[idx];bindings[idx]=bindings[next];bindings[next]=swap;
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function setIssueSOPOwner(issueId,workflowId,userId){
  const bindings=currentIssueSOPBindings(issueId).map(b=>b.workflowId===workflowId?{...b,assigneeUserId:Number(userId)||0}:b);
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function setIssueSOPHandoff(issueId,workflowId,raw){
  const handoff=String(raw||'').split(',').map(s=>s.trim()).filter(Boolean);
  const bindings=currentIssueSOPBindings(issueId).map(b=>b.workflowId===workflowId?{...b,handoff}:b);
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function retriggerIssue(issueId,workflowId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||state.issueDetailData?.issue;
  if(!issue)return toast("Work item not found");
  if(issueTrackerClosed(issue))return toast("External work item is closed. Reopen it in the external system first");
  if(issueManuallyClosed(issue))return toast("Reopen this requirement before triggering a LOOP");
  if(clarificationNeedsConfirm(issue)){
    openIssueDetail(issue.id,'clarify');
    return toast("Confirm the clarification conclusion before retriggering");
  }
  const wf=String(workflowId||'').trim()||issue.workflowId||defaultSOPForIssue(issue);
  const ran=!!(state.data.tasks||[]).some(t=>t.issueId===issue.id&&t.workflowId===wf);
  const reopen=deliveryLocked(issue);
  const message=reopen?'Reopen the requirement and start a new LOOP run from the first step.':
    'Completed steps run again. Existing run history is retained.';
  if(!await confirmIssueDispatch(issue,{workflowId:wf,rerun:ran,reopen,message}))return;
  try{
    let target=issue;
    if(reopen)target=await reopenDeliveredIssueSilent(target.id);
    if(!String(target.workflowId||'').trim())target=await persistIssue({...target,workflowId:wf});
    await dispatchIssueById(target.id,ran,wf);
  }catch(err){toast(err.message)}
}
async function reopenDeliveredIssueSilent(issueId){
  const issue=await api(`/api/issues/${encodeURIComponent(issueId)}/reopen`,{method:'POST',body:'{}'});
  const idx=(state.data.issues||[]).findIndex(i=>i.id===issue.id);
  if(idx>=0)state.data.issues[idx]=issue;
  return issue;
}
async function reopenDeliveredIssue(issueId){
  if(!await afConfirm({title:"Confirm reopen",message:"After reopening, this work item can trigger a LOOP again. Continue?",confirmText:"Reopen"}))return;
  try{
    const issue=await reopenDeliveredIssueSilent(issueId);
    renderIssues();
    $('#issueModal')?.classList.remove('open');
    if(state.drawerOpen&&state.selectedIssue===issue.id)openIssueDetail(issue.id);
    toast("Work item reopened; you can trigger a LOOP again");
  }catch(err){toast(err.message)}
}
function canRerunFromNode(r){
  if(!r||gongfengIssueClosed(runContext(r).issue))return false;
  return ['waiting','failed','cancelled','succeeded'].includes(r.status)&&
    !Object.values(r.nodes||{}).some(n=>['running','pending_input'].includes(n?.status))&&
    runNodeChoices(r).some(n=>r.nodes?.[n.id]);
}
function canRerunFromHere(r,nodeId){
  return !!nodeId&&canRerunFromNode(r)&&runNodeChoices(r).some(node=>node.id===nodeId);
}
function runNodeChoices(r){
  const wf=r.workflowSnapshot?.id?r.workflowSnapshot:((state.data.workflows||[]).find(w=>w.id===r.workflowId)||{});
  const defs=wf.nodes||[];
  const seen=new Set();
  const out=[];
  const upstreamReady=id=>{
    const node=defs.find(n=>n.id===id),incoming=(wf.edges||[]).map((edge,index)=>({...edge,index})).filter(e=>e.target===id);
    let selected=0,skipped=0;
    for(const edge of incoming){
      const upstream=r.nodes?.[edge.source];
      if(upstream?.status==='skipped'){skipped++;continue}
      if(upstream?.status!=='succeeded')return false;
      const source=defs.find(n=>n.id===edge.source);
      if(edge.condition||source?.defaultTarget===id){
        const decision=upstream.routeDecision;
        if(!decision)return false;
        const key=decision.edgeKeyVersion? (edge.id?'id:'+edge.id:'index:'+edge.index):String(edge.index);
        if(!decision?.selectedEdges?.[key]){skipped++;continue}
      }
      selected++;
    }
    if(incoming.length&&(node?.joinRule==='none_failed_min_one_success'?selected===0:skipped>0))return false;
    const visited=new Set([id]);
    const queue=[id];
    while(queue.length){
      const target=queue.shift();
      for(const edge of wf.edges||[]){
        if(edge.target!==target||visited.has(edge.source))continue;
        if(!['succeeded','skipped'].includes(r.nodes?.[edge.source]?.status))return false;
        visited.add(edge.source);
        queue.push(edge.source);
      }
    }
    return true;
  };
  for(const n of defs){
    if(!r.nodes?.[n.id]||!upstreamReady(n.id))continue;
    seen.add(n.id);
    out.push({id:n.id,name:n.name||n.id,type:n.type||'',status:r.nodes?.[n.id]?.status||'pending'});
  }
  if(!defs.length){
    for(const [id,nr] of Object.entries(r.nodes||{})){
      if(seen.has(id))continue;
      out.push({id,name:id,type:'',status:nr?.status||'pending'});
    }
  }
  return out;
}
function runNodeAllowsContext(node){return !!node?.type&&!isScriptWorkflowNode(node)}
function afRerunFromNode(run,nodeId){
  const fields=$('#rerunFromNodeFields');
  const context=$('#rerunFromNodeContext');
  const contextFields=$('#rerunFromNodeContextFields');
  const hint=$('#rerunFromNodeHint');
  if(!$('#confirmModal')||!fields||!context||!contextFields||!hint)return Promise.resolve(null);
  const node=runNodeChoices(run).find(n=>n.id===nodeId);
  if(!node){toast("This step can't be rerun from here right now");return Promise.resolve(null)}
  return afOpenDialog(()=>{
    $('#confirmTitle').textContent="Rerun from here";
    $('#confirmMessage').textContent=`Rerun from "${node.name}" and its downstream steps while keeping completed upstream steps.${run.workspaceCleanedAt&&!String(run.workspaceCleanedAt).startsWith('0001-')?" The workspace was recycled: existing snapshots are restored first; without a snapshot the repository and archived upstream artifacts are re-prepared, and unsaved historical files cannot be recovered.":''}`;
    fields.hidden=false;
    context.value='';
    const allowsContext=runNodeAllowsContext(node);
    contextFields.hidden=!allowsContext;
    hint.textContent=allowsContext?"Additional notes are added to this run's context.":"Script steps don't accept additional context.";
    const okBtn=$('#confirmOkBtn');
    okBtn.textContent="Start rerun";
    okBtn.className='button primary';
    $('#confirmCancelBtn').textContent="Cancel";
    setConfirmIcon('info','refresh');
    return {
      focus:allowsContext?context:okBtn,
      value:isOk=>{
        fields.hidden=true;
        return isOk?{nodeId,context:allowsContext?context.value.trim():''}:null;
      },
    };
  });
}
async function openRerunFromNode(run,nodeId){
  if(!run?.id)return;
  if(!canRerunFromHere(run,nodeId))return toast("This step can't be rerun from here right now");
  const choice=await afRerunFromNode(run,nodeId);
  if(!choice?.nodeId)return;
  const issueId=run.executionContext?.issueId||issueIdForRun(run.id);
  const issue=(state.data.issues||[]).find(i=>i.id===issueId);
  if(issueTrackerClosed(issue))return toast("External work item is closed. Reopen it in the external system first");
  if(issueManuallyClosed(issue))return toast("Reopen this requirement before rerunning from here");
  try{
    if(deliveryLocked(issue))await reopenDeliveredIssueSilent(issue.id);
    await requestRunActivation(run.id,'retry',{nodeId:choice.nodeId,reason:"Rerun from step",context:choice.context||''});
    const next=await syncRunControlState(run.id);
    toast(runControlToast(next,"Rerunning from this step; completed upstream steps are kept"));
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});

  }catch(err){toast(err.message,'err')}
}
