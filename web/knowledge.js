// Knowledge Center: 4 tabs (Connections / Roles / Review / Search), with details and editing unified in the right-side drawer.
// Depends on globals from app.js: state, api, $, $$, escapeHTML, toast, relativeTime, switchView, showRunDetail.
const kb={tab:'setup',projectId:null,settings:null,sources:null,sourcesError:'',usage:null,candidates:[],submissions:[],subStatus:'todo',draft:null,togglingAgents:new Set(),search:{query:'',sources:[],result:null,loading:false,error:'',seq:0},drawer:{opener:null,openerKey:'',seq:0}};

const KB_TOOLS=[
  ['kb_search',"Hybrid search by question or keyword; results include source / commit / line numbers"],
  ['kb_fetch',"Read the original Markdown by source + path + line numbers"],
  ['kb_list_sources',"List knowledge sources available to the current project"],
  ['kb_get_source',"View source status and document list"],
];
const KB_SUB_STATUS={pending:["Pending review",'warn'],published:["Written back",'ok'],rejected:["Rejected",'']};
const KB_SOURCE_STATUS={indexing:["Indexing",'warn'],pending:["Waiting to index",'warn'],error:["Error",'err'],failed:["Error",'err']};
const KB_SEARCH_ICON='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

function kbProjectId(){return state.projectFilter||''}
function kbProjectName(){const p=(state.data?.projects||[]).find(x=>x.id===kbProjectId());return p?.name||"All projects"}
function kbConsoleURL(){const u=kb.settings?.url||'';return u.replace(/\/mcp\/?$/,'/')}
function kbAllowed(){const s=kb.settings||{};const own=s.projectSources?.[kbProjectId()];return own!==undefined?own:(s.defaultSources||[])}
function kbHasOwnScope(){return kb.settings?.projectSources?.[kbProjectId()]!==undefined}
function kbAgentName(id){return (state.data?.agents||[]).find(a=>a.id===id)?.name||id||'-'}
function kbAgentWorkflows(id){const names=[];for(const w of state.data?.workflows||[])if((w.nodes||[]).some(n=>n.agentId===id)&&!names.includes(w.name))names.push(w.name);return names}
function kbSourceCount(){return (kb.sources||[]).filter(x=>x.allowed).length}
function kbTodoItems(){
  const fresh=kb.candidates.filter(c=>!c.submissionId).map(c=>({kind:'cand',c}));
  const pending=kb.submissions.filter(x=>x.status==='pending').map(x=>({kind:'sub',x}));
  return [...fresh,...pending];
}

// ---------- Row-level helpers: return HTML strings; callers are responsible for escaping inputs ----------
function kbRow(main,side='',opt={}){
  const go=!!opt.go;
  return `<div class="kb-row${opt.cls?` ${opt.cls}`:''}${go?' kb-go':''}"${go?' role="button" tabindex="0"':''}${opt.attrs?` ${opt.attrs}`:''}>${opt.icon?`<span class="kb-row-icon" aria-hidden="true">${huiIcon(opt.icon)}</span>`:''}<div class="kb-row-main">${main}</div>${side}${go?'<span class="kb-chev" aria-hidden="true">›</span>':''}</div>`;
}
// head is inner HTML for the panel header; label is used for aria-label.
function kbPanel(head,body,opt={}){return `<section class="kb-panel"${opt.label?` aria-label="${escapeHTML(opt.label)}"`:''}${opt.attrs?` ${opt.attrs}`:''}><div class="kb-panel-head${opt.headCls?` ${opt.headCls}`:''}">${head}</div>${body}</section>`}
function kbPanelTitle(title,meta=''){return `<h3>${title}</h3>${meta?`<span class="kb-panel-meta">${meta}</span>`:''}`}
// tone accepts ok|warn|err; empty defaults to neutral gray.
const KB_BADGE_TONES={ok:'success',warn:'warn',err:'error',info:'info'};
function kbBadge(label,tone='',title=''){return `<span class="hui-badge" data-size="sm" data-tone="${KB_BADGE_TONES[tone]||'neutral'}"${title?` title="${escapeHTML(title)}"`:''}><span class="hui-badge-label">${label}</span></span>`}
function kbText(title,desc=''){return `<div class="kb-row-title">${title}</div>${desc?`<div class="kb-row-desc">${desc}</div>`:''}`}
function kbValue(html,cls='',title=''){return `<span class="kb-row-value${cls?` ${cls}`:''}"${title?` title="${escapeHTML(title)}"`:''}>${html}</span>`}
function kbSwitch(on,label,opt={}){return `<button type="button" class="kb-switch" role="switch" aria-checked="${on?'true':'false'}" aria-label="${escapeHTML(label)}"${opt.disabled?' disabled':''}${opt.attrs?` ${opt.attrs}`:''}></button>`}
function kbSeg(items,value,attr,opt={}){
  return `<div class="kb-seg" aria-label="${escapeHTML(opt.label||'')}">${items.map(([k,t,title])=>`<button type="button" data-${attr}="${k}" class="${k===value?'active':''}"${title?` title="${escapeHTML(title)}"`:''}${opt.disabled?' disabled':''}>${t}</button>`).join('')}</div>`;
}
function kbCaption(text,cls=''){return `<div class="kb-cap${cls?` ${cls}`:''}">${text}</div>`}

// ---------- Shared right-side drawer ----------
function kbDrawerIsOpen(){return !!$('#kbDrawer')?.classList.contains('open')}

