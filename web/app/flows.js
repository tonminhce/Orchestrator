function workflowPreviewContract(wf){
  return wf?.preview && typeof wf.preview==='object' ? wf.preview : null;
}
const PREVIEW_BUILD_NODE_ID='af-preview-build';
const PREVIEW_BUILD_AGENT_ID='af-preview-builder';
// Whitespace is not a valid catalog ID, so the automatic option is unambiguous.
const SOP_AUTO_SANDBOX=' ';
function sopSandboxValue(wf){return wf?.autoSelectSandbox?SOP_AUTO_SANDBOX:wf?.sandboxProfileId||''}
function sopAutoSandboxLabel(){return 'Let Agent choose'}
function sopSandboxLabel(sandbox){
  const name=sandbox?.name||sandbox?.id||'';
  if(sandbox?.id==='generic-docker'&&(name==="Docker sandbox"||name==="Generic backend container sandbox")){
    return 'Docker sandbox';
  }
  return name;
}
function sopWizardStepCount(steps){return `${steps} ${steps===1?'step':'steps'}`}
function sopSandboxPendingText(workflowID){
  return (state.data?.workflows||[]).some(wf=>wf.id===workflowID&&wf.autoSelectSandbox)
    ?'Selecting sandbox…':'';
}
function setSOPSandboxChoice(wf,value){
  wf.sandboxProfileId=value===SOP_AUTO_SANDBOX?'':value;
  if(value===SOP_AUTO_SANDBOX)wf.autoSelectSandbox=true;
  else delete wf.autoSelectSandbox;
}
function isPreviewBuildNode(id){return id===PREVIEW_BUILD_NODE_ID}
function workflowPreviewExecutor(wf){
  const preview=workflowPreviewContract(wf);
  const model=preview?.model?.trim();
  return preview?.executorId?.trim()||(model&&!['default','default-model'].includes(model)?'codebuddy':'');
}
function workflowPreviewModel(wf){
  const model=String(workflowPreviewContract(wf)?.model||'').trim();
  return model==='default'||(model==='default-model'&&workflowPreviewExecutor(wf)==='codebuddy')?'':model;
}
function previewModelOptions(executorId){
  return (executorModelCatalogs()[executorId]?.models||[]).filter(m=>m.id!=='default'&&(executorId!=='codebuddy'||m.id!=='default-model'));
}
function defaultPreviewModel(executorId, items=previewModelOptions(executorId)){
  const prefs=state.data.assistantDefaults;
  const preferenceExecutor=prefs?.executor==='claude-code'?'claude':prefs?.executor;
  if(preferenceExecutor===executorId&&items.some(item=>item.id===prefs.model))return prefs.model;
  const preferred=executorModelCatalogs()[executorId]?.default;
  return items.find(item=>item.id===preferred)?.id||items[0]?.id||'';
}
function fillPreviewModelSelect(sel, selected, executorId){
  if(!executorId){
    sel.innerHTML='<option value="">Follow owner default model</option>';
    sel.disabled=true;
    return '';
  }
  if(!executorConfigured(executorId)){
    sel.replaceChildren(new Option(selected||"No models to choose",selected));
    sel.disabled=true;
    return selected;
  }
  const items=previewModelOptions(executorId);
  const model=selected||defaultPreviewModel(executorId,items);
  if(model&&!items.some(m=>m.id===model))items.push({id:model,name:model});
  sel.innerHTML=items.length?items.map(m=>`<option value="${escapeHTML(m.id)}" ${m.id===model?'selected':''}>${escapeHTML(m.name||m.id)}</option>`).join(''):'<option value="">No models available</option>';
  sel.disabled=flowReadOnly()||!items.length;
  return model;
}
function ensurePreviewContract(){
  const wf=state.workflow;if(!wf)return null;
  const prev=workflowPreviewContract(wf)||{};
  wf.preview={
    ...prev,
    enabled:true,
    kind:'static',
    executorId:workflowPreviewExecutor(wf),
    model:prev.model??'',
    sourcePath:prev.sourcePath||'dist',
    indexFile:prev.indexFile||'index.html',
    spaFallback:prev.spaFallback!==false,
    retentionSec:30*24*3600
  };
  return wf.preview;
}
function updatePreviewContract(patch){
  const wf=state.workflow;if(!wf)return;
  if(!wf.preview)ensurePreviewContract();
  Object.assign(wf.preview,patch);
}
function stripPreviewBuildNode(wf){
  if(!wf)return;
  wf.nodes=(wf.nodes||[]).filter(n=>!isPreviewBuildNode(n.id));
  wf.edges=(wf.edges||[]).filter(e=>!isPreviewBuildNode(e.source)&&!isPreviewBuildNode(e.target));
}
function previewBuildPosition(nodes){
  if(!nodes||!nodes.length)return {x:110,y:120};
  let maxX=nodes[0].position?.x||0,maxY=nodes[0].position?.y||0;
  nodes.forEach(n=>{if((n.position?.x||0)>maxX)maxX=n.position.x;if((n.position?.y||0)>maxY)maxY=n.position.y});
  return {x:maxX+280,y:maxY};
}
// Legacy compatibility: when preview contract is enabled but node is missing, append it to the end of the success path.
function syncPreviewBuildGraph(){
  const wf=state.workflow;if(!wf)return;
  if(!(wf.preview?.enabled))return;
  if((wf.nodes||[]).some(n=>isPreviewBuildNode(n.id)))return;
  const sinks=(wf.nodes||[]).filter(n=>!(wf.edges||[]).some(e=>e.source===n.id));
  wf.nodes=wf.nodes||[];
  wf.edges=wf.edges||[];
  wf.nodes.push({
    id:PREVIEW_BUILD_NODE_ID,
    name:"Build static site",
    type:'agent',
    agentId:PREVIEW_BUILD_AGENT_ID,
    executorId:workflowPreviewExecutor(wf),
    executionScope:'run',
    joinRule:'none_failed_min_one_success',
    onFailure:'fail',
    retryStrategy:'targeted_fix',
    maxAttempts:2,
    maxReworks:1,
    position:previewBuildPosition(wf.nodes),
    artifactOutputs:[{name:'frontend-preview',path:'dist/index.html',required:true}]
  });
  sinks.forEach((n,i)=>wf.edges.push({id:'af-preview-build-edge-'+(i+1),source:n.id,target:PREVIEW_BUILD_NODE_ID,when:'success'}));
}
function flowReadOnly(wf=state.workflow){
  if(!wf||wf.status==='archived')return true;
  if(catalogGeneric(wf))return !isPlatformAdmin();
  return catalogForeign(wf.projectId)||!issueProjectWritable(wf.projectId);
}
function flowReadOnlyReason(wf=state.workflow){
  if(!wf)return "Select or create a LOOP first";
  if(wf.status==='archived')return 'Restore this LOOP from the Archived list';
  if(catalogGeneric(wf))return 'Copy this built-in template to your project to edit it';
  if(catalogForeign(wf.projectId))return 'Copy this shared LOOP to your project to edit it';
  return 'Read-only access to this project';
}
function flowStatusPill(wf){
  if(wf.status==='archived')return {cls:'ro',label:'Archived'};
  if(catalogGeneric(wf))return isPlatformAdmin()?{cls:'draft',label:"General template · Editable"}:{cls:'ro',label:"Read-only"};
  if(flowReadOnly(wf))return {cls:'ro',label:'Read-only'};
  if(state.workflowDirty||!wf.revision)return {cls:'draft',label:'Unsaved draft'};
  if(!workflowNeedsPublish(wf))return {cls:'ok',label:'Published content'};
  return {cls:'draft',label:'Saved draft'};
}
let workflowPublishing=false;
const copiedWorkflowRoleChecks=new Map();
function missingWorkflowRoles(workflow){
  return (workflow?.nodes||[]).filter(node=>node.type==='agent'&&node.agentId&&!isPreviewBuildNode(node.id)
    &&!(state.data.agents||[]).some(role=>role.id===node.agentId&&projectWorkflowAgent(role,workflow.projectId)));
}
function prepareWorkflowCopy(workflow,forceRefresh=false){
  replaceCatalogItem('workflow',workflow);
  const bindings=(workflow.nodes||[]).filter(node=>node.type==='agent'&&node.agentId&&!isPreviewBuildNode(node.id));
  if(bindings.length&&(forceRefresh||missingWorkflowRoles(workflow).length))copiedWorkflowRoleChecks.set(workflow.id,{status:'loading'});
}
// A LOOP copied outside this page (by the AI assistant, in another tab or by
// another member) binds roles created after the role catalog was loaded, and
// the catalog list refresh brings in the LOOP but not its roles. Reload the
// catalog before calling them unavailable; roles still missing afterwards are
// not fetched again until the set changes.
const workflowRoleReloads=new Map();
function missingWorkflowRoleKey(workflow){return missingWorkflowRoles(workflow).map(node=>node.agentId).sort().join(',')}
function workflowRolesLoading(workflow=state.workflow){
  return copiedWorkflowRoleChecks.get(workflow?.id)?.status==='loading'||workflowRoleReloads.get(workflow?.id)==='loading';
}
async function reloadMissingWorkflowRoles(workflow=state.workflow){
  if(!workflow?.id||catalogGeneric(workflow)||copiedWorkflowRoleChecks.has(workflow.id))return false;
  const key=missingWorkflowRoleKey(workflow),previous=workflowRoleReloads.get(workflow.id);
  if(!key||previous==='loading'||previous===key)return false;
  workflowRoleReloads.set(workflow.id,'loading');
  if(state.workflow?.id===workflow.id){renderCanvas();renderProperties()}
  const loaded=await reloadCatalogAfterAdoption();
  const current=state.workflow?.id===workflow.id?state.workflow:workflow;
  const still=loaded?missingWorkflowRoleKey(current):'';
  if(still)workflowRoleReloads.set(workflow.id,still);else workflowRoleReloads.delete(workflow.id);
  if(state.workflow?.id===workflow.id){renderCanvas();renderProperties()}
  return loaded&&!still;
}
async function reloadCopiedWorkflowRoles(workflow){
  if(!copiedWorkflowRoleChecks.has(workflow.id))return true;
  copiedWorkflowRoleChecks.set(workflow.id,{status:'loading'});
  if(state.workflow?.id===workflow.id){renderFlowHeader();renderCanvas()}
  const stored=(state.data.workflows||[]).find(item=>item.id===workflow.id)||workflow;
  const loaded=await reloadCatalogAfterAdoption(stored);
  const current=state.workflow?.id===workflow.id?state.workflow:workflow;
  const missing=missingWorkflowRoles(current);
  if(loaded&&!missing.length)copiedWorkflowRoleChecks.delete(workflow.id);
  else copiedWorkflowRoleChecks.set(workflow.id,{status:'failed',missing:missing.map(workflowStepLabel)});
  if(state.workflow?.id===workflow.id){renderWorkflowMeta();renderCanvas();renderProperties()}
  return loaded&&!missing.length;
}
function notifyWorkflowCopy(loaded,workflow){
  const project=workflow&&(state.data.projects||[]).find(item=>item.id===workflow.projectId);
  const destination=project&&(project.name||project.id);
  const saved=destination?`Copy saved to “${destination}”.`
    :loaded?'Copy created.':'The copy is saved.';
  const next=loaded?'Check run requirements in Configuration check.'
    :'Reload its roles in the designer.';
  toast(`${saved} ${next}`,loaded?'ok':'info',4200,{data:!!destination});
}
function workflowNeedsPublish(wf=state.workflow){
  return !!wf&&(state.workflowDirty||wf.status!=='published'||(wf.publishedRevision||wf.revision)!==wf.revision);
}
function renderFlowHeader(){
  const wf=state.workflow;
  const title=$('#flowCommandTitle');
  if(title){title.textContent=wf?(wf.name||"Untitled LOOP"):"Select or create a LOOP";title.title=wf?.name||''}
  const copyName=$('#copyWorkflowName');if(copyName)copyName.hidden=!wf
  const meta=$('#workflowMeta');
  if(meta){
    if(!wf)meta.innerHTML='<span>No LOOP open yet</span>';
    else{
      const p=flowStatusPill(wf),version=workflowVersionLabel(wf);
      const published=version?`Published release ${version}`:'';
      meta.innerHTML=`<span class="fd-pill ${p.cls}"><span class="dot"></span>${escapeHTML(p.label)}</span>${published?`<span>${escapeHTML(published)}</span><span class="fd-dotsep"></span>`:''}<span class="v-step">${(wf.nodes||[]).length} ${(wf.nodes||[]).length===1?'step':'steps'}</span><span class="fd-dotsep v-step-sep"></span>`;
    }
  }
  const roleNotice=$('#copyRoleNotice'),roles=copiedWorkflowRoleChecks.get(wf?.id);
  if(roleNotice){
    roleNotice.hidden=!roles;
    if(roles){
      const loading=roles.status==='loading',missing=roles.missing?.join(', ');
      const summary=loading?'Loading copied roles…'
        :missing?`Copy saved. Steps with roles to check or rebind: ${missing}`
          :'Copy saved. Could not load the role catalog.';
      roleNotice.innerHTML=`<span data-copy-role-status role="status">${escapeHTML(summary)}</span>${loading?'':`<button type="button" class="fd-btn sm ghost" data-reload-copy-roles>${'Reload roles'}</button>`}`;
      const retry=roleNotice.querySelector('[data-reload-copy-roles]');
      if(retry)retry.onclick=async()=>notifyWorkflowCopy(await reloadCopiedWorkflowRoles(wf));
    }
  }
  const chip=$('#sandboxChip');
  if(chip){
    chip.hidden=!wf;
    const sb=(state.data?.sandboxes||[]).find(s=>s.id===wf?.sandboxProfileId),label=$('#sandboxChipLabel');
    if(label)label.textContent=wf?.autoSelectSandbox?sopAutoSandboxLabel():(sb?sopSandboxLabel(sb):wf?.sandboxProfileId)||"No sandbox set";
  }
  const ro=flowReadOnly(wf),pending=!!(wf&&state.workflowDirty&&!ro);
  const settingsFields=$('#flowSettingsFields');if(settingsFields)settingsFields.disabled=ro;
  const settingsHint=$('#flowSettingsStatusHint');
  if(settingsHint)settingsHint.textContent=wf&&ro?flowReadOnlyReason(wf):'Save your changes using the button above';
  const canWriteProject=issueProjectWritable(state.projectFilter);
  for(const selector of ['#newSOPFromFlow','#flowFromTemplate']){
    const button=$(selector);if(button)button.hidden=!canWriteProject;
  }
  const canCopy=Boolean(wf&&ro&&state.projectFilter&&canWriteProject&&wf.status!=='archived'&&(catalogGeneric(wf)||catalogForeign(wf.projectId)&&wf.shared));
  const copyToProject=$('#flowCopyToProject');
  if(copyToProject){
    const label='Copy to this project and edit';
    copyToProject.hidden=!canCopy;
    copyToProject.onclick=()=>cloneWorkflow(wf.id);
    copyToProject.setAttribute('aria-label',label);
    copyToProject.querySelector('.lbl').textContent=label;
  }
  const arrangeButton=$('#canvasArrange');if(arrangeButton)arrangeButton.disabled=ro||!wf?.nodes?.length;
  const save=$('#saveWorkflow');
  if(save){
    save.disabled=!pending;save.classList.toggle('dirty',pending);
    save.dataset.tip=!wf?"Select a LOOP first":ro?flowReadOnlyReason(wf):pending?"Unsaved changes":"All changes saved";
  }
  const label=$('#saveStateLabel');if(label)label.textContent=pending?"Save":"Saved";
  const top=$('#saveState');if(top){top.textContent=state.workflowDirty?"Unsaved changes":"Synced";top.style.color=state.workflowDirty?'#e59a24':''}
  const publish=$('#publishWorkflow');
  if(publish){publish.hidden=canCopy;publish.disabled=ro||workflowPublishing||!workflowNeedsPublish(wf);publish.dataset.tip=ro?flowReadOnlyReason(wf):workflowPublishing?"Publishing":!workflowNeedsPublish(wf)?"Published. Make changes to publish a new version":"Publish as a new version";publish.setAttribute('aria-busy',String(workflowPublishing))}
  const quickSave=$('#flowSettingsQuickSave');if(quickSave)quickSave.disabled=ro;
  const discard=$('#discardWorkflow');if(discard)discard.hidden=!(wf&&state.workflowDirty);
  $('#flowView')?.classList.toggle('fd-readonly',!!wf&&ro);
  if(typeof flowPalette!=='undefined'&&flowPalette.isSwitcherOpen())flowPalette.renderSwitcher();
}
function renderWorkflowMeta(){
  const workflows=catalogWorkflows();
  const wf=state.workflow;
  const browserVerification=$('#workflowBrowserVerification');
  browserVerification.checked=!!wf?.browserVerification;
  browserVerification.disabled=flowReadOnly(wf);
  if(typeof renderWorkflowProjectCredentials==='function')renderWorkflowProjectCredentials(wf);
  // Generic templates and an unsaved AI draft are not in the project LOOP list.
  // Keep the open workflow selected while it is being previewed.
  const options=wf&&!workflows.some(w=>w.id===wf.id)?[wf,...workflows]:workflows;
  $('#workflowSelect').innerHTML=options.map(w=>`<option value="${escapeHTML(w.id)}" ${wf&&w.id===wf.id?'selected':''} data-i18n-skip>${escapeHTML(w.name)}</option>`).join('');
  if(!wf){
    $('#workflowName').value='';$('#workflowDescription').value='';$('#workflowOwner').value='';$('#workflowSandbox').innerHTML='';
    $('#workflowStatus').value='draft';$('#workflowTags').value='';$('#workflowMetricCategory').value='';$('#workflowSOPLane').value='';
    const pill=$('#flowSettingsPill');if(pill)pill.textContent="No LOOP selected";
    renderFlowHeader();
    if(typeof flowPalette!=='undefined')flowPalette.render();
    return;
  }
  normalizeWorkflowNotifications(wf);
 const notificationHost=$('#workflowNotificationEditor');if(notificationHost)mountNotificationEditor(notificationHost,wf.notifications,{sourceType:'run',kind:'sop',projectId:wf.projectId||state.projectFilter},()=>dirty());
 $('#workflowName').value=wf.name;$('#workflowDescription').value=wf.description||'';
  $('#workflowOwner').value=wf.owner||'';$('#workflowStatus').value=wf.status||'draft';$('#workflowTags').value=(wf.tags||[]).join(', ');$('#workflowMetricCategory').value=wf.metricCategory||'';$('#workflowSOPLane').value=wf.sopLane||'';
  const previewOn=!!wf.preview?.enabled, hasPreviewNode=(wf.nodes||[]).some(n=>isPreviewBuildNode(n.id));
  if(previewOn!==hasPreviewNode)syncPreviewBuildGraph();
  const sandboxSelect=$('#workflowSandbox');
  sandboxSelect.innerHTML=sopSandboxOptionsHTML(sopSandboxOptions());
  sandboxSelect.value=sopSandboxValue(wf);
  const pill=$('#flowSettingsPill');if(pill)pill.textContent=flowStatusPill(wf).label;
  renderFlowHeader();
  if(typeof flowPalette!=='undefined')flowPalette.render();
}
async function syncWorkflowFromServer(id,{applyIfClean=true}={}){
  if(!id)return null;
  try{
    const fresh=await api(`/api/workflows/${encodeURIComponent(id)}`,{silent:true});
    if(!fresh||fresh.id!==id)return null;
    if(Array.isArray(state.data?.workflows)){
      const i=state.data.workflows.findIndex(w=>w.id===id);
      if(i>=0)state.data.workflows[i]=clone(fresh);
      else state.data.workflows.unshift(clone(fresh));
    }
    if(applyIfClean&&state.workflow?.id===id&&!state.workflowDirty&&((fresh.revision||0)!==(state.workflow.revision||0)||fresh.updatedAt!==state.workflow.updatedAt)){
      state.workflow=clone(fresh);
      markWorkflowClean();
      renderWorkflowMeta();renderCanvas();renderProperties();
    }
    return fresh;
  }catch{return null}
}
async function switchFlowWorkflow(id){
  if(!id||id===state.workflow?.id)return false;
  const next=(state.data?.workflows||[]).find(w=>w.id===id);
  if(!next){toast('LOOP does not exist or has been deleted');return false}
  if(state.workflowDirty&&!(await afConfirm({title:"Discard changes and switch LOOP?",message:"This LOOP has unsaved changes. Switching discards them.",danger:true,confirmText:"Discard and switch",cancelText:"Keep editing"}))){renderWorkflowMeta();return false}
  state.workflow=clone(next);state.selectedNode=null;state.connectFrom=null;state.connectCursor=null;state.renamingNode=null;
  markWorkflowClean();flowHistory.clear();rememberOpenWorkflow();renderAll();refreshGenericWorkflowRoles();reloadMissingWorkflowRoles();
  void syncWorkflowFromServer(id);
  return true;
}
function sopWorkflowChoices(exceptId){
  return catalogWorkflows().filter(w=>w.id&&w.id!==exceptId&&w.status!=='archived');
}
function sopDeclaredArtifacts(wf){
  const seen=new Set(),out=[];
  (wf?.nodes||[]).forEach(n=>(n.artifactOutputs||[]).forEach(a=>{
    const name=String(a.name||'').trim();
    if(!name||seen.has(name))return;
    seen.add(name);
    out.push({name,path:a.path||(name+'.md'),mediaType:a.mediaType||'text/markdown',required:!!a.required});
  }));
  return out;
}
function addNode(type,opts={}){
  if(!state.workflow)return toast("LOOP not loaded yet");
  if(flowReadOnly())return toast(flowReadOnlyReason());
  const at=opts.at?{x:Math.round(opts.at.x/10)*10,y:Math.round(opts.at.y/10)*10}:flowViewport.freeSpot();
  if(type==='preview'){
    const existing=state.workflow.nodes.find(n=>isPreviewBuildNode(n.id));
    if(existing){openNodeDrawer(existing.id);return toast("Preview step already exists. Drag connections to reposition it")}
    flowHistory.record();
    ensurePreviewContract();
    state.workflow.nodes.push({id:PREVIEW_BUILD_NODE_ID,name:"Build static site",type:'agent',agentId:PREVIEW_BUILD_AGENT_ID,executorId:workflowPreviewExecutor(state.workflow),executionScope:'run',joinRule:'none_failed_min_one_success',onFailure:'fail',retryStrategy:'targeted_fix',maxAttempts:2,maxReworks:1,position:at,artifactOutputs:[{name:'frontend-preview',path:'dist/index.html',required:true}]});
    state.selectedNode=PREVIEW_BUILD_NODE_ID;
    dirty();openNodeDrawer(PREVIEW_BUILD_NODE_ID);
    return;
  }
  flowHistory.record();
  const labels={agent:"New Agent step",script:"Script step",approval:"Human gate",sop:"LOOP step"};
  const firstSOP=type==='sop'?sopWorkflowChoices(state.workflow.id)[0]:null;
  const agentId=type==='agent'?(opts.agentId||workflowAgents()[0]?.id||''):'';
  const agent=agentId?workflowAgent(agentId):null;
  const node={id:uid(type),name:firstSOP?.name||(opts.agentId&&agent?.name)||labels[type]||"New step",type,agentId,sopWorkflowId:firstSOP?.id||'',scriptLanguage:type==='script'?'shell':'',script:type==='script'?"printf 'passed\\n'":'',executionScope:'run',artifactOutputs:firstSOP?sopDeclaredArtifacts(firstSOP):[],rejectTo:'',onFailure:'fail',retryStrategy:'targeted_fix',carryOver:['failed_checks','last_error','upstream_artifacts'],maxAttempts:1,maxReworks:3,position:at};
  state.workflow.nodes.push(node);
  dirty();openNodeDrawer(node.id);
}
// A default branch needs both an unconditional target edge and a conditional sibling.
function clearInvalidDefaultTargets(wf){
  for(const node of wf.nodes){
    if(!node.defaultTarget)continue;
    const outgoing=wf.edges.filter(edge=>edge.source===node.id);
    const fallback=outgoing.find(edge=>edge.target===node.defaultTarget);
    if(!fallback||fallback.condition||!outgoing.some(edge=>edge.condition))node.defaultTarget='';
  }
}
// Removes a node with its edges and any reject routes pointing at it.
function removeNode(id){
  const wf=state.workflow,n=wf?.nodes.find(x=>x.id===id);
  if(!n)return false;
  if(flowReadOnly()){toast(flowReadOnlyReason());return false}
  flowHistory.record();
  wf.nodes=wf.nodes.filter(x=>x.id!==id);
  wf.edges=wf.edges.filter(e=>e.source!==id&&e.target!==id);
  wf.nodes.forEach(x=>{
    if(x.rejectTo===id){x.rejectTo='';x.onFailure='fail'}
  });
  clearInvalidDefaultTargets(wf);
  if(isPreviewBuildNode(id)&&wf.preview)delete wf.preview;
  if(state.selectedNode===id)state.selectedNode=null;
  if(state.renamingNode===id)state.renamingNode=null;
  dirty();renderCanvas();renderProperties();
  flowToast(`Deleted "${n.name}"`,{undo:true});
  return true;
}
function deleteSelected(){if(state.selectedNode)removeNode(state.selectedNode)}
function duplicateNode(id){
  const wf=state.workflow,n=wf?.nodes.find(x=>x.id===id);
  if(!n||isPreviewBuildNode(id))return null;
  if(flowReadOnly()){toast(flowReadOnlyReason());return null}
  flowHistory.record();
  const copy=clone(n);
  Object.assign(copy,{id:uid(n.type||'node'),name:`${n.name} copy`,position:{x:(n.position?.x||0)+40,y:(n.position?.y||0)+40},rejectTo:''});
  if(copy.onFailure==='reject')copy.onFailure='fail';
  wf.nodes.push(copy);
  dirty();openNodeDrawer(copy.id);
  flowToast("Copied (without connections)",{undo:true});
  return copy;
}
let flowNeedsFitId=null;
function arrangeWorkflowNodes(wf=state.workflow,{animate=false}={}){
  if(!wf||typeof workflowStages!=='function')return false;
  const targets=[];
  workflowStages(wf).forEach((column,x)=>column.forEach((node,y)=>{
    const pos={x:80+x*320,y:80+y*190};
    if(node.position?.x!==pos.x||node.position?.y!==pos.y)targets.push({node,pos});
  }));
  if(!targets.length)return false;
  if(typeof flowHistory!=='undefined'&&flowHistory?.record)flowHistory.record();
  targets.forEach(({node,pos})=>{
    node.position=pos;
    if(animate){
      const el=flowNodeEl(node.id);
      if(el){el.style.left=pos.x+'px';el.style.top=pos.y+'px'}
    }
  });
  return true;
}
function fitCanvasOrDefer(){
  if(typeof flowViewport==='undefined')return;
  const canvas=$('#canvas');
  if(!canvas||canvas.hidden||!canvas.clientWidth||!canvas.clientHeight){flowNeedsFitId=state.workflow?.id||null;return}
  flowNeedsFitId=null;
  flowViewport.fit();
}
function arrangeBeforeCommit(){
  if(!state.workflow||(typeof flowReadOnly==='function'&&flowReadOnly(state.workflow)))return false;
  if(!arrangeWorkflowNodes(state.workflow))return false;
  if(typeof renderCanvas==='function')renderCanvas();
  fitCanvasOrDefer();
  return true;
}
function arrange(){
  if(!state.workflow)return;
  if(flowReadOnly())return toast(flowReadOnlyReason());
  const stage=$('#canvasStage');
  const moved=arrangeWorkflowNodes(state.workflow,{animate:true});
  if(moved){
    stage?.classList.add('anim','arranging');
    dirty();
    setTimeout(()=>{stage?.classList.remove('arranging');renderCanvas();fitCanvasOrDefer()},380);
  }else{
    fitCanvasOrDefer();
  }
  flowToast("Canvas arranged by dependency level",{undo:moved});
}
// Layouts saved for the narrower legacy node, or templates on a 240px column
// pitch, overlap the 244px node: the overlap hides the ports, so no reject
// route can be drawn. Rows/columns that are that crowded are widened
// proportionally in memory; a later save keeps it. Diagonal or far-off
// overlaps are left to the user (and "Arrange").
const FLOW_SPREAD={w:244,h:132,pitchW:280,pitchH:160,maxFactor:1.6};
function spreadCrowdedNodes(wf){
  const nodes=(wf?.nodes||[]).filter(n=>n.position&&Number.isFinite(n.position.x)&&Number.isFinite(n.position.y));
  let minDx=Infinity,minDy=Infinity;
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
    const dx=Math.abs(nodes[i].position.x-nodes[j].position.x),dy=Math.abs(nodes[i].position.y-nodes[j].position.y);
    if(dy<40&&dx>=1&&dx<FLOW_SPREAD.w+16)minDx=Math.min(minDx,dx);
    else if(dx<40&&dy>=1&&dy<FLOW_SPREAD.h+8)minDy=Math.min(minDy,dy);
  }
  const fx=minDx<Infinity?FLOW_SPREAD.pitchW/minDx:1,fy=minDy<Infinity?FLOW_SPREAD.pitchH/minDy:1;
  const sx=fx>1&&fx<=FLOW_SPREAD.maxFactor,sy=fy>1&&fy<=FLOW_SPREAD.maxFactor;
  if(!sx&&!sy)return false;
  const x0=Math.min(...nodes.map(n=>n.position.x)),y0=Math.min(...nodes.map(n=>n.position.y));
  nodes.forEach(n=>{n.position={x:sx?x0+Math.ceil((n.position.x-x0)*fx/10)*10:n.position.x,y:sy?y0+Math.ceil((n.position.y-y0)*fy/10)*10:n.position.y}});
  return true;
}

