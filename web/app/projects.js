function renderProjectSwitcher(){
  const projects=state.data.projects||[];
  const switcher=$('#projectSwitcher');if(!switcher)return;
  if(!projects.some(p=>p.id===state.projectFilter))state.projectFilter=defaultProjectId(projects,state.currentUser?.id);
  const current=projects.find(p=>p.id===state.projectFilter);
  const ordered=current?[current,...projects.filter(p=>p!==current)]:projects;
  switcher.innerHTML=ordered.map(p=>`<option value="${escapeHTML(p.id)}" ${p.id===state.projectFilter?'selected':''} data-i18n-skip>${escapeHTML(p.key||'PROJECT')} · ${escapeHTML(projectDisplayName(p))}</option>`).join('')||'<option value="">No projects</option>';
  window.enhanceSelect?.(switcher);
}
function renderProjectContext(projectIssues,ready=true){
  const projects=state.data.projects||[],project=projects.find(p=>p.id===state.projectFilter);renderProjectSwitcher();
  $('#projectContextMark').textContent=(project?.key||project?.name||'P').slice(0,2).toUpperCase();$('#projectContextMark').style.background=safeColor(project?.color);
  $('#projectContextName').textContent=project?projectDisplayName(project):"No projects";$('#projectContextDescription').textContent=project?.description||"Workspace data switches with the project";
  const active=projectIssues.filter(i=>issueMatchesRunFilter(i,'active')).length,attention=projectIssues.filter(issueNeedsMe).length,pendingMRs=projectIssues.reduce((n,i)=>n+pendingDeliveryMRCount(i),0),repo=(state.data.repositories||[]).find(r=>r.id===project?.defaultRepositoryId);
  const repoCount=(state.data.repositories||[]).filter(r=>r.projectId===project?.id).length;
  const count=value=>ready?value:'—';
  $('#projectContextMetrics').innerHTML=`<button type="button" data-issue-filter="" class="${!state.issueRunFilter?'on':''}"><span>Requirements</span><b>${count(projectIssues.length)}</b></button><button type="button" data-issue-filter="active" class="${state.issueRunFilter==='active'?'on':''}"><span>In progress</span><b>${count(active)}</b></button><button type="button" data-issue-filter="attention" class="${attention?'danger':''} ${state.issueRunFilter==='attention'?'on':''}" title="Click to filter requirements awaiting your approval, needing clarification confirmation, failed, or interrupted"><span>Needs attention</span><b>${count(attention)}</b></button><button type="button" data-issue-filter="mr" class="${state.issueRunFilter==='mr'?'on':''}" title="Open MRs not yet merged (counted by MR; click to view related requirements)"><span>Pending MRs</span><b>${count(pendingMRs)}</b></button><div class="project-default-sop"><span>Repositories (${repoCount})</span><b title="${escapeHTML(repo?.gongfengProjectId||"Not bound")}">Default: ${escapeHTML(repo?.name||"Not bound")}</b></div>`;
  $('#projectContextMetrics').querySelectorAll('[data-issue-filter]').forEach(btn=>btn.onclick=()=>setIssueRunFilter(btn.dataset.issueFilter));
}
function clarificationNeedsConfirm(i){
  const c=i?.clarification||{};
  if(c.status!=='ready')return false;
  if(c.writeBackStatus!=='pending')return false;
  return (i.source==='tapd'||i.source==='gongfeng')&&!!i.externalRef;
}
function userCombobox(name,selected,emptyLabel="Select a user",attributes=''){
  const current=userById(selected),label=current?userDisplay(current):emptyLabel;
  const options=(state.data.users||[]).map(u=>`<button type="button" class="user-combobox-option${Number(u.id)===Number(selected)?' selected':''}" data-user-option="${u.id}" data-search="${escapeHTML(`${u.loginName||''} ${u.chineseName||''}`.toLowerCase())}"><span>${escapeHTML(userDisplay(u))}</span>${Number(u.id)===Number(selected)?'<i>✓</i>':''}</button>`).join('');
  return `<div class="user-combobox" data-user-combobox><input type="hidden" name="${escapeHTML(name)}" value="${selected?escapeHTML(String(selected)):''}" ${attributes}><button type="button" class="user-combobox-trigger" data-user-combobox-trigger aria-haspopup="listbox" aria-expanded="false"><span>${escapeHTML(label)}</span><i>⌄</i></button><div class="user-combobox-panel" data-user-combobox-panel hidden><input type="search" data-user-combobox-search placeholder="Search by name or login" autocomplete="off"><div class="user-combobox-options" role="listbox">${options}</div><p class="user-combobox-empty" hidden>No matching users</p></div></div>`;
}
function bindUserSearches(root=document){
  if(!document.body.dataset.userComboboxBound){document.body.dataset.userComboboxBound='true';document.addEventListener('click',()=>document.querySelectorAll('[data-user-combobox].is-open').forEach(box=>{box.classList.remove('is-open');const panel=box.querySelector('[data-user-combobox-panel]'),trigger=box.querySelector('[data-user-combobox-trigger]');if(panel)panel.hidden=true;if(trigger)trigger.setAttribute('aria-expanded','false')}))}
  root.querySelectorAll('[data-user-combobox]').forEach(box=>{
    const value=box.querySelector('input[type="hidden"]'),trigger=box.querySelector('[data-user-combobox-trigger]'),panel=box.querySelector('[data-user-combobox-panel]'),search=box.querySelector('[data-user-combobox-search]'),empty=box.querySelector('.user-combobox-empty');
    const close=()=>{panel.hidden=true;box.classList.remove('is-open');trigger.setAttribute('aria-expanded','false')};
    trigger.onclick=e=>{e.stopPropagation();document.querySelectorAll('[data-user-combobox].is-open').forEach(other=>{if(other!==box){other.classList.remove('is-open');const p=other.querySelector('[data-user-combobox-panel]');if(p)p.hidden=true;other.querySelector('[data-user-combobox-trigger]')?.setAttribute('aria-expanded','false')}});const opening=panel.hidden;panel.hidden=!opening;box.classList.toggle('is-open',opening);trigger.setAttribute('aria-expanded',String(opening));if(opening){search.value='';box.querySelectorAll('[data-user-option]').forEach(o=>o.hidden=false);empty.hidden=true;setTimeout(()=>search.focus(),0)}};
    trigger.addEventListener('click',()=>{if(panel.hidden)return;const rect=trigger.getBoundingClientRect(),below=window.innerHeight-rect.bottom-14,above=rect.top-14,up=below<240&&above>below,height=Math.min(250,Math.max(100,up?above:below));Object.assign(panel.style,{position:'fixed',left:rect.left+'px',right:'auto',width:rect.width+'px',top:up?'auto':(rect.bottom+5)+'px',bottom:up?(window.innerHeight-rect.top+5)+'px':'auto'});box.querySelector('.user-combobox-options').style.maxHeight=Math.max(50,height-55)+'px'});
    panel.onclick=e=>e.stopPropagation();search.onclick=e=>e.stopPropagation();
    search.oninput=()=>{const query=search.value.trim().toLowerCase();let visible=0;box.querySelectorAll('[data-user-option]').forEach(option=>{option.hidden=Boolean(query&&!String(option.dataset.search||'').includes(query));if(!option.hidden)visible++});empty.hidden=visible>0};
    box.querySelectorAll('[data-user-option]').forEach(option=>option.onclick=e=>{e.stopPropagation();value.value=option.dataset.userOption;trigger.querySelector('span').textContent=option.querySelector('span').textContent;box.querySelectorAll('[data-user-option]').forEach(o=>{const selected=o===option;o.classList.toggle('selected',selected);o.setAttribute('aria-selected',String(selected));o.querySelector('i')?.remove();if(selected){const mark=document.createElement('i');mark.textContent='✓';o.append(mark)}});const avatar=box.closest('.member-row')?.querySelector('.member-avatar'),user=userById(value.value);if(avatar)avatar.innerHTML=userAvatarHTML(user,48);value.dispatchEvent(new Event('change',{bubbles:true}));close()});
    box.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
  });
}
// Project admin has two levels: #/projects lists cards, #/projects/<id>[/<tab>] edits one project.
const PROJECT_ADMIN_TABS=[{id:'basic',label:"Basic info"},{id:'repos',label:"Repos"},{id:'members',label:"Project members"},{id:'factory',label:"Factory & Holdouts"},{id:'tapd',label:"Advanced settings"}];
// TAPD is a legacy tracker: its settings appear only once the platform has a TAPD integration or the project already uses one.
function tapdIntegrationAvailable(project){
  if(project&&(String(project.tapdWorkspaceId||'').trim()||String(project.tapdIterationId||'').trim()))return true;
  if(String(state.data?.syncConfig?.tapdMcpUrl||'').trim())return true;
  return (state.data?.mcpServers||[]).some(s=>['70','tapd'].includes(String(s.marketId||'')));
}
const PROJECT_SWATCHES=['#536dfe','#5b8cff','#7c3aed','#0ea5e9','#10b981','#f59e0b','#ef4444','#ec4899'];
const PA_ICON_PATHS={
  plus:'<path d="M12 5v14M5 12h14"/>',
  arrow:'<path d="m9 6 6 6-6 6"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  repo:'<circle cx="6" cy="6" r="2.3"/><circle cx="6" cy="18" r="2.3"/><circle cx="18" cy="8" r="2.3"/><path d="M6 8.3v7.4M18 10.3c0 3.4-4.5 3.6-9.8 6"/>',
  flow:'<rect x="3" y="4" width="6" height="6" rx="1.5"/><rect x="15" y="14" width="6" height="6" rx="1.5"/><path d="M9 7h4a2 2 0 0 1 2 2v5"/>',
  alert:'<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  tapd:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5"/>',
  edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash:'<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  branch:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 4-6 4-11 8"/>',
  merge:'<circle cx="6" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="M6 7v12M6 11c0 4 4 8 10 8"/>',
  ext:'<path d="M14 4h6v6M20 4l-9 9M19 14v6H4V5h6"/>',
  x:'<path d="M18 6 6 18M6 6l12 12"/>'
};
function paIcon(name,size=14){return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PA_ICON_PATHS[name]||''}</svg>`}

function projectIdentityWords(name){return String(name||'').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2').match(/[A-Za-z0-9]+/g)||[]}
// Without a pinyin library a name with no latin letters falls back to proj-<seed> / PRJ.
function generateProjectIdentity(name,projects=[],seed=''){
  const words=projectIdentityWords(name),alpha=words.map(w=>w.replace(/[^A-Za-z]/g,'')).filter(Boolean);
  const taken=new Set(['new',...(projects||[]).map(p=>String(p?.id||'').toLowerCase())]);
  const keys=new Set((projects||[]).map(p=>String(p?.key||'').toUpperCase()));
  let id,key;
  if(alpha.length){
    // Leave room under the 64-character id column for a -N suffix.
    id=words.join('-').toLowerCase().slice(0,56).replace(/-+$/,'');
    key=(alpha.length>1?alpha.map(w=>w[0]).join(''):alpha[0].length<=6?alpha[0]:alpha[0].slice(0,3)).toUpperCase().slice(0,6);
  }else{
    const s=String(seed||'').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,4)||Math.random().toString(36).slice(2,6);
    id='proj-'+s;key='PRJ';
  }
  const baseId=id;for(let n=2;taken.has(id);n++)id=`${baseId}-${n}`;
  const letter=i=>String.fromCharCode(65+i),baseKey=key.slice(0,5),longKey=key.slice(0,4);
  for(let i=0;keys.has(key)&&i<26;i++)key=baseKey+letter(i);
  for(let i=0;keys.has(key)&&i<676;i++)key=longKey+letter(Math.floor(i/26))+letter(i%26);
  return {id,key};
}
function filterAdminProjects(projects,repos,query,filter,userId){
  const q=String(query||'').trim().toLowerCase(),uid=Number(userId)||0;
  return (projects||[]).filter(p=>{
    const own=(repos||[]).filter(r=>r.projectId===p.id);
    if(filter==='setup'&&(p.restricted||own.length))return false;
    if(filter==='mine'&&(p.restricted||!(uid&&(Number(p.ownerId)===uid||(p.members||[]).some(m=>Number(m.userId)===uid)))))return false;
    if(!q)return true;
    return [p.name,p.id,p.key,...(p.restricted?[]:own.flatMap(r=>[r.name,r.gongfengProjectId,r.webUrl]))].some(v=>String(v||'').toLowerCase().includes(q));
  });
}
function parseProjectAdminRoute(hash){
  const parts=String(hash||'').replace(/^#\/?/,'').split('?')[0].split('/').filter(Boolean);
  if(parts[0]!=='projects')return null;
  let id=parts[1]||'';try{id=decodeURIComponent(id)}catch{}
  const requested=parts[2]==='advanced'?'tapd':parts[2];
  const tab=id!=='new'&&PROJECT_ADMIN_TABS.some(t=>t.id===requested)?requested:'basic';
  return {id,tab};
}
function projectAdminHash(id,tab){return id?`#/projects/${encodeURIComponent(id)}${id!=='new'&&tab&&tab!=='basic'?'/'+(tab==='tapd'?'advanced':tab):''}`:'#/projects'}
function projectPeopleIds(p){return [...new Set([p?.ownerId,...(p?.members||[]).map(m=>m.userId)].map(Number).filter(Boolean))]}
function blankProjectDraft(){return {id:'',key:'',name:'',description:'',color:PROJECT_SWATCHES[0],ownerId:Number(state.currentUser?.id)||'',workflowId:'generic-backend-delivery',defaultRepositoryId:'',businessDomainId:'',members:[],runEval:defaultRunEval(),tapdWorkspaceId:'',tapdIterationId:'',tapdClear:false}}
const PROJECT_MEMBER_ROLES=[{id:'maintainer',label:"Maintainer"},{id:'member',label:"Member"},{id:'viewer',label:"Read-only"}];
function projectMemberRole(role){const r=String(role||'').trim().toLowerCase();return PROJECT_MEMBER_ROLES.some(x=>x.id===r)?r:'member'}
function projectDraftFrom(project){const d=clone(project)||{};d.members=(d.members||[]).filter(m=>Number(m.userId)!==Number(d.ownerId)).map(m=>({userId:Number(m.userId)||0,role:projectMemberRole(m.role)}));d.tapdClear=false;return d}
function projectDraftSignature(d){
  d=d||{};
  return JSON.stringify({id:String(d.id||''),key:String(d.key||'').trim().toUpperCase(),name:String(d.name||'').trim(),description:String(d.description||''),color:String(d.color||'').toLowerCase(),ownerId:Number(d.ownerId)||0,workflowId:String(d.workflowId||''),defaultRepositoryId:String(d.defaultRepositoryId||''),businessDomainId:String(d.businessDomainId||''),tapdWorkspaceId:String(d.tapdWorkspaceId||'').trim(),tapdIterationId:String(d.tapdIterationId||'').trim(),tapdClear:!!d.tapdClear,members:(d.members||[]).map(m=>[Number(m.userId)||0,projectMemberRole(m.role)])});
}
function projectDraftDirty(draft,base){return !!draft&&!!base&&projectDraftSignature(draft)!==projectDraftSignature(base)}
function projectAdminDirty(){return !!state.projectAdminDetailId&&state.projectDraftFor===state.projectAdminDetailId&&projectDraftDirty(state.projectDraft,state.projectDraftBase)}
function projectWorkflowName(id){const w=(state.data?.workflows||[]).find(x=>x.id===id);return w?`${w.generic?'General · ':''}${w.name}`:''}
function projectCounts(projectId,issues,runs){
  const items=issues?.filter(issue=>issue.projectId===projectId);
  return {
    requirements:items?.length??'—',
    active:items?.filter(issue=>issueRunHealth(issue)==='active').length??'—',
    runs:runs?.filter(run=>isSOPRun(run)&&runProjectId(run)===projectId).length??'—'
  };
}
function projectCountsHTML(counts,projectId=''){
  const requirementsHint='Visible work items in this project, including local requirements and synced issues';
  const runsHint='Includes runs started directly from the designer or API';
  const metric=(view,value,label,hint)=>{
    const content=`<b>${value}</b> ${label}`;
    return projectId
      ?`<a href="?projectId=${encodeURIComponent(projectId)}#/${view}" data-project-metric="${view}" title="${escapeHTML(hint)}" data-i18n-skip>${content}</a>`
      :`<span title="${escapeHTML(hint)}" data-i18n-skip>${content}</span>`;
  };
  return metric('issues',counts.requirements,(counts.requirements===1?'requirement':'requirements'),requirementsHint)
    +metric('runs',counts.runs,(counts.runs===1?'LOOP run':'LOOP runs'),runsHint)
    +(counts.active>0?`<span class="pa-live" data-i18n-skip><i></i><b>${counts.active}</b> ${(counts.active===1?'requirement in progress':'requirements in progress')}</span>`:'');
}