// sub, body, and foot are HTML; returns an open sequence number used before async fills to check if the drawer was replaced or closed.
function kbDrawerOpen(title,sub,body,foot='',opt={}){
  const drawer=$('#kbDrawer');
  if(!drawer)return 0;
  const wasOpen=kbDrawerIsOpen();
  if(!wasOpen){
    kb.drawer.opener=opt.opener||document.activeElement;
    kb.drawer.openerKey=opt.openerKey||kb.drawer.opener?.dataset?.kbKey||'';
  }else if(opt.openerKey)kb.drawer.openerKey=opt.openerKey;
  $('#kbDrawerTitle').textContent=title||'';
  $('#kbDrawerSub').innerHTML=sub||'';
  const host=$('#kbDrawerBody');host.innerHTML=body||'';host.scrollTop=0;
  const footer=$('#kbDrawerFoot');footer.hidden=!foot;footer.innerHTML=foot||'';
  drawer.inert=false;drawer.removeAttribute('inert');
  drawer.classList.add('open');drawer.setAttribute('aria-hidden','false');
  $('#kbScrim')?.classList.add('open');
  if(!drawer.contains(document.activeElement))$('#kbDrawerClose').focus({preventScroll:true});
  return ++kb.drawer.seq;
}

function kbDrawerClose(){
  const drawer=$('#kbDrawer');
  if(!drawer||!kbDrawerIsOpen())return;
  kb.drawer.seq++;
  drawer.classList.remove('open');drawer.setAttribute('aria-hidden','true');drawer.inert=true;drawer.setAttribute('inert','');
  $('#kbScrim')?.classList.remove('open');
  kb.draft=null;
  const {opener,openerKey}=kb.drawer;
  kb.drawer.opener=null;kb.drawer.openerKey='';
  if(!$('#knowledgeView')?.classList.contains('active')){if(opener?.isConnected&&opener!==document.body)opener.focus?.({preventScroll:true});return}
  const target=opener?.isConnected&&opener!==document.body?opener:(openerKey&&$(`#knowledgeBody [data-kb-key="${CSS.escape(openerKey)}"]`))||$('#kbTabs [aria-selected="true"]');
  target?.focus?.();
}

// ---------- Entry & data ----------
async function renderKnowledgeView(){
  const root=$('#knowledgeBody');
  if(!root)return;
  if(kb.projectId!==null&&kb.projectId!==kbProjectId()){kbDrawerClose();Object.assign(kb.search,{result:null,error:'',sources:[]})}
  kb.projectId=kbProjectId();
  if(!kb.settings){root.innerHTML='<div class="kb-empty">Loading knowledge base configuration…</div>';kbRenderStatus()}
  await kbRefresh();
  kbRender();
}

async function kbRefresh(){
  const pid=encodeURIComponent(kbProjectId());
  const [settings,usage,subs,cands]=await Promise.all([
    api('/api/knowledge/settings',{silent:true}).catch(err=>({error:err.message})),
    api(`/api/knowledge/usage?projectId=${pid}`,{silent:true}).catch(()=>null),
    api(`/api/knowledge/submissions?projectId=${pid}`,{silent:true}).catch(()=>[]),
    api(`/api/knowledge/candidates?projectId=${pid}`,{silent:true}).catch(()=>[]),
  ]);
  kb.settings=settings;kb.usage=usage;kb.submissions=subs||[];kb.candidates=cands||[];
  if(settings?.ready){
    try{kb.sources=await api(`/api/knowledge/sources?projectId=${pid}`,{silent:true});kb.sourcesError=''}
    catch(err){kb.sources=null;kb.sourcesError=err.message}
  }else{kb.sources=null;kb.sourcesError=''}
}

// Returns [tone, short metric card label, full description].
function kbConnState(){
  const s=kb.settings;
  if(!s)return ['',"Reading","Reading knowledge base status…"];
  if(s.error)return ['err',"Failed to load",`Unable to load knowledge base settings: ${s.error}`];
  if(s.ready)return kb.sourcesError?['err',"Connection error",`Connection error · ${kb.sourcesError}`]:['ok',"Connected",`Connected to team knowledge base · ${kbSourceCount()} sources available for ${kbProjectName()}`];
  if(s.tokenConfigured||s.url)return ['warn',"Disabled","Team knowledge base not enabled"];
  return ['warn',"Not connected","Team knowledge base not connected"];
}

function kbSourcesLive(){return !!(kb.settings?.ready&&!kb.sourcesError&&kb.sources)}
function kbMetric(label,value,foot,opt={}){
  return `<div class="kb-metric"><span class="kb-metric-label">${label}</span><div class="kb-metric-value${opt.empty?' is-empty':''}"${opt.attrs?` ${opt.attrs}`:''}>${value}</div><span class="kb-metric-foot"${foot?` title="${escapeHTML(foot)}"`:''}>${escapeHTML(foot)}</span></div>`;
}