const FLOW_NODE_TYPES={agent:{icon:'bot',label:'Agent step'},script:{icon:'terminal',label:"Script step"},sop:{icon:'layers',label:"Sub-LOOP"},preview:{icon:'eye',label:"Preview build"},approval:{icon:'shield',label:"Human gate"}};
function flowNodeKind(n){return isPreviewBuildNode(n.id)?'preview':(FLOW_NODE_TYPES[n.type]?n.type:'approval')}
function flowNodeTint(n){
  const kind=flowNodeKind(n);
  if(kind==='agent'&&n.agentId)return flowPalette.roleTint(n.agentId);
  return {agent:'47 79 162',script:'15 118 110',sop:'14 165 233',preview:'217 119 6',approval:'16 163 127'}[kind];
}
function flowNodeEl(id){return document.querySelector(`#nodes .flow-node[data-id="${CSS.escape(id)}"]`)}
function nodeMeta(n){
  if(isPreviewBuildNode(n.id)){
    const model=workflowPreviewModel(state.workflow);
    return {kind:'preview',subtitle:"Static site build",tags:model?[{text:model}]:[]};
  }
  if(n.type==='agent'){
    const a=workflowAgent(n.agentId),generic=catalogGeneric(state.workflow);
    const e=(state.data.executors||[]).find(x=>x.id===(a?.executorId||n.executorId));
    const roleCheck=copiedWorkflowRoleChecks.get(state.workflow?.id);
    const loading=workflowRolesLoading();
    const roleMissing=roleCheck?.status==='failed'?'Check role binding':'Role unavailable';
    const subtitle=a?.name||(n.agentId?(loading?'Loading role…':generic?n.agentId:roleMissing):"No Role bound");
    const tags=[];
    if(!n.agentId)tags.push({text:"No Role bound",warn:true});
    else if(!a){
      if(!loading)tags.push({text:generic?"General template Role":roleMissing,warn:!generic});
    }
    else{
      const model=a.model||e?.model||e?.name||'';
      tags.push(model?{text:model}:{text:"No model selected",warn:!generic});
      tags.push({text:`${effectiveNodeArtifacts(n,a).length} ${effectiveNodeArtifacts(n,a).length===1?'artifact':'artifacts'}`});
      tags.push({text:a.loop?.enabled?`${a.loop.maxIterations||1}-round loop`:"Single round"});
    }
    return {kind:'agent',subtitle,tags};
  }
  if(n.type==='script'){
    const line=(n.script||'').trim().split('\n')[0];
    return {kind:'script',subtitle:n.scriptLanguage==='python'?'Python script':'Shell script',tags:[line?{text:line,mono:true}:{text:"No script configured",warn:true}]};
  }
  if(n.type==='sop'){
    const wf=sopWorkflowChoices().find(w=>w.id===n.sopWorkflowId)||(state.data.workflows||[]).find(w=>w.id===n.sopWorkflowId);
    const arts=(n.artifactOutputs||[]).map(a=>a.name).filter(Boolean);
    const tags=!n.sopWorkflowId?[{text:"No LOOP selected",warn:true}]:!wf?[{text:"LOOP unavailable",warn:true}]:[{text:arts.length?`Passed to next: ${arts.join(', ')}`:"Outputs passed to next step"}];
    return {kind:'sop',subtitle:wf?.name||(n.sopWorkflowId?"LOOP unavailable":"No LOOP selected"),tags};
  }
  return {kind:'approval',subtitle:"Human gate",tags:[{text:"Awaiting human approval"}]};
}
function flowNodeHTML(n,run,ro){
  const m=nodeMeta(n),kind=m.kind,status=run?.nodes?.[n.id]?.status||'';
  const agent=kind==='agent'?workflowAgent(n.agentId):null;
  const tile=agent?escapeHTML(flowPalette.initial(agent.name)):flowPalette.icon(FLOW_NODE_TYPES[kind].icon,16);
  const title=state.renamingNode===n.id?`<input class="fd-rename" value="${escapeHTML(n.name)}" maxlength="120" aria-label="Rename step">`:escapeHTML(n.name);
  const cls=['flow-node','fd-node','t-'+kind,state.selectedNode===n.id?'sel':'',state.connectFrom===n.id?'connecting':'',status?'s-'+status:'',kind==='preview'?'preview-build':''].filter(Boolean).join(' ');
  const tags=m.tags.map(t=>`<span class="fd-tag${t.warn?' warn':''}${t.mono?' mono':''}" title="${escapeHTML(t.text)}">${escapeHTML(t.text)}</span>`).join('');
  const outs=`<div class="fd-out ok">Success<span class="fd-port out" data-outlet="success" title="Drag to next step"></span></div>`+(kind==='preview'?'':`<div class="fd-out rj">Send back<span class="fd-port out" data-outlet="reject" title="Drag to the step to send back on failure"></span></div>`);
  return `<div class="${cls}" data-id="${escapeHTML(n.id)}" style="left:${n.position.x}px;top:${n.position.y}px;--tint:${flowNodeTint(n)}"><span class="fd-port in" title="Connect here"></span><div class="fd-nh"><span class="fd-tile">${tile}</span><div class="fd-nt"><div class="node-title">${title}</div><div class="node-subtitle">${escapeHTML(m.subtitle)}</div></div>${status?`<span class="fd-status s-${escapeHTML(status)}">${statusText(status)||escapeHTML(status)}</span>`:''}${ro?'':`<button type="button" class="fd-more" data-node-menu aria-label="More actions">${flowPalette.icon('more')}</button>`}</div><div class="fd-nbody">${tags}</div><div class="fd-outs">${outs}</div></div>`;
}
function renderCanvas(){
  const nodes=$('#nodes');if(!nodes)return;
  const wf=state.workflow,empty=$('#canvasEmpty');
  flowNodeMetrics.cache?.clear();
  if(!wf){nodes.innerHTML='';if(empty)empty.hidden=false;renderEdges();flowViewport.afterRender();return}
  const steps=wf.nodes||[];
  if(empty)empty.hidden=steps.length>0;
  steps.forEach((node,index)=>{node.position??={x:80+index*320,y:80}});
  spreadCrowdedNodes(wf);
  const ro=flowReadOnly();
  nodes.innerHTML=steps.map(n=>flowNodeHTML(n,state.activeRun,ro)).join('');
  nodes.querySelectorAll('.flow-node').forEach(bindFlowNode);
  bindNodeRename(nodes.querySelector('.fd-rename'));
  renderEdges();
  flowViewport.afterRender();
}
function bindFlowNode(el){
  const n=state.workflow.nodes.find(x=>x.id===el.dataset.id);if(!n)return;
  el.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('.fd-port,.fd-more,input'))return;
    e.stopPropagation();closeNodeMenu();
    if(state.connectFrom&&state.connectFrom!==n.id){completeFlowConnect(n);return}
    const sx=e.clientX,sy=e.clientY,start={x:n.position.x,y:n.position.y},ro=flowReadOnly();
    let moved=false;
    el.setPointerCapture(e.pointerId);
    const move=ev=>{
      if(ro||(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<4))return;
      if(!moved){flowHistory.record();moved=true;el.classList.add('dragging')}
      const z=flowViewport.zoom;
      n.position={x:Math.round((start.x+(ev.clientX-sx)/z)/10)*10,y:Math.round((start.y+(ev.clientY-sy)/z)/10)*10};
      el.style.left=n.position.x+'px';el.style.top=n.position.y+'px';
      scheduleFlowEdges();
    };
    const up=()=>{
      el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);
      el.classList.remove('dragging');
      if(moved){renderEdges();dirty()}else openNodeDrawer(n.id);
    };
    el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);
  });
  el.addEventListener('dblclick',e=>{if(!e.target.closest('input'))openNodeDrawer(n.id)});
  el.querySelector('[data-node-menu]')?.addEventListener('click',e=>{e.stopPropagation();openNodeMenu(n.id,e.currentTarget)});
  el.querySelectorAll('.fd-port.out').forEach(port=>port.addEventListener('pointerdown',e=>startFlowConnect(e,n,port.dataset.outlet)));
  el.querySelector('.fd-port.in')?.addEventListener('pointerdown',e=>{if(state.connectFrom&&state.connectFrom!==n.id){e.stopPropagation();completeFlowConnect(n)}});
}
function startNodeRename(id){
  if(flowReadOnly()||!state.workflow?.nodes.some(n=>n.id===id))return;
  state.renamingNode=id;renderCanvas();
}
function bindNodeRename(input){
  if(!input)return;
  const id=state.renamingNode;
  input.focus();input.select();
  const done=commit=>{
    if(state.renamingNode!==id)return;
    state.renamingNode=null;
    const n=state.workflow?.nodes.find(x=>x.id===id),name=input.value.trim();
    if(commit&&n&&name&&name!==n.name){flowHistory.record();n.name=name;dirty()}
    renderCanvas();if(state.selectedNode===id)renderProperties();
  };
  input.addEventListener('keydown',e=>{e.stopPropagation();if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();done(true)}else if(e.key==='Escape'){e.preventDefault();done(false)}});
  input.addEventListener('blur',()=>done(true));
  input.addEventListener('pointerdown',e=>e.stopPropagation());
}