function projectDisplayName(project){
  const name=project.name||project.id;
  return project.id==='welcome'&&(name==="Orqestra Demo Project"||name==='Orqestra Demo Project')?'Orqestra Demo Project':name;
}

function projectCardHTML(p,ctx={}){
  const name=projectDisplayName(p);
  const key=String(p.key||p.name||'P');
  const join=projectJoinCardHTML(p);
  if(p.restricted){
    const owner=p.ownerId?userById(p.ownerId):null;
    const ownerAvatar=p.ownerId?`<span class="pa-av" title="${escapeHTML(owner?userDisplay(owner):String(p.ownerId))}">${userAvatarHTML(owner||p.ownerId,48)}</span>`:'';
    return `<article class="pa-card is-restricted" data-project-restricted="${escapeHTML(p.id)}" data-i18n-skip-attrs="aria-label" aria-label="${escapeHTML('Project you have not joined: '+name)}">
    <div class="pa-card-top"><span class="pa-mark" style="background:${safeColor(p.color)}">${escapeHTML(key.slice(0,2).toUpperCase())}</span><div class="pa-card-m"><h3><span data-i18n-skip title="${escapeHTML(name)}">${escapeHTML(name)}</span></h3><div class="pa-card-sub" title="${escapeHTML(p.id)} · ${escapeHTML(p.key||'')}">${escapeHTML(p.id)} · ${escapeHTML(p.key||'—')}</div></div></div>
    <p class="pa-card-desc none">Project details are visible to project members only</p>
    <div class="pa-facts"><span class="pa-fact"><span>Not joined · Details visible after approval</span></span>${join.fact}</div>
    <div class="pa-card-foot"><div class="pa-avs">${ownerAvatar}</div>${join.action}</div>
  </article>`;
  }
  const repos=(ctx.repos||[]).filter(r=>r.projectId===p.id),counts=projectCounts(p.id,ctx.issues,ctx.runs);
  const people=projectPeopleIds(p),def=repos.find(r=>r.id===p.defaultRepositoryId);
  const repoFact=repos.length
    ?`<span class="pa-fact" title="${def?"Default repository":"Repositories bound, no default set"}">${paIcon('repo',12)}<span>${escapeHTML((def||repos[0]).name||"Repository")}${repos.length>1?` +${repos.length-1}`:''}</span></span>`
    :`<span class="pa-fact warn">${paIcon('alert',12)}<span>No repository linked</span></span>`;
  const sop=ctx.workflowName?ctx.workflowName(p.workflowId):'';
  const avatars=people.slice(0,3).map(id=>{const u=userById(id);return `<span class="pa-av" title="${escapeHTML(u?userDisplay(u):String(id))}">${userAvatarHTML(u||id,48)}</span>`}).join('')+(people.length>3?`<span class="pa-av more">+${people.length-3}</span>`:'');
  return `<article class="pa-card" tabindex="0" role="link" data-project-open="${escapeHTML(p.id)}" data-i18n-skip-attrs="aria-label" aria-label="${escapeHTML('Open project '+name)}">
    <div class="pa-card-top"><span class="pa-mark" style="background:${safeColor(p.color)}">${escapeHTML(key.slice(0,2).toUpperCase())}</span><div class="pa-card-m"><h3><span data-i18n-skip title="${escapeHTML(name)}">${escapeHTML(name)}</span>${p.id===ctx.currentId?'<span class="pa-chip cur">Current</span>':''}</h3><div class="pa-card-sub" title="${escapeHTML(p.id)} · ${escapeHTML(p.key||'')}">${escapeHTML(p.id)} · ${escapeHTML(p.key||'—')}</div></div><span class="pa-go">${paIcon('arrow',16)}</span></div>
    <p class="pa-card-desc${p.description?'':' none'}">${escapeHTML(p.description||"No project description")}</p>
    <div class="pa-facts">${repoFact}${sop?`<span class="pa-fact" title="Default LOOP">${paIcon('flow',12)}<span>${escapeHTML(sop)}</span></span>`:''}${p.tapdWorkspaceId?`<span class="pa-fact" title="TAPD Workspace ${escapeHTML(p.tapdWorkspaceId)}">${paIcon('tapd',12)}<span>TAPD</span></span>`:''}${join.fact}</div>
    <div class="pa-card-foot"><div class="pa-avs">${avatars}</div><div class="pa-stats">${projectCountsHTML(counts)}</div>${join.action}</div>
  </article>`;
}
function projectAdminEmptyHTML(icon,title,text,action){return `<div class="pa-empty"><div class="pa-empty-ic">${paIcon(icon,22)}</div><b>${title}</b><p>${text}</p>${action||''}</div>`}
function defaultProjectAdminFilter(){
  if(isPlatformAdmin())return 'all';
  return state.currentUser?.id&&!state.currentUser?.isGuest?'mine':'all';
}
let projectDirectoryRefresh=null;
async function loadProjectDirectory(force){
  if(!state.authRequired||isPlatformAdmin()||!state.currentUser||state.currentUser.isGuest)return;
  if(!force&&state.projectDirectoryLoadedAt&&Date.now()-state.projectDirectoryLoadedAt<30000)return;
  state.projectDirectoryLoadedAt=Date.now();
  const refresh={};projectDirectoryRefresh=refresh;
  try{
    const list=await api('/api/projects?scope=all',{silent:true})||[];
    if(projectDirectoryRefresh!==refresh)return;
    state.projectDirectory=Array.isArray(list)?list:[];
  }catch{return}finally{if(projectDirectoryRefresh===refresh)projectDirectoryRefresh=null}
  if(activeViewName()==='projects'&&!state.projectAdminDetailId)renderProjectList();
}
function renderProjectList(){
  const host=$('#projectAdminList');if(!host)return;
  const filter=state.projectAdminFilter||defaultProjectAdminFilter(),query=state.projectAdminQuery||'';
  if(filter==='all')loadProjectDirectory();
  const projects=filter==='all'&&Array.isArray(state.projectDirectory)?state.projectDirectory:(state.data.projects||[]);
  const repos=state.data.repositories||[];
  const current=(state.data.projects||[]).find(project=>project.id===state.projectFilter&&!project.restricted);
  const shortcut=$('#currentProjectSettings');
  if(shortcut){
    shortcut.hidden=!current;
    shortcut.setAttribute('data-i18n-skip','');
    shortcut.textContent=current?'Configure current project · '+projectDisplayName(current):'';
    shortcut.onclick=()=>{if(current)openProjectAdminDetail(current.id)};
  }
  const list=filterAdminProjects(projects,repos,query,filter,state.currentUser?.id);
  list.sort((a,b)=>Number(b.id===current?.id)-Number(a.id===current?.id));
  $('#projectAdminCount').textContent=list.length;
  $$('#projectAdminFilters [data-project-filter]').forEach(b=>{const on=b.dataset.projectFilter===filter;b.classList.toggle('on',on);b.setAttribute('aria-selected',String(on))});
  const search=$('#projectAdminSearch');if(search&&document.activeElement!==search&&search.value!==query)search.value=query;
  if(!projects.length&&filter!=='mine')host.innerHTML=projectAdminEmptyHTML('repo',"No projects yet","A project is the shared boundary for requirements, repositories and the team. Create the first one.",'<button type="button" class="button primary" data-project-new>+ New project</button>');
  else if(!list.length&&filter==='mine'&&!query)host.innerHTML=projectAdminEmptyHTML('repo',"You haven't joined any projects yet","Create a project, or switch to “All” to request to join an existing one.",'<div style="display:flex;gap:8px;justify-content:center"><button type="button" class="button primary" data-project-new>+ New project</button><button type="button" class="button ghost" data-project-browse-all>Browse all projects</button></div>');
  else if(!list.length)host.innerHTML=projectAdminEmptyHTML('search',"No matching projects","Try a different keyword, or create a project.",'<button type="button" class="button ghost" data-project-clear>Clear filters</button>');
  else host.innerHTML=`<div class="pa-grid">${list.map(p=>projectCardHTML(p,{repos,issues:state.issueSnapshotReady?state.data.issues:undefined,runs:state.issueSnapshotReady?state.data.runs:undefined,currentId:state.projectFilter,workflowName:projectWorkflowName})).join('')}</div>`;
  host.querySelectorAll('[data-project-open]').forEach(card=>{card.onclick=()=>openProjectAdminDetail(card.dataset.projectOpen);card.onkeydown=e=>{if(e.target===card&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openProjectAdminDetail(card.dataset.projectOpen)}}});
  host.querySelectorAll('[data-project-join]').forEach(b=>b.onclick=e=>{e.stopPropagation();applyProjectJoin(b.dataset.projectJoin)});
  host.querySelectorAll('[data-project-join-withdraw]').forEach(b=>b.onclick=e=>{e.stopPropagation();withdrawProjectJoin(Number(b.dataset.projectJoinWithdraw))});
  loadProjectJoinRequests();
  host.querySelectorAll('[data-project-new]').forEach(b=>b.onclick=()=>openProjectWizard());
  host.querySelectorAll('[data-project-browse-all]').forEach(b=>b.onclick=()=>{state.projectAdminFilter='all';renderProjectList()});
  host.querySelectorAll('[data-project-clear]').forEach(b=>b.onclick=()=>{state.projectAdminQuery='';state.projectAdminFilter=defaultProjectAdminFilter();if(search)search.value='';renderProjectList()});
}