function kbMetricsHTML(){
  const s=kb.settings;
  const [tone,label,detail]=kbConnState();
  const updated=s?.updatedAt&&s?.updatedBy?`${s.updatedBy} · updated ${relativeTime(s.updatedAt)}`:'';
  const connFoot=!s?'':tone==='err'?(s.error||kb.sourcesError):updated||(s.ready?kbProjectName():"Finish the configuration in “Connections”");
  const conn=kbMetric("Connection status",`<span class="kb-dot${tone?` ${tone}`:''}" aria-hidden="true"></span><span class="kb-status-text">${escapeHTML(label)}</span>`,connFoot,{attrs:`id="kbStatus" title="${escapeHTML(detail)}"`});
  const live=kbSourcesLive();
  const offFoot=!s?'':s.error?"Failed to load the configuration":s.ready?"Source temporarily unreachable":"Knowledge base not enabled";
  const sources=live
    ?kbMetric("Available sources",String(kbSourceCount()),kbHasOwnScope()?"Custom for this project":"Follow the platform default")
    :kbMetric("Available sources",'—',offFoot,{empty:true});
  let docs;
  if(live){
    const ready=(kb.sources||[]).filter(x=>x.allowed&&x.status==='ready');
    const total=ready.reduce((n,x)=>n+(Number(x.doc_count)||0),0);
    const top=ready.reduce((a,x)=>(Number(x.doc_count)||0)>(Number(a?.doc_count)||0)?x:a,null);
    docs=kbMetric("Total documents",total.toLocaleString('en-US'),total&&top?`${top.id}: ${Math.round((Number(top.doc_count)||0)/total*100)}%`:"No indexed documents yet");
  }else docs=kbMetric("Total documents",'—',offFoot,{empty:true});
  const roles=kb.usage?kb.usage.agents?.length||0:null;
  const todo=kbTodoItems().length;
  const recent=kb.usage?.activity?.length||0;
  const pair=`<button type="button" class="kb-metric-link" data-kb-go="usage" aria-label="${escapeHTML(`Enabled roles: ${roles??'—'}, view roles`)}">${roles??'—'}</button><span class="kb-metric-sep" aria-hidden="true">/</span><button type="button" class="kb-metric-link" data-kb-go="distill" aria-label="${escapeHTML(`Pending review: ${todo}, view reviews`)}">${todo}</button>`;
  const agents=kbMetric("Agents enabled / Pending review",pair,!s?'':recent?`${recent} recent Agent searches`:'No recent agent searches');
  return conn+sources+docs+agents;
}

function kbGoTab(tab){
  if(kb.tab!==tab){kb.tab=tab;kbRender()}
  $(`#kbTab-${tab}`)?.focus({preventScroll:true});
}

function kbRenderStatus(){
  const host=$('#kbMetrics');
  if(host){
    const go=document.activeElement?.closest?.('#kbMetrics [data-kb-go]')?.dataset.kbGo;
    host.innerHTML=kbMetricsHTML();
    host.querySelectorAll('[data-kb-go]').forEach(b=>b.onclick=()=>kbGoTab(b.dataset.kbGo));
    if(go)host.querySelector(`[data-kb-go="${go}"]`)?.focus({preventScroll:true});
  }
  const link=$('#kbConsoleLink');
  if(link){link.hidden=!kb.settings?.url;link.href=kbConsoleURL()||'#'}
}

function kbRender(){
  const root=$('#knowledgeBody');
  if(!root)return;
  kbRenderStatus();
  const tabFocused=!!document.activeElement?.closest?.('#kbTabs');
  const roles=kb.usage?.agents?.length||0;
  const todo=kbTodoItems().length;
  const tabs=[['setup',"Connections",0],['usage',"Roles",roles],['distill',"Review",todo],['search',"Search",0]];
  if(!tabs.some(([k])=>k===kb.tab))kb.tab='setup';
  root.innerHTML=`
    <div class="kb-tabs" id="kbTabs" role="tablist" aria-label="Knowledge Center">${tabs.map(([k,t,n])=>`<button type="button" role="tab" id="kbTab-${k}" data-kb-tab="${k}" aria-controls="kbTabBody" aria-selected="${kb.tab===k}" class="${kb.tab===k?'active':''}">${t}${n?`<span class="kb-count">${n}</span>`:''}</button>`).join('')}</div>
    <div id="kbTabBody" role="tabpanel" aria-labelledby="kbTab-${kb.tab}"></div>`;
  root.querySelectorAll('[data-kb-tab]').forEach(b=>b.onclick=()=>{
    if(kb.tab===b.dataset.kbTab)return;
    kb.tab=b.dataset.kbTab;kbRender();
    $(`#kbTab-${kb.tab}`)?.focus({preventScroll:true});
  });
  ({setup:kbRenderSetup,usage:kbRenderUsage,distill:kbRenderDistill,search:kbRenderSearch}[kb.tab])($('#kbTabBody'));
  if(tabFocused)$(`#kbTab-${kb.tab}`)?.focus({preventScroll:true});
}