function flowGateConnections(gate,nodes=state.workflow?.nodes||[],edges=state.workflow?.edges||[]){
  const nodeLabel=id=>nodes.find(node=>node.id===id)?.name||id;
  const connectionNames=(connections,key)=>connections.map(edge=>nodeLabel(edge[key])+(edge.condition?' (conditional)':'')).join(', ');
  const upstream=connectionNames(edges.filter(edge=>edge.target===gate.id),'source');
  const downstream=connectionNames(edges.filter(edge=>edge.source===gate.id),'target');
  const connections=[
    ['Incoming connections',upstream||'None · this gate starts as an entry'],
    ['Continues on approval',downstream||'No outgoing connections']
  ];
  if(gate.rejectTo)connections.push(['Reject to step',nodeLabel(gate.rejectTo)]);
  return connections;
}
function flowGateConnectionList(connections){
  return `<dl class="flow-gate-connections">${connections.map(([label,value])=>`<div><dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>`;
}
function flowDiagnostics(){
  if(!state.workflow)return [];
  const nodes=state.workflow.nodes||[],edges=state.workflow.edges||[],incoming=new Map(nodes.map(n=>[n.id,0])),items=[];edges.forEach(e=>incoming.has(e.target)&&incoming.set(e.target,incoming.get(e.target)+1));
  const starts=nodes.filter(n=>incoming.get(n.id)===0);
  const entryNames=starts.map(workflowStepLabel).join(', ');
  const entryDetail=!nodes.length?'Add at least one step'
    :!starts.length?'No entry found. Check for circular dependencies.'
    :starts.length===1?`Starts with ${entryNames}`
    :`Starts in parallel from ${entryNames} (${starts.length} entries).`;
  items.push({level:!starts.length?'error':starts.length===1?'ok':'warn',title:'Workflow entry',detail:entryDetail});
  const autoSandbox=state.workflow.autoSelectSandbox,sandboxID=state.workflow.sandboxProfileId;
  items.push({level:autoSandbox||state.data.sandboxes?.some(s=>s.id===sandboxID)?'ok':'error',title:"Run Sandbox",detail:autoSandbox?"The sandbox is chosen from the project and the task when it runs":sandboxID?`Entire LOOP uses ${sandboxID}`:"No run sandbox selected yet"});
  for(const gate of nodes.filter(node=>node.type==='approval')){
    const connected=edges.some(edge=>edge.target===gate.id||edge.source===gate.id);
    items.push({level:connected?'ok':'warn',title:workflowStepLabel(gate),nodeId:gate.id,connections:flowGateConnections(gate,nodes,edges),
      detail:connected?'':'This gate starts independently. Connect it to the steps it should control.'});
  }
  nodes.forEach(n=>{if(isPreviewBuildNode(n.id)){const inDeg=edges.filter(e=>e.target===n.id).length;items.push({level:inDeg?'ok':'warn',title:n.name,detail:inDeg?`Inserted mid-workflow: ${workflowPreviewModel(state.workflow)} builds the static site and archives the preview on success`:"No upstream dependencies; runs as an entry point. Connect from an upstream step"});return}if(n.type==='agent'){const missing=[];const agent=workflowAgent(n.agentId);const generic=catalogGeneric(state.workflow);if(!n.agentId)missing.push("Roles");else if(!agent)missing.push(generic?"General template Role not loaded":"Role isn't in this project or not shared");else if(!generic&&!(agent.executorId||n.executorId))missing.push("Role has no model selected");if(!(n.artifactOutputs||[]).length&&!(agent?.artifactOutputs||[]).length)missing.push("Role output contract");items.push({level:missing.length?'warn':'ok',title:n.name,detail:missing.length?`Not configured: ${missing.join(', ')}`:generic?"Bound to a general template Role; brief and gates live in the Role definition":"Role bound; brief and gates live in the Role definition"})}if(n.type==='sop'){const missing=[];const wf=sopWorkflowChoices(state.workflow.id).find(w=>w.id===n.sopWorkflowId)||(state.data.workflows||[]).find(w=>w.id===n.sopWorkflowId);if(!n.sopWorkflowId)missing.push("LOOP to run");else if(!wf)missing.push("Referenced LOOP doesn't exist");if(n.sopWorkflowId===state.workflow.id)missing.push("Can't reference itself");items.push({level:missing.length?'error':'ok',title:n.name,detail:missing.length?`Not configured: ${missing.join(', ')}`:`References "${wf.name}"; artifacts pass to the next step`})}if(n.rejectTo&&!nodes.some(x=>x.id===n.rejectTo))items.push({level:'error',title:n.name,detail:"Send-back target on failure doesn't exist"});else if(n.rejectTo&&!flowRejectTargetOK(n.id,n.rejectTo))items.push({level:'error',title:n.name,detail:n.rejectTo===n.id?"Can't send a step back to itself":`Failures can only reject to an upstream step; “${nodes.find(x=>x.id===n.rejectTo)?.name||n.rejectTo}” is not upstream`})});
  nodes.forEach(n=>{if((incoming.get(n.id)||0)>1&&(!n.joinRule||n.joinRule==='all_success')&&flowHasConditionalAncestor(n.id,edges))items.push({level:'warn',title:n.name,detail:"This step joins conditional branches. The all-upstream-succeeded rule skips this step when an upstream step is skipped."})});
  return items;
}
function setFlowView(mode){
  $$('.canvas-view-toggle button').forEach(b=>b.classList.toggle('active',b.dataset.flowView===mode));
  const checking=mode==='check',panel=$('#flowCheckPanel');
  $('#canvas').hidden=checking;
  panel.hidden=!checking;
  $('#flowStageWrap')?.classList.toggle('check-mode',checking);
  if(!checking){
    flowViewport.afterRender();
    if(flowNeedsFitId&&flowNeedsFitId===state.workflow?.id){flowNeedsFitId=null;flowViewport.fit({smooth:false})}
    else flowNeedsFitId=null;
    if($('#flowStageWrap')?.classList.contains('ai-open'))flowViewport.fitAfterDrawerChange();
    return;
  }
  panel.innerHTML=`<div class="page-heading flow-check-heading"><div><h1>${'Configuration check'}</h1><p>${'Review execution requirements for the current user and how the canvas steps connect.'}</p></div></div><section class="flow-check-run" aria-live="polite" data-workflow-readiness></section><h2 class="flow-check-label">${'Canvas structure'}</h2><div class="flow-check-grid">${flowDiagnostics().map(x=>`<div class="flow-check-item ${x.level}"><b>${escapeHTML(x.title)}</b>${x.detail?`<p>${escapeHTML(x.detail)}</p>`:''}${x.connections?flowGateConnectionList(x.connections):''}${x.nodeId?`<button type="button" class="button ghost small" data-check-node="${escapeHTML(x.nodeId)}">${'Locate on canvas'}</button>`:''}</div>`).join('')}</div>`;
  panel.querySelectorAll('[data-check-node]').forEach(button=>button.onclick=()=>{
    const id=button.dataset.checkNode;
    openNodeDrawer(id);
    setFlowView('canvas');
    requestAnimationFrame(()=>flowViewport.focusNode(id,{smooth:true}));
  });
  const wf=state.workflow;
  if(wf){
    renderWorkflowStartPreflight(panel.querySelector('[data-workflow-readiness]'),wf,{
      draft:!flowReadOnly(wf)&&(state.workflowDirty||!wf.revision)
    });
  }
}
function setThemePreference(preference){if(!['light','dark','system'].includes(preference))return;try{localStorage.setItem(THEME_KEY,preference)}catch{}applyTheme(preference)}
// The profile card is visibility:hidden while closed, so callers re-run this with snap when it opens.
function renderThemeSegment({snap=false}={}){const preference=typeof activeThemePreference==='string'?activeThemePreference:readThemePreference();document.querySelectorAll('.upp-theme-seg').forEach(seg=>{seg.querySelectorAll('[data-theme-pref]').forEach(button=>{const on=button.dataset.themePref===preference;button.classList.toggle('active',on);if(button.getAttribute('aria-checked')!==String(on))button.setAttribute('aria-checked',String(on));button.tabIndex=on?0:-1});const tabs=window.AgentFlowSlidingTabs;if(!tabs)return;const indicator=seg.querySelector(':scope > [data-sliding-indicator]');if(snap&&indicator)indicator.style.transition='none';tabs.mount(seg,{activeSelector:'.active',auto:true,compact:true,cacheKey:'upp-theme-seg'}).refresh();if(snap&&indicator){indicator.getBoundingClientRect();requestAnimationFrame(()=>{indicator.style.transition=''})}})}
function renderThemeToggle(){renderThemeSegment();const light=document.documentElement.dataset.theme==='light',button=$('#themeToggle');if(!button)return;window.AgentFlowHarnessIcons?.render(button.querySelector('span'),light?'moon':'sun');button.querySelector('b').textContent=light?"Dark":"Light";button.title=light?"Switch to dark theme":"Switch to light theme"}
function toggleTheme(){const theme=document.documentElement.dataset.theme==='light'?'dark':'light';try{localStorage.setItem(THEME_KEY,theme)}catch{}applyTheme(theme)}
function statusText(s){return ({pending:"Pending",running:"Running",succeeded:"done",skipped:"Skipped",failed:"Failed",waiting_approval:"Needs review",cancelled:"Cancelled"}[s]||'')}
function canvasPoint(e){return flowViewport.toWorld(e.clientX,e.clientY)}
function flowReaches(from,to){
  const seen=new Set([from]),queue=[from];
  while(queue.length){const cur=queue.shift();if(cur===to)return true;for(const e of state.workflow.edges)if(e.source===cur&&!seen.has(e.target)){seen.add(e.target);queue.push(e.target)}}
  return false;
}
// Rework goes back along the success path: a node may only reject to a strict
// ancestor. The server enforces the same rule when the LOOP is saved.
function flowRejectTargetOK(nodeId,targetId){return !!targetId&&targetId!==nodeId&&flowReaches(targetId,nodeId)}
function flowRejectTargets(n){return (state.workflow?.nodes||[]).filter(x=>flowRejectTargetOK(n.id,x.id))}
function flowConnectCheck(src,tgt,outlet){
  if(!tgt||tgt.id===src.id)return {ok:false,why:outlet==='reject'?"Can't send a step back to itself":"Can't connect a step to itself"};
  if(outlet==='reject')return isPreviewBuildNode(src.id)?{ok:false,why:"Preview steps have no failure outlet"}:flowRejectTargetOK(src.id,tgt.id)?{ok:true}:{ok:false,why:"Failure can only send work back to an upstream step"};
  if(state.workflow.edges.some(e=>e.source===src.id&&e.target===tgt.id))return {ok:false,why:"Dependency already exists"};
  if(flowReaches(tgt.id,src.id))return {ok:false,why:"That would create a cycle. Use “Send back on failure” to rework."};
  return {ok:true};
}
function startFlowConnect(e,src,outlet){
  e.stopPropagation();e.preventDefault();closeNodeMenu();
  if(flowReadOnly()){toast(flowReadOnlyReason());return}
  const port=e.currentTarget,sx=e.clientX,sy=e.clientY;
  port.setPointerCapture(e.pointerId);
  state.connectFrom=src.id;state.connectOutlet=outlet;state.connectCursor=canvasPoint(e);
  port.closest('.flow-node')?.classList.add('connecting');
  let moved=false,hover=null;
  const clearMarks=()=>$$('#nodes .drop-ok,#nodes .drop-bad').forEach(x=>x.classList.remove('drop-ok','drop-bad'));
  const move=ev=>{
    if(Math.hypot(ev.clientX-sx,ev.clientY-sy)>4)moved=true;
    state.connectCursor=canvasPoint(ev);
    const hit=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('#nodes .flow-node');
    clearMarks();hover=null;
    if(hit&&hit.dataset.id!==src.id){
      hover=state.workflow.nodes.find(x=>x.id===hit.dataset.id)||null;
      if(hover){hit.classList.add(flowConnectCheck(src,hover,outlet).ok?'drop-ok':'drop-bad');state.connectCursor=flowPortPoint(hover,'in')}
    }
    scheduleFlowEdges();
  };
  const up=()=>{
    port.removeEventListener('pointermove',move);port.removeEventListener('pointerup',up);port.removeEventListener('pointercancel',up);
    clearMarks();
    if(!moved){state.connectCursor=null;renderEdges();flowToast(outlet==='reject'?"Click the step to send work back to on failure. Esc cancels.":"Click the next step. Esc cancels.");return}
    if(hover)completeFlowConnect(hover);else cancelFlowConnect();
  };
  port.addEventListener('pointermove',move);port.addEventListener('pointerup',up);port.addEventListener('pointercancel',up);
}
function completeFlowConnect(target){
  const src=state.workflow?.nodes.find(x=>x.id===state.connectFrom),outlet=state.connectOutlet||'success';
  state.connectFrom=null;state.connectCursor=null;state.connectOutlet=null;
  if(!src){renderCanvas();return false}
  const check=flowConnectCheck(src,target,outlet);
  if(!check.ok){toast(check.why);renderCanvas();return false}
  if(outlet!=='reject')return connect(src.id,target.id);
  const prev=state.workflow.nodes.find(x=>x.id===src.rejectTo);
  if(!setRejectTo(src.id,target.id)){renderCanvas();return false}
  flowToast(prev&&prev.id!==target.id?`Send-back target for “${src.name}” changed from “${prev.name}” to “${target.name}”`:`“${src.name}” now sends back to “${target.name}” on failure`,{undo:true});
  return true;
}
function cancelFlowConnect(){
  if(!state.connectFrom&&!state.connectCursor)return false;
  state.connectFrom=null;state.connectCursor=null;state.connectOutlet=null;
  renderCanvas();return true;
}
function connect(source,target){
  if(source===target)return false;
  if(state.workflow.edges.some(e=>e.source===source&&e.target===target)){toast("Dependency already exists");renderCanvas();return false}
  if(flowReaches(target,source)){toast("Circular dependencies are not allowed; use “failure send-back” for rework");renderCanvas();return false}
  flowHistory.record();
  state.workflow.edges.push({id:uid('edge'),source,target,when:'success'});
  dirty();renderCanvas();renderProperties();
  const a=state.workflow.nodes.find(n=>n.id===source),b=state.workflow.nodes.find(n=>n.id===target);
  flowToast(`Connected "${a?.name||source}" → "${b?.name||target}"`,{undo:true});
  return true;
}
// Sets the single reject route of a node; an empty target clears it.
function setRejectTo(nodeId,targetId){
  const wf=state.workflow,n=wf?.nodes.find(x=>x.id===nodeId);
  if(!n)return false;
  targetId=targetId||'';
  if(targetId&&isPreviewBuildNode(nodeId)){toast("Preview steps have no failure outlet");return false}
  if(targetId===nodeId){toast("Can't send a step back to itself");return false}
  if(targetId&&!wf.nodes.some(x=>x.id===targetId))return false;
  if(targetId&&!flowRejectTargetOK(nodeId,targetId)){toast("Failure can only send work back to an upstream step");return false}
  const onFailure=targetId?'reject':'fail';
  if((n.rejectTo||'')===targetId&&n.onFailure===onFailure)return true;
  flowHistory.record();
  n.rejectTo=targetId;n.onFailure=onFailure;
  dirty();renderCanvas();renderProperties();
  return true;
}
// Node size and outlet offsets, measured once per renderCanvas so dragging
// and panning never force a layout per pointermove.
function flowNodeMetrics(id){
  const cache=flowNodeMetrics.cache||(flowNodeMetrics.cache=new Map());
  let m=cache.get(id);if(m)return m;
  const el=flowNodeEl(id);if(!el||!el.offsetWidth)return null;
  const row=sel=>{const r=el.querySelector(sel);return r?r.offsetTop+r.offsetHeight/2:el.offsetHeight/2};
  m={w:el.offsetWidth,h:el.offsetHeight,ok:row('.fd-out.ok'),rj:row('.fd-out.rj')};
  cache.set(id,m);return m;
}
function nodeBox(n){
  const m=flowNodeMetrics(n.id),w=m?.w||244,h=m?.h||132;
  return {x:n.position.x,y:n.position.y,w,h,cx:n.position.x+w/2,cy:n.position.y+h/2,right:n.position.x+w,left:n.position.x,top:n.position.y,bottom:n.position.y+h};
}
function flowPortPoint(n,kind){
  const m=flowNodeMetrics(n.id),p=n.position;
  if(!m||kind==='in')return {x:p.x-7,y:p.y+27};
  return {x:p.x+m.w+5,y:p.y+(kind==='reject'?m.rj:m.ok)};
}
function scheduleFlowEdges(){
  if(scheduleFlowEdges.raf)return;
  scheduleFlowEdges.raf=requestAnimationFrame(()=>{scheduleFlowEdges.raf=0;renderEdges()});
}
function flowCurve(a,b){const dx=Math.max(50,Math.abs(b.x-a.x)*.45);return `M ${a.x} ${a.y} C ${a.x+dx} ${a.y}, ${b.x-dx} ${b.y}, ${b.x} ${b.y}`}
// Reject routes usually point back upstream; loop them under both nodes.
function flowRejectPath(src,tgt){
  const a=flowPortPoint(src,'reject'),b=flowPortPoint(tgt,'in');
  if(b.x>a.x+60)return {d:flowCurve(a,b),mx:(a.x+b.x)/2,my:(a.y+b.y)/2};
  const y=Math.max(nodeBox(src).bottom,nodeBox(tgt).bottom)+52;
  return {d:`M ${a.x} ${a.y} C ${a.x+42} ${a.y}, ${a.x+42} ${y}, ${a.x} ${y} L ${b.x} ${y} C ${b.x-42} ${y}, ${b.x-42} ${b.y}, ${b.x} ${b.y}`,mx:(a.x+b.x)/2,my:y};
}
function flowEdgeLabelWidth(text){
  const est=[...String(text||'')].reduce((w,ch)=>w+(ch.charCodeAt(0)>255?12:6.6),0)+26;
  return Math.max(66,Math.ceil(est));
}
function flowEdgeBadgeHTML(mx,my,text){
  const w=flowEdgeLabelWidth(text);
  return {
    w,
    html:`<g class="fd-e-label" data-mx="${mx}" data-my="${my}" transform="translate(${mx} ${my})"><rect x="${-w/2}" y="-12" width="${w}" height="24" rx="12"/><text text-anchor="middle" y="3.8">${escapeHTML(text)}</text></g>`,
  };
}
function fitFlowEdgeLabels(svg){
  svg.querySelectorAll('.fd-e-label').forEach(g=>{
    const text=g.querySelector('text'),rect=g.querySelector('rect');
    const tw=typeof text?.getComputedTextLength==='function'?text.getComputedTextLength():0;
    if(!tw||!rect)return;
    const w=Math.max(66,Math.ceil(tw+24));
    rect.setAttribute('x',String(-w/2));
    rect.setAttribute('width',String(w));
    const mx=Number(g.dataset.mx||0),my=Number(g.dataset.my||0);
    const delEl=g.nextElementSibling;
    if(delEl?.classList?.contains('fd-e-del')){
      delEl.setAttribute('transform',`translate(${mx+w/2+16} ${my})`);
    }
  });
}
async function deleteEdgeById(id,source,index){
  const outgoing=state.workflow?.edges.filter(x=>x.source===source)||[];
  const edge=outgoing[Number(index)]||outgoing.find(x=>x.id===id);
  if(!edge)return;
  if(flowReadOnly())return toast(flowReadOnlyReason());
  flowHistory.record();
  state.workflow.edges=state.workflow.edges.filter(x=>x!==edge);
  clearInvalidDefaultTargets(state.workflow);
  dirty();renderCanvas();renderProperties();flowToast("Connection deleted",{undo:true});
}
async function deleteRejectEdgeByNodeId(nodeId){
  const node=state.workflow?.nodes.find(n=>n.id===nodeId);
  if(!node||!node.rejectTo)return;
  if(flowReadOnly())return toast(flowReadOnlyReason());
  if(setRejectTo(nodeId,''))flowToast("Send-back removed",{undo:true});
}
function renderEdges(){
  const svg=$('#edges');if(!svg)return;
  const wf=state.workflow,del=(x,y)=>`<g class="fd-e-del" transform="translate(${x} ${y})"><circle r="9"/><path d="M -3 -3 L 3 3 M 3 -3 L -3 3"/></g>`;
  const arrowD='M 1.8 2.2 L 10.5 6 L 1.8 9.8 L 4 6 Z';
  const marker=(id,cls)=>`<marker id="${id}" viewBox="0 0 12 12" refX="10.2" refY="6" markerWidth="11" markerHeight="11" orient="auto" markerUnits="userSpaceOnUse"><path class="fd-arrow${cls?' '+cls:''}" d="${arrowD}"/></marker>`;
  let html=`<defs>${marker('fdArrow','')}${marker('fdArrowHover','hover')}${marker('fdArrowReject','rj')}</defs>`;
  if(wf){
    const byId=new Map(wf.nodes.map(n=>[n.id,n]));
    wf.edges.forEach((e,edgeIndex)=>{
      const a=byId.get(e.source),b=byId.get(e.target);if(!a||!b)return;
      const p=flowPortPoint(a,'success'),q=flowPortPoint(b,'in'),d=flowCurve(p,q);
      const label=a.defaultTarget===e.target?"Default":e.condition?.type==='route'?`route: ${(e.condition.values||[]).join(', ')}`:e.condition?.type==='artifact'?`${e.condition.artifact}${e.condition.pointer||''} = ${JSON.stringify(e.condition.equals)}`:'';
      const mx=(p.x+q.x)/2,my=(p.y+q.y)/2;
      const shown=label.length>24?label.slice(0,24)+'…':label;
      const badge=shown?flowEdgeBadgeHTML(mx,my,shown):null;
      html+=`<g class="fd-e" data-edge="${escapeHTML(e.id)}" data-edge-index="${wf.edges.slice(0,edgeIndex).filter(x=>x.source===e.source).length}" data-edge-source="${escapeHTML(e.source)}"><path class="fd-e-hit" d="${d}"/><path class="edge fd-e-path" d="${d}"/>${badge?badge.html:''}${del(badge?mx+badge.w/2+16:mx,my)}<title>${escapeHTML(a.name)} → ${escapeHTML(b.name)} · Click to configure condition</title></g>`;
    });
    const rejectLabel="Send back on failure";
    wf.nodes.forEach(n=>{
      const t=n.rejectTo&&byId.get(n.rejectTo);if(!t)return;
      const {d,mx,my}=flowRejectPath(n,t);
      const badge=flowEdgeBadgeHTML(mx,my,rejectLabel);
      html+=`<g class="fd-e rj" data-reject-from="${escapeHTML(n.id)}"><path class="fd-e-hit" d="${d}"/><path class="edge fd-e-path reject-edge" d="${d}"/>${badge.html}${del(mx+badge.w/2+16,my)}<title>${escapeHTML(n.name)} sends back to ${escapeHTML(t.name)} on failure · Click to remove</title></g>`;
    });
    const src=state.connectFrom&&byId.get(state.connectFrom);
    if(src&&state.connectCursor){
      const reject=state.connectOutlet==='reject';
      html+=`<path class="fd-e-temp${reject?' rj':''}" d="${flowCurve(flowPortPoint(src,reject?'reject':'success'),state.connectCursor)}"/>`;
    }
  }
  svg.innerHTML=html;
  fitFlowEdgeLabels(svg);
  if(svg.dataset.bound)return;
  svg.dataset.bound='1';
  const edgeAt=e=>state.workflow&&!flowReadOnly()?e.target.closest?.('.fd-e'):null;
  svg.addEventListener('pointerdown',e=>{if(edgeAt(e))e.stopPropagation()});
  svg.addEventListener('click',e=>{
    const g=edgeAt(e);if(!g)return;
    e.stopPropagation();
    if(state.connectFrom)return;
    if(g.dataset.edgeSource){if(e.target.closest('.fd-e-del'))deleteEdgeById(g.dataset.edge,g.dataset.edgeSource,g.dataset.edgeIndex);else openNodeDrawer(g.dataset.edgeSource)}else deleteRejectEdgeByNodeId(g.dataset.rejectFrom);
  });
}

function openNodeMenu(id,anchor){
  closeNodeMenu();
  const wrap=$('#flowStageWrap');if(!wrap||flowReadOnly())return;
  const menu=document.createElement('div'),ic=name=>flowPalette.icon(name,15);
  menu.className='fd-menu';menu.id='flowNodeMenu';menu.setAttribute('role','menu');menu.dataset.node=id;
  menu.innerHTML=`<button type="button" role="menuitem" data-a="edit">${ic('pencil')}Edit properties</button><button type="button" role="menuitem" data-a="rename">${ic('type')}Rename<kbd>F2</kbd></button><button type="button" role="menuitem" data-a="dup" ${isPreviewBuildNode(id)?'disabled':''}>${ic('copy')}Duplicate<kbd>⌘D</kbd></button><hr><button type="button" role="menuitem" data-a="del" class="danger">${ic('trash')}Delete<kbd>Del</kbd></button>`;
  const r=anchor.getBoundingClientRect(),wr=wrap.getBoundingClientRect();
  menu.style.left=Math.max(8,r.right-wr.left-180)+'px';menu.style.top=(r.bottom-wr.top+6)+'px';
  wrap.appendChild(menu);
  menu.addEventListener('pointerdown',e=>e.stopPropagation());
  menu.addEventListener('click',e=>{
    const b=e.target.closest('button[data-a]');if(!b||b.disabled)return;
    closeNodeMenu();
    ({edit:()=>openNodeDrawer(id),rename:()=>startNodeRename(id),dup:()=>duplicateNode(id),del:()=>removeNode(id)})[b.dataset.a]();
  });
}
function closeNodeMenu(){const menu=$('#flowNodeMenu');if(!menu)return false;menu.remove();return true}
function flowToast(message,opts={}){
  const box=$('#flowToast');
  if(!box||!$('#flowView')?.classList.contains('active')){toast(message);return}
  $('#flowToastMsg').textContent=message;
  const withUndo=!!opts.undo&&flowHistory.canUndo(),at=flowHistory.current();
  box.classList.toggle('noact',!withUndo);
  $('#flowToastAction').onclick=()=>{box.classList.remove('on');if(flowHistory.current()!==at)return flowToast("It was edited again. Undo from the toolbar or with ⌘Z.");if(flowHistory.undo())flowToast("Revoked")};
  box.classList.add('on');
  clearTimeout(flowToast.timer);flowToast.timer=setTimeout(()=>box.classList.remove('on'),withUndo?4200:2400);
}
function openNodeDrawer(id){
  if(!state.workflow?.nodes.some(n=>n.id===id))return;
  if($('#aiOrchestrator')?.hidden===false)setAIOrchestratorOpen(false);
  if(state.selectedNode!==id)state.flowWantReject=null;
  state.selectedNode=id;renderCanvas();renderProperties();
}
function closeNodeDrawer(){
  if(!state.selectedNode)return false;
  state.selectedNode=null;state.flowWantReject=null;renderCanvas();renderProperties();
  return true;
}
// Keeps the stage wrapper's drawer flag in sync with the inspector and the AI panel.
function syncFlowDrawerLayout(){
  const wrap=$('#flowStageWrap');if(!wrap)return;
  const ai=!$('#aiOrchestrator')?.hidden,props=$('#properties')?.classList.contains('open');
  const had=wrap.classList.contains('has-drawer'),has=!!(ai||props);
  wrap.classList.toggle('has-drawer',has);wrap.classList.toggle('ai-open',ai);
  if(had!==has){flowViewport.layoutTight();flowViewport.renderMinimap()}
}
function setFlowDrawer(open,nodeId){
  const host=$('#properties');if(!host)return;
  const was=host.classList.contains('open');
  host.classList.toggle('open',open);
  syncFlowDrawerLayout();
  if(open&&(!was||host.dataset.node!==nodeId))setTimeout(()=>flowViewport.reveal(nodeId),260);
  host.dataset.node=open?nodeId:'';
}
function bindFlowDesigner(){
  if(bindFlowDesigner.done)return;bindFlowDesigner.done=true;
  flowViewport.bind({onBlankClick:()=>{closeNodeMenu();if(!cancelFlowConnect())closeNodeDrawer()}});
  flowPalette.bind();
  $('#canvasUndo')?.addEventListener('click',()=>{if(flowHistory.undo())flowToast("Revoked")});
  $('#canvasRedo')?.addEventListener('click',()=>{if(flowHistory.redo())flowToast("Redone")});
  $('#canvasArrange')?.addEventListener('click',arrange);
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('#flowNodeMenu,[data-node-menu]'))closeNodeMenu()});
  document.addEventListener('keydown',e=>{
    if(!$('#flowView')?.classList.contains('active')||e.defaultPrevented)return;
    const mod=e.metaKey||e.ctrlKey,key=(e.key||'').toLowerCase(),blocked=!!$('.modal.open, dialog:modal')||$('#commandPalette')?.hidden===false;
    if(mod&&key==='s'){e.preventDefault();if(!blocked&&!$('#saveWorkflow')?.disabled)saveWorkflow().catch(()=>{});return}
    if(blocked||e.target.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""]'))return;
    if(mod&&key==='z'){e.preventDefault();if(e.shiftKey?flowHistory.redo():flowHistory.undo())flowToast(e.shiftKey?"Redone":"Revoked");return}
    if(mod&&key==='y'){e.preventDefault();if(flowHistory.redo())flowToast("Redone");return}
    if(mod&&(key==='='||key==='+')){e.preventDefault();flowViewport.zoomBy(1.2);return}
    if(mod&&key==='-'){e.preventDefault();flowViewport.zoomBy(1/1.2);return}
    const id=state.selectedNode;
    if(!id||flowReadOnly())return;
    if(mod&&key==='d'){e.preventDefault();duplicateNode(id)}
    else if(!mod&&(e.key==='Delete'||(e.key==='Backspace'&&!e.target.closest?.('#properties,#aiOrchestrator,#flowSwitchPop,#flowSettingsPanel')))){e.preventDefault();removeNode(id)}
    else if(e.key==='F2'){e.preventDefault();startNodeRename(id)}
  });
}
// Escape order inside the designer: switcher > connecting > node menu > drawer.
function flowDesignerEscape(e){
  if(flowPalette.closeSwitcher())return true;
  if(cancelFlowConnect())return true;
  if(closeNodeMenu())return true;
  if(!$('#flowView')?.classList.contains('active'))return false;
  if(e?.target?.closest?.('#properties input,#properties textarea,#properties select')){e.target.blur();return true}
  return false;
}
function ensureNodeDefaults(n){
  n.onFailure=n.onFailure||(n.rejectTo?'reject':'fail');
  n.retryStrategy=n.retryStrategy||'targeted_fix';
  n.carryOver=n.carryOver||['failed_checks','last_error','upstream_artifacts'];
}
function artifactRowsHTML(n){
  return (n.artifactOutputs||[]).map((a,i)=>`<article class="artifact-card" data-artifact-row="${i}">
      <header><input data-ak="name" value="${escapeHTML(a.name||'')}" placeholder="Artifact name, e.g. checkers-report"><button type="button" data-remove-artifact="${i}" title="Remove artifact" aria-label="Remove artifact">${flowPalette.icon('x',12)}</button></header>
      <label>Output path</label>
      <input data-ak="path" value="${escapeHTML(a.path||'')}" placeholder="Relative path, e.g. checkers-report.md">
      <footer><select data-ak="mediaType"><option value="application/json" ${a.mediaType==='application/json'?'selected':''}>JSON</option><option value="text/markdown" ${a.mediaType!=='application/json'?'selected':''}>Markdown</option></select>
        <label class="toggle-mini"><input type="checkbox" data-ak="required" ${a.required?'checked':''}> Required</label></footer>
    </article>`).join('')||'<p class="empty-inline">No artifacts yet. Click below to add one.</p>';
}
function bindArtifactRows(host,n){
  const box=host.querySelector('#artifactContractRows');if(!box)return;
  box.querySelectorAll('[data-artifact-row]').forEach(row=>row.querySelectorAll('[data-ak]').forEach(el=>el.oninput=()=>{const value=el.dataset.ak==='required'?el.checked:el.value;n.artifactOutputs[Number(row.dataset.artifactRow)][el.dataset.ak]=value;dirty()}));
  box.querySelectorAll('[data-remove-artifact]').forEach(el=>el.onclick=()=>{
    n.artifactOutputs.splice(Number(el.dataset.removeArtifact),1);
    box.innerHTML=artifactRowsHTML(n);bindArtifactRows(host,n);dirty();
  });
}
function listEditorHTML(items, placeholder){
  const rows=(items&&items.length?items:['']).map((v,i)=>`<div class="list-edit-row" data-i="${i}"><textarea rows="2" placeholder="${escapeHTML(placeholder)}">${escapeHTML(v||'')}</textarea><button type="button" data-list-del="${i}" title="Remove">×</button></div>`).join('');
  return `<div class="list-edit">${rows}</div>`;
}
function bindListEditor(host, selector, getItems, setItems, placeholder){
  const root=host.querySelector(selector);if(!root)return;
  const box=root.querySelector('.list-edit');if(!box)return;
  const read=()=>[...box.querySelectorAll('textarea')].map(el=>el.value);
  const persist=()=>{setItems(read().map(v=>v.trim()).filter(Boolean));dirty()};
  const remount=items=>{root.querySelector('.list-edit').outerHTML=listEditorHTML(items,placeholder);bindListEditor(host,selector,getItems,setItems,placeholder)};
  box.querySelectorAll('textarea').forEach(el=>el.oninput=persist);
  box.querySelectorAll('[data-list-del]').forEach(btn=>btn.onclick=()=>{const next=read();next.splice(Number(btn.dataset.listDel),1);setItems(next.map(v=>v.trim()).filter(Boolean));dirty();remount(next.length?next:[''])});
  const add=root.querySelector('[data-list-add]');
  if(add)add.onclick=()=>remount(read().concat(['']));
}
function ensureAgentDraft(a){
  if(!state.agentDraft||state.agentDraft.id!==a.id)state.agentDraft=JSON.parse(JSON.stringify(a||{}));
  state.agentDraft.prompt=state.agentDraft.prompt||'';
  state.agentDraft.artifactOutputs=state.agentDraft.artifactOutputs||[];
  state.agentDraft.verification=(state.agentDraft.verification||[]).filter(x=>x.mode!=='manual'&&x.mode!=='submit');
  state.agentDraft.loop=state.agentDraft.loop||{enabled:false,maxIterations:3,onExhausted:'fail'};
  state.agentDraft.interventions=state.agentDraft.interventions||[];
  state.agentDraft.hooks=state.agentDraft.hooks||[];
  return state.agentDraft;
}
function agentListEditorHTML(items,placeholder){
  const rows=(items&&items.length?items:['']).map((v,i)=>`<div class="as-list-row" data-i="${i}"><span class="as-list-idx">${i+1}</span><textarea rows="2" placeholder="${escapeHTML(placeholder)}">${escapeHTML(v||'')}</textarea><button type="button" data-list-del="${i}" title="Remove">×</button></div>`).join('');
  return `<div class="as-list">${rows}</div>`;
}
function bindAgentListEditor(host, selector, getItems, setItems, placeholder, onChange){
  const root=host.querySelector(selector);if(!root)return;
  const box=root.querySelector('.as-list');if(!box)return;
  const read=()=>[...box.querySelectorAll('textarea')].map(el=>el.value);
  const persist=()=>{setItems(read().map(v=>v.trim()).filter(Boolean));onChange?.();dirty()};
  const remount=items=>{root.querySelector('.as-list').outerHTML=agentListEditorHTML(items,placeholder);bindAgentListEditor(host,selector,getItems,setItems,placeholder,onChange)};
  box.querySelectorAll('textarea').forEach(el=>el.oninput=persist);
  box.querySelectorAll('[data-list-del]').forEach(btn=>btn.onclick=()=>{const next=read();next.splice(Number(btn.dataset.listDel),1);setItems(next.map(v=>v.trim()).filter(Boolean));dirty();remount(next.length?next:['']);onChange?.()});
  const add=root.querySelector('[data-list-add]');
  if(add)add.onclick=()=>remount(read().concat(['']));
}
function renderAgentPresets(){
  const host=$('#agentPresetHost');if(!host)return;
  const isNew=state.agentModalMode==='create';
  if(!isNew){host.innerHTML='';host.dataset.ready='1';return}
  if(host.dataset.ready)return;
  host.dataset.ready='1';
  const current=state.agentCreatePreset||'blank';
  const card=(id,icon,name,desc)=>`<button type="button" class="as-preset ${id===current?'active':''}" data-agent-preset="${id}" aria-pressed="${id===current?'true':'false'}"><span class="as-preset-icon">${icon}</span><b>${name}</b><small>${desc}</small></button>`;
  const presetIcon=p=>({developer:'Code',reviewer:'Review',tester:'Test',coordinator:'Ship'})[p.id]||'Role';
  const blank=card('blank','Blank','Blank','Enter a name and model to start. Add other details after creating the role.');
  host.innerHTML=`<div class="as-presets agent-start-grid">${blank}${agentPresets.map(agentPresetCopy).map(p=>card(p.id,presetIcon(p),p.name,p.desc)).join('')}</div>`;
  host.querySelectorAll('[data-agent-preset]').forEach(button=>button.onclick=()=>applyAgentPreset(button.dataset.agentPreset));
}
function insertAgentPlaceholder(host, token){
  const el=host.querySelector('[data-tp="prompt"]');
  if(!el)return;
  // Assigning el.value moves the caret to the end and scrolls the textarea to
  // the bottom; setRangeText edits in place, and the scroll offset is kept.
  const top=el.scrollTop;
  const start=el.selectionStart??el.value.length, end=el.selectionEnd??start;
  el.focus({preventScroll:true});
  el.setRangeText(token,start,end,'end');
  el.scrollTop=top;
  el.dispatchEvent(new Event('input',{bubbles:true}));
}
// Placeholders the engine replaces when it renders a node's task brief
// (internal/engine/prompt.go applyPromptPlaceholders, node_execute.go).
const AGENT_PROMPT_PLACEHOLDERS=[
  {t:'{{input}}',l:"Task input",en:'Task input',d:"Input for this run. Appended automatically when you leave it out.",enD:'Input for this run; appended automatically if omitted'},
  {t:'{{artifacts}}',l:"Upstream outputs",en:'Upstream outputs',d:"Artifacts delivered by upstream steps. Appended automatically when you leave it out.",enD:'List of artifacts produced by upstream steps; appended automatically if omitted'},
  {t:'{{upstream}}',l:"Upstream conclusion",en:'Upstream conclusion',d:"Output of the direct upstream step. Appended automatically when you leave it out.",enD:'Output from direct upstream steps; appended automatically if omitted'},
  {t:'{{feedback}}',l:"Send-back notes",en:'Send-back notes',d:"Why this step was sent back or failed its gate last time. Empty on the first pass.",enD:'Reason this step was sent back or failed its gate on the previous round; empty on the first round'},
  {t:'{{rejectTo}}',l:"Send back to",en:'Send back to',d:"The step failure sends work back to. When unset, the upstream implementation step.",enD:'Target step when sent back on failure; defaults to the upstream implementation step'},
  {t:'{{repository}}',l:"Repository",en:'Repository',d:"Repository name, Gongfeng project, baseline, and this working branch",enD:'Repository name, project, baseline, and work branch for this run'},
  {t:'{{existingMR}}',l:"Existing MR",en:'Existing MR',d:"Whether this round keeps the existing branch and MR",enD:'Instructions on whether to reuse an existing branch and PR/MR in this run'},
  {t:'{{pipelineUrl}}',l:'Pipeline',en:'Pipeline',d:"Pipeline URL bound to the repository",enD:'Pipeline URL bound to the repository'},
];
function renderAgentTaskBook(a){
  const host=$('#agentTaskBookPanel');if(!host)return;
  const d=ensureAgentDraft(a);
  host.innerHTML=`<div class="as-prompt-box">
      <div class="as-ph-bar" role="toolbar" aria-label="${escapeHTML('Insert runtime variable')}"><span>${'Insert'}</span>${AGENT_PROMPT_PLACEHOLDERS.map(x=>`<button type="button" data-insert-ph="${x.t}" data-tip="${escapeHTML(`${x.t} · ${x.enD||x.d}`)}">${x.en||x.l}</button>`).join('')}</div>
      <textarea data-tp="prompt" aria-label="${escapeHTML('Role prompt')}" placeholder="${escapeHTML('Describe who this role is, what it does, in what order, and what it must not do.\n\nExample: You are an issue root-cause analyst who analyzes without modifying code. Read the issue and related source files, locate the exact file and function in fix-plan.md, reproduce first, narrow the scope, and outline the fix steps. Do not modify application code or run tests.')}">${escapeHTML(d.prompt||'')}</textarea>
    </div>
    <p class="as-prompt-note" id="agentPromptNote"></p>`;
  const el=host.querySelector('[data-tp="prompt"]');
  el.oninput=()=>{d.prompt=el.value;renderAgentSummary();dirty()};
  host.querySelectorAll('[data-insert-ph]').forEach(btn=>{
    // Keep focus (and the caret) in the textarea while clicking a chip.
    btn.onmousedown=e=>e.preventDefault();
    btn.onclick=()=>insertAgentPlaceholder(host,btn.dataset.insertPh);
  });
  renderAgentSummary();
}
function renderAgentGovernance(a){
  const host=$('#agentGovPanel');if(!host)return;
  const d=ensureAgentDraft(a);
  const loop=d.loop||{};
  const after=(d.interventions||[]).some(x=>x.stage==='after_execution');
  const publish=(d.interventions||[]).some(x=>x.stage==='before_publish');
  host.innerHTML=`<div class="as-section-stack">
    <section class="as-section-block as-loop-card"><div class="as-section-head"><b>Retry on failure</b><small>Rerun in the same sandbox; ideal for fixing only failed items after test failures</small></div><label class="as-switch-row"><span><b>Enable auto-retry</b><small>Re-enter the next round on gate failure until it passes or reaches the limit</small></span><input name="loopEnabled" type="checkbox" ${loop.enabled?'checked':''} role="switch"></label><div class="as-grid as-grid-tight"><label class="as-field"><span>Max rounds</span><input name="loopMaxIterations" type="number" min="1" max="12" value="${loop.maxIterations||3}"></label><label class="as-field"><span>When retries are exhausted</span><select name="loopOnExhausted" class="select"><option value="fail" ${loop.onExhausted!=='human'?'selected':''}>Mark failed and stop</option><option value="human" ${loop.onExhausted==='human'?'selected':''}>Escalate to human</option></select></label><label class="as-field wide"><span>Prompt for the next round</span><textarea name="loopFeedbackPrompt" rows="2" placeholder="${escapeHTML('Read {{feedback}}, fix only the failed items, and keep passing parts intact')}">${escapeHTML(loop.feedbackPrompt||'')}</textarea></label></div></section>
    <section class="as-section-block"><div class="as-section-head"><b>Deliverable files</b><small>Workspace-relative paths, e.g. <code>fix-plan.md</code></small></div><div id="agentArtifactPanel"></div></section>
    <section class="as-section-block"><div class="as-section-head"><b>Gate commands after artifacts pass</b><small>Required artifacts are verified first; these commands run in order only after they pass</small></div><div id="agentGatePanel"></div></section>
    <section class="as-section-block"><div class="as-section-head"><b>Human review</b><small>When enabled, the run pauses under "Needs review"</small></div><div class="as-toggle-grid"><label class="as-switch-row"><span><b>Review after completion</b><small>Pause for human approval after the Agent writes its conclusion</small></span><input name="interventionAfter" type="checkbox" ${after?'checked':''} role="switch"></label><label class="as-switch-row"><span><b>Confirm before publishing files</b><small>Pause before writing artifacts to disk</small></span><input name="interventionPublish" type="checkbox" ${publish?'checked':''} role="switch"></label></div></section>
  </div>`;
  // Adding or removing an artifact or gate re-renders this panel from the
  // draft, so keep the loop and review switches in the draft as they change.
  const keep=()=>syncAgentGovernanceDraft(host,d);
  host.querySelectorAll('[name="loopEnabled"],[name="loopMaxIterations"],[name="loopOnExhausted"],[name="loopFeedbackPrompt"],[name="interventionAfter"],[name="interventionPublish"]').forEach(el=>{el.addEventListener('input',keep);el.addEventListener('change',keep)});
  renderAgentArtifactEditors(d);
  renderAgentGateEditors(d);
  host.querySelectorAll('input,select,textarea').forEach(el=>{
    const prevInput=el.oninput, prevChange=el.onchange;
    el.oninput=e=>{if(typeof prevInput==='function')prevInput.call(el,e);renderAgentSummary()};
    el.onchange=e=>{if(typeof prevChange==='function')prevChange.call(el,e);renderAgentSummary()};
  });
}
function syncAgentGovernanceDraft(host,d){
  const field=name=>host.querySelector(`[name="${name}"]`);
  const max=Number(field('loopMaxIterations')?.value);
  d.loop={...(d.loop||{}),enabled:!!field('loopEnabled')?.checked,maxIterations:max>0?max:(d.loop?.maxIterations||3),onExhausted:field('loopOnExhausted')?.value==='human'?'human':'fail',feedbackPrompt:field('loopFeedbackPrompt')?.value||''};
  const others=(d.interventions||[]).filter(x=>x.stage!=='after_execution'&&x.stage!=='before_publish');
  if(field('interventionAfter')?.checked)others.push({id:'human-review',name:"Human result review",stage:'after_execution',required:true});
  if(field('interventionPublish')?.checked)others.push({id:'publish-approval',name:"Artifact release approval",stage:'before_publish',required:true});
  d.interventions=others;
}
function renderAgentArtifactEditors(d){
  const host=$('#agentArtifactPanel');if(!host)return;
  const arts=d.artifactOutputs||[];
  host.innerHTML=arts.length?arts.map((a,i)=>`<article class="as-artifact" data-artifact-row="${i}"><div class="as-artifact-head"><span class="as-file-icon">📄</span><input data-ak="name" value="${escapeHTML(a.name||'')}" placeholder="Name this file, e.g. Root cause report"><button type="button" data-remove-artifact="${i}" title="Remove">×</button></div><label>Output file path</label><input data-ak="path" type="text" value="${escapeHTML(a.path||'')}" placeholder="fix-plan.md"><div class="as-artifact-foot"><select data-ak="mediaType"><option value="application/json" ${a.mediaType==='application/json'?'selected':''}>JSON</option><option value="text/markdown" ${a.mediaType!=='application/json'?'selected':''}>Markdown</option></select><label><input type="checkbox" data-ak="required" ${a.required?'checked':''}> Required</label></div></article>`).join(''):'<div class="as-empty">No deliverable files yet. Typically add at least one conclusion file, such as <code>fix-plan.md</code>.</div>';
  host.insertAdjacentHTML('beforeend','<button type="button" class="as-add" id="agentAddArtifact">+ Add deliverable file</button>');
  const touch=()=>renderAgentSummary();
  host.querySelectorAll('[data-artifact-row]').forEach(row=>row.querySelectorAll('[data-ak]').forEach(el=>el.oninput=el.onchange=()=>{const art=d.artifactOutputs[Number(row.dataset.artifactRow)];art[el.dataset.ak]=el.dataset.ak==='required'?el.checked:el.value;touch();dirty()}));
  host.querySelectorAll('[data-remove-artifact]').forEach(el=>el.onclick=()=>{d.artifactOutputs.splice(Number(el.dataset.removeArtifact),1);renderAgentGovernance(d);touch();dirty()});
  host.querySelector('#agentAddArtifact')?.addEventListener('click',()=>{d.artifactOutputs.push({name:'',path:'',mediaType:'text/markdown',required:true});renderAgentGovernance(d);touch();dirty()});
}
function gateFailureSelect(g,noScope){
  const v=['loop','reject','fail','human'].includes(g.onFailure)?g.onFailure:'loop',scope=g.executionScope==='repositories'?'repositories':'run';
  const failure=`<label>On failure</label><select data-gk="onFailure"><option value="loop" ${v==='loop'?'selected':''}>Self-correct in this step</option><option value="reject" ${v==='reject'?'selected':''}>Send back upstream</option><option value="fail" ${v==='fail'?'selected':''}>Fail this step</option><option value="human" ${v==='human'?'selected':''}>Escalate to human approval</option></select>`;
  if(noScope)return failure;
  return `<label>Check scope</label><select data-gk="executionScope"><option value="run" ${scope==='run'?'selected':''}>Run workspace (artifacts, reports, etc.)</option><option value="repositories" ${scope==='repositories'?'selected':''}>Each repository</option></select><label>On failure</label><select data-gk="onFailure"><option value="loop" ${v==='loop'?'selected':''}>Self-correct in this step</option><option value="reject" ${v==='reject'?'selected':''}>Send back upstream</option><option value="fail" ${v==='fail'?'selected':''}>Fail this step</option><option value="human" ${v==='human'?'selected':''}>Escalate to human approval</option></select><p class="prop-hint">Scope must be chosen explicitly. Run workspace fits reports and artifacts; each repository fits tests and git checks. Execution uses the chosen scope instead of guessing from git commands.</p>`;
}
function applyGateField(gate,el){
  if(el.dataset.gk==='name')gate.name=el.value;
  else if(el.dataset.gk==='onFailure')gate.onFailure=el.value;
  else if(el.dataset.gk==='executionScope')gate.executionScope=el.value;
  else gate.commands=el.value.split('\n').map(s=>s.trim()).filter(Boolean);
}
function renderAgentGateEditors(d){
  const host=$('#agentGatePanel');if(!host)return;
  const gates=d.verification||[];
  host.innerHTML=gates.length?gates.map((g,i)=>{
    if(g.mode==='mr')return `<article class="as-gate" data-gate-row="${i}"><div class="as-gate-head"><span class="as-file-icon">⌘</span><input data-gk="name" value="${escapeHTML(g.name||'')}" placeholder="e.g. MR created"><button type="button" data-remove-gate="${i}" title="Remove">×</button></div><p class="prop-hint">Verified directly against the git platform with no command needed: every repository pushed in this round must have an open MR/PR from this working branch to the target branch. Unsupported platforms escalate to human review.</p>${gateFailureSelect(g,true)}</article>`;
    const cmds=(g.commands||[]).filter(Boolean);
    const countText=cmds.length?`${cmds.length} ${cmds.length===1?'command':'commands'} configured`:"Not configured (click to edit)";
    const preview=cmds.length?`<div class="script-snippet-preview" data-editor-agent-gate="${i}" title="Click to edit in code editor"><code>${escapeHTML(cmds.join(' && '))}</code></div>`:'';
    return `<article class="as-gate" data-gate-row="${i}"><div class="as-gate-head"><span class="as-file-icon">⌘</span><input data-gk="name" value="${escapeHTML(g.name||'')}" placeholder="e.g. File must exist"><button type="button" data-remove-gate="${i}" title="Remove">×</button></div><div class="gate-script-trigger-wrap"><label style="font-size:11px;color:var(--muted);font-weight:600">Verification commands</label><button type="button" class="script-editor-launch-btn btn-open-code-editor" data-editor-agent-gate="${i}"><span>⛶ Open code editor to write commands</span><span class="script-btn-badge">${countText}</span></button>${preview}</div>${gateFailureSelect(g)}</article>`;
  }).join(''):'<div class="as-empty">No verification commands yet. Start with a file check such as <code>test -f fix-plan.md</code>.</div>';
  host.insertAdjacentHTML('beforeend',`<button type="button" class="as-add" id="agentAddGate">+ Add verification command</button>`);
  const touch=()=>renderAgentSummary();
  host.querySelectorAll('[data-gate-row]').forEach(row=>row.querySelectorAll('[data-gk]').forEach(el=>el.oninput=el.onchange=()=>{applyGateField(d.verification[Number(row.dataset.gateRow)],el);touch();dirty()}));
  host.querySelectorAll('[data-remove-gate]').forEach(el=>el.onclick=()=>{d.verification.splice(Number(el.dataset.removeGate),1);renderAgentGovernance(d);touch();dirty()});
  host.querySelector('#agentAddGate')?.addEventListener('click',()=>{d.verification.push({id:`gate-${d.verification.length+1}`,name:'',mode:'command',stage:'after_execution',commands:[''],required:true,onFailure:'loop',executionScope:'run'});renderAgentGovernance(d);touch();dirty()});
  host.querySelectorAll('[data-editor-agent-gate]').forEach(btn=>{
    btn.onclick=()=>{
      const idx=Number(btn.dataset.editorAgentGate);
      const gate=d.verification[idx];
      if(!gate)return;
      openCodeEditorModal({
        title:`Verification command · ${gate.name||"Gate "+(idx+1)}`,
        subtitle:'Shell verification script supporting multiline control flow (if/for/functions), executed as one script',
        language:'shell',
        value:(gate.commands||[]).join('\n'),
        onSave:(newVal)=>{
          gate.commands=newVal.split('\n').map(s=>s.trim()).filter(Boolean);
          renderAgentGateEditors(d);
          renderAgentSummary();
          dirty();
        }
      });
    };
  });
}
function effectiveNodeArtifacts(node,agent){
  const merged=[],index=new Map();
  [...(agent?.artifactOutputs||[]),...(node?.artifactOutputs||[])].forEach(item=>{
    const key=String(item.name||item.path||'').trim();
    if(index.has(key))merged[index.get(key)]=item;
    else{index.set(key,merged.length);merged.push(item)}
  });
  return merged;
}
function roleGates(agent){
  return [...(agent?.verification||[])].filter(g=>g.mode!=='submit');
}
function boundRoleLink(agent,validation=false){
  if(!agent)return '';
  const id=validation?'openBoundAgentValidation':'openBoundAgent';
  const label=validation?"Edit checklist in Role definition":"Role settings";
  if(catalogGeneric(state.workflow))return `<button type="button" class="fd-btn ghost sm" id="${id}">${label}</button>`;
  const href='#/agents/'+encodeURIComponent(agent.id)+(validation?'/gov':'');
  return `<a class="fd-btn ghost sm" id="${id}" href="${escapeHTML(href)}">${label}</a>`;
}
function nodeGatePane(n){
  const agent=workflowAgent(n.agentId);
  const artifacts=effectiveNodeArtifacts(n,agent);
  const gates=roleGates(agent);
  const step=(i,title,sub,body)=>`<li class="fd-tl-step"><span class="fd-tl-n">${i}</span><div class="fd-tl-c"><div class="fd-tl-h"><b>${title}</b><small>${sub}</small></div>${body}</div></li>`;
  const artifactRows=artifacts.length?artifacts.map(a=>`<div class="fd-tl-row"><span class="fd-tl-ic">${flowPalette.icon('file',13)}</span><span class="fd-tl-main"><b>${escapeHTML(a.name||a.path||"Untitled output")}</b><code>${escapeHTML(a.path||"No path set")}</code></span><span class="fd-tag${a.required?'':' soft'}">${a.required?"Required":"Optional"}</span></div>`).join(''):'<div class="fd-tl-none">No artifacts declared for verification on this step.</div>';
  const gateRows=gates.length?gates.map(g=>{const cmds=(g.commands||[]).filter(Boolean);return `<div class="fd-tl-row"><span class="fd-tl-ic">${flowPalette.icon('terminal',13)}</span><span class="fd-tl-main"><b>${escapeHTML(g.name||g.id||"Untitled gate")}</b><code>${escapeHTML(cmds.join(' && ')||'Human approval')}</code><small>${g.executionScope==='repositories'?"Each repository":'Run workspace'} · On failure: ${escapeHTML({loop:"Self-correct in this step",reject:"Send back upstream",human:"Escalate to human approval",fail:"Fail this step"}[g.onFailure]||"Per step policy")}</small></span></div>`}).join(''):'<div class="fd-tl-none">No extra gate commands configured for this step.</div>';
  const terminal=n.type==='agent'?step(1,"Submit structured final state first","Built-in",`<div class="fd-tl-row"><span class="fd-tl-ic">${flowPalette.icon('check',13)}</span><span class="fd-tl-main"><code>pass | rework | fail | human</code><small>After finishing, the Agent must call submit_gate_result to submit a terminal status; if missing, the same session is automatically resumed for retry.</small></span></div>`):'';
  const base=n.type==='agent'?1:0;
  return `<p class="prop-hint">At runtime, Agent nodes first submit a structured terminal status, then verify artifacts, and finally run optional gate commands.</p><ol class="fd-tl">${terminal}${step(base+1,"Then check outputs",`${artifacts.length} ${artifacts.length===1?'item':'items'}`,artifactRows)}${step(base+2,"Finally run extra gates",`${gates.length} ${gates.length===1?'item':'items'}`,gateRows)}</ol>${boundRoleLink(agent,true)}`;
}

function renderAgentAssetsPanel(a){
  const host=$('#agentAssetsPanel');if(!host)return;
  const d=ensureAgentDraft(a);
  const generic=catalogGeneric(state.workflow);
  const col=(title,sub,name,items,selected)=>{const vis=name==='mcpServers'?(generic?(items||[]):visibleMCPAssets(items)):(name==='rules'||name==='skills'?(items||[]).filter(item=>catalogVisible(item.projectId,item.shared)):visibleAssets(items));const picked=vis.filter(item=>name==='mcpServers'&&generic?genericMCPChecked(item.id,selected):(selected||[]).includes(item.id)).length;const empty=name==='mcpServers'?(generic?"General templates bind marketplace aliases (e.g. github), resolved at runtime to MCP installed in the current project":"No MCP in this project or your personal scope yet. Add one in “MCP”"):name==='rules'?"No Rules available in this project yet. Add or share one in “Rules”":name==='skills'?"No Skills available in this project yet. Add or share one in “Skills”":"No such configuration in this project yet. Add one in “Sandboxes”";return `<div class="as-asset-col"><div class="as-asset-col-head"><b>${title}</b><span>${sub}${picked?` · ${picked} selected`:''}</span></div><div class="as-asset-search"><span>⌕</span><input type="search" data-asset-filter="${name}" placeholder="Search by name…"></div><div class="as-asset-list" data-asset-list="${name}">${vis.map(x=>`<label class="as-asset-item"><input type="checkbox" name="${name}" value="${escapeHTML(x.id)}" ${(name==='mcpServers'&&generic?genericMCPChecked(x.id,selected):(selected||[]).includes(x.id))?'checked':''}><div><b>${escapeHTML(x.name)}</b><small>${escapeHTML(x.description||x.id)}${x.shared&&x.projectId!==state.projectFilter?' · Shared':''}</small></div></label>`).join('')||`<div class="as-empty">${empty}</div>`}</div></div>`};
  host.innerHTML=`<section class="as-section-block as-platform-mcp-section"><div class="as-section-head"><b>Platform capabilities</b><small>Standalone toggles, separate from the MCP list</small></div><label class="as-switch-row"><span><b>Enable platform MCP (Orqestra)</b><small>${'Lets this role work with requirements, tasks, runs, and projects through platform MCP (agentflow-platform).'}</small></span><input type="checkbox" name="platformMcp" ${d.platformMcp?'checked':''} role="switch"></label><label class="as-switch-row"><span><b>Connect my knowledge base</b><small>When enabled, active personal knowledge base connectors of the current runner are automatically attached as a read-only fallback with citations during LOOP node runs or @role chats, merged with any knowledge bases bound on the node.</small></span><input type="checkbox" name="knowledgeBase" ${d.knowledgeBase?'checked':''} role="switch"></label></section><div class="as-assets">${col("Must follow","Rules",'rules',state.data.rules,d.rules)}${col("How to work","Skills",'skills',state.data.skills,d.skills)}${col("External tools",'MCP','mcpServers',generic?genericTemplateMCPOptions(d.mcpServers):state.data.mcpServers,d.mcpServers)}</div><section class="as-section-block as-hook-section"><div class="as-section-head"><b>Runtime hooks</b><small>Run a script before or after tool calls, e.g. to block dangerous commands. Optional.</small></div><div id="agentHookPanel"></div></section>`;
  host.querySelectorAll('[data-asset-filter]').forEach(input=>input.oninput=()=>{const q=input.value.trim().toLowerCase();input.closest('.as-asset-col').querySelectorAll('.as-asset-item').forEach(row=>row.hidden=!!q&&!row.textContent.toLowerCase().includes(q))});
  const mcpHead=host.querySelector('[data-asset-list="mcpServers"]')?.closest('.as-asset-col')?.querySelector('.as-asset-col-head');
  const projectQuery=state.projectFilter?`?projectId=${encodeURIComponent(state.projectFilter)}`:'';
  mcpHead?.insertAdjacentHTML('afterend',`<p class="as-empty"><a href="/${projectQuery}#/mcp" target="_blank" rel="noopener noreferrer">${'Configure MCP credentials in Agent assets'}</a></p>`);
  host.querySelectorAll('input[type=checkbox]').forEach(el=>el.onchange=()=>{renderAgentSummary();dirty()});
  const platformToggle=host.querySelector('input[name="platformMcp"]');
  if(platformToggle)platformToggle.onchange=()=>{d.platformMcp=platformToggle.checked;renderAgentSummary();dirty()};
  const knowledgeToggle=host.querySelector('input[name="knowledgeBase"]');
  if(knowledgeToggle)knowledgeToggle.onchange=()=>{d.knowledgeBase=knowledgeToggle.checked;renderAgentSummary();dirty()};
  renderAgentHookEditors(d);
}
function renderAgentHookEditors(d){
  const host=$('#agentHookPanel');if(!host)return;
  const hooks=d.hooks||[];
  const events=['SessionStart','UserPromptSubmit','PreToolUse','PostToolUse','Stop'];
  host.innerHTML=hooks.length?hooks.map((h,i)=>{
    const sc=(h.script||'').trim();
    const lineCount=sc?sc.split('\n').length:0;
    const countText=lineCount?`${lineCount} ${lineCount===1?'line':'lines'} (${h.language==='python'?'Python':'Shell'})`:"Not configured (click to edit)";
    const preview=lineCount?`<div class="script-snippet-preview" data-editor-hook="${i}" title="Click to edit in code editor"><code>${escapeHTML(sc.slice(0, 120))}${sc.length>120?'…':''}</code></div>`:'';
    return `<article class="as-hook" data-hook-row="${i}"><div class="as-hook-head"><input data-hk="name" value="${escapeHTML(h.name||'')}" placeholder="Hook name"><input data-hk="id" value="${escapeHTML(h.id||'')}" placeholder="hook-id"><button type="button" data-remove-hook="${i}" title="Remove">×</button></div><div class="as-hook-grid"><label>Trigger event<select data-hk="event">${events.map(v=>`<option value="${v}" ${h.event===v?'selected':''}>${v}</option>`).join('')}</select></label><label>Execution scope<select data-hk="executionScope"><option value="run" ${h.executionScope!=='repositories'?'selected':''}>Run workspace (artifacts, etc.)</option><option value="repositories" ${h.executionScope==='repositories'?'selected':''}>Each repository</option></select></label><label>Language<select data-hk="language"><option value="shell" ${h.language!=='python'?'selected':''}>Shell</option><option value="python" ${h.language==='python'?'selected':''}>Python</option></select></label><label>Timeout (sec)<input type="number" min="1" max="600" data-hk="timeoutSec" value="${Number(h.timeoutSec)||10}"></label><label>Matcher (optional)<input data-hk="matcher" value="${escapeHTML(h.matcher||'')}" placeholder="Bash|Edit"></label></div><div class="gate-script-trigger-wrap"><label style="font-size:11px;color:var(--muted);font-weight:600">Hook script</label><button type="button" class="script-editor-launch-btn btn-open-code-editor" data-editor-hook="${i}"><span>⛶ Open code editor to write script</span><span class="script-btn-badge">${countText}</span></button>${preview}</div></article>`;
  }).join(''):'<div class="as-empty">No custom hooks. System observability hooks are unaffected.</div>';
  host.insertAdjacentHTML('beforeend','<button type="button" class="as-add" id="agentAddHook">+ Add hook</button>');
  host.querySelectorAll('[data-hook-row]').forEach(row=>row.querySelectorAll('[data-hk]').forEach(el=>el.oninput=el.onchange=()=>{const hook=d.hooks[Number(row.dataset.hookRow)];hook[el.dataset.hk]=el.type==='number'?Number(el.value):el.value;renderAgentSummary()}));
  host.querySelectorAll('[data-remove-hook]').forEach(el=>el.onclick=()=>{d.hooks.splice(Number(el.dataset.removeHook),1);renderAgentAssetsPanel(d);renderAgentSummary()});
  host.querySelector('#agentAddHook')?.addEventListener('click',()=>{const index=d.hooks.length+1;d.hooks.push({id:`hook-${index}`,name:`Hook ${index}`,event:'PreToolUse',matcher:'',language:'shell',script:'',timeoutSec:10,executionScope:'run'});renderAgentAssetsPanel(d);renderAgentSummary()});
  host.querySelectorAll('[data-editor-hook]').forEach(btn=>{
    btn.onclick=()=>{
      const idx=Number(btn.dataset.editorHook);
      const hook=d.hooks[idx];
      if(!hook)return;
      const lang=hook.language==='python'?'python':'shell';
      openCodeEditorModal({
        title:`Hook script · ${hook.name||'Hook '+(idx+1)}`,
        subtitle:`Trigger event: ${hook.event} · Language: ${lang}`,
        language:lang,
        value:hook.script||'',
        onSave:(newVal, newLang)=>{
          hook.script=newVal;
          if(newLang==='python'||newLang==='shell'){
            hook.language=newLang;
          }
          renderAgentHookEditors(d);
          renderAgentSummary();
          dirty();
        }
      });
    };
  });
}
function renderAgentSummary(){
  const f=$('#agentForm'),d=state.agentDraft||{};
  const exec=(state.data.executors||[]).find(x=>x.id===(f?.elements?.executorId?.value||d.executorId));
  const chosen=agentEffectiveModel(f),model=chosen||(exec?.model?`${exec.model} (default)`:"Default model");
  const effort=(f?.elements?.effort?.value||'').trim();
  const meta=$('#agentRuntimeMeta');
  if(meta)meta.textContent=[exec?.name,effort?`${model} · ${effort}`:model].filter(Boolean).join(' · ');
  const arts=(d.artifactOutputs||[]).filter(x=>x.name||x.path).length;
  const gates=(d.verification||[]).filter(x=>x.name||(x.commands||[]).length).length;
  const loopOn=f?.elements?.loopEnabled?.checked??d.loop?.enabled;
  const note=$('#agentPromptNote');
  if(note){
    const parts=['role name'],tries=f?.elements?.loopMaxIterations?.value||d.loop?.maxIterations||3;
    if(arts)parts.push(`${arts} artifact${arts===1?'':'s'}`);
    if(gates)parts.push(`${gates} gate${gates===1?'':'s'}`);
    parts.push(loopOn?`up to ${tries} retries`:'retry policy');
    note.textContent=`Added at run time: ${parts.join(', ')}`;
  }
  const desc=f?.elements?.description,count=$('#agentDescCount');
  if(desc&&count)count.textContent=`${desc.value.length}/${desc.maxLength>0?desc.maxLength:160}`;
  const picked=name=>f?f.querySelectorAll(`input[name="${name}"]:checked`).length:0;
  const setCount=(sel,n)=>{const el=$(sel);if(el&&el.textContent!==String(n)){el.textContent=String(n);el.hidden=!n;syncTabIndicator(el.closest('.agent-tabs'))}else if(el)el.hidden=!n};
  setCount('#agentGovCount',arts+gates);
  setCount('#agentAssetsCount',picked('rules')+picked('skills')+picked('mcpServers')+(d.hooks||[]).length);
}
function renderAgentPreview(a){
  renderAgentSummary();
}
function readAgentDraft(f){
  const d=state.agentDraft||{};
  return {prompt:String(d.prompt||'').trim()?d.prompt:'',artifactOutputs:d.artifactOutputs||[],verification:d.verification||[],hooks:d.hooks||[]};
}
function sectionHead(title,hint,count,unit){
  const label=count==null?'':`${count} ${unit||'items'}`;
  return `<div class="prop-section-head"><div><b>${title}</b>${hint?`<small>${hint}</small>`:''}</div>${count!=null?`<em>${label}</em>`:''}</div>`;
}
function agentBindCard(n){
  const agent=workflowAgent(n.agentId);
  const exec=(state.data.executors||[]).find(x=>x.id===(agent?.executorId||n.executorId));
  const generic=catalogGeneric(state.workflow);
  const projectId=state.workflow?.projectId||state.projectFilter||'',projects=state.data.projects||[];
  const invalid=n.agentId&&!agent?`<option value="" selected disabled>${workflowRolesLoading()?'Loading role…':"Bound Role is unavailable. Select another"}</option>`:'';
  const available=workflowAgents(),owned=available.filter(x=>!generic&&x.projectId===projectId),shared=available.filter(x=>!generic&&x.projectId!==projectId);
  // Same-named roles from different LOOPs read alike in a <select>; name the owner when names collide.
  const colliding=agentsNeedingOwnerLabel(available),referenced=agentReferenceWorkflows();
  const ownerSuffix=x=>colliding.has(normalizeRoleName(x.name))?` · ${agentOwnerLabel(x,referenced)}`:'';
  const options=items=>items.map(x=>{const owner=projects.find(p=>p.id===x.projectId)?.name||x.projectId;return `<option value="${escapeHTML(x.id)}" ${x.id===n.agentId?'selected':''} data-i18n-skip>${escapeHTML(x.name)}${escapeHTML(ownerSuffix(x))}${!generic&&x.projectId!==projectId?`${' · From '}${escapeHTML(owner)}`:''}</option>`}).join('');
  const grouped=generic
    ?(available.length?`<optgroup label="General template roles · ${available.length}">${options(available)}</optgroup>`:'')
    :(owned.length?`<optgroup label="Project roles · ${owned.length}">${options(owned)}</optgroup>`:'')+(shared.length?`<optgroup label="Shared roles · ${shared.length}">${options(shared)}</optgroup>`:'');
  const opts=(invalid+grouped)||(generic?'<option value="">No roles bundled in this template yet</option>':'<option value="">No available roles in this project</option>');
  const hint=generic?"These Roles are bundled in the general template, independent of this project. Editing the brief only affects the platform template and applies to all projects on next run.":`${owned.length} in this project · ${shared.length} shared; private roles from other projects are hidden.`;
  if(!agent)return `<div class="fd-field"><label>Role for this step</label><select class="select" data-p="agentId">${opts}</select><p class="prop-hint">${hint}</p><p class="prop-hint">Choose an existing role first. The canvas orchestrates ordering and send-backs without altering the role's internal tasks.</p></div>`;
  const arts=effectiveNodeArtifacts(n,agent),gates=roleGates(agent);
  const duty=String(agent.description||'').trim(),taskHint=duty?(duty.length>48?`${duty.slice(0,48)}…`:duty):"No responsibilities yet. Add them in Roles";
  const source=(state.workflow?.tags||[]).find(tag=>tag.startsWith('generic-source:'))?.slice('generic-source:'.length);
  const template=(state.data.workflows||[]).find(w=>w.id===source&&catalogGeneric(w));
  const fromTemplate=generic||template?.nodes?.some(node=>node.agentId&&(node.agentId===agent.id||`${node.agentId}-${projectId}`===agent.id));
  const legacyTemplate=fromTemplate&&(agent.projectId||'')===(state.workflow?.projectId||'')&&agent.executorId==='codebuddy';
  const inheritsExecutor=!n.executorId&&(!agent.executorId||legacyTemplate)&&
    !String(agent.model||'').trim()&&!String(agent.effort||'').trim();
  const model=inheritsExecutor?"Owner's default":agent.model||exec?.model||exec?.name||"No model selected";
  return `<div class="fd-field"><label>Role for this step</label><select class="select" data-p="agentId">${opts}</select><p class="prop-hint">${hint}</p></div>
    <div class="fd-role"><div class="fd-role-h"><span class="fd-tile" style="--tint:${flowPalette.roleTint(agent.id)}">${escapeHTML(flowPalette.initial(agent.name))}</span><span class="fd-role-t"><b>${escapeHTML(agent.name)}</b><small>${escapeHTML(taskHint)}</small></span>${boundRoleLink(agent)}</div><div class="fd-stats"><div title="${escapeHTML(model)}"><b class="txt">${escapeHTML(model)}</b><small>Model</small></div><div><b>${arts.length}</b><small>Artifacts</small></div><div><b>${gates.length}</b><small>Gates</small></div><div><b>${agent.loop?.enabled?`${agent.loop.maxIterations||1} rounds`:"Single round"}</b><small>Loop</small></div></div></div>`;
}
function flowDrawerHead(n,kind,label){
  const agent=kind==='agent'?workflowAgent(n.agentId):null;
  const tile=agent?escapeHTML(flowPalette.initial(agent.name)):flowPalette.icon(FLOW_NODE_TYPES[kind].icon,16);
  const title=kind==='preview'?`<h3>${escapeHTML(n.name)}</h3>`:`<input class="fd-dh-name" data-p="name" value="${escapeHTML(n.name)}" maxlength="120" aria-label="Step name" spellcheck="false">`;
  return `<div class="fd-dh"><span class="fd-tile" style="--tint:${flowNodeTint(n)}">${tile}</span><div class="fd-dh-t">${title}<small title="${escapeHTML(n.id)}">${label} · ${escapeHTML(n.id)}</small></div><button type="button" class="fd-icon-btn danger" id="deletePropertyNode" aria-label="Delete step" data-tip="${kind==='preview'?"Remove preview step":'Delete Del'}">${flowPalette.icon('trash')}</button><button type="button" class="fd-icon-btn" id="closeNodeDrawer" aria-label="Close" data-tip="Close Esc">${flowPalette.icon('x')}</button></div>`;
}
function flowFold(id,title,sub,body,defaultOpen){
  const folds=state.flowFolds||(state.flowFolds={});
  const open=folds[id]===undefined?defaultOpen:folds[id];
  return `<details class="fd-sec fd-fold" data-fold="${id}" ${open?'open':''}><summary><span class="fd-sec-t">${title}</span>${sub?`<small>${sub}</small>`:''}<span class="fd-chev">${flowPalette.icon('chev',14)}</span></summary><div class="fd-sec-b">${body}</div></details>`;
}
function renderPreviewBuildProperties(host,n){
  const spa=state.workflow.preview?.spaFallback!==false;
  const refreshModels=loadExecutorModelCatalogs();
  const modelUser=state.currentUser?.id;
  host.innerHTML=`${flowDrawerHead(n,'preview',"System step · Frontend preview")}
    <div class="fd-db">
      <section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">Main configuration</span></div><div class="fd-sec-b">
        <p class="prop-hint">Builds each frontend repository's static site using the selected model. Archived on success so multi-repo builds can be opened per site in run details.</p>
        <div class="fd-field">
          <label for="previewNodeExecutor">Executor</label>
          <select class="select" id="previewNodeExecutor" aria-describedby="previewNodeExecutorStatus"></select>
          <p class="prop-hint" id="previewNodeExecutorStatus" hidden></p>
        </div>
        <div class="fd-field"><label for="previewNodeModel">Model</label><select class="select" id="previewNodeModel"></select></div>
        <label class="fd-check"><input type="checkbox" id="previewNodeSpa" ${spa?'checked':''}><span>SPA fallback (serve entry HTML when a route is not found)</span></label>
      </div></section>
    </div>
    <div class="fd-df"><span class="fd-df-hint">Connect from the "Success" outlet on the left to the next step; preview steps have no failure outlet</span></div>`;
  const executor=$('#previewNodeExecutor'),sel=$('#previewNodeModel');
  paintExecutorSelect(executor,workflowPreviewExecutor(state.workflow),flowReadOnly());
  const fill=()=>{
    const model=fillPreviewModelSelect(sel,workflowPreviewModel(state.workflow),executor.value);
    if(!sel.disabled&&model&&state.workflow.preview?.model===''){
      updatePreviewContract({model});
      renderCanvas();
    }
  };
  fill();
  refreshModels.then(()=>{
    if(!executor.isConnected||modelUser!==state.currentUser?.id)return;
    paintExecutorSelect(executor,workflowPreviewExecutor(state.workflow),flowReadOnly());
    fill();
  });
  executor.onchange=()=>{
    flowHistory.record();
    updatePreviewContract({executorId:executor.value,model:''});
    n.executorId=executor.value;
    fill();
    dirty();
    renderCanvas();
  };
  sel.onchange=()=>{flowHistory.record();updatePreviewContract({model:sel.value});dirty();renderCanvas();};
  const spaBox=$('#previewNodeSpa');
  if(spaBox)spaBox.onchange=()=>{flowHistory.record();updatePreviewContract({spaFallback:spaBox.checked});dirty();};
}
function flowHasConditionalAncestor(id,edges,seen=new Set()){
  if(seen.has(id))return false;
  seen.add(id);
  const byId=new Map((state.workflow?.nodes||[]).map(n=>[n.id,n]));
  return edges.some(e=>{
    if(e.target!==id)return false;
    const source=byId.get(e.source);
    return !!e.condition||source?.defaultTarget===e.target||flowHasConditionalAncestor(e.source,edges,seen);
  });
}
function flowRouteOptionAllowed(n,type){
  if(type==='route')return n.type==='agent'||((n.type==='script'||n.type==='command')&&n.executionScope!=='repositories');
  if(type==='artifact')return (n.type==='agent'||n.type==='script'||n.type==='command')&&n.executionScope!=='repositories';
  return true;
}
function clearedRoutingSummary(n,conditioned){
  const parts=[];
  if(conditioned.length)parts.push(`${conditioned.length} branch condition${conditioned.length===1?'':'s'}`);
  if(n.defaultTarget)parts.push('the default route');
  return parts.join(' and ');
}
function confirmRepositoryScopeSwitch(n,conditioned){
  const summary=clearedRoutingSummary(n,conditioned);
  return afConfirm({title:'Switch to every repository?',message:`Repository scripts can't route on labels or JSON artifacts. Switching clears ${summary}.`,danger:true,confirmText:'Clear and switch',cancelText:'Keep the current scope'});
}
function clearRoutingForRepositoryScope(n,conditioned){
  conditioned.forEach(edge=>{delete edge.condition});
  n.defaultTarget='';
  clearInvalidDefaultTargets(state.workflow);
}
function flowRoutingPane(n){
  const approval=n.type==='approval';
  const outgoing=approval?[]:(state.workflow.edges||[]).filter(e=>e.source===n.id);
  const incoming=(state.workflow.edges||[]).filter(e=>e.target===n.id);
  const hasRouting=outgoing.length>1||incoming.length>1||outgoing.some(e=>e.condition)||!!n.defaultTarget||
    (!!n.joinRule&&n.joinRule!=='all_success');
  if(!hasRouting)return '';
  const warning=incoming.length>1&&(!n.joinRule||n.joinRule==='all_success')&&flowHasConditionalAncestor(n.id,state.workflow.edges||[])?'<p class="prop-hint">This node joins conditional branches; the default rule skips this node if any upstream branch is skipped.</p>':'';
  const byId=new Map(state.workflow.nodes.map(x=>[x.id,x]));
  const options=outgoing.map(e=>`<option value="${escapeHTML(e.target)}" ${n.defaultTarget===e.target?'selected':''}>${escapeHTML(byId.get(e.target)?.name||e.target)}</option>`).join('');
  const rows=outgoing.map((e,edgeIndex)=>{
    const c=e.condition||{},isDefault=n.defaultTarget===e.target;
    const routeAllowed=flowRouteOptionAllowed(n,'route'),artifactAllowed=flowRouteOptionAllowed(n,'artifact');
    return `<div class="fd-field" data-route-edge="${escapeHTML(e.id)}" data-route-edge-index="${edgeIndex}"><label>→ ${escapeHTML(byId.get(e.target)?.name||e.target)}</label><select class="select" data-route-field="type" ${isDefault?'disabled':''}><option value="" ${!c.type?'selected':''}>Unconditional</option><option value="route" ${c.type==='route'?'selected':''} ${routeAllowed?'':'disabled'}>${`Route label${routeAllowed?'':' (Run-scoped Agent/script steps only)'}`}</option><option value="artifact" ${c.type==='artifact'?'selected':''} ${artifactAllowed?'':'disabled'}>${`JSON artifact field${artifactAllowed?'':' (Run-scoped Agent/script steps only)'}`}</option></select>${c.type==='route'?`<input class="input" data-route-field="values" value="${escapeHTML((c.values||[]).join(', '))}" placeholder="Comma-separated labels">`:''}${c.type==='artifact'?`<input class="input" data-route-field="artifact" value="${escapeHTML(c.artifact||'')}" placeholder="Declared artifact name"><input class="input" data-route-field="pointer" value="${escapeHTML(c.pointer||'')}" placeholder="JSON Pointer, e.g. /size"><input class="input" data-route-field="equals" value="${escapeHTML(JSON.stringify(c.equals===undefined?'':c.equals))}" placeholder='JSON value, e.g. "small"'>`:''}${isDefault?'<p class="prop-hint">Taken when no condition matches.</p>':''}</div>`;
  }).join('');
  return `<section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">Branching &amp; joining</span></div><div class="fd-sec-b"><div class="fd-field"><label>Join rule</label><select class="select" data-p="joinRule"><option value="" ${!n.joinRule||n.joinRule==='all_success'?'selected':''}>All upstream succeeded</option><option value="none_failed_min_one_success" ${n.joinRule==='none_failed_min_one_success'?'selected':''}>At least one succeeded (allow others skipped)</option></select>${warning}</div>${rows}${outgoing.length?`<div class="fd-field"><label>Default branch</label><select class="select" data-p="defaultTarget"><option value="">None</option>${options}</select><p class="prop-hint">Choose an unconditional edge as the default branch; the node fails if no branch matches and no default is set.</p></div>`:''}${n.type==='script'?`<p class="prop-hint">${'Scripts write routing JSON to the file in env var ORQESTRA_ROUTE_FILE, e.g. {"route":"small"}.'}</p>`:''}</div></section>`;
}
function renderProperties(){
  const host=$('#properties');if(!host)return;
  const n=state.workflow?.nodes.find(node=>node.id===state.selectedNode);
  if(!n){setFlowDrawer(false);return}
  const kind=flowNodeKind(n),ro=flowReadOnly();
  const same=host.dataset.node===n.id,scroll=same?host.querySelector('.fd-db')?.scrollTop||0:0;
  const active=same&&host.contains(document.activeElement)?document.activeElement:null;
  const focusKey=active?.dataset?.p||'',caret=focusKey&&typeof active.selectionStart==='number'?[active.selectionStart,active.selectionEnd]:null;
  if(kind==='preview')renderPreviewBuildProperties(host,n);
  else{
    ensureNodeDefaults(n);
    const sopChoices=sopWorkflowChoices(state.workflow.id);
    const sopSelect=n.type==='sop'?`<div class="fd-field"><label>LOOP to run</label><select class="select" data-p="sopWorkflowId"><option value="">Choose an existing LOOP</option>${sopChoices.map(w=>`<option value="${escapeHTML(w.id)}" ${w.id===n.sopWorkflowId?'selected':''} data-i18n-skip>${escapeHTML(w.name)}</option>`).join('')}</select><p class="prop-hint">${escapeHTML((sopChoices.find(w=>w.id===n.sopWorkflowId)||{}).description||"This LOOP runs as a sub-LOOP; its declared outputs pass to the next step.")}</p></div><div class="fd-field"><label>Artifacts passed to next step</label><p class="prop-hint">After the sub-LOOP succeeds, these files appear on this node for downstream steps. Leave blank to accept all outputs from the sub-LOOP.</p><div id="artifactContractRows">${artifactRowsHTML(n)}</div><button type="button" class="fd-btn ghost sm" id="addSOPHandoff">${flowPalette.icon('plus',13)}<span>Add downstream artifact</span></button></div>`:'';
    const scriptLines=(n.script||'').trim()?n.script.trim().split('\n').length:0;
    const scriptCountText=scriptLines?`${scriptLines} ${scriptLines===1?'line':'lines'} (${n.scriptLanguage==='python'?'Python':'Shell'})`:"Not configured (click to edit)";
    const scriptPreview=scriptLines?`<div class="script-snippet-preview" id="previewScriptNodeEditor" title="Click to edit in code editor"><code>${escapeHTML(n.script.slice(0, 120))}${n.script.length>120?'…':''}</code></div>`:'';
    const scriptPane=n.type==='script'?`<div class="fd-row2"><div class="fd-field"><label>Script language</label><select class="select" data-p="scriptLanguage"><option value="shell" ${n.scriptLanguage!=='python'?'selected':''}>Shell</option><option value="python" ${n.scriptLanguage==='python'?'selected':''}>Python</option></select></div><div class="fd-field"><label>Execution scope</label><select class="select" data-p="executionScope"><option value="run" ${n.executionScope!=='repositories'?'selected':''}>Run workspace</option><option value="repositories" ${n.executionScope==='repositories'?'selected':''}>Each repository</option></select></div></div><div class="fd-field"><label>Script content</label><button type="button" class="script-editor-launch-btn btn-open-code-editor" id="openScriptNodeEditor"><span>${flowPalette.icon('code',14)} Open code editor to write script</span><span class="script-btn-badge">${scriptCountText}</span></button>${scriptPreview}<p class="prop-hint">When running per repository, execution automatically enters each repository root without manual cd.</p></div>`:'';
    const approvalPane=n.type==='approval'?`<div class="fd-field"><label>What to confirm (optional)</label><textarea class="input" rows="4" data-p="taskPrompt" placeholder="e.g. Review the MR changes and test results, then approve for release">${escapeHTML(n.taskPrompt||'')}</textarea><p class="prop-hint">Approval steps pause under "Needs review" until approved; this note is shown to reviewers along with upstream and downstream context.</p></div><div class="fd-field"><label>Factory Gate Role</label><select class="select" data-p="gateRole"><option value="" ${!n.gateRole?'selected':''}>Auto-detect (Delivery Gate when no coding steps follow)</option><option value="delivery" ${n.gateRole==='delivery'?'selected':''}>Delivery Gate · Run Holdouts + Ship / Show / Ask routing</option><option value="manual" ${n.gateRole==='manual'?'selected':''}>Manual Gate · Always pause for human confirmation</option></select><p class="prop-hint">Mid-flow plan/spec gates auto-detect as manual so they are never auto-shipped.</p></div><label class="fd-check"><input type="checkbox" data-p="skipHoldout" ${n.skipHoldout?'checked':''}><span>Skip In-Platform Holdout verification on this gate</span></label><div class="fd-field"><label>${'Current connections'}</label>${flowGateConnectionList(flowGateConnections(n))}<p class="prop-hint">${'Connect the gate to the appropriate steps to control when they run.'}</p></div>`:'';
    const nodePromptPane=n.type==='agent'?flowFold('nodePrompt',"Step prompt","Extra instructions for this step",`<div class="fd-field"><label>${'Additional prompt for this step (optional)'}</label><textarea class="input" rows="4" data-p="nodePrompt" placeholder="${escapeHTML('Example: Only check login rate-limiting code and add boundary tests')}">${escapeHTML(n.nodePrompt||'')}</textarea><p class="prop-hint">${'Appended after the role prompt at runtime; the same role can use different instructions on different steps.'}</p></div>`,false):'';
    const scriptArtifacts=n.type==='script'?`<div class="fd-field"><label>Node artifact contract</label><div id="artifactContractRows">${artifactRowsHTML(n)}</div><button type="button" class="fd-btn ghost sm" id="addSOPHandoff">${flowPalette.icon('plus',13)}<span>Add artifact</span></button></div>`:'';
    const knowledgeBtn=n.type==='agent'?`<div class="fd-field"><button type="button" id="nodeKnowledgeRefs" class="fd-btn ghost sm">${flowPalette.icon('layers',13)}<span>Linked knowledge bases · ${(n.knowledgeRefs||[]).length}</span></button><p class="prop-hint">Select personal knowledge base connectors for this node to search (if the role enables "Connect my knowledge base", the union is used, with node-level sub-source scopes taking precedence). Citations are recorded in artifacts.</p></div>`:'';
    const main=`<section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">Main configuration</span></div><div class="fd-sec-b">${n.type==='agent'?agentBindCard(n)+knowledgeBtn:''}${sopSelect}${scriptPane}${approvalPane}${nodePromptPane}${scriptArtifacts}</div></section>`;
    const gates=n.type==='agent'?flowFold('gates',"Check order",`${effectiveNodeArtifacts(n,workflowAgent(n.agentId)).length} artifacts · ${roleGates(workflowAgent(n.agentId)).length} gates`,nodeGatePane(n),false):'';
    const wantReject=state.flowWantReject??(n.onFailure==='reject');
    const stale=n.rejectTo&&!flowRejectTargetOK(n.id,n.rejectTo)?state.workflow.nodes.find(x=>x.id===n.rejectTo):null;
    const targets=flowRejectTargets(n).map(x=>`<option value="${escapeHTML(x.id)}" ${x.id===n.rejectTo?'selected':''} data-i18n-skip>${escapeHTML(x.name)}</option>`).join('')+(stale?`<option value="${escapeHTML(stale.id)}" selected disabled data-i18n-skip>${escapeHTML(stale.name)}${' (not upstream, choose another)'}</option>`:'');
    const fail=`<section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">On failure</span></div><div class="fd-sec-b"><div class="fd-seg fd-seg-full" role="radiogroup" aria-label="On failure"><button type="button" role="radio" data-fail="fail" class="${wantReject?'':'active'}" aria-checked="${!wantReject}">${flowPalette.icon('stop',13)}<span>Stop here</span></button><button type="button" role="radio" data-fail="reject" class="${wantReject?'active':''}" aria-checked="${wantReject}">${flowPalette.icon('rotate',13)}<span>Send back to rework</span></button></div>${wantReject?`<div class="fd-field"><label>Send back to</label><select id="rejectTarget" class="select"><option value="">${flowRejectTargets(n).length?"Select an upstream step":"No upstream step to send work back to"}</option>${targets}</select><p class="prop-hint">Can only send back to an upstream step: resets the target step and its downstream steps before rerunning. You can also drag from the node's "Send back" outlet.</p></div>`:'<p class="prop-hint">Marks failed once retries are exhausted; you can manually pass this step on the run page to continue downstream.</p>'}</div></section>`;
    const metric=n.type==='sop'?'<p class="prop-hint">Sub-LOOP containers do not count toward stage duration; tag the metric stage on the actual execution steps inside the sub-LOOP.</p>':`<div class="fd-field"><label>Efficiency metric stage</label><select class="select" data-p="metricStage"><option value="" ${!n.metricStage?'selected':''}>Untagged (legacy inference)</option><option value="clarification" ${n.metricStage==='clarification'?'selected':''}>Clarification</option><option value="development" ${n.metricStage==='development'?'selected':''}>Development</option><option value="testing" ${n.metricStage==='testing'?'selected':''}>Testing</option><option value="none" ${n.metricStage==='none'?'selected':''}>Exclude from stage duration</option></select><p class="prop-hint">New runs freeze this tag when saved; historical runs are not rewritten.</p></div>`;
    const adv=flowFold('adv',"Advanced","Retry · Rework · Statistics",`<div class="fd-row2"><div class="fd-field"><label>Max attempts per round</label><input class="input" type="number" min="1" max="9" data-p="maxAttempts" value="${n.maxAttempts||1}"></div><div class="fd-field"><label>Max rework rounds</label><input class="input" type="number" min="1" max="20" data-p="maxReworks" value="${n.maxReworks||3}"></div></div><div class="fd-field"><label>Rework strategy</label><select class="select" data-p="retryStrategy"><option value="targeted_fix" ${n.retryStrategy!=='full_redo'?'selected':''}>Fix failed items only</option><option value="full_redo" ${n.retryStrategy==='full_redo'?'selected':''}>Redo entire step</option></select></div>${n.type==='script'?`<label class="fd-check"><input type="checkbox" data-p="runOnWorkspaceRebuild" ${n.runOnWorkspaceRebuild?'checked':''}><span>Run first on workspace rebuild (script must be idempotent)</span></label>`:''}${metric}`,false);
    host.innerHTML=`${flowDrawerHead(n,kind,FLOW_NODE_TYPES[kind].label)}<div class="fd-db">${main}${gates}${fail}${flowRoutingPane(n)}${adv}</div><div class="fd-df"><span class="fd-df-hint"><kbd>F2</kbd> Rename · <kbd>⌘D</kbd> Duplicate · <kbd>Del</kbd> Delete · <kbd>⌘Z</kbd> Undo</span></div>`;
    bindNodeProperties(host,n);
    host.querySelector('#nodeKnowledgeRefs')?.addEventListener('click',()=>window.editKnowledgeRefs(state.workflow.projectId||state.projectFilter,n.knowledgeRefs||[],refs=>{
      if(flowReadOnly() || !state.workflow?.nodes.includes(n))throw new Error("The LOOP version changed. Select the knowledge source again.");
      flowHistory.record();n.knowledgeRefs=refs;dirty();renderProperties();
    }));
  }
  host.querySelector('#closeNodeDrawer')?.addEventListener('click',closeNodeDrawer);
  const del=host.querySelector('#deletePropertyNode');if(del)del.onclick=()=>removeNode(n.id);
  host.querySelectorAll('[data-fold]').forEach(d=>d.addEventListener('toggle',()=>{(state.flowFolds||(state.flowFolds={}))[d.dataset.fold]=d.open}));
  if(ro)host.querySelectorAll('.fd-db input,.fd-db select,.fd-db textarea,.fd-db button:not(#openBoundAgent):not(#openBoundAgentValidation),.fd-dh-name,#deletePropertyNode').forEach(el=>el.disabled=true);
  flowPalette.paint(host);
  const body=host.querySelector('.fd-db');if(body&&scroll)body.scrollTop=scroll;
  const refocus=focusKey&&host.querySelector(`[data-p="${focusKey}"]`);
  if(refocus){refocus.focus({preventScroll:true});if(caret)try{refocus.setSelectionRange(caret[0],caret[1])}catch{}}
  setFlowDrawer(true,n.id);
}
function bindNodeProperties(host,n){
  host.querySelectorAll('[data-route-edge]').forEach(row=>{
    const edge=state.workflow.edges.filter(e=>e.source===n.id)[Number(row.dataset.routeEdgeIndex)];if(!edge)return;
    row.querySelectorAll('[data-route-field]').forEach(el=>el.onchange=()=>{
      const key=el.dataset.routeField;flowHistory.record();
      if(key==='type'){
        if(el.value==='route'&&!flowRouteOptionAllowed(n,'route')){toast("A sub-SOP or repository script can't use route labels");renderProperties();return}
        if(el.value==='artifact'&&!flowRouteOptionAllowed(n,'artifact')){toast("A sub-SOP or repository script can't route on a JSON artifact");renderProperties();return}
        edge.condition=el.value?{type:el.value,...(el.value==='route'?{values:[]}:{artifact:'',pointer:'',equals:''})}:undefined;clearInvalidDefaultTargets(state.workflow);renderProperties()
      }
      else if(key==='values')edge.condition.values=el.value.split(',').map(x=>x.trim()).filter(Boolean);
      else if(key==='equals'){try{edge.condition.equals=JSON.parse(el.value)}catch{toast("The comparison value must be valid JSON, for example \"small\"");return}}
      else edge.condition[key]=el.value;
      dirty();renderCanvas();
    });
  });
  host.querySelectorAll('[data-p]').forEach(el=>el.oninput=async()=>{
    const key=el.dataset.p;
    // A repository-scoped script cannot select a branch, so keeping the old
    // conditions would only fail at save time. Offer to clear them instead of
    // leaving a greyed-out option next to a condition nothing can evaluate.
    if(key==='executionScope'&&el.value==='repositories'){
      const conditioned=(state.workflow.edges||[]).filter(edge=>edge.source===n.id&&edge.condition);
      if(conditioned.length||n.defaultTarget){
        if(!await confirmRepositoryScopeSwitch(n,conditioned)){renderProperties();return}
        flowHistory.record({merge:`p:${n.id}:${key}`});
        clearRoutingForRepositoryScope(n,conditioned);
        n[key]=el.value;
        toast("Cleared this step's branch conditions: repository scripts can't route");
        dirty();renderProperties();renderCanvas();return;
      }
    }
    if(key!=='sopWorkflowId')flowHistory.record({merge:`p:${n.id}:${key}`});
    n[key]=el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value;
    if(key==='defaultTarget'){
      if(n.defaultTarget){const edge=state.workflow.edges.find(e=>e.source===n.id&&e.target===n.defaultTarget);if(edge)delete edge.condition}
      clearInvalidDefaultTargets(state.workflow);
    }
    dirty();
    if(['agentId','executionScope','defaultTarget','joinRule'].includes(key))renderProperties();
    renderCanvas();
  });
  const sopSel=host.querySelector('[data-p="sopWorkflowId"]');
  const renderedSOPId=n.sopWorkflowId;
  if(sopSel)sopSel.onchange=()=>{
    flowHistory.record();
    const choices=sopWorkflowChoices(state.workflow.id);
    const prev=choices.find(w=>w.id===renderedSOPId);
    const artifactKey=list=>JSON.stringify((list||[]).map(a=>[a.name||'',a.path||'']));
    n.sopWorkflowId=sopSel.value;
    const wf=choices.find(w=>w.id===n.sopWorkflowId);
    if(wf&&(!(n.artifactOutputs||[]).length||(prev&&artifactKey(n.artifactOutputs)===artifactKey(sopDeclaredArtifacts(prev)))))n.artifactOutputs=sopDeclaredArtifacts(wf);
    if(wf&&(!n.name||n.name==='LOOP step'||n.name==='Sub-LOOP'||n.name===prev?.name))n.name=wf.name;
    dirty();renderProperties();renderCanvas();
  };
  host.querySelector('#addSOPHandoff')?.addEventListener('click',()=>{flowHistory.record();n.artifactOutputs=n.artifactOutputs||[];n.artifactOutputs.push({name:'',path:'',mediaType:'text/markdown',required:true});renderProperties();dirty()});
  if(['sop','script'].includes(n.type))bindArtifactRows(host,n);
  const openBound=$('#openBoundAgent');if(openBound)openBound.onclick=()=>{const agent=workflowAgent(n.agentId);if(!agent)return;if(!catalogGeneric(state.workflow))switchView('agents');openAgentWizard(agent,2)};
  const openBoundValidation=$('#openBoundAgentValidation');if(openBoundValidation)openBoundValidation.onclick=()=>{const agent=workflowAgent(n.agentId);if(!agent)return;if(!catalogGeneric(state.workflow))switchView('agents');openAgentWizard(agent,3)};

  host.querySelectorAll('[data-fail]').forEach(b=>b.onclick=()=>{
    if(b.dataset.fail==='fail'){state.flowWantReject=false;if(!setRejectTo(n.id,'')&&n.onFailure==='reject'){n.onFailure='fail';dirty()}renderProperties();return}
    state.flowWantReject=true;renderProperties();host.querySelector('#rejectTarget')?.focus();
  });
  const reject=$('#rejectTarget');if(reject)reject.onchange=e=>{state.flowWantReject=null;setRejectTo(n.id,e.target.value)};
  const openScriptBtn=$('#openScriptNodeEditor');
  const previewScriptBtn=$('#previewScriptNodeEditor');
  const triggerScriptEditor=()=>{
    const lang=n.scriptLanguage==='python'?'python':'shell';
    openCodeEditorModal({
      title:`Step script · ${n.name||"Script step"}`,
      subtitle:`Node execution script (${lang==='python'?'Python 3':'Shell'})`,
      language:lang,
      value:n.script||'',
      onSave:(newVal, newLang)=>{
        flowHistory.record();
        n.script=newVal;
        if(newLang==='python'||newLang==='shell')n.scriptLanguage=newLang;
        renderProperties();renderCanvas();
        dirty();
      }
    });
  };
  if(openScriptBtn) openScriptBtn.onclick=triggerScriptEditor;
  if(previewScriptBtn) previewScriptBtn.onclick=triggerScriptEditor;
}
function dirty(){
  state.workflowDirty=true;renderFlowHeader();flowViewport.renderMinimap();
  if($('#flowCheckPanel')?.hidden===false)setFlowView('check');
}
function markWorkflowClean(){state.workflowDirty=false;state.workflowSaved=clone(state.workflow);renderFlowHeader();rememberOpenWorkflow()}
async function discardWorkflow(){
  if(!state.workflowDirty||!state.workflowSaved)return;
  if(!(await afConfirm({title:"Discard changes",message:"Discard unsaved changes and revert to last save?",danger:true,confirmText:"Discard changes"})))return;
  state.workflow=clone(state.workflowSaved);state.selectedNode=null;state.connectFrom=null;state.connectCursor=null;state.renamingNode=null;markWorkflowClean();flowHistory.clear();renderAll();toast("Changes discarded");
}
async function saveWorkflow(){
  if(catalogGeneric(state.workflow)&&!isPlatformAdmin()){toast(flowReadOnlyReason());throw new Error('generic LOOP is read-only')}
  if(catalogForeign(state.workflow?.projectId)){toast(flowReadOnlyReason());throw new Error('shared LOOP is read-only')}
  if(state.workflow?.status==='archived'){toast(flowReadOnlyReason());throw new Error('archived LOOP is read-only')}
  if(!issueProjectWritable(state.workflow?.projectId)){
    const message=flowReadOnlyReason();
    toast(message);
    throw new Error(message);
  }
  if(state.workflow?.preview?.enabled&&workflowPreviewExecutor(state.workflow)&&state.workflow.preview.model===''){
    const workflow=state.workflow;
    await loadExecutorModelCatalogs();
    if(state.workflow!==workflow)throw new Error("The LOOP changed. Save again.");
    const executorId=workflowPreviewExecutor(workflow);
    if(executorConfigured(executorId)&&!workflow.preview.model){
      const model=defaultPreviewModel(executorId);
      if(!model){
        const message="Select a model to build the static site";
        toast(message);
        throw new Error(message);
      }
      workflow.preview.model=model;
    }
  }
  const arranged=typeof arrangeBeforeCommit==='function'&&arrangeBeforeCommit();
  try{const saved=await api('/api/workflows',{method:'PUT',body:JSON.stringify(state.workflow)});state.workflow=clone(saved);const i=state.data.workflows.findIndex(w=>w.id===saved.id);if(i>=0)state.data.workflows[i]=clone(saved);else state.data.workflows.unshift(clone(saved));markWorkflowClean();renderWorkflowMeta();renderSOPCatalog();renderCanvas();renderProperties();toast('LOOP draft saved');return saved}catch(e){if(arranged&&typeof dirty==='function')dirty();if(e.message.includes('revision conflict')){if(state.workflow?.id)void syncWorkflowFromServer(state.workflow.id,{applyIfClean:false});toast("Save conflict: someone else updated this LOOP. Reselect and merge")}else toast(e.message);throw e}}