function paRow(label,desc,control,opt={}){return `<div class="pa-row${opt.stack?' stack':''}"${opt.attrs||''}><div class="pa-row-copy"><div class="pa-row-lbl">${label}${opt.required?'<em>*</em>':''}</div>${desc?`<div class="pa-row-desc"${opt.descAttr||''}>${desc}</div>`:''}</div><div class="pa-row-ctl">${control}</div></div>`}
function paSection(title,desc,body,action=''){return `<div class="pa-sec"><div class="pa-sec-h"><div><h3>${title}</h3>${desc?`<p>${desc}</p>`:''}</div>${action}</div>${body}</div>`}
function projectIdentDesc(creating,custom){return creating?(custom?"The identifier is used in APIs and links and can't be changed later. The key is the requirement-number prefix and the avatar text, up to 6 characters.":"Generated from the project name. You usually don't need to change it."):"The project ID is used in APIs and links and is fixed after creation."}
function projectIdentHTML(d,creating,custom){
  return `<div class="pa-ident" data-pa-ident-view${custom?' hidden':''}><code data-pa-ident-id class="${d.id?'':'ph'}" title="${escapeHTML(d.id||'')}">${escapeHTML(d.id||"Generated after you enter a name")}</code><span class="pa-ident-sep">·</span><code data-pa-ident-key class="${d.key?'':'ph'}">${escapeHTML(String(d.key||'—').toUpperCase())}</code><button type="button" class="pa-link" data-pa-ident-edit>${creating?"Custom":'Edit key'}</button></div>
    <div class="pa-ident-edit" data-pa-ident-form${custom?'':' hidden'}><label><span>ID</span><input class="pa-input mono" name="id" value="${escapeHTML(d.id||'')}" required ${creating?'':'readonly'} spellcheck="false" placeholder="web-console"></label><label><span>Key</span><input class="pa-input mono" name="key" value="${escapeHTML(d.key||'')}" required maxlength="6" spellcheck="false" placeholder="DC"></label><button type="button" class="pa-link" ${creating?`data-pa-ident-auto>${'Reset to auto'}`:`data-pa-ident-collapse>${'Collapse'}`}</button></div>`;
}
function projectColorHTML(color){
  const cur=safeColor(color),preset=PROJECT_SWATCHES.includes(String(cur).toLowerCase());
  return `<div class="pa-swatches">${PROJECT_SWATCHES.map(c=>`<button type="button" class="pa-sw${c===String(cur).toLowerCase()?' on':''}" data-pa-color="${c}" style="background:${c};color:${c}" aria-label="Brand color ${c}" aria-pressed="${c===String(cur).toLowerCase()}"></button>`).join('')}<label class="pa-sw pa-sw-custom${preset?'':' on'}" title="Custom color" style="color:${cur}${preset?'':`;background:${cur}`}"><input type="color" data-pa-color-custom value="${cur.length===7?cur:'#536dfe'}" aria-label="Custom brand color"></label><code class="pa-sw-hex" data-pa-color-hex>${escapeHTML(String(cur).toUpperCase())}</code><input type="hidden" name="color" value="${escapeHTML(cur)}"></div>`;
}
function repoCardHTML(r,isDefault){
  const info=parseGongfengRepoURL(globalThis.OrqestraGitRepositoryReference(r)),path=info?.project||r.gongfengProjectId||'',web=r.provider==='ssh'?r.webUrl||'':info?.webUrl||'',name=r.name||info?.name||path||r.id;
  const updated=typeof knownTime==='function'?knownTime(r.updatedAt):null;
  return `<article class="pa-rc" data-repo-card="${escapeHTML(r.id)}">
    <div class="pa-rc-top"><span class="pa-rc-ic">${paIcon('repo',15)}</span><div class="pa-rc-m"><h4 title="${escapeHTML(name)}" data-i18n-skip>${escapeHTML(name)}</h4><code title="${escapeHTML(repoDisplayPath(info,path))}" data-i18n-skip>${escapeHTML(repoDisplayPath(info,path))}</code></div><div class="pa-rc-acts"><button type="button" class="pa-icon-btn" data-repo-edit="${escapeHTML(r.id)}" title="${escapeHTML('Edit')}" data-i18n-skip-attrs="aria-label" aria-label="${escapeHTML(`Edit repository ${name}`)}">${paIcon('edit')}</button><button type="button" class="pa-icon-btn danger" data-repo-delete="${escapeHTML(r.id)}" title="${escapeHTML('Delete')}" data-i18n-skip-attrs="aria-label" aria-label="${escapeHTML(`Delete repository ${name}`)}">${paIcon('trash')}</button></div></div>
    <div class="pa-tags"><span class="pa-tag" title="Default branch">${paIcon('branch',11)}<span data-i18n-skip>${escapeHTML(r.defaultBranch||'main')}</span></span>${r.integrateBranch?`<span class="pa-tag" title="Integration branch">${paIcon('merge',11)}<span data-i18n-skip>${escapeHTML(r.integrateBranch)}</span></span>`:`<span class="pa-tag muted" data-i18n-skip>${'No integration branch'}</span>`}${isDefault?'<span class="pa-tag def">Default</span>':''}</div>
    <div class="pa-rc-foot"><small>${updated?`Updated ${relativeTime(updated)}`:'&nbsp;'}</small>${web?`<a class="pa-link outline" href="${escapeHTML(web)}" target="_blank" rel="noopener noreferrer">${repoProviderLabel(info)} ${paIcon('ext',11)}</a>`:''}</div>
  </article>`;
}
function projectRepoListHTML(repos,defaultId){
  if(!repos.length)return projectAdminEmptyHTML('repo',"No code repo linked yet","After you link it, agents clone the repository and commit on a working branch when a LOOP runs. The first repository becomes the default.",`<ol class="pa-steps"><li><span>1</span>Paste Git HTTP(S) URL or Git SSH address</li><li><span>2</span>Confirm branch</li><li><span>3</span>Save to apply</li></ol><button type="button" class="button primary" data-repo-add>+ Add first repository</button>`);
  return `<div class="pa-rgrid">${repos.map(r=>repoCardHTML(r,r.id===defaultId)).join('')}<button type="button" class="pa-rc-add" data-repo-add><i>${paIcon('plus',14)}</i><b>Add repository</b></button></div>`;
}
function projectMembersPanelHTML(d,saved){
  const owner=userById(d.ownerId);
  const members=(d.members||[]).map((m,i)=>{const u=userById(m.userId);return `<div class="member-row pa-member-row" data-member-row="${i}"><span class="member-avatar">${userAvatarHTML(u,48)}</span><select class="select member-role" data-m="role" aria-label="Member role">${PROJECT_MEMBER_ROLES.map(r=>`<option value="${r.id}"${projectMemberRole(m.role)===r.id?' selected':''}>${r.label}</option>`).join('')}</select>${userCombobox(`member-${i}`,m.userId,"Select project members",'data-m="userId"')}<button type="button" data-remove-member="${i}" title="Remove member" aria-label="Remove member">×</button></div>`}).join('');
  return paSection("Owner","The owner is responsible for the project by default and receives alerts when intervention is needed.",`<div class="pa-rows"><div class="member-row owner-row pa-member-row"><span class="member-avatar owner">${userAvatarHTML(owner,48)}</span><span class="member-kind owner">Owner</span>${userCombobox('ownerId',d.ownerId,"Select a project owner")}<span></span></div></div>`)
    +paSection("Member","Maintainers and members can move requirements forward and edit the project's roles and LOOPs; maintainers also manage notification bots and report sources; read-only members can only view.",`<div class="pa-rows" id="memberRows">${members||'<div class="pa-rows-empty">No other members yet</div>'}</div>`,'<button id="addMember" type="button" class="button ghost small">+ Add member</button>')
    +(saved&&canReviewProjectJoin(saved)?paSection("Join requests","Approving adds the applicant to the project right away; adjust the granted role before approving.",`<div class="pa-rows" data-pa-join-box>${projectJoinRowsHTML(saved)}</div>`):'');
}
function projectAdminFormHTML(d,ctx){
  const {creating,custom,repos,saved}=ctx;
  const defaultRepo=repos.some(r=>r.id===d.defaultRepositoryId)?d.defaultRepositoryId:'';
  const repoOptions=repos.map(r=>`<option value="${escapeHTML(r.id)}" ${r.id===defaultRepo?'selected':''} data-i18n-skip>${escapeHTML(r.name||r.gongfengProjectId||r.id)}</option>`).join('');
  const repoDesc=creating?"After you save the project, add one under “Repositories”.":repos.length?"Choose from the repositories already linked under Repositories.":"No repository yet. Add one under “Repositories”.";
  const basic=paSection("Project identity","How the project appears in the workbench, requirements and notifications.",`<div class="pa-rows">
      ${paRow("Project name","Shown in the project list and the workbench header.",`<input class="pa-input" name="name" value="${escapeHTML(d.name||'')}" required maxlength="80" placeholder="e.g. Web Console">`,{required:true})}
      ${paRow("Project ID and key",projectIdentDesc(creating,custom),projectIdentHTML(d,creating,custom),{descAttr:' data-pa-ident-desc'})}
      ${paRow("Brand color","Used for the project avatar and labels.",projectColorHTML(d.color))}
      ${paRow("Description","Optional background that agents use to understand the project.",`<textarea class="pa-input" name="description" rows="3" placeholder="What is this project responsible for?">${escapeHTML(d.description||'')}</textarea>`,{stack:true})}
    </div>`)+paSection("Defaults","Starting workflow and repository choices for new requirements.",`<div class="pa-rows">
      ${creating&&!Number(state.currentUser?.id)?paRow('Project Owner',"The project's default owner; adjustable in “Project members” after creation.",userCombobox('ownerId',d.ownerId,"Select a project owner"),{required:true}):''}
      ${paRow("Default LOOP","New requirements use this LOOP by default. Existing linked LOOPs stay in place.",projectDefaultSOPField(d),{required:true})}
      ${paRow("Default repository",repoDesc,`<select name="defaultRepositoryId" class="select" ${repos.length?'':'disabled'}><option value="">Not bound</option>${repoOptions}</select>`)}
    </div>`);
  const configured=!!(saved?.tapdWorkspaceId||saved?.tapdIterationId);
  const tapdPanel=(tapdIntegrationAvailable(saved)?paSection("TAPD backlog","Once configured, you can import requirements from TAPD. Clarification results are written back to the TAPD item.",`<div class="pa-rows">
      ${paRow('Workspace ID',"The number after /tapd_fe/ in the TAPD project URL.",`<input class="pa-input mono" name="tapdWorkspaceId" value="${escapeHTML(d.tapdWorkspaceId||'')}" placeholder="e.g. 20375341" spellcheck="false">`)}
      ${paRow('Iteration ID',"Optional; imports only issues within this iteration.",`<input class="pa-input mono" name="tapdIterationId" value="${escapeHTML(d.tapdIterationId||'')}" placeholder="Leave blank to import all" spellcheck="false">`)}
    </div>`):'')+paSection("Danger zone",'',`<div class="pa-rows">${projectDeleteRow(saved)}${configured?paRow(`Clear saved TAPD configuration${configured?' <span class="pa-chip">Currently configured</span>':''}`,"Saving project settings also clears Workspace and Iteration. Requirements already imported stay as they are.",`<label class="pa-switch-wrap"><input type="checkbox" name="tapdClear" role="switch" ${d.tapdClear?'checked':''} aria-label="Clear saved TAPD configuration"><span class="pa-switch danger"></span></label>`,{attrs:' data-pa-row-inline'}):''}</div>`);
  const panels={basic,repos:paSection("Repos","Agents clone these repositories when running LOOPs. Repository changes take effect as soon as you save them.",`<div data-pa-repo-box>${projectRepoListHTML(repos,saved?.defaultRepositoryId||'')}</div>`,repos.length?'<button type="button" class="button ghost small" data-repo-add>+ Add repository</button>':''),members:projectMembersPanelHTML(d,saved),factory:creating?'':`<div data-pa-factory-box data-project-id="${escapeHTML(saved?.id||d.id||'')}">${projectFactoryPanelHTML(saved?.id||d.id||'')}</div>`,tapd:tapdPanel};
  const tab=state.projectAdminTab||'basic';
  return PROJECT_ADMIN_TABS.map(t=>`<section class="pa-panel" data-pa-panel="${t.id}" id="paPanel-${t.id}" role="tabpanel" aria-labelledby="paTab-${t.id}"${t.id===tab?'':' hidden'}>${creating&&t.id!=='basic'?'':panels[t.id]}</section>`).join('')
    +`<div class="pa-savebar-dock"><div class="pa-savebar" data-pa-savebar inert><span class="pa-savebar-tx"><i></i><span data-pa-savebar-text>Unsaved changes</span></span><button type="button" class="button ghost" data-pa-discard>Discard changes</button><button type="submit" class="button primary" data-pa-submit>Save project settings</button></div></div>`;
}
function renderProjectAdminHead(){
  const d=state.projectDraft||{},creating=state.projectAdminDetailId==='new',saved=(state.data.projects||[]).find(p=>p.id===state.projectAdminDetailId);
  const name=String(d.name||'').trim()||(creating?"New project":saved?.name||''),key=String(d.key||'').trim().toUpperCase();
  const displayName=creating?'New project':(saved?projectDisplayName({...saved,name}):name);
  const crumb=$('#projectAdminCrumb');if(crumb){crumb.setAttribute('data-i18n-skip','');crumb.textContent=creating?'New project':displayName;crumb.title=crumb.textContent}
  const head=$('#projectAdminHead');if(!head)return;
  const counts=projectCounts(state.projectAdminDetailId,state.issueSnapshotReady?state.data.issues:undefined,state.issueSnapshotReady?state.data.runs:undefined),sop=projectWorkflowName(d.workflowId),members=projectPeopleIds(d).length;
  const permission=canManageProjectSettings(saved)?'Can edit project settings':'Read-only project settings';
  head.innerHTML=`<span class="pa-mark lg" style="background:${safeColor(d.color)}">${escapeHTML((key||(creating?'NEW':name)||'P').slice(0,2).toUpperCase())}</span><div class="pa-dhd-m"><h1><span title="${escapeHTML(displayName)}" data-i18n-skip>${escapeHTML(displayName)}</span>${key?`<span class="pa-chip" data-i18n-skip>${escapeHTML(key)}</span>`:''}${!creating&&saved?.id===state.projectFilter?'<span class="pa-chip cur">Current workspace project</span>':''}${creating?'':`<span class="pa-chip" data-i18n-skip>${permission}</span>`}</h1><p${creating?'':' data-i18n-data'}>${escapeHTML(creating?'Enter a project name to create, then link repositories and invite members.':(d.description||''))}</p>${creating?'':`<div class="pa-dmeta"><span data-i18n-skip>${paIcon('user',12)}<b>${members}</b> ${(members===1?'member':'members')}</span>${projectCountsHTML(counts,saved?.id)}${sop?`<span data-i18n-data>${paIcon('flow',12)}${escapeHTML(sop)}</span>`:''}</div><p class="pa-count-scope" data-i18n-skip>${'Requirements include visible local work items and synced issues. LOOP runs include those started directly from the designer or API.'}</p>`}</div>`;
  head.querySelectorAll('[data-project-metric]').forEach(link=>link.onclick=event=>{
    if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    void openProjectMetric(saved.id,link.dataset.projectMetric);
  });
}
async function openProjectMetric(id,view){
  if(!await confirmDiscardProjectDraft())return;
  if(projectAdminDirty())resetProjectAdminDetail();
  if(id!==state.projectFilter&&!await selectProject(id))return;
  if(view==='runs')return openScopedRunList();
  clearIssueListFilters();
  switchView('issues');
}
function syncProjectAdminTabs(){
  const bar=$('#projectAdminTabs');if(!bar)return;
  const creating=state.projectAdminDetailId==='new',d=state.projectDraft||{},tab=state.projectAdminTab||'basic',errors=state.projectAdminErrors||{};
  const repoCount=creating?0:(state.data.repositories||[]).filter(r=>r.projectId===state.projectAdminDetailId).length;
  if(!bar.querySelector('.pa-tab-ind')){
    bar.innerHTML=PROJECT_ADMIN_TABS.map(t=>`<button type="button" role="tab" class="pa-tab" id="paTab-${t.id}" data-pa-tab="${t.id}" aria-controls="paPanel-${t.id}">${t.label}<span class="pa-tab-n" hidden></span><span class="pa-tab-dot" hidden></span></button>`).join('')+'<span class="pa-tab-ind" aria-hidden="true"></span>';
    bar.querySelectorAll('[data-pa-tab]').forEach(b=>b.onclick=()=>setProjectAdminTab(b.dataset.paTab));
    bar.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;const ids=PROJECT_ADMIN_TABS.map(t=>t.id),i=ids.indexOf(state.projectAdminTab||'basic'),next=ids[(i+(e.key==='ArrowRight'?1:ids.length-1))%ids.length];if(setProjectAdminTab(next)!==false)bar.querySelector(`[data-pa-tab="${next}"]`)?.focus()};
  }
  bar.querySelectorAll('[data-pa-tab]').forEach(b=>{
    const id=b.dataset.paTab,on=id===tab,locked=creating&&id!=='basic',n=b.querySelector('.pa-tab-n'),dot=b.querySelector('.pa-tab-dot');
    b.classList.toggle('on',on);b.classList.toggle('locked',locked);b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;
    if(locked){b.setAttribute('aria-disabled','true');b.title="Available after the project is saved"}else{b.removeAttribute('aria-disabled');b.removeAttribute('title')}
    const count=id==='repos'?repoCount:id==='members'?projectPeopleIds(d).length:id==='factory'?(state.projectFactoryCache?.[state.projectAdminDetailId]?.holdouts?.length??null):null;
    n.hidden=creating||count==null;n.textContent=count==null?'':String(count);dot.hidden=!errors[id];
  });
  moveProjectAdminTabIndicator();
}
function moveProjectAdminTabIndicator(){
  const bar=$('#projectAdminTabs'),a=bar?.querySelector('.pa-tab.on'),ind=bar?.querySelector('.pa-tab-ind');
  if(!a||!ind||!a.offsetWidth)return;
  ind.style.width=Math.max(0,a.offsetWidth-16)+'px';ind.style.transform=`translateX(${a.offsetLeft+8}px)`;
}
function setProjectAdminTab(tab,opt={}){
  if(!PROJECT_ADMIN_TABS.some(t=>t.id===tab))tab='basic';
  if(state.projectAdminDetailId==='new'&&tab!=='basic'){if(!opt.silent)toast("Available after the project is saved",'warn');return false}
  state.projectAdminTab=tab;
  $$('#projectAdminForm [data-pa-panel]').forEach(p=>p.hidden=p.dataset.paPanel!==tab);
  if(tab==='factory'&&state.projectAdminDetailId&&state.projectAdminDetailId!=='new')void loadProjectFactoryData(state.projectAdminDetailId);
  syncProjectAdminTabs();
  if(!opt.silent&&activeViewName()==='projects'){const next=projectAdminHash(state.projectAdminDetailId,tab);if(location.hash!==next)history.replaceState(history.state,'',next)}
  return true;
}
function syncProjectAdminSaveBar(){
  const bar=$('#projectAdminForm [data-pa-savebar]');if(!bar)return;
  const creating=state.projectAdminDetailId==='new',show=creating||(!bar.closest('.is-read-only')&&projectAdminDirty());
  bar.classList.toggle('show',show);bar.inert=!show;
  bar.querySelector('[data-pa-savebar-text]').textContent=creating?"The new project isn't saved yet":"Unsaved changes";
  bar.querySelector('[data-pa-discard]').textContent=creating?"Cancel":"Discard changes";
  bar.querySelector('[data-pa-submit]').textContent=creating?"Create project":"Save project settings";
}
function syncProjectIdentity(){
  const form=$('#projectAdminForm'),d=state.projectDraft;if(!form||!d)return;
  const creating=state.projectAdminDetailId==='new',custom=!!state.projectIdentCustom;
  if(creating&&!custom){
    const g=String(d.name||'').trim()?generateProjectIdentity(d.name,state.data.projects||[],state.projectIdentSeed):{id:'',key:''};
    d.id=g.id;d.key=g.key;
    if(form.elements.id)form.elements.id.value=g.id;
    if(form.elements.key)form.elements.key.value=g.key;
  }
  const idChip=form.querySelector('[data-pa-ident-id]'),keyChip=form.querySelector('[data-pa-ident-key]');
  if(idChip){idChip.textContent=d.id||"Generated after you enter a name";idChip.title=d.id||'';idChip.classList.toggle('ph',!d.id)}
  if(keyChip){keyChip.textContent=String(d.key||'—').toUpperCase();keyChip.classList.toggle('ph',!d.key)}
  const view=form.querySelector('[data-pa-ident-view]'),edit=form.querySelector('[data-pa-ident-form]'),desc=form.querySelector('[data-pa-ident-desc]');
  if(view)view.hidden=custom;if(edit)edit.hidden=!custom;if(desc)desc.textContent=projectIdentDesc(creating,custom);
}
function captureProjectAdminForm(){
  const form=$('#projectAdminForm'),d=state.projectDraft;if(!form||!d||form.dataset.projectFor!==state.projectDraftFor)return;
  if(form.classList.contains('is-read-only'))return;
  const el=form.elements;
  ['name','description','color','workflowId','defaultRepositoryId','tapdWorkspaceId','tapdIterationId','key'].forEach(n=>{if(el[n])d[n]=el[n].value});
  if(state.projectAdminDetailId==='new'&&el.id)d.id=el.id.value.trim();
  if(el.tapdClear)d.tapdClear=!!el.tapdClear.checked;
  if(el.ownerId){
    d.ownerId=Number(el.ownerId.value)||0;
    d.members=[...form.querySelectorAll('[data-member-row]')].map(row=>({userId:Number(row.querySelector('input[type="hidden"]')?.value)||0,role:projectMemberRole(row.querySelector('[data-m="role"]')?.value)}));
  }
}
let projectAdminInvalidPending=false;
function projectAdminRevealField(el){
  const panel=el?.closest?.('[data-pa-panel]');if(!panel)return;
  const tab=panel.dataset.paPanel;
  state.projectAdminErrors={...(state.projectAdminErrors||{}),[tab]:true};
  const target=el.type==='hidden'?el.closest('[data-user-combobox]')?.querySelector('[data-user-combobox-trigger]')||el:el;
  target.classList?.add('bad');
  if(projectAdminInvalidPending){syncProjectAdminTabs();return}
  projectAdminInvalidPending=true;setTimeout(()=>{projectAdminInvalidPending=false},0);
  if(el.closest('[data-pa-ident-form]')&&!state.projectIdentCustom){state.projectIdentCustom=true;syncProjectIdentity()}
  if(state.projectAdminTab!==tab)setProjectAdminTab(tab);else syncProjectAdminTabs();
  if(target!==el)setTimeout(()=>target.focus?.(),0);
}
// Called by saveProjectAdmin for checks the browser cannot express with required.
function projectAdminFail(form,name,message){
  const el=form?.elements?.[name]||(name==='members'?form?.querySelector?.('#memberRows [data-user-combobox-trigger]'):null);
  if(el){projectAdminRevealField(el);setTimeout(()=>(el.type==='hidden'?null:el)?.focus?.(),0)}
  toast(message,'err');return false;
}
function onProjectAdminInput(e){
  const t=e.target,form=$('#projectAdminForm');if(!form||!t?.name&&!t?.dataset)return;
  if(t.dataset?.gl!==undefined||t.dataset?.ho!==undefined||t.dataset?.fp!==undefined||t.dataset?.gov!==undefined||t.dataset?.pk!==undefined||t.dataset?.mq!==undefined||t.dataset?.mqNew!==undefined||t.dataset?.const!==undefined)return;
  if(t.matches?.('[data-join-role]')){
    const id=t.closest('[data-join-row]')?.dataset.joinRow;
    if(id)(state.projectJoinRoles||(state.projectJoinRoles={}))[id]=projectMemberRole(t.value);
    return;
  }
  if(t.matches?.('[data-pa-color-custom]')){setProjectAdminColor(t.value);return}
  t.classList?.remove('bad');t.closest?.('[data-user-combobox]')?.querySelector('[data-user-combobox-trigger]')?.classList.remove('bad');
  captureProjectAdminForm();
  if(t.name==='name')syncProjectIdentity();
  if(t.name==='key'||t.name==='id')syncProjectIdentity();
  const panel=t.closest?.('[data-pa-panel]');
  if(panel&&state.projectAdminErrors?.[panel.dataset.paPanel]&&!panel.querySelector('.bad')){const next={...state.projectAdminErrors};delete next[panel.dataset.paPanel];state.projectAdminErrors=next}
  renderProjectAdminHead();syncProjectAdminTabs();syncProjectAdminSaveBar();
}
function setProjectAdminColor(color){
  const form=$('#projectAdminForm');if(!form||!/^#[0-9a-f]{6}$/i.test(color))return;
  form.elements.color.value=color;
  const lower=color.toLowerCase(),preset=PROJECT_SWATCHES.includes(lower);
  form.querySelectorAll('[data-pa-color]').forEach(b=>{const on=b.dataset.paColor===lower;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on))});
  const custom=form.querySelector('.pa-sw-custom');if(custom){custom.classList.toggle('on',!preset);custom.style.background=preset?'':color;custom.style.color=color}
  const hex=form.querySelector('[data-pa-color-hex]');if(hex)hex.textContent=color.toUpperCase();
  captureProjectAdminForm();renderProjectAdminHead();syncProjectAdminSaveBar();
}
function bindProjectAdminForm(form){
  if(form.dataset.paBound)return;form.dataset.paBound='true';
  form.addEventListener('input',onProjectAdminInput);
  form.addEventListener('change',onProjectAdminInput);
  form.addEventListener('invalid',e=>projectAdminRevealField(e.target),true);
  form.addEventListener('click',e=>{
    const t=e.target instanceof Element?e.target:null;if(!t)return;
    const sw=t.closest('[data-pa-color]');if(sw){setProjectAdminColor(sw.dataset.paColor);return}
    if(t.closest('[data-pa-ident-edit]')){state.projectIdentCustom=true;syncProjectIdentity();(state.projectAdminDetailId==='new'?form.elements.id:form.elements.key)?.focus();return}
    if(t.closest('[data-pa-ident-auto]')){state.projectIdentCustom=false;form.elements.id?.classList.remove('bad');form.elements.key?.classList.remove('bad');syncProjectIdentity();renderProjectAdminHead();syncProjectAdminSaveBar();return}
    if(t.closest('[data-pa-ident-collapse]')){state.projectIdentCustom=false;syncProjectIdentity();return}
    if(t.closest('[data-pa-discard]')){discardProjectAdminDraft();return}
    if(t.closest('[data-repo-add]')){if(typeof openRepoDrawer==='function')openRepoDrawer('');return}
    const edit=t.closest('[data-repo-edit]');if(edit){if(typeof openRepoDrawer==='function')openRepoDrawer(edit.dataset.repoEdit);return}
    const del=t.closest('[data-repo-delete]');if(del){deleteProjectRepository(del.dataset.repoDelete);return}
    const pdel=t.closest('[data-project-delete]');if(pdel){deleteProjectAdmin(pdel.dataset.projectDelete);return}
    const jok=t.closest('[data-join-approve]');if(jok){reviewProjectJoin(Number(jok.dataset.joinApprove),true,jok.closest('[data-join-row]')?.querySelector('[data-join-role]')?.value);return}
    const jno=t.closest('[data-join-reject]');if(jno){reviewProjectJoin(Number(jno.dataset.joinReject),false);return}
    const rm=t.closest('[data-remove-member]');if(rm){captureProjectAdminForm();state.projectDraft.members.splice(+rm.dataset.removeMember,1);renderProjectDetail({force:true});return}
    if(t.closest('#addMember')){captureProjectAdminForm();state.projectDraft.members.push({userId:0,role:'member'});renderProjectDetail({force:true});setTimeout(()=>form.querySelector('#memberRows [data-member-row]:last-child [data-user-combobox-trigger]')?.click(),0)}
  });
}
function protectProjectSettings(form,writable){
  form.classList.toggle('is-read-only',!writable);
  if(writable)return;
  form.querySelectorAll('input, select, textarea, button').forEach(control=>{
    if(!control.matches('[data-join-role],[data-join-approve],[data-join-reject]'))control.disabled=true;
  });
  form.querySelectorAll('[data-pa-ident-edit],[data-repo-add],[data-repo-edit],[data-repo-delete],[data-remove-member],#addMember').forEach(control=>control.hidden=true);
}
function renderProjectDetail(opt={}){
  const form=$('#projectAdminForm');if(!form)return;
  const id=state.projectAdminDetailId,creating=id==='new',projects=state.data.projects||[],saved=creating?null:projects.find(p=>p.id===id);
  if(!creating&&!saved){
    toast("The project doesn't exist or you can't open it. Back on the project list.",'warn');
    resetProjectAdminDetail();
    if(activeViewName()==='projects'&&parseProjectAdminRoute(location.hash)?.id)history.replaceState(null,'',projectAdminHash(''));
    return renderProjectAdmin();
  }
  if(!state.projectDraft||state.projectDraftFor!==id){
    state.projectDraft=creating?blankProjectDraft():projectDraftFrom(saved);
    state.projectDraftFor=id;state.projectDraftBase=clone(state.projectDraft);
    state.projectIdentCustom=false;state.projectIdentSeed=Math.random().toString(36).slice(2,6);state.projectAdminErrors={};
    opt.force=true;
  }
  const writable=creating||canManageProjectSettings(saved);
  const mode=creating?'new':writable?'edit':'read';
  const typing=form.dataset.projectFor===id&&form.dataset.mode===mode&&form.contains(document.activeElement)&&document.activeElement!==form;
  if(opt.force||!typing){
    const repos=creating?[]:(state.data.repositories||[]).filter(r=>r.projectId===id);
    form.innerHTML=projectAdminFormHTML(state.projectDraft,{creating,custom:!!state.projectIdentCustom,repos,saved});
    form.dataset.projectFor=id;form.dataset.mode=mode;
    protectProjectSettings(form,writable);
    bindProjectAdminForm(form);bindUserSearches(form);
  }
  syncProjectIdentity();renderProjectAdminHead();
  if(!creating)loadProjectJoinRequests();
  if(!PROJECT_ADMIN_TABS.some(t=>t.id===state.projectAdminTab)||creating&&state.projectAdminTab!=='basic')state.projectAdminTab='basic';
  form.querySelectorAll('[data-pa-panel]').forEach(p=>p.hidden=p.dataset.paPanel!==state.projectAdminTab);
  if(!creating&&state.projectAdminTab==='factory')void loadProjectFactoryData(id);
  syncProjectAdminTabs();syncProjectAdminSaveBar();
  requestAnimationFrame?.(moveProjectAdminTabIndicator);
}
function renderProjectAdmin(opt={}){
  const listView=$('#projectListView'),detailView=$('#projectDetailView');if(!listView||!detailView||!state.data)return;
  if(!state.issueSnapshotReady&&typeof refreshIssues==='function')void refreshIssues();
  const detail=!!state.projectAdminDetailId;
  listView.hidden=detail;detailView.hidden=!detail;
  if(detail)renderProjectDetail(opt);else renderProjectList();
}
function resetProjectAdminDetail(){
  state.projectAdminDetailId=null;state.projectAdminTab='basic';state.projectDraft=null;state.projectDraftFor='';state.projectDraftBase=null;state.projectIdentCustom=false;state.projectAdminErrors={};
  if(typeof closeRepoDrawer==='function')closeRepoDrawer();
}
function syncProjectAdminRouteState(){
  const route=parseProjectAdminRoute(location.hash);
  if(!route||!route.id){if(state.projectAdminDetailId)resetProjectAdminDetail();return}
  if(route.id==='new'){if(state.projectAdminDetailId)resetProjectAdminDetail();openProjectWizard();return}
  if(route.id!==state.projectAdminDetailId){resetProjectAdminDetail();state.projectAdminDetailId=route.id}
  state.projectAdminTab=route.tab;
}
async function confirmDiscardProjectDraft(){
  if(!projectAdminDirty())return true;
  const name=String(state.projectDraft?.name||'').trim()||'New project';
  return afConfirm({title:'Discard unsaved changes?',message:`“${name}” has unsaved changes that will be lost if you leave.`,danger:true,confirmText:'Discard',cancelText:'Keep editing'});
}
let projectAdminListScroll=0;
function openProjectAdminDetail(id,tab='basic'){
  if(id==='new')return openProjectWizard();
  if(!state.projectAdminDetailId)projectAdminListScroll=$('#projectsView')?.scrollTop||0;
  resetProjectAdminDetail();
  state.projectAdminDetailId=id;state.projectAdminTab=id==='new'?'basic':tab;
  const next=projectAdminHash(id,state.projectAdminTab);
  if(location.hash!==next)history.pushState({paDetail:true},'',next);
  renderProjectAdmin({force:true});
  $('#projectsView')?.scrollTo?.(0,0);
  if(id==='new')setTimeout(()=>$('#projectAdminForm')?.elements.name?.focus(),60);
}
async function leaveProjectAdminDetail(){
  if(!state.projectAdminDetailId)return true;
  if(!(await confirmDiscardProjectDraft()))return false;
  resetProjectAdminDetail();
  if(history.state?.paDetail)history.back();
  else if(location.hash!==projectAdminHash(''))history.pushState(null,'',projectAdminHash(''));
  renderProjectAdmin();
  $('#projectsView').scrollTop=projectAdminListScroll;
  return true;
}
// hashchange inside the projects view: back/forward between list and details.
async function applyProjectAdminRoute(){
  const route=parseProjectAdminRoute(location.hash)||{id:'',tab:'basic'},cur=state.projectAdminDetailId||'';
  if(route.id===cur){if(cur&&route.tab!==state.projectAdminTab)setProjectAdminTab(route.tab,{silent:true});return}
  if(cur&&projectAdminDirty()&&!(await confirmDiscardProjectDraft())){history.pushState({paDetail:true},'',projectAdminHash(cur,state.projectAdminTab));return}
  if(route.id==='new'){if(cur){resetProjectAdminDetail();renderProjectAdmin({force:true})}openProjectWizard();return}
  resetProjectAdminDetail();
  state.projectAdminDetailId=route.id||null;state.projectAdminTab=route.tab;
  renderProjectAdmin({force:true});
  if(!route.id)$('#projectsView').scrollTop=projectAdminListScroll;
}
function discardProjectAdminDraft(){
  if(state.projectAdminDetailId==='new'){resetProjectAdminDetail();if(history.state?.paDetail)history.back();else history.pushState(null,'',projectAdminHash(''));renderProjectAdmin();return}
  state.projectDraft=clone(state.projectDraftBase);state.projectIdentCustom=false;state.projectAdminErrors={};
  renderProjectDetail({force:true});toast("Unsaved changes discarded");
}
// Repository writes are immediate; keep the open draft and its baseline in step so a later project save cannot restore a stale default.
function syncProjectDraftDefaultRepo(projectId,repoId,onlyIf){
  if(state.projectDraftFor!==projectId)return;
  for(const d of [state.projectDraft,state.projectDraftBase]){if(d&&(onlyIf===undefined||d.defaultRepositoryId===onlyIf))d.defaultRepositoryId=repoId}
}
// Focus usually sits on a card button inside the form after a repo write, which the typing guard in renderProjectDetail would treat as editing.
function refreshProjectAdminRepos(focusRepoId){
  const id=state.projectAdminDetailId;if(!id||id==='new'||state.projectDraftFor!==id)return;
  renderProjectDetail({force:true});
  const form=$('#projectAdminForm');if(!form)return;
  const btn=(focusRepoId&&[...form.querySelectorAll('[data-repo-edit]')].find(b=>b.dataset.repoEdit===focusRepoId))||form.querySelector('[data-repo-add]');
  btn?.focus?.();
}
// Join requests: non-members apply from the project card; the owner, maintainers and platform admins review them in Project members.
function projectJoinOpen(p){return !p?.restricted&&!Number(p?.ownerId)&&!(p?.members||[]).length}
function projectHasUser(p,uid){uid=Number(uid)||0;return !!uid&&!p?.restricted&&(Number(p?.ownerId)===uid||(p?.members||[]).some(m=>Number(m.userId)===uid))}
function canReviewProjectJoin(p){
  if(!p||!state.authRequired)return false;
  if(isPlatformAdmin())return true;
  const uid=Number(state.currentUser?.id)||0;
  return !!uid&&(Number(p.ownerId)===uid||(p.members||[]).some(m=>Number(m.userId)===uid&&projectMemberRole(m.role)==='maintainer'));
}
function canGrantProjectMaintainer(p){return isPlatformAdmin()||Number(p?.ownerId)===Number(state.currentUser?.id)}
function projectJoinRequestsFor(projectId,status){return (state.projectJoinRequests||[]).filter(r=>r.projectId===projectId&&(!status||r.status===status))}
function projectJoinCardHTML(p){
  const uid=Number(state.currentUser?.id)||0;
  if(!state.authRequired||!uid||state.currentUser?.isGuest)return {fact:'',action:''};
  if(projectHasUser(p,uid)||isPlatformAdmin()){
    const n=canReviewProjectJoin(p)?projectJoinRequestsFor(p.id,'pending').length:0;
    return {fact:n?`<span class="pa-fact warn" title="Pending join requests">${paIcon('user',12)}<span>${`${n} join ${n===1?'request':'requests'}`}</span></span>`:'',action:''};
  }
  if(projectJoinOpen(p))return {fact:'',action:''};
  const mine=projectJoinRequestsFor(p.id,'pending').find(r=>Number(r.userId)===uid);
  if(mine)return {fact:'',action:`<span class="pa-join-state"><span class="pa-chip">Pending</span><button type="button" class="pa-link" data-project-join-withdraw="${mine.id}">Withdraw</button></span>`};
  return {fact:'',action:`<button type="button" class="button ghost small pa-join-btn" data-project-join="${escapeHTML(p.id)}">Request to join</button>`};
}
function projectJoinRowsHTML(p){
  const rows=projectJoinRequestsFor(p.id,'pending');
  if(!rows.length)return '<div class="pa-rows-empty">No pending join requests</div>';
  const roles=PROJECT_MEMBER_ROLES.filter(r=>r.id!=='maintainer'||canGrantProjectMaintainer(p));
  return rows.map(r=>{const u=userById(r.userId),selected=projectMemberRole(state.projectJoinRoles?.[r.id]??r.role),role=roles.some(o=>o.id===selected)?selected:'member';return `<div class="pa-join-row" data-join-row="${r.id}"><span class="member-avatar">${userAvatarHTML(u||r.userId,48)}</span><select class="select member-role" data-join-role aria-label="Granted role">${roles.map(o=>`<option value="${o.id}"${o.id===role?' selected':''}>${o.label}</option>`).join('')}</select><div class="pa-join-m"><b>${escapeHTML(u?userDisplay(u):`User ${r.userId}`)}</b><small>${escapeHTML(r.reason||"No reason given")} · ${escapeHTML(relativeTime(r.createdAt))}</small></div><span class="pa-join-acts"><button type="button" class="button primary small" data-join-approve="${r.id}">Approve</button><button type="button" class="button ghost small" data-join-reject="${r.id}">Reject</button></span></div>`}).join('');
}
function syncProjectJoinBox(){
  const box=$('#projectAdminForm [data-pa-join-box]'),p=(state.data.projects||[]).find(x=>x.id===state.projectAdminDetailId);
  if(!box||!p)return;
  box.innerHTML=projectJoinRowsHTML(p);
}
let projectJoinRequestsRefresh=null;
function storeProjectJoinRequest(updated){
  if(projectJoinRequestsRefresh)projectJoinRequestsRefresh.stale=true;
  const requests=state.projectJoinRequests||[];
  state.projectJoinRequests=requests.some(r=>r.id===updated.id)?requests.map(r=>r.id===updated.id?updated:r):[updated,...requests];
  if(updated.status!=='pending')delete state.projectJoinRoles?.[updated.id];
}
async function loadProjectJoinRequests(force){
  if(!state.authRequired||!state.currentUser||state.currentUser.isGuest)return;
  if(!force&&state.projectJoinLoadedAt&&Date.now()-state.projectJoinLoadedAt<30000)return;
  state.projectJoinLoadedAt=Date.now();
  const refresh={};projectJoinRequestsRefresh=refresh;
  try{
    const previous=state.projectJoinRequests||[],requests=await api('/api/project-join-requests')||[];
    if(projectJoinRequestsRefresh!==refresh)return;
    if(refresh.stale)return loadProjectJoinRequests(true);
    const uid=Number(state.currentUser.id),projects=new Map((state.data.projects||[]).map(p=>[p.id,p]));
    const previousApproved=new Set(previous.filter(r=>r.status==='approved').map(r=>r.id)),approved=new Set();
    for(const r of requests){
      const p=projects.get(r.projectId);
      if(r.status==='approved'&&r.viewerIsProjectMember!==false&&Number(r.userId)===uid&&(!p||!previousApproved.has(r.id)||!projectHasUser(p,uid)))approved.add(r.projectId);
    }
    // Fetch the authoritative roster: an old approval must not re-add a user who was later removed.
    await Promise.all([...approved].map(id=>refreshProjectJoinMembers(id,{allowAdd:true})));
    // A project the roster read just added was unreadable until this approval:
    // its repositories, LOOPs and requirements were never loaded either. An old
    // approval for a project the user was later removed from stays out of the
    // list (the read is refused), so it must not reload the shell on every visit.
    const listed=new Set((state.data.projects||[]).map(p=>p.id));
    if([...approved].some(id=>!projects.has(id)&&listed.has(id)))await reloadMembershipScopedData();
    if(approved.size){state.projectDirectoryLoadedAt=0;renderProjectSwitcher()}
    if(projectJoinRequestsRefresh!==refresh)return;
    if(refresh.stale)return loadProjectJoinRequests(true);
    state.projectJoinRequests=requests;
    for(const id of Object.keys(state.projectJoinRoles||{}))if(!requests.some(r=>String(r.id)===id&&r.status==='pending'))delete state.projectJoinRoles[id];
  }catch{return}finally{if(projectJoinRequestsRefresh===refresh)projectJoinRequestsRefresh=null}
  if(activeViewName()!=='projects')return;
  if(state.projectAdminDetailId)syncProjectJoinBox();else renderProjectList();
}
async function applyProjectJoin(projectId){
  const p=(state.projectDirectory||[]).find(x=>x.id===projectId)||(state.data.projects||[]).find(x=>x.id===projectId);if(!p)return;
  const name=projectDisplayName(p);
  const title=`Request to join “${name}”`;
  const message='After approval, you’ll have the project access granted by the reviewer.';
  const reason=await afPrompt({title,titleData:true,message,label:"Reason (optional)",multiline:true,placeholder:"e.g. I work on the login frontend",confirmText:"Submit request"});
  if(reason==null)return;
  try{
    const created=await api('/api/projects/'+encodeURIComponent(p.id)+'/join-requests',{method:'POST',body:JSON.stringify({reason:String(reason).trim()})});
    storeProjectJoinRequest(created);
    renderProjectList();toast("Join request sent; waiting for the project owner or a maintainer",'ok');
  }catch(err){toast(err.message,'err');loadProjectJoinRequests(true)}
}
async function withdrawProjectJoin(id){
  try{
    const updated=await api(`/api/project-join-requests/${id}/withdraw`,{method:'POST'});
    storeProjectJoinRequest(updated);
    renderProjectList();toast("Join request withdrawn",'ok');
  }catch(err){toast(err.message,'err');loadProjectJoinRequests(true)}
}
function projectMembershipSignature(p){
  return JSON.stringify([Number(p?.ownerId)||0,(p?.members||[]).map(m=>[Number(m.userId),projectMemberRole(m.role)]).sort((a,b)=>a[0]-b[0])]);
}
const projectJoinMemberRefreshes=new Map();
const projectCacheRevisions=new Map();
function invalidateProjectJoinMembers(projectId){
  projectJoinMemberRefreshes.delete(projectId);
  projectCacheRevisions.set(projectId,(projectCacheRevisions.get(projectId)||0)+1);
}
// Resolves to false while no refreshed project has reached the page, so callers
// that depend on it can tell a stale page from a settled one. A refresh that was
// superseded reports the outcome of the request that replaced it instead of its
// own: only that one can still install a current snapshot.
async function refreshProjectJoinMembers(projectId,opt={}){
  invalidateProjectJoinMembers(projectId);
  const refresh={};refresh.done=new Promise(settle=>{refresh.settle=settle});
  projectJoinMemberRefreshes.set(projectId,refresh);
  let fresh=null,failed=false;
  try{fresh=await api('/api/projects/'+encodeURIComponent(projectId))}catch{failed=true}
  // A later refresh supersedes this snapshot, even if its response arrived first.
  // A missing entry means a project write or delete already settled the page.
  const latest=projectJoinMemberRefreshes.get(projectId);
  if(latest!==refresh){const ok=latest?await latest.done:true;refresh.settle(ok);return ok}
  // Keep this refresh in the map once it is done: a slower predecessor still has
  // to learn whether the page ended up current.
  if(!failed&&fresh?.id&&!fresh.archivedAt&&(opt.allowAdd||(state.data.projects||[]).some(p=>p.id===projectId)))adoptProjectRoster(fresh);
  refresh.settle(!failed);
  return !failed;
}
// Installs a freshly read project and, when its settings page is open, the roster
// that goes with it.
function adoptProjectRoster(fresh){
  storeSavedProject(fresh);
  if(state.projectDraftFor!==fresh.id)return;
  captureProjectAdminForm();
  // Adopt the entire roster and token together. Local member edits keep their
  // old token so the server can reject a conflicting replacement.
  if(projectMembershipSignature(state.projectDraft)!==projectMembershipSignature(state.projectDraftBase))return;
  const members=projectDraftFrom(fresh).members;
  for(const d of [state.projectDraft,state.projectDraftBase])if(d){
    d.members=clone(members);d.ownerId=fresh.ownerId;d.membersVersion=fresh.membersVersion;
  }
  // The hidden members panel is read on every settings input. Replace its
  // controls together with the token, while leaving other settings in place.
  const form=$('#projectAdminForm'),panel=form?.querySelector('[data-pa-panel="members"]');
  if(form?.dataset.projectFor===fresh.id&&panel){
    panel.innerHTML=projectMembersPanelHTML(state.projectDraft,fresh);
    protectProjectSettings(form,canManageProjectSettings(fresh));
    bindUserSearches(panel);
    renderProjectAdminHead();syncProjectAdminTabs();syncProjectAdminSaveBar();
  }
}
// Approval refreshes the roster without discarding unsaved project settings.
async function reviewProjectJoin(id,approve,role){
  try{
    const updated=await api(`/api/project-join-requests/${id}/${approve?'approve':'reject'}`,{method:'POST',body:JSON.stringify(approve?{role:projectMemberRole(role)}:{})});
    storeProjectJoinRequest(updated);
    if(approve)await refreshProjectJoinMembers(updated.projectId);
    syncProjectJoinBox();
    const u=userById(updated.userId);
    const name=u?userDisplay(u):'The applicant';
    const message=approve?`${name} has joined the project.`:'The request was declined.';
    toast(message,'ok',2600,{data:true});
  }catch(err){toast(err.message,'err');loadProjectJoinRequests(true)}
}
function canManageProjectSettings(project){
  if(!project?.id)return false;
  if(!state.authRequired||isPlatformAdmin())return true;
  return Number(project.ownerId)>0&&Number(project.ownerId)===Number(state.currentUser?.id);
}
function canDeleteProject(project){return canManageProjectSettings(project)}
function projectDeleteRow(project){
  if(!canDeleteProject(project))return '';
  return paRow("Delete project","Removes the project from the list and retains its requirements, runs and settings for admin recovery. Finish active runs and turn off scheduled tasks before deleting.",`<button type="button" class="button danger-outline small" data-project-delete="${escapeHTML(project.id)}">Delete project</button>`,{attrs:' data-pa-row-inline'});
}
async function deleteProjectAdmin(projectId){
  const project=(state.data.projects||[]).find(p=>p.id===projectId);if(!project)return;
  const ok=await afConfirm({title:'Delete project',message:`Delete project “${project.name||project.id}”?\n\nIt will be hidden from the list while requirements, runs, and settings are kept and can be restored; ID ${project.id} remains reserved.`,danger:true,confirmText:'Delete'});
  if(!ok)return;
  try{
    await api('/api/projects/'+encodeURIComponent(project.id),{method:'DELETE'});
    invalidateProjectJoinMembers(project.id);
    state.data.projects=(state.data.projects||[]).filter(p=>p.id!==project.id);
    if(state.projectFilter===project.id){
      state.projectFilter=defaultProjectId(state.data.projects,state.currentUser?.id)||'';state.selectedIssue=null;
      rememberActiveProject(state.projectFilter);
      $('#chatNextFrame')?.contentWindow?.postMessage({type:'agentflow-project-context',projectId:state.projectFilter},location.origin);
    }
    resetProjectAdminDetail();
    history.replaceState(null,'',projectAdminHash(''));
    renderAll();renderProjectAdmin();toast(`Deleted project “${project.name||project.id}”`,'ok');
  }catch(err){toast(err.message,'err')}
}
async function deleteProjectRepository(repoId){
  const repo=(state.data.repositories||[]).find(r=>r.id===repoId);if(!repo)return;
  const project=(state.data.projects||[]).find(p=>p.id===repo.projectId),isDefault=project?.defaultRepositoryId===repo.id;
  const ok=await afConfirm({title:'Delete linked repository',message:`Delete repository “${repo.name||repo.gongfengProjectId||repo.id}”? Running LOOPs are unaffected, and this cannot be undone.${isDefault?'\n\nThis is the default repository; removing it resets the default to Unbound.':''}`,danger:true,confirmText:'Delete'});
  if(!ok)return;
  try{
    captureProjectAdminForm();
    await api('/api/repositories?id='+encodeURIComponent(repo.id),{method:'DELETE'});
    state.data.repositories=(state.data.repositories||[]).filter(r=>r.id!==repo.id);
    if(isDefault)project.defaultRepositoryId='';
    syncProjectDraftDefaultRepo(repo.projectId,'',repo.id);
    renderAll();refreshProjectAdminRepos();toast(`Deleted repository “${repo.name||repo.id}”`,'ok');
  }catch(err){toast(err.message,'err')}
}
function bindProjectAdmin(){
  $('#newProject').onclick=()=>openProjectWizard();
  $('#projectAdminBack').onclick=()=>leaveProjectAdminDetail();
  const search=$('#projectAdminSearch');if(search)search.oninput=()=>{state.projectAdminQuery=search.value;renderProjectList()};
  $$('#projectAdminFilters [data-project-filter]').forEach(b=>b.onclick=()=>{state.projectAdminFilter=b.dataset.projectFilter;renderProjectList()});
  $('#projectAdminForm').onsubmit=saveProjectAdmin;
  window.addEventListener('resize',moveProjectAdminTabIndicator);
}
function projectFactoryState(projectId){
  if(!state.projectFactoryCache)state.projectFactoryCache={};
  return state.projectFactoryCache[projectId]||null;
}
function projectFactoryPanelHTML(projectId){
  const data=projectFactoryState(projectId);
  if(!data)return '<div class="pa-rows-empty">Loading Software Factory settings…</div>';
  const cfg=data.webhookConfig||{projectId,enabled:false,secretConfigured:false,autoReworkOnMention:true,autoRepairOnPipelineFail:true,maxPipelineRepairs:2,autoIntakeLabel:'ai-factory',autonomyMode:'show',webhookPath:`/api/webhooks/gitlab/${projectId}`};
  const deliveries=data.deliveries||[];
  const scenarios=data.holdouts||[];
  const evals=data.evaluations||[];
  const pol=data.policy||{projectId,enabled:true,maxAutonomyMode:'ship',shipMaxFiles:5,shipMaxLoc:150,showMaxFiles:20,showMaxLoc:600,askPathPatterns:['migrations/**','**/*.sql','**/auth/**','**/ledger/**','**/billing/**','**/security/**','.gitlab-ci.yml','Dockerfile*','docker-compose*.yml','go.mod','package.json'],requireHoldoutForShip:true,requireZeroDeletedTestsForShip:true,maxHoldoutReworks:2,autoMergeOnShip:false};
  const gov=data.governance||{projectId,serviceIdentityEnabled:false,serviceAccountName:'',gitlabHost:'',gitlabTokenConfigured:false,allowedScopes:'write_repository,api',dailyTokenBudget:0,monthlyTokenBudget:0,budgetAction:'block'};
  const budget=data.budget||{projectId,dailyTokensUsed:0,monthlyTokensUsed:0,dailyTokenBudget:0,monthlyTokenBudget:0,dailyPercent:0,monthlyPercent:0,exceeded:false,exceedReason:'',budgetAction:'block'};
  const sharedKB=data.sharedKnowledge||[];
  const mqCfg=data.mergeQueueConfig||{projectId,enabled:false,mode:'orqestra',targetBranch:'main',autoEnqueueOnShip:true,autoEnqueueOnApprove:false,requireHoldoutGreen:true,requireCIGreen:true,specAwareConflictResolve:true,maxConflictRetries:2,speculativeBatchSize:2,notifyTelegram:true};
  const mqItems=data.mergeQueueItems||[];
  const mqSum=data.mergeQueueSummary||{enabled:false,mode:'orqestra',queued:0,verifying:0,conflict:0,resolving:0,merged24h:0,failed24h:0,activeTotal:0};
  const constDoc=data.constitution||{projectId,title:'Project Constitution',content:'',requireSignedSpecForDispatch:false,version:1};
  const constConfigured=!!data.constitutionConfigured;
  const constitutionSection=paSection("Project Constitution (constitution.md)","Immutable architectural & verification principles inherited by every Spec Kit room (Specify → Clarify → Plan → Tasks) and injected automatically into autonomous LOOP runs.",`<div class="pa-rows pa-factory-form" data-const-form>
    ${paRow("Constitution status","Version increments automatically whenever constitution.md content is updated.",`<div class="pa-factory-inline"><span class="hui-badge" data-size="sm" data-tone="${constConfigured?'success':'neutral'}"><span class="hui-badge-label">${constConfigured?`Configured · v${Number(constDoc.version)||1}`:'Starter template · v1'}</span></span>${constDoc.updatedAt?`<small class="muted">Updated ${escapeHTML(relativeTime(constDoc.updatedAt))}</small>`:''}</div>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Constitution title","Display label shown inside each Requirement’s Spec Kit workspace.",`<input type="text" class="pa-input" data-const="title" value="${escapeHTML(constDoc.title||'Project Constitution')}" placeholder="Project Constitution">`)}
    ${paRow("Strict Spec-First dispatch gate","Require a signed-off Spec Kit before manual LOOP runs can be dispatched on requirements in this project.",`<label class="pa-switch-wrap"><input type="checkbox" data-const="requireSignedSpecForDispatch" role="switch" ${constDoc.requireSignedSpecForDispatch?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Principles & Invariants (constitution.md)","Markdown rules governing architecture, testing, safety, and delivery budgets across all agents.",`<textarea class="pa-input mono" data-const="content" rows="9">${escapeHTML(constDoc.content||'')}</textarea>`,{stack:true})}
    <div class="pa-factory-actions"><button type="button" class="button primary small" data-const-save>Save Constitution</button></div>
  </div>`);
  const fmtTok=n=>{const v=Number(n)||0;return v>=1e6?`${(v/1e6).toFixed(1)}M`:v>=1e3?`${(v/1e3).toFixed(1)}k`:String(v)};
  const dailyPct=budget.dailyTokenBudget>0?Math.min(100,Math.round((budget.dailyTokensUsed/budget.dailyTokenBudget)*100)):0;
  const monthlyPct=budget.monthlyTokenBudget>0?Math.min(100,Math.round((budget.monthlyTokensUsed/budget.monthlyTokenBudget)*100)):0;
  const fullURL=`${location.origin}${cfg.webhookPath||`/api/webhooks/gitlab/${projectId}`}`;
  const policySection=paSection("Ship / Show / Ask Guardrails & Delivery Gate","Controls deterministic risk routing and automatic Holdout Verification on terminal Delivery Approval Gates (mid-flow plan/spec gates are never auto-approved).",`<div class="pa-rows pa-factory-form" data-fp-form>
    ${paRow("Enable Factory Delivery Gate","Run Holdout Verification and Ship/Show/Ask classification before human review.",`<label class="pa-switch-wrap"><input type="checkbox" data-fp="enabled" role="switch" ${pol.enabled!==false?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Maximum Autonomy Ceiling","Upper bound allowed for this project (e.g. pin sensitive repos to Ask).",`<select class="select" data-fp="maxAutonomyMode"><option value="ship"${pol.maxAutonomyMode==='ship'?' selected':''}>Ship · Allow auto-approve on small verified diffs</option><option value="show"${pol.maxAutonomyMode==='show'?' selected':''}>Show · Always require 1 reviewer + Evidence Bundle</option><option value="ask"${pol.maxAutonomyMode==='ask'?' selected':''}>Ask · Always require strict CODEOWNERS sign-off</option></select>`)}
    ${paRow("Ship budget (max files / LOC)","Changes exceeding either threshold automatically escalate to Show.",`<div class="pa-factory-inline"><input type="number" class="pa-input mono pa-num-sm" data-fp="shipMaxFiles" min="1" max="100" value="${Number(pol.shipMaxFiles)||5}" aria-label="Ship max files"><span class="muted">files</span><input type="number" class="pa-input mono pa-num-sm" data-fp="shipMaxLoc" min="10" max="5000" value="${Number(pol.shipMaxLoc)||150}" aria-label="Ship max LOC"><span class="muted">LOC</span></div>`)}
    ${paRow("Show budget (max files / LOC)","Changes exceeding either threshold automatically escalate to Ask.",`<div class="pa-factory-inline"><input type="number" class="pa-input mono pa-num-sm" data-fp="showMaxFiles" min="1" max="500" value="${Number(pol.showMaxFiles)||20}" aria-label="Show max files"><span class="muted">files</span><input type="number" class="pa-input mono pa-num-sm" data-fp="showMaxLoc" min="50" max="20000" value="${Number(pol.showMaxLoc)||600}" aria-label="Show max LOC"><span class="muted">LOC</span></div>`)}
    ${paRow("Sensitive Ask path globs","Touching any matching path escalates directly to Ask and checks .gitlab/CODEOWNERS (one glob per line).",`<textarea class="pa-input mono" data-fp="askPathPatterns" rows="4">${escapeHTML((pol.askPathPatterns||[]).join('\n'))}</textarea>`,{stack:true})}
    ${paRow("Require Holdout for Ship","Projects with 0 enabled holdouts stay in Show until holdouts are added.",`<label class="pa-switch-wrap"><input type="checkbox" data-fp="requireHoldoutForShip" role="switch" ${pol.requireHoldoutForShip!==false?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Block Ship on deleted tests","Escalate to Ask if a diff deletes more test lines than it adds.",`<label class="pa-switch-wrap"><input type="checkbox" data-fp="requireZeroDeletedTestsForShip" role="switch" ${pol.requireZeroDeletedTestsForShip!==false?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Max Holdout auto-reworks","Blind diagnostic rework cap before escalating to Ask (stops early on repeated identical failures).",`<div class="pa-factory-inline"><input type="number" class="pa-input mono pa-num-sm" data-fp="maxHoldoutReworks" min="0" max="10" value="${Number(pol.maxHoldoutReworks??2)}" aria-label="Max holdout auto-reworks"><span class="muted">reworks</span></div>`)}
    ${paRow("Opt-in GitLab Auto-Merge (MWPS)","When a run auto-approves under Ship, schedule GitLab Merge When Pipeline Succeeds on the linked MR (fails safe to Show on error).",`<label class="pa-switch-wrap"><input type="checkbox" data-fp="autoMergeOnShip" role="switch" ${pol.autoMergeOnShip?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    <div class="pa-factory-actions"><button type="button" class="button primary small" data-fp-save>Save factory policy</button></div>
  </div>`);
  const govMeter=`<div class="pa-gov-meter${budget.exceeded?' is-exceeded':''}">
    <div class="pa-gov-meter-col">
      <div class="pa-gov-meter-head"><span>Daily token spend</span><code class="mono">${fmtTok(budget.dailyTokensUsed)} / ${budget.dailyTokenBudget>0?fmtTok(budget.dailyTokenBudget):'∞'}</code></div>
      <div class="pa-gov-bar"><div class="pa-gov-fill" style="width:${dailyPct}%"></div></div>
    </div>
    <div class="pa-gov-meter-col">
      <div class="pa-gov-meter-head"><span>Monthly token spend</span><code class="mono">${fmtTok(budget.monthlyTokensUsed)} / ${budget.monthlyTokenBudget>0?fmtTok(budget.monthlyTokenBudget):'∞'}</code></div>
      <div class="pa-gov-bar"><div class="pa-gov-fill" style="width:${monthlyPct}%"></div></div>
    </div>
    ${budget.exceeded?`<div class="pa-gov-alert">${escapeHTML(budget.exceedReason||'Token budget cap reached')}</div>`:''}
  </div>`;
  const governanceSection=paSection("GitLab Service Identity & Token Budget Caps","Use a project-scoped GitLab Project Access Token instead of departing personal tokens for Ship auto-merge and automations, and enforce daily/monthly token spend guardrails.",`<div class="pa-rows pa-factory-form" data-gov-form>
    ${govMeter}
    ${paRow("Enable GitLab Service Identity","Prefer this project bot token for GitLab Ship MWPS auto-merge and scheduled automation runs.",`<label class="pa-switch-wrap"><input type="checkbox" data-gov="serviceIdentityEnabled" role="switch" ${gov.serviceIdentityEnabled?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Service account label","Display label recorded in Mission Control and audit logs (e.g. orqestra-factory-bot).",`<input type="text" class="pa-input mono" data-gov="serviceAccountName" value="${escapeHTML(gov.serviceAccountName||'')}" placeholder="orqestra-factory-bot">`)}
    ${paRow("Self-hosted GitLab host","Optional hostname or base URL (defaults to linked repository host when blank).",`<input type="text" class="pa-input mono" data-gov="gitlabHost" value="${escapeHTML(gov.gitlabHost||'')}" placeholder="https://gitlab.corp.local">`)}
    ${paRow("GitLab Project Access Token",gov.gitlabTokenConfigured?'Sealed at rest (AES-GCM). Enter a new token to rotate, or check Clear below to remove.':'Least-privilege GitLab Project Access Token (recommended scopes: write_repository, api).',`<div class="pa-factory-inline"><input type="password" class="pa-input mono" style="flex:1 1 220px" data-gov="gitlabToken" autocomplete="new-password" placeholder="${gov.gitlabTokenConfigured?'Configured — enter to rotate':'glpat-xxxxxxxxxxxx'}">${gov.gitlabTokenConfigured?'<label class="pa-gov-clear"><input type="checkbox" data-gov="clearToken"> Clear</label>':''}</div>`)}
    ${paRow("Allowed token scopes","Documented scopes expected on this project token.",`<input type="text" class="pa-input mono" data-gov="allowedScopes" value="${escapeHTML(gov.allowedScopes||'write_repository,api')}" placeholder="write_repository,api">`)}
    ${paRow("Daily / Monthly token caps","Set to 0 for uncapped. Enforced before scheduled AI prompts and LOOP dispatches.",`<div class="pa-factory-inline"><input type="number" class="pa-input mono pa-num-md" data-gov="dailyTokenBudget" min="0" step="1000" value="${Number(gov.dailyTokenBudget)||0}" aria-label="Daily token budget"><span class="muted">daily</span><input type="number" class="pa-input mono pa-num-md" data-gov="monthlyTokenBudget" min="0" step="10000" value="${Number(gov.monthlyTokenBudget)||0}" aria-label="Monthly token budget"><span class="muted">monthly</span></div>`)}
    ${paRow("Cap enforcement policy","Choose whether exceeding the token cap pauses scheduled jobs or only alerts in Mission Control.",`<select class="select" data-gov="budgetAction"><option value="block"${(gov.budgetAction||'block')==='block'?' selected':''}>Block · Pause scheduled automations when cap exceeded</option><option value="warn"${gov.budgetAction==='warn'?' selected':''}>Warn · Alert in Mission Control without blocking</option></select>`)}
    <div class="pa-factory-actions"><button type="button" class="button primary small" data-gov-save>Save governance</button></div>
  </div>`);
  const webhookSection=paSection("Self-Hosted GitLab Webhooks & Ship / Show / Ask","Receive real-time MR @orqestra commands, CI failure auto-repair triggers, and labeled issue intake from your self-hosted GitLab instance.",`<div class="pa-rows pa-factory-form" data-gl-form>
    ${paRow("Webhook receiver URL","Configure this URL in GitLab Project Settings → Webhooks with X-Gitlab-Token.",`<div class="pa-factory-url"><code data-gl-url>${escapeHTML(fullURL)}</code><button type="button" class="button ghost small" data-gl-copy>Copy URL</button></div>`)}
    ${paRow("Enable GitLab Webhooks","Verify incoming X-Gitlab-Token headers and process subscribed events.",`<label class="pa-switch-wrap"><input type="checkbox" data-gl="enabled" role="switch" ${cfg.enabled?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Webhook Secret Token",cfg.secretConfigured?'Secret token is saved (hashed at rest). Enter a new value to rotate it.':'Set the same secret token in GitLab Webhooks to authenticate incoming payloads.',`<input type="password" class="pa-input mono" data-gl="secretToken" autocomplete="new-password" placeholder="${cfg.secretConfigured?'Configured — enter to rotate':'Enter shared X-Gitlab-Token secret'}">`)}
    ${paRow("Default Autonomy Policy","Ship (auto-merge low-risk), Show (preview + 1 reviewer), or Ask (strict CODEOWNERS sign-off).",`<select class="select" data-gl="autonomyMode"><option value="ship"${cfg.autonomyMode==='ship'?' selected':''}>Ship · Auto-merge when CI + Holdouts pass</option><option value="show"${cfg.autonomyMode==='show'?' selected':''}>Show · Live Preview + Evidence Bundle review</option><option value="ask"${cfg.autonomyMode==='ask'?' selected':''}>Ask · Mandatory CODEOWNERS sign-off</option></select>`)}
    ${paRow("Auto-intake GitLab label","GitLab issues carrying this label automatically create linked Orqestra requirements.",`<input type="text" class="pa-input mono" data-gl="autoIntakeLabel" value="${escapeHTML(cfg.autoIntakeLabel||'ai-factory')}" placeholder="ai-factory">`)}
    ${paRow("MR @orqestra commands","Allow @orqestra fix / @orqestra approve comments directly on GitLab MR diff lines.",`<label class="pa-switch-wrap"><input type="checkbox" data-gl="autoReworkOnMention" role="switch" ${cfg.autoReworkOnMention!==false?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Pipeline failure auto-repair","Automatically bounce waiting runs back to rework on failed GitLab CI pipelines (bounded retries).",`<div class="pa-factory-inline"><label class="pa-switch-wrap"><input type="checkbox" data-gl="autoRepairOnPipelineFail" role="switch" ${cfg.autoRepairOnPipelineFail!==false?'checked':''}><span class="pa-switch"></span></label><input type="number" class="pa-input mono pa-num-sm" data-gl="maxPipelineRepairs" min="1" max="10" value="${Number(cfg.maxPipelineRepairs)||2}" aria-label="Max CI auto-repairs"><span class="muted">max retries</span></div>`)}
    <div class="pa-factory-actions"><button type="button" class="button primary small" data-gl-save>Save webhook settings</button></div>
    ${deliveries.length?`<div class="pa-wh-list"><div class="pa-wh-head">Recent webhook deliveries (${deliveries.length})</div>${deliveries.slice(0,8).map(d=>`<div class="pa-wh-row"><span class="hui-badge" data-size="sm" data-tone="${d.status==='processed'?'success':d.status==='failed'?'error':'neutral'}"><span class="hui-badge-label">${escapeHTML(d.status)}</span></span><code class="mono">${escapeHTML(d.eventType||d.action||'event')}</code><span class="pa-wh-sum">${escapeHTML(d.summary||d.action||'—')}</span><small class="muted">${escapeHTML(relativeTime(d.createdAt))}</small></div>`).join('')}</div>`:''}
  </div>`);
  const latestEval=evals[0];
  const evalBanner=latestEval?`<div class="pa-ho-eval ${latestEval.status==='passed'?'is-pass':'is-fail'}"><b>Latest Holdout Check: ${latestEval.passed} / ${latestEval.total} passed</b><small>${escapeHTML(relativeTime(latestEval.createdAt))}</small>${(latestEval.results||[]).map(r=>`<div class="pa-ho-eval-row"><span>${r.passed?'✓':'✗'} ${escapeHTML(r.title)}</span><small>${escapeHTML(r.diagnostic||'')}</small></div>`).join('')}</div>`:'';
  const hoRows=scenarios.length?scenarios.map(s=>`<div class="pa-ho-item" data-ho-id="${escapeHTML(s.id)}"><div class="pa-ho-main"><div class="pa-ho-top"><b>${escapeHTML(s.title)}</b><span class="pa-chip">${escapeHTML(s.source||'manual')}</span><span class="pa-chip">${escapeHTML(s.checkType||'assertion')}</span>${s.blind?'<span class="pa-chip cur">Blind to Coder</span>':''}<span class="pa-chip">${escapeHTML((s.autonomyTier||'show').toUpperCase())}</span></div>${s.description?`<p class="muted">${escapeHTML(s.description)}</p>`:''}${s.targetUrl?`<code class="mono">${escapeHTML((s.httpMethod||'GET')+' '+s.targetUrl)}</code>`:s.expectedContains?`<code class="mono">${escapeHTML(s.expectedContains.slice(0,140))}</code>`:''}</div><button type="button" class="button ghost small" data-ho-delete="${escapeHTML(s.id)}">Delete</button></div>`).join(''):'<div class="pa-rows-empty">No holdout scenarios yet. Add one below or promote directly from Team Review (Review-to-Holdout).</div>';
  const holdoutSection=paSection("In-Platform Holdout Verification Suite","Stored inside Orqestra and hidden from Coder agents so they cannot edit tests to pass. Build organically from Specs, Reviews, and Bugs — no external QA repo needed.",`<div class="pa-rows pa-ho-wrap">
    ${evalBanner}
    <div class="pa-ho-list">${hoRows}</div>
    <div class="pa-ho-creator" data-ho-creator>
      <div class="pa-ho-creator-head">Add holdout scenario</div>
      <div class="pa-ho-grid">
        <input type="text" class="pa-input" data-ho="title" placeholder="Scenario title (e.g. JPY zero-decimal rounding)">
        <select class="select" data-ho="source"><option value="spec">Spec-to-Holdout</option><option value="review">Review-to-Holdout</option><option value="bug">Bug-to-Holdout</option><option value="manual">Manual</option></select>
        <select class="select" data-ho="checkType"><option value="assertion">Behavioral Assertion</option><option value="http">HTTP Endpoint Check</option><option value="command">Isolated Shell Check</option></select>
        <select class="select" data-ho="autonomyTier"><option value="show">Show tier</option><option value="ask">Ask tier</option><option value="ship">Ship tier</option></select>
      </div>
      <input type="text" class="pa-input mono" data-ho="targetUrl" placeholder="Optional HTTP Target URL (for HTTP checks, e.g. http://localhost:8090/api/health)">
      <textarea class="pa-input mono" data-ho="expectedContains" rows="2" placeholder="Expected markers (one per line; prefix with ! for forbidden pattern, e.g. !float64)"></textarea>
      <textarea class="pa-input" data-ho="description" rows="2" placeholder="Optional context / acceptance criteria"></textarea>
      <div class="pa-factory-actions">
        <button type="button" class="button primary small" data-ho-add>+ Lock Holdout Scenario</button>
      </div>
    </div>
  </div>`,`<button type="button" class="button ghost small" data-ho-run ${scenarios.length?'':'disabled'}>Run holdout check</button>`);
  const pkRows=sharedKB.length?sharedKB.map(c=>`<div class="pa-ho-item" data-pk-id="${escapeHTML(c.id)}"><div class="pa-ho-main"><div class="pa-ho-top"><b>${escapeHTML(c.name)}</b><span class="hui-badge" data-size="sm" data-tone="accent"><span class="hui-badge-label">Project-shared</span></span><span class="pa-chip">${escapeHTML(c.type||'mcp')}</span>${c.secretConfigured?'<span class="pa-chip cur">Credential sealed</span>':''}</div><code class="mono">${escapeHTML(c.endpoint||'—')}</code></div><button type="button" class="button ghost small" data-pk-delete="${escapeHTML(c.id)}">Delete</button></div>`).join(''):'<div class="pa-rows-empty">No project-shared knowledge connectors yet. Add architecture docs, ADRs, or runbooks so every squad member and LOOP agent searches the same source of truth.</div>';
  const sharedKBSection=paSection("Project-Shared Knowledge Base","Read-only knowledge connectors shared across every member and LOOP agent in this project (sealed credentials remain isolated from personal connectors).",`<div class="pa-rows pa-ho-wrap">
    <div class="pa-ho-list">${pkRows}</div>
    <div class="pa-ho-creator" data-pk-creator>
      <div class="pa-ho-creator-head">Add project-shared connector</div>
      <div class="pa-pk-grid">
        <input type="text" class="pa-input" data-pk="name" placeholder="Name (e.g. Architecture Wiki)">
        <select class="select" data-pk="type"><option value="notion">Notion</option><option value="mcp">MCP Knowledge Server</option><option value="weknora">WeKnora</option><option value="feishu">Feishu / Lark Wiki</option><option value="obsidian">Obsidian REST API</option><option value="siyuan">SiYuan Notes</option></select>
      </div>
      <div class="pa-pk-grid">
        <input type="text" class="pa-input mono" data-pk="endpoint" placeholder="https://api.notion.com">
        <input type="password" class="pa-input mono" data-pk="token" autocomplete="new-password" placeholder="Read-only API token">
      </div>
      <div class="pa-factory-actions">
        <button type="button" class="button primary small" data-pk-add>+ Add shared connector</button>
      </div>
    </div>
  </div>`);
  const mqTone=st=>({queued:'neutral',rebasing:'info',verifying:'info',merging:'info',conflict:'error',resolving:'warn',merged:'success',failed:'error',cancelled:'neutral'}[String(st||'').toLowerCase()]||'neutral');
  const mqRows=mqItems.length?mqItems.slice(0,12).map(it=>{
    const st=String(it.status||'queued').toLowerCase();
    const active=['queued','rebasing','verifying','merging','conflict','resolving'].includes(st);
    const ciTone=it.ciStatus==='passed'?'success':it.ciStatus==='failed'?'error':it.ciStatus==='running'?'info':'neutral';
    const hoTone=it.holdoutStatus==='passed'?'success':it.holdoutStatus==='failed'?'error':'neutral';
    const conflicts=Array.isArray(it.conflictFiles)&&it.conflictFiles.length?`<div class="pa-mq-files">${it.conflictFiles.map(f=>`<span class="pa-mq-file">${escapeHTML(f)}</span>`).join('')}</div>`:'';
    const specBox=it.specContext?`<details class="pa-mq-spec"><summary>Spec-Aware Conflict Brief${it.conflictAttempts?` · attempt ${it.conflictAttempts}`:''}</summary><pre>${escapeHTML(it.specContext)}</pre></details>`:'';
    return `<div class="pa-ho-item" data-mq-id="${escapeHTML(it.id)}"><div class="pa-ho-main"><div class="pa-ho-top">${active?`<span class="pa-chip mono">#${Number(it.position||1)}</span>`:''}<b>${escapeHTML(it.title)}</b><span class="hui-badge" data-size="sm" data-tone="${mqTone(st)}"><span class="hui-badge-label">${escapeHTML(st)}</span></span><span class="pa-chip">${escapeHTML((it.autonomyTier||'show').toUpperCase())}</span><span class="hui-badge" data-size="sm" data-tone="${ciTone}"><span class="hui-badge-label">CI: ${escapeHTML(it.ciStatus||'unknown')}</span></span><span class="hui-badge" data-size="sm" data-tone="${hoTone}"><span class="hui-badge-label">Holdout: ${escapeHTML(it.holdoutStatus||'pending')}</span></span></div><code class="mono">${escapeHTML(it.mrUrl||(it.mrIid?`!${it.mrIid}`:'—'))}${it.sourceBranch?` · ${escapeHTML(it.sourceBranch)} → ${escapeHTML(it.targetBranch||'main')}`:''}</code>${it.lastError?`<p class="pa-mq-err">${escapeHTML(it.lastError)}</p>`:''}${conflicts}${specBox}</div><div class="pa-mq-actions">${st==='conflict'?`<button type="button" class="button hui-btn-soft small" data-mq-resolve="${escapeHTML(it.id)}">Resolve with Spec</button>`:''}${st==='queued'&&Number(it.position)>1?`<button type="button" class="button ghost small" data-mq-promote="${escapeHTML(it.id)}">Promote</button>`:''}${(st==='conflict'||st==='failed'||st==='resolving')?`<button type="button" class="button ghost small" data-mq-retry="${escapeHTML(it.id)}">Retry</button>`:''}${active?`<button type="button" class="button ghost small" data-mq-cancel="${escapeHTML(it.id)}">Dequeue</button>`:''}</div></div>`;
  }).join(''):'<div class="pa-rows-empty">Merge queue is clear. Approved or Ship-tier GitLab MRs appear here for speculative rebase, blind Holdout verification, and conflict-safe merge.</div>';
  const refinerySection=paSection("GitLab Speculative Merge Queue (Refinery)","Keep main green when parallel agents and engineers open MRs concurrently. Supports Orqestra's built-in queue (GitLab CE/Free) or GitLab Merge Trains, plus Spec-Aware Semantic Conflict Resolution.",`<div class="pa-rows pa-factory-form" data-mq-form>
    <div class="pa-mq-strip"><span><b>${mqSum.queued||0}</b> queued</span><span><b>${mqSum.verifying||0}</b> verifying</span><span><b${mqSum.conflict?' class="is-err"':''}>${mqSum.conflict||0}</b> conflict</span><span><b>${mqSum.resolving||0}</b> resolving</span><span><b>${mqSum.merged24h||0}</b> merged (24h)</span></div>
    ${paRow("Enable Refinery Merge Queue","Sequence eligible MRs through rebase, blind Holdout verification, CI gating, and serialized merges.",`<label class="pa-switch-wrap"><input type="checkbox" data-mq="enabled" role="switch" ${mqCfg.enabled?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    ${paRow("Merge Queue engine","Use Orqestra Built-in Queue on GitLab CE/Free, or delegate to GitLab Merge Trains on Premium/Ultimate.",`<select class="select" data-mq="mode"><option value="orqestra"${mqCfg.mode!=='gitlab_train'?' selected':''}>Orqestra Queue (GitLab CE / EE)</option><option value="gitlab_train"${mqCfg.mode==='gitlab_train'?' selected':''}>GitLab Merge Train (Premium+)</option></select>`)}
    ${paRow("Target integration branch","Default protected branch guarded by Refinery (e.g. main or develop).",`<input type="text" class="pa-input mono" data-mq="targetBranch" value="${escapeHTML(mqCfg.targetBranch||'main')}" placeholder="main">`)}
    ${paRow("Auto-enqueue triggers","Automatically push Ship auto-approved or human-approved MRs into Refinery.",`<div class="pa-factory-inline"><label class="pa-gov-clear"><input type="checkbox" data-mq="autoEnqueueOnShip" ${mqCfg.autoEnqueueOnShip!==false?'checked':''}> On Ship auto-approve</label><label class="pa-gov-clear"><input type="checkbox" data-mq="autoEnqueueOnApprove" ${mqCfg.autoEnqueueOnApprove?'checked':''}> On human approve</label></div>`)}
    ${paRow("Merge verification gates","Require blind Holdout Scenarios and GitLab CI pipelines to pass before landing.",`<div class="pa-factory-inline"><label class="pa-gov-clear"><input type="checkbox" data-mq="requireHoldoutGreen" ${mqCfg.requireHoldoutGreen!==false?'checked':''}> Require Holdouts green</label><label class="pa-gov-clear"><input type="checkbox" data-mq="requireCIGreen" ${mqCfg.requireCIGreen!==false?'checked':''}> Require GitLab CI green</label></div>`)}
    ${paRow("Spec-Aware Conflict Resolver","Feed BOTH the incoming MR spec and recently landed baseline MR specs into conflict rework.",`<div class="pa-factory-inline"><label class="pa-switch-wrap"><input type="checkbox" data-mq="specAwareConflictResolve" role="switch" ${mqCfg.specAwareConflictResolve!==false?'checked':''}><span class="pa-switch"></span></label><input type="number" class="pa-input mono pa-num-sm" data-mq="maxConflictRetries" min="0" max="10" value="${Number(mqCfg.maxConflictRetries??2)}" aria-label="Max conflict retries"><span class="muted">retries</span><input type="number" class="pa-input mono pa-num-sm" data-mq="speculativeBatchSize" min="1" max="10" value="${Number(mqCfg.speculativeBatchSize)||2}" aria-label="Speculative batch size"><span class="muted">batch</span></div>`)}
    ${paRow("Telegram conflict & merge alerts","Send Refinery conflict escalations and merged digests to enabled project bots.",`<label class="pa-switch-wrap"><input type="checkbox" data-mq="notifyTelegram" role="switch" ${mqCfg.notifyTelegram!==false?'checked':''}><span class="pa-switch"></span></label>`,{attrs:' data-pa-row-inline'})}
    <div class="pa-factory-actions"><button type="button" class="button primary small" data-mq-save>Save Refinery settings</button></div>
    <div class="pa-ho-list">${mqRows}</div>
    <div class="pa-ho-creator" data-mq-creator>
      <div class="pa-ho-creator-head">Enqueue GitLab Merge Request</div>
      <div class="pa-pk-grid">
        <input type="text" class="pa-input mono" data-mq-new="mrUrl" placeholder="https://gitlab.corp.local/group/repo/-/merge_requests/42">
        <input type="text" class="pa-input" data-mq-new="title" placeholder="MR title (e.g. Fix JPY rounding guard)">
      </div>
      <div class="pa-ho-grid">
        <input type="text" class="pa-input mono" data-mq-new="sourceBranch" placeholder="Source branch (feat/...)">
        <select class="select" data-mq-new="autonomyTier"><option value="ship">Ship tier</option><option value="show" selected>Show tier</option><option value="ask">Ask tier</option></select>
        <select class="select" data-mq-new="ciStatus"><option value="passed">CI: Passed</option><option value="running">CI: Running</option><option value="unknown">CI: Unknown</option></select>
        <input type="text" class="pa-input mono" data-mq-new="conflictFiles" placeholder="Conflict files (CSV)">
      </div>
      <div class="pa-factory-actions"><button type="button" class="button primary small" data-mq-enqueue>+ Enqueue MR</button></div>
    </div>
  </div>`,`<button type="button" class="button ghost small" data-mq-process ${mqSum.activeTotal?'':'disabled'}>Process queue</button>`);
  return constitutionSection+policySection+refinerySection+governanceSection+holdoutSection+sharedKBSection+webhookSection;
}
async function loadProjectFactoryData(projectId){
  if(!projectId)return;
  try{
    const [wh,ho,gov,pk,mq,cn]=await Promise.all([
      api(`/api/projects/${encodeURIComponent(projectId)}/webhooks/gitlab`,{silent:true}).catch(()=>null),
      api(`/api/projects/${encodeURIComponent(projectId)}/holdouts`,{silent:true}).catch(()=>null),
      api(`/api/projects/${encodeURIComponent(projectId)}/governance`,{silent:true}).catch(()=>null),
      api(`/api/projects/${encodeURIComponent(projectId)}/knowledge/connectors`,{silent:true}).catch(()=>[]),
      api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue`,{silent:true}).catch(()=>null),
      api(`/api/projects/${encodeURIComponent(projectId)}/constitution`,{silent:true}).catch(()=>null),
    ]);
    if(!state.projectFactoryCache)state.projectFactoryCache={};
    state.projectFactoryCache[projectId]={
      webhookConfig:wh?.config||null,
      deliveries:wh?.deliveries||[],
      holdouts:ho?.scenarios||[],
      evaluations:ho?.evaluations||[],
      policy:ho?.policy||null,
      governance:gov?.governance||null,
      budget:gov?.budget||null,
      sharedKnowledge:Array.isArray(pk?.connectors)?pk.connectors:(Array.isArray(pk)?pk:[]),
      mergeQueueConfig:mq?.config||null,
      mergeQueueItems:Array.isArray(mq?.items)?mq.items:[],
      mergeQueueSummary:mq?.summary||null,
      constitution:cn?.constitution||null,
      constitutionConfigured:!!cn?.configured,
    };
    const box=$(`#projectAdminForm [data-pa-factory-box][data-project-id="${CSS.escape(projectId)}"]`);
    if(box){
      box.innerHTML=projectFactoryPanelHTML(projectId);
      bindProjectFactoryPanel(box,projectId);
      syncProjectAdminTabs();
    }
  }catch(e){console.warn('loadProjectFactoryData',e)}
}
function bindProjectFactoryPanel(root,projectId){
  if(!root)return;
  const saveConstBtn=root.querySelector('[data-const-save]');
  if(saveConstBtn)saveConstBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-const="${k}"]`);
    const content=String(val('content')?.value||'').trim();
    if(!content)return toast('Constitution content cannot be empty','err');
    try{
      const res=await api(`/api/projects/${encodeURIComponent(projectId)}/constitution`,{method:'PUT',body:JSON.stringify({
        title:String(val('title')?.value||'Project Constitution').trim()||'Project Constitution',
        content,
        requireSignedSpecForDispatch:!!val('requireSignedSpecForDispatch')?.checked,
      })});
      toast(`Project Constitution saved (v${res?.constitution?.version||1})`,'ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  const saveFpBtn=root.querySelector('[data-fp-save]');
  if(saveFpBtn)saveFpBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-fp="${k}"]`);
    const patterns=String(val('askPathPatterns')?.value||'').split('\n').map(s=>s.trim()).filter(Boolean);
    const body={
      enabled:!!val('enabled')?.checked,
      maxAutonomyMode:String(val('maxAutonomyMode')?.value||'ship'),
      shipMaxFiles:Number(val('shipMaxFiles')?.value)||5,
      shipMaxLoc:Number(val('shipMaxLoc')?.value)||150,
      showMaxFiles:Number(val('showMaxFiles')?.value)||20,
      showMaxLoc:Number(val('showMaxLoc')?.value)||600,
      askPathPatterns:patterns,
      requireHoldoutForShip:!!val('requireHoldoutForShip')?.checked,
      requireZeroDeletedTestsForShip:!!val('requireZeroDeletedTestsForShip')?.checked,
      maxHoldoutReworks:Number(val('maxHoldoutReworks')?.value??2),
      autoMergeOnShip:!!val('autoMergeOnShip')?.checked,
    };
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/factory-policy`,{method:'PUT',body:JSON.stringify(body)});
      toast('Factory Ship / Show / Ask policy saved','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  const copyBtn=root.querySelector('[data-gl-copy]');
  if(copyBtn)copyBtn.onclick=async()=>{
    const text=root.querySelector('[data-gl-url]')?.textContent||'';
    try{await navigator.clipboard.writeText(text);toast('Webhook URL copied','ok')}catch{toast('Copy failed','err')}
  };
  const saveBtn=root.querySelector('[data-gl-save]');
  if(saveBtn)saveBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-gl="${k}"]`);
    const body={
      enabled:!!val('enabled')?.checked,
      secretToken:String(val('secretToken')?.value||'').trim(),
      autonomyMode:String(val('autonomyMode')?.value||'show'),
      autoIntakeLabel:String(val('autoIntakeLabel')?.value||'ai-factory').trim(),
      autoReworkOnMention:!!val('autoReworkOnMention')?.checked,
      autoRepairOnPipelineFail:!!val('autoRepairOnPipelineFail')?.checked,
      maxPipelineRepairs:Number(val('maxPipelineRepairs')?.value)||2,
    };
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/webhooks/gitlab`,{method:'PUT',body:JSON.stringify(body)});
      toast('GitLab webhook settings saved','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  const addHoBtn=root.querySelector('[data-ho-add]');
  if(addHoBtn)addHoBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-ho="${k}"]`);
    const title=String(val('title')?.value||'').trim();
    if(!title)return toast('Enter a holdout scenario title first','err');
    const body={
      title,
      source:String(val('source')?.value||'spec'),
      checkType:String(val('checkType')?.value||'assertion'),
      autonomyTier:String(val('autonomyTier')?.value||'show'),
      targetUrl:String(val('targetUrl')?.value||'').trim(),
      expectedContains:String(val('expectedContains')?.value||''),
      description:String(val('description')?.value||'').trim(),
      blind:true,
      enabled:true,
    };
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/holdouts`,{method:'POST',body:JSON.stringify(body)});
      toast('Holdout scenario locked (blind to Coder agents)','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  const runHoBtn=root.querySelector('[data-ho-run]');
  if(runHoBtn)runHoBtn.onclick=async()=>{
    try{
      const ev=await api(`/api/projects/${encodeURIComponent(projectId)}/holdouts/evaluate`,{method:'POST',body:JSON.stringify({})});
      toast(`Holdout check finished: ${ev.passed}/${ev.total} passed`,ev.failed?'warn':'ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  root.querySelectorAll('[data-ho-delete]').forEach(btn=>btn.onclick=async()=>{
    const sid=btn.dataset.hoDelete;
    if(!await afConfirm({title:'Delete holdout scenario',message:'Remove this behavioral holdout scenario from the project?',danger:true,confirmText:'Delete'}))return;
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/holdouts/${encodeURIComponent(sid)}`,{method:'DELETE'});
      toast('Holdout scenario deleted','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  });
  const saveGovBtn=root.querySelector('[data-gov-save]');
  if(saveGovBtn)saveGovBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-gov="${k}"]`);
    const body={
      serviceIdentityEnabled:!!val('serviceIdentityEnabled')?.checked,
      serviceAccountName:String(val('serviceAccountName')?.value||'').trim(),
      gitlabHost:String(val('gitlabHost')?.value||'').trim(),
      gitlabToken:String(val('gitlabToken')?.value||'').trim(),
      clearToken:!!val('clearToken')?.checked,
      allowedScopes:String(val('allowedScopes')?.value||'write_repository,api').trim(),
      dailyTokenBudget:Math.max(0,Number(val('dailyTokenBudget')?.value)||0),
      monthlyTokenBudget:Math.max(0,Number(val('monthlyTokenBudget')?.value)||0),
      budgetAction:String(val('budgetAction')?.value||'block'),
    };
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/governance`,{method:'PUT',body:JSON.stringify(body)});
      toast('Project governance & token budgets saved','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  const addPkBtn=root.querySelector('[data-pk-add]');
  if(addPkBtn)addPkBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-pk="${k}"]`);
    const name=String(val('name')?.value||'').trim();
    const type=String(val('type')?.value||'notion');
    const endpoint=String(val('endpoint')?.value||'').trim();
    const token=String(val('token')?.value||'').trim();
    if(!name)return toast('Enter a display name for the shared connector','err');
    if(!endpoint)return toast('Enter the connector endpoint URL','err');
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/knowledge/connectors`,{method:'POST',body:JSON.stringify({name,type,endpoint,token,enabled:true})});
      toast('Project-shared knowledge connector added','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  root.querySelectorAll('[data-pk-delete]').forEach(btn=>btn.onclick=async()=>{
    const cid=btn.dataset.pkDelete;
    if(!await afConfirm({title:'Delete shared knowledge connector',message:'Remove this project-shared knowledge connector for all squad members?',danger:true,confirmText:'Delete'}))return;
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/knowledge/connectors/${encodeURIComponent(cid)}`,{method:'DELETE'});
      toast('Project-shared knowledge connector removed','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  });
  const saveMqBtn=root.querySelector('[data-mq-save]');
  if(saveMqBtn)saveMqBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-mq="${k}"]`);
    const body={
      enabled:!!val('enabled')?.checked,
      mode:String(val('mode')?.value||'orqestra'),
      targetBranch:String(val('targetBranch')?.value||'main').trim()||'main',
      autoEnqueueOnShip:!!val('autoEnqueueOnShip')?.checked,
      autoEnqueueOnApprove:!!val('autoEnqueueOnApprove')?.checked,
      requireHoldoutGreen:!!val('requireHoldoutGreen')?.checked,
      requireCIGreen:!!val('requireCIGreen')?.checked,
      specAwareConflictResolve:!!val('specAwareConflictResolve')?.checked,
      maxConflictRetries:Math.max(0,Number(val('maxConflictRetries')?.value??2)),
      speculativeBatchSize:Math.max(1,Number(val('speculativeBatchSize')?.value)||2),
      notifyTelegram:!!val('notifyTelegram')?.checked,
    };
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue/config`,{method:'PUT',body:JSON.stringify(body)});
      toast('Refinery Merge Queue settings saved','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  const procMqBtn=root.querySelector('[data-mq-process]');
  if(procMqBtn)procMqBtn.onclick=async()=>{
    procMqBtn.disabled=true;
    try{
      const res=await api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue/process`,{method:'POST'});
      toast(res?.detail||`Refinery: ${res?.action||'done'}`,res?.action?.includes('fail')||res?.action?.includes('conflict')?'warn':'ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err');procMqBtn.disabled=false}
  };
  const enqMqBtn=root.querySelector('[data-mq-enqueue]');
  if(enqMqBtn)enqMqBtn.onclick=async()=>{
    const val=k=>root.querySelector(`[data-mq-new="${k}"]`);
    const mrUrl=String(val('mrUrl')?.value||'').trim();
    const title=String(val('title')?.value||'').trim();
    if(!mrUrl)return toast('Enter a GitLab Merge Request URL first','err');
    const conflictFiles=String(val('conflictFiles')?.value||'').split(',').map(s=>s.trim()).filter(Boolean);
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue/items`,{method:'POST',body:JSON.stringify({
        mrUrl,
        title,
        sourceBranch:String(val('sourceBranch')?.value||'').trim(),
        autonomyTier:String(val('autonomyTier')?.value||'show'),
        ciStatus:String(val('ciStatus')?.value||'passed'),
        conflictFiles,
      })});
      toast('Merge Request added to Refinery queue','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  };
  root.querySelectorAll('[data-mq-resolve]').forEach(btn=>btn.onclick=async()=>{
    const id=btn.dataset.mqResolve;
    btn.disabled=true;
    try{
      const res=await api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue/items/${encodeURIComponent(id)}/resolve-conflict`,{method:'POST'});
      toast(res?.reworkDispatched?'Spec-Aware Conflict Resolution dispatched to coding LOOP':'Dual-spec conflict resolution brief generated','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err');btn.disabled=false}
  });
  root.querySelectorAll('[data-mq-promote]').forEach(btn=>btn.onclick=async()=>{
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue/items/${encodeURIComponent(btn.dataset.mqPromote)}/promote`,{method:'POST'});
      toast('Promoted MR to front of queue','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  });
  root.querySelectorAll('[data-mq-retry]').forEach(btn=>btn.onclick=async()=>{
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue/items/${encodeURIComponent(btn.dataset.mqRetry)}/retry`,{method:'POST'});
      toast('Re-queued MR for Refinery verification','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  });
  root.querySelectorAll('[data-mq-cancel]').forEach(btn=>btn.onclick=async()=>{
    if(!await afConfirm({title:'Dequeue Merge Request',message:'Remove this MR from the Refinery Merge Queue?',danger:true,confirmText:'Dequeue'}))return;
    try{
      await api(`/api/projects/${encodeURIComponent(projectId)}/merge-queue/items/${encodeURIComponent(btn.dataset.mqCancel)}`,{method:'DELETE'});
      toast('Removed MR from merge queue','ok');
      await loadProjectFactoryData(projectId);
    }catch(e){toast(e.message,'err')}
  });
}
function projectAdminAfterSave(projectId,creating){
  state.projectDraft=null;state.projectDraftFor='';state.projectDraftBase=null;state.projectAdminErrors={};
  if(!creating)return;
  state.projectAdminDetailId=projectId;state.projectAdminTab='repos';
  if(activeViewName()==='projects')history.replaceState(history.state,'',projectAdminHash(projectId,'repos'));
}
function workflowDisplayName(workflow){
  const name=workflow.name||workflow.id;
  return workflow.id==='welcome-workflow'&&name==="Platform check · script & approval"?'Platform check · script & approval':name;
}
function workflowStepDisplayName(workflow,node){
  return node?.name||node?.id||'';
}
function projectDefaultSOPField(project){
  const current=String(project.workflowId||(!project.id?'generic-backend-delivery':'')).trim();
  const choices=(state.data.workflows||[]).filter(w=>w.generic||!w.projectId||w.projectId===project.id||w.shared);
  const missing=current&&!choices.some(w=>w.id===current);
  const options=choices.map(w=>{
    const name=workflowDisplayName(w);
    return `<option value="${escapeHTML(w.id)}" ${w.id===current?'selected':''} data-i18n-skip>${w.generic?'General · ':''}${escapeHTML(name)}</option>`;
  }).join('');
  return `<select name="workflowId" class="select" required><option value="">Select a default LOOP</option>${missing?`<option value="${escapeHTML(current)}" selected disabled>Unavailable: ${escapeHTML(current)} (please choose another)</option>`:''}${options}</select>`;
}
function applyProjectDefaultSOP(project,workflowId){
  project.workflowId=workflowId;
  if(Array.isArray(project.sopPlaybooks)&&project.sopPlaybooks.length){
    const book=project.sopPlaybooks.find(b=>b.default)||project.sopPlaybooks[0];
    const binding=(book.bindings||[]).slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0))[0];
    if(binding)binding.workflowId=workflowId;
  }else if(Array.isArray(project.sopBindings)&&project.sopBindings.length){
    const binding=project.sopBindings.slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0))[0];
    binding.workflowId=workflowId;
  }
}
// Shared by the edit page and the new-project wizard. Fields left undefined fall back to base.
// members and membersVersion describe one roster snapshot: a caller that brings its own roster
// must bring the token it read with it, so the server can reject a replacement built on an
// outdated list instead of silently dropping members approved meanwhile.
function buildProjectPayload(base,fields={}){
  base=base||{};
  const ownerId=Number(fields.ownerId??base.ownerId)||0,id=String(fields.id??base.id??'').trim(),rawDefault=String(fields.defaultRepositoryId??base.defaultRepositoryId??'');
  const value={...base,id,key:String(fields.key??base.key??'').trim().toUpperCase(),name:String(fields.name??base.name??'').trim(),description:fields.description??base.description??'',color:fields.color||base.color||PROJECT_SWATCHES[0],ownerId,workflowId:fields.workflowId??base.workflowId??'',defaultRepositoryId:rawDefault&&(state.data.repositories||[]).some(r=>r.id===rawDefault&&r.projectId===id)?rawDefault:'',members:(fields.members??base.members??[]).map(m=>({userId:Number(m.userId)||0,role:projectMemberRole(m.role)})).filter(m=>m.userId!==ownerId),membersVersion:fields.members===undefined?base.membersVersion:fields.membersVersion,runEval:base.runEval,tapdWorkspaceId:String(fields.tapdWorkspaceId??base.tapdWorkspaceId??'').trim(),tapdIterationId:String(fields.tapdIterationId??base.tapdIterationId??'').trim()};
  applyProjectDefaultSOP(value,value.workflowId);
  for(const k of ['businessDomainId','tapdClear','repoRows','repoDrafts','gitToken','codeBuddyApiKey','codeBuddyInternetEnvironment'])delete value[k];
  if(fields.tapdClear)value.tapdClear=true;
  return value;
}
// Returns {field,message} for the first problem, or null. field is '' when no input is to blame.
function validateProjectPayload(value,{creating,projects=[],workflows=[],saved}={}){
  if(!value.name)return {field:'name',message:"Project name is required"};
  if(!value.id)return {field:'id',message:"Project identifier is required"};
  if(!value.key)return {field:'key',message:"Project key is required"};
  if(creating){const problem=resourceIdProblem(value.id);if(problem)return {field:'id',message:"Projects"+problem};}
  if(creating&&(value.id.toLowerCase()==='new'||projects.some(p=>String(p.id).toLowerCase()===value.id.toLowerCase())))return {field:'id',message:`Project ID “${value.id}” is already in use. Choose another.`};
  if(!creating&&!saved)return {field:'',message:"The project doesn't exist or you can't open it"};
  if(!value.workflowId||!workflows.some(w=>w.id===value.workflowId))return {field:'workflowId',message:"Select a valid default LOOP"};
  if(!value.ownerId)return {field:'ownerId',message:"Select a project owner"};
  if(value.members.some(m=>!m.userId))return {field:'members',message:"Select valid project members"};
  if(new Set(value.members.map(m=>m.userId)).size!==value.members.length)return {field:'members',message:"Project members can't be duplicated"};
  return null;
}
function storeSavedProject(result,value){
  const projects=state.data.projects||(state.data.projects=[]),stored=result&&result.id?result:value;
  invalidateProjectJoinMembers(stored.id);
  const i=projects.findIndex(p=>p.id===stored.id);if(i>=0)projects[i]=stored;else projects.push(stored);
  return stored;
}
async function persistProject(value,method='PUT'){
  const before=(state.data.projects||[]).find(p=>p.id===value.id),snapshot=JSON.stringify(before);
  const revision=projectCacheRevisions.get(value.id)||0;
  const body=method==='POST'?{...value,createOnly:true}:value;
  const result=await api('/api/projects',{method,body:JSON.stringify(body)});
  const current=(state.data.projects||[]).find(p=>p.id===value.id);
  // A save response describes the write's snapshot. A roster refresh or
  // another write may already have installed a newer project while it waited.
  if(current!==before||JSON.stringify(current)!==snapshot||(projectCacheRevisions.get(value.id)||0)!==revision){
    // Without the authoritative re-read the page keeps pre-save content while
    // the server already holds the new one; say so instead of reporting success.
    if(current&&!await refreshProjectJoinMembers(value.id))throw new Error("The save was submitted, but the page could not sync to the latest content; refresh the page to confirm.");
    return (state.data.projects||[]).find(p=>p.id===value.id)||null;
  }
  return storeSavedProject(result,value);
}
async function saveProjectAdmin(e){
  e.preventDefault();
  const f=e.currentTarget,el=f.elements,projects=state.data.projects||[],creating=state.projectAdminDetailId==='new';
  const projectId=String(el.id?.value||'').trim(),saved=projects.find(p=>p.id===projectId);
  if(!creating&&!canManageProjectSettings(saved))return toast('Project settings are read-only','warn');
  const base=clone(state.projectDraft||saved||{});
  const value=buildProjectPayload(base,{id:projectId,key:el.key?.value||'',name:el.name?.value||'',description:el.description?.value,color:el.color?.value,ownerId:el.ownerId?el.ownerId.value:undefined,workflowId:el.workflowId?.value,defaultRepositoryId:el.defaultRepositoryId?.value||'',tapdWorkspaceId:el.tapdWorkspaceId?.value,tapdIterationId:el.tapdIterationId?.value,tapdClear:!!el.tapdClear?.checked});
  const invalid=validateProjectPayload(value,{creating,projects,workflows:state.data.workflows||[],saved});
  if(invalid)return invalid.field?projectAdminFail(f,invalid.field,invalid.message):toast(invalid.message,'err');
  const submit=f.querySelector?.('[data-pa-submit]');if(submit)submit.disabled=true;
  try{
    const stored=await persistProject(value,creating?'POST':'PUT');if(!stored)return;
    const savedProjectId=stored.id||value.id;
    if(!state.projectFilter){state.projectFilter=savedProjectId;rememberActiveProject(savedProjectId)}
    projectAdminAfterSave(savedProjectId,creating);
    renderAll();
    toast(creating?"Project created; next, bind code repositories":"Project settings saved",'ok');
  }catch(err){toast(err.message,'err')}
  finally{if(submit)submit.disabled=false}
}