// ---------- Connections ----------
function kbRenderSetup(body){
  const s=kb.settings||{};
  const ro=!s.canManage;
  const dis=ro?' disabled':'';
  const updated=s.updatedAt&&s.updatedBy?`${escapeHTML(s.updatedBy)} · ${relativeTime(s.updatedAt)}`:'';
  const formHTML=`
    <form id="kbSettingsForm">
      ${kbRow(kbText("MCP address"),`<input class="kb-input mono" type="url" name="url" aria-label="MCP address" placeholder="http://kb.example.com:8080/mcp" value="${escapeHTML(s.url||'')}"${dis}>`,{cls:'kb-stack'})}
      ${kbRow(kbText('Token',s.tokenConfigured?"Configured; leave empty to keep":"Not configured"),`<input class="kb-input" type="password" name="token" autocomplete="new-password" aria-label="Token" placeholder="${s.tokenConfigured?'••••••••':'mcp_xxx (requested from KB admin)'}"${dis}>`,{cls:'kb-stack'})}
      ${kbRow(kbText("Enable knowledge"),kbSwitch(s.enabled,"Enable knowledge",{disabled:ro,attrs:'data-kb-field="enabled"'}))}
      ${kbRow(kbText("Write back after review","Approved entries are written to the knowledge base repository"),kbSwitch(s.writeEnabled,"Write back after review",{disabled:ro,attrs:'data-kb-field="writeEnabled"'}))}
      <div class="kb-foot"><span class="kb-hint" id="kbCheckResult"${updated?` title="${'Last updated'}"`:''}>${updated}</span>${ro?'':'<button type="button" class="kb-btn" id="kbCheckBtn">Test connection</button><button type="submit" class="kb-btn primary">Save</button>'}</div>
    </form>`;
  body.innerHTML=`
    ${s.error?`<div class="kb-note kb-err">${'Failed to load settings: '}${escapeHTML(s.error)}</div>`:''}
    <div class="kb-grid">
      ${kbPanel(kbPanelTitle("Connection configuration",ro?"Only platform admins can modify":''),formHTML,{label:"Connection configuration"})}
      ${kbPanel(`${kbPanelTitle("Sources available to this project")}<span id="kbScopeSeg"></span>`,'<div id="kbScopeBody"></div>',{label:"Sources available to this project"})}
    </div>`;
  kbRenderScope($('#kbScopeSeg'),$('#kbScopeBody'));
  const form=$('#kbSettingsForm');
  const field=name=>form.querySelector(`[data-kb-field="${name}"]`).getAttribute('aria-checked')==='true';
  if(!ro)form.querySelectorAll('[data-kb-field]').forEach(sw=>sw.onclick=()=>sw.setAttribute('aria-checked',String(sw.getAttribute('aria-checked')!=='true')));
  form.onsubmit=async e=>{
    e.preventDefault();
    if(ro)return;
    const f=form.elements;
    const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try{
      const saved=await api('/api/knowledge/settings',{method:'PUT',body:JSON.stringify({...kbSettingsPayload(),enabled:field('enabled'),url:f.url.value.trim(),token:f.token.value.trim(),writeEnabled:field('writeEnabled')})});
      kb.settings=saved;toast("Knowledge settings saved",'ok');await renderKnowledgeView();
    }catch(err){submit.disabled=false;toast(err.message,'err')}
  };
  const check=$('#kbCheckBtn');
  if(check)check.onclick=async()=>{
    const out=$('#kbCheckResult');out.className='kb-hint';out.removeAttribute('title');out.textContent="Checking…";check.disabled=true;
    try{
      const r=await api('/api/knowledge/check',{method:'POST',body:JSON.stringify({url:form.elements.url.value.trim(),token:form.elements.token.value.trim()})});
      if(r.ok){out.className='kb-hint kb-ok';out.textContent=`Connected · ${r.latencyMs}ms · ${(r.sources||[]).length} sources`;if(r.tools?.length)out.title=`Tools: ${r.tools.join(', ')}`}
      else{out.className='kb-hint kb-err';out.textContent=r.error||"Connection failed";out.title=out.textContent}
    }catch(err){out.className='kb-hint kb-err';out.textContent=err.message;out.title=err.message}
    check.disabled=false;
  };
}

function kbSettingsPayload(){
  const s=kb.settings||{};
  return {enabled:!!s.enabled,url:s.url||'',writeEnabled:!!s.writeEnabled,defaultSources:s.defaultSources||[],projectSources:s.projectSources||{}};
}

function kbRenderScope(seg,host){
  const s=kb.settings||{};
  const note=text=>{seg.innerHTML='';host.innerHTML=`<div class="kb-line-note">${escapeHTML(text)}</div>`};
  if(!s.ready)return note("After enabling and saving the connection, knowledge base sources are listed here");
  if(kb.sourcesError)return note(`Knowledge base temporarily unreachable: ${kb.sourcesError}`);
  const list=kb.sources||[];
  if(!list.length)return note("Knowledge returned no sources");
  const own=kbHasOwnScope();
  const pid=kbProjectId();
  const ro=!s.canManage||!pid;
  const allowed=new Set(kbAllowed());
  const defaults=(s.defaultSources||[]).length;
  seg.innerHTML=kbSeg([['all',"Follow platform",defaults?`Platform default (${defaults} sources)`:"Platform default: all sources"],['custom',"Custom","Choose sources for this project"]],own?'custom':'all','kb-scope',{disabled:ro,label:"Source scope"});
  const max=Math.max(0,...list.filter(x=>x.status==='ready').map(x=>Number(x.doc_count)||0));
  host.innerHTML=`${pid?'':'<div class="kb-line-note">Switch to a specific project to configure sources for it</div>'}${list.map(src=>{
    const on=allowed.size===0||allowed.has(src.id);
    const ready=src.status==='ready';
    const n=Number(src.doc_count)||0;
    const [label,tone]=KB_SOURCE_STATUS[src.status]||[src.status||'-','warn'];
    const share=ready?`<span class="kb-share" aria-hidden="true"><i style="width:${max?(n/max*100).toFixed(1):0}%"></i></span>`:kbBadge(escapeHTML(label),tone);
    return kbRow(kbText(`<span class="mono" title="${escapeHTML(src.name||src.id)}">${escapeHTML(src.id)}</span>`),share+kbValue(ready?`${n} docs`:'—','kb-source-num')+kbSwitch(on,src.id,{disabled:!own||ro,attrs:`data-kb-source="${escapeHTML(src.id)}"`}));
  }).join('')}`;
  const persist=async next=>{
    host.querySelectorAll('.kb-switch').forEach(x=>x.disabled=true);
    seg.querySelectorAll('button').forEach(x=>x.disabled=true);
    const payload=kbSettingsPayload();
    payload.projectSources={...payload.projectSources};
    if(next===null)delete payload.projectSources[pid];else payload.projectSources[pid]=next;
    try{kb.settings=await api('/api/knowledge/settings',{method:'PUT',body:JSON.stringify(payload)});await kbRefresh();kbRender();toast("Project access scope updated",'ok')}
    catch(err){toast(err.message,'err');kbRender()}
  };
  if(ro)return;
  seg.querySelectorAll('[data-kb-scope]').forEach(b=>b.onclick=()=>{
    if(b.dataset.kbScope==='all'&&own)persist(null);
    if(b.dataset.kbScope==='custom'&&!own)persist(list.filter(x=>x.status==='ready').map(x=>x.id));
  });
  if(own)host.querySelectorAll('[data-kb-source]').forEach(sw=>sw.onclick=()=>{
    const id=sw.dataset.kbSource;const cur=new Set(kbAllowed());
    if(cur.has(id))cur.delete(id);else cur.add(id);
    if(!cur.size)return toast("Keep at least one source; choose “Follow platform” for no limit");
    sw.setAttribute('aria-checked',String(cur.has(id)));
    persist([...cur]);
  });
}