function sopSandboxChoices(){
  return (state.data.sandboxes||[]).filter(s=>s.id&&catalogVisible(s.projectId,s.shared));
}
function sopSandboxOptions(choices=sopSandboxChoices()){
  return [{id:SOP_AUTO_SANDBOX,name:sopAutoSandboxLabel()},...choices];
}
function sopSandboxOptionsHTML(options){
  return options.map(s=>`<option value="${escapeHTML(s.id)}" data-i18n-skip>${escapeHTML(sopSandboxLabel(s))}${catalogForeign(s.projectId)?' · Shared':''}</option>`).join('');
}
function defaultSOPSandbox(choices=sopSandboxChoices(),preferredId){
  return choices.find(s=>s.id===preferredId)||choices.find(s=>catalogOwned(s.projectId))||choices[0];
}
function syncSOPSandboxSelection(){
  const select=$('#sopCreateSandbox'),template=(state.data.workflows||[]).find(w=>w.id===state.sopTemplate);
  const choices=sopSandboxChoices(),sameSource=select.dataset.source===state.sopTemplate&&select.dataset.project===state.projectFilter;
  const options=choices.length?sopSandboxOptions(choices):[];
  const missingTemplateSandbox=!template?.autoSelectSandbox&&template?.sandboxProfileId&&!catalogGeneric(template)&&!choices.some(s=>s.id===template.sandboxProfileId);
  let selected;
  if(sameSource||template?.autoSelectSandbox)selected=options.find(s=>s.id===(sameSource?select.value:SOP_AUTO_SANDBOX));
  else if(!missingTemplateSandbox)selected=defaultSOPSandbox(choices,template?.sandboxProfileId);
  select.innerHTML=`<option value="">${escapeHTML('Select a sandbox')}</option>`+sopSandboxOptionsHTML(options);
  select.value=selected?.id||'';
  select.dataset.source=state.sopTemplate;select.dataset.project=state.projectFilter;
  select.disabled=!choices.length;
  select.onchange=()=>syncSOPSandboxSelection();
  $('#sopFinish').disabled=!selected;
  $('#sopSandboxHint').textContent=!choices.length
    ?'No sandbox is available for this project. Configure one or ask an administrator to share one, then refresh sandboxes.'
    :!selected&&missingTemplateSandbox?'The template sandbox is unavailable. Select a replacement sandbox.'
    :!selected?'Select a sandbox.'
    :selected.id===SOP_AUTO_SANDBOX?'Choose a sandbox for the project and task at run time.'
    :'Choose the execution environment for this LOOP. You can change it in LOOP settings later.';
}
async function refreshSOPSandboxes(){
  const button=$('#sopRefreshSandboxes');button.disabled=true;
  try{
    state.data.sandboxes=await api('/api/sandboxes');
    // Empty installations can acquire a first sandbox without losing form input.
    const select=$('#sopCreateSandbox');
    if(!select.value)delete select.dataset.source;
    syncSOPSandboxSelection();
  }catch(err){toast(err.message)}finally{button.disabled=false}
}
function newWorkflow(){
  const sandbox=defaultSOPSandbox();
  if(!sandbox)return openSOPWizard();
  state.workflow={id:uid('sop'),name:"Untitled LOOP",version:1,revision:0,status:'draft',projectId:state.projectFilter||'',shared:false,owner:'',tags:[],description:'',sandboxProfileId:sandbox.id,nodes:[],edges:[]};state.selectedNode=null;rememberOpenWorkflow();renderAll();dirty();
}
function openSOPWizard(){
  if(!issueProjectWritable(state.projectFilter))return toast('Read-only access to this project');
  const f=$('#sopCreateForm');f.reset();delete $('#sopCreateSandbox').dataset.source;
  const importFromChat=$('#sopImportFromChat');
  importFromChat.textContent='Import a SOP from a conversation';
  $('#sopImportFromChatHint').textContent='Open a project conversation and select “Save as workflow draft” next to the SOP attachment.';
  importFromChat.onclick=async()=>{
    if(['name','owner','description','tags'].some(field=>f.elements[field]?.value.trim())&&!await afConfirm({
      message:'Searching conversations will discard the information entered in this wizard.',
      confirmText:'Search conversations',
    }))return;
    $('#sopCreateModal').classList.remove('open');
    openNativeChatSearch();
  };
  $('#sopRefreshSandboxes').onclick=refreshSOPSandboxes;
  const generic=(state.data.workflows||[]).filter(w=>catalogGeneric(w));
  const recommended=(state.data.workflows||[]).filter(w=>!catalogGeneric(w)&&w.status!=='archived'&&['issue-fix-production','requirement-development-production'].includes(w.id));
  const fallback=(state.data.workflows||[]).find(w=>!catalogGeneric(w)&&w.status==='published');
  const choices=[...generic,...recommended,...(fallback&&!recommended.some(w=>w.id===fallback.id)?[fallback]:[])];
  state.sopTemplate=choices[0]?.id||'blank';
  $('#sopTemplateChoices').innerHTML=choices.map((w,index)=>`<label class="template-choice ${index===0?'active':''}">
    <input type="radio" name="template" value="${escapeHTML(w.id)}" ${index===0?'checked':''}>
    <span class="template-icon">${catalogGeneric(w)?'G':w.id.includes('issue')?'F':w.id.includes('requirement')?'R':'▤'}</span>
    <div>
      <b ${catalogGeneric(w)?'data-i18n-data':'data-i18n-skip'}>${escapeHTML(w.name)}</b>
      <p ${catalogGeneric(w)?'data-i18n-data':'data-i18n-skip'}>${escapeHTML(w.description||'Copy the production template')}</p>
      <small>${catalogGeneric(w)?'General · Available to all projects · ':''}${'Recommended'} · ${sopWizardStepCount(w.nodes?.length||0)}</small>
    </div>
  </label>`).join('')+`<label class="template-choice ${choices.length?'':'active'}"><input type="radio" name="template" value="blank" ${choices.length?'':'checked'}><span class="template-icon blank">+</span><div><b>Start from scratch</b><p>Best only for fully custom workflows</p><small>Advanced · 0 nodes</small></div></label>`;
  $('#sopTemplateChoices').querySelectorAll('input').forEach(input=>input.onchange=()=>{$$('#sopTemplateChoices .template-choice').forEach(x=>x.classList.toggle('active',x.contains(input)));state.sopTemplate=input.value;syncSOPSandboxSelection()});
  setSOPWizardStep(1);$('#sopCreateModal').classList.add('open');setTimeout(()=>f.elements.name.focus(),0)}
