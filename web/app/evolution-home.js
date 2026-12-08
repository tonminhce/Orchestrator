// Home page organizes current improvements by issue; reuses real data and existing actions.
// Visual tokens and icons follow Harness UI (MIT); see harness-ui-LICENSE.txt.
function evoHomeCheck(){return evo.lastCheck?.projectId===evoProjectId()?evo.lastCheck:null}
function evoHomeButton(label,attr,primary=false){
  return `<button type="button" class="kb-btn${primary?' primary':''}" ${attr}>${label}</button>`;
}
function evoHomeSyncChecking(){
  $$('#evoDiagnose,[data-evo-rediagnose],[data-evo-home-check]').forEach(b=>b.disabled=evo.diagnosing);
  $$('#evoDiagnose [data-evo-check-label],[data-evo-home-check] [data-evo-check-label]').forEach(el=>el.textContent=evo.diagnosing?"Diagnosing…":"Run diagnosis");
}
function evoHomeEmptyHTML(){
  const check=evoHomeCheck(),hasRuns=check?check.runs>0:!!evo.overview?.health?.some(h=>h.runs>0);
  const title=check?check.findings?"Check completed":hasRuns?"No pending issues":"No analyzable runs in this project":"No improvement records";
  const note=check?check.findings?"Refresh the list to see handling progress.":hasRuns?"If artifacts miss expectations, report specifics on the run details page.":"Complete a task using an agent or rule first, then come back to check.":hasRuns?"Start a diagnosis from the top right, or report issues on run details.":"Complete a task first, then start improving from its run results.";
  const action=check?.findings?evoHomeButton("Refresh list",'data-evo-reload'):evoHomeButton(`${evoReviewIcon('play')}View runs`,'data-evo-home-runs');
  return `<section class="evo-home-empty" aria-labelledby="evoHomeEmptyTitle"><div class="evo-home-empty-mark">${evoReviewIcon(check&&hasRuns?'check':'workflow')}</div><h2 id="evoHomeEmptyTitle">${title}</h2><p>${escapeHTML(note)}</p><div class="evo-home-empty-actions">${action}</div></section>`;
}
function evoHomeBrief(raw,limit=28){
  const first=String(raw||'').trim().split(/[.!?](?:\s|$)|[\r\n]/u,1)[0].trim();
  return evoStoryBrief(first,limit);
}
function evoHomeProblem(row){
  const {p,r}=row;
  if(p?.review?.problem)return evoHomeBrief(p.review.problem);
  const raw=r?.title||p?.title||row.title||"Improve issues";
  // Execution wrappers repeat internal instructions. The signal type is a clearer list title.
  if(/^agent submitted terminal failure:/i.test(raw))return EVO_SIGNALS[r?.c?.kind]||"Step failed";
  return evoHomeBrief(raw)||"Improve issues";
}
function evoHomeUpdated(row){
  return (row.history&&evoTime(row.p.decidedAt))||evoTime(row.p?.updatedAt)||
    evoTime(row.r?.f.updatedAt)||evoTime(row.r?.f.lastSeenAt)||evoTime(row.queue?.[0]?.updatedAt);
}
function evoHomeRowHTML(row){
  const {p,r,asset,key}=row,state=evoListProgress(row);
  const problem=evoHomeProblem(row),rawProblem=p?.review?.problem||r?.title||p?.title||problem;
  const change=p?.review?.changes?.[0]?.title||(p?.status!=='drafting'&&p?.title!==rawProblem?p?.title:'')||'';
  const workflows=evoFindingWorkflows(r?.f);
  const related=workflows.length===1?`LOOP · ${workflows[0].name}`:workflows.length>1?`${workflows.length} LOOPs`:evoProductName(asset.assetName||asset.assetId||"Unknown object",asset.assetKind,asset.assetId);
  const glyph=r?.c?.kind==='user_feedback'?'user':'alert';
  const updated=evoHomeUpdated(row),date=updated?new Date(updated):null;
  const time=date&&!Number.isNaN(+date)?`<time datetime="${escapeHTML(updated)}" data-tooltip="${escapeHTML(date.toLocaleString())}">${escapeHTML(evoIssueDate(updated))}</time>`:'—';
  const destination=row.history?`data-evo-proposal="${escapeHTML(p.id)}"`:`data-evo-asset-group="${escapeHTML(key)}"`;
  return `
    <button type="button" class="evo-home-row" ${destination} data-evo-key="${escapeHTML(key)}">
      <span class="evo-home-mark">${evoFindingPriorityHTML(r?.f)||evoReviewIcon(glyph)}</span>
      <span class="evo-home-problem">
        <b data-tooltip="${escapeHTML(rawProblem)}">${escapeHTML(problem)}</b>
        <span class="evo-home-asset" data-tooltip="${escapeHTML(workflows.map(w=>w.name).join(', ')||related)}">${escapeHTML(related)}</span>
      </span>
      <span class="evo-home-summary"${change?` data-tooltip="${escapeHTML(change)}"`:''}>${escapeHTML(evoHomeBrief(change,30))}</span>
      <span class="evo-home-next">${kbBadge(escapeHTML(row.conflict?"Parallel conflict exists":state.label),row.conflict?'err':state.tone)}</span>
      <span class="evo-home-updated">${time}</span>
      <span class="evo-home-chevron">${evoIcon('chevron')}</span>
    </button>`;
}
function evoHomeStatusHTML(){
  const check=evoHomeCheck();
  const checkNote=check?`<p class="evo-home-check-note" role="status">${evoReviewIcon('check')}${`Last checked ${check.runs} runs · ${check.findings} issues`}<span>${escapeHTML(relativeTime(check.at))}</span></p>`:'';
  const error=evo.checkError?`<div class="evo-home-check-error" role="alert">${'Check failed: '}${escapeHTML(evo.checkError)}${evoHomeButton('Retry','data-evo-home-check')}</div>`:'';
  return error+checkNote;
}
function evoReadErrorHTML(){
  return evo.error?`<div class="evo-home-check-error" role="alert">Failed to load: ${escapeHTML(evo.error)}${evoHomeButton("Retry",'data-evo-reload')}</div>`:'';
}
function evoHomeBuckets(all){
  return {
    all,
    active:all.filter(r=>evoListCategory(r)==='todo'),
    doing:all.filter(r=>evoListCategory(r)==='doing'),
    released:all.filter(r=>r.p?.status==='released'),
    rolled_back:all.filter(r=>r.p?.status==='rolled_back')
  };
}
function evoHomeSummaryHTML(){
  const groups=evoHomeBuckets(evoUnifiedRows());
  const stats=[
    ['alert',"Pending issues",groups.active.length,'warn'],
    ['refresh',"Iterating",groups.doing.length,'accent'],
    ['arrow-up',"Published",evoAllProposals().filter(p=>p.status==='released').length,'success']
  ];
  return `<div class="evo-workspace-metrics">${stats.map(([icon,label,value,tone])=>`
    <section class="evo-workspace-stat" data-tone="${tone}">
      <h2><span>${evoReviewIcon(icon)}</span>${label}</h2><b>${value}</b>
    </section>`).join('')}</div>`;
}
const EVO_TASK_SECTIONS=[['tasks',"Improvement tasks"],['released',"Recent releases"],['rolled_back',"Rollback records"]];
const EVO_TASK_STATUSES=[['all',"All statuses"],['active',"Todo"],['doing',"Iterating"],['released',"Published"],['rolled_back',"Rolled back"]];
function evoHomeSectionRows(all){
  return evo.list.section==='released'||evo.list.section==='rolled_back'?all.flatMap(group=>group.proposals
    .filter(p=>p.status===evo.list.section).map(p=>({
      key:`proposal:${p.id}`,history:true,p,asset:p,
      r:group.issues.find(r=>r.f.id===p.findingId||r.f.proposalId===p.id)
    }))):evoHomeBuckets(all)[evo.list.status]||all;
}
function evoHomeListHTML(all){
  const q=(evo.list.q||'').trim().toLocaleLowerCase();
  const list=evoHomeSectionRows(all).filter(row=>{
    const workflows=evoFindingWorkflows(row.r?.f);
    return (!evo.list.sop||workflows.some(w=>w.id===evo.list.sop))&&
      (!q||[evoHomeProblem(row),row.r?.title,row.asset.assetName,row.p?.title,row.p?.review?.changes?.[0]?.title,...workflows.map(w=>w.name)]
        .some(v=>String(v||'').toLocaleLowerCase().includes(q)));
  });
  const needsAttention=r=>r.p?.watch?.status==='degraded'||r.p?.summary?.regressed>0;
  const priority={todo:0,doing:1,done:2};
  const impact=r=>r.r?.f.triage?.score||0;
  const newest=(a,b)=>(Date.parse(evoHomeUpdated(b))||0)-(Date.parse(evoHomeUpdated(a))||0);
  list.sort(evo.list.sort==='recent'||evo.list.section&&evo.list.section!=='tasks'?
    newest:(a,b)=>Number(needsAttention(b))-Number(needsAttention(a))||
    impact(b)-impact(a)||priority[evoListCategory(a)]-priority[evoListCategory(b)]||newest(a,b));
  const pages=Math.max(1,Math.ceil(list.length/10));evo.list.page=Math.max(0,Math.min(evo.list.page,pages-1));
  const rows=list.slice(evo.list.page*10,(evo.list.page+1)*10).map(evoHomeRowHTML).join('');
  const filtered=q||evo.list.sop||(!evo.list.section||evo.list.section==='tasks')&&evo.list.status!=='all';
  const empty=`<div class="evo-home-filter-empty">${filtered?"No matching tasks":evo.list.section==='released'?"No release records":evo.list.section==='rolled_back'?"No rollback records":"No improvement tasks"}
    ${filtered?evoHomeButton("Clear filters",'data-evo-list-reset'):''}</div>`;
  const pager=pages>1?`<footer class="evo-list-footer"><nav aria-label="Improvement pagination"><button type="button" data-evo-unified-page="${evo.list.page-1}"${evo.list.page?'':' disabled'}>Previous</button><span>${evo.list.page+1}/${pages}</span><button type="button" data-evo-unified-page="${evo.list.page+1}"${evo.list.page+1<pages?'':' disabled'}>Next</button></nav></footer>`:'';
  const columns=rows?'<div class="evo-home-columns" aria-hidden="true"><span>Issue / Linked LOOP</span><span>Change summary</span><span>Current stage</span><span>Updated</span></div>':'';
  return `<section id="evoUnifiedList" class="evo-home-list" aria-label="Task records">${columns}${rows||empty}</section>${pager}`;
}
function evoHomeTasksHTML(all){
  if(!all.length)return evoHomeEmptyHTML();
  const section=evo.list.section||'tasks';
  const workflows=[...new Map(all.flatMap(group=>group.issues.flatMap(r=>evoFindingWorkflows(r.f))).map(w=>[w.id,w])).values()];
  return `<div class="evo-home-tabs" role="group" aria-label="Improvement records">${EVO_TASK_SECTIONS.map(([key,label])=>
      `<button type="button" data-evo-list-section="${key}" data-evo-key="section:${key}" aria-pressed="${section===key}">${label}</button>`).join('')}</div>
    <div class="evo-home-toolbar">
      ${section==='tasks'?`<select class="kb-input" data-evo-task-filter="status" data-evo-key="task-status" aria-label="Task status">${EVO_TASK_STATUSES.map(([key,label])=>
        `<option value="${key}"${evo.list.status===key?' selected':''}>${label}</option>`).join('')}</select>`:''}
      ${workflows.length?`<select class="kb-input" data-evo-task-filter="sop" data-evo-key="task-sop" aria-label="Linked LOOP"><option value="">All LOOPs</option>${workflows.map(w=>
        `<option value="${escapeHTML(w.id)}"${evo.list.sop===w.id?' selected':''} data-i18n-skip>${escapeHTML(w.name)}</option>`).join('')}</select>`:''}
      <label class="evo-home-search">${evoReviewIcon('search')}<input class="kb-input" type="search" data-evo-task-search data-evo-key="task-search" aria-label="Search issues, LOOPs, or tasks" placeholder="Search issues, LOOPs, or tasks" value="${escapeHTML(evo.list.q||'')}"></label>
      ${section==='tasks'?`<select class="kb-input" data-evo-task-filter="sort" data-evo-key="task-sort" aria-label="Sort improvement tasks">
        <option value="impact">By impact</option><option value="recent"${evo.list.sort==='recent'?' selected':''}>Recently updated</option></select>`:''}
    </div>
    <div id="evoHomeResults">${evoHomeListHTML(all)}</div>`;
}
function evoHomeHTML(){
  if(typeof evoSOPIsEnabledView==='function'&&evoSOPIsEnabledView())return evoSOPHomeHTML();
  const all=evoUnifiedRows();
  const backToSOP=Array.isArray(evo.overview?.sops)?'<div class="evo-sop-mode-banner"><button type="button" class="kb-btn quiet small" data-evo-sop-mode="sop">‹ Back to LOOP evolution list</button></div>':'';
  return `<div class="evo-home">
    ${backToSOP}
    ${evoHomeStatusHTML()}
    <section id="evoWorkspaceTasks" class="evo-workspace-tasks" aria-label="Improvement tasks">${evoHomeTasksHTML(all)}</section>
  </div>`;
}
function evoUpdateHomeResults(){
  const results=$('#evoHomeResults');
  if(!results)return;
  results.innerHTML=evoHomeListHTML(evoUnifiedRows());
  window.AgentFlowHarnessIcons?.hydrate(results);
}
function evoUpdateWorkspaceTasks(){
  const tasks=$('#evoWorkspaceTasks');
  if(!tasks)return;
  const key=tasks.contains(document.activeElement)?document.activeElement.dataset.evoKey:'';
  tasks.innerHTML=evoHomeTasksHTML(evoUnifiedRows());
  window.AgentFlowHarnessIcons?.hydrate(tasks);
  if(key)tasks.querySelector(`[data-evo-key="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
}
document.addEventListener('click',event=>{
  const button=event.target.closest?.('[data-evo-home-check],[data-evo-home-runs]');
  if(!button||button.disabled||!evoActive())return;
  if(button.hasAttribute('data-evo-home-check'))return evoDiagnose(button);
  switchView('runs');
});

function evoSOPDetectionHTML(){
  const setting=evo.overview?.sopDetection;
  return `<form id="evoSOPDetection" class="evo-sop-detection kb-panel" aria-label="LOOP auto-detection settings">
    <label class="evo-sop-setting">
      <span><b>LOOP auto-detection</b><small>After new runs finish, check for repeated steps, repeated tool calls, and call failures.</small></span>
      <input type="checkbox" name="enabled" role="switch" aria-label="LOOP auto-detection"${setting?.enabled?' checked':''}>
    </label>
    <div class="evo-sop-setting">
      <span><b>Detection model</b><small>Uses the saved account configuration.</small></span>
      <fieldset class="evo-sop-model"${setting?.enabled?'':' disabled'}>${window.AgentFlowAssistantModels?.featurePickerHTML('model')||''}</fieldset>
    </div>
    <footer><span data-evo-detection-status role="status"></span><button type="submit" class="kb-btn small" disabled>Save</button></footer>
  </form>`;
}
function evoBindSOPDetection(form){
  if(!form)return;
  const pid=evo.projectId,setting=evo.overview?.sopDetection||{},enabled=form.elements?.enabled||form.querySelector('[name="enabled"]');
  if(!enabled)return;
  const model=form.querySelector('[data-feature-model]'),submit=form.querySelector('[type=submit]');
  const status=form.querySelector('[data-evo-detection-status]');
  const picker=form.querySelector('.evo-sop-model');
  let changed=false,pending=false;
  const refresh=()=>{
    picker.disabled=pending||!enabled.checked;
    submit.disabled=pending||!changed||(enabled.checked&&!model?.value);
  };
  enabled.onchange=()=>{changed=true;status.textContent='';refresh()};
  window.AgentFlowAssistantModels?.bindFeaturePicker(picker,{
    model:setting.model||'',keepSaved:true,onChange:()=>{changed=true;status.textContent='';refresh()}
  })?.then(refresh);
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled||pid!==evoProjectId())return;
    pending=true;refresh();enabled.disabled=true;
    try{
      const next=await api(`/api/evolution/sop-detection?projectId=${encodeURIComponent(pid)}`,{
        method:'PUT',body:JSON.stringify({enabled:enabled.checked,model:model?.value||''})
      });
      if(!form.isConnected||pid!==evoProjectId())return;
      evo.overview.sopDetection=next;
      changed=false;status.textContent="Saved";enabled.checked=next.enabled;
    }catch(err){
      if(form.isConnected)status.textContent=err.message;
    }finally{
      pending=false;enabled.disabled=false;refresh();
    }
  };
}