// ---------- Roles ----------
function kbRenderUsage(body){
  const s=kb.settings||{};
  const enabledAgents=kb.usage?.agents||[];
  const enabled=new Set(enabledAgents.map(a=>a.id));
  const pid=kbProjectId();
  const candidates=(state.data?.agents||[]).filter(a=>!enabled.has(a.id)&&(!pid||a.projectId===pid)).slice(0,12);
  const rows=[
    ...enabledAgents.map(a=>({id:a.id,name:a.name,shared:a.shared,workflows:a.workflows||[],on:true})),
    ...candidates.map(a=>({id:a.id,name:a.name,shared:a.shared,workflows:kbAgentWorkflows(a.id),on:false})),
  ];
  const list=`
    ${rows.length?rows.map(r=>{
      const busy=kb.togglingAgents.has(r.id);
      const desc=[r.workflows.length?r.workflows.join(', '):"Not used by any flow",r.shared?"Shared":''].filter(Boolean).join(' · ');
      return kbRow(kbText(escapeHTML(r.name||r.id),escapeHTML(desc)),kbSwitch(r.on,r.name||r.id,{disabled:busy,attrs:`data-kb-agent="${escapeHTML(r.id)}"${busy?' aria-busy="true"':''}`}),{icon:'robot'});
    }).join(''):'<div class="kb-line-note">No roles available to enable in this project yet</div>'}
    ${kbRow(kbText("Tools and rules injected at runtime"),kbValue(`${KB_TOOLS.length} read-only tools`),{go:true,icon:'settings',attrs:'data-kb-key="inject" data-kb-inject'})}`;
  body.innerHTML=kbPanel(kbPanelTitle("Roles",s.ready?"When enabled, the agent can query the knowledge base read-only at runtime":"Knowledge base not enabled; you can turn the switch on now and it takes effect once enabled"),list,{label:"Roles"});
  window.AgentFlowHarnessIcons?.hydrate(body);
  body.querySelectorAll('[data-kb-agent]').forEach(sw=>sw.onclick=()=>kbToggleAgent(sw.dataset.kbAgent,sw.getAttribute('aria-checked')!=='true',sw));
  body.querySelector('[data-kb-inject]').onclick=kbOpenInject;
}

async function kbToggleAgent(id,on,sw){
  if(kb.togglingAgents.has(id))return;
  kb.togglingAgents.add(id);
  const hadFocus=document.activeElement===sw;
  sw.setAttribute('aria-checked',String(on));sw.disabled=true;sw.setAttribute('aria-busy','true');
  const refocus=()=>{if(hadFocus)$(`#knowledgeBody [data-kb-agent="${CSS.escape(id)}"]`)?.focus()};
  try{
    const full=await api(`/api/agents/${encodeURIComponent(id)}`);
    const next={...full,knowledgeBase:on,version:(full.version||0)+1};
    await api('/api/agents',{method:'PUT',body:JSON.stringify(next)});
    const local=(state.data?.agents||[]).find(a=>a.id===id);
    if(local)local.knowledgeBase=on;
    kb.togglingAgents.delete(id);
    toast(on?`Knowledge base enabled for "${full.name}"`:`Knowledge base disabled for "${full.name}"`,'ok');
    await kbRefresh();kbRender();refocus();
  }catch(err){
    kb.togglingAgents.delete(id);
    toast(err.message,'err');
    kbRender();refocus();
  }
}

function kbOpenInject(){
  const rule=kb.settings?.usageRule||'';
  const body=`
    ${kbCaption('MCP')}
    ${kbRow(kbText("team knowledge",`<span class="mono">agentflow-knowledge</span>${' · proxied by platform, scoped to this project’s authorized sources'}`))}
    ${kbCaption("Tool")}
    ${KB_TOOLS.map(([n,d])=>kbRow(kbText(`<span class="mono">${n}</span>`,escapeHTML(d)))).join('')}
    ${kbRow(kbText('<span class="mono kb-off">kb_write_document</span>',"Not available to agents. Write-back only goes through Review."))}
    ${kbCaption("The automatically attached rule “Knowledge base usage policy”")}
    <pre class="kb-pre">${escapeHTML(rule||"No rule content returned")}</pre>`;
  kbDrawerOpen("Tools and rules injected at runtime","At node start the platform issues a read-only token valid for 48 hours and scoped to this project",body);
}

