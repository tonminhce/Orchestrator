function renderAgentsLegacy(){
  const list=$('#agentList');list.innerHTML=state.data.agents.map(a=>`<div class="agent-card ${state.selectedAgent===a.id?'active':''}" data-id="${a.id}"><div class="agent-card-top"><h3>${escapeHTML(a.name)}</h3><span class="pill">v${a.version}</span></div><p>${escapeHTML(a.description||"No description")}</p><div class="chips"><span class="chip">${a.rules?.length||0} rules</span><span class="chip">${a.skills?.length||0} skills</span><span class="chip">${a.mcpServers?.length||0} MCP</span></div></div>`).join('');
  list.querySelectorAll('.agent-card').forEach(el=>el.onclick=()=>selectAgent(state.data.agents.find(a=>a.id===el.dataset.id)));
  if(!state.selectedAgent&&state.data.agents[0])selectAgent(state.data.agents[0],false);
}
function agentDisplayName(agent){
  const platformOwned=!agent.projectId||agent.projectId==='platform';
  return platformOwned&&agent.id==='baseline-align-resolver'&&agent.name==="Baseline alignment agent"
    ?'Baseline alignment agent':agent.name;
}
function renderAgents(){
  const list=$('#agentList');if(!list)return;renderCatalogScopes();
  const query=($('#agentSearch')?.value||'').trim().toLowerCase(),agents=scopedAgents().filter(a=>!query||`${a.name} ${agentDisplayName(a)} ${a.id} ${a.description} ${(a.rules||[]).join(' ')} ${(a.skills||[]).join(' ')}`.toLowerCase().includes(query));
  const used=new Map();(state.data.workflows||[]).forEach(w=>(w.nodes||[]).forEach(n=>{if(n.agentId)used.set(n.agentId,(used.get(n.agentId)||0)+1)}));
  const referenced=agentReferenceWorkflows(),colliding=agentsNeedingOwnerLabel(agents);
  const usageLine=(a,uses)=>{
    const owners=referenced.get(a.id)||[];
    if(!uses)return '';
    const names=owners.slice(0,2).map(w=>w.name||w.id);
    if(owners.length>2)names.push(`+${owners.length-2}`);
    return `<em title="${escapeHTML(owners.map(w=>w.name||w.id).join(', '))}">${escapeHTML(names.join(', '))}</em>`;
  };
  $('#agentCatalogStats').innerHTML=`<span><b>${agents.length}</b> ${state.agentScope==='shared'?(agents.length===1?'shared role':'shared roles'):(agents.length===1?'project role':'project roles')}</span><span><b>${agents.reduce((n,a)=>n+(a.skills?.length||0),0)}</b> skill bindings</span><span><b>${agents.reduce((n,a)=>n+(a.mcpServers?.length||0),0)}</b> MCP connections</span>`;
  const sharing=state.agentScope==='shared';
  const empty=sharing?'No roles have been shared with this project.':'This project has no roles yet.';
  const firstRole=sharing?'Shared roles appear here and can be copied into this project.':'Give the role a responsibility such as reviewing code, then select its executor and model. Once saved, assign it to an Agent node in the LOOP designer or mention it with @ in a project chat.';
  closeAgentRowMenu();
  state.agentUsage=used;
  const rows=agents.map(a=>{const exec=(state.data.executors||[]).find(x=>x.id===a.executorId);const model=a.model||exec?.model||exec?.name||'';const uses=used.get(a.id)||0;return`<div class="agent-row" role="button" tabindex="0" data-agent-id="${escapeHTML(a.id)}" title="${escapeHTML(`${a.id} · v${a.version||1}`)}"><div class="agent-row-who"><div><b data-i18n-skip>${escapeHTML(agentDisplayName(a))}</b>${agentRowTag(a)}${agentOwnerTag(a,colliding,referenced)}<small${a.description?' data-i18n-skip':''}>${escapeHTML(a.description||"No description")}</small></div></div><div class="agent-row-model${model?'':' none'}">${escapeHTML(model||"No model selected")}</div><div class="agent-row-config agent-col-config">${agentConfigSummary(a)}</div><div class="agent-row-uses agent-col-uses${uses?'':' zero'}">${uses?`${uses} ${uses===1?'node':'nodes'}${usageLine(a,uses)}`:"Unused"}</div><div class="agent-row-more"><button type="button" class="agent-more-btn" data-agent-more="${escapeHTML(a.id)}" aria-label="More actions" aria-haspopup="menu" aria-expanded="false"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button></div></div>`}).join('');
  const head='<div class="agent-row agent-row-head" aria-hidden="true"><div>Role</div><div>Model</div><div class="agent-col-config">Config</div><div class="agent-col-uses">References</div><div></div></div>';
  const noMatch=query&&scopedAgents().length;
  const emptyAction=noMatch
    ? ['clear','Clear search']
    : sharing?['project','View project roles']:['shared','Browse shared roles'];
  list.innerHTML=rows?head+rows:`<div class="catalog-empty"><b data-i18n-data>${noMatch?'No matching roles':empty}</b>${noMatch?'':`<p data-i18n-data>${firstRole}</p>`}<button type="button" class="button ghost small catalog-empty-action" data-agent-empty-action="${emptyAction[0]}" data-i18n-data>${emptyAction[1]}</button></div>`;
  const emptyButton=list.querySelector('[data-agent-empty-action]');
  if(emptyButton)emptyButton.onclick=()=>{
    const search=$('#agentSearch');
    if(search)search.value='';
    if(emptyButton.dataset.agentEmptyAction==='clear'){renderAgents();search?.focus();return}
    $('#agentsView [data-scope-for="agent"] [data-scope="'+emptyButton.dataset.agentEmptyAction+'"]')?.click();
    $('#agentsView [data-scope-for="agent"] .active')?.focus();
  };
  list.querySelectorAll('[data-agent-more]').forEach(btn=>btn.onclick=e=>{e.stopPropagation();openAgentRowMenu(btn,state.data.agents.find(a=>a.id===btn.dataset.agentMore))});
  list.querySelectorAll('.agent-row[data-agent-id]').forEach(row=>{
    const open=()=>openAgentWizard(state.data.agents.find(a=>a.id===row.dataset.agentId));
    row.onclick=open;
    row.onkeydown=e=>{if(e.target===row&&(e.key==='Enter'||e.key===' ')){e.preventDefault();open()}};
  });
  syncTabIndicator($('#agentsView [data-scope-for="agent"]'));
}
function agentRowTag(a){
  if(catalogOwned(a.projectId))return a.shared?'<span class="agent-row-tag shared">Shared</span>':'';
  return `<span class="agent-row-tag">${!a.projectId?"Platform":`From ${escapeHTML((state.data.projects||[]).find(p=>p.id===a.projectId)?.name||a.projectId)}`}</span>`;
}
// Only same-named roles need an owner label; the References column already names the
// LOOPs that use a role, so this badge is reserved for the unreferenced case.
function agentOwnerTag(a,colliding,referenced){
  if(!a||!colliding||!colliding.has(normalizeRoleName(a.name)))return '';
  const owners=(referenced||agentReferenceWorkflows()).get(a.id)||[];
  if(owners.length)return '';
  return '<span class="agent-row-tag agent-owner-tag">Not referenced by any LOOP</span>';
}
function agentConfigSummary(a){
  const parts=[];
  if(a?.loop?.enabled)parts.push(`<span class="loop">${a.loop.maxIterations||1}-round Loop</span>`);
  [[a?.artifactOutputs?.length,"Artifacts"],[a?.verification?.length,"Gate"],[a?.rules?.length,"Rules"],[a?.skills?.length,"Skills"],[a?.mcpServers?.length,'MCP'],[a?.hooks?.length,'Hook']].forEach(([n,label])=>{if(n)parts.push(`${n} ${label}`)});
  return parts.length?parts.join(' · '):'<span class="empty">Not configured</span>';
}
function agentDeleteBlockReason(a){
  if(a.shared)return "Shared Roles can't be deleted. Unshare it first";
  if(state.agentUsage?.get(a.id)){const owners=(agentReferenceWorkflows().get(a.id)||[]).map(w=>w.name||w.id);return `Role is still referenced by LOOPs. Remove references first${owners.length?` (${owners.slice(0,2).join(', ')}${owners.length>2?` and ${owners.length} LOOPs`:''})`:''}`}
  return '';
}
function openAgentRowMenu(btn,a){
  const menu=$('#agentRowMenu');if(!menu||!a)return;
  const wasOpen=state.agentMenuFor===a.id&&!menu.hidden;
  closeAgentRowMenu();
  if(wasOpen)return;
  const id=escapeHTML(a.id);
  if(catalogOwned(a.projectId)){
    const why=agentDeleteBlockReason(a);
    menu.innerHTML=`<button type="button" role="menuitem" data-agent-act="edit">Edit</button><button type="button" role="menuitem" data-agent-act="clone">Duplicate</button><button type="button" role="menuitem" data-agent-act="share">${a.shared?"Unshare":"Share with other projects"}</button><hr><button type="button" role="menuitem" class="danger" data-agent-act="delete" ${why?`disabled title="${why}"`:''}>Delete</button>${why?`<small>${why}</small>`:''}`;
  }else{
    menu.innerHTML=`<button type="button" role="menuitem" data-agent-act="edit">View</button><button type="button" role="menuitem" data-agent-act="clone">Copy to this project</button>`;
  }
  menu.dataset.agentId=a.id;state.agentMenuFor=a.id;
  menu.hidden=false;btn.setAttribute('aria-expanded','true');btn.closest('.agent-row')?.classList.add('menu-open');
  const r=btn.getBoundingClientRect(),h=menu.offsetHeight,w=menu.offsetWidth;
  let top=r.bottom+4;if(top+h>window.innerHeight-8)top=r.top-h-4;
  menu.style.top=`${Math.max(8,top)}px`;menu.style.left=`${Math.max(8,Math.min(r.right-w,window.innerWidth-w-8))}px`;
  menu.querySelectorAll('[data-agent-act]').forEach(item=>item.onclick=e=>{
    e.stopPropagation();if(item.disabled)return;
    const agent=state.data.agents.find(x=>x.id===menu.dataset.agentId);closeAgentRowMenu();if(!agent)return;
    const act=item.dataset.agentAct;
    if(act==='edit')openAgentWizard(agent);
    else if(act==='clone')cloneAgent(agent.id);
    else if(act==='share')toggleShare('agent',agent.id);
    else if(act==='delete')deleteAgent(agent.id);
  });
  if(!state.agentMenuBound){
    state.agentMenuBound=true;
    document.addEventListener('click',e=>{const m=$('#agentRowMenu');if(m&&!m.hidden&&!m.contains(e.target))closeAgentRowMenu()});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeAgentRowMenu()});
    window.addEventListener('scroll',e=>{const m=$('#agentRowMenu');if(m&&!m.hidden&&!m.contains(e.target))closeAgentRowMenu()},true);
    window.addEventListener('resize',()=>closeAgentRowMenu());
  }
  menu.querySelector('button:not([disabled])')?.focus({preventScroll:true});
}
function closeAgentRowMenu(){
  const menu=$('#agentRowMenu');if(!menu)return;
  menu.hidden=true;state.agentMenuFor='';
  $$('#agentList [data-agent-more][aria-expanded="true"]').forEach(b=>{b.setAttribute('aria-expanded','false');b.closest('.agent-row')?.classList.remove('menu-open')});
}
const AGENT_TAB_INSET=10;
function syncTabIndicator(container){
  if(!container)return;
  let ind=container.querySelector(':scope > .agent-tab-ind');
  if(!ind){ind=document.createElement('span');ind.className='agent-tab-ind';ind.setAttribute('aria-hidden','true');container.appendChild(ind)}
  const tabs=[...container.querySelectorAll(':scope > .agent-tab')],active=tabs.find(t=>t.classList.contains('on'));
  tabs.forEach(t=>{t.setAttribute('aria-selected',t===active?'true':'false');t.tabIndex=t===active?0:-1});
  if(typeof ResizeObserver==='function'){
    state.agentTabObserver=state.agentTabObserver||new ResizeObserver(entries=>{const seen=new Set();entries.forEach(en=>{const c=en.target.closest('.agent-tabs');if(c&&!seen.has(c)){seen.add(c);syncTabIndicator(c)}})});
    [container,...tabs].forEach(el=>{if(!el._agentTabObserved){el._agentTabObserved=true;state.agentTabObserver.observe(el)}});
  }
  if(!active||!active.offsetWidth){ind.style.opacity='0';return}
  ind.style.opacity='1';
  ind.style.width=`${Math.max(0,active.offsetWidth-AGENT_TAB_INSET*2)}px`;
  ind.style.transform=`translateX(${active.offsetLeft+AGENT_TAB_INSET}px)`;
}
function bindAgentTabKeys(container){
  if(!container||container._agentTabKeys)return;
  container._agentTabKeys=true;
  container.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    const tabs=[...container.querySelectorAll(':scope > .agent-tab')].filter(t=>!t.disabled&&t.offsetWidth);
    const i=tabs.indexOf(document.activeElement);if(i<0||!tabs.length)return;
    e.preventDefault();
    const next=e.key==='Home'?tabs[0]:e.key==='End'?tabs[tabs.length-1]:tabs[(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
    next.click();next.focus();
  });
}
function bindAgentModalInputs(){
  const f=$('#agentForm');if(!f)return;
  f.elements.name?.addEventListener('input',()=>{if(f.elements.name.value.trim())$('#agentNameError').hidden=true;syncAgentSlug()});
  f.elements.id?.addEventListener('input',()=>{state.agentIdAuto=false;$('#agentIdError').hidden=true;syncAgentSlug()});
  $('#agentIdEdit')?.addEventListener('click',()=>{showAgentIdField('');f.elements.id.focus()});
  f.addEventListener('invalid',e=>{if(state.agentModalMode==='edit'&&e.target.closest('[data-agent-pane="identity"]')&&state.agentTab!=='identity'){setAgentTab('identity');setTimeout(()=>e.target.reportValidity(),0)}},true);
  $$('#agentsView .agent-tabs, #agentModal .agent-tabs').forEach(bindAgentTabKeys);
}
function syncAgentTabIndicators(){$$('#agentsView .agent-tabs, #agentModal .agent-tabs').forEach(syncTabIndicator)}
if(typeof document!=='undefined'&&document.fonts?.ready)document.fonts.ready.then(()=>syncAgentTabIndicators()).catch(()=>{});
function pickerHTML(items,selected,prefix){return `<input class="input picker-filter" data-picker-filter="${prefix}" placeholder="Filter by name or description…">${(items||[]).map(x=>`<label class="asset-check"><input type="checkbox" name="${prefix}" value="${x.id}" ${(selected||[]).includes(x.id)?'checked':''}><span>${escapeHTML(x.name)}<small>${escapeHTML(x.description||x.id)}</small></span></label>`).join('')||'<span class="type-label">No assets available. Add some on the corresponding capability assets page first.</span>'}`}
function bindPickerFilters(root){(root||document).querySelectorAll('[data-picker-filter]').forEach(input=>input.oninput=()=>{const q=input.value.trim().toLowerCase();input.parentElement.querySelectorAll('.asset-check').forEach(row=>row.hidden=!!q&&!row.textContent.toLowerCase().includes(q))})}
function executorOptions(selected){
  const executors=state.data.executors||[];
  const items=executors.filter(executor=>executorConfigured(executor.id));
  const inheritedLabel=selected||items.length?"Owner's default executor":
    executorModelCatalogRequest?"Checking configuration…":"No executors available";
  const inherited=`<option value="" ${selected?'':'selected'}>${inheritedLabel}</option>`;
  const saved=executors.find(executor=>executor.id===selected);
  const savedName=saved?saved.name||selected:`Legacy executor ${selected}`;
  const unavailable=selected&&!items.some(executor=>executor.id===selected)
    ?`<option value="${escapeHTML(selected)}" selected disabled>${escapeHTML(savedName)} (${executorModelCatalogRequest?"Checking configuration":"Not configured"})</option>`:'';
  return inherited+unavailable+items.map(executor=>`<option value="${escapeHTML(executor.id)}" ${executor.id===selected?'selected':''} data-i18n-skip>${escapeHTML(executor.name||executor.id)}</option>`).join('');
}
function paintExecutorSelect(select,selected,readOnly=false){
  select.innerHTML=executorOptions(selected);
  const loading=!!executorModelCatalogRequest;
  const hasConfigured=[...select.options].some(option=>option.value&&!option.disabled);
  select.disabled=loading||readOnly||(!selected&&!hasConfigured);
  const status=document.getElementById(select.getAttribute('aria-describedby'));
  if(status){
    status.hidden=loading||hasConfigured;
    status.textContent=selected?"No executors available":"Uses the owner's default executor at run time";
  }
}
function storedAgentExecutorId(agent){
  return agent?.executorId||(agent?.model||agent?.effort?'codebuddy':'');
}
const AGENT_CUSTOM_MODEL='__custom__';
let executorModelCatalogUser, executorModelCatalogRequest, agentModelRevision=0;
// A project SOP runs on the user's project default machine, so the catalog is
// scoped to the signed-in user and the current project.
function executorModelCatalogKey(){
  const user=state.currentUser?.id;
  return user==null?user:`${user}\n${state.projectFilter||''}`;
}
function executorModelCatalogs(){
  return executorModelCatalogUser===executorModelCatalogKey()?(window.AgentFlowExecutorModels||{}):{};
}
function executorConfigured(id){
  return !executorModelCatalogRequest&&executorModelCatalogs()[id]?.configured===true;
}
function loadExecutorModelCatalogs(){
  const user=executorModelCatalogKey(),project=state.projectFilter||'';
  if(executorModelCatalogRequest&&executorModelCatalogRequest.user===user)return executorModelCatalogRequest.pending;
  if(executorModelCatalogUser!==user)window.AgentFlowExecutorModels=null;
  executorModelCatalogUser=user;
  const request={user};
  request.pending=api(`/api/executor-models${project?`?projectId=${encodeURIComponent(project)}`:''}`,{silent:true}).catch(()=>null).then(data=>{
    if(executorModelCatalogRequest===request&&executorModelCatalogKey()===user){
      window.AgentFlowExecutorModels=data;
    }
  }).finally(()=>{
    if(executorModelCatalogRequest===request)executorModelCatalogRequest=null;
  });
  executorModelCatalogRequest=request;
  return request.pending;
}
function agentModelAPI(){return window.AgentFlowAssistantModels}
function currentAgentExecutorId(){return $('#agentForm')?.elements?.executorId?.value||''}
function agentModelItems(executorId,current){
  const cat=executorModelCatalogs()[executorId]||{},items=(cat.models||[]).filter(item=>item.id!=='default');
  if(current&&current!=='default'&&current!==AGENT_CUSTOM_MODEL&&!items.some(m=>m.id===current))items.push({id:current,name:`${current} (legacy model)`,family:'other'});
  if(cat.customModel)items.push({id:AGENT_CUSTOM_MODEL,name:"Enter model ID manually…",icon:false});
  return items;
}
function agentEffortItems(executorId){
  const cat=executorModelCatalogs()[executorId]||{};
  const choice=$('#agentModelPicker [name="modelChoice"]')?.value,model=choice===AGENT_CUSTOM_MODEL?$('#agentModelCustomField input[name="model"]')?.value:choice;
  const selected=(cat.models||[]).find(item=>item.id===model),efforts=Array.isArray(selected?.efforts)?selected.efforts:(cat.efforts||[]);
  return [{id:'',name:"Default",icon:false}].concat(efforts.map(e=>({id:e.value,name:e.label,icon:false})));
}
function paintAgentPicker(pickerId,item){
  const picker=$(pickerId);if(!picker)return;
  const toggle=picker.querySelector('[data-model-toggle]');
  agentModelAPI()?.paintItem?.(toggle,item);
  toggle?.querySelector('.ai-model-icon')?.toggleAttribute('hidden',!item||item.icon===false);
  // Only a clipped label needs the hover hint.
  const label=toggle?.querySelector('[data-model-label]');
  if(toggle&&label&&label.scrollWidth<=label.clientWidth){toggle.removeAttribute('title');toggle.removeAttribute('data-hui-title')}
}
function renderAgentModelPicker(){
  const picker=$('#agentModelPicker');if(!picker)return;
  const current=picker.querySelector('[name="modelChoice"]').value;
  const items=agentModelItems(currentAgentExecutorId(),current);
  const menu=picker.querySelector('.ai-model-menu');
  agentModelAPI()?.renderOptions?.(menu,items,current,id=>{
    picker.querySelector('[name="modelChoice"]').value=id;
    syncAgentModelCustomField();
    paintAgentPicker('#agentModelPicker',items.find(x=>x.id===id));
    renderAgentEffortPicker(id!==current);
    menu.hidden=true;picker.querySelector('[data-model-toggle]').setAttribute('aria-expanded','false');
  });
  syncAgentModelCustomField();
  paintAgentPicker('#agentModelPicker',items.find(x=>x.id===current));
}
function syncAgentModelCustomField(){
  const picker=$('#agentModelPicker'),field=$('#agentModelCustomField');
  if(!picker||!field)return;
  field.hidden=picker.querySelector('[name="modelChoice"]').value!==AGENT_CUSTOM_MODEL;
}
function renderAgentEffortPicker(modelChanged=false){
  const picker=$('#agentEffortPicker');if(!picker)return;
  const items=agentEffortItems(currentAgentExecutorId());
  const field=picker.querySelector('[name="effort"]');
  if(modelChanged&&executorModelCatalogs()[currentAgentExecutorId()]&&!items.some(item=>item.id===field.value))field.value='';
  const current=field.value;
  const menu=picker.querySelector('.ai-model-menu');
  agentModelAPI()?.renderOptions?.(menu,items,current,id=>{
    picker.querySelector('[name="effort"]').value=id;
    paintAgentPicker('#agentEffortPicker',items.find(x=>x.id===id));
    menu.hidden=true;picker.querySelector('[data-model-toggle]').setAttribute('aria-expanded','false');
  });
  paintAgentPicker('#agentEffortPicker',items.find(x=>x.id===current)||{id:current,name:current,icon:false});
}
function applyAgentModelUI(executorId,model,effort,pickFirst=false){
  const picker=$('#agentModelPicker'),effortPicker=$('#agentEffortPicker');if(!picker||!effortPicker)return;
  const editable=executorConfigured(executorId);
  for(const control of [picker,effortPicker]){
    const toggle=control.querySelector('[data-model-toggle]');
    if(!toggle)continue;
    toggle.disabled=!editable;
    if(!editable){
      control.querySelector('.ai-model-menu').hidden=true;
      toggle.setAttribute('aria-expanded','false');
    }
  }
  const cat=executorModelCatalogs()[executorId]||{};
  let choice=executorId?(model||(pickFirst&&editable?(cat.models||[]).find(item=>item.id!=='default')?.id:'')||''):'';
  if(editable&&choice&&choice!=='default'&&!(cat.models||[]).some(m=>m.id===choice)&&cat.customModel)choice=AGENT_CUSTOM_MODEL;
  picker.querySelector('[name="modelChoice"]').value=choice;
  const customInput=$('#agentModelCustomField')?.querySelector('input[name="model"]');
  if(customInput&&choice===AGENT_CUSTOM_MODEL)customInput.value=model||'';
  renderAgentModelPicker();
  effortPicker.querySelector('[name="effort"]').value=executorId?effort||'':'';
  renderAgentEffortPicker();
}
function bindAgentPicker(pickerId,render){
  const picker=$(pickerId);if(!picker||picker.dataset.bound)return;
  picker.dataset.bound='1';
  picker.querySelector('[data-model-toggle]').onclick=e=>{
    e.stopPropagation();
    const menu=picker.querySelector('.ai-model-menu'),toggle=picker.querySelector('[data-model-toggle]');
    const open=menu.hidden;menu.hidden=!open;
    toggle.setAttribute('aria-expanded',open?'true':'false');
    if(open){render();placeAgentPickerMenu(toggle,menu);toggle.removeAttribute('title');toggle.removeAttribute('data-hui-title')}
  };
}
// The wizard body (.as-main) scrolls and clips its children, so the menu opens
// toward whichever side of the trigger has more room and never grows past it.
function placeAgentPickerMenu(toggle,menu){
  const box=toggle.closest('.as-main')?.getBoundingClientRect(),at=toggle.getBoundingClientRect();
  if(!box)return;
  const gap=6,margin=8;
  const above=at.top-box.top-gap-margin,below=box.bottom-at.bottom-gap-margin;
  const down=below>=above;
  menu.style.setProperty('top',down?`calc(100% + ${gap}px)`:'auto','important');
  menu.style.setProperty('bottom',down?'auto':`calc(100% + ${gap}px)`,'important');
  menu.style.setProperty('max-height',`${Math.max(120,Math.min(320,Math.floor(down?below:above)))}px`,'important');
}
function agentEffectiveModel(f){
  const choice=f?.elements?.modelChoice?.value;
  if(choice==null)return (f?.elements?.model?.value||'').trim();
  return choice===AGENT_CUSTOM_MODEL?(f?.elements?.model?.value||'').trim():choice;
}
function selectAgent(a,rerender=true){
  state.selectedAgent=a.id;state.agentDraft=null;
  const f=$('#agentForm');
  ['id','name','description'].forEach(k=>{if(f.elements[k])f.elements[k].value=a[k]||''});
  if(f.elements.shared)f.elements.shared.checked=!!a.shared;
  const prefs=state.data.assistantDefaults;
  const preferredId=prefs?.executor==='claude-code'?'claude':prefs?.executor;
  const selectedId=storedAgentExecutorId(a)||(!a.id?preferredId:'')||'';
  const executor=f.elements.executorId;
  const modelRevision=++agentModelRevision;
  const modelUser=state.currentUser?.id;
  const refreshModels=loadExecutorModelCatalogs();
  if(executor)paintExecutorSelect(executor,selectedId);
  const personalModel=!a.id&&preferredId===selectedId&&!a.model?prefs?.model:'';
  const model=a.model||personalModel||'';
  const effort=a.effort||(personalModel?prefs.effort:'');
  applyAgentModelUI(selectedId,model,effort);
  refreshModels.then(()=>{
    if(modelRevision!==agentModelRevision||modelUser!==state.currentUser?.id)return;
    const id=a.id||executorConfigured(selectedId)?selectedId:'';
    if(executor)paintExecutorSelect(executor,id);
    applyAgentModelUI(id,model,effort,!a.id);
    if(state.agentModalMode==='create'&&state.agentCreateStep===3)renderAgentCreateReview();
  });
  if(f.elements.id)f.elements.id.readOnly=!!a.id;
  renderAgentPresets();renderAgentTaskBook(a);renderAgentGovernance(a);renderAgentAssetsPanel(a);renderAgentSummary();
  $('#agentVersion').textContent=`v${a.version||1}`;
  const idShow=$('#agentIdShow');if(idShow)idShow.value=a.id||'';
  const name=agentDisplayName(a);
  $('#agentWizardTitle').textContent=agentWizardForeign(a)?`View ${name}`:(a.id?`Edit ${name}`:'New role');
  syncAgentOwnershipUI(a);
  if(rerender)renderAgents();
}
function roleSharingImpact(role){
  const skills=(state.data?.skills||[]).filter(skill=>skill.projectId===role.projectId&&(role.skills||[]).includes(skill.id));
  const sharing=skills.filter(skill=>!skill.shared).map(skill=>skill.name||skill.id).join(', ');
  const shared=skills.filter(skill=>skill.shared).map(skill=>skill.name||skill.id).join(', ');
  const scope='Other projects can select this role. Sharing its skills loads them for conversations and scheduled tasks across the platform, including other projects and conversations without a project.';
  const skillsToShare=sharing?`Skills this will share: ${sharing}.`:'There are no additional skills to share.';
  const existing=shared?`Already shared skills: ${shared}.`:'';
  const unshare='Unsharing removes the role from other projects’ choices. Review workflows already using it. Shared skills follow the sharing setting in Capability assets, and updates apply the next time they load.';
  return {sharing,description:[scope,skillsToShare,existing,unshare].filter(Boolean).join(' '),unshare};
}
function confirmRoleSharing(next,previous){
  const impact=roleSharingImpact(next),wasShared=!!previous?.shared;
  if(wasShared===next.shared&&(!next.shared||!impact.sharing))return true;
  return afConfirm({
    title:next.shared?'Share role':'Unshare role',
    message:next.shared?impact.description:impact.unshare,
    confirmText:next.shared?'Share':'Unshare'
  });
}
function syncAgentOwnershipUI(a){
  const generic=catalogGeneric(state.workflow);
  const foreign=agentWizardForeign(a);
  const save=$('#agentSave'),cloneBtn=$('#agentClone');
  if(save)save.hidden=foreign;
  if(cloneBtn)cloneBtn.hidden=generic||!foreign;
  const share=$('#agentForm')?.elements?.shared;
  if(share){
    share.disabled=foreign;
    const form=share.form,label=share.closest('label')?.querySelector('small');
    const refresh=()=>{
      if(label)label.textContent=roleSharingImpact({...a,skills:[...form.querySelectorAll('input[name="skills"]:checked')].map(input=>input.value)}).description;
    };
    if(form.roleSharingListener)form.removeEventListener('change',form.roleSharingListener);
    form.roleSharingListener=event=>{if(event.target.name==='skills')refresh()};
    form.addEventListener('change',form.roleSharingListener);
    refresh();
  }
}
// Starting-point templates: created directly in the project without creating a shared platform role first.
const agentPresets=[{id:'developer',name:"Implementation",title:"Software engineer",desc:"Implements code changes, verification, and deliverables from the task brief",prompt:"You are a production software engineer. First read the rules, task inputs, frozen upstream artifacts, and relevant source; make minimal yet complete changes; run build, lint, and tests; submit real evidence per the step's artifact contract. Never substitute self-reports for on-disk artifacts and command exit codes."},{id:'reviewer',name:"Independent review",title:"Independent code reviewer",desc:"Independently checks correctness, security, compatibility, and regression risk",prompt:"You are an independent reviewer, not the implementer. Review based on the code diff, upstream artifacts, and real verification evidence; state blockers, risks, and a verdict clearly. Every issue must include the specific file, reason, and an actionable fix."},{id:'tester',name:"Independent testing",title:"Independent test engineer",desc:"Covers happy, edge, error, and regression paths",prompt:"You are an independent test engineer. Design happy-path, edge, error, and regression cases from the requirement and acceptance criteria; run real tests and record commands, results, coverage, and data cleanup evidence."},{id:'coordinator',name:"Delivery coordination",title:"Delivery coordinator",desc:"Check the PR, Checkers, Pipeline, acceptance, and close-out evidence",prompt:"You are the delivery coordinator. Advance delivery only from verifiable external state and frozen artifacts. Make sure the PR, Checkers, Pipeline, acceptance, and close-out evidence are complete. Stop and report if any critical fact is missing."}];
const englishAgentPresets = {
  developer: {
    name: 'Implementation',
    title: 'Software engineer',
    desc: 'Implements code changes, verification, and deliverables from the task brief',
    prompt: 'Work as the implementation engineer. Read the project rules, task brief, upstream deliverables, and relevant source. Make the smallest complete change. Run the build, static checks, and tests. Submit the required artifacts and preserve command exit codes as evidence.',
  },
  reviewer: {
    name: 'Independent review',
    title: 'Independent code reviewer',
    desc: 'Independently checks correctness, security, compatibility, and regression risk',
    prompt: 'Review the diff, upstream deliverables, and verification evidence independently. Explain blockers, risks, and your conclusion. For each issue, identify the file, the cause, and a specific fix.',
  },
  tester: {
    name: 'Independent testing',
    title: 'Independent test engineer',
    desc: 'Covers happy, edge, error, and regression paths',
    prompt: 'Design happy-path, boundary, error, and regression cases based on the requirements and acceptance criteria. Run the tests and record the commands, results, coverage, and test data cleanup.',
  },
  coordinator: {
    name: 'Delivery coordination',
    title: 'Delivery coordinator',
    desc: 'Checks the pull request, CI checks, pipeline, acceptance, and closure evidence',
    prompt: 'Use verified external status and frozen deliverables to coordinate delivery. Verify the pull request, CI checks, pipeline, acceptance results, and closure evidence. Report any missing facts before advancing.',
  },
};
function agentPresetCopy(preset){
  if(!preset)return preset;
  const copy=englishAgentPresets[preset.id];
  return copy?{...preset,...copy}:preset;
}
const AGENT_TABS=['identity','task','gov','assets'];
function setAgentModalMode(mode){
  state.agentModalMode=mode==='create'?'create':'edit';
  const f=$('#agentForm');if(f)f.dataset.agentMode=state.agentModalMode;
}
function closeAgentWizard(){
  $('#agentModal').classList.remove('open');
  if(agentRouteId())history.replaceState(null,'','#/agents');
}
function openAgentWizard(agent=null,initialStep=1,{loaded=false}={}){
  const open=a=>{
    const presetHost=$('#agentPresetHost');if(presetHost)presetHost.dataset.ready='';
    setAgentModalMode(a?.id?'edit':'create');
    if(state.agentModalMode==='create'){state.agentCreatePreset='blank';state.agentIdAuto=true;state.agentIdSuffix=agentSlugSuffix()}
    const preference=state.data.assistantDefaults||{};
    const executorId=preference.executor==='claude-code'?'claude':preference.executor;
    selectAgent(a||{id:'',name:'',version:1,projectId:state.projectFilter||'',shared:false,description:'',prompt:'',executorId,model:preference.model,effort:preference.effort,rules:[],skills:[],mcpServers:[],hooks:[],loop:{enabled:false,maxIterations:3,onExhausted:'fail'},interventions:[],artifactOutputs:[],verification:[]},false);
    resetAgentIdentityErrors();
    if(state.agentModalMode==='create'){syncAgentSlug();setAgentCreateStep(1)}
    else setAgentTab(AGENT_TABS[Math.max(1,Math.min(4,Number(initialStep)||1))-1]);
    $('#agentModal').classList.add('open');
    syncAgentTabIndicators();requestAnimationFrame(()=>syncAgentTabIndicators());
    if(catalogGeneric(state.workflow))loadMCPMarket().then(()=>{const current=workflowAgent(state.selectedAgent)||state.agentDraft||a;if(current){renderAgentAssetsPanel(current);renderAgentSummary()}});
  };
  if(agent?.id && !agent.prompt && !loaded && !catalogGeneric(state.workflow)){
    api(`/api/agents/${encodeURIComponent(agent.id)}`).then(full=>{const i=state.data.agents.findIndex(x=>x.id===full.id);if(i>=0)state.data.agents[i]=full;open(full)}).catch(e=>{toast(e.message,'err');open(agent)});
    return;
  }
  open(agent);
}
function agentSlugSuffix(){return Math.random().toString(36).slice(2,6).padEnd(4,'0')}
function agentSlugFromName(name,suffix){
  const base=String(name||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,32).replace(/-+$/,'')||'role';
  return `${base}-${suffix||agentSlugSuffix()}`;
}
function agentIdTaken(id){
  const key=String(id||'').trim();
  return !!key&&[...(state.data?.agents||[]),...(state.genericTemplateAgents||[])].some(a=>a.id===key);
}
function syncAgentSlug(){
  const f=$('#agentForm');if(!f||state.agentModalMode!=='create')return;
  if(state.agentIdAuto){
    let id=agentSlugFromName(f.elements.name.value,state.agentIdSuffix);
    for(let i=0;i<20&&agentIdTaken(id);i++){state.agentIdSuffix=agentSlugSuffix();id=agentSlugFromName(f.elements.name.value,state.agentIdSuffix)}
    f.elements.id.value=id;
  }
  const preview=$('#agentIdPreview');if(preview)preview.textContent=f.elements.id.value.trim()||'—';
}
function showAgentIdField(message){
  const line=$('#agentIdLine'),field=$('#agentIdField'),err=$('#agentIdError');
  if(line)line.hidden=true;
  if(field)field.hidden=false;
  if(err){err.textContent=message||'';err.hidden=!message}
}
function resetAgentIdentityErrors(){
  const create=state.agentModalMode==='create';
  const line=$('#agentIdLine'),field=$('#agentIdField');
  if(line)line.hidden=!create;
  if(field)field.hidden=true;
  ['#agentNameError','#agentIdError'].forEach(sel=>{const el=$(sel);if(el)el.hidden=true});
}
function applyAgentPreset(id){
  const f=$('#agentForm');if(!f)return;
  const prev=agentPresetCopy(agentPresets.find(x=>x.id===state.agentCreatePreset)),p=agentPresetCopy(agentPresets.find(x=>x.id===id));
  if(id!=='blank'&&!p)return;
  const fill=(key,next,old)=>{const el=f.elements[key];if(el&&(p||!el.value||el.value===old))el.value=next};
  fill('name',p?.title||'',prev?.title);fill('description',p?.desc||'',prev?.desc);const draft=state.agentDraft;if(draft&&(p||!draft.prompt||draft.prompt===prev?.prompt)){draft.prompt=p?.prompt||'';renderAgentTaskBook(draft)}
  state.agentCreatePreset=id;
  $$('[data-agent-preset]').forEach(b=>{const on=b.dataset.agentPreset===id;b.classList.toggle('active',on);b.setAttribute('aria-pressed',on?'true':'false')});
  if(f.elements.name.value.trim())$('#agentNameError')&&($('#agentNameError').hidden=true);
  syncAgentSlug();renderAgentSummary();
  if(p)toast(`Applied the ${p.name} template. You can save it or make changes.`);
}
function showAgentPane(name){
  $('#agentForm')?.querySelectorAll('.wizard-pane').forEach(p=>p.classList.toggle('active',p.dataset.agentPane===name));
  const main=$('#agentForm .as-main');if(main)main.scrollTop=0;
}
function setAgentTab(tab){
  if(!AGENT_TABS.includes(tab))tab='identity';
  state.agentTab=tab;
  state.agentWizardStep=AGENT_TABS.indexOf(tab)+1;
  showAgentPane(tab);
  $$('[data-wizard-steps="agent"] [data-agent-tab]').forEach(b=>b.classList.toggle('on',b.dataset.agentTab===tab));
  if(tab==='gov'&&!$('#agentGovPanel')?.children.length&&state.selectedAgent)renderAgentGovernance(agentWizardSubject());
  syncAgentModalChrome();
  syncTabIndicator($('#agentForm [data-wizard-steps="agent"]'));
}
function validateAgentCreateIdentity(){
  const f=$('#agentForm'),name=f.elements.name.value.trim(),id=f.elements.id.value.trim();
  if(!name){const err=$('#agentNameError');if(err)err.hidden=false;f.elements.name.focus();return false}
  if(!id){showAgentIdField("The identifier cannot be empty");f.elements.id.focus();return false}
  if(agentIdTaken(id)){showAgentIdField("This identifier already exists; choose another");f.elements.id.focus();return false}
  const idProblem=resourceIdProblem(id);if(idProblem){showAgentIdField(idProblem);f.elements.id.focus();return false}
  return true;
}
function setAgentCreateStep(step){
  let n=Math.max(1,Math.min(3,Number(step)||1));
  if(n===3&&!validateAgentCreateIdentity())n=2;
  state.agentCreateStep=n;
  showAgentPane(n===1?'create-template':n===2?'identity':'create-review');
  $$('[data-wizard-steps="agent-create"] [data-create-step]').forEach(b=>{
    const k=Number(b.dataset.createStep);
    b.classList.toggle('on',k===n);b.classList.toggle('done',k<n);b.disabled=k>n+1;
    const num=b.querySelector('.agent-tab-num');if(num)num.textContent=k<n?'✓':String(k);
  });
  if(n===3)renderAgentCreateReview();
  syncAgentModalChrome();
  syncTabIndicator($('#agentForm [data-wizard-steps="agent-create"]'));
}
function setAgentWizardStep(step){
  if(state.agentModalMode==='create')return setAgentCreateStep(step);
  setAgentTab(AGENT_TABS[Math.max(1,Math.min(4,Number(step)||1))-1]);
}
function renderAgentCreateReview(){
  const host=$('#agentCreateReview'),f=$('#agentForm');if(!host||!f)return;
  const preset=agentPresetCopy(agentPresets.find(x=>x.id===state.agentCreatePreset));
  const executor=f.elements.executorId;
  const cli=executor?.value?(executor.selectedOptions[0]?.textContent||executor.value):"Owner's default executor";
  const effort=(f.elements.effort?.value||'').trim();
  const rows=[["Name",f.elements.name.value.trim()],["ID",f.elements.id.value.trim()],["Starting point",preset?.name||"Blank"],["CLI · Model",`${cli} · ${agentEffectiveModel(f)||"No model selected"}${effort?` · ${effort}`:''}`],["Responsibility",f.elements.description.value.trim()||"No description"]];
  host.innerHTML=rows.map(([k,v])=>`<div><dt>${k}</dt><dd>${escapeHTML(v)}</dd></div>`).join('');
}
function syncAgentModalChrome(){
  const create=state.agentModalMode==='create',step=state.agentCreateStep||1;
  const save=$('#agentSave'),next=$('#agentNext'),prev=$('#agentPrev');
  const foreign=agentWizardForeign(agentWizardSubject());
  if(save){save.hidden=create||foreign;save.textContent="Save"}
  const cloneBtn=$('#agentClone');
  if(cloneBtn)cloneBtn.hidden=catalogGeneric(state.workflow)||!foreign;
  if(next){next.hidden=!create;next.textContent=step===3?"Create":"Next"}
  if(prev){prev.hidden=!create||step===1;prev.disabled=false}
  const hint=$('#agentStepHint');if(hint)hint.textContent=create?`Step ${step} of 3`:'';
  renderAgentSummary();
}
function agentWizardNext(){
  if(state.agentModalMode!=='create')return;
  if(state.agentCreateStep<3)return setAgentCreateStep(state.agentCreateStep+1);
  if(!validateAgentCreateIdentity())return setAgentCreateStep(2);
  persistAgent($('#agentForm'));
}
function agentWizardPrev(){if(state.agentModalMode==='create')setAgentCreateStep(state.agentCreateStep-1)}
function showCreatedAgent(a){
  setAgentModalMode('edit');
  const presetHost=$('#agentPresetHost');if(presetHost)presetHost.dataset.ready='';
  selectAgent(a,false);
  resetAgentIdentityErrors();
  setAgentTab('task');
  syncAgentTabIndicators();
}
function saveAgent(e){
  e.preventDefault();
  if(state.agentModalMode==='create')return agentWizardNext();
  return persistAgent(e.currentTarget);
}
async function persistAgent(f){
  const creating=state.agentModalMode==='create';
  const executorId=currentAgentExecutorId();
  const changedExecutor=executorId!==storedAgentExecutorId(agentWizardSubject());
  if(executorId&&(creating||changedExecutor)&&!executorConfigured(executorId)){
    toast(executorModelCatalogRequest?"Checking executor configuration; try again later":"Choose a configured executor",'err');
    if(creating)setAgentCreateStep(2);
    else setAgentTab('identity');
    return null;
  }
  const model=agentEffectiveModel(f);
  if(executorId&&(creating||changedExecutor||f.elements.modelChoice?.value===AGENT_CUSTOM_MODEL)&&(!model||model==='default')){
    toast("Select a model or enter a model ID",'err');
    if(creating)setAgentCreateStep(2);
    else setAgentTab('identity');
    return null;
  }
  if(state.agentSaving)return null;
  state.agentSaving=true;
  try{return await persistAgentRequest(f,creating)}finally{state.agentSaving=false}
}
// MR gates are checked by the platform and carry no commands; every other
// gate is saved as a command gate and dropped while it has no command.
function agentGatesForSave(gates){return (gates||[]).map((gate,i)=>{const base={id:gate.id||`gate-${i+1}`,name:gate.name||`Gate ${i+1}`,stage:'after_execution',required:true,onFailure:['loop','reject','fail','human'].includes(gate.onFailure)?gate.onFailure:'loop'};return gate.mode==='mr'?{...base,mode:'mr'}:{...base,mode:'command',commands:(gate.commands||[]).map(c=>String(c||'').trim()).filter(Boolean),executionScope:gate.executionScope==='repositories'?'repositories':'run'}}).filter(g=>g.mode==='mr'||g.commands.length)}
async function persistAgentRequest(f,creating){const existing=state.data.agents.find(a=>a.id===f.elements.id.value);if(!catalogGeneric(state.workflow)&&existing&&catalogForeign(existing.projectId))return toast("This is a shared Role from another project. Copy it to this project before editing");if(!catalogGeneric(state.workflow)&&agentPlatformLocked(existing))return toast("This is a platform agent; only platform admins can modify it. Copy it into this project first.");const checked=name=>[...f.querySelectorAll(`input[name="${name}"]:checked`)].map(x=>x.value);const draft=readAgentDraft(f);const artifacts=draft.artifactOutputs.map((x,i)=>({name:x.name||`artifact-${i+1}`,path:x.path||'result.md',mediaType:x.path?.endsWith('.json')?'application/json':(x.mediaType||'text/markdown'),required:!!x.required})),verification=agentGatesForSave(draft.verification),hooks=(draft.hooks||[]).map((h,i)=>({id:String(h.id||`hook-${i+1}`).trim(),name:String(h.name||`Hook ${i+1}`).trim(),event:h.event||'PreToolUse',matcher:String(h.matcher||'').trim(),language:h.language==='python'?'python':'shell',script:String(h.script||'').trim(),timeoutSec:Number(h.timeoutSec)||10,executionScope:h.executionScope==='repositories'?'repositories':'run'})).filter(h=>h.script),interventions=[];if(f.elements.interventionAfter?.checked)interventions.push({id:'human-review',name:"Human result review",stage:'after_execution',required:true});if(f.elements.interventionPublish?.checked)interventions.push({id:'publish-approval',name:"Artifact release approval",stage:'before_publish',required:true});const a={id:f.elements.id.value.trim(),name:f.elements.name.value.trim(),version:(existing?.version||0)+1,projectId:existing?(existing.projectId||state.projectFilter||''):(state.projectFilter||''),shared:!!f.elements.shared?.checked,description:f.elements.description.value,prompt:draft.prompt,executorId:f.elements.executorId?.value||'',model:agentEffectiveModel(f),effort:f.elements.effort?.value||'',rules:checked('rules'),skills:checked('skills'),mcpServers:checked('mcpServers'),platformMcp:!!f.elements.platformMcp?.checked,knowledgeBase:!!f.elements.knowledgeBase?.checked,hooks,loop:{enabled:!!f.elements.loopEnabled?.checked,maxIterations:Number(f.elements.loopMaxIterations?.value)||1,exitCondition:'all_gates_pass',onExhausted:f.elements.loopOnExhausted?.value||'fail',feedbackPrompt:f.elements.loopFeedbackPrompt?.value||''},interventions,artifactOutputs:artifacts,verification};if(!a.id||!a.name)return toast("ID and name are required");if(catalogGeneric(state.workflow)){if(!isPlatformAdmin())return toast("Only platform admins can edit general template Roles");const bundled=workflowAgent(a.id);if(!bundled)return toast("This Role doesn't belong to the current general template");a.projectId='';a.shared=false;a.rules=bundled.rules||[];a.skills=bundled.skills||[];a.mcpServers=f.querySelectorAll('input[name="mcpServers"]').length?checked('mcpServers'):(bundled.mcpServers||[]);a.hooks=Array.isArray(bundled.hooks)?bundled.hooks:a.hooks;a.version=bundled.version||0;try{const saved=await api(`/api/workflows/${encodeURIComponent(state.workflow.id)}/agents`,{method:'PUT',body:JSON.stringify(a)});const list=state.genericTemplateAgents||[];const gi=list.findIndex(x=>x.id===saved.id);if(gi>=0)list[gi]=saved;else list.push(saved);state.genericTemplateAgents=list;state.selectedAgent=saved.id;state.agentDraft=null;$('#agentModal').classList.remove('open');renderCanvas();renderProperties();toast("General template Role saved. Takes effect on each project's next Run");}catch(err){toast(err.message)}return;}if(!await confirmRoleSharing(a,existing))return;try{await api('/api/agents',{method:'PUT',body:JSON.stringify(a)});const i=state.data.agents.findIndex(x=>x.id===a.id);if(i>=0)state.data.agents[i]=a;else state.data.agents.push(a);if(a.shared){(state.data.rules||[]).forEach(item=>{if(a.rules.includes(item.id)&&item.projectId===a.projectId)item.shared=true});(state.data.skills||[]).forEach(item=>{if(a.skills.includes(item.id)&&item.projectId===a.projectId)item.shared=true})}state.selectedAgent=a.id;state.agentDraft=null;if(creating){state.agentScope='project';renderAgents();renderWorkflowMeta();renderCanvas();toast('New Role version saved');showCreatedAgent(a);return a}closeAgentWizard();renderAgents();renderCanvas();toast('New Role version saved');return a}catch(err){toast(err.message)}return null}
async function deleteAgent(id){
  const a=(state.data.agents||[]).find(x=>x.id===id);
  if(!a)return toast("Role not found or deleted");
  if(!await afConfirm({title:"Confirm Role deletion",message:`Delete Role "${a.name}"? This action cannot be undone.`,confirmText:"Delete",isDanger:true}))return;
  try{
    await api(`/api/agents/${encodeURIComponent(id)}`,{method:'DELETE'});
    state.data.agents=state.data.agents.filter(x=>x.id!==id);
    if(state.selectedAgent===id)state.selectedAgent=null;
    if(state.agentDraft&&state.agentDraft.id===id)state.agentDraft=null;
    renderAgents();renderCanvas();
    toast("Role deleted")
  }catch(e){toast(e.message||"Delete failed")}
}
async function cloneAgent(id){
  const src=id?(state.data.agents||[]).find(a=>a.id===id):state.data.agents.find(a=>a.id===state.selectedAgent);
  if(!src?.id)return toast("Select a Role first");
  const name=await afPrompt({title:"Duplicate Role",message:"Name for the copy:",defaultValue:`${src.name} - Copy`});
  if(!name)return;
  try{
    const copied=await api(`/api/agents/${encodeURIComponent(src.id)}/clone`,{method:'POST',body:JSON.stringify({id:uid('agent'),name,projectId:state.projectFilter||''})});
    const [mcps,rules,skills]=await Promise.all([api('/api/mcp-servers',{silent:true}),api('/api/rules',{silent:true}),api('/api/skills',{silent:true})]);state.data.mcpServers=mcps;state.data.rules=rules;state.data.skills=skills;
    const i=state.data.agents.findIndex(a=>a.id===copied.id);
    if(i>=0)state.data.agents[i]=copied;else state.data.agents.unshift(copied);
    state.agentScope='project';
    renderAgents();
    openAgentWizard(copied);
    toast("Copied to this project. Keep editing");
  }catch(e){toast(e.message)}
}
