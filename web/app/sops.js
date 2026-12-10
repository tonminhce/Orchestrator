function renderCatalogScopes(){
  const workflows=state.data?.workflows||[],agents=state.data?.agents||[];
  const owned=workflows.filter(w=>!catalogGeneric(w)&&catalogOwned(w.projectId));
  const sopArchived=owned.filter(w=>w.status==='archived').length;
  const sopShared=workflows.filter(w=>!catalogGeneric(w)&&w.status!=='archived'&&catalogShared(w.projectId,w.shared)).length;
  const sopGeneric=workflows.filter(w=>catalogGeneric(w)).length;
  const agentProject=agents.filter(a=>catalogOwned(a.projectId)).length;
  const agentShared=agents.filter(a=>catalogShared(a.projectId,a.shared)).length;
  const set=(id,n)=>{const el=document.querySelector(`[data-scope-count="${id}"]`);if(el)el.textContent=n};
  set('sop-project',owned.length-sopArchived);set('sop-shared',sopShared);set('sop-generic',sopGeneric);set('sop-archived',sopArchived);set('agent-project',agentProject);set('agent-shared',agentShared);
  document.querySelectorAll('[data-scope-for]').forEach(bar=>{
    const current=bar.dataset.scopeFor==='agent'?state.agentScope:state.sopScope;
    bar.querySelectorAll('[data-scope]').forEach(btn=>btn.classList.toggle('on',btn.dataset.scope===current));
  });
}
async function catalogItemFull(kind,id){
  return api(kind==='workflow'?`/api/workflows/${encodeURIComponent(id)}`:`/api/agents/${encodeURIComponent(id)}`);
}
function replaceCatalogItem(kind,saved){
  const list=kind==='workflow'?state.data.workflows:state.data.agents;
  const i=list.findIndex(x=>x.id===saved.id);
  if(i>=0)list[i]=saved;else list.unshift(saved);
  if(kind==='workflow'&&state.workflow?.id===saved.id)state.workflow=clone(saved);
  if(kind==='agent'&&state.selectedAgent===saved.id)state.selectedAgent=saved.id;
}
async function toggleShare(kind,id,targetShared){
  const list=kind==='workflow'?state.data.workflows:state.data.agents;
  const item=list.find(x=>x.id===id);
  if(!item||!catalogOwned(item.projectId))return toast("Only this project's content can be shared");
  if(kind==='workflow'&&state.workflow?.id===id&&state.workflowDirty)return toast('Save or discard your canvas changes first');
  try{
    const full=await catalogItemFull(kind,id);
    if(!catalogOwned(full.projectId))return toast("Only this project's content can be shared");
    if(targetShared!==undefined&&targetShared===Boolean(full.shared))return;
    if(kind==='workflow'&&!(await afConfirm({
      title:full.shared?'Unshare LOOP':'Share LOOP',
      message:full.shared
        ?'Other projects will lose access through Team shared. Existing copies remain independent.'
        :'Other projects on this platform can find, run, and copy this LOOP under LOOP templates → Team shared. You can unshare it from this project. Existing copies remain independent.',
      confirmText:full.shared?'Unshare':'Share'
    })))return;
    if(kind==='agent'&&!full.shared&&(full.skills||[]).length)state.data.skills=await api('/api/skills',{silent:true});
    if(kind==='agent'&&!await confirmRoleSharing({...full,shared:!full.shared},full))return;
    const saved=await api(kind==='workflow'?'/api/workflows':'/api/agents',{method:'PUT',body:JSON.stringify({...full,shared:!full.shared})});
    replaceCatalogItem(kind,saved);
    if(kind==='agent'&&saved.shared){(state.data.rules||[]).forEach(item=>{if((saved.rules||[]).includes(item.id)&&item.projectId===saved.projectId)item.shared=true});(state.data.skills||[]).forEach(item=>{if((saved.skills||[]).includes(item.id)&&item.projectId===saved.projectId)item.shared=true})}
    if(kind==='workflow'&&saved.shared){const roleIDs=new Set((saved.nodes||[]).filter(n=>n.type==='agent'&&n.agentId).map(n=>n.agentId));(state.data.agents||[]).forEach(agent=>{if(!roleIDs.has(agent.id)||agent.projectId!==saved.projectId)return;agent.shared=true;(state.data.rules||[]).forEach(item=>{if((agent.rules||[]).includes(item.id)&&item.projectId===agent.projectId)item.shared=true});(state.data.skills||[]).forEach(item=>{if((agent.skills||[]).includes(item.id)&&item.projectId===agent.projectId)item.shared=true})})}
    kind==='workflow'?renderSOPCatalog():renderAgents();
    if(kind==='workflow'&&saved.shared){
      toast(`“${saved.name}” is available to other projects under LOOP templates → Team shared.`,'ok',10000,{data:true,action:{label:'Unshare',run:()=>toggleShare('workflow',id,false)}});
    }else{
      toast(saved.shared?"Shared. Other projects can see it on the Shared page.":'Unshared');
    }
  }catch(e){toast(e.message)}
}
// --- Generic templates: dependency preflight and cloning ----------------------
// Generic templates are platform blueprints. Their Create MR node needs a Gongfeng Git
// Token to push and a Gongfeng MCP to create the merge
// request, so the catalog surfaces that dependency before adoption.
const GENERIC_REQUIREMENT_CHECKS={
  'gongfeng-git-token':{label:"Git access tokens",fix:'settings',fixLabel:"Configure personal credentials",check:()=>!!(userById(state.currentUser?.id)||{}).gitHttpCredentialsConfigured},
  'gongfeng-mcp':{label:'Gongfeng MCP',fix:'mcp',fixLabel:"Add in capability assets",check:()=>gongfengMCPInstalled()},
  'tapd-mcp':{label:'TAPD MCP',fix:'mcp',fixLabel:"Add in capability assets",check:()=>tapdMCPInstalled()}
};
function genericRequirementEffect(key){
  switch(key){
    case 'gongfeng-git-token':return 'Checkout of private repositories and pushes require a credential for the target host.';
    case 'gongfeng-mcp':return 'The Gongfeng MCP cannot create an MR until it is installed. Bind it to the delivery role in your project copy.';
    case 'tapd-mcp':return 'The run can continue with an acceptance artifact for manual write-back to TAPD.';
    default:return 'Verify this dependency before starting. The effect depends on the step that uses it.';
  }
}
function gongfengMarketItem(){
  return (state.mcpMarket||[]).find(item=>(item.aliases||[]).includes('gongfeng')||/gongfeng/i.test(item.url||''))||null;
}
// With the catalog loaded, a market-installed row is recognised by its market
// ID or alias even when that ID does not mention the service. Rows without a
// market ID (custom MCPs) and installs made before the catalog loads fall back
// to name/URL matching. Kept self-contained: genericRequirementRows swallows
// errors, so a missing helper from another file would silently read as "not installed".
function projectMCPInstalled(market,pattern){
  const keys=market?[market.id,...(market.aliases||[])].map(key=>String(key||'').toLowerCase()).filter(Boolean):[];
  return (state.data?.mcpServers||[]).some(item=>{
    if(item.scope!=='project'||item.projectId!==state.projectFilter)return false;
    if(keys.length&&item.marketId&&keys.includes(String(item.marketId).toLowerCase()))return true;
    return pattern.test(`${item.name||''} ${item.url||''} ${item.marketId||''}`);
  });
}
function gongfengMCPInstalled(){return projectMCPInstalled(gongfengMarketItem(),/gongfeng/i)}
function tapdMarketItem(){
  return (state.mcpMarket||[]).find(item=>(item.aliases||[]).includes('tapd')||/tapd/i.test(item.url||''))||null;
}
function tapdMCPInstalled(){return projectMCPInstalled(tapdMarketItem(),/tapd/i)}
function genericRequirementRows(w){
  return (w?.requirements||[]).map(req=>{
    const meta=GENERIC_REQUIREMENT_CHECKS[req.key]||{};
    let ok=false;
    try{ok=typeof meta.check==='function'?!!meta.check():false}catch(e){ok=false}
    return {key:req.key,label:req.label||meta.label||req.key,hint:req.hint||'',effect:ok?'':genericRequirementEffect(req.key),nodeId:req.nodeId||'',ok,fix:meta.fix||'',fixLabel:meta.fixLabel||"Resolve"};
  });
}
function workflowNodeName(w,id){return (w?.nodes||[]).find(n=>n.id===id)?.name||id}
function genericRequirementChips(w){
  const rows=genericRequirementRows(w);
  if(!rows.length)return '';
  return `<div class="sop-requirements">${rows.map(r=>sopBadge(r.label,r.ok?'success':'warn',r.ok?'check':'alert',r.hint)).join('')}</div>`;
}
function sopResourceRequirements(w){
  const project=(state.data?.projects||[]).find(p=>p.id===(w?.projectId||state.projectFilter))||(state.data?.projects||[]).find(p=>p.id===state.projectFilter);
  const driver=((state.data?.sandboxes||[]).find(sb=>sb.id===w?.sandboxProfileId)||{}).driver||(/docker/i.test(w?.sandboxProfileId||'')?'docker':'');
  const usesRepo=(catalogGeneric(w)||(w?.tags||[]).some(t=>String(t).startsWith('generic-source:')))&&!!project?.defaultRepositoryId;
  const rows=[];
  if(usesRepo)rows.push({key:'run-repo',label:"GitHub repository (bound)",ok:true,hint:"Uses the repositories bound to the project. Private repositories and pushing code need a GitHub token in Personal settings; without a bound repository the run works directly in the task workspace."});
  if(w?.autoSelectSandbox)rows.push({key:'run-sandbox',label:"Sandbox chosen by the agent",ok:true,hint:"At start, the run sandbox is chosen by project and task."});
  else if(driver==='docker')rows.push({key:'run-docker',label:'Docker',ok:state.data?.capabilities?.docker!==false,hint:state.data?.capabilities?.docker===false?"The platform cannot reach Docker, so this LOOP cannot run yet. Re-run scripts/install.sh to install and mount Docker.":"Runs in an isolated Docker sandbox; the first run builds the image and takes a few minutes."});
  return rows;
}
function sopRunRequirements(w){
  const nodes=w?.nodes||[],user=userById(state.currentUser?.id)||{};
  const resources=sopResourceRequirements(w);
  if(catalogGeneric(w)||(w?.tags||[]).some(tag=>tag.startsWith('generic-source:')))return resources;
  const rows=[];
  const executorIds=nodes.filter(n=>n.type==='agent'&&!isPreviewBuildNode(n.id)).map(node=>{
    const role=(state.data?.agents||[]).find(a=>a.id===node.agentId);
    return role?.executorId||node.executorId;
  });
  if(w?.preview?.enabled)executorIds.push(workflowPreviewExecutor(w));
  const providers=new Set();
  for(const id of executorIds){
    const kind=(state.data?.executors||[]).find(e=>e.id===id)?.kind||id;
    if(['codebuddy','codex','claude','claude-code','opencode','cursor','agy','kimi','pi','dsh','zcode'].includes(kind))providers.add(kind==='claude'?'claude-code':kind);
  }
  const agentLabels={opencode:'OpenCode',cursor:'Cursor CLI',agy:'Antigravity',kimi:'Kimi Code',pi:'Pi',dsh:'DeepSeek Harness',zcode:'ZCode'};
  for(const kind of providers){
    const known={codebuddy:['CodeBuddy','codeBuddyApiKey','codeBuddyApiKeyConfigured'],codex:['Codex','codexApiKey','codexApiKeyConfigured'],'claude-code':['Claude Code','claudeCodeApiKey','claudeCodeApiKeyConfigured']}[kind];
    const [label,field,flag]=known||[agentLabels[kind]||kind,'agentCli.'+kind,'agentCliConfigured'];
    if(!known){
      rows.push({key:'run-key-'+kind,field,fix:'settings',fixLabel:"Configure personal credentials",label:label+' API Key',ok:!!user.agentCliCredentials?.[kind]?.apiKeyConfigured,hint:('Agent nodes use '+label+'. Configure its API key in Settings.')});
      continue;
    }
    rows.push({key:'run-key-'+kind,field,fix:'settings',fixLabel:"Configure personal credentials",label:label+' API Key',ok:!!user[flag]||!!window.AgentFlowAssistantModels?.catalog().engines?.find(engine=>engine.id===kind&&engine.configured),hint:('Agent nodes use '+label+'. Configure its API key in Settings.')});
  }
  return [...rows,...resources];
}
function sopRunRequirementChips(w){
  const rows=sopRunRequirements(w);
  if(!rows.length)return '';
  return `<div class="sop-requirements" aria-label="Run requirements">${rows.map(r=>sopBadge((r.ok?'':"Needs ")+r.label,r.ok?'success':'warn',r.ok?'check':'alert',r.hint)).join('')}</div>`;
}
// --- LOOP template cards -----------------------------------------------------
// Each card exposes one primary action; the rest live in the ⋯ popover.
const SOP_HEALTH_TONES={
  active:{tone:'info',icon:'lamp'},
  Running:{tone:'info',icon:'lamp'},
  waiting:{tone:'warn',icon:'user-hold'},
  'Needs review':{tone:'warn',icon:'user-hold'},
  'Awaiting confirmation':{tone:'warn',icon:'user-hold'},
  closed:{tone:'success',icon:'check'},
  Completed:{tone:'success',icon:'check'},
  blocked:{tone:'error',icon:'alert'},
  Blocked:{tone:'error',icon:'alert'},
  'Not closed':{tone:'error',icon:'alert'},
  Incomplete:{tone:'error',icon:'alert'},
  never:{tone:'neutral',icon:'circle'},
  'Never run':{tone:'neutral',icon:'circle'}
};
function sopHealthTone(health){return SOP_HEALTH_TONES[health?.key]||SOP_HEALTH_TONES[health?.label]||{tone:'neutral',icon:'circle'}}
function sopBadge(label,tone,icon,title){
  const mark=icon==='lamp'?'<span class="sop-lamp" aria-hidden="true"><i></i></span>':icon?huiIcon(icon):'';
  return `<span class="sop-badge tone-${tone}"${title?` title="${escapeHTML(title)}"`:''}>${mark}<span class="sop-badge-label">${escapeHTML(label)}</span></span>`;
}
function sopHealthBadge(health){
  const {tone,icon}=sopHealthTone(health);
  return sopBadge(health?.label||'',tone,icon);
}
function workflowVersionLabel(w){
  return w.publishedRevision||w.status==='published' ? `v${w.version||1}` : '';
}
function sopStatusBadge(w){
  if(catalogGeneric(w))return sopBadge("General",'accent','layers');
  if(w?.status==='published')return sopBadge("Published",'success','check');
  if(w?.status==='archived')return sopBadge("Archived",'neutral','circle');
  return sopBadge("Draft",'neutral','edit');
}
function sopCardHead(left,hint,right){return `<div class="sop-card-head"><div>${left}<span class="sop-card-hint">${escapeHTML(hint||'')}</span></div>${right}</div>`}
function sopCardTitle(w){return `<div class="sop-card-title"><span class="sop-card-tile">${huiIcon('branch')}</span><h3 title="${escapeHTML(w.name)}">${escapeHTML(w.name)}</h3></div>`}
function sopCardPrimary(attr,id,label,icon='',title=''){return `<button type="button" class="sop-card-primary" ${attr}="${escapeHTML(id)}" data-hover-ink-control${title?` title="${escapeHTML(title)}"`:''}>${icon?huiIcon(icon):''}${escapeHTML(label)}</button>`}
function sopCardMoreButton(w){if(catalogGeneric(w)&&!issueProjectWritable(state.projectFilter))return '';return `<button type="button" class="sop-card-more" data-sop-menu="${escapeHTML(w.id)}" data-hover-ink-control aria-haspopup="menu" aria-expanded="false" aria-label="More actions" title="More actions">${huiIcon('more-horizontal')}</button>`}
function sopRunCounts(runs){
  return {
    active:runs.filter(run=>runMatchesFilter(run,'active')).length,
    waiting:runs.filter(run=>runMatchesFilter(run,'waiting')).length
  };
}
function sopWaitingKpi(w,count){
  const label='Awaiting confirmation';
  return count
    ?`<button type="button" class="sop-kpi-link" data-sop-waiting="${escapeHTML(w.id)}" aria-label="${escapeHTML(`View ${count} runs awaiting confirmation for ${w.name}`)}"><b>${count}</b>${label}</button>`
    :`<span><b>0</b>${label}</span>`;
}
function sopRunKpis(w,m,{active,waiting}){
  return `<div class="sop-kpis sop-run-kpis"><span><b>${m.totalRuns||0}</b>${'All runs'}</span><span><b>${m.succeededRuns||0}</b>${'Succeeded'}</span><span${m.failedRuns>0?' class="is-bad"':''}><b>${m.failedRuns||0}</b>${'Failed'}</span><span><b>${active}</b>${'Running'}</span>${sopWaitingKpi(w,waiting)}</div>`;
}
function workflowStepGroups(w){
  const nodes=w?.nodes||[],pending=new Map(nodes.map(node=>[node.id,node]));
  const incoming=new Map(nodes.map(node=>[node.id,0])),outgoing=new Map();
  for(const edge of w?.edges||[]){
    if(!pending.has(edge.source)||!pending.has(edge.target))continue;
    incoming.set(edge.target,incoming.get(edge.target)+1);
    if(!outgoing.has(edge.source))outgoing.set(edge.source,[]);
    outgoing.get(edge.source).push(edge.target);
  }
  const groups=[];
  let ready=nodes.filter(node=>incoming.get(node.id)===0);
  while(ready.length){
    groups.push(ready);
    const next=[];
    for(const node of ready){
      pending.delete(node.id);
      for(const target of outgoing.get(node.id)||[]){
        incoming.set(target,incoming.get(target)-1);
        if(incoming.get(target)===0)next.push(pending.get(target));
      }
    }
    ready=next;
  }
  if(pending.size)groups.push([...pending.values()]);
  return groups;
}
function workflowStepLabel(node){
  const name=node.name||node.id||'Unnamed step';
  return node.type==='approval'?`${name} (${'human confirmation'})`:name;
}
function sopStepPreview(w){
  const steps=workflowStepGroups(w).flat();
  if(!steps.length)return '';
  const text=steps.slice(0,3).map(workflowStepLabel).join(' · ')+(steps.length>3?` · ${`${steps.length} steps total`}`:'');
  const attr=catalogGeneric(w)?'':' data-i18n-data';
  return `<div class="sop-step-preview" title="${escapeHTML(text)}"${attr}>${escapeHTML(text)}</div>`;
}
function workflowStepsHTML(workflow){
  const groups=workflowStepGroups(workflow);
  if(!groups.length)return `<p>${'No steps yet'}</p>`;
  return `<ol class="sop-readiness-steps">${groups.map(group=>`<li>${escapeHTML(group.map(workflowStepLabel).join(', '))}${group.length>1?` <small>${'same stage'}</small>`:''}</li>`).join('')}</ol>`;
}
function workflowReadinessDetails(workflow,check){
  const target={automatic:'Project automatic assignment',runner:check.machine,cloud:'Platform server',cloud_pool:'Platform execution machine pool'}[check.target];
  const location=check.machine&&['automatic','cloud_pool'].includes(check.target)
    ?`${target} · Checked on ${check.machine}`:target;
  const repositories=Array.isArray(check.repositories)
    ?check.repositories.join(', ')||'No repository bound. Uses the task workspace.'
    :'';
  const sandbox=check.autoSandbox?`The run selects a sandbox automatically. ${check.sandbox} is currently available.`:check.sandbox;
  const rows=[
    ['Credentials checked for',check.responsibleUser||'Identity to verify'],
    ['Execution location',location],
    ['Run sandbox',sandbox],
    ['Repository',repositories]
  ].filter(([,value])=>value);
  const warnings=check.warnings||[];
  const requirementKey=row=>`${row.key}:${row.nodeId||''}`;
  const statusByRequirement=new Map((check.requirementChecks||[]).map(row=>[requirementKey(row),row.status]));
  const requirements=genericRequirementRows(workflow).map(row=>({...row,status:statusByRequirement.get(requirementKey(row))||'pending'}));
  const configuredText='Configured',missingText='Missing',pendingText='To verify';
  const credentialLabel=ex=>({
    personal:'Personal credentials',
    platform_shared:'Platform CodeBuddy key',
    runner_login:'Runner account sign-in'
  })[ex?.credentialSource]||'';
  const settingsButton=(key,label)=>`<button type="button" class="button ghost small" data-fix-requirement="${escapeHTML(key)}">${escapeHTML(label)}</button>`;
  const executors=(check.executors||[]).map(ex=>{
    const name=ex.name||ex.kind||'Responsible user’s default executor';
    return `<li class="req-row"><div><b>${escapeHTML(`Executor · ${name}`)}</b>${credentialLabel(ex)?`<p>${credentialLabel(ex)}</p>`:''}</div><span>${ex.configured?configuredText:missingText}</span> ${ex.configured?'':settingsButton('run-executor','Configure executor')}</li>`;
  });
  const declared=requirements.map(row=>{
    const step=row.nodeId&&workflowNodeName(workflow,row.nodeId);
    const effect=row.status==='configured'?'':genericRequirementEffect(row.key);
    const status=row.status==='configured'?configuredText:row.status==='missing'?missingText:pendingText;
    return `<li class="req-row"><div><b>${escapeHTML(row.label)}${step?` · ${escapeHTML(step)}`:''}</b>${row.hint?`<p>${escapeHTML(row.hint)}</p>`:''}${effect?`<p>${escapeHTML(effect)}</p>`:''}</div><span>${status}</span>${row.status!=='configured'&&row.fix?settingsButton(row.key,row.fixLabel):''}</li>`;
  });
  const stepDetails=(check.steps||[]).filter(step=>step.type==='agent').map(step=>{
    const executor=step.executor?.name||step.executor?.kind||'Responsible user’s default executor';
    const status=step.executor?(step.executor.configured?configuredText:missingText):pendingText;
    return `<li>${escapeHTML([workflowStepLabel(step),step.role,executor,status,credentialLabel(step.executor)].filter(Boolean).join(' · '))}</li>`;
  });
  const pending=warnings.length||requirements.some(row=>row.status!=='configured')||!check.responsibleUser;
  return `${check.blocker?`<p class="sop-readiness-blocker"><b>${'Cannot start'}</b> ${escapeHTML(check.blocker)}</p>`:`<p><b>${pending?'Can start with conditions to verify':'Pre-run configuration check passed'}</b></p>`}
    <dl>${rows.map(([label,value])=>`<div><dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>
    ${[...executors,...declared].length?`<ul class="sop-readiness-dependencies">${[...executors,...declared].join('')}</ul>`:''}
    ${warnings.length?`<ul>${warnings.map(warning=>`<li>${escapeHTML(warning)}</li>`).join('')}</ul>`:''}
    ${stepDetails.length?`<details class="sop-readiness-roles"><summary>${'Roles and executors by step'}</summary><ul>${stepDetails.join('')}</ul></details>`:''}`;
}
async function renderWorkflowStartPreflight(host,workflow,options={}){
  if(!host)return;
  const request=Symbol('workflow preflight');
  host.workflowPreflightRequest=request;
  const projectId=options.projectId??(options.draft&&workflow.projectId?workflow.projectId:state.projectFilter??'');
  const project=(state.data?.projects||[]).find(p=>p.id===projectId);
  const repositoryId=options.repositoryId??project?.defaultRepositoryId??'';
  const steps=options.hideSteps?'':`<details class="sop-readiness-graph" ${options.showSteps?'open':''}><summary>${'Workflow steps'}</summary><div data-preflight-steps>${workflowStepsHTML(workflow)}</div></details>`;
  host.innerHTML=`<h2>${escapeHTML(options.heading||'Run requirements')}</h2><div data-preflight-result></div>${steps}`;
  const result=host.querySelector('[data-preflight-result]');
  const current=()=>host.isConnected&&host.workflowPreflightRequest===request;
  options.onResult?.(false);
  const status=document.createElement('div');
  status.className='sop-readiness-status';
  result.append(status);
  if(options.draft){
    result.insertAdjacentHTML('afterbegin',`<p>${'This check uses the unsaved canvas without saving it.'}</p>${options.onSaved?`<button type="button" class="button ghost small" data-check-save>${'Save draft to prepare a run'}</button>`:''}`);
    const save=result.querySelector('[data-check-save]');
    if(save)save.onclick=async()=>{
      save.disabled=true;
      try{
        const saved=await saveWorkflow();
        if(current())options.onSaved?.(saved);
      }catch{
        if(current())save.disabled=false;
      }
    };
  }
  status.textContent='Checking current configuration…';
  try{
    let check;
    if(options.loadCheck){
      check=await options.loadCheck();
    }else{
      const payload={workflowId:workflow.id,projectId,repositoryId};
      if(options.draft)payload.draft=workflow;
      check=await api('/api/runs/preflight',{method:'POST',silent:true,body:JSON.stringify(payload)});
    }
    if(!current())return;
    const selected=options.draft?workflow:(state.data?.workflows||[]).find(w=>w.id===check.workflowId)||workflow;
    const stepList=host.querySelector('[data-preflight-steps]');
    if(stepList)stepList.innerHTML=workflowStepsHTML(Array.isArray(check.steps)?{nodes:check.steps,edges:check.edges}:selected);
    status.innerHTML=workflowReadinessDetails(selected,check);
    status.querySelectorAll('[data-fix-requirement]').forEach(button=>button.onclick=()=>{
      const modal=button.closest('#genericTemplateModal,#runModal');
      modal?.classList.remove('open');
      openGenericRequirementTarget(button.dataset.fixRequirement);
    });
    options.onResult?.(!check.blocker&&!options.draft,check);
  }catch(error){
    if(!current())return;
    status.innerHTML=`<p class="sop-readiness-blocker">${escapeHTML(error.message||'Could not check run requirements')}</p><button type="button" class="button ghost small" data-check-retry>${'Check again'}</button>`;
    status.querySelector('[data-check-retry]').onclick=()=>renderWorkflowStartPreflight(host,workflow,options);
  }
}
function sopStepPreview(w){
  const nodes=Array.isArray(w?.nodes)?w.nodes:[];
  if(!nodes.length)return '';
  const shown=nodes.slice(0,4).map(n=>{
    const gate=n.type==='approval';
    const label=escapeHTML(n.name||n.title||n.type||'Step');
    return `<span class="sop-pipe-node${gate?' is-gate':''}" title="${label}">${label}</span>`;
  }).join('<span class="sop-pipe-arr" aria-hidden="true">→</span>');
  const more=nodes.length>4?`<span class="sop-pipe-more">+${nodes.length-4}</span>`:'';
  return `<div class="sop-step-preview" data-i18n-skip aria-label="Pipeline steps">${shown}${more}</div>`;
}
function sopViewMode(){
  try{return localStorage.getItem('orqestra.sopViewMode')==='list'?'list':'grid'}catch{return 'grid'}
}
function setSOPViewMode(mode){
  const next=mode==='list'?'list':'grid';
  try{localStorage.setItem('orqestra.sopViewMode',next)}catch{}
  renderSOPCatalog();
}
function sopRunCardBody(w,m,counts){
  const health=metricHealth(m,counts.active,counts.waiting);
  const hint=m.totalRuns&&!['active','waiting'].includes(health.key)?`${percent(m.successRate)} success rate`:health.hint;
  const description=w.description||'No workflow description';
  return `${sopCardHead(sopHealthBadge(health),hint,sopStatusBadge(w))}${sopCardTitle(w)}<p title="${escapeHTML(description)}" data-i18n-data>${escapeHTML(description)}</p>${sopStepPreview(w)}${sopRunRequirementChips(w)}${genericRequirementChips(w)}${sopRunKpis(w,m,counts)}`;
}
function openWorkflowDependencies(id,context={}){openRunModal(id,{...context,dependenciesOnly:true})}
function sopDesignerLabel(w){return escapeHTML(`Open LOOP designer: ${w.name}`)}
function projectSOPCard(w,m={},counts={active:0,waiting:0}){
  const recent=formatTimestamp(m.lastRunAt);
  const meta=[w.owner||"No owner",workflowVersionLabel(w),recent?`Last run ${recent}`:"Never run"].filter(Boolean).join(' · ');
  const copied=(w.tags||[]).some(tag=>tag.startsWith('generic-source:'));
  const recovery=copied?`<button type="button" class="sop-status-link sop-dependency-link" data-workflow-dependencies="${escapeHTML(w.id)}">${'View run dependencies'}</button>`:'';
  const shared=w.shared&&issueProjectWritable(w.projectId)?`<button type="button" class="sop-status-link sop-dependency-link" data-revoke-sop-share="${escapeHTML(w.id)}" data-i18n-data>${'Shared · Unshare'}</button>`:'';
  return `<article class="sop-card" data-sop="${escapeHTML(w.id)}" tabindex="0" role="button" data-i18n-skip-attrs="aria-label" aria-label="${sopDesignerLabel(w)}">${sopRunCardBody(w,m,counts)}${recovery}${shared}<div class="sop-card-foot"><span class="sop-card-meta" title="${escapeHTML(meta)}">${escapeHTML(meta)}</span>${sopCardPrimary('data-open-sop',w.id,"Open")}${sopCardMoreButton(w)}</div></article>`;
}
function sharedSOPCard(w,m={},counts={active:0,waiting:0}){
  const source=w.sourceProjectName||(state.data.projects||[]).find(p=>p.id===w.projectId)?.name||w.projectId;
  const from=source?`From ${source}`:'Platform';
  const maintainer=w.owner?`Maintainer ${w.owner}`:'Maintainer unassigned';
  const sharer=w.sharing?.by?`Shared by ${w.sharing.by}`:'Sharer unrecorded';
  const sharedAt=formatTimestamp(w.sharing?.at);
  const provenance=[from,sharer,sharedAt].filter(Boolean).join(' · ');
  const updated=formatTimestamp(w.updatedAt);
  const meta=[maintainer,workflowVersionLabel(w),updated&&`Updated ${updated}`].filter(Boolean).join(' · ');
  return `<article class="sop-card" data-sop="${escapeHTML(w.id)}" tabindex="0" role="button" data-i18n-skip-attrs="aria-label" aria-label="${sopDesignerLabel(w)}">${sopRunCardBody(w,m,counts)}<div class="sop-share-provenance" data-i18n-data>${escapeHTML(provenance)}</div><div class="sop-card-foot"><span class="sop-card-meta" title="${escapeHTML(meta)}">${escapeHTML(meta)}</span>${issueProjectWritable(state.projectFilter)?sopCardPrimary('data-clone-workflow',w.id,"Copy to this project",'copy'):''}</div></article>`;
}
function genericProjectCopy(w){return (state.data?.workflows||[]).find(x=>!catalogGeneric(x)&&x.status!=='archived'&&x.projectId===state.projectFilter&&(x.tags||[]).includes(`generic-source:${w.id}`))}
function genericVersionComparison(w,copy=genericProjectCopy(w)){
  const platform=`v${w.version||1}`;
  const labels=[`Platform ${platform}`];
  if(copy){
    const version=workflowVersionLabel(copy);
    labels.push(version?`Project copy ${version}`:'Project copy draft');
    if(copy.sourceTemplateVersion>0)labels.push(`Copied from platform v${copy.sourceTemplateVersion}`);
  }else labels.push('No project copy');
  return labels.join(' · ');
}
function genericSOPCard(w,m={},counts={active:0,waiting:0}){
  const nodes=w.nodes||[],agentCount=nodes.filter(n=>n.type==='agent').length,gates=nodes.filter(n=>n.type==='approval').length;
  const copy=genericProjectCopy(w);
  const writable=issueProjectWritable(state.projectFilter);
  const primary=copy
    ?sopCardPrimary('data-open-sop',copy.id,"View project copy",'eye')
    :writable
      ?sopCardPrimary('data-adopt-generic',w.id,"Copy to this project",'copy',"After copying it belongs to this project and can be modified freely; it no longer follows platform updates")
      :sopCardPrimary('data-view-generic',w.id,'View template','eye');
  const label=writable
    ?`Use built-in template: ${w.name}`
    :`View built-in template: ${w.name}`;
  const tags=(w.tags||[]).filter(t=>!t.startsWith('generic-source:')).join(' · ')||"Starter templates";
  const versions=genericVersionComparison(w,copy);
  const maintainer=w.owner||'Platform maintained';
  const description=w.description||'Built-in workflow template';
  const purpose=description.trim().match(/^[^\n]+?[.!?](?=\s|$)/u)?.[0]||description;
  const kpis=m.totalRuns||counts.active||counts.waiting?sopRunKpis(w,m,counts):`<div class="sop-kpis"><span><b>${nodes.length}</b>nodes</span><span><b>${agentCount}</b>role nodes</span><span><b>${gates}</b>manual gates</span><span><b>v${w.version||1}</b>version</span></div>`;
  return `<article class="sop-card generic" data-generic-id="${escapeHTML(w.id)}" tabindex="0" role="button" aria-label="${escapeHTML(label)}">${sopCardHead(sopStatusBadge(w),versions,'')}${sopCardTitle(w)}<p title="${escapeHTML(description)}" data-i18n-data>${escapeHTML(purpose)}</p>${sopStepPreview(w)}${sopRunRequirementChips(w)}${genericRequirementChips(w)}${kpis}<div class="sop-card-foot"><span class="sop-card-meta" title="${escapeHTML(`${maintainer} · ${tags}`)}"><span class="sop-card-tag">${escapeHTML(maintainer)}</span>${escapeHTML(tags)}</span>${primary}${sopCardMoreButton(w)}</div></article>`;
}
function sopCatalogCard(w,metrics,live){
  const m=metrics.get(w.id)||{},counts=sopRunCounts(live.filter(r=>r.workflowId===w.id));
  if(catalogGeneric(w))return genericSOPCard(w,m,counts);
  return catalogOwned(w.projectId)?projectSOPCard(w,m,counts):sharedSOPCard(w,m,counts);
}
// --- LOOP template cards: ⋯ menu --------------------------------------------
const SOP_MENU_ACTIONS={
  share:{hook:'data-share-workflow',run:id=>toggleShare('workflow',id)},
  archive:{hook:'data-archive-workflow',run:id=>changeWorkflowArchive(id,true)},
  restore:{hook:'data-restore-workflow',run:id=>changeWorkflowArchive(id,false)},
  dependencies:{hook:'data-workflow-dependencies',run:id=>openWorkflowDependencies(id)},
  delete:{hook:'data-delete-workflow',run:id=>deleteWorkflow(id)},
  run:{hook:'data-run-generic',run:id=>openRunModal(id)},
  edit:{hook:'data-edit-generic',run:id=>openGenericTemplateEditor(id)}
};
function sopCardMenuItems(w){
  if(!w)return [];
  if(catalogGeneric(w)){
    if(!issueProjectWritable(state.projectFilter))return [];
    return [{action:'run',label:"Run now",icon:'play'},...(isPlatformAdmin()?[{action:'edit',label:"Edit template",icon:'edit'}]:[])];
  }
  if(!catalogOwned(w.projectId))return [];
  const actions=[{action:'dependencies',label:'View run dependencies',icon:'check'}];
  if(!issueProjectWritable(w.projectId))return actions;
  if(w.status==='archived')actions.push({action:'restore',label:'Restore as draft',icon:'refresh'});
  else actions.push(
    {action:'share',label:w.shared?"Unshare":"Share with other projects",icon:w.shared?'close':'arrow-up'},
    {action:'archive',label:'Archive',icon:'layers'});
  return [...actions,'-',{action:'delete',label:"Delete",icon:'trash',danger:true}];
}
async function changeWorkflowArchive(id,archive){
  if(state.workflow?.id===id&&state.workflowDirty)return toast('Save or discard your canvas changes first');
  try{
    const workflow=await catalogItemFull('workflow',id);
    if(!catalogOwned(workflow.projectId)||(workflow.status==='archived')===archive)return;
    if(!(await afConfirm({
      title:archive?'Archive LOOP':'Restore LOOP',
      message:archive
        ?'Archiving prevents new runs and keeps run history. You can restore this LOOP from Archived.'
        :'Restore this LOOP as a draft to edit or run it again.',
      confirmText:archive?'Archive':'Restore'
    })))return;
    const saved=await api('/api/workflows',{method:'PUT',body:JSON.stringify({...workflow,status:archive?'archived':'draft'})});
    replaceCatalogItem('workflow',saved);
    if(state.workflow?.id===id){markWorkflowClean();renderWorkflowMeta();renderCanvas();renderProperties()}
    renderSOPCatalog();
    toast(archive?'LOOP archived':'LOOP restored as a draft');
  }catch(error){toast(error.message)}
}
function sopCardMenuHTML(w){
  return sopCardMenuItems(w).map(item=>item==='-'?'<span class="sop-popover-sep" role="separator"></span>':`<button type="button" role="menuitem" tabindex="-1" class="issue-popover-item${item.danger?' danger':''}" data-sop-action="${item.action}" ${SOP_MENU_ACTIONS[item.action].hook}="${escapeHTML(w.id)}">${huiIcon(item.icon,'popover-icon')}${escapeHTML(item.label)}</button>`).join('');
}
let sopMenuPopover=null,sopMenuTrigger=null;
function ensureSOPMenuPopover(){
  if(sopMenuPopover)return sopMenuPopover;
  const menu=document.createElement('div');
  menu.id='sopActionPopover';
  menu.className='issue-action-popover sop-action-popover';
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label','LOOP more actions');
  menu.hidden=true;
  document.body.appendChild(menu);
  menu.addEventListener('click',e=>{
    const item=e.target.closest('[data-sop-action]');if(!item)return;
    e.stopPropagation();
    const action=SOP_MENU_ACTIONS[item.dataset.sopAction],id=item.getAttribute(action?.hook||'');
    hideSOPCardMenu(true);
    if(action&&id)action.run(id);
  });
  menu.addEventListener('keydown',e=>{
    const items=[...menu.querySelectorAll('[role="menuitem"]')],i=items.indexOf(document.activeElement);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      const n=items.length,down=e.key==='ArrowDown';if(!n)return;
      items[i<0?(down?0:n-1):(i+(down?1:n-1))%n].focus();
    }
    else if(e.key==='Home'||e.key==='End'){e.preventDefault();items[e.key==='Home'?0:items.length-1]?.focus()}
    else if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();e.stopPropagation();hideSOPCardMenu(true)}
  });
  document.addEventListener('click',e=>{
    if(menu.hidden||menu.contains(e.target)||e.target.closest?.('[data-sop-menu]'))return;
    hideSOPCardMenu();
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden)hideSOPCardMenu(true)});
  window.addEventListener('resize',()=>hideSOPCardMenu(),{passive:true});
  window.addEventListener('scroll',e=>{if(!menu.contains(e.target))hideSOPCardMenu()},{passive:true,capture:true});
  sopMenuPopover=menu;
  return menu;
}
function hideSOPCardMenu(restoreFocus=false){
  if(!sopMenuPopover||sopMenuPopover.hidden)return;
  const trigger=sopMenuTrigger;
  sopMenuPopover.hidden=true;
  sopMenuPopover.innerHTML='';
  sopMenuTrigger=null;
  trigger?.setAttribute('aria-expanded','false');
  if(restoreFocus&&trigger?.isConnected)trigger.focus({preventScroll:true});
}
function positionSOPCardMenu(){
  const menu=sopMenuPopover,trigger=sopMenuTrigger;if(!menu||!trigger)return;
  const r=trigger.getBoundingClientRect(),w=menu.offsetWidth||188,h=menu.offsetHeight||88;
  const left=Math.max(8,Math.min(r.right-w,window.innerWidth-w-8));
  let top=r.bottom+6;
  if(top+h>window.innerHeight-8)top=Math.max(8,r.top-h-6);
  menu.style.left=`${Math.round(left)}px`;
  menu.style.top=`${Math.round(top)}px`;
}
function showSOPCardMenu(trigger){
  const menu=ensureSOPMenuPopover();
  if(!menu.hidden&&sopMenuTrigger===trigger)return hideSOPCardMenu(true);
  hideSOPCardMenu();
  if(typeof hideIssueActionMenu==='function')hideIssueActionMenu();
  const w=(state.data?.workflows||[]).find(x=>x.id===trigger.dataset.sopMenu);
  const html=w?sopCardMenuHTML(w):'';
  if(!html)return;
  menu.innerHTML=html;
  window.AgentFlowHarnessIcons?.hydrate?.(menu);
  menu.hidden=false;
  sopMenuTrigger=trigger;
  trigger.setAttribute('aria-expanded','true');
  positionSOPCardMenu();
  menu.querySelector('[role="menuitem"]')?.focus({preventScroll:true});
}
// A metrics refresh replaces the card markup; keep an open menu attached to the new ⋯.
function syncSOPCardMenu(root){
  if(!sopMenuPopover||sopMenuPopover.hidden||sopMenuTrigger?.isConnected)return;
  const id=sopMenuTrigger?.dataset.sopMenu;
  const next=[...root.querySelectorAll('.sop-card:not(.is-leaving) [data-sop-menu]')].find(b=>b.dataset.sopMenu===id);
  if(!next)return hideSOPCardMenu();
  sopMenuTrigger=next;
  next.setAttribute('aria-expanded','true');
  positionSOPCardMenu();
}
// --- LOOP template cards: motion ---------------------------------------------
// Cards enter once per reveal context (view activation + scope + filter + sort);
// content refreshes inside the same context only move cards whose slot changed.
const sopCatalogMotion=(()=>{
  const seen=new Set(),entering=new Map();
  const reduced=typeof window!=='undefined'&&typeof window.matchMedia==='function'?window.matchMedia('(prefers-reduced-motion: reduce)'):{matches:false};
  const now=()=>typeof performance!=='undefined'?performance.now():Date.now();
  const enterMs=550,stepMs=30,maxIndex=10;
  let activation=0,played=-1,context=null;
  const keyOf=el=>el.dataset.sop?`sop:${el.dataset.sop}`:el.dataset.genericId?`generic:${el.dataset.genericId}`:'';
  const liveCards=root=>[...root.querySelectorAll('.sop-card:not(.is-leaving)')];
  const visible=root=>root.getClientRects().length>0;
  function snapshot(root){
    const cards=new Map();
    if(!visible(root))return {cards,visible:false};
    liveCards(root).forEach(el=>{const key=keyOf(el);if(key)cards.set(key,{el,rect:el.getBoundingClientRect()})});
    return {cards,host:root.getBoundingClientRect(),visible:true};
  }
  function enter(el,key,index,elapsed=0){
    el.style.setProperty('--card-index',String(index));
    if(elapsed)el.style.animationDelay=`${Math.min(index,maxIndex)*stepMs-elapsed}ms`;
    el.classList.add('is-entering');
    el.addEventListener('animationend',function done(e){if(e.target!==el)return;el.classList.remove('is-entering');el.style.animationDelay='';entering.delete(key);el.removeEventListener('animationend',done)});
  }
  function flip(el,dx,dy){
    el.style.transition='none';
    el.style.transform=`translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(!el.isConnected)return;
      el.style.transition='transform .58s var(--hui-ease-flow), box-shadow .4s var(--hui-ease-flow), border-color .3s var(--hui-ease-flow)';
      el.style.transform='';
      setTimeout(()=>{if(!el.style.transform)el.style.transition=''},640);
    }));
  }
  function leave(root,before,keep){
    before.cards.forEach((prev,key)=>{
      if(keep.has(key))return;
      const ghost=prev.el;
      ghost.classList.remove('is-entering');
      ghost.classList.add('is-leaving');
      ghost.setAttribute('aria-hidden','true');
      ghost.setAttribute('inert','');
      ghost.removeAttribute('tabindex');
      Object.assign(ghost.style,{left:`${prev.rect.left-before.host.left}px`,top:`${prev.rect.top-before.host.top}px`,width:`${prev.rect.width}px`,height:`${prev.rect.height}px`,transform:'',transition:'',animationDelay:''});
      root.appendChild(ghost);
      const remove=()=>ghost.remove();
      ghost.addEventListener('animationend',remove,{once:true});
      setTimeout(remove,260);
    });
  }
  function play(root,before,revealKey){
    const ctx=`${activation}|${revealKey}`,replay=ctx!==context;
    context=ctx;
    if(replay){seen.clear();entering.clear()}
    // Cards left over from before the view was re-entered are not on screen to move from.
    if(played!==activation)before={cards:new Map(),visible:false};
    played=activation;
    const cards=liveCards(root);
    if(reduced.matches||!visible(root)){
      if(visible(root))cards.forEach(el=>seen.add(keyOf(el)));
      return;
    }
    const t=now(),keep=new Set(cards.map(keyOf));
    let index=0;
    cards.forEach(el=>{
      const key=keyOf(el),prev=before.visible?before.cards.get(key):null,running=entering.get(key);
      if(prev&&running&&t-running.start<enterMs+Math.min(running.index,maxIndex)*stepMs){
        enter(el,key,running.index,t-running.start);
      }else if(prev){
        entering.delete(key);
        const r=el.getBoundingClientRect(),dx=prev.rect.left-r.left,dy=prev.rect.top-r.top;
        if(Math.abs(dx)>.5||Math.abs(dy)>.5)flip(el,dx,dy);
      }else if(!seen.has(key)){
        entering.set(key,{start:t,index});
        enter(el,key,index++);
      }
      seen.add(key);
    });
    if(before.visible)leave(root,before,keep);
  }
  return {snapshot,play,reset(){activation++;seen.clear();entering.clear()},get reduced(){return reduced.matches}};
})();
function sopCatalogFocus(root){
  const el=document.activeElement;
  if(!el||!root.contains(el))return null;
  const card=el.closest('.sop-card');if(!card)return null;
  const part=el===card?'':['[data-sop-menu]','[data-sop-waiting]','[data-workflow-dependencies]','.sop-card-primary'].find(selector=>el.matches(selector));
  return {sop:card.dataset.sop||'',generic:card.dataset.genericId||'',part};
}
function restoreSOPCatalogFocus(root,focus){
  if(!focus)return;
  const card=liveSOPCards(root).find(c=>(focus.sop&&c.dataset.sop===focus.sop)||(focus.generic&&c.dataset.genericId===focus.generic));
  (card&&focus.part?card.querySelector(focus.part):card)?.focus({preventScroll:true});
}
function liveSOPCards(root){return [...root.querySelectorAll('.sop-card:not(.is-leaving)')]}
function openSOPDesigner(id,missing='LOOP does not exist or was deleted'){
  const wf=(state.data.workflows||[]).find(x=>x.id===id);
  if(!wf){toast(missing);return false}
  if(state.workflow?.id!==id){
    if(state.workflowDirty)return switchFlowWorkflow(id).then(switched=>{
      if(switched)switchView('flow');
      return switched;
    });
    state.workflow=clone(wf);
    state.selectedNode=null;
    if(typeof markWorkflowClean==='function')markWorkflowClean();
    if(typeof flowHistory!=='undefined')flowHistory.clear();
  }
  switchView('flow');
  if(!state.workflowDirty&&typeof syncWorkflowFromServer==='function')void syncWorkflowFromServer(id);
  return true;
}
function activateSOPCard(card){
  if(card.dataset.genericId)openGenericTemplateModal(card.dataset.genericId);
  else if(card.dataset.sop)openSOPDesigner(card.dataset.sop);
}
function bindSOPCatalogEvents(root){
  if(root.dataset.sopEvents)return;
  root.dataset.sopEvents='1';
  root.addEventListener('click',e=>{
    const card=e.target.closest('.sop-card');
    if(!card||card.classList.contains('is-leaving'))return;
    const btn=e.target.closest('button');
    if(btn){
      e.stopPropagation();
      if(btn.dataset.sopMenu)return showSOPCardMenu(btn);
      hideSOPCardMenu();
      if(btn.dataset.openSop)openSOPDesigner(btn.dataset.openSop,"Project copy doesn't exist or was deleted");
      else if(btn.dataset.sopWaiting)openScopedRunList('waiting',btn.dataset.sopWaiting);
      else if(btn.dataset.workflowDependencies)openWorkflowDependencies(btn.dataset.workflowDependencies);
      else if(btn.dataset.revokeSopShare)toggleShare('workflow',btn.dataset.revokeSopShare,false);
      else if(btn.dataset.cloneWorkflow)cloneWorkflow(btn.dataset.cloneWorkflow);
      else if(btn.dataset.adoptGeneric||btn.dataset.viewGeneric)openGenericTemplateModal(btn.dataset.adoptGeneric||btn.dataset.viewGeneric);
      return;
    }
    hideSOPCardMenu();
    activateSOPCard(card);
  });
  root.addEventListener('keydown',e=>{
    if((e.key!=='Enter'&&e.key!==' ')||!e.target.matches?.('.sop-card:not(.is-leaving)'))return;
    e.preventDefault();
    hideSOPCardMenu();
    activateSOPCard(e.target);
  });
}
async function openGenericTemplateEditor(id){
  const w=(state.data?.workflows||[]).find(x=>x.id===id&&catalogGeneric(x));
  if(!w)return toast("Template doesn't exist or was removed");
  if(!isPlatformAdmin())return toast("Only platform admins can edit general templates");
  if(await openSOPDesigner(id))await refreshGenericWorkflowRoles();
}
async function openGenericTemplateModal(id){
  const w=(state.data?.workflows||[]).find(x=>x.id===id&&catalogGeneric(x));
  if(!w)return toast("Template doesn't exist or was removed");
  state.genericTemplateId=id;
  const writable=issueProjectWritable(state.projectFilter);
  $('#confirmGenericTemplate').hidden=!writable;
  $('#runGenericTemplateDirect').hidden=!writable;
  $('#genericTemplateActionHint').hidden=!writable;
  $('#genericTemplateTitle').textContent=writable
    ?`Use "${w.name}"`
    :`View "${w.name}"`;
  $('#genericTemplateIntro').textContent=w.description||'Built-in workflow template.';
  const nodes=w.nodes||[],agentCount=nodes.filter(n=>n.type==='agent').length,gates=nodes.filter(n=>n.type==='approval').length;
  $('#genericTemplateStructure').innerHTML=`<span>${escapeHTML(genericVersionComparison(w))}</span><span>${nodes.length} nodes</span><span>${agentCount} role nodes</span><span>${gates} manual gates</span>${nodes.some(n=>n.id==='mr')?'<span class="highlight">Includes "Create PR" node</span>':''}`;
  $('#genericTemplateModal').classList.add('open');
  await renderWorkflowStartPreflight($('#genericTemplateRequirements'),w,{heading:'Requirements for running the template'});
}
function openGenericRequirementTarget(key){
  if(key==='run-executor'){
    $('#genericTemplateModal').classList.remove('open');
    return gotoCredential('executors');
  }
  const meta=GENERIC_REQUIREMENT_CHECKS[key];if(!meta)return;
  $('#genericTemplateModal').classList.remove('open');
  if(key==='gongfeng-git-token')return gotoCredential('gitHttpCredentials');
  if(meta.fix==='mcp'){
    const query=key==='tapd-mcp'?'tapd':'gongfeng';
    state.mcpScope='project';state.mcpQuery=query;
    const input=$('#mcpMarketSearch');if(input)input.value=query;
    switchView('mcp');
    toast(query==='tapd'?"Add the TAPD MCP under Capabilities › MCP, then return to the generic template to check the status":"Add the Gongfeng MCP under Capabilities › MCP, then return to the generic template to check the status");
    return;
  }
  switchView('settings');
  toast("After configuring in “Personal credentials”, reopen the general template to see the latest status");
}
async function adoptGenericTemplate(){
  const src=(state.data?.workflows||[]).find(w=>w.id===state.genericTemplateId&&catalogGeneric(w));
  if(!src)return toast("Template doesn't exist or was removed");
  if(!state.projectFilter)return toast("Select a project at the top first");
  if(!issueProjectWritable(state.projectFilter))return toast('Read-only access to this project');
  const button=$('#confirmGenericTemplate');button.disabled=true;button.textContent="Copying…";
  try{
    const copied=await api(`/api/workflows/${encodeURIComponent(src.id)}/clone`,{method:'POST',body:JSON.stringify({id:uid('sop'),name:src.name.replace(/^(?:Generic|General)\s+/i,''),owner:src.owner||'',projectId:state.projectFilter})});
    prepareWorkflowCopy(copied,true);
    state.workflow=clone(copied);state.selectedNode=null;state.sopScope='project';markWorkflowClean();
    $('#genericTemplateModal').classList.remove('open');
    renderAll();switchView('flow');
    notifyWorkflowCopy(await reloadCopiedWorkflowRoles(copied),copied);
  }catch(e){toast(e.message||"Failed to copy template")}
  finally{button.disabled=false;button.textContent="Copy to this project"}
}
function sopCatalogEmptyMessage(scope, writable, hasDefault){
  if(scope==='generic')return 'Built-in templates are temporarily unavailable.';
  if(scope==='shared')return 'No LOOPs have been shared with this project. Templates shared by other projects will appear here.';
  if(scope==='archived')return 'This project has no archived LOOPs.';
  if(!writable){
    return hasDefault
      ?'This project has no custom LOOPs. View the default LOOP above.'
      :'This project has no LOOPs to view yet.';
  }
  return hasDefault
    ?'This project has no custom LOOPs. Use the default above or copy a template to get started.'
    :'Create a LOOP or copy a shared or built-in template to get started.';
}
function renderSOPCatalog(){
  const writable=issueProjectWritable(state.projectFilter);
  const create=$('#newSOP');if(create)create.hidden=!writable;
  renderCatalogScopes();
  let workflows=scopedWorkflows();
  const metrics=new Map((state.data.workflowMetrics||[]).map(m=>[m.workflowId,m]));
  const live=liveRuns();
  const all=[...metrics.values()],totalRuns=all.reduce((n,m)=>n+(m.totalRuns||0),0),succeeded=all.reduce((n,m)=>n+(m.succeededRuns||0),0),failed=all.reduce((n,m)=>n+(m.failedRuns||0),0),tokens=all.reduce((n,m)=>n+(m.totalTokens||0),0);
  const {active,waiting}=sopRunCounts(live);
  const scopeLabels={project:["Projects",'project'],shared:["Shared",'shared'],generic:["General",'built-in'],archived:["Archived",'archived']};
  const [scopeZh,scopeEn]=scopeLabels[state.sopScope]||scopeLabels.project;
  const scopeCount=workflows.length;
  const scopeSummary=`${scopeCount} ${scopeEn} ${scopeCount===1?'LOOP':'LOOPs'}`;
  $('#sopOverview').innerHTML=`<div class="overview-metric primary"><span>Project runs</span><b>${totalRuns}</b><small>${scopeSummary}</small></div><div class="overview-metric success"><span>Completed</span><b>${succeeded}</b><small>${totalRuns?percent(succeeded*100/totalRuns):"No runs yet"}</small></div><div class="overview-metric live"><span>${'Running'}</span><b>${active}</b></div><div class="overview-metric"><span>${'Awaiting confirmation'}</span><b>${waiting}</b>${waiting?`<button type="button" class="sop-status-link" data-project-waiting>${'View runs awaiting confirmation'}</button>`:''}</div><div class="overview-metric danger${failed>0?' is-bad':''}"><span>Failed runs</span><b>${failed}</b><small>${totalRuns?percent(failed*100/totalRuns):'0%'}</small></div><div class="overview-metric"><span>Token usage</span><b>${formatTokens(tokens)}</b><small>Project cumulative</small></div>`;
  const waitingLink=$('#sopOverview [data-project-waiting]');
  if(waitingLink)waitingLink.onclick=()=>openScopedRunList('waiting');
  const filter=$('#sopHealthFilter')?.value||'all',sort=$('#sopSort')?.value||'recent';
  if(filter!=='all')workflows=workflows.filter(w=>{
    const counts=sopRunCounts(live.filter(r=>r.workflowId===w.id));
    if(filter==='active'||filter==='waiting')return counts[filter]>0;
    return metricHealth(metrics.get(w.id),counts.active,counts.waiting).key===filter;
  });
  workflows.sort((a,b)=>{const x=metrics.get(a.id)||{},y=metrics.get(b.id)||{};if(sort==='runs')return (y.totalRuns||0)-(x.totalRuns||0);if(sort==='closure')return (y.closureRate||0)-(x.closureRate||0);if(sort==='failures')return (y.failedRuns||0)-(x.failedRuns||0);return new Date(y.lastRunAt||0)-new Date(x.lastRunAt||0)});
  $('#sopStats').innerHTML=`<span class="issue-stat">${workflows.length} LOOPs</span><span class="issue-stat">${workflows.filter(w=>w.status==='published').length} published</span><span class="issue-stat">${new Set(workflows.map(w=>w.owner).filter(Boolean)).size} owners</span>`;
  const defaultHost=$('#sopProjectDefault');
  const project=(state.data?.projects||[]).find(p=>p.id===state.projectFilter);
  const projectDefault=(state.data?.workflows||[]).find(w=>w.id===project?.workflowId);
  if(defaultHost){
    defaultHost.hidden=!projectDefault;
    defaultHost.textContent=projectDefault?`Project default LOOP · ${projectDefault.name}`:'';
    defaultHost.onclick=()=>catalogGeneric(projectDefault)?openGenericTemplateModal(projectDefault.id):openSOPDesigner(projectDefault.id);
  }
  const empty=sopCatalogEmptyMessage(state.sopScope, writable, !!projectDefault);
  const emptyText=filter!=='all'&&scopedWorkflows().length?"No LOOPs match this filter. Switch the health filter to see all of them.":empty;
  const sopCatalog=$('#sopCatalog');
  const mode=sopViewMode();
  sopCatalog.classList.toggle('is-list',mode==='list');
  sopCatalog.dataset.viewMode=mode;
  const toggle=$('#sopViewToggle');
  if(toggle){
    toggle.querySelectorAll('[data-sop-view]').forEach(btn=>{
      const on=btn.dataset.sopView===mode;
      btn.classList.toggle('active',on);
      btn.setAttribute('aria-pressed',on?'true':'false');
      if(!btn.dataset.boundView){
        btn.dataset.boundView='1';
        btn.addEventListener('click',()=>setSOPViewMode(btn.dataset.sopView));
      }
    });
  }
  bindSOPCatalogEvents(sopCatalog);
  const before=sopCatalogMotion.snapshot(sopCatalog),focus=sopCatalogFocus(sopCatalog);
  sopCatalog.innerHTML=workflows.map(w=>sopCatalogCard(w,metrics,live)).join('')||`<div class="empty-properties sop-empty">${huiIcon('workflow-empty')}<b>${emptyText}</b></div>`;
  window.AgentFlowHarnessIcons?.hydrate?.(sopCatalog);
  sopCatalogMotion.play(sopCatalog,before,[state.projectFilter,state.sopScope,filter,sort].join('|'));
  restoreSOPCatalogFocus(sopCatalog,focus);
  syncSOPCardMenu(sopCatalog);
}
async function refreshWorkflowMetrics(){try{const opt={silent:true};const [metrics,runs,workflows]=await Promise.all([api('/api/workflow-metrics'+projectQuery(),opt),api('/api/runs',opt),api('/api/workflows',opt).catch(()=>null)]);state.data.workflowMetrics=metrics;if(Array.isArray(workflows)){state.data.workflows=workflows;if(state.workflow?.id&&!state.workflowDirty){const fresh=workflows.find(w=>w.id===state.workflow.id);if(fresh&&(fresh.revision||0)>(state.workflow.revision||0)){state.workflow=clone(fresh);state.workflowSaved=clone(fresh)}}}state.data.runs=runs;updateApprovalBadge();renderSOPCatalog()}catch(e){toast(e.message)}}