// ---------- Review ----------
function kbRenderDistill(body){
  const items=kb.subStatus==='todo'?kbTodoItems():kb.submissions.filter(x=>x.status===kb.subStatus).map(x=>({kind:'sub',x}));
  const showState=kb.subStatus==='todo';
  const list=items.length?items.map(it=>{
    if(it.kind==='cand'){
      const a=it.c.artifact||{};
      return kbRow(kbText(escapeHTML(a.path||a.name||'knowledge.md'),escapeHTML(`From run ${a.runId||'-'} · ${relativeTime(a.createdAt)}`)),kbBadge("Candidates"),{go:true,attrs:`data-kb-key="cand:${escapeHTML(a.id)}" data-kb-cand="${escapeHTML(a.id)}"`});
    }
    const x=it.x;const [label,tone]=KB_SUB_STATUS[x.status]||[x.status||'-',''];
    return kbRow(kbText(escapeHTML(x.title||"Untitled"),escapeHTML(`${x.source||"No source"} / ${x.path||"No path"} · ${relativeTime(x.updatedAt)}`)),showState?kbBadge(escapeHTML(label),tone):'',{go:true,attrs:`data-kb-key="sub:${escapeHTML(x.id)}" data-kb-sub="${escapeHTML(x.id)}"`});
  }).join(''):`<div class="kb-empty">${showState?'Nothing pending review. Entries written to knowledge.md by knowledge-enabled roles will appear here':"No entries"}</div>`;
  body.innerHTML=kbPanel(`${kbSeg([['todo',"Todo"],['published',"Written back"],['rejected',"Rejected"]],kb.subStatus,'kb-status',{label:"Review filter"})}<button type="button" class="kb-btn small" id="kbNewSub" data-kb-key="new">New</button>`,list,{label:"Review"});
  body.querySelectorAll('[data-kb-status]').forEach(b=>b.onclick=()=>{if(kb.subStatus!==b.dataset.kbStatus){kb.subStatus=b.dataset.kbStatus;kbRender()}});
  body.querySelectorAll('[data-kb-cand]').forEach(el=>el.onclick=()=>{const c=kb.candidates.find(x=>x.artifact?.id===el.dataset.kbCand);if(c)kbOpenCandidate(c)});
  body.querySelectorAll('[data-kb-sub]').forEach(el=>el.onclick=()=>kbOpenSubmission(el.dataset.kbSub));
  $('#kbNewSub').onclick=()=>{kb.draft={id:'',title:'',source:(kbAllowed()[0]||''),path:'',content:'',status:'new'};kbRenderEditor()};
}

function kbRunLink(runId){return `<a href="#/runs/${encodeURIComponent(runId)}" data-kb-run="${escapeHTML(runId)}">Run ${escapeHTML(runId)}</a>`}

function kbOpenCandidate(c){
  const a=c.artifact||{};
  const sub=[a.runId?`From ${kbRunLink(a.runId)}`:'',a.nodeId?`Node ${escapeHTML(a.nodeId)}`:'',relativeTime(a.createdAt)].filter(Boolean).join(' · ');
  kbDrawerOpen(a.path||a.name||'knowledge.md',sub,'<p class="kb-lead">This is a candidate produced by a run. After adding to review, you can edit the title, source, and path.</p>','<button type="button" class="kb-btn primary" id="kbQueueBtn">Add to review</button>');
  $('#kbQueueBtn').onclick=async e=>{
    const btn=e.currentTarget;btn.disabled=true;
    try{
      const item=await api('/api/knowledge/submissions',{method:'POST',body:JSON.stringify({runId:a.runId,artifactId:a.id})});
      toast("Added to review queue",'ok');kb.subStatus='todo';
      await kbRefresh();kbRender();
      await kbOpenSubmission(item.id);
    }catch(err){btn.disabled=false;toast(err.message,'err')}
  };
}

async function kbOpenSubmission(id){
  const opener=document.activeElement;
  try{kb.draft=await api(`/api/knowledge/submissions/${encodeURIComponent(id)}`)}
  catch(err){toast(err.message,'err');return}
  kbRenderEditor({opener,openerKey:`sub:${id}`});
}

function kbSourceOptions(selected){
  const all=(kb.sources||[]).filter(x=>x.allowed).map(x=>x.id);
  if(selected&&!all.includes(selected))all.unshift(selected);
  return `<option value="">Select source</option>${all.map(id=>`<option value="${escapeHTML(id)}" ${id===selected?'selected':''}>${escapeHTML(id)}</option>`).join('')}`;
}

function kbRenderEditor(opt={}){
  const d=kb.draft;
  if(!d)return;
  const s=kb.settings||{};
  const locked=d.status==='published';
  const isNew=d.status==='new';
  const dis=locked?' disabled':'';
  const sub=isNew?"Manually add a pending-review knowledge entry":[d.runId?`From ${kbRunLink(d.runId)}`:"Created manually",d.createdBy?`Created by ${escapeHTML(d.createdBy)}`:'',d.reviewedBy?`Reviewed by ${escapeHTML(d.reviewedBy)}`:'',escapeHTML(KB_SUB_STATUS[d.status]?.[0]||'')].filter(Boolean).join(' · ');
  const body=`
    ${d.error?`<div class="kb-alert">Last write-back failed: ${escapeHTML(d.error)}</div>`:''}
    <form id="kbEditorForm" autocomplete="off">
      <div class="kb-field"><label for="kbEdTitle">Title</label><input id="kbEdTitle" class="kb-input" type="text" name="title" value="${escapeHTML(d.title||'')}" placeholder="Summarize this knowledge entry in one line"${dis}></div>
      <div class="kb-field"><label for="kbEdSource">Destination</label><div class="kb-field-pair"><select id="kbEdSource" class="kb-input" name="source"${dis}>${kbSourceOptions(d.source)}</select><input class="kb-input mono" type="text" name="path" aria-label="Document path (.md)" value="${escapeHTML(d.path||'')}" placeholder="guides/xxx.md"${dis}></div></div>
      <div class="kb-field"><label for="kbEdContent">Content</label><textarea id="kbEdContent" class="kb-input" name="content"${dis}>${escapeHTML(d.content||'')}</textarea></div>
      ${locked&&!d.reviewNote?'':`<div class="kb-field"><label for="kbEdNote">Note</label><input id="kbEdNote" class="kb-input" type="text" name="reviewNote" value="${escapeHTML(d.reviewNote||'')}" placeholder="Optional: rejection reason or revision notes"${dis}></div>`}
    </form>`;
  const foot=locked
    ?`<span class="kb-foot-note kb-ok">Written back${d.commit?` · commit <code>${escapeHTML(d.commit.slice(0,10))}</code>`:''}</span>`
    :isNew?'<button type="button" class="kb-btn primary" data-kb-act="create">Create</button>'
    :`<button type="button" class="kb-btn quiet" data-kb-act="delete">Delete</button><button type="button" class="kb-btn" data-kb-act="reject">Reject</button><button type="button" class="kb-btn" data-kb-act="save">Save</button><button type="button" class="kb-btn primary" data-kb-act="publish"${s.writeEnabled?'':` disabled title="${'Enable Write back after review under Connection first'}"`}>Write back</button>`;
  kbDrawerOpen(isNew?"New entry":(d.title||"Untitled"),sub,body,foot,opt);
  const form=$('#kbEditorForm');
  form.onsubmit=e=>e.preventDefault();
  const values=()=>({title:form.elements.title.value.trim(),source:form.elements.source.value,path:form.elements.path.value.trim(),content:form.elements.content.value,reviewNote:(form.elements.reviewNote?.value||'').trim()});
  $$('#kbDrawerFoot [data-kb-act]').forEach(b=>b.onclick=()=>kbEditorAction(b.dataset.kbAct,d,values));
}

