const SKILL_FILE_MAX_BYTES=10*1024*1024;

function assetScopeKey(type){return ({rules:'ruleScope',skills:'skillScope',sandboxes:'sandboxScope'})[type]||'ruleScope'}
function isProjectSharedAsset(type){return ['rules','skills','sandboxes'].includes(type)}
function assetPageCopy(type=state.assetType){
  return ({
    rules:{group:"Agent capabilities",page:"Capability assets",tab:"Rules",desc:"Manage behavior constraints and execution Rules for this project.",create:"New Rule"},
    skills:{group:"Agent capabilities",page:"Capability assets",tab:"Skills",desc:'Import a local SKILL.md file, folder or ZIP, then attach the skill to project roles.',create:"New Skill"},
    sandboxes:{group:"Runtime",page:"Sandboxes",crumb:"Sandboxes",tab:"Sandboxes",desc:"Maintain this project's run sandboxes: isolation, Dockerfile and environment variables.",create:"New Sandbox"}
  })[type]||{group:"Runtime",page:"Sandboxes",crumb:"Sandboxes",tab:"Sandboxes",desc:"Maintain this project's run sandboxes: isolation, Dockerfile and environment variables.",create:"New Sandbox"};
}
function assetSharedDescription(type=state.assetType){return type==='rules'?"Rules shared by other projects. Shared Rules are read-only and can be bound to Roles in this project.":type==='skills'?'Shared SKILL.md files load in personal chats, project chats and scheduled tasks across this platform. Referencing or attaching the skill loads the other files.':"Sandboxes shared by other projects. They are read-only and can be used in this project directly."}
function assetIconName(type=state.assetType){return ({rules:'gate',skills:'skills',sandboxes:'server'})[type]||'layers'}
function assetRefIconName(type=state.assetType){return ({rules:'robot',skills:'robot',sandboxes:'workflow'})[type]||'layers'}
function assetScopeItems(scope){return (state.data[state.assetType]||[]).filter(item=>scope==='shared'?catalogShared(item.projectId,item.shared):catalogOwned(item.projectId))}
function assetMatchesQuery(a,query){const q=String(query||'').trim().toLowerCase();if(!q)return true;return [assetDisplayName(a),a?.name,a?.id,a?.description].some(v=>String(v||'').toLowerCase().includes(q))}
function assetFilteredItems(){return assetScopeItems(state[assetScopeKey(state.assetType)]).filter(a=>assetMatchesQuery(a,state.assetQuery))}
// Owned assets win over a same-id shared copy so the editable one opens.
function assetFindVisible(id){if(!id)return null;const owned=assetScopeItems('project').find(x=>x.id===id);if(owned)return {asset:owned,scope:'project'};const shared=assetScopeItems('shared').find(x=>x.id===id);return shared?{asset:shared,scope:'shared'}:null}
// Platform-owned assets (projectId "platform", e.g. generic-docker) have no
// project entry; they read as Platform rather than the raw id.
function assetOwnerProjectName(a){return (state.data.projects||[]).find(p=>p.id===a?.projectId)?.name||(a?.projectId&&a.projectId!=='platform'?a.projectId:'')}
function assetProjectName(a){return assetOwnerProjectName(a)||"Platform"}
// Names people typed stay as typed (data-i18n-skip): even a
// whole-string dictionary hit would rename a project literally named "Test" to Testing.
// Only the Platform fallback is product copy.
function assetProjectNameHTML(a){const name=assetOwnerProjectName(a);return name?`<span data-i18n-skip>${escapeHTML(name)}</span>`:"Platform"}
function assetUserDataAttr(value){return value?' data-i18n-skip':''}
function assetIsBuiltin(a,type=state.assetType){return type==='sandboxes'&&a?.id==='generic-docker'}
function assetStatusHTML(a){
  if(!catalogOwned(a.projectId))return `<span class="asset-status is-from"><i></i>From ${assetProjectNameHTML(a)}</span>`;
  return `<span class="asset-status ${a.shared?'is-on':''}"><i></i>${a.shared?"Shared":"Not shared"}</span>`;
}
function assetMetaHTML(a){
  const item=(icon,text)=>`<span>${huiIcon(icon)}${escapeHTML(text)}</span>`;const meta=[];
  if(state.assetType==='rules'){meta.push(item('priority-bolt',`Priority ${a.priority||0}`));if(a.global){const bound=(a.workflowIds||[]).length;meta.push(item('globe',bound?`Global · ${bound} ${bound===1?'LOOP':'LOOPs'}`:"Global"))}}
  if(state.assetType==='skills'){
    const fileCount=Object.keys(a.files||{}).length+(a.fileRefs||[]).length;
    meta.push(item('doc',`${fileCount} ${fileCount===1?'file':'files'}`));
    const src=assetSkillSource(a);
    if(src){const latest=assetSkillLatest(src);meta.push(latest&&latest!==src.version?`<span class="hui-badge" data-tone="warn" data-size="sm"><span class="hui-lamp"><i></i></span><span class="hui-badge-label">SkillHub v${escapeHTML(src.version)} · Update available</span></span>`:`<span class="hui-badge" data-tone="accent" data-size="sm">${huiIcon('sparkles')}<span class="hui-badge-label">SkillHub v${escapeHTML(src.version)}</span></span>`)}
  }
  if(state.assetType==='sandboxes'){
    const driver=sandboxDriverOption(a.driver);meta.push(item('server',sandboxDriverLabel(driver)));
    if(driver==='docker'&&a.dockerfile?.content){const lines=a.dockerfile.content.trimEnd().split('\n').length;meta.push(item('layers',`Dockerfile · ${lines} ${lines===1?'line':'lines'}`))}
  }
  const refs=assetReferenceNames(a).length;
  meta.push(item(assetRefIconName(),refs?`Used by ${refs} ${assetRefKindLabelEn(refs)}`:"Not used yet"));
  return meta.join('');
}
function assetDisplayName(a,type=state.assetType){
  const name=a?.name||a?.id||'';
  if(type==='sandboxes'&&a?.id==='generic-docker'&&(name==="Docker sandbox"||name==="Generic backend container sandbox")){
    return 'Docker sandbox';
  }
  return name;
}
function assetCardHTML(a){
  const readonly=!catalogOwned(a.projectId);const go=readonly?"View":"Edit";
  const name=assetDisplayName(a),label=`${readonly?'View':'Edit'} ${assetKindLabelEn()} "${name}"`;
  return `<article class="asset-card" role="link" tabindex="0" data-asset-id="${escapeHTML(a.id)}" aria-label="${escapeHTML(label)}" data-i18n-data-attrs="aria-label"><div class="asset-card-top"><span class="asset-tile">${huiIcon(assetIconName())}</span><div class="asset-card-name"><h3 data-i18n-skip>${escapeHTML(name)}</h3><code class="asset-mono">${escapeHTML(a.id)}</code></div></div><p class="asset-card-desc"${assetUserDataAttr(a.description)}>${escapeHTML(a.description||"No description")}</p><div class="asset-meta">${assetMetaHTML(a)}</div><div class="asset-card-foot">${assetStatusHTML(a)}<span class="asset-card-go">${go}${huiIcon('chevron-right')}</span></div></article>`;
}
function assetGridEmptyHTML(){
  const kindPlural=assetKindLabelEn(true),copy=assetPageCopy();
  if(String(state.assetQuery||'').trim())return `<div class="asset-empty"><b data-i18n-data>${escapeHTML(`No ${assetKindLabelEn()} matches "${state.assetQuery.trim()}"`)}</b><p>Try a different keyword.</p></div>`;
  if(state[assetScopeKey(state.assetType)]==='shared'){const hint=['rules','skills'].includes(state.assetType)?"Share it in the asset's own project, or share a Role that references it.":"Share it from the project that owns the sandbox.";return `<div class="asset-empty"><b>No ${escapeHTML(kindPlural)} shared by other projects yet</b><p>${hint}</p></div>`}
  return `<div class="asset-empty"><b>No ${escapeHTML(kindPlural)} in this project yet</b><p>${assetEmptyHint()}</p><button type="button" class="button primary" data-empty-new>${huiIcon('plus')}${escapeHTML(copy.create)}</button></div>`;
}
function renderAssetGrid(){
  const list=$('#assetList');if(!list)return;
  const scope=state[assetScopeKey(state.assetType)];
  const items=assetFilteredItems();
  const count=$('#assetCount');if(count)count.innerHTML=`${escapeHTML((scope==='shared'?`Shared ${assetKindLabelEn(true)}`:`${assetKindLabelEn(true).replace(/^./,c=>c.toUpperCase())} in this project`))}<b>${items.length}</b>`;
  list.innerHTML=items.map(assetCardHTML).join('')||assetGridEmptyHTML();
  const emptyAction=list.querySelector('[data-empty-new]');
  if($('#newAsset'))$('#newAsset').hidden=scope!=='project'||!!emptyAction;
  emptyAction?.addEventListener('click',()=>openAssetDetail('__new__'));
  list.querySelectorAll('[data-asset-id]').forEach(card=>{
    card.onclick=()=>openAssetDetail(card.dataset.assetId);
    card.onkeydown=e=>{if(e.key==='Enter'&&e.target===card){e.preventDefault();openAssetDetail(card.dataset.assetId)}};
  });
}
function renderAssetListChrome(){
  const scope=state[assetScopeKey(state.assetType)],copy=assetPageCopy();
  if($('#assetPageEyebrow'))$('#assetPageEyebrow').textContent=copy.group;
  if($('#assetPageTitle'))$('#assetPageTitle').textContent=copy.page;
  if($('#assetPageDescription'))$('#assetPageDescription').textContent=scope==='skillhub'?'Find public skills on SkillHub and review their quality and safety checks before installing them in this project.':scope==='shared'?assetSharedDescription():copy.desc;
  if($('#newAssetLabel'))$('#newAssetLabel').textContent=copy.create;
  if($('#newAsset'))$('#newAsset').hidden=scope!=='project';
  if(typeof skillhubSyncChrome==='function')skillhubSyncChrome();
  $$('[data-asset-scope]').forEach(btn=>btn.classList.toggle('active',btn.dataset.assetScope===scope));
  $$('[data-asset-scope-count]').forEach(el=>el.textContent=String(assetScopeItems(el.dataset.assetScopeCount).length));
  const search=$('#assetSearch');if(search&&search.value!==(state.assetQuery||''))search.value=state.assetQuery||'';
}
function resetAssetDetailState(){state.assetCreateDefaults={};state.selectedAsset=null;state.assetDirty=false;state.assetDetailKey='';state.assetTab=null;closeAssetMenu()}
function renderAssets(){
  if(!$('#assetsView')||!state.data)return;
  const selected=state.selectedAsset;
  if(selected&&selected!=='__new__'&&state.data[state.assetType]){
    const hit=assetFindVisible(selected);
    if(!hit){
      // Project switch or a remote delete removed the open asset.
      resetAssetDetailState();
      if(routePart(0)===state.assetType&&assetRouteId())history.replaceState(null,'',assetViewHash(state.assetType));
    }else state[assetScopeKey(state.assetType)]=hit.scope;
  }
  renderAssetListChrome();
  const detail=!!state.selectedAsset;
  if($('#assetListPane'))$('#assetListPane').hidden=detail;
  if($('#assetDetailPane'))$('#assetDetailPane').hidden=!detail;
  if(detail)renderAssetDetail();
  else{state.assetDetailKey='';if(state.assetType==='skills'&&state.skillScope==='skillhub'&&typeof renderSkillHubMarket==='function')renderSkillHubMarket();else renderAssetGrid()}
}
function assetCurrent(){
  if(state.selectedAsset==='__new__')return {id:'',name:'',description:'',...state.assetCreateDefaults};
  return assetFindVisible(state.selectedAsset)?.asset||null;
}
function assetDetailHeadHTML(a,{creating=false,dirty=false}={}){
  const kindEn=assetKindLabelEn(),copy=assetPageCopy(),readonly=!creating&&!catalogOwned(a.projectId);
  const badge=creating?'':readonly?`<span class="asset-badge is-from">From ${assetProjectNameHTML(a)}</span>`:`<span class="asset-badge ${a.shared?'is-on':''}">${a.shared?"Shared":"Not shared"}</span>`;
  const title=creating?copy.create:assetDisplayName(a);
  const desc=creating?(state.assetType==='skills'
    ?'Enter an ID and name, then open Files to upload the local skill.'
    :"Fill in the ID and name, then create it."):(a.description||"No description");
  let actions;
  if(creating)actions=`<button type="button" class="button" data-asset-cancel>Cancel</button><button type="submit" form="assetForm" class="button primary" data-asset-save>${huiIcon('plus')}Create ${escapeHTML(kindEn)}</button>`;
  else if(readonly)actions=`<span class="asset-badge is-ro">${huiIcon('lock')}Read-only · Ready to use in this project</span>`;
  else{
    const blocked=assetDeleteBlocked(a);
    actions=`<span class="asset-dirty" data-asset-dirty ${dirty?'':'hidden'}><i></i>Unsaved</span>`+
      `<button type="button" class="button" data-asset-share>${huiIcon(a.shared?'close':'arrow-up')}${a.shared?"Unshare":"Share with other projects"}</button>`+
      `<div class="asset-more"><button type="button" class="button hui-icon-button" id="assetMoreBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="assetMoreMenu" aria-label="More actions" title="More actions">${huiIcon('more-horizontal')}</button>`+
      `<div id="assetMoreMenu" class="hui-menu asset-menu" role="menu" inert><button type="button" role="menuitem" class="hui-menu-item is-danger" data-asset-delete ${blocked?'disabled aria-disabled="true"':''}>${huiIcon('trash')}<span class="hui-menu-label">Delete ${escapeHTML(kindEn)}</span></button>${blocked?`<p class="asset-menu-reason" data-asset-delete-reason data-i18n-data>${escapeHTML(blocked)}</p>`:''}</div></div>`+
      (assetMetaLocked(a)?`<span class="asset-badge is-ro">${huiIcon('lock')}From SkillHub · Read-only</span>`:`<button type="submit" form="assetForm" class="button primary" data-asset-save>${huiIcon('save')}Save changes</button>`);
  }
  const backLabel=`Back to ${copy.page}`;
  return `<div class="asset-dtitle"><button type="button" class="button hui-icon-button asset-back" data-asset-back aria-label="${escapeHTML(backLabel)}" title="${escapeHTML(backLabel)}">${huiIcon('arrow-left')}</button><div class="asset-dtitle-text"><h1><span class="asset-dname"${creating?'':' data-i18n-skip'}>${escapeHTML(title)}</span>${badge}</h1><p${creating?'':assetUserDataAttr(a.description)}>${escapeHTML(desc)}</p></div></div><div class="asset-acts">${actions}</div>`;
}
function renderAssetDetailHead(a){
  const creating=state.selectedAsset==='__new__',copy=assetPageCopy();
  const crumbs=$('#assetCrumbs');
  if(crumbs)crumbs.innerHTML=`<a href="${assetViewHash(state.assetType)}" data-asset-back>${escapeHTML(copy.crumb||`${copy.page} · ${copy.tab}`)}</a>${huiIcon('chevron-right')}<span class="is-current"${creating?'':' data-i18n-skip'}>${escapeHTML(creating?copy.create:assetDisplayName(a))}</span>`;
  const head=$('#assetDetailHead');if(!head)return;
  closeAssetMenu();
  head.innerHTML=assetDetailHeadHTML(a,{creating,dirty:!!state.assetDirty});
  $$('#assetDetailPane [data-asset-back], #assetDetailPane [data-asset-cancel]').forEach(el=>el.onclick=e=>{e.preventDefault();closeAssetDetail()});
  const share=head.querySelector('[data-asset-share]');if(share)share.onclick=()=>toggleAssetShare(a.id);
  const more=$('#assetMoreBtn');if(more)more.onclick=e=>{e.stopPropagation();$('#assetMoreMenu')?.classList.contains('is-open')?closeAssetMenu(true):openAssetMenu()};
  const del=head.querySelector('[data-asset-delete]');if(del)del.onclick=()=>{if(del.disabled)return;closeAssetMenu();deleteAsset(a.id)};
  bindAssetDetailChrome();
  updateAssetStuck();
}
function openAssetMenu(){
  const menu=$('#assetMoreMenu'),btn=$('#assetMoreBtn');if(!menu||!btn)return;
  window.HuiSelect?.closeAll?.();
  menu.inert=false;menu.classList.add('is-open');btn.setAttribute('aria-expanded','true');
  menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
}
function closeAssetMenu(focusTrigger=false){
  const menu=$('#assetMoreMenu'),btn=$('#assetMoreBtn');if(!menu||!menu.classList.contains('is-open'))return;
  menu.classList.remove('is-open');menu.inert=true;btn?.setAttribute('aria-expanded','false');
  if(focusTrigger)btn?.focus();
}
let assetDetailChromeBound=false;
function bindAssetDetailChrome(){
  if(assetDetailChromeBound)return;assetDetailChromeBound=true;
  document.addEventListener('pointerdown',e=>{if(!(e.target instanceof Element)||!e.target.closest('.asset-more'))closeAssetMenu()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#assetMoreMenu')?.classList.contains('is-open')){e.preventDefault();closeAssetMenu(true)}});
  document.addEventListener('scroll',updateAssetStuck,{capture:true,passive:true});
}
function updateAssetStuck(){
  const head=$('#assetDetailHead'),sentinel=$('#assetStickSentinel');
  if(!head||!sentinel||$('#assetDetailPane')?.hidden)return;
  head.classList.toggle('is-stuck',sentinel.getBoundingClientRect().top<head.getBoundingClientRect().top-1);
}
function assetRefsCardHTML(a){
  const refs=assetReferenceNames(a),kind=assetRefKindLabel();
  const kindEn=typeof lfTranslateExact==='function'?lfTranslateExact(kind):kind;
  const assetKind=assetKindLabel(),assetKindEn=typeof lfTranslateExact==='function'?lfTranslateExact(assetKind):assetKind;
  return `<h4>Referenced by<span class="asset-side-count">${refs.length}</span></h4><ul class="asset-refs">${refs.length?refs.map(name=>`<li>${huiIcon(assetRefIconName())}<span data-i18n-skip>${escapeHTML(name)}</span></li>`).join(''):`<li class="is-none">${escapeHTML(`No ${String(kindEn).toLowerCase()} references this ${String(assetKindEn).toLowerCase()} yet`)}</li>`}</ul>`;
}
function assetSkillSource(a){const s=a?.source;return state.assetType==='skills'&&s&&s.provider==='skillhub'?s:null}
// An installed SkillHub skill is read-only apart from sharing: files, name and
// description come from the installed version (the server refuses edits too).
function assetMetaLocked(a){return !!assetSkillSource(a)}
function assetSkillLatest(src){return typeof skillhubLatestFor==='function'?skillhubLatestFor(src):''}
function assetSkillSourceRowsHTML(a){
  const src=assetSkillSource(a);if(!src)return '';
  const latest=assetSkillLatest(src),homepage=/^https?:\/\//i.test(src.homepage||'')?src.homepage:'';
  const date=v=>{const d=new Date(v);return v&&!Number.isNaN(d.getTime())?d.toLocaleDateString('en-US'):'—'};
  return `<dt>Source</dt><dd>${homepage?`<a href="${escapeHTML(homepage)}" target="_blank" rel="noopener noreferrer">SkillHub · ${escapeHTML(src.slug)}</a>`:`SkillHub · ${escapeHTML(src.slug)}`}</dd><dt>Version</dt><dd>v${escapeHTML(src.version)}${latest&&latest!==src.version?` · Latest v${escapeHTML(latest)}`:''}</dd><dt>Installed</dt><dd>${escapeHTML(date(src.installedAt))}</dd>${src.updatedAt&&src.updatedAt!==src.installedAt?`<dt>Updated</dt><dd>${escapeHTML(date(src.updatedAt))}</dd>`:''}`;
}
function assetSkillSourceActionHTML(a){
  const src=assetSkillSource(a);if(!src||!catalogOwned(a.projectId))return '';
  const latest=assetSkillLatest(src);
  return latest&&latest!==src.version?`<button type="button" class="button primary asset-source-btn" data-skillhub-source-update>${huiIcon('refresh')}${escapeHTML(`Update to v${latest}`)}</button>`:`<button type="button" class="button hui-btn-soft asset-source-btn" data-skillhub-source-check>${huiIcon('refresh')}${'Check for updates'}</button>`;
}
function assetOverviewCardHTML(a){
  const readonly=!catalogOwned(a.projectId);
  return `<h4>Overview</h4><dl class="asset-kv"><dt>Owner</dt><dd>${readonly?assetProjectNameHTML(a):"This project"}</dd><dt>Sharing</dt><dd>${readonly?"Shared by another project":a.shared?"Shared":"Not shared"}</dd>${assetIsBuiltin(a)?'<dt>Type</dt><dd>Built-in</dd>':''}${assetSkillSourceRowsHTML(a)}</dl>${assetSkillSourceActionHTML(a)}`;
}
function bindAssetSourceActions(a){
  const card=$('#assetForm [data-asset-overview]');if(!card||!assetSkillSource(a))return;
  const up=card.querySelector('[data-skillhub-source-update]');if(up)up.onclick=()=>typeof openSkillhubUpdate==='function'&&openSkillhubUpdate(a,{latest:assetSkillLatest(a.source),opener:up});
  const check=card.querySelector('[data-skillhub-source-check]');if(check)check.onclick=()=>typeof checkSkillhubUpdate==='function'&&checkSkillhubUpdate(a,check);
}
function refreshAssetAside(a){
  const refs=$('#assetForm [data-asset-refs]');if(refs)refs.innerHTML=assetRefsCardHTML(a);
  const overview=$('#assetForm [data-asset-overview]');if(overview){overview.innerHTML=assetOverviewCardHTML(a);bindAssetSourceActions(a)}
  if(state.assetType==='skills'){refreshSkillFileTree();const summary=$('#assetForm [data-skill-summary]');if(summary)summary.innerHTML=skillFileSummary(a)}
}
function renderAssetDetail({force=false}={}){
  const a=assetCurrent();if(!a)return;
  const key=`${state.assetType}:${state.selectedAsset}`,same=key===state.assetDetailKey;
  renderAssetDetailHead(a);
  if(same&&state.assetDirty&&!force){refreshAssetAside(a);return}
  state.assetDetailKey=key;
  renderAssetForm(a);
}
function markAssetDirty(){
  if(!state.selectedAsset||(state.selectedAsset!=='__new__'&&!catalogOwned(assetCurrent()?.projectId)))return;
  state.assetDirty=true;$('#assetDetailHead [data-asset-dirty]')?.removeAttribute('hidden');
}
function scrollAssetTop(){
  for(let el=$('#assetsView');el;el=el.parentElement)if(el.scrollTop)el.scrollTop=0;
  window.scrollTo?.(0,0);
}
async function confirmAssetLeave(){
  if(!state.selectedAsset||!state.assetDirty||!isProjectSharedAsset(activeViewName()))return true;
  const ok=await afConfirm({title:'Unsaved changes',message:`This ${assetKindLabelEn()} has unsaved changes. Leaving discards them. Continue?`,confirmText:"Discard and leave",danger:true});
  if(ok)state.assetDirty=false;
  return ok;
}
async function createConversationSandbox(projectId){
  if(!(state.data.projects||[]).some(project=>project.id===projectId))return;
  if(!await confirmAssetLeave())return;
  if(state.projectFilter!==projectId){
    const select=$('#projectSwitcher');
    select.value=projectId;
    await select.onchange({target:select});
    if(state.projectFilter!==projectId)return;
  }
  switchView('sandboxes');
  openAssetDetail('__new__',{driver:'docker'});
}
function openAssetDetail(id,defaults={}){
  if(!id||state.selectedAsset===id)return;
  const type=state.assetType;
  if(id==='__new__'){state[assetScopeKey(type)]='project';state.assetCreateDefaults=defaults}
  state.selectedAsset=id;state.assetDirty=false;state.assetTab=null;state.assetDetailKey='';state.skillUploadStatus='';
  const next=assetViewHash(type,id);
  if(location.hash!==next)history.pushState({assetFrom:assetViewHash(type)},'',next);
  renderAssets();
  scrollAssetTop();
}
async function closeAssetDetail({force=false}={}){
  if(!state.selectedAsset)return true;
  if(!force&&!(await confirmAssetLeave()))return false;
  const type=state.assetType,list=assetViewHash(type);
  const fromList=history.state?.assetFrom===list&&routePart(0)===type&&!!assetRouteId();
  resetAssetDetailState();
  if(fromList)history.back();
  else if(location.hash!==list)history.replaceState(null,'',list);
  renderAssets();
  scrollAssetTop();
  return true;
}
// A shared skill is installed into every conversation and scheduled task on
// the platform, not only offered for binding, so sharing one asks first.
const SHARED_SKILL_NOTICE="Once shared, this Skill is installed automatically into every user's conversations and scheduled tasks on the platform (including other projects and conversations without a project), and the model can call it directly. Continue?";
function sharedSkillUnshareNotice(){
  return 'After unsharing, future chats and scheduled tasks will stop loading this skill automatically. The skill stays in its project. Remove references from shared roles and scheduled tasks before unsharing.';
}
async function toggleAssetShare(id){
  const item=(state.data[state.assetType]||[]).find(x=>x.id===id);
  if(!item||!catalogOwned(item.projectId))return toast("You can only share this project's assets");
  if(state.assetType==='skills'&&!(await afConfirm(item.shared
    ?{title:'Unshare skill',message:sharedSkillUnshareNotice(),confirmText:'Unshare'}
    :{title:"Share Skill",message:SHARED_SKILL_NOTICE,confirmText:"Shared"})))return;
  try{
    const saved={...item,shared:!item.shared};
    await api(`/api/${state.assetType}`,{method:'PUT',body:JSON.stringify(saved)});
    Object.assign(item,saved);
    if(state.selectedAsset===id){renderAssetDetailHead(item);refreshAssetAside(item)}
    else renderAssets();
    const agent=state.data.agents.find(a=>a.id===state.selectedAgent)||state.agentDraft;if(agent)renderAgentAssetsPanel(agent);
    toast(saved.shared?(state.assetType==='skills'?"Shared. Every conversation and scheduled task will install it automatically":"Shared. Other projects can bind it"):"Unshared");
  }catch(e){toast(e.message)}
}
function assetEmptyHint(){return ({rules:"Rules are behavior constraints for Agents, like coding standards or prohibitions. Bind them to Roles in Roles after creating.",skills:"Skills are instructions and attachments Agents load on demand, like a framework playbook. Bind them to Roles in Roles after creating.",sandboxes:"A sandbox decides where LOOP nodes and conversation workspaces run: a Docker sandbox carries its own Dockerfile, while a native sandbox uses the tools installed on the runner. Pick it in the LOOP settings once created, or use a ready-made Shared profile."})[state.assetType]||''}
function assetKindLabel(){return ({rules:"Rules",skills:"Skills",sandboxes:"Sandboxes"})[state.assetType]||"Asset"}
function assetKindLabelEn(plural=false){return (plural?{rules:'rules',skills:'skills',sandboxes:'sandboxes'}:{rules:'rule',skills:'skill',sandboxes:'sandbox'})[state.assetType]||(plural?'assets':'asset')}
function assetRefKindLabel(){return ({rules:"Roles",skills:"Roles",sandboxes:"Flows"})[state.assetType]||"References"}
function assetRefKindLabelEn(n){return n===1?(state.assetType==='sandboxes'?'LOOP':'role'):(state.assetType==='sandboxes'?'LOOPs':'roles')}
function assetReferenceNames(a){
  if(!a?.id)return [];
  if(state.assetType==='rules')return (state.data.agents||[]).filter(x=>(x.rules||[]).includes(a.id)).map(x=>x.name||x.id);
  if(state.assetType==='skills')return (state.data.agents||[]).filter(x=>(x.skills||[]).includes(a.id)).map(x=>x.name||x.id);
  if(state.assetType==='sandboxes')return (state.data.workflows||[]).filter(x=>!catalogGeneric(x)&&x.sandboxProfileId===a.id).map(workflowDisplayName);
  return [];
}
function assetDeleteBlocked(a){
  if(!a?.id)return "Can't delete";
  if(state.assetType==='sandboxes'&&a.id==='generic-docker')return `Built-in sandbox ${a.id} cannot be deleted`;
  if(a.shared)return `A shared ${assetKindLabelEn()} can't be deleted. Stop sharing it first`;
  const refs=assetReferenceNames(a);
  if(refs.length)return `This ${assetKindLabelEn()} is still used by ${refs.length} ${assetRefKindLabelEn(refs.length)} (${refs.join(', ')}). Remove those references first`;
  return '';
}
async function deleteAsset(id){
  const item=(state.data[state.assetType]||[]).find(x=>x.id===id);
  if(!item)return toast("Asset not found or deleted");
  if(!catalogOwned(item.projectId))return toast("You can only delete this project's assets");
  const blocked=assetDeleteBlocked(item);
  if(blocked)return toast(blocked);
  const label=assetKindLabel();
  if(!await afConfirm({title:`Delete ${assetKindLabelEn()}`,message:`Delete ${assetKindLabelEn()} "${item.name}"? This can't be undone.`,messageData:true,confirmText:"Delete",danger:true}))return;
  try{
    await api(`/api/${state.assetType}?id=${encodeURIComponent(id)}`,{method:'DELETE'});
    state.data[state.assetType]=(state.data[state.assetType]||[]).filter(x=>x.id!==id);
    if(state.selectedAsset===id)await closeAssetDetail({force:true});
    else renderAssets();
    toast(`${assetKindLabelEn().replace(/^./,c=>c.toUpperCase())} deleted`);
  }catch(e){toast(e.message||"Delete failed")}
}
function assetKind(){return assetKindLabel()}
function ruleGlobalFields(a){const on=!!a.global;return `<div class="rule-global-block"><label class="rule-global-row"><span><b>Use as global rule</b><small>When enabled, select which LOOPs this applies to. Every step in those LOOPs receives this rule during execution.</small></span><input name="global" type="checkbox" class="rule-global-input" role="switch" ${on?'checked':''}></label><div id="ruleSOPPickerWrap" class="rule-global-sops" ${on?'':'hidden'}><label>Apply to LOOPs</label><div id="ruleSOPPicker" class="repo-picker"></div><div class="json-help">Add from the dropdown and click a tag to remove. Selected LOOPs inject this rule into all their steps at runtime.</div></div></div>`}
function ruleSOPChoices(){return runnableWorkflowOptions()}
function selectedRuleWorkflowIds(){try{const ids=JSON.parse($('#ruleSOPPicker')?.dataset.ids||'[]');return Array.isArray(ids)?ids:[]}catch{return []}}
function setRuleWorkflowIds(ids){const host=$('#ruleSOPPicker');if(!host)return;const known=new Set(ruleSOPChoices().map(w=>w.id));host.dataset.ids=JSON.stringify([...new Set((ids||[]).map(id=>String(id||'').trim()).filter(id=>id&&known.has(id)))]);renderRuleSOPPicker();markAssetDirty()}
function renderRuleSOPPicker(){
  const host=$('#ruleSOPPicker');if(!host)return;
  const sops=ruleSOPChoices(),selected=selectedRuleWorkflowIds(),chosen=new Set(selected);
  const leftover=sops.filter(w=>!chosen.has(w.id));
  const label=(workflow,id)=>{
    const name=workflow?.name||id,count=workflow?.nodes?.length||0;
    if(!count)return name;
    return `${name}${` · ${count} ${count===1?'step':'steps'}`}`;
  };
  const removeTitle=escapeHTML('Click to remove');
  const tags=selected.map(id=>{
    const workflow=sops.find(w=>w.id===id);
    return `<button type="button" class="repo-picker-tag" data-remove-rule-sop="${escapeHTML(id)}" data-i18n-skip title="${removeTitle}">${escapeHTML(label(workflow,id))}<span aria-hidden="true">×</span></button>`;
  }).join('');
  const options=leftover.map(w=>`<option value="${escapeHTML(w.id)}" data-i18n-skip>${escapeHTML(label(w,w.id))}</option>`).join('');
  const placeholder=!sops.length?"No LOOPs available":(!leftover.length?"All selected":'+ Add LOOP…');
  host.innerHTML=`<div class="repo-picker-field">${tags}<select class="repo-picker-select"${leftover.length?'':' disabled'}><option value="">${placeholder}</option>${options}</select></div>`;
  host.querySelectorAll('[data-remove-rule-sop]').forEach(b=>b.onclick=()=>setRuleWorkflowIds(selected.filter(id=>id!==b.dataset.removeRuleSop)));
  const select=host.querySelector('select');
  if(select)select.onchange=()=>{if(select.value)setRuleWorkflowIds([...selected,select.value])};
}
function bindRuleGlobalPicker(a){const host=$('#ruleSOPPicker');if(!host)return;const known=new Set(ruleSOPChoices().map(w=>w.id));host.dataset.ids=JSON.stringify((Array.isArray(a.workflowIds)?a.workflowIds:[]).filter(id=>known.has(id)));const toggle=document.querySelector('#assetForm [name="global"]');const wrap=$('#ruleSOPPickerWrap');const sync=()=>{if(wrap)wrap.hidden=!(toggle&&toggle.checked)};if(toggle)toggle.onchange=sync;sync();renderRuleSOPPicker()}
// seatbelt / bwrap are the per-OS forms of native; rows saved before the merge still carry them.
// Rows saved as local before it was removed read as native.
function sandboxDriverOption(driver){return ['seatbelt','bwrap','native','local'].includes(driver)?'native':'docker'}
function sandboxDriverLabel(driver){return sandboxDriverOption(driver)==='native'?"Lightweight system isolation":'Docker'}
function syncSandboxDriverFields(select){
  const driver=select?.value||'docker';
  select?.form?.querySelectorAll('[data-sandbox-drivers]').forEach(fields=>{
    fields.hidden=!fields.dataset.sandboxDrivers.split(' ').includes(driver);
    fields.querySelectorAll('input,textarea').forEach(input=>{input.disabled=fields.hidden||select.disabled});
  });
}
function resolveAssetSaveIdentity(items,selectedID,requestedID){if(selectedID!=='__new__'){const existing=(items||[]).find(item=>item.id===selectedID);return existing?{id:existing.id,existing,created:false}:{error:"Selected asset no longer exists. Refresh and try again"}}if((items||[]).some(item=>item.id===requestedID))return {error:"This ID already exists. Use another ID, or go back to the list and edit the existing asset"};return {id:requestedID,existing:null,created:true}}
function assetPaneTabs(type=state.assetType){return ({rules:[['edit',"Edit"],['preview',"Preview"]],skills:[['files',"Files"]],sandboxes:[['setup',"Configure"]]})[type]||[['edit',"Edit"]]}
function assetPaneHint(type=state.assetType){return ({rules:'Markdown supported',skills:"Each upload replaces all existing files",sandboxes:"The isolation driver decides where and how the sandbox runs"})[type]||''}
function assetFieldLabel(text,help,forId=''){return `<div class="asset-field-label">${forId?`<label for="${forId}">${escapeHTML(text)}</label>`:`<span>${escapeHTML(text)}</span>`}${help?`<button type="button" class="field-help" aria-label="${escapeHTML(/notes$|details$/i.test(text)?text:`About ${text}`)}" title="${escapeHTML(help)}">?</button>`:''}</div>`}
function sandboxContextFileHTML(path='',content=''){
  return `<div class="sandbox-context-file" data-context-file><div><input class="asset-input is-mono" data-context-path aria-label="${'Relative path'}" value="${escapeHTML(path)}" placeholder="packages.txt" spellcheck="false"><button class="button ghost small" type="button" data-context-remove>${'Remove file'}</button></div><textarea class="asset-editor is-compact" rows="3" data-context-content aria-label="${'File contents'}" spellcheck="false">\n${escapeHTML(content)}</textarea></div>`;
}
function sandboxContextFiles(form){
  const files=new Map();
  for(const row of form.querySelectorAll('[data-context-file]')){
    const input=row.querySelector('[data-context-path]');
    const path=input.value.trim(),content=row.querySelector('[data-context-content]').value;
    if(!path&&!content)continue;
    if(!path||path.includes(':')||path.includes('\\')||path.split('/').some(part=>!part||part==='.'||part==='..')){
      input.focus();
      throw new Error('Enter a relative path inside the build context, such as scripts/setup.sh.');
    }
    if(files.has(path)){
      input.focus();
      throw new Error(`The file path "${path}" is duplicated.`);
    }
    files.set(path,content);
  }
  return Object.fromEntries(files);
}
function sandboxSetupHTML(a){
  const driver=sandboxDriverOption(a.driver);
  const privilegeHelp='The execution machine must allow privileged sandboxes. Processes in the container can access host devices and may take control of the machine.';
  return `<div class="sandbox-setup">
  <section class="sandbox-card">
    <div class="sandbox-card-head">
      <div><h3>Runtime & toolchain</h3><p>Choose an isolation mode and describe the languages, tools, and versions preinstalled in the sandbox.</p></div>
    </div>
    <div class="sandbox-env-grid">
      <div class="sandbox-field">
        ${assetFieldLabel("Isolation","Docker runs in an OCI container. Lightweight system isolation picks seatbelt (macOS) or bwrap (Linux) from the execution machine's OS, and runs on a user's execution machine, a cloud Runner or the platform host.")}
        <select name="driver" class="asset-select" aria-label="Isolation"><option value="docker" ${driver==='docker'?'selected':''}>${sandboxDriverLabel('docker')}</option><option value="native" ${driver==='native'?'selected':''}>${sandboxDriverLabel('native')}</option></select>
      </div>
      <div class="sandbox-field">
        ${assetFieldLabel("Toolchain notes","Agents consult these tools and versions when they pick a sandbox automatically.",'assetSandboxToolchain')}
        <input id="assetSandboxToolchain" name="toolchain" class="asset-input" maxlength="500" value="${escapeHTML(a.toolchain||'')}" placeholder="e.g. Python 3.12, uv, PostgreSQL client">
      </div>
    </div>
  </section>
  <section class="sandbox-card" data-sandbox-drivers="docker">
    <div class="sandbox-card-head">
      <div><h3>Container build & security limits</h3><p>Build an isolated image using a standard Dockerfile; sandboxes with identical content automatically reuse the image cache.</p></div>
    </div>
    <div class="sandbox-field">
      ${assetFieldLabel('Dockerfile',"Saved in this sandbox and used to docker build its image when the sandbox initializes; sandboxes with identical content share one image. Don't point it at a repository directory or an existing image name.",'assetDockerfile')}
      <textarea id="assetDockerfile" name="dockerfileContent" class="asset-editor is-dockerfile" rows="9" spellcheck="false" placeholder="FROM node:22-bookworm-slim">${escapeHTML(a.dockerfile?.content||'')}</textarea>
    </div>
    <div class="sandbox-field">
      ${assetFieldLabel('Build context files','Use relative paths. These files are saved with the Dockerfile and can be referenced with COPY.')}
      <div class="sandbox-context-files" data-context-files>${Object.entries(a.dockerfile?.files||{}).map(([path,content])=>sandboxContextFileHTML(path,content)).join('')}</div>
      <button class="button ghost small" type="button" data-context-add>${huiIcon('plus')}${'Add file'}</button>
    </div>
    <div class="asset-switch-row">
      <label for="assetReadOnlyRootFS"><b>Read-only container root filesystem</b><small>Makes system directories read-only and uses a RAM disk for /tmp, leaving only /workspace writable. Recommended off by default.</small></label>
      <span class="asset-switch-controls">
        <button type="button" class="field-help" aria-label="About read-only container root filesystem" title="Makes /usr, /etc, and other system directories read-only and uses a temporary RAM disk for /tmp so missing CLIs cannot be auto-installed inside the container; /workspace remains writable. Recommended off by default.">?</button>
        <input id="assetReadOnlyRootFS" name="readOnlyRootFS" type="checkbox" class="asset-switch" role="switch" ${a.readOnlyRootFS?'checked':''}>
      </span>
    </div>
    <div class="asset-switch-row">
      <label for="assetDependencyCache"><b>${'Keep dependency download cache'}</b><small>${'Reuse downloads when the same workspace is restored on the platform host. Requires network access, a writable root filesystem and unprivileged mode.'}</small></label>
      <input id="assetDependencyCache" name="dependencyCache" type="checkbox" class="asset-switch" role="switch" ${a.dependencyCache?'checked':''}>
    </div>
    <details class="sandbox-advanced">
      <summary>${'Advanced settings'}</summary>
      <div class="sandbox-advanced-body">
        <div class="sandbox-resource-fields">
          <div>
            <label for="assetSandboxCPU" class="asset-field-label">CPU limit (cores)</label>
            <input id="assetSandboxCPU" name="cpuCores" class="asset-input" type="number" inputmode="decimal" min="0.01" max="9223372036.854" step="0.001" aria-describedby="assetSandboxResourceHint" value="${a.cpuMillicores?a.cpuMillicores/1000:''}" placeholder="Unlimited by default">
          </div>
          <div>
            <label for="assetSandboxMemory" class="asset-field-label">Memory limit (MiB)</label>
            <input id="assetSandboxMemory" name="memoryMiB" class="asset-input" type="number" inputmode="numeric" min="6" max="8796093022207" step="1" aria-describedby="assetSandboxResourceHint" value="${escapeHTML(a.memoryMiB||'')}" placeholder="Unlimited by default">
          </div>
          <div>
            <label for="assetSandboxStorage" class="asset-field-label">${'Storage limit (MiB)'}</label>
            <input id="assetSandboxStorage" name="storageMiB" class="asset-input" type="number" inputmode="numeric" min="1" max="8796093022207" step="1" aria-describedby="assetSandboxResourceHint" value="${escapeHTML(a.storageMiB||'')}" placeholder="${'Unlimited by default'}">
          </div>
        </div>
        <div id="assetSandboxResourceHint" class="asset-field-hint">${'Leave blank to inherit the execution machine settings. The lower configured limit applies. The storage limit covers the container writable layer and is skipped on unsupported machines.'}</div>
        <div class="asset-switch-row">
          <label for="assetPrivileged"><b>${'Privileged mode'}</b><small>Allows container access to host devices; requires privileged mode to be enabled on the execution machine.</small></label>
          <span class="asset-switch-controls">
            <button type="button" class="field-help" aria-label="${'About privileged mode'}" title="${escapeHTML(privilegeHelp)}">?</button>
            <input id="assetPrivileged" name="privileged" type="checkbox" class="asset-switch" role="switch" ${a.privileged?'checked':''}>
          </span>
        </div>
      </div>
    </details>
  </section>
  <section class="sandbox-card sandbox-native-card" data-sandbox-drivers="native">
    <div class="sandbox-native-callout">
      <span class="sandbox-native-icon" aria-hidden="true">${huiIcon('server')}</span>
      <div>
        <b>Lightweight system isolation</b>
        <p>Lightweight system isolation directly uses the languages and tools already installed on the execution machine; system directories are read-only and only the workspace is writable. Add required settings (such as JAVA_HOME or proxy variables) in the environment variables below. Repositories are cloned from the execution machine's shared cache without re-downloading.</p>
      </div>
    </div>
  </section>
  <section class="sandbox-card">
    <div class="sandbox-field">
      ${assetFieldLabel("Environment variable","A JSON object layered onto the sandbox base environment and saved with the asset. Don't store credentials here. Platform credentials, HOME/TMPDIR and telemetry variables take precedence.",'assetSandboxEnv')}
      <textarea id="assetSandboxEnv" name="environment" class="asset-editor is-env" rows="4" spellcheck="false" placeholder='{"NAME":"value"}'>${escapeHTML(JSON.stringify(a.environment||{},null,2))}</textarea>
    </div>
  </section>
</div>`}
function assetMainPanesHTML(a,{creating,readonly}){
  const pane=(key,body)=>`<div class="asset-tabpanel" data-asset-pane="${key}" role="tabpanel">${body}</div>`;
  if(state.assetType==='rules')return pane('edit',`<textarea name="content" class="asset-editor" rows="18" placeholder="Write the required behaviors and constraints">${escapeHTML(a.content||'')}</textarea>`)+pane('preview',`<div class="asset-md markdown-body" data-asset-preview></div>`);
  if(state.assetType==='skills'){
    if(creating)return pane('files',`<div class="asset-empty is-inline"><b>Create the skill first, then upload files</b><p>Supports folders, .zip archives, or a standalone SKILL.md.</p></div>`);
    const src=assetSkillSource(a),locked=readonly||!!src;
    return pane('files',`<div class="skill-upload-block">
    ${src?`<div class="asset-source-note">${huiIcon('lock')}<span>Files from SkillHub v${escapeHTML(src.version)} are read-only; click Update for a newer version.</span></div>`:''}
    <div class="skill-upload-actions"${locked?' hidden':''}>
      <input type="file" id="skillFolderPick" webkitdirectory multiple style="display:none">
      <input type="file" id="skillZipPick" accept=".zip,application/zip,application/x-zip-compressed" style="display:none">
      <input type="file" id="skillMdPick" accept=".md,.markdown,text/markdown" style="display:none">
      <button type="button" class="button skill-upload-btn" id="skillFolderBtn">${huiIcon('folder')}Select folder</button>
      <button type="button" class="button skill-upload-btn" id="skillZipBtn">${huiIcon('download')}Upload .zip archive</button>
      <button type="button" class="button skill-upload-btn skill-upload-btn-overwrite" id="skillMdBtn">${huiIcon('doc')}Upload SKILL.md</button>
    </div>
    <div id="skillUploadStatus" class="skill-upload-status">${state.skillUploadStatus||''}</div>
    ${skillFileRowsHTML(a)}
    ${locked?'':`<div class="json-help">Each upload is a <b>full replacement</b>: folder / zip replaces the entire file batch; uploading a standalone SKILL.md asks for confirmation first and then keeps <b>only this SKILL.md</b>. Max 10 MB per file, 500 files, 64 MB per skill. <b>zip archives unpack automatically and preserve executable permissions</b>; markdown, code, and images can be previewed inline.</div>`}
  </div>`);
  }
  if(state.assetType==='sandboxes')return pane('setup',sandboxSetupHTML(a));
  return '';
}
function assetBasicFieldsHTML(a,{creating,readonly}){
  const kind=assetKindLabel(),kindEn=typeof lfTranslateExact==='function'?lfTranslateExact(kind):kind;
  const name=readonly?assetDisplayName(a):a.name||'';
  let html=`<label class="asset-field-label" for="assetFieldName">Name</label><input id="assetFieldName" name="name" class="asset-input" value="${escapeHTML(name)}" required placeholder="${escapeHTML(`Name this ${String(kindEn).toLowerCase()}`)}"><label class="asset-field-label" for="assetFieldId">ID</label><input id="assetFieldId" name="id" class="asset-input is-mono" value="${escapeHTML(a.id||'')}" required ${creating?'placeholder="e.g. orqestra-core"':'readonly aria-readonly="true"'}><div class="asset-field-hint">${creating?"Can't be changed after creation; used to reference the asset.":"The ID is used to reference the asset and can't be changed after creation."}</div><label class="asset-field-label" for="assetFieldDesc">Description</label><input id="assetFieldDesc" name="description" class="asset-input" value="${escapeHTML(a.description||'')}" placeholder="One-sentence summary of its purpose">`;
  if(state.assetType==='rules')html+=`<label class="asset-field-label" for="assetFieldPriority">Priority</label><input id="assetFieldPriority" name="priority" class="asset-input" type="number" value="${a.priority||100}"><div class="asset-field-hint">Higher numbers are injected first.</div>${ruleGlobalFields(a)}`;
  return html;
}
function assetAsideHTML(a,{creating,readonly}){
  return `<section class="asset-side-card"><h4>Basic info</h4>${assetBasicFieldsHTML(a,{creating,readonly})}</section>${creating?'':`<section class="asset-side-card" data-asset-refs>${assetRefsCardHTML(a)}</section><section class="asset-side-card" data-asset-overview>${assetOverviewCardHTML(a)}</section>`}`;
}
function setAssetTab(key){
  const f=$('#assetForm');if(!f)return;
  const tabs=assetPaneTabs();if(!tabs.some(([k])=>k===key))key=tabs[0][0];
  state.assetTab=key;
  f.querySelectorAll('[data-asset-tab]').forEach(b=>{const on=b.dataset.assetTab===key;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on))});
  f.querySelectorAll('[data-asset-pane]').forEach(p=>p.hidden=p.dataset.assetPane!==key);
  if(key==='preview'){const host=f.querySelector('[data-asset-preview]');const text=f.elements.content?.value||'';if(host)host.innerHTML=text.trim()?renderMarkdown(text):'<p class="asset-md-empty">No content yet</p>'}
}
function renderAssetForm(a){
  const f=$('#assetForm');if(!f||!a)return;
  const creating=state.selectedAsset==='__new__',readonly=!creating&&!catalogOwned(a.projectId);
  const tabs=assetPaneTabs(),kind=assetKindLabel(),kindEn=assetKindLabelEn();
  const summary=state.assetType==='skills'&&!creating?`<span data-skill-summary>${skillFileSummary(a)}</span>`:'';
  const save=readonly||(!creating&&assetMetaLocked(a))?'':`<div class="asset-panel-foot"><button type="submit" class="button primary">${creating?`${huiIcon('plus')}Create ${escapeHTML(kindEn)}`:`${huiIcon('save')}Save changes`}</button></div>`;
  f.innerHTML=`<section class="asset-panel asset-main"><div class="asset-panel-head"><div class="asset-pane-tabs" role="tablist" aria-label="${escapeHTML(kind)} content">${tabs.map(([k,label])=>`<button type="button" role="tab" data-asset-tab="${k}">${escapeHTML(label)}</button>`).join('')}</div><span class="asset-panel-hint">${summary||escapeHTML(assetPaneHint())}</span></div><div class="asset-stage">${assetMainPanesHTML(a,{creating,readonly})}</div>${save}</section><aside class="asset-aside">${assetAsideHTML(a,{creating,readonly})}</aside>`;
  f.querySelectorAll('[data-asset-tab]').forEach(b=>b.onclick=()=>setAssetTab(b.dataset.assetTab));
  setAssetTab(state.assetTab||tabs[0][0]);
  if(state.assetType==='rules')bindRuleGlobalPicker(a);
  if(state.assetType==='sandboxes'){
    f.elements.driver.onchange=()=>syncSandboxDriverFields(f.elements.driver);
    syncSandboxDriverFields(f.elements.driver);
    const advanced=f.querySelector('.sandbox-advanced');
    advanced?.addEventListener('invalid',()=>{advanced.open=true},true);
    f.querySelectorAll('.field-help').forEach(button=>button.addEventListener('click',event=>window.HuiTooltip?.show(event.currentTarget)));
    const cache=f.elements.dependencyCache;
    if(cache){
      const security=[f.elements.readOnlyRootFS,f.elements.privileged];
      const syncCache=()=>{
        cache.disabled=readonly||security.some(input=>input.checked);
        if(cache.disabled&&!readonly)cache.checked=false;
      };
      security.forEach(input=>input.addEventListener('change',syncCache));
      syncCache();
    }
    const files=f.querySelector('[data-context-files]'),add=f.querySelector('[data-context-add]');
    if(add){
      add.disabled=readonly;
      add.onclick=()=>{
        files.insertAdjacentHTML('beforeend',sandboxContextFileHTML());
        files.lastElementChild.querySelector('[data-context-path]').focus();
        markAssetDirty();
      };
    }
    files?.addEventListener('click',event=>{
      const remove=event.target.closest('[data-context-remove]');
      if(readonly||!remove)return;
      remove.closest('[data-context-file]').remove();
      markAssetDirty();
    });
    if(readonly)files?.querySelectorAll('[data-context-remove]').forEach(button=>button.disabled=true);
  }
  f.querySelectorAll('select.asset-select').forEach(sel=>window.enhanceSelect?.(sel));
  if(readonly)f.querySelectorAll('input,textarea,select,.repo-picker-tag').forEach(el=>{if(el.type!=='file')el.disabled=true});
  else if(!creating&&assetMetaLocked(a))['name','description'].forEach(name=>{const el=f.elements[name];if(el){el.readOnly=true;el.setAttribute('aria-readonly','true');el.title='From SkillHub, read-only'}});
  if(state.assetType==='skills'&&!creating){skillUploadButtons(readonly||!!assetSkillSource(a));bindAssetSourceActions(a)}
}
function fmtBytes(n){n=Number(n)||0;if(n<1024)return n+' B';if(n<1024*1024)return (n/1024).toFixed(1)+' KB';return (n/1024/1024).toFixed(1)+' MB'}
function skillFileSummaryText(skill){
  const refs=skill.fileRefs||[];
  const totalBytes=refs.reduce((total,file)=>total+(file.size||0),0);
  return `${refs.length} ${refs.length===1?'file':'files'} · ${fmtBytes(totalBytes)}`;
}
function skillFileSummary(skill){
  return `<span class="chip">${skillFileSummaryText(skill)}</span>`;
}
function skillFileIcon(path){
  const ext=path.toLowerCase().split('.').pop()||'';
  if(['md','markdown'].includes(ext))return 'MD';
  if(['png','jpg','jpeg','gif','webp','svg'].includes(ext))return 'IMG';
  if(['json','yaml','yml','toml','xml'].includes(ext))return '{}';
  if(['sh','bash','py','js','ts','go','rs','css','html','sql','lua','rb','java','c','cpp','h'].includes(ext))return '<>';
  if(['zip','tar','gz','tgz','bz2','xz'].includes(ext))return 'ZIP';
  return '📄';
}
function skillFilePreviewable(path){
  const ext=path.toLowerCase().split('.').pop()||'';
  return ['md','markdown','txt','log','json','yaml','yml','xml','sh','bash','py','js','ts','go','rs','css','html','sql','lua','rb','java','c','cpp','h','png','jpg','jpeg','gif','webp','svg'].includes(ext);
}
function skillFileLang(path){
  const ext=path.toLowerCase().split('.').pop()||'';
  const m={sh:'bash',bash:'bash',py:'python',js:'javascript',ts:'typescript',go:'go',rs:'rust',rb:'ruby',lua:'lua',java:'java',c:'c',cpp:'cpp',h:'c',yaml:'yaml',yml:'yaml',toml:'toml',xml:'xml',json:'json',sql:'sql',md:'markdown',markdown:'markdown',html:'html',css:'css',svg:'xml'};
  return m[ext]||'TEXT';
}
function selectedSkill(){return (state.data.skills||[]).find(x=>x.id===state.selectedAsset)||null}
function skillWriteBlocked(){const skill=selectedSkill();return !skill||catalogForeign(skill.projectId)||!!assetSkillSource(skill)}
function refreshSkillFileTree(){
  const skill=selectedSkill();
  const host=$('#skillFileTree')||$('#assetForm .skill-upload-block > .empty-inline');
  if(!host||!skill)return;
  host.outerHTML=skillFileRowsHTML(skill);
}
function skillFileRowsHTML(a){
  const refs=a.fileRefs||[];
  if(!refs.length)return '<p class="empty-inline">No files yet. Select a folder or .zip archive to upload automatically.</p>';
  const base=`/api/skills/${encodeURIComponent(a.id)}/files`;
  const readonly=catalogForeign(a.projectId)||!!assetSkillSource(a);
  if(!(state.skillTreeCollapsed instanceof Set))state.skillTreeCollapsed=new Set();
  // Build a VS Code-style file tree: collapsible directories, preview/download per file; delete shown only for owned project skills.
  const root={dirs:{},files:[]};
  refs.forEach(r=>{
    const segs=r.path.split('/');
    let node=root;
    for(let i=0;i<segs.length-1;i++){
      const seg=segs[i];
      if(!node.dirs[seg])node.dirs[seg]={dirs:{},files:[]};
      node=node.dirs[seg];
    }
    node.files.push(r);
  });
  const countFiles=node=>{
    let n=node.files.length;
    Object.values(node.dirs).forEach(d=>n+=countFiles(d));
    return n;
  };
  const html=[];
  (function render(node,depth,prefix){
    Object.keys(node.dirs).sort((x,y)=>x.localeCompare(y)).forEach(d=>{
      const child=node.dirs[d];
      const full=prefix+d;
      const collapsed=state.skillTreeCollapsed.has(full);
      html.push(`<div class="skill-tree-row" data-tree-toggle="${escapeHTML(full)}" style="padding-left:${depth*14+4}px"><span class="skill-tree-caret">${collapsed?'▸':'▾'}</span><span class="skill-file-icon">📁</span><code class="skill-tree-dirname">${escapeHTML(d)}/</code><span class="chip">${countFiles(child)}</span></div>`);
      if(!collapsed){
        html.push('<div class="skill-tree-children">');
        render(child,depth+1,full+'/');
        html.push('</div>');
      }
    });
    node.files.sort((x,y)=>x.path.localeCompare(y.path)).forEach(r=>{
      const name=r.path.split('/').pop();
      const url=`${base}/${r.path.split('/').map(encodeURIComponent).join('/')}`;
      const canPreview=skillFilePreviewable(r.path);
      html.push(`<div class="skill-file-row" style="padding-left:${depth*14+18}px" title="${escapeHTML(r.path)}"><span class="skill-file-icon">${skillFileIcon(r.path)}</span><code class="skill-file-path">${escapeHTML(name)}</code><span class="chip">${fmtBytes(r.size)}</span>${(r.mode&0o111)?'<span class="chip">Executable</span>':''}<button type="button" class="skill-file-preview" data-skill-file-preview="${escapeHTML(r.path)}" title="Preview" ${canPreview?'':'disabled'}>Preview</button><a href="${url}" download title="Download">Download</a>${readonly?'':`<button type="button" class="skill-file-del" data-skill-file-del="${escapeHTML(r.path)}" title="Delete">×</button>`}</div>`);
    });
  })(root,0,'');
  return `<div id="skillFileTree" class="skill-file-list skill-file-tree">${html.join('')}</div>`;
}
function setSkillUploadStatus(html){
  state.skillUploadStatus=html||'';
  const el=$('#skillUploadStatus');
  if(el)el.innerHTML=state.skillUploadStatus;
}
function skillUploadButtons(disabled){
  ['skillFolderBtn','skillZipBtn','skillMdBtn','skillFolderPick','skillZipPick','skillMdPick'].forEach(id=>{
    const el=$('#'+id); if(el)el.disabled=!!disabled;
  });
}
let skillUploadLastStart=0;
async function uploadSkillFiles(input){
  const now=Date.now();
  if(now-skillUploadLastStart<800)return; // Deduplicate change + polling double-triggers
  skillUploadLastStart=now;
  const files=[...(input.files||[])];
  if(input)input.value='';
  if(!files.length)return toast("No files were read. Please select again");
  const id=state.selectedAsset;
  if(state.selectedAsset==='__new__')return toast("Save the skill before uploading files");
  if(skillWriteBlocked())return toast("Shared assets are read-only");
  const totalBytes=files.reduce((s,f)=>s+f.size,0);
  const totalLabel=fmtBytes(totalBytes);
  skillUploadButtons(true);

  // Cancellation control: flag during file reads, AbortController during fetch
  let cancelled=false;
  const ctrl=new AbortController();
  const cancelBtnHTML='<button type="button" class="skill-upload-cancel">Cancel</button>';
  const renderRow=(label,pct)=>`<div class="skill-upload-progress"><span>${label}</span><div class="skill-upload-bar ${pct<0?'indeterminate':''}"><i style="width:${Math.max(0,pct<0?30:pct)}%"></i></div><b class="skill-upload-pct">${pct<0?'···':`${pct}%`}</b>${cancelBtnHTML}</div>`;
  const bindCancel=()=>{const b=$('#skillUploadStatus .skill-upload-cancel');if(b)b.onclick=()=>{cancelled=true;ctrl.abort();toast("Upload canceled")}};
  const setStatusRow=(label,pct)=>{setSkillUploadStatus(renderRow(label,pct));bindCancel()};

  const buildFd=parts=>{
    const fd=new FormData();
    // Send relative paths in a parallel paths field because multipart filename is stripped to basename by the server.
    parts.forEach(p=>{fd.append('paths',p.path);fd.append('files',p.blob,p.path.split('/').pop())});
    return fd;
  };
  const finishOk=data=>{
    const i=(state.data.skills||[]).findIndex(x=>x.id===id);
    if(i>=0)state.data.skills[i]=data;else state.data.skills.push(data);
    const summary=`Replaced with ${skillFileSummaryText(data)}`;
    setSkillUploadStatus(`<div class="skill-upload-ok">✓ ${summary} (${new Date().toLocaleTimeString()})</div>`);
    renderAssets();renderProperties();
    toast(summary,'ok');
  };
  const showFail=err=>{
    setSkillUploadStatus(`<div class="skill-upload-err">✕ ${escapeHTML(err.message)}. Existing files were not changed.</div>`);
    toast(err.message,'err',8000);
  };

  // ===== Method A: read each file into memory first (8 concurrent, 3s per-file timeout) =====
  const parts=new Array(files.length);
  let done=0, readBytes=0, readErr=null;
  const queue=files.map((_,idx)=>idx);
  setStatusRow(`Reading 0/${files.length} files`,-1);
  const readWithTimeout=async(f,ms)=>{
    let timer;
    const timeoutP=new Promise((_,rej)=>{timer=setTimeout(()=>rej(new Error('__read_timeout__')),ms)});
    const buf=await Promise.race([f.arrayBuffer(),timeoutP]).finally(()=>clearTimeout(timer));
    return buf;
  };
  const workers=Array.from({length:Math.min(8,files.length)},async()=>{
    while(queue.length&&!cancelled&&!readErr){
      const idx=queue.shift();
      const f=files[idx];
      const rel=f.webkitRelativePath||f.name;
      let buf;
      try{
                buf=await readWithTimeout(f,3000);
      }catch(err){
        if(err.message==='__read_timeout__'){
          readErr=new Error(`Timed out reading ${rel}. Browser file access may be blocked; trying streaming upload.`);
        }else{
          readErr=new Error(`Failed to read ${rel} (${err.message})`);
        }
        return;
      }
      parts[idx]={path:rel,blob:new Blob([buf])};
      done++;readBytes+=buf.byteLength;

      setStatusRow(`Reading ${done}/${files.length} files · ${fmtBytes(readBytes)} read`,-1);
    }
  });
  try{await Promise.all(workers)}
  catch(err){if(!readErr)readErr=new Error(`Read error: ${err.message}`)}
  if(cancelled){
    setSkillUploadStatus('<div class="skill-upload-err">Upload canceled. Existing files were not changed.</div>');
    skillUploadButtons(false);
    return;
  }

  let fetchP=null;
  if(!readErr){
    const fd=buildFd(parts);
    fetchP=fetch(`/api/skills/${encodeURIComponent(id)}/files`,{method:'POST',body:fd,signal:ctrl.signal});
  }else{
    // ===== Method B (fallback): stream raw File objects directly so the browser network process reads them =====
    setStatusRow(`Read blocked; trying direct stream upload for ${files.length} ${files.length===1?'file':'files'}…`,-1);
    const fd=buildFd(files.map(f=>({path:f.webkitRelativePath||f.name,blob:f})));
    fetchP=fetch(`/api/skills/${encodeURIComponent(id)}/files`,{method:'POST',body:fd,signal:ctrl.signal});
  }

  // ===== Upload wait: simulated progress + 15s watchdog =====
  let fakePct=8;
  const ticker=setInterval(()=>{
    fakePct=Math.min(88,fakePct+Math.random()*10+4);
    setStatusRow(`Uploading ${Math.round(fakePct)}% · ${files.length} ${files.length===1?'file':'files'} · ${totalLabel}`,Math.round(fakePct));
  },220);
  const watchdog=setTimeout(()=>{
    ctrl.abort();
    setSkillUploadStatus('<div class="skill-upload-err">✕ Upload timed out after 15 seconds and was aborted. Browser file read/send was blocked by the environment (commonly caused by endpoint security software). Existing files were not changed.</div>');
  },15000);
  try{
    const res=await fetchP;
    clearTimeout(watchdog);clearInterval(ticker);

    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.error||`HTTP ${res.status}`);
    finishOk(data);
  }catch(err){
    clearTimeout(watchdog);clearInterval(ticker);
    if(cancelled||err.name==='AbortError'){
      if(!cancelled)setSkillUploadStatus('<div class="skill-upload-err">✕ Upload timed out after 15 seconds and was aborted. Browser file read/send was blocked by the environment (commonly caused by endpoint security software). Existing files were not changed.</div>');
      else setSkillUploadStatus('<div class="skill-upload-err">Upload canceled. Existing files were not changed.</div>');
    }else{
      showFail(err);
    }
  }finally{
    skillUploadButtons(false);
  }
}
let skillMdUploadLastStart=0;
async function uploadSkillMd(input){
  const now=Date.now();
  if(now-skillMdUploadLastStart<800)return;
  skillMdUploadLastStart=now;
  const files=[...(input.files||[])];
  if(input)input.value='';
  if(!files.length)return toast("No files were read. Please select again");
  const file=files[0];
  const lower=(file.name||'').toLowerCase();
  if(!lower.endsWith('.md')&&!lower.endsWith('.markdown'))return toast("Select SKILL.md or a .md file");
  if(file.size>SKILL_FILE_MAX_BYTES)return toast("SKILL.md exceeds the 10 MB limit",'err');
  const id=state.selectedAsset;
  if(!id||id==='__new__')return toast("Save the skill before uploading files");
  if(skillWriteBlocked())return toast("Shared assets are read-only");
  const skill=(state.data.skills||[]).find(x=>x.id===id)||{};
  const extra=(skill.fileRefs||[]).length;
  const ok=await afConfirm({
    title:"Destructive change",
    message:extra
      ?`This is a destructive overwrite: after upload, the skill will keep only SKILL.md, and all ${extra} existing files (including scripts, docs, and other resources) will be deleted. This cannot be undone.`
      :"This is a destructive change: after upload, the Skill keeps only this SKILL.md. This can't be undone.",
    confirmText:"Overwrite",
    cancelText:"Cancel",
    danger:true
  });
  if(!ok)return;
  skillUploadButtons(true);
  setSkillUploadStatus('<div class="skill-upload-progress"><span>Overwriting with SKILL.md only…</span><div class="skill-upload-bar indeterminate"><i></i></div><b class="skill-upload-pct">···</b></div>');
  try{
    const fd=new FormData();
    fd.append('paths','SKILL.md');
    fd.append('files',file,'SKILL.md');
    const res=await fetch(`/api/skills/${encodeURIComponent(id)}/files`,{method:'POST',body:fd});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.error||`HTTP ${res.status}`);
    const i=(state.data.skills||[]).findIndex(x=>x.id===id);
    if(i>=0)state.data.skills[i]=data;else state.data.skills.push(data);
    setSkillUploadStatus(`<div class="skill-upload-ok">✓ Overwritten with SKILL.md only · ${fmtBytes(file.size)} (${new Date().toLocaleTimeString()})</div>`);
    renderAssets();renderProperties();
    toast("Overwritten with SKILL.md only",'ok');
  }catch(err){
    setSkillUploadStatus(`<div class="skill-upload-err">✕ ${escapeHTML(err.message)}. Existing files were not changed.</div>`);
    toast(err.message,'err',8000);
  }finally{
    skillUploadButtons(false);
  }
}
async function deleteSkillFile(path){
  if(!path)return;
  if(!await afConfirm({title:"Delete file",message:`Delete ${path}? This action cannot be undone.`,confirmText:"Delete",danger:true}))return;
  const id=state.selectedAsset;
  try{
    const res=await fetch(`/api/skills/${encodeURIComponent(id)}/files/${path.split('/').map(encodeURIComponent).join('/')}`,{method:'DELETE'});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.error||`HTTP ${res.status}`);
    const i=(state.data.skills||[]).findIndex(x=>x.id===id);
    if(i>=0)state.data.skills[i]=data;
    renderAssets();renderProperties();
    toast("File deleted",'ok');
  }catch(err){toast(err.message,'err')}
}
async function openSkillFilePreview(skill, path, opener){
  if(!path)return toast("Can't preview: missing file path",'err');
  if(!skill)return toast("Can't preview: no Skill selected",'err');
  const ref=(skill.fileRefs||[]).find(r=>r.path===path)||{};
  const url=`/api/skills/${encodeURIComponent(skill.id)}/files/${path.split('/').map(encodeURIComponent).join('/')}`;
  const host=$('#artifactPreview');
  if(!host)return toast("Preview window unavailable",'err');
  const signal=openArtifactPreview({
    title:path.split('/').pop(),icon:skillFileIcon(path),details:[path],
    url,action:"Download",download:true,loading:"Loading file…",opener,
  });
  try{
    const res=await fetch(url,{signal});
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    const blob=await res.blob();
    const ext=(path.split('.').pop()||'').toLowerCase();
    const isImg=['png','jpg','jpeg','gif','webp','svg'].includes(ext);
    const isMd=['md','markdown'].includes(ext);
    let viewMode=isMd?'preview':'source';
    const text=isImg?'':await blob.text();
    if(signal.aborted)return;
    const objectURL=isImg?URL.createObjectURL(blob):'';
    if(objectURL)signal.addEventListener('abort',()=>URL.revokeObjectURL(objectURL),{once:true});
    const lang=skillFileLang(path);
    function renderModal(){
      const body=isImg
        ? `<div class="artifact-body"><img src="${objectURL}" alt="${escapeHTML(path)}" style="max-width:100%"></div>`
        : viewMode==='preview'
          ? `<div class="artifact-body"><div class="markdown-body">${renderMarkdown(text)}</div></div>`
          : `<div class="artifact-body"><pre class="artifact-content">${highlightCode(text, lang)}</pre></div>`;
      host.innerHTML=`<div class="artifact-preview-toolbar"><div class="artifact-toolbar-left">${isMd?`<div class="artifact-view-mode"><button type="button" class="artifact-mode-btn ${viewMode==='preview'?'active':''}" data-mode="preview">Rendered</button><button type="button" class="artifact-mode-btn ${viewMode==='source'?'active':''}" data-mode="source">Source</button></div>`:''}<div class="artifact-evidence-badges"><span>SHA-256: <code>${escapeHTML((ref.sha256||'—').slice(0,16))}${(ref.sha256||'').length>16?'…':''}</code></span><span>${fmtBytes(ref.size||blob.size||0)}</span></div></div></div>${body}`;
      host.querySelectorAll('.artifact-mode-btn').forEach(btn=>btn.onclick=()=>{
        viewMode=btn.dataset.mode;
        renderModal();
        host.querySelector('.artifact-mode-btn.active').focus();
      });
    }
    renderModal();
  }catch(err){
    if(signal.aborted)return;
    host.innerHTML=`<div class="artifact-loading">Preview failed: ${escapeHTML(err.message)}</div>`;
    toast(err.message,'err');
  }
}
async function saveAsset(e){e.preventDefault();const f=e.currentTarget,items=state.data[state.assetType]||[],projectScoped=isProjectSharedAsset(state.assetType),identity=resolveAssetSaveIdentity(items,state.selectedAsset,f.elements.id.value.trim());if(identity.error)return toast(identity.error);const existing=identity.existing;if(existing&&projectScoped&&catalogForeign(existing.projectId))return toast("Shared assets are read-only");if(existing&&assetMetaLocked(existing))return toast("Skills from SkillHub are read-only. Click Update for a new version");let value={id:identity.id,name:f.elements.name.value.trim(),description:f.elements.description.value,projectId:existing?(existing.projectId||''):(state.projectFilter||''),shared:projectScoped&&!!existing?.shared};if(!value.id||!value.name)return toast("ID and name are required");try{
  if(state.assetType==='rules'){const global=!!f.elements.global?.checked;Object.assign(value,{priority:Number(f.elements.priority.value),content:f.elements.content.value,global,workflowIds:global?selectedRuleWorkflowIds():[]})}
  if(state.assetType==='skills'){/* Files are handled via a separate upload endpoint; only metadata is submitted here. The server preserves Content/Files/FileRefs. */}
  if(state.assetType==='sandboxes'){
    const driver=f.elements.driver.value;
    const sandbox={driver,toolchain:f.elements.toolchain.value.trim(),environment:JSON.parse(f.elements.environment.value||'{}')};
    if(driver==='docker'){
      sandbox.dockerfile={content:f.elements.dockerfileContent.value,files:sandboxContextFiles(f)};
      sandbox.readOnlyRootFS=f.elements.readOnlyRootFS.checked;
      if(f.elements.dependencyCache?.checked&&!f.elements.dependencyCache.disabled)sandbox.dependencyCache=true;
      sandbox.privileged=f.elements.privileged.checked;
      if(f.elements.cpuCores.value)sandbox.cpuMillicores=Math.round(Number(f.elements.cpuCores.value)*1000);
      if(f.elements.memoryMiB.value)sandbox.memoryMiB=Number(f.elements.memoryMiB.value);
      if(f.elements.storageMiB.value)sandbox.storageMiB=Number(f.elements.storageMiB.value);
    }
    Object.assign(value,sandbox);
  }
  const endpoints={rules:'rules',skills:'skills',sandboxes:'sandboxes'};await api(`/api/${endpoints[state.assetType]}`,{method:'PUT',body:JSON.stringify(value)});const i=items.findIndex(x=>x.id===value.id);if(state.assetType==='skills'&&existing)value={...existing,...value,fileRefs:existing.fileRefs||[],content:existing.content||'',files:existing.files||{}};if(i>=0)items[i]=value;else items.push(value);state.selectedAsset=value.id;state.assetDirty=false;
  if(identity.created){history.replaceState(history.state,'',assetViewHash(state.assetType,value.id));state.assetDetailKey='';renderAssets()}
  else{renderAssetDetailHead(value);refreshAssetAside(value)}
  renderWorkflowMeta();renderProperties();toast(identity.created?"Asset created":"Asset changes saved");
  }catch(err){toast(err.message)}
}