function setSOPWizardStep(step){
  const f=$('#sopCreateForm');
  syncSOPSandboxSelection();
  if(step>1&&state.sopWizardStep===1&&!f.elements.name.value.trim())return toast("Give the LOOP a name your team will recognize");
  state.sopWizardStep=Math.max(1,Math.min(3,step));
  f.querySelectorAll('.wizard-pane').forEach(p=>p.classList.toggle('active',Number(p.dataset.step)===state.sopWizardStep));
  f.querySelectorAll('[data-step-target]').forEach(b=>b.classList.toggle('active',Number(b.dataset.stepTarget)<=state.sopWizardStep));
  $('#sopPrev').disabled=state.sopWizardStep===1;
  $('#sopNext').hidden=state.sopWizardStep===3;
  $('#sopNext').textContent=state.sopWizardStep===1?"Choose LOOP template":"Review summary";
  $('#sopFinish').hidden=state.sopWizardStep===1;
  $('#sopFinish').textContent=state.sopWizardStep===2?"Use this template":"Create and open designer";
  $('#sopStepHint').textContent=state.sopWizardStep===1?"Fill in the basics to get started":state.sopWizardStep===2?"Pick the closest template; you can change it later":"Opens the visual designer after confirming";
  if(state.sopWizardStep!==3)return;
  const template=state.data.workflows.find(w=>w.id===state.sopTemplate);
  const sandbox=sopSandboxOptions().find(s=>s.id===f.elements.sandboxProfileId.value);
  const templateName=catalogGeneric(template)?window.lfTranslateExact?.(template.name)??template.name:template?.name;
  const source=template
    ?`Based on “${templateName}”`
    :'Blank LOOP';
  const dependencyCount=template?.edges?.length||0;
  const dependencies=`${dependencyCount} ${dependencyCount===1?'dependency':'dependencies'}`;
  $('#sopCreateSummary').innerHTML=`
    <div><span>LOOP name</span><b data-i18n-skip>${escapeHTML(f.elements.name.value)}</b></div>
    <div><span>Owner</span><b data-i18n-skip>${escapeHTML(f.elements.owner.value||'Not specified')}</b></div>
    <div><span>Creation method</span><b data-i18n-skip>${escapeHTML(source)}</b></div>
    <div><span>${'Run sandbox'}</span><b data-i18n-skip>${escapeHTML(sopSandboxLabel(sandbox)||'Not selected')}</b></div>
    <div><span>Initial structure</span><b>${sopWizardStepCount(template?.nodes?.length||0)} · ${dependencies}</b></div>`;
}
async function createSOPFromWizard(e){
  e.preventDefault();
  const f=e.currentTarget,template=(state.data.workflows||[]).find(w=>w.id===state.sopTemplate);
  const name=f.elements.name.value.trim(),description=f.elements.description.value.trim(),owner=f.elements.owner.value.trim(),tags=f.elements.tags.value.split(',').map(x=>x.trim()).filter(Boolean);
  const sandboxId=f.elements.sandboxProfileId.value;
  if(!sopSandboxOptions().some(s=>s.id===sandboxId)){
    syncSOPSandboxSelection();
    return toast($('#sopSandboxHint').textContent);
  }
  try{
    let saved;
    if(catalogGeneric(template)){
      // A generic template brings its own roles, so it must be adopted through
      // the clone endpoint instead of being written as a bare workflow.
      if(!state.projectFilter)return toast("Select a project at the top first");
      const request={id:uid('sop'),name,owner,projectId:state.projectFilter};
      setSOPSandboxChoice(request,sandboxId);
      saved=await api(`/api/workflows/${encodeURIComponent(template.id)}/clone`,{method:'POST',body:JSON.stringify(request)});
      if(description||owner||tags.length){
        const inherited=(saved.tags||[]).filter(tag=>tag.startsWith('generic-source:'));
        saved=await api('/api/workflows',{method:'PUT',body:JSON.stringify({...saved,name,description:description||saved.description,owner:owner||saved.owner,tags:tags.length?[...tags,...inherited]:saved.tags})});
      }
    }else{
      const workflow=template?clone(template):{nodes:[],edges:[]};
      Object.assign(workflow,{id:uid('sop'),name,description,owner,tags,status:'draft',version:1,revision:0,projectId:state.projectFilter||'',shared:false});
      setSOPSandboxChoice(workflow,sandboxId);
      delete workflow.createdAt;delete workflow.updatedAt;
      saved=await api('/api/workflows',{method:'PUT',body:JSON.stringify(workflow)});
    }
    const generic=catalogGeneric(template);
    if(generic)prepareWorkflowCopy(saved,true);
    else state.data.workflows.unshift(saved);
    state.workflow=clone(saved);state.selectedNode=null;markWorkflowClean();
    $('#sopCreateModal').classList.remove('open');renderAll();switchView('flow');
    if(generic)notifyWorkflowCopy(await reloadCopiedWorkflowRoles(saved),saved);
    else toast('LOOP draft created; continue designing steps','ok');
  }catch(err){
    toast(/sandbox profile.*not found/i.test(err.message)
      ?'The selected sandbox is no longer available. Refresh sandboxes and select another one.'
      :err.message);
  }}