async function kbEditorAction(act,d,values){
  const id=encodeURIComponent(d.id);
  const save=()=>api(`/api/knowledge/submissions/${id}`,{method:'PUT',body:JSON.stringify(values())});
  const buttons=$$('#kbDrawerFoot button');
  const states=buttons.map(b=>b.disabled);
  const busy=on=>buttons.forEach((b,i)=>b.disabled=on||states[i]);
  const done=async()=>{await kbRefresh();kbRender();kbDrawerClose()};
  if(act==='delete'&&!(await afConfirm({title:"Delete the distilled entry",message:"Delete this capture entry?",confirmText:"Delete",danger:true})))return;
  if(act==='publish'){
    const v=values();
    if(!v.source)return toast("Select a Knowledge source to write to");
    if(!/\.md$/i.test(v.path))return toast("Path must end with .md");
    if(!(await afConfirm({title:"Confirm write-back to the knowledge base?",message:`Source: ${v.source}\nPath: ${v.path}\n\nThis will commit to the knowledge base Git repository and trigger re-indexing.`,confirmText:"Write back",info:true})))return;
  }
  busy(true);
  try{
    if(act==='create'){
      const item=await api('/api/knowledge/submissions',{method:'POST',body:JSON.stringify({...values(),projectId:kbProjectId()})});
      toast("Capture entry created",'ok');
      await kbRefresh();kbRender();
      kb.draft=await api(`/api/knowledge/submissions/${encodeURIComponent(item.id)}`);
      kbRenderEditor({openerKey:`sub:${item.id}`});
      return;
    }
    if(act==='save'){kb.draft=await save();toast("Saved",'ok');await kbRefresh();kbRender();kbRenderEditor();return}
    if(act==='reject'){await save();await api(`/api/knowledge/submissions/${id}/reject`,{method:'POST',body:JSON.stringify({reviewNote:values().reviewNote})});toast("Rejected");await done();return}
    if(act==='delete'){await api(`/api/knowledge/submissions/${id}`,{method:'DELETE'});toast("Deleted");await done();return}
    if(act==='publish'){
      await save();
      const item=await api(`/api/knowledge/submissions/${id}/publish`,{method:'POST'});
      toast(`Written back to knowledge base · commit ${String(item.commit||'').slice(0,8)}`,'ok');
      await done();
    }
  }catch(err){
    toast(err.message,'err');
    await kbRefresh();kbRender();
    if(act==='publish'&&d.id&&kbDrawerIsOpen()){
      try{kb.draft=await api(`/api/knowledge/submissions/${id}`);kbRenderEditor();return}catch{}
    }
    busy(false);
  }
}

// ---------- Search ----------
function kbRenderSearch(body){
  const s=kb.settings||{};
  const q=kb.search;
  const allowed=(kb.sources||[]).filter(x=>x.allowed);
  if(q.sources.length&&!(q.sources.length===1&&allowed.some(x=>x.id===q.sources[0])))q.sources=[];
  const selected=q.sources[0]||'';
  const dis=s.ready?'':' disabled';
  body.innerHTML=kbPanel(`<form class="kb-search" id="kbSearchForm" role="search">${KB_SEARCH_ICON}<input type="search" name="q" aria-label="${'Search knowledge base'}" placeholder="${'Ask a question — results match what Agents see'}" autocomplete="off" value="${escapeHTML(q.query)}"${dis}><select name="source" aria-label="${'Limit source'}"${dis}><option value="">All sources</option>${allowed.map(x=>`<option value="${escapeHTML(x.id)}"${x.id===selected?' selected':''}>${escapeHTML(x.id)}</option>`).join('')}</select></form>`,`<div id="kbHits">${kbHitsHTML()}</div>`,{label:"Search",headCls:'kb-panel-search'});
  const form=$('#kbSearchForm');
  form.onsubmit=async e=>{
    e.preventDefault();
    q.query=form.elements.q.value.trim();
    if(q.query)return kbDoSearch();
    q.seq++;q.result=null;q.error='';q.loading=false;kbUpdateHits();
  };
  form.elements.source.onchange=()=>{
    const v=form.elements.source.value;q.sources=v?[v]:[];
    if(q.query&&(q.result||q.error))kbDoSearch();
  };
  kbBindHits();
}

