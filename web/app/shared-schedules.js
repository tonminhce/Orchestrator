// Shared definitions contain no project credentials, notification bindings or run state.
let sharedScheduleCatalog=[];
const sharedScheduleVersionCache=new Map();
let aiScheduleTab='project';
let sharedScheduleQuery='';
let sharedScheduleCatalogRequest=0;
let sharedScheduleCatalogLoading=false;
let sharedScheduleCatalogError='';
let sharedScheduleVersionRequest=0;
let sharedScheduleEditorBaseVersion=0;
let sharedScheduleEditorContext=null;
let sharedSchedulePublishRequest=0;
let sharedSchedulePublishPreview=null;
function rememberSharedScheduleVersions(versions){
  for(const v of versions||[])sharedScheduleVersionCache.set(`${v.id}:${v.version}`,v);
}
function sharedScheduleDefinition(id,version){return sharedScheduleVersionCache.get(`${id}:${version}`)}
async function refreshSharedScheduleCatalog(){
  const request=++sharedScheduleCatalogRequest;
  sharedScheduleCatalogLoading=true;sharedScheduleCatalogError='';renderAISchedulePanels();
  try{
    const items=await api('/api/shared-schedule-tasks',{silent:true});
    if(request!==sharedScheduleCatalogRequest)return sharedScheduleCatalog;
    sharedScheduleCatalog=Array.isArray(items)?items:[];
    rememberSharedScheduleVersions(sharedScheduleCatalog);
    return sharedScheduleCatalog;
  }catch(err){if(request===sharedScheduleCatalogRequest)sharedScheduleCatalogError=err.message;throw err}
  finally{if(request===sharedScheduleCatalogRequest){sharedScheduleCatalogLoading=false;renderAISchedulePanels()}}
}
const aiScheduleTabs=['project','trigger','market','executions'];
async function selectAIScheduleTab(tab){
  aiScheduleTab=aiScheduleTabs.includes(tab)?tab:'project';
  renderAISchedulePanels();
  if(aiScheduleTab==='market')try{await refreshSharedScheduleCatalog()}catch{}
  if(aiScheduleTab==='executions')await refreshScheduleExecutions();
}
function renderAISchedulePanels(){
  const market=aiScheduleTab==='market';
  $$('[data-ai-schedule-tab]').forEach(b=>{const active=b.dataset.aiScheduleTab===aiScheduleTab;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active))});
  $('#aiScheduleProjectPanel').hidden=aiScheduleTab!=='project';$('#aiScheduleMarketPanel').hidden=!market;
  const trigger=$('#aiScheduleTriggerPanel');if(trigger)trigger.hidden=aiScheduleTab!=='trigger';
  const execPanel=$('#aiScheduleExecPanel');if(execPanel)execPanel.hidden=aiScheduleTab!=='executions';
  $('#sharedScheduleSearchField').hidden=!market;
  $('#aiScheduleProjectCount').textContent=scheduleJobsInView(state.data.scheduleJobs,state.projectFilter).filter(j=>j.skipDispatch&&state.projectFilter).length;
  $('#sharedScheduleMarketCount').textContent=sharedScheduleCatalog.length;
  if(market)renderSharedScheduleMarket();
  if(typeof renderScheduleExecutions==='function')renderScheduleExecutions();
}
function renderSharedScheduleMarket(){
  const host=$('#sharedScheduleLibrary'),projectId=state.projectFilter;
  const focused=document.activeElement;
  const action=host.contains(focused)?['subscribeShared','readShared'].find(key=>focused.dataset[key]):null;
  const focusId=action?focused.dataset[action]:null;
  const items=sharedScheduleCatalog.filter(v=>[v.name,v.description,v.sourceProjectName,v.sourceProjectId,...(v.parameters||[]).map(p=>p.label)].join(' ').toLowerCase().includes(sharedScheduleQuery));
  const project=currentProject();
  // The project name is user data: keep it out of the translator's fragment rules.
  const target=`<span data-i18n-skip>${escapeHTML(project?.name||projectId)}</span>`;
  $('#sharedScheduleMarketHint').innerHTML=projectId?`<span>Subscriptions are added to “${target}”; its parameters, schedule and notifications are configured in this project. Upgrade by hand when a new version is published.</span>`:'<span>Shared tasks can be browsed across projects; select a project before subscribing.</span>';
  const status=$('#sharedScheduleMarketStatus');
  status.innerHTML=sharedScheduleCatalogError?`<div class="shared-schedule-market-error">${'Failed to load shared tasks: '}<span data-i18n-data>${escapeHTML(sharedScheduleCatalogError)}</span> <button type="button" class="button ghost small" data-retry-shared>${'Retry'}</button></div>`:'';
  status.querySelector('[data-retry-shared]')?.addEventListener('click',()=>refreshSharedScheduleCatalog().catch(()=>{}));
  host.setAttribute('aria-busy',String(sharedScheduleCatalogLoading));
  if(!sharedScheduleCatalog.length){host.innerHTML=`<div class="shared-schedule-market-empty">${sharedScheduleCatalogLoading?'Loading shared tasks…':sharedScheduleCatalogError?'Shared tasks could not be loaded. Try again.':'No shared tasks yet. Click “Publish as shared” next to a standalone AI scheduled task in this project so other projects can subscribe.'}</div>`;return}
  host.innerHTML=items.map(v=>{
    const count=(state.data.scheduleJobs||[]).filter(j=>projectId&&j.projectId===projectId&&j.sharedTaskId===v.id).length;
    return `<article class="mcp-market-card"><div class="mcp-card-head"><span class="shared-schedule-market-icon"><svg class="agent-icon harness-icon" data-icon="clock" width="22" height="22" aria-hidden="true" focusable="false"></svg></span><div><h3 data-i18n-skip>${escapeHTML(v.name)}</h3><span class="shared-schedule-market-source" data-i18n-skip>${escapeHTML(v.sourceProjectName||v.sourceProjectId)}</span></div><span class="hui-badge" data-tone="neutral" data-size="sm">v${v.version}</span></div><p${v.description?' data-i18n-skip':''}>${escapeHTML(v.description||'No description yet. Open the details to see the prompt and parameters.')}</p><div class="shared-schedule-market-meta"><span>${'Recommended'} ${escapeHTML(scheduleJobTimingLabel(v))}</span><span>${sharedScheduleParameterCount((v.parameters||[]).length)}</span>${count?`<span class="shared-schedule-subscribed">${`${count} subscribed in this project`}</span>`:''}</div><div class="shared-schedule-market-actions"><button type="button" class="button ghost small" data-read-shared="${escapeHTML(v.id)}">${'View details'}</button><button type="button" class="button primary small" data-subscribe-shared="${escapeHTML(v.id)}" ${projectId?'':'disabled'}>${count?'Add another':'Subscribe'}</button></div></article>`;
  }).join('')||`<div class="shared-schedule-market-empty">${'No shared tasks match. Try other keywords.'}</div>`;
  host.querySelectorAll('[data-read-shared]').forEach(b=>b.onclick=()=>openSharedScheduleVersions(b.dataset.readShared,false));
  host.querySelectorAll('[data-subscribe-shared]').forEach(b=>b.onclick=()=>{
    if(state.projectFilter!==projectId||!projectId)return toast('Select a project first');
    const v=items.find(v=>v.id===b.dataset.subscribeShared);if(!v)return;
    openScheduleJobModal('assistant',{name:v.name,skipDispatch:true,sharedTaskId:v.id,sharedTaskVersion:v.version,parameterValues:{},assistantModel:v.model,cron:v.cron,intervalSec:v.intervalSec,timeoutMinutes:v.timeoutMinutes});
  });
  window.AgentFlowHarnessIcons?.hydrate(host);
  if(focusId)[...host.querySelectorAll('[data-read-shared],[data-subscribe-shared]')].find(el=>el.dataset[action]===focusId)?.focus();
}
function sharedScheduleRowInfo(job){
  if(!job.sharedTaskId)return '';
  const v=sharedScheduleDefinition(job.sharedTaskId,job.sharedTaskVersion);
  return `<span class="shared-schedule-origin">${'Subscription'} · v${Number(job.sharedTaskVersion)}${v?` · ${escapeHTML(v.sourceProjectName||v.sourceProjectId)}`:''}</span>`;
}
// Only a pending update stays on the row; publishing and browsing versions
// live in the row's ⋯ menu (sharedScheduleRowMenuItem).
function sharedScheduleAvailableUpdate(job){
  if(!job.skipDispatch||!job.sharedTaskId)return null;
  const latest=sharedScheduleCatalog.find(v=>v.id===job.sharedTaskId);
  return latest?.version>job.sharedTaskVersion?latest:null;
}
function sharedScheduleRowAction(job){
  const latest=sharedScheduleAvailableUpdate(job);
  if(!latest)return '';
  return `<button type="button" class="button hui-btn-soft small" data-shared-versions="${escapeHTML(job.id)}">${`New version v${latest.version}`}</button>`;
}
function sharedScheduleRowMenuItem(job,item){
  if(!job.skipDispatch)return '';
  if(!job.sharedTaskId)return item('data-publish-schedule','Publish as shared','layers');
  return sharedScheduleAvailableUpdate(job)?'':item('data-shared-versions','View versions','layers');
}
function bindSharedScheduleRowActions(host){
  host.querySelectorAll('[data-publish-schedule]').forEach(b=>b.onclick=()=>openSharedSchedulePublish(b.dataset.publishSchedule));
  host.querySelectorAll('[data-shared-versions]').forEach(b=>b.onclick=async()=>{
    const job=(state.data.scheduleJobs||[]).find(j=>j.id===b.dataset.sharedVersions);
    if(!job)return;
    const opening=openScheduleJobModal('assistant',job),editorVersion=scheduleModalVersion;
    await opening;
    if(editorVersion===scheduleModalVersion&&$('#scheduleModal').classList.contains('open')&&$('#scheduleJobForm').elements.id.value===job.id)openSharedScheduleVersions(job.sharedTaskId,true);
  });
}
function sharedScheduleFormPayload(f){
  const id=f.elements.sharedTaskId?.value;
  if(!id)return {};
  const parameterValues=Object.fromEntries([...f.querySelectorAll('[data-shared-param]')].map(el=>[el.dataset.sharedParam,el.value]));
  return {sharedTaskId:id,sharedTaskVersion:Number(f.elements.sharedTaskVersion.value),parameterValues,assistantPrompt:''};
}
function sharedSchedulePreview(v,values){
  return String(v.prompt||'').replace(/\{\{\s*params\.([^{}]+?)\s*\}\}/g,(_,name)=>values[name.trim()]??'');
}
function fillSharedScheduleForm(job){
  const f=$('#scheduleJobForm'),section=$('#sharedScheduleBinding');
  const bound=!!job.sharedTaskId&&f.elements.jobKind.value==='assistant';
  f.elements.sharedTaskId.value=bound?job.sharedTaskId:'';
  f.elements.sharedTaskVersion.value=bound?job.sharedTaskVersion:'';
  const enhanced=!f.querySelector('[data-schedule-reference-editor]').hidden;
  f.querySelector('[data-schedule-prompt]').hidden=bound||enhanced||f.elements.jobKind.value!=='assistant';
  f.elements.assistantPrompt.required=!bound&&!enhanced&&f.elements.jobKind.value==='assistant';
  section.hidden=!bound;
  f.querySelector('[type="submit"]').disabled=false;
  if(!bound){scheduleSharedPrompt='';section.replaceChildren();return}
  const v=sharedScheduleDefinition(job.sharedTaskId,job.sharedTaskVersion);
  const pinnedRefs=Array.isArray(v?.references)?v.references:[];
  const liveRefsMatch=Array.isArray(job.references)&&job.references.length===pinnedRefs.length&&pinnedRefs.every((ref,i)=>job.references[i]?.type===ref.type&&job.references[i]?.id===ref.id);
  const sameVersion=!sharedScheduleEditorContext||!v||v.version===sharedScheduleEditorBaseVersion;
  scheduleAssistantReferences=structuredClone(sameVersion&&liveRefsMatch?job.references:pinnedRefs);
  if(typeof renderScheduleReferenceWarning==='function')renderScheduleReferenceWarning();
  if(!v){
    section.innerHTML=`<p class="schedule-field-hint" role="status">${'Loading the subscribed version…'}</p>`;
    f.querySelector('[type="submit"]').disabled=true;
    return;
  }
  const values=Object.fromEntries((v.parameters||[]).map(p=>[p.name,Object.hasOwn(job.parameterValues||{},p.name)?job.parameterValues[p.name]:(p.default||'')]));
  section.innerHTML=`<div class="shared-schedule-section-head"><div><b data-i18n-skip>${escapeHTML(v.name)}</b><p class="schedule-field-hint">${'Source: '}<span data-i18n-skip>${escapeHTML(v.sourceProjectName||v.sourceProjectId)}</span> · ${sharedScheduleEditorContext&&v.version!==sharedScheduleEditorBaseVersion?'Unsaved':'Pinned'} v${v.version}</p></div><button type="button" class="button ghost small" data-choose-shared-version aria-expanded="false">${'View / switch version'}</button></div><p class="schedule-field-hint"${v.description?' data-i18n-skip':''}>${escapeHTML(v.description||'The shared task maintains the prompt; the schedule, model, parameters and notifications are saved in this project.')}</p><div class="shared-schedule-values">${(v.parameters||[]).map(p=>`<label><span><span data-i18n-skip>${escapeHTML(p.label)}</span>${p.required?' *':''}</span><span class="schedule-field-hint" data-i18n-skip>${escapeHTML(p.name)} · ${escapeHTML(p.type)}</span>${p.type==='boolean'?`<select class="select" data-shared-param="${escapeHTML(p.name)}" aria-label="${escapeHTML(p.label)}" data-i18n-data-attrs="aria-label" ${p.required?'required':''}><option value="">${'Select'}</option><option value="true" ${values[p.name]==='true'?'selected':''}>${'Yes'}</option><option value="false" ${values[p.name]==='false'?'selected':''}>${'No'}</option></select>`:`<input class="input" data-shared-param="${escapeHTML(p.name)}" aria-label="${escapeHTML(p.label)}" data-i18n-data-attrs="aria-label" value="${escapeHTML(values[p.name])}" ${p.required?'required':''} maxlength="2000" ${['integer','number'].includes(p.type)?`type="number" step="${p.type==='integer'?'1':'any'}"`:'type="text"'}>`}</label>`).join('')||`<p class="schedule-field-hint">${'This version has no parameters.'}</p>`}</div><details class="shared-schedule-preview"><summary>${'Prompt preview'}</summary><pre></pre></details>`;
  const preview=()=>{
    scheduleSharedPrompt=sharedSchedulePreview(v,sharedScheduleFormPayload(f).parameterValues);
    section.querySelector('pre').textContent=scheduleSharedPrompt;
    if(typeof syncSchedulePromptEditor==='function')syncSchedulePromptEditor();
  };
  section.querySelectorAll('[data-shared-param]').forEach(el=>el.addEventListener('input',preview));
  section.querySelector('[data-choose-shared-version]').onclick=()=>openSharedScheduleVersions(v.id,true);
  preview();
  paintSharedScheduleSaveLabel();
}
async function loadSharedScheduleEditor(job,version,projectId){
  if(!job.sharedTaskId)return;
  const active=()=>scheduleModalVersion===version&&state.projectFilter===projectId&&$('#scheduleModal').classList.contains('open');
  try{
    if(!sharedScheduleDefinition(job.sharedTaskId,job.sharedTaskVersion))rememberSharedScheduleVersions(await api(`/api/shared-schedule-tasks/${encodeURIComponent(job.sharedTaskId)}/versions`,{silent:true}));
    if(!active())return;
    if(!sharedScheduleDefinition(job.sharedTaskId,job.sharedTaskVersion))throw new Error('The subscribed version does not exist');
    fillSharedScheduleForm(job);
  }catch(err){
    if(!active())return;
    $('#sharedScheduleBinding').innerHTML=`<p role="status">${'Failed to load the subscription: '}<span data-i18n-data>${escapeHTML(err.message)}</span>${'. Close this and try again.'}</p>`;
    $('#scheduleJobForm').querySelector('[type="submit"]').disabled=true;
  }
}
function sharedScheduleParameterRow(p={}){
  const row=document.createElement('div');row.className='shared-schedule-parameter-row';
  const name='Name',label='Display name',fallback='Default';
  const types=[['string','Text'],['integer','Integer'],['number','Number'],['boolean','Boolean']];
  row.innerHTML=`<label>${name}<input class="input" data-param-field="name" aria-label="${name}" required pattern="[a-zA-Z][a-zA-Z0-9_]{0,31}" value="${escapeHTML(p.name||'')}" placeholder="days"></label><label>${label}<input class="input" data-param-field="label" aria-label="${label}" required maxlength="120" value="${escapeHTML(p.label||'')}" placeholder="${'Days without updates'}"></label><label>${'Type'}<select class="select" data-param-field="type" aria-label="${'Parameter type'}">${types.map(([value,text])=>`<option value="${value}" ${p.type===value?'selected':''}>${text}</option>`).join('')}</select></label><label>${fallback}<input class="input" data-param-field="default" aria-label="${fallback}" maxlength="2000" value="${escapeHTML(p.default||'')}"></label><label class="schedule-check"><input type="checkbox" data-param-field="required" ${p.required?'checked':''}>${'Required'}</label><button type="button" class="button ghost small" data-remove-parameter aria-label="${'Remove parameter'}">${'Delete'}</button>`;
  row.querySelector('[data-remove-parameter]').onclick=()=>row.remove();
  return row;
}
function sharedSchedulePublishAssetTypeLabel(type){
  const map={agent:'Role',skill:'Skill',rule:'Rule',sop:'LOOP',sandbox:'Sandbox',issue:'Requirement',repository:'Repository',run:'Run'};
  return map[type]||type||'Asset';
}
function syncSharedSchedulePublishSubmit(){
  const f=$('#sharedSchedulePublishForm');
  const btn=f?.querySelector('[type="submit"]');
  if(!btn)return;
  const preview=sharedSchedulePublishPreview;
  if(!preview||!preview.canPublish||(preview.blockers&&preview.blockers.length)){
    btn.disabled=true;
    return;
  }
  const auto=Array.isArray(preview.autoShared)?preview.autoShared:[];
  if(auto.length){
    const cb=$('#sharedScheduleConfirmAutoShare');
    btn.disabled=!cb||!cb.checked;
    return;
  }
  btn.disabled=false;
}
function renderSharedSchedulePublishPreflight(preview){
  sharedSchedulePublishPreview=preview||null;
  const host=$('#sharedSchedulePublishPreflight');
  if(!host){syncSharedSchedulePublishSubmit();return}
  host.classList.remove('is-warn','is-danger');
  if(!preview){
    host.hidden=true;host.replaceChildren();
    syncSharedSchedulePublishSubmit();
    return;
  }
  const blockers=Array.isArray(preview.blockers)?preview.blockers:[];
  const autoShared=Array.isArray(preview.autoShared)?preview.autoShared:[];
  const alreadyShared=Array.isArray(preview.alreadyShared)?preview.alreadyShared:[];
  const sections=[];
  if(blockers.length){
    host.classList.add('is-danger');
    sections.push(`<b class="shared-schedule-preflight-title">${escapeHTML(`${blockers.length} blocking ${blockers.length===1?'dependency prevents':'dependencies prevent'} publishing`)}</b><ul class="shared-schedule-preflight-list">${blockers.map(b=>`<li><span class="hui-badge" data-tone="danger" data-size="sm">${escapeHTML(sharedSchedulePublishAssetTypeLabel(b.type))}</span><span data-i18n-data>${escapeHTML(b.message||b.name||b.id)}</span></li>`).join('')}</ul>`);
  }
  if(autoShared.length){
    if(!blockers.length)host.classList.add('is-warn');
    const title=`The following ${autoShared.length} private ${autoShared.length===1?'asset':'assets'} will be shared globally on publish:`;
    const items=autoShared.map(a=>`<li><span class="hui-badge" data-tone="warn" data-size="sm">${escapeHTML(sharedSchedulePublishAssetTypeLabel(a.type))}</span><span data-i18n-skip>${escapeHTML(a.name||a.id)}</span>${a.via?`<span class="shared-schedule-preflight-via" data-i18n-data>（${escapeHTML(a.via)}）</span>`:''}</li>`).join('');
    const confirm=blockers.length?'':`<label class="schedule-check shared-schedule-confirm"><input type="checkbox" id="sharedScheduleConfirmAutoShare"><span>${escapeHTML(`I understand that these ${autoShared.length} private ${autoShared.length===1?'asset':'assets'} will become shared globally across projects`)}</span></label>`;
    sections.push(`<b class="shared-schedule-preflight-title">${escapeHTML(title)}</b><ul class="shared-schedule-preflight-list">${items}</ul>${confirm}`);
  }else if(!blockers.length&&alreadyShared.length){
    sections.push(`<span class="shared-schedule-preflight-via">${escapeHTML(`All ${alreadyShared.length} referenced ${alreadyShared.length===1?'asset is':'assets are'} already shared; no additional assets will be shared.`)}</span>`);
  }
  if(!sections.length){
    host.hidden=true;host.replaceChildren();
  }else{
    host.hidden=false;
    host.innerHTML=sections.join('');
    const cb=$('#sharedScheduleConfirmAutoShare');
    if(cb)cb.onchange=()=>syncSharedSchedulePublishSubmit();
  }
  syncSharedSchedulePublishSubmit();
}
async function openSharedSchedulePublish(jobId){
  const job=(state.data.scheduleJobs||[]).find(j=>j.id===jobId);
  if(!job||job.sharedTaskId||!job.skipDispatch)return;
  const request=++sharedSchedulePublishRequest,projectId=state.projectFilter,f=$('#sharedSchedulePublishForm');
  sharedSchedulePublishPreview=null;
  renderSharedSchedulePublishPreflight(null);
  $('#sharedSchedulePublishModal').classList.add('open');f.inert=true;f.querySelector('[type="submit"]').disabled=true;
  $('#sharedSchedulePublishError').textContent='Checking published versions and shared dependencies…';
  try{
    const [,preview]=await Promise.all([
      refreshSharedScheduleCatalog(),
      api(`/api/schedule-jobs/${encodeURIComponent(job.id)}/publish-preview`,{silent:true}),
    ]);
    if(request!==sharedSchedulePublishRequest||!$('#sharedSchedulePublishModal').classList.contains('open'))return;
    if(state.projectFilter!==projectId)throw new Error('The project changed. Close this and publish again');
    const prior=sharedScheduleCatalog.find(v=>v.sourceJobId===job.id&&v.sourceProjectId===job.projectId);
    f.elements.sourceJobId.value=job.id;f.elements.sourceProjectId.value=job.projectId;
    f.elements.baseVersion.value=prior?.version||0;
    f.elements.name.value=prior?.name||job.name;f.elements.description.value=prior?.description||'';
    f.elements.prompt.value=prior?.prompt||job.assistantPrompt;f.elements.changeNote.value='';
    const references=$('#sharedSchedulePublishReferences');references.setAttribute('data-i18n-data','');references.textContent=sharedScheduleReferenceSummary(job);
    $('#sharedScheduleParameterRows').replaceChildren(...(prior?.parameters||[]).map(sharedScheduleParameterRow));
    f.querySelector('[type="submit"]').textContent=`Publish v${(prior?.version||0)+1}`;
    $('#sharedSchedulePublishError').textContent='';f.inert=false;
    renderSharedSchedulePublishPreflight(preview);
    f.elements.name.focus();
  }catch(err){if(request===sharedSchedulePublishRequest){$('#sharedSchedulePublishError').textContent=err.message;f.querySelector('[type="submit"]').disabled=true}}
}
async function publishSharedSchedule(e){
  e.preventDefault();const f=e.currentTarget,projectId=state.projectFilter,request=sharedSchedulePublishRequest;
  if(f.elements.sourceProjectId.value!==projectId)return toast('The project changed. Publish again');
  const preview=sharedSchedulePublishPreview;
  if(!preview||!preview.canPublish||(preview.blockers&&preview.blockers.length)){
    $('#sharedSchedulePublishError').textContent='Resolve the blocking dependencies above before publishing';
    return;
  }
  if((preview.autoShared||[]).length&&!$('#sharedScheduleConfirmAutoShare')?.checked){
    $('#sharedSchedulePublishError').textContent='Confirm the auto-shared private assets before publishing';
    return;
  }
  const parameters=[...f.querySelectorAll('.shared-schedule-parameter-row')].map(row=>Object.fromEntries([...row.querySelectorAll('[data-param-field]')].map(el=>[el.dataset.paramField,el.type==='checkbox'?el.checked:el.value.trim()])));
  const payload={name:f.elements.name.value.trim(),description:f.elements.description.value.trim(),prompt:f.elements.prompt.value.trim(),parameters,changeNote:f.elements.changeNote.value.trim(),baseVersion:Number(f.elements.baseVersion.value)};
  const button=f.querySelector('[type="submit"]');button.disabled=true;
  try{
    const v=await api(`/api/schedule-jobs/${encodeURIComponent(f.elements.sourceJobId.value)}/publish`,{method:'POST',body:JSON.stringify(payload)});
    rememberSharedScheduleVersions([v]);
    sharedScheduleCatalog=sharedScheduleCatalog.filter(item=>item.id!==v.id).concat(v);
    renderScheduleJobs();
    if(request===sharedSchedulePublishRequest){$('#sharedSchedulePublishModal').classList.remove('open');$('#newAISchedule').focus()}
    // The English toast leaves the task name out: toast text runs through i18n.js, which would rewrite parts of a Chinese name.
    toast(`Published version ${v.version} to the Shared task market. Other projects can subscribe to it now`);
  }catch(err){if(request===sharedSchedulePublishRequest)$('#sharedSchedulePublishError').textContent=err.message}
  finally{if(request===sharedSchedulePublishRequest)syncSharedSchedulePublishSubmit()}
}
function resetSharedScheduleVersionEditor(job){
  sharedScheduleEditorBaseVersion=Number(job.sharedTaskVersion)||0;
  sharedScheduleEditorContext=null;
  const host=$('#sharedScheduleVersionEditor');host.hidden=true;host.replaceChildren();
}
function paintSharedScheduleSaveLabel(){
  const f=$('#scheduleJobForm'),selected=Number(f.elements.sharedTaskVersion.value);
  if(!sharedScheduleEditorContext)return;
  const expanded=!$('#sharedScheduleVersionEditor').hidden,choose=f.querySelector('[data-choose-shared-version]');
  if(choose){choose.textContent=expanded?'Hide version comparison':'View / switch version';choose.setAttribute('aria-expanded',String(expanded))}
  const changed=selected!==sharedScheduleEditorBaseVersion,upgrade=selected>sharedScheduleEditorBaseVersion;
  f.querySelector('[type="submit"]').textContent=changed?`Save and ${upgrade?'upgrade':'switch'} to v${selected}`:'Save AI scheduled task';
  $('#scheduleModalTitle').textContent=changed?'Update shared task subscription':'Shared task version';
  $('#scheduleModalHint').textContent='Compare versions, adjust parameters and save here. Later runs use the version you choose.';
}
async function openSharedScheduleVersionEditor(id){
  const f=$('#scheduleJobForm'),host=$('#sharedScheduleVersionEditor');
  if(!$('#scheduleModal').classList.contains('open')||f.elements.sharedTaskId.value!==id)return;
  const context={id,editorVersion:scheduleModalVersion,projectId:state.projectFilter,jobId:f.elements.id.value,versions:[],valuesByVersion:new Map()};
  // Reopening the comparison keeps in-progress parameter edits.
  if(sharedScheduleEditorContext?.id===id&&sharedScheduleEditorContext.editorVersion===scheduleModalVersion){
    host.hidden=!host.hidden;paintSharedScheduleSaveLabel();
    if(!host.hidden)host.focus({preventScroll:true});
    return;
  }
  sharedScheduleEditorContext=context;
  const active=()=>sharedScheduleEditorContext===context&&context.editorVersion===scheduleModalVersion&&context.projectId===state.projectFilter&&context.jobId===f.elements.id.value&&f.elements.sharedTaskId.value===id&&$('#scheduleModal').classList.contains('open');
  host.hidden=false;host.textContent='Loading versions…';
  f.querySelector('[type="submit"]').disabled=true;
  try{
    const versions=await api(`/api/shared-schedule-tasks/${encodeURIComponent(id)}/versions`,{silent:true});
    if(!active())return;
    if(!Array.isArray(versions)||!versions.length)throw new Error('The shared task does not exist');
    if(!versions.some(v=>v.version===sharedScheduleEditorBaseVersion))throw new Error('The current subscribed version does not exist');
    context.versions=versions;rememberSharedScheduleVersions(versions);
    const selectVersion=selected=>{
      if(!active())return;
      const old=Number(f.elements.sharedTaskVersion.value),values=sharedScheduleFormPayload(f).parameterValues;
      context.valuesByVersion.set(old,values);
      const v=versions.find(v=>v.version===selected);if(!v)return;
      const retained=context.valuesByVersion.get(selected)||values;
      const parameterValues=Object.fromEntries((v.parameters||[]).filter(p=>Object.hasOwn(retained,p.name)).map(p=>[p.name,retained[p.name]]));
      fillSharedScheduleForm({sharedTaskId:id,sharedTaskVersion:v.version,parameterValues});
      const current=versions.find(v=>v.version===sharedScheduleEditorBaseVersion);
      const latest=' · Latest',now='Current';
      host.innerHTML=`<div class="shared-schedule-section-head"><label class="shared-schedule-version-select">${'Target version'}<select class="select" aria-label="${'Target subscription version'}">${versions.map(item=>`<option value="${item.version}" ${item.version===v.version?'selected':''}>v${item.version}${item===versions[0]?latest:''}${item.version===current.version?` · ${now}`:''}</option>`).join('')}</select></label><span class="shared-schedule-version-current">${now} v${current.version}${v.version!==current.version?` → v${v.version}`:''}</span></div><p class="schedule-field-hint"${v.changeNote?' data-i18n-skip':''}>${escapeHTML(v.changeNote||'No version notes')}</p><details class="shared-schedule-comparison" open><summary>${'Prompt and parameter comparison'}</summary><div class="shared-schedule-diff"><section><b>${now} v${current.version}</b><pre>${escapeHTML(current.prompt)}</pre><small data-i18n-data>${escapeHTML(sharedScheduleParameterSummary(current))}</small><p class="schedule-field-hint" data-i18n-data>${escapeHTML(sharedScheduleReferenceSummary(current))}</p></section><section><b>${'Target'} v${v.version}</b><pre>${escapeHTML(v.prompt)}</pre><small data-i18n-data>${escapeHTML(sharedScheduleParameterSummary(v))}</small><p class="schedule-field-hint" data-i18n-data>${escapeHTML(sharedScheduleReferenceSummary(v))}</p></section></div></details>`;
      host.querySelector('select').onchange=e=>selectVersion(Number(e.target.value));
      paintSharedScheduleSaveLabel();
    };
    selectVersion(versions[0].version);
    host.focus({preventScroll:true});host.scrollIntoView?.({block:'nearest'});
  }catch(err){
    if(!active())return;
    host.innerHTML=`<p role="status">${'Failed to load versions: '}<span data-i18n-data>${escapeHTML(err.message)}</span></p><button type="button" class="button ghost small" data-retry-shared-versions>${'Retry'}</button>`;
    host.querySelector('button').onclick=()=>{sharedScheduleEditorContext=null;openSharedScheduleVersionEditor(id)};
  }finally{if(active())f.querySelector('[type="submit"]').disabled=false}
}
async function openSharedScheduleVersions(id,editing){
  if(editing)return openSharedScheduleVersionEditor(id);
  const request=++sharedScheduleVersionRequest,host=$('#sharedScheduleVersions');
  $('#sharedScheduleVersionTitle').textContent='Shared task details';
  $('#sharedScheduleVersionModal').classList.add('open');$('#sharedScheduleVersionModal .modal-close').focus();host.textContent='Loading versions…';
  try{
    const versions=await api(`/api/shared-schedule-tasks/${encodeURIComponent(id)}/versions`,{silent:true});
    if(request!==sharedScheduleVersionRequest||!$('#sharedScheduleVersionModal').classList.contains('open'))return;
    if(!Array.isArray(versions)||!versions.length)throw new Error('The shared task does not exist');
    rememberSharedScheduleVersions(versions);
    const paint=selected=>{
      const v=versions.find(v=>v.version===selected)||versions[0];
      host.innerHTML=`<p class="modal-hint" data-i18n-skip>${escapeHTML(v.sourceProjectName||v.sourceProjectId)}</p><label class="shared-schedule-version-select">${'Published version'}<select class="select" aria-label="${'Published version'}">${versions.map(item=>`<option value="${item.version}" ${item.version===v.version?'selected':''}>v${item.version}${item===versions[0]?' · Latest':''}</option>`).join('')}</select></label><p${v.changeNote?' data-i18n-skip':''}>${escapeHTML(v.changeNote||'No version notes')}</p><div class="shared-schedule-diff"><section><b><span data-i18n-skip>${escapeHTML(v.name)}</span> · v${v.version}</b><pre>${escapeHTML(v.prompt)}</pre><small data-i18n-data>${escapeHTML(sharedScheduleParameterSummary(v))}</small><p class="schedule-field-hint" data-i18n-data>${escapeHTML(sharedScheduleReferenceSummary(v))}</p></section></div>`;
      host.querySelector('select').onchange=e=>paint(Number(e.target.value));
    };
    paint(versions[0].version);
  }catch(err){if(request===sharedScheduleVersionRequest)host.textContent=`Failed to load: ${err.message}`}
}
// Both summaries mix product words with labels and asset names the user typed:
// render them with data-i18n-data so only the product words follow the language.
function sharedScheduleParameterSummary(v){return (v.parameters||[]).map(p=>`${p.label} (${p.name}, ${p.type}${p.required?', required':''}${p.default?`, default ${p.default}`:''})`).join('; ')||'No parameters'}
function sharedScheduleReferenceSummary(v){return (v.references||[]).length?'Assets shared with this version: '+v.references.map(ref=>`${ref.name||ref.id} (${ref.type}${ref.missing?', missing':''})`).join(', '):'This version references no assets'}
function sharedScheduleParameterCount(n){return `${n} ${n===1?'parameter':'parameters'}`}
function bindSharedScheduleUI(){
  $$('[data-ai-schedule-tab]').forEach(b=>b.onclick=()=>selectAIScheduleTab(b.dataset.aiScheduleTab));
  $('#sharedScheduleSearch').oninput=e=>{sharedScheduleQuery=e.target.value.trim().toLowerCase();renderSharedScheduleMarket()};
  ['sharedSchedulePublishModal','sharedScheduleVersionModal'].forEach(id=>{
    $(`#${id} .modal-close`).onclick=()=>{
      $(`#${id}`).classList.remove('open');
      const target=$('#scheduleModal').classList.contains('open')?$('#scheduleJobForm [type="submit"]'):$('#aiScheduleMarketTab');
      target.focus();
    };
  });
  $('#sharedScheduleAddParameter').onclick=()=>{
    const host=$('#sharedScheduleParameterRows');
    if(host.children.length>=20)return toast('Up to 20 parameters are supported');
    host.append(sharedScheduleParameterRow());host.lastElementChild.querySelector('input').focus();
  };
  $('#sharedSchedulePublishForm').onsubmit=publishSharedSchedule;
}