async function cloneWorkflow(id){
  const src=id?(state.data.workflows||[]).find(w=>w.id===id):state.workflow;
  if(!src?.id)return toast("Select a LOOP first");
  const projectId=state.projectFilter;
  if(!projectId)return toast('Select the destination project at the top of the page first');
  if(!issueProjectWritable(projectId))return toast('Read-only access to this project');
  const project=(state.data.projects||[]).find(item=>item.id===projectId);
  const destination=project?.name||projectId;
  const name=await afPrompt({
    title:'Copy LOOP',
    message:`This creates an independently editable copy visible to the “${destination}” project. Enter a name for the copy.`,
    messageData:true,
    defaultValue:`${src.name} - ${'copy'}`
  });
  if(!name)return;
  const owner=await afPrompt({title:'LOOP maintainer',message:'Enter a maintainer (optional)',defaultValue:src.owner||''});
  if(owner===null)return;
  try{
    const copied=await api(`/api/workflows/${encodeURIComponent(src.id)}/clone`,{method:'POST',body:JSON.stringify({id:uid('sop'),name,owner:owner||'',projectId})});
    prepareWorkflowCopy(copied,catalogGeneric(src));
    state.workflow=clone(copied);state.selectedNode=null;state.sopScope='project';markWorkflowClean();renderAll();
    switchView('flow');
    notifyWorkflowCopy(await reloadCopiedWorkflowRoles(copied),copied);
  }catch(e){toast(e.message)}
}