function kbRecentHTML(){
  const list=(kb.usage?.activity||[]).slice(0,20);
  const head=kbCaption("Recent agent retrievals");
  if(!list.length)return head+'<div class="kb-line-note">No agent search history yet. Enable a role and run a flow to see queries here</div>';
  return head+list.map((x,i)=>{
    const value=x.ok?kbValue(x.tool==='kb_search'?`${Number(x.hits)||0} hits`:"Success"):kbBadge("Failed",'err',x.error||'');
    const desc=[kbAgentName(x.agentId),x.tool&&x.tool!=='kb_search'?x.tool:'',relativeTime(x.at)].filter(Boolean).join(' · ');
    return kbRow(kbText(escapeHTML(x.query||x.tool||'-'),escapeHTML(desc)),value,x.query?{go:true,attrs:`data-kb-key="recent:${i}" data-kb-recent="${i}"`}:{});
  }).join('');
}

function kbHitsHTML(){
  const q=kb.search;
  if(!kb.settings?.ready)return '<div class="kb-empty">Knowledge base is not enabled. Finish configuration under Connections first</div>';
  if(q.loading)return '<div class="kb-empty">Searching…</div>';
  if(q.error)return `<div class="kb-empty">Search failed: ${escapeHTML(q.error)}</div>`;
  if(!q.result)return kbRecentHTML();
  const r=q.result.result||{};
  const hits=r.results||[];
  const head=kbCaption(`${hits.length} results · ${Number(q.result.latencyMs)||0}ms${r.degraded?` · <span class="kb-warn" title="${escapeHTML(r.degrade_reason||'')}">Semantic search fell back to lexical search</span>`:''}`);
  if(!hits.length)return head+'<div class="kb-empty">No matches found; try different keywords</div>';
  return head+hits.map((h,i)=>kbRow(`<div class="kb-row-title">${escapeHTML(h.title||h.path)}${h.heading?` <span class="kb-count">· ${escapeHTML(h.heading)}</span>`:''}</div><div class="kb-row-desc">${escapeHTML(h.snippet||'')}</div><cite>${escapeHTML(h.citation||`${h.source}:${h.path}#L${h.start_line}`)}</cite>`,'',{go:true,cls:'kb-hit',attrs:`data-kb-key="hit:${i}" data-kb-hit="${i}"`})).join('');
}

function kbUpdateHits(){const hits=$('#kbHits');if(hits){hits.innerHTML=kbHitsHTML();kbBindHits()}}

function kbBindHits(){
  $$('#kbHits [data-kb-hit]').forEach(el=>el.onclick=()=>kbOpenDocument(kb.search.result?.result?.results?.[Number(el.dataset.kbHit)]));
  const recent=(kb.usage?.activity||[]).slice(0,20);
  $$('#kbHits [data-kb-recent]').forEach(el=>el.onclick=()=>{
    const query=recent[Number(el.dataset.kbRecent)]?.query;
    if(!query)return;
    kb.search.query=query;
    const input=$('#kbSearchForm')?.elements.q;if(input)input.value=query;
    kbDoSearch();
  });
}

async function kbDoSearch(){
  const q=kb.search;
  const seq=++q.seq;
  q.loading=true;q.error='';kbUpdateHits();
  try{
    const result=await api('/api/knowledge/search',{method:'POST',body:JSON.stringify({query:q.query,projectId:kbProjectId(),sources:q.sources})});
    if(seq!==q.seq)return;
    q.result=result;
  }catch(err){
    if(seq!==q.seq)return;
    q.error=err.message;q.result=null;
  }
  q.loading=false;
  kbUpdateHits();
}

async function kbOpenDocument(hit){
  if(!hit)return;
  const seq=kbDrawerOpen(hit.title||hit.path,`<span class="mono">${escapeHTML(hit.citation||`${hit.source}:${hit.path}`)}</span>`,'<div class="kb-empty">Loading document…</div>');
  try{
    const doc=await api(`/api/knowledge/document?source=${encodeURIComponent(hit.source)}&path=${encodeURIComponent(hit.path)}&projectId=${encodeURIComponent(kbProjectId())}`);
    if(seq!==kb.drawer.seq)return;
    const host=$('#kbDrawerBody');
    host.innerHTML=`<div class="kb-doc">${(doc.lines||[]).map(l=>`<div class="${l.number>=hit.start_line&&l.number<=hit.end_line?'hl':''}"${l.number===hit.start_line?' id="kbDocAnchor"':''}><span>${l.number}</span><code>${escapeHTML(l.text)}</code></div>`).join('')}</div>`;
    const anchor=$('#kbDocAnchor');
    if(anchor)host.scrollTop+=anchor.getBoundingClientRect().top-host.getBoundingClientRect().top-(host.clientHeight-anchor.offsetHeight)/2;
  }catch(err){if(seq===kb.drawer.seq)$('#kbDrawerBody').innerHTML=`<div class="kb-empty">Failed to read document: ${escapeHTML(err.message)}</div>`}
}

// ---------- Global interactions ----------
document.addEventListener('click',e=>{
  if(e.target.closest('#kbDrawerClose')||e.target.id==='kbScrim')return kbDrawerClose();
  const run=e.target.closest('#kbDrawer [data-kb-run]');
  if(run){e.preventDefault();const id=run.dataset.kbRun;kbDrawerClose();switchView('runs');showRunDetail(id)}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&kbDrawerIsOpen()){e.preventDefault();kbDrawerClose();return}
  if((e.key==='Enter'||e.key===' ')&&e.target.classList?.contains('kb-go')){e.preventDefault();e.target.click()}
});
(()=>{
  const view=document.getElementById('knowledgeView');
  if(view)new MutationObserver(()=>{if(!view.classList.contains('active'))kbDrawerClose()}).observe(view,{attributes:true,attributeFilter:['class']});
})();