async function deleteWorkflow(id){
  const w=(state.data.workflows||[]).find(x=>x.id===id);
  if(!w)return toast('LOOP does not exist or has been deleted');
  if(!await afConfirm({title:"Confirm LOOP deletion",message:`Delete LOOP "${w.name}"? This cannot be undone. Existing run records are kept, but the workflow definition will be removed.`,confirmText:"Delete",isDanger:true}))return;
  try{
    await api(`/api/workflows/${encodeURIComponent(id)}`,{method:'DELETE'});
    state.data.workflows=state.data.workflows.filter(x=>x.id!==id);
    if(state.workflow?.id===id){state.workflow=null;state.selectedNode=null;markWorkflowClean()}
    renderSOPCatalog();renderWorkflowMeta();
    toast('LOOP deleted')
  }catch(e){toast(e.message||"Delete failed")}}
async function publishWorkflow(){
  if(workflowPublishing||!workflowNeedsPublish())return;
  if(flowReadOnly())return toast(flowReadOnlyReason());
  workflowPublishing=true;renderFlowHeader();
  let arranged=false;
  const id=state.workflow.id;
  try{
    arranged=typeof arrangeBeforeCommit==='function'&&arrangeBeforeCommit();
    if(state.workflowDirty||!state.workflow.revision||arranged)await saveWorkflow();
    const published=await api(`/api/workflows/${encodeURIComponent(id)}/publish`,{method:'POST',body:'{}'});
    const i=state.data.workflows.findIndex(w=>w.id===published.id);if(i>=0)state.data.workflows[i]=clone(published);
    if(state.workflow?.id===id){state.workflow=clone(published);markWorkflowClean();renderWorkflowMeta();renderCanvas()}
    renderSOPCatalog();toast(`Published v${published.version}`);
  }catch(e){if(arranged&&state.workflow?.id===id&&!state.workflowDirty&&typeof dirty==='function')dirty();if(!e.message.includes('revision conflict'))toast(e.message)}
  finally{workflowPublishing=false;renderFlowHeader()}
}
