// RSI Workbench: issue list and detail pages; proposals, assets, and samples reuse kb-* panels and drawers.
// Depends on shared state, API, and components from app.js and knowledge.js.
const evo={tab:'issues',projectId:null,overview:null,findings:null,samples:null,error:'',seq:0,poll:0,busy:new Set(),drawerProposal:null,stage:'',filter:{kind:'',q:'',status:'open',sort:'value',days:''},changes:{q:'',status:'all',page:0},list:evoInitialTaskList(),groups:{},modal:null,page:0,selected:new Set(),diagnosing:false,composing:false,lastCheck:null,checkError:''};

function evoInitialTaskList(){return {section:'tasks',status:'all',sop:'',q:'',sort:'impact',page:0}}

const EVO_LEVELS=[[0,"L0 off","No diagnosis, no proposals"],[1,"L1 report only","Diagnose issues only, no revisions"],[2,"L2 proposal replay","Generate revisions with replay verification; trial, publish and rollback all require human confirmation"],[3,"L3 automatic","Auto-trial after replay passes, auto-publish after trial passes, auto-rollback if quality drops after publish"]];
const EVO_PROPOSAL_STATUS={drafting:["Generating",'warn'],validating:["Replaying",'warn'],pending:["Needs review",'ok'],canary:["Trialing",'warn'],released:["Published",'ok'],rejected:["Rejected",''],failed:["Not passed",'err'],rolled_back:["Rolled back",'']};
const EVO_CANARY_STATUS={running:["Trialing",'warn'],passed:["Trial passed",'ok'],failed:["Trial failed",'err'],aborted:["Stopped",''],promoted:["Fully rolled out",'ok']};
const EVO_WATCH_STATUS={watching:["Observing",'warn'],healthy:["Performing normally",'ok'],degraded:["Regression",'err'],rolled_back:["Rolled back",''],ended:["Observation ended",'']};
const EVO_CANARY_PERCENTS=[10,25,50];
const EVO_CANARY_MIN_RUNS=[5,10,20];
const EVO_GROUPS={diagnosis:["Diagnostic samples","Failed runs the improver has seen"],holdout:["Held-out samples","Failed runs the improver has not seen"],regression:["Regression sample","A recent successful run"],pinned:["Pinned samples","Runs pinned manually"]};
const EVO_OUTCOMES={fixed:["Fixed",'ok'],regressed:["Regression",'err'],unchanged:["No change",''],changed:["Conclusion changed",'info'],blocked:["Blocking",'warn']};
const EVO_SIGNALS={node_failed:"Step failed",rework:"Send back for rework",eval_low:"Low eval score",sop_detection:"LOOP auto-detection",user_feedback:"User feedback"};
const EVO_VERDICTS={fix:["Needs fix",'err'],watch:["Observing",'warn'],noise:["Possibly intermittent",'']};
const EVO_SNOOZE_DAYS=7;
const EVO_SOURCES={baseline:"Baseline",manual:"Manual edit",chatbot:'Chatbot edit',evolution:"Evolution release",rollback:"Rollback"};
const EVO_KINDS={agent:"Roles",rule:"Rules"};
const EVO_SCORES=["Failed","Success after rework","First-pass success"];
const EVO_POLL_MS=15000;

function evoProjectId(){return state.projectFilter||''}
function evoActive(){return !!$('#evolutionView')?.classList.contains('active')}
function evoKindLabel(kind){return EVO_KINDS[kind]||kind||'-'}
// Catalog rules only. A custom role or rule that uses the same name keeps that name.
function evoProductName(name, kind, id){
  if(kind==='rule'&&id==='public-engineering'&&name==='\u5de5\u7a0b\u4e0e\u9a8c\u8bc1\u7ea6\u675f')return 'Engineering and verification rules';
  if(kind==='rule'&&id==='public-product-documents'&&name==='\u4ea7\u54c1\u6587\u6863\u4e0e\u9a8c\u6536\u7ea6\u675f')return 'Product documentation and acceptance rules';
  return name||'';
}
function evoStatusBadge(map,key){const [label,tone]=map[key]||[key||'-',''];return kbBadge(escapeHTML(label),tone)}
function evoLevelOf(kind,id){
  const h=(evo.overview?.health||[]).find(x=>x.assetKind===kind&&x.assetId===id);
  if(h)return Math.min(h.level,h.readOnlyReason?1:evo.overview?.autoEnabled?3:2);
  const p=(evo.overview?.policies||[]).find(x=>x.assetKind===kind&&x.assetId===id);
  return Math.min(p?p.level:2,evo.overview?.autoEnabled?3:2);
}
function evoScoreLabel(score){return score>=0&&score<EVO_SCORES.length?EVO_SCORES[score]:"In progress"}
function evoResultText(text){return String(text||'').replaceAll("Fixed","Fixed")}
function evoRunLink(id,label){return id?`<a href="#" class="evo-run-link mono" data-kb-run="${escapeHTML(id)}" title="${escapeHTML(id)}">${escapeHTML(label||id.slice(-12))}</a>`:'—'}
function evoAssetKey(kind,id){return `${kind}:${id}`}
function evoTime(t){return t&&!String(t).startsWith('0001')?t:''}
function evoVerdict(f){return f.triage?.verdict||'watch'}
function evoSnoozed(f){const t=evoTime(f.snoozedUntil);return !!t&&new Date(t).getTime()>Date.now()}
function evoNum(n,d=1){const v=Number(n)||0;return Number.isInteger(v)?String(v):v.toFixed(d)}
// Needs your decision: replay passed awaiting confirmation, trial passed awaiting full rollout, post-release degraded awaiting rollback.
function evoProposalBuckets(){
  const o=evo.overview||{},trial=o.trial||[];
  const decide=[...(o.pending||[]),...trial.filter(p=>(p.status==='canary'&&p.canary?.status==='passed')||p.watch?.status==='degraded')];
  const ids=new Set(decide.map(p=>p.id));
  return {decide,running:[...(o.validating||[]),...trial.filter(p=>!ids.has(p.id))],recent:o.recent||[]};
}
function evoGroupOpen(key,fallback){return Object.prototype.hasOwnProperty.call(evo.groups,key)?evo.groups[key]:fallback}

// Interval bar: plots posterior 90% CI, point estimate, and project average on the same scale.
function evoRateBar(t,big=false){
  const scale=Math.min(1,Math.max(0.2,(t.rateHigh||0)*1.25,(t.baselineRate||0)*2));
  const at=v=>Math.max(0,Math.min(100,(Number(v)||0)/scale*100));
  const lo=at(t.rateLow),hi=at(t.rateHigh);
  const label=`Est. issue rate ${evoPct(t.rate)}, 90% CI ${evoPct(t.rateLow)}–${evoPct(t.rateHigh)}, project avg ${evoPct(t.baselineRate)}`;
  return `<div class="evo-ci v-${escapeHTML(t.verdict||'watch')}${big?' big':''}" role="img" aria-label="${escapeHTML(label)}" title="${escapeHTML(label)}"><span class="evo-ci-range" style="left:${lo.toFixed(1)}%;width:${Math.max(1,hi-lo).toFixed(1)}%"></span><span class="evo-ci-base" style="left:${at(t.baselineRate).toFixed(1)}%"></span><span class="evo-ci-dot" style="left:${at(t.rate).toFixed(1)}%"></span>${big?`<span class="evo-ci-tick start" style="left:0">0</span><span class="evo-ci-tick end" style="left:100%">${evoPct(scale)}</span>`:''}</div>`;
}
// Trend: daily problem runs, with today on the far right.
function evoSpark(trend,big=false){
  const t=(trend||[]).map(Number);if(!t.length)return '';
  const max=Math.max(1,...t),w=big?10:4,g=big?3:2,h=big?40:20,W=t.length*(w+g)-g;
  const bars=t.map((v,i)=>{const bh=v>0?Math.max(2,v/max*h):1;return `<rect x="${i*(w+g)}" y="${(h-bh).toFixed(1)}" width="${w}" height="${bh.toFixed(1)}" rx="1"${v>0?' class="on"':''}/>`}).join('');
  return `<svg class="evo-spark${big?' big':''}" viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" role="img" aria-label="${escapeHTML(`Daily problem runs over the last ${t.length} days: ${t.map(v=>evoNum(v)).join(', ')}`)}">${bars}</svg>`;
}

// ---------- Line-level diff: LCS, falling back to set diff for very large bodies ----------
function evoLineDiff(oldText,newText){
  const a=oldText?String(oldText).split('\n'):[],b=newText?String(newText).split('\n'):[];
  if(a.length*b.length>2500000){
    const as=new Set(a),bs=new Set(b);
    return [...a.filter(l=>!bs.has(l)).map(l=>['del',l]),...b.filter(l=>!as.has(l)).map(l=>['add',l])];
  }
  const n=a.length,m=b.length,dp=Array.from({length:n+1},()=>new Uint32Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const out=[];let i=0,j=0;
  while(i<n&&j<m){if(a[i]===b[j]){out.push(['ctx',a[i]]);i++;j++}else if(dp[i+1][j]>=dp[i][j+1])out.push(['del',a[i++]]);else out.push(['add',b[j++]])}
  while(i<n)out.push(['del',a[i++]]);while(j<m)out.push(['add',b[j++]]);
  return out;
}
// Inline highlight: when a block of deleted lines is followed by added lines, run a word-level (character-level for CJK) LCS
// to mark only the changed spans; skip if similarity is too low (essentially a rewrite) and keep whole-line coloring.
function evoTokens(s){return String(s).match(/[\u3400-\u9fff\uf900-\ufaff]|[A-Za-z0-9_.\-/]+|\s+|[^\sA-Za-z0-9_\u3400-\u9fff\uf900-\ufaff]/gu)||[]}
function evoWordDiff(delLines,addLines){
  const NL='\u0000';
  const join=lines=>lines.flatMap((l,i)=>i?[NL,...evoTokens(l)]:evoTokens(l));
  const a=join(delLines),b=join(addLines),n=a.length,m=b.length;
  if(!n||!m||n*m>1500000)return null;
  const dp=Array.from({length:n+1},()=>new Uint32Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const ops=[];let i=0,j=0;
  while(i<n&&j<m){if(a[i]===b[j]){ops.push(['eq',a[i]]);i++;j++}else if(dp[i+1][j]>=dp[i][j+1])ops.push(['del',a[i++]]);else ops.push(['add',b[j++]])}
  while(i<n)ops.push(['del',a[i++]]);while(j<m)ops.push(['add',b[j++]]);
  const len=k=>ops.filter(([o,t])=>o===k&&t!==NL&&t.trim()).reduce((s,[,t])=>s+t.length,0);
  const same=len('eq');
  if(same<0.3*Math.max(same+len('del'),same+len('add')))return null;
  const del=[''],add=[''];
  for(const [o,t] of ops){
    if(t===NL){if(o!=='add')del.push('');if(o!=='del')add.push('');continue}
    const h=escapeHTML(t);
    if(o==='eq'){del[del.length-1]+=h;add[add.length-1]+=h}
    else if(o==='del')del[del.length-1]+=`<del class="evo-w">${h}</del>`;
    else add[add.length-1]+=`<ins class="evo-w">${h}</ins>`;
  }
  return del.length===delLines.length&&add.length===addLines.length?{del,add}:null;
}
function evoDiffStats(oldText,newText){
  const lines=evoLineDiff(oldText,newText);
  return {add:lines.filter(([k,l])=>k==='add'&&l.trim()).length,del:lines.filter(([k,l])=>k==='del'&&l.trim()).length};
}
function evoDiffHTML(oldText,newText,fullContext=false,compact=false,changesOnly=false,lineLabels=null){
  const lines=evoLineDiff(oldText,newText);
  if(!lines.some(([k])=>k!=='ctx')){
    const message=String(oldText||'')===String(newText||'')?"No difference from the current body":"Only line order or repetition changed; switch to side-by-side compare to see the full body";
    return `<div class="kb-line-note">${message}</div>`;
  }
  const approximate=lineLabels&&String(oldText||'').split('\n').length*String(newText||'').split('\n').length>2500000;
  const numbered=lineLabels&&!approximate;
  const html=lines.map(([,l])=>escapeHTML(l)),inline=new Set();
  for(let i=0;i<lines.length;){
    if(lines[i][0]!=='del'){i++;continue}
    let d=i;while(d<lines.length&&lines[d][0]==='del')d++;
    let e=d;while(e<lines.length&&lines[e][0]==='add')e++;
    if(e>d){
      const w=evoWordDiff(lines.slice(i,d).map(x=>x[1]),lines.slice(d,e).map(x=>x[1]));
      if(w){w.del.forEach((h,k)=>{html[i+k]=h;inline.add(i+k)});w.add.forEach((h,k)=>{html[d+k]=h;inline.add(d+k)})}
    }
    i=e;
  }
  const keep=new Set();
  lines.forEach(([k],i)=>{if(k!=='ctx')for(let d=-2;d<=2;d++)keep.add(i+d)});
  const out=[];let skipped=0,hiddenChanges=0,blockKind='',blockCount=0,oldLine=0,newLine=0;
  const flush=()=>{if(skipped){if(!changesOnly)out.push(`<div class="evo-diff-skip">${`… ${skipped} unchanged lines`}</div>`);skipped=0}};
  const flushChanges=()=>{if(hiddenChanges){out.push(`<div class="evo-diff-skip">${`… ${hiddenChanges} more changed lines`}</div>`);hiddenChanges=0}};
  lines.forEach(([k],i)=>{
    const before=k==='add'?'':++oldLine,after=k==='del'?'':++newLine;
    if(k!==blockKind){flushChanges();blockKind=k;blockCount=0}
    if(compact&&k!=='ctx'&&++blockCount>3){hiddenChanges++;return}
    if(!fullContext&&k==='ctx'&&(changesOnly||!keep.has(i))){skipped++;return}
    flush();
    const numbers=numbered?`<span class="evo-diff-number">${before}</span><span class="evo-diff-number">${after}</span>`:'';
    const sign=k==='add'?'+':k==='del'?'−':' ';
    out.push(`<div class="evo-diff-line ${k}${inline.has(i)?' w':''}">${numbers}<span class="evo-diff-sign" aria-hidden="true">${sign}</span><code>${html[i]||' '}</code></div>`);
  });
  flushChanges();flush();
  const header=numbered?`<div class="evo-diff-line evo-diff-heading"><span class="evo-diff-number">${escapeHTML(lineLabels[0])}</span><span class="evo-diff-number">${escapeHTML(lineLabels[1])}</span><span class="evo-diff-heading-label">Content</span></div>`:'';
  const note=lineLabels&&approximate?'<p class="kb-line-note">The body is large; only lines unique to each version are shown. Switch to side-by-side compare to view the full text.</p>':'';
  return `${note}<div class="evo-diff${numbered?' evo-diff-numbered':''}" role="group" aria-label="Content diff">${header}${out.join('')}</div>`;
}

// ---------- Entry & data ----------
async function renderEvolutionView(){
  const root=$('#evolutionBody');
  if(!root)return;
  if(evo.projectId!==null&&evo.projectId!==evoProjectId()){evoDispose();evo.overview=null;evo.findings=null;evo.samples=null;evo.list=evoInitialTaskList();evo.lastCheck=null;evo.checkError='';evo.tab='issues';if(evoActive())history.replaceState(null,'','#/evolution')}
  evo.projectId=evoProjectId();
  if(!evo.projectId){evo.overview=null;evoRenderOverviewHeader();root.innerHTML='<div class="kb-empty">Select a project at the top first</div>';return}
  if(!evo.overview&&!evo.modal)root.innerHTML=`<div class="kb-empty">${'Loading evolution overview…'}</div>`;
  await evoRefresh();
  if(evoActive()){evoRender();evoApplyRoute()}
}

async function evoRefresh(){
  const pid=evo.projectId,seq=++evo.seq,q=encodeURIComponent(pid);
  try{
    const [overview,samples,findings]=await Promise.all([
      api(`/api/evolution/overview?projectId=${q}`,{silent:true}),
      api(`/api/evolution/samples?projectId=${q}`,{silent:true}).catch(()=>[]),
      api(`/api/evolution/findings?projectId=${q}`,{silent:true}),
    ]);
    if(seq!==evo.seq||pid!==evoProjectId())return;
    evo.overview=overview;evo.findings=findings||[];evo.samples=samples||[];evo.error='';
  }catch(err){if(seq===evo.seq){evo.error=err.message;evo.overview=null;evo.findings=null}}
}

function evoPollInteractionPaused(){
  if(evo.composing||$('#evoSopPrefDialog')?.open||$('#evoBudgetDialog')?.open||$('#evoSopAssertDialog')?.open)return true;
  const active=document.activeElement;
  return !!active?.matches?.('#evolutionView input[type="search"], #evolutionView [data-evo-sop-search], #evolutionView [data-evo-search], #evolutionView [data-evo-task-search], #evolutionView [data-evo-change-search]');
}
function evoSchedulePoll(){
  clearTimeout(evo.poll);
  const detect=(evo.overview?.sopDetection?.enabled||(evo.overview?.sops||[]).some(s=>s.enabled))&&!evo.modal&&!['assets','samples'].includes(evo.tab);
  if(!evoActive()||!((evo.overview?.validating||[]).length||(evo.overview?.trial||[]).length||detect))return;
  evo.poll=setTimeout(async()=>{
    if(!evoActive()||document.hidden||evoPollInteractionPaused())return evoSchedulePoll();
    await evoRefresh();
    if(!evoActive()||evoPollInteractionPaused())return evoSchedulePoll();
    if(typeof evoSOPState!=='undefined'&&evoSOPState.view){
      await evoSOPLoadDetail(evoSOPState.view);
      evoSchedulePoll();
      return;
    }
    if(typeof evoSOPIsEnabledView==='function'&&evoSOPIsEnabledView()&&$('#evoSopListHost')&&!evo.modal&&!['assets','samples'].includes(evo.tab)){
      evoSOPUpdateList();
      evoSchedulePoll();
      return;
    }
    evoRender();
  },EVO_POLL_MS);
}

function evoIcon(name){
  const paths={issue:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',proposal:'<path d="m12 3 10 18H2zM12 9v5M12 17v1"/>',check:'<circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/>',spark:'<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z"/>',layers:'<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',chart:'<path d="M4 20v-6h3v6zM10 20V9h3v11zM16 20V4h3v16z"/>',user:'<circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0 1 16 0z"/>',play:'<path d="m7 4 14 8-14 8z"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/>',chevron:'<path d="m9 5 7 7-7 7"/>'};
  return `<svg class="evo-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.issue}</svg>`;
}
function evoOverviewTrend(rows,now=new Date()){
  const today=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())),runs=Array.from({length:7},()=>new Set());
  let recorded=false;
  for(const {c} of rows)for(const o of c.occurrences||[]){
    const t=Date.parse(evoTime(o.createdAt));if(!Number.isFinite(t)||!o.runId)continue;
    recorded=true;
    const at=new Date(t),day=Date.UTC(at.getUTCFullYear(),at.getUTCMonth(),at.getUTCDate()),ago=Math.round((today-day)/86400000);
    if(ago>=0&&ago<7)runs[6-ago].add(o.runId);
  }
  const points=runs.map((r,i)=>({label:new Date(+today-(6-i)*86400000).toISOString().slice(5,10),value:r.size}));
  return {recorded,points};
}
function evoTrendHTML(rows){
  const {recorded,points}=evoOverviewTrend(rows),max=Math.max(1,...points.map(p=>p.value));
  const coords=points.map((p,i)=>[12+i*42,54-p.value/max*40]);
  const line=coords.map(([x,y],i)=>`${i?'L':'M'}${x},${y}`).join(' ');
  return `<section class="evo-overview-trend" aria-label="7-day issue trend"><h3>7-day issue trend <span title="Deduplicated by UTC date across loaded diagnostic runs; not the number of diagnostic checks">ⓘ</span></h3>${recorded?`<svg viewBox="0 0 276 66" role="img" aria-label="${escapeHTML(points.map(p=>`${p.label}: ${p.value} runs`).join(', '))}"><defs><linearGradient id="evoTrendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity=".18"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${line} L264,62 L12,62 Z" fill="url(#evoTrendFill)"/><path d="${line}" fill="none" stroke="currentColor" stroke-width="2"/>${coords.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="2.4"><title>${points[i].label}: ${points[i].value} runs</title></circle>`).join('')}</svg>`:'<div class="evo-trend-empty">No trend data yet · generated after re-diagnosis</div>'}<div class="evo-trend-dates">${points.map(p=>`<span>${p.label}</span>`).join('')}</div></section>`;
}
function evoAllProposals(){
  const {decide,running,recent}=evoProposalBuckets();
  return [...new Map([...recent,...running,...decide].filter(p=>p.id).map(p=>[p.id,p])).values()].sort((a,b)=>(Date.parse(b.updatedAt||b.createdAt)||0)-(Date.parse(a.updatedAt||a.createdAt)||0));
}
function evoFindingProposal(f){return evoAllProposals().find(p=>f.proposalId?p.id===f.proposalId:p.findingId===f.id)}
function evoChangeState(p){
  if(!p)return {label:"Revision status pending",tone:'',note:"Open details to see related revisions"};
  if(p.status==='rolled_back'||p.watch?.status==='rolled_back')return {label:"Rolled back",tone:'',note:"This revision was withdrawn and does not reflect the current body"};
  if(p.status==='released')return {label:p.releasedVersion?`Published v${p.releasedVersion}`:"Published",tone:p.watch?.status==='degraded'?'err':'ok',note:p.watch?.status==='degraded'?"Performance degraded after publish; review recommended":p.watch?.status==='watching'?"Observing subsequent runs":"Check the version to see whether it still applies"};
  if(p.status==='canary')return {label:p.canary?.status==='passed'?"Trial passed · Pending full rollout":"In small-scale trial",tone:'warn',note:`${p.canary?.percent||'?'}% of new runs use the draft; not yet full rollout`};
  if(p.status==='pending')return {label:"Awaiting your confirmation",tone:'warn',note:"Revision unpublished; review the changes and verification first"};
  if(p.status==='validating')return {label:"Verifying",tone:'info',note:`Replay runs ${p.summary?.finished||0}/${p.summary?.total||0} · not published`};
  if(p.status==='drafting')return {label:"Generating revision",tone:'info',note:"Rewriting the body; not yet published"};
  if(p.status==='failed')return {label:"Not passed",tone:'err',note:p.error||p.summary?.verdict||"Revision unpublished; check the reason"};
  if(p.status==='rejected')return {label:"Not adopted",tone:'',note:p.canary?"Trial terminated; not fully rolled out":"Revision canceled or rejected; not published"};
  return {label:"Status pending confirmation",tone:'',note:"Open details to see the handling record"};
}
function evoChangeBadge(p){const s=evoChangeState(p);return kbBadge(s.label,s.tone)}
function evoRenderOverviewHeader(){
  const inSopDetail=typeof evoSOPState!=='undefined'&&!!evoSOPState.view;
  const show=!evo.modal&&!inSopDetail;
  const head=$('#evoPageHead');
  if(head){
    head.hidden=!show;
    const isSopWorkbench=Array.isArray(evo.overview?.sops);
    const settingsBtn=head.querySelector('[data-evo-tab="assets"]');
    const diagnoseBtn=head.querySelector('#evoDiagnose');
    if(settingsBtn)settingsBtn.hidden=evo.overview==null;
    if(diagnoseBtn)diagnoseBtn.hidden=isSopWorkbench||evo.overview==null;
  }
  const host=$('#evoMetrics');if(!host)return;
  const sopHome=typeof evoSOPIsEnabledView==='function'&&evoSOPIsEnabledView();
  host.hidden=!show||sopHome;
  host.innerHTML=show&&!sopHome&&evo.overview&&!['assets','samples'].includes(evo.tab)?evoHomeSummaryHTML():'';
  window.AgentFlowHarnessIcons?.hydrate(host);
}
function evoRecentChangeHTML(){
  const p=evoAllProposals().filter(p=>p.status==='released').sort((a,b)=>(Date.parse(b.decidedAt)||0)-(Date.parse(a.decidedAt)||0))[0];
  if(!p)return '';
  return `<section class="evo-recent-change">${evoIcon('check')}<div><strong>Recently published</strong> · ${escapeHTML(evoProductName(p.assetName||p.assetId,p.assetKind,p.assetId))} ${p.releasedVersion?`<span class="mono">v${p.releasedVersion}</span>`:''}<p>${escapeHTML(p.title||"Body revision")} · ${escapeHTML(evoChangeState(p).note)}</p></div><button type="button" class="kb-btn quiet" data-evo-proposal="${escapeHTML(p.id)}">View changes ${evoIcon('chevron')}</button></section>`;
}

function evoRender(){
  const root=$('#evolutionBody');if(!root)return;
  evoRenderOverviewHeader();
  evoSchedulePoll();
  if(typeof evoSOPState!=='undefined'&&evoSOPState.view){
    evoSOPRenderDetail();
    return;
  }
  if(evo.modal){
    const m=evo.modal;
    $('#evoDetailStatus').innerHTML=evoReadErrorHTML();
    if(m.row)m.row=evoIssueRows().find(r=>evoIssueKey(r)===evoIssueKey(m.row))||m.row;
    if(!m.proposalId&&m.row)m.proposalId=m.row.f.proposalId||evoFindingProposal(m.row.f)?.id||'';
    if(m.proposalId)return evoLoadDetailProposal(m);
    if(m.row){evoDetailLayout(m);if(m.data)evoRenderFindingRuns()}
    return;
  }
  if(evo.error){root.innerHTML=evoReadErrorHTML();return}
  if(!evo.overview)return;
  const focused=document.activeElement?.closest?.('#evolutionBody')?document.activeElement.dataset.evoKey:'';
  if(['assets','samples'].includes(evo.tab)){
    const tabs=[['assets',"Roles & rules"],['samples',"Fixed validation samples"]];
    const showLegacyDetect=!Array.isArray(evo.overview?.sops)||!!evo.overview?.sopDetection?.enabled;
    root.innerHTML=`<button type="button" class="evo-back" data-evo-list-back>‹ RSI Workbench</button><h2 class="evo-settings-title">Evolution settings</h2>${showLegacyDetect?evoSOPDetectionHTML():''}<div class="evo-tabs" role="tablist" aria-label="Evolution settings">${tabs.map(([k,t])=>`<button type="button" role="tab" id="evoTab-${k}" data-evo-tab="${k}" data-evo-key="tab:${k}" aria-selected="${evo.tab===k}" tabindex="${evo.tab===k?0:-1}" aria-controls="evoPane" class="${evo.tab===k?'active':''}">${t}</button>`).join('')}</div><div id="evoPane" role="tabpanel" aria-labelledby="evoTab-${evo.tab}">${evo.tab==='assets'?evoAssetsHTML():evoSamplesHTML()}</div>`;
    if(showLegacyDetect)evoBindSOPDetection(root.querySelector('#evoSOPDetection'));
  }else{
    root.innerHTML=evoUnifiedListHTML();
  }
  evoHomeSyncChecking();
  window.AgentFlowHarnessIcons?.hydrate(root);
  if(focused)root.querySelector(`[data-evo-key="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
}
function evoUnifiedRows(){return evoAssetGroups()}
function evoListCategory({r,p,history,issues,queue,conflict}){
  if(conflict)return 'todo';
  if(queue?.length&&!evoOccupiesAsset(p))return 'todo';
  if(issues?.some(issue=>issue.f.status==='open'&&!issue.f.proposalId)&&!evoOccupiesAsset(p))return 'todo';
  if(history)return 'done';
  if(r&&evoIssueState(r.f)==='done'&&!p)return 'done';
  if(p?.status==='released')return p.watch?.status==='degraded'?'todo':p.watch?.status==='watching'?'doing':'done';
  if(p&&['drafting','validating'].includes(p.status))return 'doing';
  if(p?.status==='canary')return p.canary?.status==='passed'?'todo':'doing';
  if(p&&['rejected','rolled_back'].includes(p.status)&&!(r?.f.status==='open'&&!r.f.proposalId))return 'done';
  return 'todo';
}
function evoListState({r,p,queue}){
  if(p){
    const s=evoChangeState(p);
    if(p.status==='canary'&&p.canary?.status!=='passed'){
      const c=p.canary,have=Math.min(c?.canary?.runs||0,c?.control?.runs||0);
      return {...s,label:c?.minRuns?`Canary ${have}/${c.minRuns}`:"Trialing"};
    }
    return s;
  }
  if(queue?.length&&!evoOccupiesAsset(p))return {label:"Waiting to start the next item",tone:'warn'};
  const f=r?.f;if(!f)return {label:"Waiting",tone:''};
  if(evoIssueState(f)!=='done'&&!evoSnoozed(f)&&evoHasUserFeedback(f))return {label:"Pending feedback",tone:'warn'};
  return {label:evoIssueState(f)==='done'?"Archived":evoSnoozed(f)?"Deferred":!f.triage?"Needs recheck":evoVerdict(f)==='fix'?"Revision pending":"Observing",tone:evoVerdict(f)==='fix'?'warn':''};
}
function evoHasUserFeedback(f){return [...(f?.signals||[]),...(f?.clusters||[])].some(s=>s.kind==='user_feedback')}
function evoListEffect(p){
  const w=p?.watch,c=p?.canary;
  const comparison=w?[w.baseline,w.current,"First-pass success rate before vs after publish"]:c?[c.control,c.canary,"Trial first-pass success rate"]:null;
  if(comparison&&comparison[0]?.runs>0&&comparison[1]?.runs>0){
    const [before,after,label]=comparison,a=before.clean/before.runs,b=after.clean/after.runs;
    if(Number.isFinite(a)&&Number.isFinite(b))return `<span title="${label}">${evoPct(a)} → <b class="${b>a?'evo-good':b<a?'evo-bad':''}">${evoPct(b)}</b><small>${w?"Before release → After release":"Current → Revision"} · first-pass success</small></span>`;
  }
  const s=p?.summary;if(!s?.finished)return '<span class="evo-muted">—</span>';
  return `<span title="Historical verification results for this revision; does not mean all issues of this type are fixed">${s.fixed?`<b class="evo-good">${s.fixed}</b> fixed`:''}${s.regressed?`${s.fixed?' · ':''}<b class="evo-bad">${s.regressed}</b> regressed`:''}${!s.fixed&&!s.regressed?(s.changed?`${s.changed} changed`:`${s.unchanged||0} unchanged`):''}</span>`;
}
function evoListProgress(row){
  const {r,p}=row,s=evoListState(row),w=p?.watch,c=p?.canary;
  let label=s.label,note=s.note||'';
  if(row.queue?.length&&!evoOccupiesAsset(p))return {label:"Waiting to start the next item",note:`${row.queue.length} queued · generated from the latest version when started`,tone:'warn'};
  if(p?.status==='released'&&w){
    label=`Published${p.releasedVersion?` v${p.releasedVersion}`:''} · ${EVO_WATCH_STATUS[w.status]?.[0]||'Status pending'}`;
    note=`New version ${w.current?.runs||0}/${w.minRuns||5} runs${w.status==='watching'&&!(w.current?.runs>0)?' · waiting for new runs':''}`;
  }else if(p?.status==='canary'&&c){
    label=c.status==='passed'?"Trial passed · Pending full rollout":EVO_CANARY_STATUS[c.status]?.[0]||"Trial status pending confirmation";
    note=`Canary ${c.canary?.runs||0}/${c.minRuns||5} · Current ${c.control?.runs||0}/${c.minRuns||5} runs`;
  }else if(p?.status==='pending'){
    const v=p.summary;
    note=v?.regressed>0?`Replay found ${v.regressed} regressions · review samples first`:v?.passed&&v.finished>0?`Replayed ${v.finished} · ${v.changed>0?`${v.changed} changed verdicts to review`:v.fixed>0?`${v.fixed} fixed`:'no regressions (not guaranteed fixed)'}`:"Waiting for a valid verification result";
  }else if(!p&&r){
    const f=r.f;
    note=evoIssueState(f)==='done'?"Historical issue record; not a verified fix":evoSnoozed(f)?"Deferred":evoHasUserFeedback(f)?"Human feedback; compare expected vs actual artifacts":!f.triage?"Run needs recheck":evoVerdict(f)==='fix'?"Review evidence, then generate a revision":evoVerdict(f)==='noise'?"Possibly intermittent; revision not recommended yet":"Insufficient evidence; more new runs needed";
  }
  return {label,note,tone:s.tone};
}
function evoListProblem(row){
  const {r,p,title}=row;
  if(!r)return {title:p.title||"Revision history",kind:"Revision records"};
  const raw=r.c.label||title,verification=String(raw).match(/^verification\s+(.+?)\s+command(?:\s|$)/i);
  const kind=r.c.kind||r.f.signals?.[0]?.kind;
  return {title:evoProblemText(raw),kind:verification?"Acceptance check failed":EVO_SIGNALS[kind]||(r.f.clusters?.length?"Issue clues":"Feedback / issue clues")};
}
function evoUnifiedListHTML(){return evoHomeHTML()}

// ---------- Issue queue: grouped by verdict, sorted by fix value within each group ----------
function evoGroupHTML(key,title,hint,count,open,body,opt={}){
  return `<section class="kb-panel evo-group g-${key}" aria-label="${escapeHTML(title)}"><button type="button" class="evo-group-head" data-evo-group="${key}" data-evo-key="group:${key}" aria-expanded="${open}"><span class="evo-group-caret" aria-hidden="true"></span><h3>${escapeHTML(title)}</h3><span class="kb-count">${count}</span><span class="evo-group-hint">${escapeHTML(hint)}</span>${opt.side||''}</button>${open?`<div class="evo-group-body">${body}</div>`:''}</section>`;
}
function evoProblemText(text){
  return String(text||'').split('\n').map(line=>{
    const match=line.match(/^(\s*(?:[·•-]\s*)?)verification\s+(.+?)\s+command(?:\s|$)/i);
    return match?`${match[1]}${match[2]} failed`:line;
  }).join('\n');
}
function evoIssueRows(){
  return (evo.findings||evo.overview?.findings||[]).flatMap(f=>{
    const clusters=f.clusters?.length?f.clusters:[{label:f.signals?.[0]?.detail||f.summary||f.title,count:f.signals?.length||0,runs:f.sampleRunIds?.length||0}];
    return clusters.map((c,i)=>({f,c,key:c.id||(f.clusters?.length?`legacy-${i}`:''),title:evoProblemText(c.label||f.title)}));
  });
}
function evoIssueState(f){
  if(f.status==='resolved'||f.status==='dismissed')return 'done';
  if(evoSnoozed(f))return 'snoozed';
  return evoVerdict(f)==='noise'?'noise':'open';
}
function evoFindingWorkflows(finding){
  const ids=new Set(finding?.workflowIds||[]);
  return (state.data?.workflows||[]).filter(w=>w.name&&ids.has(w.id));
}
function evoIssueKey(r){return `finding:${r.f.id}:${r.key}`}
function evoIssueDate(t){return evoTime(t)?relativeTime(t):'—'}
function evoIssueChange(f){
  const p=evoFindingProposal(f);
  if(p||f.proposalId)return {title:p?.title||"A related revision exists; view the body comparison",...evoChangeState(p)};
  if(evoIssueState(f)==='done')return {title:f.status==='dismissed'?"This issue group was ignored":"Issue archived; not a verified fix",label:"No related revision records",tone:'',note:f.closeNote||"Historical runs are viewable"};
  if(!f.triage)return {title:"Recheck the run first to complete the diagnostic evidence",label:"No revision yet",tone:'',note:"Old diagnostic data; revision content not inferred"};
  if(evoSnoozed(f))return {title:"Deferred; no revision proposal yet",label:"Deferred",tone:'',note:`Deferred until ${new Date(f.snoozedUntil).toLocaleDateString()}`};
  return {title:evoVerdict(f)==='fix'?"Generate a revision, then compare body and verification":"Observe more runs before deciding to change instructions",label:"No revisions yet",tone:'',note:evoVerdict(f)==='noise'?"Possibly intermittent; no immediate revision needed":"Issue clues are not confirmed root causes"};
}
function evoAssetLabel(p){return `<span class="evo-object-name">${evoIcon(p.assetKind==='rule'?'issue':'user')}${escapeHTML(evoProductName(p.assetName||p.assetId||"Unknown object",p.assetKind,p.assetId))}</span><small>${escapeHTML(evoKindLabel(p.assetKind))} · ${p.assetKind==='rule'?"Rule body":"Role instructions"}</small>`}
function evoIssueRow(r){
  const {f,c}=r,verdict=evoVerdict(f),key=evoIssueKey(r),change=evoIssueChange(f),p=evoFindingProposal(f);
  const priority=f.triage?({fix:"Suggested to handle first",watch:"Keep observing",noise:"Possibly intermittent"}[verdict]||"Pending judgment"):"Needs recheck";
  const open=`data-evo-open="${escapeHTML(f.id)}" data-cluster="${escapeHTML(r.key)}"`;
  return `<div class="evo-issue-row${evo.selected.has(key)?' selected':''}"><input type="checkbox" class="evo-row-check" data-evo-select="${escapeHTML(key)}" aria-label="Select issue: ${escapeHTML(r.title)}"${evo.selected.has(key)?' checked':''}><button type="button" class="evo-issue v-${escapeHTML(verdict)}" data-evo-finding="${escapeHTML(f.id)}" data-evo-cluster="${escapeHTML(r.key)}" data-evo-key="${escapeHTML(key)}" aria-haspopup="dialog"><b>${escapeHTML(r.title)}</b><span class="evo-issue-desc"><span>${priority}</span><span>${c.count||0} occurrences · ${c.runs||0} runs affected</span><span>Last seen ${escapeHTML(evoIssueDate(c.lastSeenAt||f.lastSeenAt))}</span></span></button><div class="evo-object">${evoAssetLabel(f)}</div><div class="evo-change-copy"><p>${escapeHTML(change.title)}</p><div>${kbBadge(change.label,change.tone)}<small>${escapeHTML(change.note)}</small></div></div><div class="evo-row-actions"><button type="button" class="evo-row-primary" ${open}>${p||f.proposalId?"View the issue and the change":"View issue"}</button><details class="evo-row-menu"><summary aria-label="More actions: ${escapeHTML(r.title)}">···</summary><div class="evo-row-menu-items"><button type="button" ${open}>Issue details & actions</button><button type="button" data-evo-asset="${escapeHTML(f.assetKind)}" data-id="${escapeHTML(f.assetId)}">View asset versions</button>${!f.triage?`<button type="button" data-evo-rediagnose${evo.diagnosing?' disabled':''}>Recheck runs</button>`:''}</div></details></div></div>`;
}
function evoIssueTime(r){return Date.parse(evoTime(r.c.lastSeenAt)||evoTime(r.f.lastSeenAt))||0}
function evoFilteredIssues(){
  const {kind,q,status,sort,days}=evo.filter,s=q.trim().toLowerCase(),since=days?Date.now()-Number(days)*86400000:0;
  const list=evoIssueRows().filter(r=>evoIssueState(r.f)===status&&(!kind||r.f.assetKind===kind)&&(!days||evoIssueTime(r)>=since)&&(!s||[r.title,r.f.assetName,r.f.assetId,r.c.nodeId].some(v=>String(v||'').toLowerCase().includes(s))));
  list.sort((a,b)=>{
    const delta=sort==='recent'?evoIssueTime(b)-evoIssueTime(a):sort==='count'?(b.c.count||0)-(a.c.count||0):(b.f.triage?.score||0)-(a.f.triage?.score||0);
    return delta||(b.c.runs||0)-(a.c.runs||0)||evoIssueKey(a).localeCompare(evoIssueKey(b));
  });
  return list;
}
function evoIssueListHTML(){
  const list=evoFilteredIssues(),pages=Math.max(1,Math.ceil(list.length/10));
  evo.page=Math.max(0,Math.min(evo.page,pages-1));
  const valid=new Set(list.map(evoIssueKey));evo.selected=new Set([...evo.selected].filter(k=>valid.has(k)));
  const page=list.slice(evo.page*10,(evo.page+1)*10),checked=page.filter(r=>evo.selected.has(evoIssueKey(r))).length;
  const batch=evo.selected.size?`<div class="evo-batch"><span>${`Selected ${evo.selected.size} issue groups`}</span><button type="button" class="kb-btn" data-evo-batch-snooze>Defer asset 7 days</button><button type="button" class="kb-btn quiet" data-evo-clear-selection>Clear selection</button></div>`:'';
  const nearby=[...new Set([0,evo.page-1,evo.page,evo.page+1,pages-1].filter(p=>p>=0&&p<pages))].sort((a,b)=>a-b);
  const pager=nearby.map((p,i)=>`${i&&p-nearby[i-1]>1?'<span>…</span>':''}<button type="button" data-evo-list-page="${p}" aria-label="${escapeHTML(`Page ${p+1}`)}"${p===evo.page?' aria-current="page"':''}>${p+1}</button>`).join('');
  return `${batch}<div class="evo-issue-columns"><input type="checkbox" aria-label="Select issues on this page" data-evo-select-page${checked===page.length&&page.length?' checked':''}${page.length?'':' disabled'} data-partial="${checked>0&&checked<page.length}"><span>What happened</span><span>Affected asset</span><span>Planned revision / status</span><span>Actions</span></div>${page.map(evoIssueRow).join('')||'<div class="kb-empty">No matching issues. Adjust filters or click "Run diagnosis" to update.</div>'}<footer class="evo-list-footer"><span>${`${list.length} issue groups`}</span><nav aria-label="${'Issues pagination'}"><button type="button" data-evo-list-page="${evo.page-1}" aria-label="Previous"${evo.page===0?' disabled':''}>‹</button>${pager}<button type="button" data-evo-list-page="${evo.page+1}" aria-label="Next"${evo.page===pages-1?' disabled':''}>›</button></nav></footer>`;
}
function evoUpdateIssueList(reset=false){
  if(reset){evo.page=0;evo.selected.clear()}
  const host=$('#evoIssueList');if(!host)return;
  host.innerHTML=evoIssueListHTML();
  const checkbox=host.querySelector('[data-evo-select-page]');if(checkbox)checkbox.indeterminate=checkbox.dataset.partial==='true';
}
function evoIssuesHTML(){
  const rows=evoIssueRows(),tabs=[['open',"Todo"],['noise',"Possibly intermittent"],['snoozed',"Deferred"],['done',"Archived / ignored"]];
  const statuses=`<div class="evo-status-tabs" role="group" aria-label="Issue status">${tabs.map(([key,label])=>`<button type="button" data-evo-status="${key}" aria-pressed="${evo.filter.status===key}" class="${evo.filter.status===key?'active':''}">${label}<span class="kb-count">${rows.filter(r=>evoIssueState(r.f)===key).length}</span></button>`).join('')}</div>`;
  const options=(items,current)=>items.map(([v,label])=>`<option value="${v}"${current===v?' selected':''}>${label}</option>`).join('');
  const toolbar=`<div class="evo-toolbar"><label class="kb-search evo-search">${typeof KB_SEARCH_ICON==='string'?KB_SEARCH_ICON:''}<input type="search" data-evo-search data-evo-key="search" aria-label="${'Search issues'}" placeholder="${'Search errors, roles, rules, or keywords…'}" autocomplete="off" value="${escapeHTML(evo.filter.q)}"></label><label class="evo-select">${evoIcon('layers')}<select class="kb-input" data-evo-kind-select aria-label="${'Asset type'}">${options([['',"All assets"],['agent',"Roles"],['rule',"Rules"]],evo.filter.kind)}</select></label><label class="evo-select">${evoIcon('issue')}<select class="kb-input" data-evo-sort aria-label="Sort issues">${options([['value',"By asset fix value"],['recent',"By most recent"],['count',"By occurrence count"]],evo.filter.sort)}</select></label><label class="evo-select">${evoIcon('calendar')}<select class="kb-input" data-evo-days aria-label="Last seen">${options([['',"All time"],['7',"Last 7 days"],['14',"Last 14 days"],['30',"Last 30 days"]],evo.filter.days)}</select></label></div>`;
  return `<section class="kb-panel evo-issues" aria-label="Issues list">${statuses}${toolbar}<div id="evoIssueList">${evoIssueListHTML()}</div><div class="evo-list-note">Each row is an error category; click to view matching runs. Verdicts and fix value are computed per asset; shows up to the latest 200 asset diagnoses.</div></section>`;
}
function evoPct(n){return `${Math.round((n||0)*100)}%`}
function evoProgressBar(pct,label){return `<div class="evo-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${escapeHTML(label)}"><i style="width:${pct}%"></i></div>`}
// Trial / observation card progress: trials take the smaller count of the two arms; observation takes post-release run count.
function evoTrialProgress(p){
  const c=p.canary,w=p.watch;
  if(p.status==='canary'&&c){
    const need=c.minRuns||1,have=Math.min(c.canary?.runs||0,c.control?.runs||0);
    return {pct:Math.min(100,Math.round(have/need*100)),note:`Canary ${c.percent}% · Draft ${c.canary?.runs||0}/${need} · Live ${c.control?.runs||0}/${need}`,badge:evoStatusBadge(EVO_CANARY_STATUS,c.status)};
  }
  if(w){
    const need=w.minRuns||1,have=w.current?.runs||0;
    return {pct:Math.min(100,Math.round(have/need*100)),note:`Watching v${w.prevVersion||'?'} → v${w.version} · ${have}/${need} runs`,badge:evoStatusBadge(EVO_WATCH_STATUS,w.status)};
  }
  return null;
}
function evoProposalCard(p){
  const s=p.summary||{};
  const key=`proposal:${p.id}`;
  let progress='',badge=evoStatusBadge(EVO_PROPOSAL_STATUS,p.status);
  const trial=(p.status==='canary'||p.watch?.status==='watching'||p.watch?.status==='degraded')?evoTrialProgress(p):null;
  if(p.status==='validating'||p.status==='drafting'){
    const pct=s.total?Math.round((s.finished||0)/s.total*100):0;
    progress=`${evoProgressBar(pct,'Replay progress')}<div class="evo-card-note">${p.status==='drafting'?'Improver is generating the draft…':`Replay ${s.finished||0}/${s.total||0}`}</div>`;
  }else if(trial){
    const verdict=(p.status==='canary'?p.canary?.verdict:p.watch?.verdict)||'';
    const bad=p.watch?.status==='degraded';
    progress=`${evoProgressBar(trial.pct,p.status==='canary'?"Trial progress":"Observation progress")}<div class="evo-card-note">${escapeHTML(trial.note)}</div>${verdict?`<div class="evo-card-note${bad?' kb-err':''}">${escapeHTML(verdict)}</div>`:''}`;
    badge=trial.badge;
  }else if(s.verdict||p.error){
    progress=`<div class="evo-card-note${p.status==='failed'?' kb-err':''}">${escapeHTML(p.error||s.verdict)}</div>`;
  }
  const desc=`${evoKindLabel(p.assetKind)} · ${escapeHTML(evoProductName(p.assetName||p.assetId,p.assetKind,p.assetId))}`;
  const auto=p.canary?.auto?kbBadge("L3 automatic",'info',"Started automatically at autonomy level L3"):'';
  return `<div class="kb-row kb-go evo-card" role="button" tabindex="0" data-evo-proposal="${escapeHTML(p.id)}" data-evo-key="${escapeHTML(key)}"><div class="kb-row-main">${kbText(escapeHTML(p.title||"Improvement proposal"),desc)}${evoMiniSteps(p)}${progress}<div class="evo-card-foot">${badge}${auto}${p.releasedVersion?`<span class="mono">v${p.releasedVersion}</span>`:''}<span>${relativeTime(p.decidedAt||p.updatedAt||p.createdAt)}</span></div></div></div>`;
}
// ---------- Proposals: awaiting decision pinned on top, in-progress with progress bar, recent closed collapsed by default ----------
function evoChangeListHTML(){
  const q=evo.changes.q.trim().toLowerCase(),decisions=new Set(evoProposalBuckets().decide.map(p=>p.id));
  const list=evoAllProposals().filter(p=>(evo.changes.status==='all'||(evo.changes.status==='decide'?decisions.has(p.id):p.status===evo.changes.status))&&(!q||[p.title,p.assetName,p.assetId,p.rationale].some(s=>String(s||'').toLowerCase().includes(q))));
  const pages=Math.max(1,Math.ceil(list.length/10));evo.changes.page=Math.min(Math.max(0,evo.changes.page),pages-1);
  const rows=list.slice(evo.changes.page*10,(evo.changes.page+1)*10).map(p=>{
    const f=(evo.findings||[]).find(f=>f.id===p.findingId),s=evoChangeState(p);
    const reason=f?.summary||f?.title||p.rationale||(p.findingId?"Related issues not loaded; open details":"Started directly from an agent or rule");
    return `<div class="evo-change-row"><div><b>${escapeHTML(reason)}</b><small>${escapeHTML(evoIssueDate(p.decidedAt||p.updatedAt||p.createdAt))}</small></div><div class="evo-object">${evoAssetLabel(p)}${p.releasedVersion?`<small>Published v${p.releasedVersion}</small>`:''}</div><div class="evo-change-copy"><p>${escapeHTML(p.title||'View content revision')}</p><div>${evoChangeBadge(p)}${p.canary?.auto?kbBadge("Auto-run",'info'):''}<small>${escapeHTML(s.note)}</small></div></div><button type="button" class="evo-row-primary" data-evo-proposal="${escapeHTML(p.id)}" data-evo-key="proposal:${escapeHTML(p.id)}" aria-haspopup="dialog">Compare changes</button></div>`;
  }).join('');
  return `<div class="evo-change-columns"><span>Why changed</span><span>Target asset</span><span>Changes / release status</span><span>Actions</span></div>${rows||'<div class="kb-empty">No matching revisions. Generate a revision proposal from issue details.</div>'}<footer class="evo-list-footer"><span>${`Loaded ${list.length} changes · excludes older history`}</span><nav aria-label="Revisions pagination"><button type="button" data-evo-change-page="${evo.changes.page-1}"${evo.changes.page===0?' disabled':''}>Previous</button><span>${evo.changes.page+1} / ${pages}</span><button type="button" data-evo-change-page="${evo.changes.page+1}"${evo.changes.page+1===pages?' disabled':''}>Next</button></nav></footer>`;
}
function evoUpdateChanges(reset=false){if(reset)evo.changes.page=0;const host=$('#evoChangeList');if(host)host.innerHTML=evoChangeListHTML()}
function evoProposalsHTML(){
  const filters=[['all',"All revisions"],['decide',"Needs me"],['released',"Published"],['rolled_back',"Rolled back"],['rejected',"Not adopted"],['failed',"Not passed"]];
  return `<section class="evo-changes" aria-label="Revisions"><div class="evo-toolbar"><label class="kb-search evo-search">${typeof KB_SEARCH_ICON==='string'?KB_SEARCH_ICON:''}<input type="search" data-evo-change-search data-evo-key="change-search" aria-label="Search revisions" placeholder="Search issues, roles, rules, or changes…" value="${escapeHTML(evo.changes.q)}"></label><select class="kb-input" data-evo-change-status aria-label="Revision status">${filters.map(([v,t])=>`<option value="${v}"${evo.changes.status===v?' selected':''}>${t}</option>`).join('')}</select><span class="evo-toolbar-hint">Pending review ≠ published; trials only affect a portion of new runs.</span></div><div id="evoChangeList" class="evo-change-table">${evoChangeListHTML()}</div></section>`;
}

// ---------- Assets and policies ----------
function evoAssetsHTML(){
  const items=evo.overview.health||[];
  const levelSeg=h=>`<div class="kb-seg evo-level" aria-label="${escapeHTML(evoProductName(h.assetName||h.assetId,h.assetKind,h.assetId)+" Autonomy level")}">${EVO_LEVELS.map(([v,t,title])=>`<button type="button" data-evo-level="${v}" data-kind="${escapeHTML(h.assetKind)}" data-id="${escapeHTML(h.assetId)}" class="${evoLevelOf(h.assetKind,h.assetId)===v?'active':''}" title="${escapeHTML(h.readOnlyReason&&v>=2?h.readOnlyReason:v===3&&!evo.overview.autoEnabled?'Auto-evolve is not enabled':title)}"${evo.busy.has(evoAssetKey(h.assetKind,h.assetId))||(v>=2&&h.readOnlyReason)||(v===3&&!evo.overview.autoEnabled)?' disabled':''}>${t.split(' ')[0]}</button>`).join('')}</div>`;
  const rows=items.map(h=>{
    const rate=h.runs?`${Math.round((h.successRate||0)*100)}%`:'—';
    const desc=`${evoKindLabel(h.assetKind)} · ${h.runs||0} runs · ${h.failed||0} failed · ${h.reworked||0} reworked${h.latestVersion?` · v${h.latestVersion}`:''}`;
    const key=`asset:${evoAssetKey(h.assetKind,h.assetId)}`;
    return `<div class="kb-row evo-asset-row"><div class="kb-row-main evo-asset-main kb-go" role="button" tabindex="0" data-evo-asset="${escapeHTML(h.assetKind)}" data-id="${escapeHTML(h.assetId)}" data-evo-key="${escapeHTML(key)}">${kbText(escapeHTML(evoProductName(h.assetName||h.assetId,h.assetKind,h.assetId)),desc+(h.readOnlyReason?` · ${h.readOnlyReason}`:''))}</div>${h.openFindings?kbBadge(`${h.openFindings} issues`,'warn'):''}${kbValue(rate,'evo-rate',"Recent success rate")}${levelSeg(h)}</div>`;
  });
  const note=kbCaption("L0 off, no diagnosis; L1 reports problems only; L2 (default) drafts changes and verifies them by replay, with trial, publish and rollback all confirmed by a person; L3 starts a small trial automatically after the replay passes, rolls out to everyone if the trial is no worse than production, and rolls back automatically if things get worse after publishing. Auto-evolve must be enabled by an admin; shared and platform assets are diagnosed only. Click an asset name to see its version timeline and roll back.");
  return kbPanel(kbPanelTitle("How roles and rules evolve",`Last ${evo.overview.windowDays||14} days`),note+(rows.join('')||'<div class="kb-empty">No evolvable roles or rules were used in recent runs</div>'),{label:"How roles and rules evolve"})+`<details class="evo-detail-more"><summary>View diagnostic trend and calculation details</summary>${evoTrendHTML(evoIssueRows())}<p>Trend deduplicates by UTC date and run ID across loaded diagnostic runs only; not the count of diagnostic checks.</p></details>`;
}

// ---------- Regression samples ----------
function evoSamplesHTML(){
  const rows=(evo.samples||[]).map(s=>kbRow(kbText(evoRunLink(s.runId,s.runId),escapeHTML(s.note||'No note')+(s.workflowId?` · ${escapeHTML(s.workflowId)}`:'')),`${kbValue(relativeTime(s.createdAt))}<button type="button" class="kb-btn small" data-evo-unpin="${escapeHTML(s.runId)}">${'Remove'}</button>`));
  const note=kbCaption('Pinned samples replay on every proposal to guard known good results. Add one from a run detail page with "Pin as regression sample".');
  return kbPanel(kbPanelTitle('Regression samples',`${rows.length}`),note+(rows.join('')||`<div class="kb-empty">${'No pinned samples yet'}</div>`),{label:'Regression samples'});
}

// ---------- Drawer ----------
function evoDrawerOpen(title,sub,body,foot,opt={}){
  const seq=kbDrawerOpen(title,sub,body,foot,opt);
  const drawer=$('#kbDrawer');
  drawer?.classList.add('evo-owned');
  drawer?.classList.toggle('evo-wide',!!opt.wide);
  return seq;
}
function evoDrawerOwned(){return !!$('#kbDrawer')?.classList.contains('evo-owned')}
function evoDrawerClose(){if(kbDrawerIsOpen())kbDrawerClose();$('#kbDrawer')?.classList.remove('evo-owned','evo-wide')}
function evoDrawerLive(seq){return seq===kb.drawer.seq&&kbDrawerIsOpen()}

function evoCloseFinding(restore=true){
  const m=evo.modal;evo.modal=null;
  $('#evoDetailPage')?.remove();
  if(restore&&evoActive()){
    evo.tab='issues';history.replaceState(null,'','#/evolution');evoRender();
    evoFocusTask(m);
  }
}
function evoDispose(){clearTimeout(evo.poll);++evo.seq;evoCloseFinding(false);if(typeof evoCloseSOP==='function')evoCloseSOP(false);if(evoDrawerOwned())evoDrawerClose()}
function evoRoute(){
  try{
    const parts=location.hash.replace(/^#\/?/,'').split('/').map(decodeURIComponent);
    if(parts[0]!=='evolution')return null;
    if(parts[1]==='sops'&&parts[2])return {type:'sop',id:parts[2],tab:parts[3]||'trend',scope:parts[4]||'versions'};
    if(parts[1]==='proposals'&&parts[2])return {type:'proposal',id:parts[2]};
    if(parts[1]==='findings'&&parts[2])return {type:'finding',id:parts[2],key:parts[3]||''};
    if(parts[1]==='settings')return {type:'settings',tab:parts[2]==='samples'?'samples':'assets'};
    return {type:'list'};
  }catch{return {type:'list'}}
}
function evoNavigate(hash){
  if(location.hash!==hash)history.pushState({evolutionFrom:location.hash},'',hash);
  evoApplyRoute();
}
function evoBack(){
  const opener=evo.modal;
  evoCloseFinding(false);evo.tab='issues';
  if(history.state?.evolutionFrom==='#/evolution'){history.back()}else history.replaceState(null,'','#/evolution');
  evoRender();
  evoFocusTask(opener);
}
function evoFocusTask(opener){
  const tasks=$('#evoWorkspaceTasks');
  const find=key=>key&&tasks?.querySelector(`[data-evo-key="${CSS.escape(key)}"]`);
  (find(opener?.routeKey)||find(opener?.openerKey)||tasks?.querySelector('button[aria-pressed="true"]')||$('#evoDiagnose'))?.focus();
}
function evoApplyRoute(){
  if(!evoActive())return;
  const r=evoRoute();if(!r||!evo.overview&&r.type!=='list')return;
  if(r.type==='sop'&&typeof evoOpenSOP==='function'){
    if(evoSOPState.view?.workflowId===r.id&&evoSOPState.view?.tab===(r.tab==='change'?'change':'trend'))return;
    return evoOpenSOP(r.id,r.tab,r.scope,true);
  }
  if(typeof evoCloseSOP==='function')evoCloseSOP(false);
  const identity=r.type==='finding'?`finding:${r.id}:${r.key}`:r.type==='proposal'?`proposal:${r.id}`:'';
  if(identity&&evo.modal?.routeKey===identity)return;
  if(r.type==='finding')return evoOpenFinding(r.id,r.key,true);
  if(r.type==='proposal')return evoOpenProposal(r.id,true);
  const opener=evo.modal;
  evoCloseFinding(false);if(evoDrawerOwned())evoDrawerClose();
  evo.tab=r.type==='settings'?r.tab:'issues';
  evoRender();
  if(r.type==='list'&&opener)evoFocusTask(opener);
}
function evoFindingStats(r){
  const {f,c}=r,t=f.triage;
  const stats=`<div><b>${c.count||0}</b><small>Occurrences in group</small></div><div><b>${c.runs||0}</b><small>Runs affected in group</small></div>`;
  if(!t)return `<div class="evo-finding-stats">${stats}<p>Legacy diagnosis; re-diagnose to complete records and statistics.</p></div>`;
  return `<div class="evo-finding-stats">${stats}<div><b>${evoPct(t.probWorse)}</b><small>Chance asset is worse than avg</small></div><details class="evo-how"><summary>${`Asset issue rate ${evoPct(t.rate)} · Project avg ${evoPct(t.baselineRate)} · How it’s calculated`}</summary><p>${`Combined estimate across all issues for this asset, not this error alone. ${escapeHTML(t.reason||'')}. Uses a Beta-Binomial prior of 10 runs, 7-day half-life decay, and 0.5 weight for rework.`}</p><p>${`Current version: ${t.runs} runs; 90% CI ${evoPct(t.rateLow)}–${evoPct(t.rateHigh)}.${t.staleRuns?` ${t.staleRuns} runs on older versions excluded.`:''}`}</p></details></div>`;
}
function evoMountDetail(title,openerKey,row=null){
  evoCloseFinding(false);if(evoDrawerOwned())evoDrawerClose();
  const asset=row?.f||evoAllProposals().find(p=>openerKey===`proposal:${p.id}`);
  const m={row,openerKey:asset?`asset:${evoAssetKey(asset.assetKind,asset.assetId)}`:openerKey,routeKey:openerKey,projectId:evo.projectId,status:'',page:0,data:null,evidence:null,evidenceCache:new Map(),compareFilter:'all',viewOpen:[]};
  evo.modal=m;evo.tab='issues';
  $('#evolutionBody').innerHTML=`
    <section id="evoDetailPage" aria-labelledby="evoFindingTitle">
      <button type="button" class="evo-back" data-evo-list-back>‹ Back to tasks</button>
      <div id="evoDetailStatus">${evoReadErrorHTML()}</div>
      <header class="evo-detail-head">
        <div class="evo-workspace-heading">
          <div class="evo-review-identity"><span id="evoDetailGlyph" class="evo-review-glyph"></span><div>
            <h1 id="evoFindingTitle" tabindex="-1">${escapeHTML(title)}</h1>
            <div id="evoDetailObject" class="evo-detail-object"></div>
          </div></div>
        </div>
        <div id="evoDetailActions" class="evo-detail-actions"></div>
      </header>
      <div id="evoDetailProgress"></div>
      <div id="evoDetailBody" class="evo-detail-grid"><div class="kb-empty">Loading…</div></div>
      ${evoStoryEvidenceDialogHTML()}
    </section>`;
  $('#evoEvidenceDialog').addEventListener('close',()=>evoCloseStoryEvidence(m));
  evoRenderOverviewHeader();
  $('#evoFindingTitle').focus({preventScroll:true});
  $('#evoDetailPage').scrollIntoView?.({block:'start'});
  return m;
}
function evoDetailTrackHTML(p,finding){
  const steps=p?evoStages(p).steps:EVO_STAGES.map(([k,t],i)=>({k,t,state:i?'todo':'active',note:''}));
  const [problem,draft,replay,trial,release,watch]=steps;
  problem.t="Diagnostics";
  draft.t="Generate revision";
  watch.t="Observe";
  if(!p){
    problem.note="Revision pending";
    if(finding&&evoSnoozed(finding)){problem.state='stop';problem.note="Deferred"}
    else if(finding&&evoIssueState(finding)==='done'){problem.state='stop';problem.note="Archived"}
  }else if(p.status==='pending'&&!p.summary?.passed){
    replay.state='wait';replay.note="Result pending confirmation";
    trial.state='todo';trial.note='';
  }else if(p.status==='pending'){
    trial.note="Trial pending confirmation";
  }else if(p.status==='canary'&&p.canary?.status==='passed'){
    trial.state='done';trial.note="Approve";
    release.state='wait';release.note="Publish pending confirmation";
  }else if(p.status==='rolled_back'){
    watch.state='stop';watch.note="Rolled back";
  }
  const current=steps.findIndex(step=>['active','wait','fail','stop'].includes(step.state));
  const targets=['evoProblemEvidenceDetails','evoFullChange','evoValidationResults'];
  return `<ol class="evo-detail-track" aria-label="Evolution progress">${steps.map((step,i)=>{
    const active=i===current;
    const note=step.note||EVO_STEP_STATE[step.state];
    return `<li class="is-${step.state}"${active?' aria-current="step"':''}>
      <button type="button" ${targets[i]?`data-evo-progress-target="${targets[i]}"`:p?`data-evo-progress-stage="${step.k}"`: 'disabled'}>
        <span aria-hidden="true">${EVO_STEP_ICON[step.state]||i+1}</span>
        <b>${escapeHTML(step.t)}</b>
        ${active||step.state==='skip'?`<small>${escapeHTML(note)}</small>`:`<small class="evo-review-sr">${escapeHTML(EVO_STEP_STATE[step.state])}</small>`}
      </button>
    </li>`;
  }).join('')}</ol>`;
}
function evoDetailLayout(m,p=null){
  const r=m.row,asset=p||r?.f;
  m.viewOpen=[...document.querySelectorAll('#evoDetailPage details[open][id]')].map(d=>d.id);
  const problem=evoStoryProblemText(m,p);
  if(asset)$('#evoFindingTitle').textContent=evoStoryBrief(problem,72)||evoProductName(asset.assetName||asset.assetId,asset.assetKind,asset.assetId);
  $('#evoDetailGlyph').innerHTML=evoFindingPriorityHTML(r?.f)||evoReviewIcon(asset?.assetKind==='rule'?'doc':'robot');
  $('#evoDetailObject').innerHTML=evoReviewVersionHTML(asset,p,r?.f);
  $('#evoDetailProgress').innerHTML=p||!m.proposalId?evoDetailTrackHTML(p,r?.f):'';
  $('#evoDetailBody').innerHTML=evoReviewDetailHTML(m,p);
  if(!p)$('#evoProblemBox').textContent=m.proposalId?"Reading revisions…":'';
  if(!p&&r)$('#evoDetailActions').innerHTML=evoFindingActions(r.f);
  m.viewOpen.forEach(id=>{const d=document.getElementById(id);if(d)d.open=true});
  evoSetDetailTab(m.detailTab||(p||m.proposalId?'change':'records'),false);
  if(p)evoRenderComparisonList(m);
  if($('#evoEvidenceDialog').open&&m.evidence)evoSelectEvidence(m.evidence,false);
  window.AgentFlowHarnessIcons?.hydrate($('#evoDetailPage'));
}
function evoSetDetailTab(key,remember=true){
  const m=evo.modal;if(!m||!['validation','change','records'].includes(key))return;
  m.detailTab=key;
  if($('#evoReviewWorkbench')?.classList.contains('evo-story-workbench')){
    return;
  }
  $$('[data-evo-detail-tab]').forEach(tab=>{const active=tab.dataset.evoDetailTab===key;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1});
  ['validation','change','records'].forEach(id=>{$(`#evoDetailPanel-${id}`).hidden=id!==key});
  const workbench=$('#evoReviewWorkbench');if(workbench)workbench.dataset.view=key;
  if(remember){
    m.evidenceTouched=true;
    if(key==='records'){
      const record=(m.data?.items||[]).find(r=>r.runId===m.lastRun&&!r.unavailable)||(m.data?.items||[]).find(r=>!r.unavailable);
      if(record)evoSelectEvidence({type:'run',id:record.runId});
      else evoEmptyDetailEvidence(m,'records');
    }else if(key==='validation'){
      const records=m.proposal?.replays||[],replay=records.find(r=>r.id===m.lastReplay)||records.find(r=>r.outcome==='regressed')||records.find(r=>r.outcome==='fixed')||records[0];
      if(replay)evoSelectEvidence({type:'replay',id:replay.id});
      else evoEmptyDetailEvidence(m,'validation');
    }
    $(`#evoDetailTab-${key}`)?.focus({preventScroll:true});
  }
}
function evoEmptyDetailEvidence(m,key){
  m.evidence=null;m.evidenceRequest=null;
  $('#evoEvidenceTitle').textContent=key==='records'?"Original issue · Run evidence":"Verification evidence · Old vs new";
  $('#evoEvidenceCount').textContent='';
  $('#evoEvidenceBody').innerHTML=key==='records'&&m.dataError?`<div class="evo-evidence-empty">${'Failed to load problem samples: '}${escapeHTML(m.dataError)} <button type="button" class="kb-btn small" data-evo-record-retry>${'Retry'}</button></div>`:`<div class="evo-evidence-empty">${key==='records'?(m.data?"No accessible issue samples":"Reading issue samples…"):"No verification samples yet"}</div>`;
}
function evoFindingActions(f){
  const level=evoLevelOf(f.assetKind,f.assetId),blocked=level<2||evoIssueState(f)==='done'||evoSnoozed(f);
  return `<button type="button" class="kb-btn primary" data-evo-propose="${escapeHTML(f.id)}"${blocked?' disabled':''} data-tooltip="${'Revise role prompt or rule text'}">${evoReviewIcon('edit')}${'Start revision'}</button>`;
}
function evoRecommendation(r,p){
  const f=r?.f,level=f?evoLevelOf(f.assetKind,f.assetId):2;
  let title="Observe more runs first",note="Current evidence is insufficient to confirm the revised body solves the issue.";
  if(f&&!f.triage){title="Recheck recent runs";note="The old diagnosis lacks evidence for the current version."}
  else if(f&&evoSnoozed(f)){title="Deferred";note="Resume from deferred before starting a revision."}
  else if(f&&evoIssueState(f)==='done'){title="Archived";note=f.closeNote||"Archiving is not a verified fix."}
  else if(f&&level<2){title="Issues only for now";note="To generate revisions, adjust this object's strategy in evolution settings."}
  else if(f&&evoVerdict(f)==='fix'){title="Generate and verify a revision";note="Revise the agent instructions or rules first; business code is not changed directly."}
  if(p){
    const map={drafting:["Generating revision","Historical verification runs automatically after generation."],validating:["Verifying revision","Waiting for replay results; the current body is unchanged."],pending:p.summary?.passed?["Trial on a small scale first","Historical verification passed; keep checking with real new runs."]:["Hold publish","Verification not passed or evidence insufficient; review the results first."],canary:p.canary?.status==='passed'?["Ready to confirm full rollout","The trial not hitting the regression threshold does not prove quality improved."]:["Keep waiting for trial results","Only part of the runs are routed; not fully rolled out."],released:p.watch?.status==='degraded'?["Rollback suggested","Regression appeared after publish; check affected runs first."]:["Keep observing the new version","Having been published does not mean still active; the version check is authoritative."],failed:["Review the failure, then regenerate","Do not treat a failed revision as a valid fix."],rejected:["This revision was not adopted","Historical evidence is viewable."],rolled_back:["This revision was rolled back","Further revisions must be started anew."]};
    [title,note]=map[p.status]||[title,note];
    if(p.status==='pending'&&p.summary?.regressed>0){title=`Review ${p.summary.regressed} regressions first`;note="Even if verification passes, confirm whether the samples that got worse are acceptable."}
    if(f?.status==='open'&&!f.proposalId&&['failed','rejected','rolled_back'].includes(p.status)){title="Regenerate revision";note="The original issue was reopened; this revision is kept as historical evidence."}
  }
  return {title,note};
}
function evoDecisionHTML(r,p,proposalId=''){
  let {title:label,note}=evoRecommendation(r,p),tone='';
  if(p){
    const s=p.summary||{},state=evoChangeState(p);label=state.label;tone=state.tone;
    if(p.status==='pending'){
      if(s.regressed>0){label=`Replay has ${s.regressed} regressions`;note="Review regression samples before deciding on a trial.";tone='err'}
      else if(s.passed&&s.finished>0){label="Historical verification passed";note=`${s.finished} samples · ${evoNum(s.fixed)} fixed · not published`;tone='ok'}
      else{label="Waiting for a valid verification result";note="Current evidence is insufficient; not publishing yet.";tone='warn'}
    }else if(p.status==='validating'){label="Historical verification in progress";note=`Completed ${s.finished||0}/${s.total||0} · live prompt unchanged`}
    else if(p.status==='drafting'){note="Historical verification runs automatically when done · Current body unchanged"}
  }else if(proposalId){label="Reading revisions";note="Waiting for the revision and verification results."}
  else if(r?.f?.triage&&evoLevelOf(r.f.assetKind,r.f.assetId)>=2&&!evoSnoozed(r.f)&&evoIssueState(r.f)!=='done'){
    label={fix:"Action suggested",watch:"Keep observing",noise:"Possibly intermittent"}[r.f.triage.verdict]||"Insufficient evidence";
  }
  return `<strong class="${tone?`evo-decision-${tone}`:''}">${escapeHTML(label)}</strong><span>${escapeHTML(note)}</span>`;
}
function evoEffectSummaryHTML(p){
  const s=p.summary||{},count=(label,n,tone='')=>`<div><small>${label}</small><b class="${tone}">${evoNum(n)}</b></div>`;
  const counts=s.finished?`<div class="evo-effect-numbers">${count("Historical verification · Fixed",s.fixed,'evo-good')}${count("Regression",s.regressed,s.regressed?'evo-bad':'')}${count("No change",s.unchanged)}${s.changed?count("Conclusion changed",s.changed):''}${s.blocked?count("Blocking",s.blocked):''}</div>`:'<p class="evo-muted">No verification results yet</p>';
  const w=p.watch,c=p.canary,arms=w?[[w.baseline,"Before publication"],[w.current,"After publish"]]:c?[[c.control,"Trial · Current"],[c.canary,"Trial · Revision"]]:[];
  const comparison=arms.length?`<div class="evo-effect-numbers evo-effect-arms">${arms.map(([a,t])=>`<div><small>${t} · first-pass success</small><b>${a?.runs>0&&Number.isFinite(a.clean)?`${a.clean}/${a.runs}`:'—'}</b></div>`).join('')}</div>`:'';
  const progress=p.status==='canary'&&c?`<p class="evo-muted">${`${c.percent}% canary · ${c.minRuns} runs needed per arm`}</p>`:'';
  return `${counts}${comparison}${progress}${p.error?`<p class="evo-bad">${escapeHTML(p.error)}</p>`:''}<details class="evo-detail-more"><summary>Verification details</summary>${evoValidationSummary(p)}<button type="button" class="kb-btn small" data-evo-process="${escapeHTML(p.id)}">View runs and verdict</button></details>`;
}
function evoDetailSection(n,title,body){return `<section class="evo-detail-section"><h3><span>${n}</span>${title}</h3>${body}</section>`}
function evoDismissButtonHTML(f){
  const queued=(evo.overview?.queue||[]).some(item=>item.findingId===f.id&&item.status==='queued');
  const reason=queued?'Cancel the queued improvement before dismissing this finding.'
    :f.status!=='open'?'Findings under improvement or already closed cannot be dismissed.':'';
  return `<button type="button" class="kb-btn quiet small" data-evo-dismiss="${escapeHTML(f.id)}"${reason?` disabled title="${escapeHTML(reason)}"`:''}>Ignore</button>`;
}
function evoProblemHTML(r,p=null){
  const f=r?.f,c=r?.c;
  const records=r?`<div id="evoRunPreview" class="evo-run-preview"></div><details class="evo-detail-more" id="evoRunDetails"><summary>All run records</summary><select class="kb-input" aria-label="Run result" data-evo-record-status><option value="">All results</option><option value="failed">Failed</option><option value="succeeded">Succeeded</option><option value="reworked">Success after rework</option><option value="unavailable">Record unavailable</option></select><div id="evoFindingRecords" aria-live="polite"></div></details><details class="evo-detail-more" id="evoDiagnosisDetails"><summary>Diagnosis & actions</summary>${evoFindingStats(r)}<p>Scope: all issues for ${escapeHTML(evoProductName(f.assetName||f.assetId,f.assetKind,f.assetId))}.</p><div class="evo-finding-actions">${evoIssueState(f)==='done'?`<span>${escapeHTML(f.closeNote||"Archived")}</span>`:`<button type="button" class="kb-btn small" data-evo-snooze="${escapeHTML(f.id)}" data-days="${evoSnoozed(f)?0:EVO_SNOOZE_DAYS}"${f.status!=='open'?' disabled':''}>${evoSnoozed(f)?'Cancel defer':"Defer 7 days"}</button>${evoDismissButtonHTML(f)}${!f.triage?'<button type="button" class="kb-btn small" data-evo-rediagnose>Recheck</button>':''}`}</div></details>`:'';
  const t=f?.triage,judgment=t?({fix:"Action suggested",watch:"Keep observing",noise:"Possibly intermittent"}[t.verdict]||"Pending judgment"):"Insufficient evidence";
  const estimate=t&&Number.isFinite(t.score)?`Est. ${evoNum(t.score)} extra problem runs/week`:"No impact estimate";
  return `<h2>Issue verdict${r?`<span class="evo-muted">${c.runs||0} runs affected</span>`:''}</h2><div class="evo-judgment-summary"><strong class="v-${escapeHTML(t?.verdict||'unknown')}">${escapeHTML(judgment)}</strong><span>${estimate}</span></div><p class="evo-judgment-scope">The original verdict applies to the entire ${escapeHTML(evoKindLabel(f?.assetKind))}, not a separate score for this error category.</p>${p?.rationale?`<p class="evo-problem-lead">${escapeHTML(evoProblemText(c?.label||f?.title||p.title))}</p><details class="evo-detail-more evo-cause" id="evoRationaleDetails"><summary>Revision rationale · model suggestion, unverified</summary><p id="evoFindingEvidence" class="evo-problem-lead">${escapeHTML(p.rationale)}</p></details>`:`<p id="evoFindingEvidence" class="evo-problem-lead">${escapeHTML(evoProblemText(f?.summary||c?.label||p?.title||"Linked issue was not loaded"))}</p>`}${records}`;
}
function evoOpenFinding(id,key,fromRoute=false){
  if(!fromRoute)return evoNavigate(`#/evolution/findings/${encodeURIComponent(id)}/${encodeURIComponent(key||'')}`);
  const r=evoIssueRows().find(x=>x.f.id===id&&(key===undefined||x.key===key));
  if(!r){evoMountDetail("Issue unavailable",`finding:${id}:${key||''}`);$('#evoDetailBody').innerHTML='<div class="kb-empty">Issue was deleted or is not in the current project</div>';return}
  const m=evoMountDetail(r.title,evoIssueKey(r),r),f=r.f,p=evoFindingProposal(f);
  m.proposalId=f.proposalId||p?.id||'';evoDetailLayout(m);
  if(m.proposalId)evoLoadDetailProposal(m);
  else $('#evoDetailActions').innerHTML=evoFindingActions(f);
  evoLoadFindingRuns(m);
}
function evoBeforeAfterHTML(p,fullContext=false,changesOnly=false,compact=false){
  if(!p.candidateContent)return `<div class="kb-line-note">${p.status==='drafting'?"Generating the revision…":"No instruction changes"}</div>`;
  const old=p.baseContent||'',next=p.candidateContent,diff=evoLineDiff(old,next),keep=new Set();
  const numbered=old.split('\n').length*next.split('\n').length<=2500000;
  diff.forEach(([k],i)=>{if(k!=='ctx')for(let j=Math.max(0,i-2);j<=Math.min(diff.length-1,i+2);j++)keep.add(j)});
  const column=side=>{
    const out=[];let skipped=0,lineNo=0,changes=0;
    const flush=()=>{if(skipped){if(!changesOnly)out.push(`<div class="evo-diff-skip">${`… ${skipped} unchanged lines`}</div>`);skipped=0}};
    diff.forEach(([k,line],i)=>{
      if(k!=='ctx'&&k!==side)return;
      lineNo++;
      if(!fullContext&&k==='ctx'&&(changesOnly||!keep.has(i))){skipped++;return}
      if(compact&&k===side&&++changes>3)return;
      flush();
      out.push(`<div class="evo-diff-line ${k}">${numbered?`<span class="evo-split-number">${lineNo}</span>`:''}<span>${k==='add'?'+':k==='del'?'−':' '}</span><code>${escapeHTML(line)}</code></div>`);
    });
    flush();
    if(compact&&changes>3)out.push(`<div class="evo-diff-skip">${`… ${changes-3} more changed lines`}</div>`);
    return out.join('')||'<div class="kb-line-note">No changed lines on this side</div>';
  };
  const label=(version,title)=>`${version?`<b>v${version}</b>`:''}${title}`;
  return `<div class="evo-before-after">
    <section><h4>${label(p.baseVersion,"Original instruction")}</h4><div>${column('del')}</div></section>
    <span class="evo-split-direction">${evoReviewIcon('arrow-right')}</span>
    <section><h4>${label(p.releasedVersion,p.releasedVersion?"Published instruction":"AI revision")}</h4><div>${column('add')}</div></section>
  </div>`;
}
function evoValidationSummary(p){
  const s=p.summary||{},hasResult=(s.total||0)>0;
  const counts=[["Fixed",s.fixed,'ok'],["Regression",s.regressed,'err'],["No change",s.unchanged,''],["Conclusion changed",s.changed,'info'],["Blocking",s.blocked,'warn']].filter(([,n])=>Number(n)>0);
  return `<div class="evo-validation-summary"><h4>Historical run verification</h4><p>${hasResult?`Replayed ${s.total} past runs with the draft (${s.finished||0} finished).`:"No historical run verification results yet."}</p>${hasResult?`<div class="evo-count-row">${counts.map(([label,n,tone])=>kbBadge(`${label} ${n}`,tone)).join('')}</div>`:''}${s.verdict?`<p>${escapeHTML(evoResultText(s.verdict))}</p>`:''}${p.error?`<p class="kb-err">${escapeHTML(p.error)}</p>`:''}<small>"No change" only means the outcome matched; passing historical verification does not guarantee no future issues.</small></div>${p.canary?`<details class="evo-detail-more"${p.status==='canary'?' open':''}><summary>Small-scale live trial results</summary>${evoCanaryHTML(p.canary)}</details>`:''}${p.watch?`<details class="evo-detail-more" open><summary>Post-publish run performance</summary>${evoWatchHTML(p.watch)}<p>This compares success, rework, and failure counts; it does not guarantee the original issue will not recur or is permanently fixed.</p></details>`:''}`;
}
function evoProposalActions(p){
  const reopened=(evo.findings||[]).find(f=>f.id===p.findingId&&f.status==='open'&&!f.proposalId);
  const retry=reopened&&['failed','rejected','rolled_back'].includes(p.status)?`<button type="button" class="kb-btn primary" data-evo-propose="${escapeHTML(reopened.id)}"${evoLevelOf(reopened.assetKind,reopened.assetId)<2?' disabled':''}>Regenerate revision</button>`:'';
  const pid=escapeHTML(p.id),asset=retry;
  const ready=p.summary?.passed&&!!p.candidateContent;
  if(p.status==='pending'){
    const review=(p.replays||[]).some(r=>r.outcome==='regressed');
    return `${review?`<button type="button" class="kb-btn primary" data-evo-review-regressions>${evoReviewIcon('alert')}View regressions</button>`:''}<button type="button" class="kb-btn${review?'':' primary'}" data-evo-canary="${pid}"${ready?'':' disabled'}>${evoReviewIcon('play')}Start trial</button><details class="evo-secondary-actions"><summary aria-label="More actions" data-tooltip="More actions">···</summary><div><button type="button" class="kb-btn" data-evo-approve="${pid}"${ready?'':' disabled'}>${evoReviewIcon('arrow-up')}Publish directly</button><button type="button" class="kb-btn quiet" data-evo-reject="${pid}">${evoReviewIcon('close')}Reject</button>${asset}</div></details>`;
  }
  if(p.status==='canary')return `<button type="button" class="kb-btn quiet" data-evo-reject="${pid}" data-trial="1">${evoReviewIcon('stop')}Stop trial</button>${asset}<button type="button" class="kb-btn primary" data-evo-approve="${pid}" data-trial="${p.canary?.status==='passed'?'passed':'running'}"${p.canary?.status==='passed'?'':' disabled'}>${evoReviewIcon('arrow-up')}Publish</button>`;
  if(['drafting','validating'].includes(p.status))return `<button type="button" class="kb-btn quiet" data-evo-reject="${pid}">Cancel revision</button>${asset}`;
  if(p.status==='released'&&['watching','degraded'].includes(p.watch?.status)&&p.watch.prevVersion)return `${asset}<button type="button" class="kb-btn${p.watch.status==='degraded'?' primary':''}" data-evo-rollback="${p.watch.prevVersion}" data-kind="${escapeHTML(p.assetKind)}" data-id="${escapeHTML(p.assetId)}">${evoReviewIcon('undo')}Roll back v${p.watch.prevVersion}</button>`;
  if(p.status==='failed'&&p.candidateContent&&typeof isPlatformAdmin==='function'&&isPlatformAdmin())return `${asset}<button type="button" class="kb-btn" data-evo-approve="${pid}" data-force="1">Force publish</button>`;
  return asset;
}
function evoOpenProposal(id,fromRoute=false){
  if(!fromRoute)return evoNavigate(`#/evolution/proposals/${encodeURIComponent(id)}`);
  const m=evoMountDetail("Body revision",`proposal:${id}`);m.proposalId=id;
  evoDetailLayout(m);evoLoadDetailProposal(m);
}
async function evoLoadDetailProposal(m){
  if(evo.modal!==m)return;
  const request={};m.proposalRequest=request;m.liveVersion=null;m.liveVersionError=false;
  if(!m.proposal){$('#evoDetailActions').innerHTML='';}
  else $$('[data-evo-approve],[data-evo-canary],[data-evo-traffic-apply]').forEach(b=>b.disabled=true);
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(m.proposalId)}`,{silent:true});
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    const currentForm=$('#evoDetailCanary'),formState=currentForm?.open?{percent:$('#evoCanaryPercent')?.value,min:$('#evoCanaryMinRuns')?.value,focus:currentForm.contains(document.activeElement)?document.activeElement.id:''}:null;
    for(const [key,data] of m.evidenceCache)if(data.replay){const current=(p.replays||[]).find(r=>r.id===data.replay.id);if(!current||!evoTime(current.finishedAt)||JSON.stringify(current)!==JSON.stringify(data.replay))m.evidenceCache.delete(key)}
    if(m.evidence?.type==='replay'&&!(p.replays||[]).some(r=>r.id===m.evidence.id))$('#evoEvidenceDialog').close();
    m.proposal=p;
    evoRefreshProcessTrial(p);
    if(m.openerKey.startsWith('proposal:'))m.openerKey=`asset:${evoAssetKey(p.assetKind,p.assetId)}`;
    if(!m.row)m.row=evoIssueRows().find(r=>r.f.id===p.findingId||r.f.proposalId===p.id)||null;
    evoDetailLayout(m,p);
    $('#evoTrialHost').innerHTML=p.status==='pending'&&p.summary?.passed&&p.candidateContent?`<dialog id="evoDetailCanary" class="evo-review-trial-dialog" aria-labelledby="evoTrialTitle"><header><h2 id="evoTrialTitle">${evoReviewIcon('flask')}Trial</h2><button type="button" class="kb-btn quiet small" data-evo-trial-close aria-label="Close trial settings">${evoReviewIcon('close')}</button></header>${evoCanaryFormHTML(p.id)}</dialog>`:'';
    if(formState&&$('#evoDetailCanary')){$('#evoCanaryPercent').value=formState.percent;$('#evoCanaryMinRuns').value=formState.min;$('#evoDetailCanary').showModal();if(formState.focus)document.getElementById(formState.focus)?.focus({preventScroll:true})}
    m.viewOpen.forEach(id=>{const d=document.getElementById(id);if(d)d.open=true});
    $('#evoDetailActions').innerHTML=evoProposalActions(p);
    $$('#evoDetailActions [data-evo-approve], #evoDetailActions [data-evo-canary], #evoDetailCanary [data-evo-canary]').forEach(b=>b.disabled=true);
    window.AgentFlowHarnessIcons?.hydrate($('#evoDetailPage'));
    if(m.row){if(m.data)evoRenderFindingRuns();else evoLoadFindingRuns(m)}
    evoLoadLiveVersion(m,p,request);
  }catch(err){
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    $('#evoDetailActions').innerHTML='';
    evoSyncTraffic();
    $('#evoProblemBox').innerHTML='<strong>Revision temporarily unavailable</strong><span>Failed to load; please retry.</span>';
    const host=$('#evoLinkedChange')||$('#evoDetailBody');
    host.innerHTML=`<div class="kb-empty">Failed to load revision: ${escapeHTML(err.message)} <button type="button" class="kb-btn" data-evo-detail-refresh>Retry</button></div>`;
    evoSetDetailTab('change',false);
  }
}
async function evoLoadLiveVersion(m,p,request){
  try{
    const v=await api(`/api/evolution/assets/${encodeURIComponent(p.assetKind)}/${encodeURIComponent(p.assetId)}/versions`,{silent:true});
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    let note='Current content does not match a registered version; check version history.';
    const changed=!!(v.liveHash&&p.baseHash&&v.liveHash!==p.baseHash),draft=['pending','validating','drafting','canary','failed'].includes(p.status);
    if(v.currentVersion)note=`Registered version: v${v.currentVersion}.`;
    if(p.status==='rolled_back')note+=' This change was rolled back.';
    else if(p.releasedVersion&&v.currentVersion)note+=v.currentVersion===p.releasedVersion&&!v.drifted?' The published content is still live.':' The published content has been replaced or edited out-of-band.';
    else if(draft&&changed)note+=' Live content changed since this draft was created. Regenerate before publishing.';
    else if(draft&&v.liveHash&&p.baseHash)note+=' Live content matches the pre-edit snapshot; draft is not yet fully published.';
    m.liveVersion=v;
    $('#evoLiveVersion').textContent=v.drifted?'Out-of-band edits detected':draft&&changed?'Live content changed · Regenerate':v.currentVersion?`Live v${v.currentVersion}`:'Unregistered version';
    $('#evoLiveVersion').setAttribute('data-tooltip',note);
    evoSyncTraffic();
    evoRefreshReleaseAdvice(m,p);
    if(document.activeElement===document.body&&m.trafficFocus?.isConnected&&!m.trafficFocus.closest('[hidden]'))m.trafficFocus.focus({preventScroll:true});
    m.trafficFocus=null;
    $$('#evoDetailActions [data-evo-approve], #evoDetailActions [data-evo-canary], #evoDetailCanary [data-evo-canary]').forEach(b=>{
      const ready=(p.status==='canary'&&p.canary?.status==='passed')||(p.status==='pending'&&p.summary?.passed&&!!p.candidateContent)||(b.dataset.force==='1'&&!!p.candidateContent);
      b.disabled=!ready||evoGroupForAsset(p)?.conflict||(draft&&(changed||!v.liveHash||!p.baseHash));
    });
  }catch(err){
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    m.liveVersionError=true;
    $('#evoLiveVersion').textContent="Version check failed · Refresh";
    $('#evoLiveVersion').setAttribute('data-tooltip',err.message);
    evoRefreshReleaseAdvice(m,p);
    evoSyncTraffic();
  }
}
function evoRefreshReleaseAdvice(m,p){
  const host=$('#evoReleaseAdvice');
  if(!host)return;
  const html=evoStoryReleaseAdviceHTML(m,p);
  if(host.innerHTML===html)return;
  host.innerHTML=html;
  window.AgentFlowHarnessIcons?.hydrate(host);
}
async function evoLoadFindingRuns(m){
  const host=$('#evoFindingRecords');if(!host||evo.modal!==m)return;
  host.innerHTML='<div class="kb-empty" role="status">Loading matching runs…</div>';
  const request={};m.request=request;
  try{
    const data=await api(`/api/evolution/findings/${encodeURIComponent(m.row.f.id)}/runs?cluster=${encodeURIComponent(m.row.key)}`,{silent:true});
    if(evo.modal!==m||m.request!==request||m.projectId!==evoProjectId())return;
    m.data=data;m.dataError=null;
    evoRenderFindingRuns();
  }catch(err){
    if(evo.modal!==m||m.request!==request||m.projectId!==evoProjectId())return;
    m.dataError=err.message;
    const error=`<div class="evo-evidence-empty">Failed to load issue samples: ${escapeHTML(err.message)} <button type="button" class="kb-btn small" data-evo-record-retry>Retry</button></div>`;
    const current=$('#evoFindingRecords');if(current)current.innerHTML=error;
  }
}
function evoRenderFindingRuns(){
  const m=evo.modal,host=$('#evoFindingRecords');if(!m?.data||!host)return;
  const list=(m.data.items||[]).filter(r=>!m.status||r.status===m.status),size=10,pages=Math.max(1,Math.ceil(list.length/size));
  m.page=Math.min(m.page,pages-1);
  const labels={failed:["Failed",'err'],succeeded:["Success",'ok'],reworked:["Success after rework",'warn'],cancelled:["Cancelled",''],unavailable:["Record unavailable",'']};
  const preview=$('#evoRunPreview');
  if(preview)preview.innerHTML=`<h3>Issue samples</h3>${!m.data.complete?'<small class="evo-muted">Partial samples retained</small>':''}${(m.data.items||[]).slice(0,3).map(r=>`<button type="button" data-evo-evidence-run="${escapeHTML(r.runId)}"${r.unavailable?' disabled':''} aria-pressed="${m.evidence?.type==='run'&&m.evidence.id===r.runId}"><span><b>${escapeHTML(r.issueTitle||r.runId)}</b><small>${escapeHTML(evoProblemText(r.detail||'No error summary'))}</small></span>${evoStatusBadge(labels,r.status)}</button>`).join('')||'<small class="evo-muted">No run records yet</small>'}`;
  const select=$('[data-evo-record-status]');if(select)select.value=m.status;
  const rows=list.slice(m.page*size,(m.page+1)*size).map(r=>`<tr><td>${escapeHTML(evoIssueDate(r.createdAt))}</td><td>${r.unavailable?escapeHTML(r.runId):`<a href="#" class="evo-run-link" data-evo-record-run="${escapeHTML(r.runId)}">${escapeHTML(r.runId)}</a>`}${r.nodeId?`<small>Node ${escapeHTML(r.nodeId)}</small>`:''}</td><td>${escapeHTML(r.issueTitle||'—')}<small>${escapeHTML(r.workflowName||'')}</small></td><td>${evoStatusBadge(labels,r.status)}</td><td>${escapeHTML(r.unavailable?"Run deleted or inaccessible in this project":r.detail||"No error details")}</td></tr>`).join('');
  host.innerHTML=`${m.data.complete?'':'<div class="evo-record-note">Legacy diagnosis only kept partial samples; re-diagnose for complete records in the current window.</div>'}<div class="evo-record-table"><table><caption class="evo-record-caption">${m.data.total||0} runs affected by this error category, ${list.length} matching current filter; click a run ID to view details.</caption><thead><tr><th>Time</th><th>Run / Node</th><th>Requirement / LOOP</th><th>Result</th><th>Error summary</th></tr></thead><tbody>${rows||'<tr><td colspan="5" class="kb-empty">No matching run records</td></tr>'}</tbody></table></div><div class="evo-record-pages"><button type="button" class="kb-btn" data-evo-record-page="-1"${m.page===0?' disabled':''}>Previous</button><span>${m.page+1} / ${pages}</span><button type="button" class="kb-btn" data-evo-record-page="1"${m.page+1===pages?' disabled':''}>Next</button></div>`;
  if(m.proposal)evoRenderComparisonList(m);
}

function evoRenderComparisonList(m){
  const host=$('#evoComparisonList');if(!host||!m.proposal)return;
  if($('#evoReviewWorkbench')?.classList.contains('evo-story-workbench')){
    const focused=document.activeElement;
    const replay=host.contains(focused)?focused.dataset.evoStoryReplay:'';
    host.innerHTML=evoStoryReplayTable(m);evoStoryUpdateSelection(m);
    $$('#evoValidationResults [data-evo-sample-filter]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.evoSampleFilter===m.compareFilter)));
    window.AgentFlowHarnessIcons?.hydrate($('#evoReviewWorkbench'));
    if(replay)host.querySelector(`[data-evo-story-replay="${CSS.escape(replay)}"]`)?.focus({preventScroll:true});
    return;
  }
  if($('#evoReviewWorkbench')){
    host.innerHTML=evoReviewReplayTable(m);
    const full=$('#evoValidationList');if(full)full.innerHTML=evoReviewReplayTable(m,true);
    window.AgentFlowHarnessIcons?.hydrate($('#evoReviewWorkbench'));
    return;
  }
  const records=m.proposal.replays||[],tabs=[['all',"All"],['regressed',"Regression"],['fixed',"Fixed"],['changed',"Conclusion changed"],['blocked',"Blocking"],['unchanged',"No change"]];
  if(!records.length){host.innerHTML='<p class="evo-muted">No per-sample replay records yet</p>';return}
  const visible=records.filter(r=>m.compareFilter==='all'||r.outcome===m.compareFilter);
  host.innerHTML=`<div class="evo-sample-filters" role="group" aria-label="Filter verification samples">${tabs.filter(([k])=>k==='all'||records.some(r=>r.outcome===k)).map(([k,t])=>`<button type="button" data-evo-sample-filter="${k}" aria-pressed="${m.compareFilter===k}">${t}<span>${k==='all'?records.length:records.filter(r=>r.outcome===k).length}</span></button>`).join('')}</div><div class="evo-compare-columns" aria-hidden="true"><span>Historical sample</span><span>Baseline score → Replay</span><span>Verdict</span></div>${visible.map(r=>`<button type="button" class="evo-compare-row" data-evo-evidence-replay="${escapeHTML(r.id)}" aria-pressed="${m.evidence?.type==='replay'&&m.evidence.id===r.id}"><span><b>${escapeHTML(r.sourceRunId||"Original run is unavailable")}</b><small>${escapeHTML(EVO_GROUPS[r.group]?.[0]||r.group||"Verification samples")}</small></span><span class="evo-result-pair">${escapeHTML(evoHistoricalScore(r.sourceScore))} <i>→</i> ${escapeHTML(r.finishedAt&&Number.isFinite(r.score)?evoScoreLabel(r.score):EVO_NODE_STATUS[r.status]?.[0]||r.status||"Waiting for a result")}</span><span>${r.outcome?evoStatusBadge(EVO_OUTCOMES,r.outcome):'<span class="evo-muted">Pending verdict</span>'}</span></button>`).join('')||'<p class="evo-muted">No matching results</p>'}<p class="evo-compare-scope">Replayed with the same run input; upstream outputs may be reused and the environment is not guaranteed to be identical. "Fixed" only means this sample's historical run score improved, not semantic quality or permanent resolution.</p>`;
}
function evoEvidenceValid(m,request){return evo.modal===m&&m.evidenceRequest===request&&m.projectId===evoProjectId()&&evoActive()&&$('#evoEvidenceDialog')?.open!==false}
async function evoSelectEvidence(selection,refresh=true,reveal=false){
  const m=evo.modal,host=$('#evoEvidenceBody');if(!m||!host)return;
  const replay=selection.type==='replay'?(m.proposal?.replays||[]).find(r=>r.id===selection.id):null;
  const record=selection.type==='run'?(m.data?.items||[]).find(r=>r.runId===selection.id&&!r.unavailable):null;
  if(!replay&&!record)return;
  if(reveal){m.evidenceTouched=true;if(!replay||m.detailTab!=='change'){m.detailTab=replay?'validation':'records';evoSetDetailTab(m.detailTab,false)}}
  if(replay)m.lastReplay=selection.id;else m.lastRun=selection.id;
  $('#evoEvidenceCount').textContent=replay?(EVO_GROUPS[replay.group]?.[0]||"Historical samples"):"Problem runs";
  if(m.evidence?.type!==selection.type||m.evidence?.id!==selection.id){m.evidenceData=null;m.evidenceNode=''}
  m.evidence={type:selection.type,id:selection.id};const key=`${selection.type}:${selection.id}`,request={};m.evidenceRequest=request;
  evoStoryUpdateSelection(m);
  if(reveal&&!$('#evoEvidenceDialog')&&innerWidth<=850)host.closest('.evo-evidence-panel')?.scrollIntoView?.({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  if(refresh){evoRenderComparisonList(m);$$('[data-evo-evidence-run]').forEach(b=>b.setAttribute('aria-pressed',selection.type==='run'&&b.dataset.evoEvidenceRun===selection.id));if(replay)$(`${m.detailTab==='validation'?'#evoValidationList':'#evoComparisonList'} [data-evo-evidence-replay="${CSS.escape(replay.id)}"]`)?.focus({preventScroll:true})}
  if(m.evidenceCache.has(key)){evoRenderEvidence(m,m.evidenceCache.get(key));return}
  host.innerHTML='<div class="evo-evidence-empty" role="status">Loading run evidence…</div>';
  if($('#evoStoryBehavior'))$('#evoStoryBehavior').innerHTML=`${evoStorySampleResultHTML(replay)}<p class="evo-story-empty" role="status">Loading sample…</p>`;
  try{
    let data;
    if(record){
      const run=await api(`/api/runs/${encodeURIComponent(record.runId)}`,{silent:true});
      if(!run||run.id!==record.runId||(m.projectId&&runProjectId(run)!==m.projectId))throw new Error("Run unavailable or not part of this project");
      data={record,run};
    }else{
      const comparison=await api(`/api/evolution/proposals/${encodeURIComponent(m.proposal.id)}/replays/${encodeURIComponent(replay.id)}/compare`,{silent:true});
      if(!evoEvidenceValid(m,request))return;
      if(comparison.sourceRunId!==replay.sourceRunId||comparison.runId!==replay.runId||!Array.isArray(comparison.nodes))throw new Error("Replay evidence does not match the current sample");
      const ids=[replay.sourceRunId,replay.runId];
      const runs=await Promise.allSettled(ids.map(id=>id?api(`/api/runs/${encodeURIComponent(id)}`,{silent:true}):Promise.reject(new Error("No runs produced"))));
      const side=(result,id)=>result.status==='fulfilled'&&result.value?.id===id&&(!m.projectId||runProjectId(result.value)===m.projectId)?{run:result.value}:{error:result.status==='rejected'?result.reason.message:"Run unavailable or not part of this project"};
      data={replay,comparison,source:side(runs[0],ids[0]),candidate:side(runs[1],ids[1])};
    }
    if(!evoEvidenceValid(m,request))return;
    m.evidenceCache.set(key,data);evoRenderEvidence(m,data);
  }catch(err){
    if(evoEvidenceValid(m,request)){
      host.innerHTML=`<div class="evo-evidence-empty">Failed to load evidence: ${escapeHTML(err.message)}<button type="button" class="kb-btn small" data-evo-evidence-retry>Retry</button></div>`;
      if($('#evoStoryBehavior'))$('#evoStoryBehavior').innerHTML=`${evoStorySampleResultHTML(replay)}<p>Failed to load sample <button type="button" class="kb-btn small" data-evo-evidence-retry>Retry</button></p>`;
    }
  }
}
function evoEvidenceRunLink(id,label){return id?`<a href="#" data-evo-record-run="${escapeHTML(id)}">${escapeHTML(label)}</a>`:''}
function evoNodeExcerpt(node){
  if(!node)return '<p class="evo-muted">Not reached or record unavailable</p>';
  const text=node.output||node.error||node.gateResult?.summary||node.feedback;
  const error=node.error&&node.error!==text?`<details class="evo-detail-more"><summary>Node error</summary><pre class="evo-output-excerpt">${escapeHTML(node.error)}</pre></details>`:'';
  return `${evoNodeSideHTML({status:node.status,rework:node.reworkCount,decision:node.gateResult?.decision})}${text?`<pre class="evo-output-excerpt">${escapeHTML(text)}</pre><small class="evo-muted">Record summary returned by API; may be truncated</small>`:'<p class="evo-muted">No output summary recorded</p>'}${error}`;
}
function evoHistoricalScore(score){return Number.isInteger(score)&&score>=0&&score<EVO_SCORES.length?EVO_SCORES[score]:"Not recorded"}
function evoReplaySourceChanged(replay,source){
  return !!(source.run&&(replay.sourceStatus&&source.run.status!==replay.sourceStatus||replay.sourceScore===0&&source.run.status==='succeeded'));
}
function evoReplayJudgmentHTML(replay,source){
  const before=evoHistoricalScore(replay.sourceScore),after=replay.outcome&&replay.outcome!=='blocked'?evoHistoricalScore(replay.score):"No valid results yet";
  const changed=evoReplaySourceChanged(replay,source);
  const hint={fixed:"Only means this historical sample's run score improved; it does not mean the business issue is fully resolved or published.",regressed:"This historical sample's run score dropped; check the regression cause first.",unchanged:"This sample's run score is unchanged; the outputs may still differ.",changed:"The revision changed node conclusions; human review against the feedback is required; not a confirmed fix.",blocked:"No valid verification result; cannot be considered fixed."}[replay.outcome]||"Historical verification not completed.";
  return `<div class="evo-replay-judgment"><strong>Full-run score at verification: ${escapeHTML(before)} → ${escapeHTML(after)}</strong><p>${escapeHTML(hint)}</p>${changed?'<p class="evo-bad">The original run status now differs from the verification baseline (it may have been retried); success on both sides below does not alter the historical verdict.</p>':''}<details class="evo-detail-more"><summary>How does the verdict differ from the records below?</summary><p>The verdict uses the full-run score saved when verification was created: 0 for failed, 1 for success after rework, 2 for first-pass success; improved scores are marked "Fixed". Below shows currently readable node status and outputs, not the original verification snapshot, and may change if either run is retried.</p></details></div>`;
}
function evoRenderEvidence(m,data){
  const host=$('#evoEvidenceBody');if(!host||evo.modal!==m)return;
  m.evidenceData=data;
  if($('#evoReviewWorkbench')){
    host.innerHTML=evoReviewEvidenceHTML(m,data);
    if($('#evoStoryBehavior')){evoStoryRenderBehavior(m,data);evoStoryLoadArtifacts(m,data)}
    window.AgentFlowHarnessIcons?.hydrate(host);return;
  }
  if(data.record){
    const {record,run}=data,nodes=run.nodes&&!Array.isArray(run.nodes)?run.nodes:{},ids=Object.keys(nodes);
    const chosen=ids.includes(m.evidenceNode)?m.evidenceNode:record.nodeId&&ids.includes(record.nodeId)?record.nodeId:ids.find(id=>nodes[id].status==='failed')||ids[0]||'';
    m.evidenceNode=chosen;
    host.innerHTML=`<div class="evo-evidence-context"><h3>${escapeHTML(record.issueTitle||record.runId)}</h3><small>${escapeHTML(record.workflowName||run.workflowId||'')} · ${escapeHTML(evoIssueDate(record.createdAt))}</small>${evoEvidenceRunLink(record.runId,"Open the full run ↗")}</div><div class="evo-evidence-signal"><small>Issue signal</small><p>${escapeHTML(evoProblemText(record.detail||"No signal summary"))}</p>${record.detail&&evoProblemText(record.detail)!==record.detail?`<details class="evo-detail-more"><summary>Raw error summary</summary><pre class="evo-output-excerpt">${escapeHTML(record.detail)}</pre><small class="evo-muted">Summary saved during diagnosis; may be truncated. Open the run for full logs.</small></details>`:''}</div><details class="evo-detail-more"><summary>Run input</summary><pre class="evo-output-excerpt">${escapeHTML(run.input||"Input not recorded")}</pre></details><label class="evo-evidence-node-label">Node<select class="kb-input" data-evo-evidence-node>${ids.map(id=>`<option value="${escapeHTML(id)}"${id===chosen?' selected':''}>${escapeHTML(id)}</option>`).join('')}</select></label><section class="evo-evidence-single">${evoNodeExcerpt(nodes[chosen])}</section>`;
  }else{
    const {replay,comparison,source,candidate}=data,nodes=comparison.nodes;
    const chosen=nodes.find(n=>n.id===m.evidenceNode)||nodes.find(n=>n.changed)||nodes.find(n=>n.shaped)||nodes[0];
    m.evidenceNode=chosen?.id||'';
    const reused=chosen?.reused;
    const before=source.run?.nodes?.[chosen?.id],after=candidate.run?.nodes?.[chosen?.id];
    host.innerHTML=`<div class="evo-evidence-context"><h3>Historical verification verdict & run records</h3><div>${evoStatusBadge(EVO_OUTCOMES,replay.outcome)}<span>${escapeHTML(EVO_GROUPS[replay.group]?.[0]||"Historical samples")} · this sample only</span></div></div>${evoReplayJudgmentHTML(replay,source)}<div class="evo-evidence-links">${evoEvidenceRunLink(replay.sourceRunId,'Latest original run ↗')}${evoEvidenceRunLink(replay.runId,'Draft replay run ↗')}</div>${comparison.input?`<details class="evo-detail-more"><summary>Verification input · summary</summary><pre class="evo-output-excerpt">${escapeHTML(comparison.input)}</pre></details>`:''}${replay.error?`<p class="evo-bad">${escapeHTML(replay.error)}</p>`:''}<label class="evo-evidence-node-label">Inspect node record<select class="kb-input" data-evo-evidence-node>${nodes.map(n=>`<option value="${escapeHTML(n.id)}"${n.id===chosen?.id?' selected':''} data-i18n-skip>${escapeHTML(n.name||n.id)}${n.reused?' · Reused':n.shaped?' · Affected by the draft':''}</option>`).join('')}</select></label><div class="evo-output-pair"><section><h4>Latest original run</h4><small class="evo-muted">Not the snapshot at verification time</small>${source.error?`<p class="evo-muted">Original output unavailable: ${escapeHTML(source.error)}</p>`:evoNodeExcerpt(before)}</section><section><h4>${reused?'Reused output saved by replay':'Draft replay record'}</h4>${reused?'<small class="evo-muted">This node was not re-run; output copied from original run</small>':''}${candidate.error?`<p class="evo-muted">Replay output unavailable: ${escapeHTML(candidate.error)}</p>`:reused&&!after?'<p class="evo-muted">Replay did not save the reused output for this node; latest original output is not substituted.</p>':evoNodeExcerpt(after)}</section></div>${chosen?.source?.reason||chosen?.replay?.reason?`<details class="evo-detail-more"><summary>Node verdict rationale in current records</summary>${chosen.source?.reason?`<p>Current original run record: ${escapeHTML(chosen.source.reason)}</p>`:''}${chosen.replay?.reason?`<p>Current replay record: ${escapeHTML(chosen.replay.reason)}</p>`:''}</details>`:''}`;
  }
}

// ---------- Flow steps: which stage the proposal is at from issue detection to post-publish watch ----------
const EVO_STAGES=[['diagnose',"Detect issues"],['draft',"Rewrite body"],['replay',"Replay verification"],['canary',"Small-scale trial"],['release',"Publish"],['watch',"Post-publish observation"]];
const EVO_STEP_ICON={done:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',fail:'!',stop:'×',skip:'–'};
const EVO_STEP_STATE={done:"done",active:"In progress",wait:"waiting for your decision",fail:"Not passed",stop:"Stopped",skip:"Skip",todo:"Not started"};
function evoStages(p){
  const s=p.summary||{},c=p.canary,w=p.watch;
  const st={diagnose:'done',draft:'todo',replay:'todo',canary:'todo',release:'todo',watch:'todo'};
  const note={diagnose:p.findingId?"From the issue queue":"Started manually",draft:'',replay:s.total?`${s.finished||0}/${s.total}`:'',canary:'',release:'',watch:''};
  let panel='draft';
  const until=(k,state)=>{for(const [key] of EVO_STAGES){if(key===k){st[key]=state;break}st[key]='done'}};
  const canaryNote=()=>c?`${c.percent}% · ${Math.min(c.canary?.runs||0,c.control?.runs||0)}/${c.minRuns}`:'';
  const watchStep=()=>{
    if(!w)return;
    note.watch=`${w.current?.runs||0}/${w.minRuns}`;
    st.watch={watching:'active',degraded:'fail',healthy:'done',ended:'done',rolled_back:'fail'}[w.status]||'active';
    if(w.status==='degraded')note.watch="Worse";
    if(w.status==='rolled_back'||p.status==='rolled_back')note.watch="Rolled back";
    panel='watch';
  };
  switch(p.status){
    case 'drafting':until('draft','active');note.draft="Improver generating";panel='draft';break;
    case 'validating':until('replay','active');panel='replay';break;
    case 'pending':until('canary','wait');note.replay="Approve";note.canary="Trial or direct publish";panel='replay';break;
    case 'canary':until('canary','active');note.replay="Approve";note.canary=c?.status==='passed'?"Passed · Pending full rollout":canaryNote();panel='canary';break;
    case 'released':case 'rolled_back':
      until('release','done');note.replay="Approve";
      if(!c)st.canary='skip',note.canary="Direct publish";else note.canary="Approve";
      note.release=p.releasedVersion?`v${p.releasedVersion}`:'';panel='release';
      watchStep();
      if(p.status==='rolled_back'&&!w)st.watch='fail',note.watch="Rolled back",panel='release';
      break;
    case 'failed':
      if(c){until('canary','fail');note.canary="Trial regressed";panel='canary'}
      else if(s.total){until('replay','fail');note.replay="Not passed";panel='replay'}
      else{until('draft','fail');note.draft="Generation failed";panel='draft'}
      break;
    case 'rejected':
      if(c){until('canary','stop');note.canary="Stopped";panel='canary'}
      else if(s.total&&s.finished>=s.total){until('canary','stop');note.canary="Rejected";panel='replay'}
      else if(s.total){until('replay','stop');note.replay="Cancelled";panel='replay'}
      else{until('draft','stop');note.draft="Cancelled";panel='draft'}
      break;
  }
  return {steps:EVO_STAGES.map(([k,t])=>({k,t,state:st[k],note:note[k]})),panel};
}
function evoMiniSteps(p){
  const {steps}=evoStages(p);
  const cur=[...steps].reverse().find(x=>x.state!=='todo')||steps[0];
  return `<div class="evo-mini" title="${escapeHTML(steps.map(x=>`${x.t}: ${EVO_STEP_STATE[x.state]}`).join(' → '))}">${steps.map(x=>`<i class="is-${x.state}"></i>`).join('')}<span>${escapeHTML(cur.t)} · ${escapeHTML(EVO_STEP_STATE[cur.state])}</span></div>`;
}
function evoStepperHTML(steps,selected){
  return `<ol class="evo-steps" role="tablist" aria-label="Evolution flow">${steps.map((x,i)=>{
    const icon=x.state==='active'||x.state==='wait'?'<i class="evo-step-pulse"></i>':EVO_STEP_ICON[x.state]||String(i+1);
    return `<li class="evo-step is-${x.state}${x.state!=='todo'?' is-reached':''}" style="--i:${i}"><button type="button" role="tab" data-evo-stage="${x.k}" aria-selected="${selected===x.k}"${x.state==='todo'?' disabled':''} title="${escapeHTML(`${x.t}: ${EVO_STEP_STATE[x.state]}`)}"><span class="evo-step-dot">${icon}</span><span class="evo-step-name">${escapeHTML(x.t)}</span><span class="evo-step-note">${escapeHTML(x.note||EVO_STEP_STATE[x.state])}</span></button></li>`;
  }).join('')}</ol>`;
}
// One-line current status: where we are, the conclusion, and the next step.
function evoNowHTML(p){
  const s=p.summary||{},c=p.canary,w=p.watch;
  let tone='info',text='';
  switch(p.status){
    case 'drafting':text='Improver is revising the prompt from the issues; replay starts automatically when done.';break;
    case 'validating':text=`Replaying ${s.total||0} past runs with the draft (${s.finished||0} finished). Verdict follows once complete.`;break;
    case 'pending':tone='ok';text=`${s.verdict||'Replay passed'}. Next: start a small canary trial or publish directly.`;break;
    case 'canary':tone=c?.status==='passed'?'ok':'warn';text=c?.verdict||"Trialing";break;
    case 'released':tone=w?.status==='degraded'?'err':'ok';text=w?.verdict||`Published as v${p.releasedVersion||''}`;break;
    case 'rolled_back':tone='';text=`Rolled back.${p.decisionNote?` ${p.decisionNote}`:''}`;break;
    case 'failed':tone='err';text=p.error||s.verdict||"Not passed";break;
    case 'rejected':tone='';text=`Rejected${p.decisionNote?`: ${p.decisionNote}`:''}`;break;
  }
  return text?`<div class="evo-now ${tone}">${escapeHTML(text)}</div>`:'';
}

// ---------- Replays: one card per sample showing what ran, the result, and how to interpret it ----------
const EVO_OUTCOME_HINTS={
  fixed:"Previously failed or reworked; improved with the new body.",
  regressed:"Worse with the new body; this case fails the proposal.",
  unchanged:"Same result as the original run; the new body has no side effect on this sample.",
  changed:"The new body changed the affected nodes' judgments (e.g. started rejecting or produced blocking conclusions). For feedback issues this is the desired behavior change; open the replay run to confirm the output matches expectations.",
  blocked:"The replay did not finish (timeout, stopped at a manual node, or never started); excluded from judgment.",
};
function evoScoreTone(score){return score===2?'ok':score===1?'warn':score===0?'err':''}
function evoReplayCard(r,i,pid){
  const [group,groupHint]=EVO_GROUPS[r.group]||[r.group,''];
  const running=!r.outcome;
  const after=running?(r.status==='waiting'?"Stopped at a manual node":"Replaying"):r.outcome==='changed'&&!(r.score>0)?"Produced a blocking conclusion":evoScoreLabel(r.score);
  const pill=(label,id,value,tone)=>`<${id?'a href="#"':'span'} class="evo-pill ${tone}"${id?` data-kb-run="${escapeHTML(id)}" title="Open run ${escapeHTML(id)}"`:''}><small>${label}</small><b>${escapeHTML(value)}</b></${id?'a':'span'}>`;
  const reused=(r.reusedNodes||[]).length;
  const facts=[
    r.error?`<p><b>What happened</b>${escapeHTML(r.error)}</p>`:'',
    reused?`<p><b>${'How it ran'}</b>${`Reused ${reused} upstream steps (${escapeHTML(r.reusedNodes.join(', '))}) and re-ran downstream steps with the draft.`}</p>`:`<p><b>${'How it ran'}</b>${'Re-ran the full workflow with the draft.'}</p>`,
    r.outcome&&EVO_OUTCOME_HINTS[r.outcome]?`<p><b>How to read</b>${escapeHTML(EVO_OUTCOME_HINTS[r.outcome])}</p>`:'',
  ].join('');
  return `<article class="evo-replay" style="--i:${i}">
    <header><span class="evo-replay-no">${i+1}</span><b>${escapeHTML(group)}</b><span class="evo-replay-hint">${escapeHTML(groupHint)}</span>${r.outcome?evoStatusBadge(EVO_OUTCOMES,r.outcome):kbBadge("In progress",'warn')}</header>
    <div class="evo-flow-row">${pill("Original run",r.sourceRunId,evoScoreLabel(r.sourceScore),evoScoreTone(r.sourceScore))}<span class="evo-flow${running?' is-running':''}" aria-hidden="true"><em>Re-run with new body</em><i></i></span>${pill("Replay",r.runId,r.runId?after:"Not started",running?'run':evoScoreTone(r.outcome==='changed'&&!(r.score>0)?0:r.score))}</div>
    <div class="evo-replay-facts">${facts}</div>
    ${r.runId?`<button type="button" class="kb-btn small evo-nodes-toggle" data-evo-replay-nodes="${escapeHTML(r.id)}" data-pid="${escapeHTML(pid)}" aria-expanded="false" aria-controls="evoNodes-${escapeHTML(r.id)}">Per-node comparison</button><div class="evo-nodes" id="evoNodes-${escapeHTML(r.id)}" hidden></div>`:''}
  </article>`;
}
const EVO_NODE_STATUS={succeeded:["Success",'ok'],failed:["Failed",'err'],waiting_approval:["Awaiting approval",'warn'],waiting:["Waiting",'warn'],running:["Running",'run'],skipped:["Skip",''],cancelled:["Cancelled",'']};
const EVO_DECISIONS={pass:"Approve",rework:"Send back",fail:"Failed",human:"Escalated to human"};
function evoNodeSideHTML(x){
  if(!x)return '<span class="evo-st">Not reached</span>';
  const [label,tone]=EVO_NODE_STATUS[x.status]||[x.status,''];
  const extra=[x.rework?`${x.rework} rework${x.rework===1?'':'s'}`:'',x.decision?`Decision: ${EVO_DECISIONS[x.decision]||x.decision}`:''].filter(Boolean).join(' · ');
  return `<span class="evo-st ${tone}">${escapeHTML(label)}</span>${extra?`<small>${escapeHTML(extra)}</small>`:''}`;
}
function evoNodesHTML(d){
  const rows=(d.nodes||[]).map((n,i)=>{
    const tags=`${n.shaped?'<span class="evo-tag accent">Affected by draft</span>':''}${n.reused?'<span class="evo-tag">Reused result</span>':''}${n.changed?'<span class="evo-tag warn">Changed</span>':''}`;
    const reasons=[];
    if(n.changed&&n.source?.reason)reasons.push(`Before: ${n.source.reason}`);
    if((n.changed||n.shaped)&&n.replay?.reason)reasons.push(`After: ${n.replay.reason}`);
    return `<div class="evo-node${n.shaped?' is-shaped':''}${n.changed?' is-changed':''}${n.reused?' is-reused':''}" style="--i:${i}"><div class="evo-node-name"><b>${escapeHTML(n.name)}</b>${tags}</div><div class="evo-node-side">${evoNodeSideHTML(n.source)}</div><span class="evo-node-arrow" aria-hidden="true">→</span><div class="evo-node-side">${n.reused?'<span class="evo-st">Reused</span>':evoNodeSideHTML(n.replay)}</div>${reasons.length?`<div class="evo-node-reason">${reasons.map(t=>`<p>${escapeHTML(t)}</p>`).join('')}</div>`:''}</div>`;
  }).join('');
  const changed=(d.nodes||[]).filter(n=>n.changed).length;
  return `${d.input?`<p class="evo-nodes-input"><b>Requirement for this sample</b>${escapeHTML(d.input)}</p>`:''}<div class="evo-nodes-head"><span>Node</span><span>Original run</span><span></span><span>Replay</span></div>${rows||'<div class="kb-line-note">No node records</div>'}<p class="evo-nodes-sum">${changed?`${changed} node result(s) changed`:"All node results match the original run"}</p>`;
}
async function evoToggleReplayNodes(btn){
  const host=document.getElementById(`evoNodes-${btn.dataset.evoReplayNodes}`);if(!host)return;
  const open=btn.getAttribute('aria-expanded')!=='true';
  btn.setAttribute('aria-expanded',String(open));
  btn.textContent=open?"Collapse node comparison":"Per-node comparison";
  host.hidden=!open;
  if(!open||host.dataset.loaded)return;
  host.innerHTML='<div class="kb-line-note">Loading nodes from both runs…</div>';
  try{
    const d=await api(`/api/evolution/proposals/${encodeURIComponent(btn.dataset.pid)}/replays/${encodeURIComponent(btn.dataset.evoReplayNodes)}/compare`,{silent:true});
    host.innerHTML=evoNodesHTML(d);host.dataset.loaded='1';
  }catch(err){host.innerHTML=`<div class="kb-line-note kb-err">Failed to load: ${escapeHTML(err.message)}</div>`}
}

// Two-arm comparison table: run count, first-pass success, success after rework, failed, first-pass success rate.
function evoArmsHTML(rows,minRuns,label){
  const head=["Group","Runs","First-pass success","Success after rework","Failed","First-pass success rate"];
  const line=([name,a])=>`<div class="evo-arm" role="row"><span role="cell">${name}</span><b role="cell">${a?.runs||0}${minRuns?`<small>/${minRuns}</small>`:''}</b><b role="cell" class="kb-ok">${a?.clean||0}</b><b role="cell" class="kb-warn">${a?.reworked||0}</b><b role="cell" class="kb-err">${a?.failed||0}</b><b role="cell">${a?.runs?evoPct(a.rate):'—'}</b></div>`;
  return `<div class="evo-arms" role="table" aria-label="${escapeHTML(label)}"><div class="evo-arm evo-arm-head" role="row">${head.map(h=>`<span role="columnheader">${h}</span>`).join('')}</div>${rows.map(line).join('')}</div>`;
}
function evoCanaryHTML(c){
  const ended=c.endedAt&&!String(c.endedAt).startsWith('0001');
  const meta=`${c.percent}% new runs on draft · min ${c.minRuns} per arm${c.auto?' · L3 auto':''} · started ${relativeTime(c.startedAt)}${ended?` · ended ${relativeTime(c.endedAt)}`:''}`;
  return `${kbCaption(`Canary · ${meta}`)}<div class="evo-trial-head">${evoStatusBadge(EVO_CANARY_STATUS,c.status)}<span>Chance draft is worse than live <b class="${c.probWorse>=0.8?'kb-err':''}">${evoPct(c.probWorse)}</b></span></div>${evoArmsHTML([["Revised body",c.canary],["Live body",c.control]],c.minRuns,"Trial comparison")}`;
}
function evoWatchHTML(w){
  const meta=`v${w.prevVersion||'?'} → v${w.version} · min ${w.minRuns} runs · started ${relativeTime(w.startedAt)}`;
  return `${kbCaption(`Post-release watch · ${meta}`)}<div class="evo-trial-head">${evoStatusBadge(EVO_WATCH_STATUS,w.status)}<span>Chance new version is worse than previous <b class="${w.probWorse>=0.9?'kb-err':''}">${evoPct(w.probWorse)}</b></span></div>${evoArmsHTML([[`Before v${w.prevVersion||'?'}`,w.baseline],[`After v${w.version}`,w.current]],0,"Before vs after publish")}`;
}
function evoCanaryFormHTML(pid){
  const opts=(list,def,unit)=>list.map(v=>`<option value="${v}"${v===def?' selected':''}>${v}${unit}</option>`).join('');
  return `<p class="evo-review-trial-hint">Applies only to new runs started afterwards.</p><div class="kb-field evo-canary-form"><label for="evoCanaryPercent">Trial traffic / samples per arm</label><div class="kb-field-pair"><select id="evoCanaryPercent" class="kb-input" aria-label="Trial percentage">${opts(EVO_CANARY_PERCENTS,50,"% of new runs")}</select><select id="evoCanaryMinRuns" class="kb-input" aria-label="Min runs per arm">${opts(EVO_CANARY_MIN_RUNS,5,' runs')}</select></div></div><button type="button" class="kb-btn primary evo-canary-go" data-evo-canary="${escapeHTML(pid)}">${evoReviewIcon('play')}Start trial</button>`;
}

// Per-stage detail panel; only one is displayed at a time in the drawer.
function evoStagePanelHTML(p,k){
  const s=p.summary||{};
  switch(k){
    case 'diagnose':
      return `<p class="evo-panel-lead">The improver found the issues below in recent runs and rewrote the body of "${escapeHTML(evoProductName(p.assetName||p.assetId,p.assetKind,p.assetId))}" accordingly.</p>${p.rationale?`${kbCaption("Why change")}<p class="evo-rationale">${escapeHTML(p.rationale)}</p>`:'<div class="kb-line-note">No rationale recorded</div>'}<p class="evo-panel-meta">${p.model?`Model ${escapeHTML(p.model)} · `:''}started ${relativeTime(p.createdAt)}</p>`;
    case 'draft':{
      if(!p.candidateContent)return `<div class="kb-line-note">${p.status==='drafting'?"The improver is rewriting the body…":"The improver did not return a revised body"}</div>`;
      const d=evoDiffStats(p.baseContent,p.candidateContent);
      return `<div class="evo-change-sum"><span class="kb-ok">+${d.add} lines</span><span class="kb-err">−${d.del} lines</span><span>Green marks additions, red strikethrough marks deletions; changed words within a line are highlighted</span></div>${evoDiffHTML(p.baseContent,p.candidateContent)}`;
    }
    case 'replay':{
      const replays=p.replays||[];
      if(!replays.length)return '<div class="kb-line-note">Replay has not started yet</div>';
      const counts=[["Fixed",s.fixed,'ok'],["Regression",s.regressed,'err'],["No change",s.unchanged,''],["Conclusion changed",s.changed,'info'],["Blocking",s.blocked,'warn']].filter(([,v])=>v);
      return `<p class="evo-panel-lead">Selected ${s.total||replays.length} historical runs, re-ran them with the revised body for "${escapeHTML(evoProductName(p.assetName||p.assetId,p.assetKind,p.assetId))}", and compared each result against the original.</p><div class="evo-count-row">${counts.map(([l,v,t])=>kbBadge(`${l} ${v}`,t)).join('')}<span>Completed ${s.finished||0}/${s.total||0}</span></div>${replays.map((r,i)=>evoReplayCard(r,i,p.id)).join('')}`;
    }
    case 'canary':
      if(p.canary)return p.status==='canary'&&evo.modal?.proposalId===p.id?evoReviewTrialHTML(p):evoCanaryHTML(p.canary);
      if(p.status==='pending'&&s.passed&&p.candidateContent)return evo.modal?.proposalId===p.id?'<p class="evo-panel-lead">Replay passed; ready to start a small-scale trial.</p>':evoCanaryFormHTML(p.id);
      if(p.status==='released'||p.status==='rolled_back')return '<div class="kb-line-note">No trial was run; published directly after replay passed.</div>';
      return '<div class="kb-line-note">No trial was run.</div>';
    case 'release':
      return `<p class="evo-panel-lead">${p.releasedVersion?`The revised body has been written to the asset as immutable version <b class="mono">v${p.releasedVersion}</b>, which subsequent runs will use.`:"Not published yet."}</p>${p.decidedAt?`<p class="evo-panel-meta">${relativeTime(p.decidedAt)} · ${p.decidedBy?"Handled by a person":"Handled by the system"}</p>`:''}${p.decisionNote?`${kbCaption('Decision note')}<p class="evo-rationale">${escapeHTML(p.decisionNote)}</p>`:''}`;
    case 'watch':
      return p.watch?evoWatchHTML(p.watch)+(p.status==='released'&&evo.modal?.proposalId===p.id?evoReviewTrafficHTML(p):''):'<div class="kb-line-note">No post-publish observation records.</div>';
  }
  return '';
}
function evoSyncTraffic(){
  const m=evo.modal,p=m?.proposal,block=$('#evoStagePanel #evoTrafficBlock');
  if(!block)return;
  const v=m?.liveVersion,verified=!!v?.liveHash&&p?.id===evo.drawerProposal?.id;
  const trial=verified&&p.status==='canary'&&p.baseHash===v.liveHash;
  const release=verified&&p.status==='released'&&!!p.releasedVersion&&p.releasedVersion===v.currentVersion&&!v.drifted;
  block.hidden=!(trial||release);
  const button=block.querySelector('[data-evo-traffic-apply]');
  if(button)button.disabled=!trial||p.canary?.status!=='running'||!!evoGroupForAsset(p)?.conflict;
}
function evoRefreshProcessTrial(p){
  const prev=evo.drawerProposal,stage=evo.stage;
  if(!kbDrawerIsOpen()||!$('#evoStagePanel')||prev?.id!==p.id)return;
  evo.drawerProposal=p;
  if(!['canary','watch'].includes(stage)||
    (prev.status===p.status&&JSON.stringify(prev[stage])===JSON.stringify(p[stage])))return;
  const select=$('#evoTrafficPercent'),value=select?.value,focused=document.activeElement===select;
  evoSelectStage(stage);
  const next=$('#evoTrafficPercent');
  if(next&&value&&prev.canary?.percent===p.canary?.percent)next.value=value;
  if(next&&focused)evo.modal.trafficFocus=next;
}
function evoSelectStage(k){
  const p=evo.drawerProposal;if(!p)return;
  evo.stage=k;
  $$('#kbDrawer .evo-steps [data-evo-stage]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.evoStage===k)));
  const host=$('#evoStagePanel');
  if(host){host.innerHTML=evoStagePanelHTML(p,k);evoSyncTraffic();window.AgentFlowHarnessIcons?.hydrate(host);host.classList.remove('is-in');void host.offsetWidth;host.classList.add('is-in')}
}

async function evoOpenProposalProcess(id,stage){
  const seq=evoDrawerOpen("Full handling process",'',`<div class="kb-empty">Loading proposal…</div>`,'',{openerKey:`proposal:${id}`,wide:true});
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(id)}`,{silent:true});
    if(!evoDrawerLive(seq))return;
    const s=p.summary||{};
    const {steps,panel:current}=evoStages(p),panel=stage||current;
    evo.drawerProposal=p;evo.stage=panel;
    const body=`${evoStepperHTML(steps,panel)}${evoNowHTML(p)}<section id="evoStagePanel" class="evo-stage-panel is-in" role="tabpanel">${evoStagePanelHTML(p,panel)}</section>`;
    const canCanary=p.status==='pending'&&s.passed&&!!p.candidateContent;
    const asset=`<button type="button" class="kb-btn" data-evo-asset="${escapeHTML(p.assetKind)}" data-id="${escapeHTML(p.assetId)}">Versions</button>`;
    const pid=escapeHTML(p.id);
    let foot=asset;
    if(p.status==='pending')foot=`<button type="button" class="kb-btn quiet" data-evo-reject="${pid}">Reject</button>${asset}<button type="button" class="kb-btn" data-evo-canary="${pid}"${canCanary?'':' disabled'}>Start trial</button><button type="button" class="kb-btn primary" data-evo-approve="${pid}"${s.passed?'':' disabled'}>Publish directly</button>`;
    else if(p.status==='canary')foot=`<button type="button" class="kb-btn quiet" data-evo-reject="${pid}" data-trial="1">Stop trial</button>${asset}<button type="button" class="kb-btn primary" data-evo-approve="${pid}" data-trial="${p.canary?.status==='passed'?'passed':'running'}"${p.canary?.status==='passed'?'':' disabled'}>Full rollout</button>`;
    else if(p.status==='validating'||p.status==='drafting')foot=`<button type="button" class="kb-btn quiet" data-evo-reject="${pid}">Cancel proposal</button>${asset}`;
    else if(p.status==='released'&&(p.watch?.status==='watching'||p.watch?.status==='degraded')&&p.watch.prevVersion)foot=`${asset}<button type="button" class="kb-btn${p.watch.status==='degraded'?' primary':''}" data-evo-rollback="${p.watch.prevVersion}" data-kind="${escapeHTML(p.assetKind)}" data-id="${escapeHTML(p.assetId)}">Roll back to v${p.watch.prevVersion}</button>`;
    else if(p.status==='failed'&&p.candidateContent&&typeof isPlatformAdmin==='function'&&isPlatformAdmin())foot=`${asset}<button type="button" class="kb-btn" data-evo-approve="${pid}" data-force="1" title="Platform admins only: skip replay check and publish directly">Force publish</button>`;
    const sub=`${evoKindLabel(p.assetKind)} · ${escapeHTML(evoProductName(p.assetName||p.assetId,p.assetKind,p.assetId))} · ${evoStatusBadge(EVO_PROPOSAL_STATUS,p.status)}${p.model?` · ${escapeHTML(p.model)}`:''}`;
    evoDrawerOpen(p.title||"Improvement proposal",sub,body,foot,{wide:true});
    evoSyncTraffic();
  }catch(err){if(evoDrawerLive(seq))$('#kbDrawerBody').innerHTML=`<div class="kb-empty">Failed to load: ${escapeHTML(err.message)}</div>`}
}

async function evoOpenAsset(kind,id,selected=0){
  const seq=evoDrawerOpen("Version timeline",'',`<div class="kb-empty">Loading versions…</div>`,'',{openerKey:`asset:${evoAssetKey(kind,id)}`,wide:true});
  try{
    const v=await api(`/api/evolution/assets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/versions`,{silent:true});
    if(!evoDrawerLive(seq))return;
    const versions=v.versions||[];
    const pick=versions.find(x=>x.version===selected)||null;
    const rows=versions.map(x=>{
      const desc=`${escapeHTML(EVO_SOURCES[x.source]||x.source)}${x.note?` · ${escapeHTML(x.note)}`:''} · ${relativeTime(x.createdAt)}`;
      const side=`${x.current?kbBadge("Current",'ok'):''}${x.source==='evolution'&&x.proposalId?`<button type="button" class="kb-btn small" data-evo-proposal="${escapeHTML(x.proposalId)}">Proposal</button>`:''}<button type="button" class="kb-btn small" data-evo-version="${x.version}" data-kind="${escapeHTML(kind)}" data-id="${escapeHTML(id)}" aria-pressed="${pick?.version===x.version}">Compare</button>${x.current?'':`<button type="button" class="kb-btn small" data-evo-rollback="${x.version}" data-kind="${escapeHTML(kind)}" data-id="${escapeHTML(id)}">Roll back to this version</button>`}`;
      return kbRow(kbText(`<span class="mono">v${x.version}</span> <span class="mono evo-hash">${escapeHTML((x.hash||'').slice(0,8))}</span>`,desc),side,{cls:`evo-version${pick?.version===x.version?' is-selected':''}`});
    }).join('');
    const drift=v.drifted?'<div class="kb-note">Current body is not in version history (edited outside the evolution flow); before the next publish or rollback, it will be recorded as a "Manual edit" version.</div>':'';
    const sopAssets=typeof evoSOPState!=='undefined'&&evoSOPState.view?.detail?.assets?.length>1?evoSOPState.view.detail.assets:null;
    const switcher=sopAssets?`<div class="evo-sop-seg" role="tablist" aria-label="Switch LOOP role or rule" style="margin-bottom:10px">${sopAssets.map(a=>`<button type="button" role="tab" data-evo-asset="${escapeHTML(a.kind)}" data-id="${escapeHTML(a.id)}" aria-pressed="${a.kind===kind&&a.id===id}">${escapeHTML(evoProductName(a.name||a.id,a.kind,a.id))}${a.currentVersion?` v${a.currentVersion}`:''}</button>`).join('')}</div>`:'';
    const compare=pick?`${kbCaption(`v${pick.version} → Current body`)}${evoDiffHTML(pick.content,v.liveContent)}`:`${kbCaption("Current body")}<pre class="kb-pre evo-content">${escapeHTML(v.liveContent||'')}</pre>`;
    const level=(EVO_LEVELS.find(([l])=>l===v.level)||[])[1]||'';
    const body=`${switcher}${drift}${kbCaption(`Versions · ${versions.length}${level?` · Autonomy ${escapeHTML(level)}`:''}`)}${rows||'<div class="kb-line-note">No version records yet; the current body will be recorded as baseline v1 on first publish or rollback.</div>'}${compare}`;
    const canPropose=v.level>=2;
    const inSop=typeof evoSOPState!=='undefined'&&!!evoSOPState.view;
    const foot=inSop?'':`<button type="button" class="kb-btn primary" data-evo-propose-asset="${escapeHTML(kind)}" data-id="${escapeHTML(id)}"${canPropose?'':' disabled title="Autonomy level below L2"'}>Generate proposal</button>`;
    evoDrawerOpen(evoProductName(v.assetName||id,kind,id),`${evoKindLabel(kind)} · Current ${v.currentVersion?`v${v.currentVersion}`:"Not registered"}`,body,foot,{wide:true});
  }catch(err){if(evoDrawerLive(seq))$('#kbDrawerBody').innerHTML=`<div class="kb-empty">Failed to load: ${escapeHTML(err.message)}</div>`}
}

// ---------- Actions ----------
async function evoAfterChange(openProposal='',context={pid:evo.projectId,detail:evo.modal}){
  await evoRefresh();
  if(context.pid!==evoProjectId()||!evoActive())return;
  if(openProposal&&context.detail&&evo.modal===context.detail&&context.detail.proposalId!==openProposal){
    evoSchedulePoll();
    evoOpenProposal(openProposal);
  }else await evoRender();
}

async function evoDiagnose(btn){
  if(!evo.projectId)return toast("Select a project first",'warn');
  if(evo.diagnosing)return;
  const pid=evo.projectId;evo.diagnosing=true;
  evo.checkError='';evoHomeSyncChecking();
  if(btn)btn.disabled=true;
  try{
    const res=await api('/api/evolution/diagnose',{method:'POST',body:JSON.stringify({projectId:pid})});
    const fix=(res.findings||[]).filter(f=>f.triage?.verdict==='fix').length;
    toast(`Diagnosis complete: ${res.runs||0} runs, ${(res.findings||[]).length} issues (${fix} worth fixing${res.archived?`, ${res.archived} auto-archived`:''})`,'ok');
    if(pid===evoProjectId()){evo.lastCheck={projectId:pid,runs:res.runs||0,findings:(res.findings||[]).length,at:new Date().toISOString()};evo.selected.clear();await evoAfterChange()}
  }catch(err){if(pid===evoProjectId()){evo.checkError=err.message;if(!evo.modal)evoRender()}toast(err.message,'err')}
  finally{evo.diagnosing=false;evoHomeSyncChecking();if(btn?.isConnected)btn.disabled=false}
}
async function evoReload(btn){
  if(!evo.projectId)return toast("Select a project first",'warn');
  btn.disabled=true;
  try{await evoRefresh();evoRender()}finally{btn.disabled=false}
}
async function evoSnoozeSelected(btn){
  if(evo.busy.has('batch'))return;
  const pid=evo.projectId,selected=evoFilteredIssues().filter(r=>evo.selected.has(evoIssueKey(r))),findings=[...new Map(selected.map(r=>[r.f.id,r.f])).values()];
  if(!findings.length)return;
  if(findings.some(f=>f.status!=='open'))return toast("Only pending assets can be deferred; deselect proposed or closed issues",'warn');
  if(!await afConfirm({title:'Snooze selected assets',message:`Snooze ${findings.length} assets for 7 days? This includes all errors on those assets, not only the selected group.`,confirmText:'Snooze 7 days'}))return;
  if(pid!==evoProjectId())return;
  evo.busy.add('batch');btn.disabled=true;
  try{
    let failed=0;
    for(const f of findings){try{await api(`/api/evolution/findings/${encodeURIComponent(f.id)}/snooze`,{method:'POST',body:JSON.stringify({days:7})})}catch{failed++}}
    toast(failed?`Snoozed ${findings.length-failed} assets; ${failed} failed — refresh to retry`:`Snoozed ${findings.length} assets`,failed?'warn':'ok');
    if(pid===evoProjectId()){evo.selected.clear();await evoAfterChange()}
  }finally{evo.busy.delete('batch');btn.disabled=false}
}

async function evoPropose(payload,btn){
  if(btn)btn.disabled=true;
  const pid=evo.projectId,modal=evo.modal,drawerSeq=kb.drawer.seq;
  const live=()=>pid===evoProjectId()&&evoActive()&&evo.modal===modal&&kb.drawer.seq===drawerSeq;
  try{
    const p=await api('/api/evolution/proposals',{method:'POST',body:JSON.stringify({projectId:pid,...payload})});
    const queued=p.queued||p.status==='queued',item=p.queue||p;
    toast(queued?"Queued for later improvement; the current revision is unaffected":p.status&&p.status!=='drafting'?"Linked to the current improvement; no parallel revision opened":"Revision body generation started; replay runs automatically when done",'ok');
    if(pid!==evoProjectId())return;
    await evoRefresh();
    if(live()){if(queued){evoRender();evoOpenQueue(item.assetKind||payload.assetKind||modal?.row?.f.assetKind,item.assetId||payload.assetId||modal?.row?.f.assetId)}else evoOpenProposal(p.id)}
    else if(!evo.modal)evoRender();
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoDismiss(id){
  const modal=evo.modal,pid=evo.projectId,drawerSeq=kb.drawer.seq;
  const reason=await afPrompt({title:"Ignore asset issues",message:'This ignores all errors on this asset from this diagnosis, not just the current category. They may reappear after another diagnosis.\n\nReason (optional):',defaultValue:''});
  if(reason===null||reason===undefined)return;
  try{
    await api(`/api/evolution/findings/${encodeURIComponent(id)}/dismiss`,{method:'POST',body:JSON.stringify({reason:String(reason).trim()})});
    if(evo.modal===modal)evoCloseFinding();
    if(kb.drawer.seq===drawerSeq)evoDrawerClose();
    toast("Ignored",'ok');
    if(pid===evoProjectId())await evoAfterChange();
  }catch(err){toast(err.message,'err')}
}

async function evoSnooze(id,days,btn){
  if(btn)btn.disabled=true;
  const modal=evo.modal;
  try{
    await api(`/api/evolution/findings/${encodeURIComponent(id)}/snooze`,{method:'POST',body:JSON.stringify({days})});
    toast(days?`Snoozed for ${days} days`:'Unsnoozed','ok');
    await evoAfterChange();
    if(modal&&evo.modal===modal)evoOpenFinding(id,modal.row.key);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoApprove(id,force,btn,trial=''){
  const context={pid:evo.projectId,detail:evo.modal};
  let title=force?"Force publish":"Confirm publish";
  let message=force?"Replay did not pass judgment. Force publish writes the revised body into the asset and records a new version. Continue?":"After publish the revised body is written into the asset as a new immutable version that subsequent runs use; old and new versions keep being compared and you can roll back anytime.";
  if(trial){
    title="Full rollout";
    message=trial==='passed'?"Trial passed: the revision is no worse than the live body on real runs. Full rollout writes it into the asset as a new version that subsequent runs use, followed by post-publish observation.":"The trial has no conclusion yet (not enough runs). Rolling out fully anyway writes the revision into the asset and ends the trial. Continue?";
  }
  const note=await afPrompt({title,message:`${message}\n\nNote (optional):`,defaultValue:''});
  if(note===null||note===undefined)return;
  if(context.pid!==evoProjectId()||context.detail!==evo.modal||!evoActive())return;
  if(btn)btn.disabled=true;
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(id)}/approve`,{method:'POST',body:JSON.stringify({note,force:!!force})});
    toast(`Published v${p.releasedVersion||''}; entering post-release watch`,'ok');
    await evoAfterChange(p.id,context);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoStartCanary(id,btn){
  const context={pid:evo.projectId,detail:evo.modal};
  const form=$('#evoDetailCanary');
  if(form&&!form.open){if(!form.querySelector('[data-evo-canary]')?.disabled){form.showModal();$('#evoCanaryPercent')?.focus()}return}
  if(!$('#evoCanaryPercent')){evoSelectStage('canary');$('#evoCanaryPercent')?.focus();return}
  const percent=Number($('#evoCanaryPercent')?.value)||50,minRuns=Number($('#evoCanaryMinRuns')?.value)||5;
  form?.close();
  const note=await afPrompt({title:'Start canary',message:`${percent}% of new runs will use the draft and the rest will use the live version. Arms are compared after ${minRuns} runs each. The live asset stays unchanged until full rollout.\n\nNote (optional):`,defaultValue:''});
  if(note===null||note===undefined)return;
  if(context.pid!==evoProjectId()||context.detail!==evo.modal||!evoActive())return;
  if(btn)btn.disabled=true;
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(id)}/approve`,{method:'POST',body:JSON.stringify({mode:'canary',percent,minRuns,note})});
    toast("Trial started",'ok');
    await evoAfterChange(p.id,context);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoReject(id,btn,trial=false){
  const context={pid:evo.projectId,detail:evo.modal};
  const note=await afPrompt(trial?{title:'Stop canary',message:'New runs will stop using the draft (in-progress runs are unaffected), the proposal will be rejected, and the issue returns to the queue. Reason (optional):',defaultValue:''}:{title:'Reject proposal',message:'In-progress replays will be cancelled and the issue returns to the queue. Reason (optional):',defaultValue:''});
  if(note===null||note===undefined)return;
  if(btn)btn.disabled=true;
  try{await api(`/api/evolution/proposals/${encodeURIComponent(id)}/reject`,{method:'POST',body:JSON.stringify({note})});toast(trial?"Trial terminated":"Rejected",'ok');await evoAfterChange(id,context)}
  catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoRollback(kind,id,version,btn){
  const note=await afPrompt({title:`Roll back to v${version}`,message:'Writes this version back to the asset as a new rollback version; completed runs are unaffected. Note (optional):',defaultValue:''});
  if(note===null||note===undefined)return;
  if(btn)btn.disabled=true;
  try{
    const v=await api(`/api/evolution/assets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/rollback`,{method:'POST',body:JSON.stringify({version,note})});
    toast(`Rolled back; now at v${v.version}`,'ok');
    await evoRefresh();
    if(typeof evoSOPState!=='undefined'&&evoSOPState.view&&typeof evoSOPLoadDetail==='function'){
      await evoSOPLoadDetail(evoSOPState.view);
    }else{
      evoRender();
    }
    evoOpenAsset(kind,id);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoSetLevel(kind,id,level){
  const key=evoAssetKey(kind,id);if(evo.busy.has(key))return;
  evo.busy.add(key);evoRender();
  try{await api(`/api/evolution/policies/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,{method:'PUT',body:JSON.stringify({level})});toast("Autonomy level updated",'ok')}
  catch(err){toast(err.message,'err')}
  finally{evo.busy.delete(key);await evoRefresh();evoRender()}
}

async function evoUnpin(runId,btn){
  if(btn)btn.disabled=true;
  try{await api(`/api/runs/${encodeURIComponent(runId)}/pin-sample`,{method:'DELETE'});toast('Sample removed','ok');await evoAfterChange()}
  catch(err){toast(evoPinError(err),'err');if(btn)btn.disabled=false}
}

// Map legacy Chinese pin-sample API error responses to English.
const EVO_PIN_ERRORS={
  '\u8be5\u8fd0\u884c\u6ca1\u6709\u6240\u5c5e\u9879\u76ee':'This run does not belong to a project',
  '\u53ea\u80fd\u628a\u6210\u529f\u7684\u4e1a\u52a1\u8fd0\u884c\u8bbe\u4e3a\u56de\u5f52\u6837\u672c':'Only successful business runs (not evolution replays) can be pinned as regression samples',
};
function evoPinError(err){
  const message=String(err?.message||'');
  return EVO_PIN_ERRORS[message]||message;
}

// ---------- Run details: feedback, pin sample, replay badge ----------
function evoDecorateRunDetail(host,r){
  if(!host||!r)return;
  if(r.executionContext?.purpose==='evolution_replay'){
    host.querySelector('.run-header-meta')?.insertAdjacentHTML('afterbegin',`<span class="run-meta-chip evo-replay-chip" title="${'A replay run of the revised prompt: it delivers no requirement, sends no notifications and is not counted in metrics.'}">${'Evolution replay'}</span>`);
    return;
  }
  if((r.executionContext?.evolutionCanaryIds||[]).length)host.querySelector('.run-header-meta')?.insertAdjacentHTML('afterbegin',`<span class="run-meta-chip evo-replay-chip" title="${'This run joined an evolution trial: candidate assets ran the revised prompt and its result counts toward the trial comparison.'}">${'Evolution trial'}</span>`);
  if(!['succeeded','failed','cancelled'].includes(r.status)||!r.executionContext?.projectId)return;
  const actions=host.querySelector('.run-header-actions');if(!actions)return;
  actions.insertAdjacentHTML('afterbegin',`<button class="button ghost small" data-evo-feedback="${escapeHTML(r.id)}" title="${'Report the problem to the RSI workbench to help diagnose roles and rules.'}">${'Report an issue'}</button><button class="button ghost small" data-evo-pin="${escapeHTML(r.id)}" title="${'Every evolution proposal replays this run.'}">${'Pin as regression sample'}</button>`);
  actions.querySelector('[data-evo-feedback]')?.addEventListener('click',async ev=>{
    const btn=ev.currentTarget,nodeId=state.selectedRunNode||'';
    const detail=await afPrompt({title:'Report an issue',message:'Describe the expected result, the actual result and what should improve. It is filed as an issue on the related role.',defaultValue:'',multiline:true});
    if(!detail||!String(detail).trim())return;
    btn.disabled=true;
    try{
      const result=await api(`/api/runs/${encodeURIComponent(r.id)}/feedback`,{method:'POST',body:JSON.stringify({detail:String(detail).trim(),nodeId})});
      if(result.findingId&&evo.projectId===result.projectId)evo.lastCheck=null;
      if(btn.isConnected){
        host.querySelector('.evo-feedback-result')?.remove();
        const notice=document.createElement('div');notice.className='evo-feedback-result';notice.setAttribute('role','status');
        notice.innerHTML=`<span>${escapeHTML(result.message||'Feedback saved; check the RSI workbench after the recent runs.')}</span>${result.findingId?`<button type="button">${'View issue ↗'}</button>`:''}`;
        notice.querySelector('button')?.addEventListener('click',()=>evoOpenFeedbackFinding(result));host.prepend(notice);
      }
      toast(result.findingId?'Feedback filed in the RSI workbench':'Feedback saved; see the notice above','ok');
    }catch(err){toast(err.message,'err')}
    finally{btn.disabled=false}
  });
  actions.querySelector('[data-evo-pin]')?.addEventListener('click',async ev=>{
    const btn=ev.currentTarget;
    const note=await afPrompt({title:'Pin as regression sample',message:'Note (optional): why this run is worth keeping:',defaultValue:''});
    if(note===null||note===undefined)return;
    btn.disabled=true;
    try{await api(`/api/runs/${encodeURIComponent(r.id)}/pin-sample`,{method:'POST',body:JSON.stringify({note})});toast('Pinned as a regression sample','ok')}
    catch(err){toast(evoPinError(err),'err')}
    finally{btn.disabled=false}
  });
}

async function evoOpenFeedbackFinding(result){
  const pid=result.projectId;
  if(state.projectFilter!==pid){
    const picker=$('#projectSwitcher');
    if(!picker?.onchange||![...picker.options].some(o=>o.value===pid))return toast('Switch to the run\'s project first, then open the RSI workbench','warn');
    await picker.onchange({target:{value:pid}});
    if(state.projectFilter!==pid)return;
  }
  switchView('evolution');await renderEvolutionView();
  if(evoActive()&&evoProjectId()===pid&&!evo.error)evoOpenFinding(result.findingId,result.clusterId||'');
}

// ---------- Global interactions ----------
document.addEventListener('click',e=>{
  if(e.target.closest('#evoDiagnose'))return evoDiagnose(e.target.closest('#evoDiagnose'));
  if(e.target.closest('#evoRefresh'))return evoReload(e.target.closest('#evoRefresh'));
  const menu=e.target.closest('.evo-row-menu');
  document.querySelectorAll('.evo-row-menu[open]').forEach(m=>{if(m!==menu||!e.target.closest('summary'))m.open=false});
  const scope=e.target.closest('#evolutionView, #kbDrawer');if(!scope)return;
  const progress=e.target.closest('[data-evo-progress-target]');
  if(progress){
    const target=document.getElementById(progress.dataset.evoProgressTarget)||$('#evoProblemEvidenceDetails');
    if(target?.tagName==='DETAILS')target.open=true;
    target?.scrollIntoView?.({block:'nearest'});
    return;
  }
  const stage=e.target.closest('[data-evo-progress-stage]');
  if(stage&&evo.modal?.proposalId)return evoOpenProposalProcess(evo.modal.proposalId,stage.dataset.evoProgressStage);
  const example=e.target.closest('[data-evo-source-example]');
  if(example&&evo.modal){
    const m=evo.modal,kind=example.dataset.evoSourceExample,host=$('#evoStorySourceExample');
    m.sourceKind=m.sourceKind===kind?'':kind;
    host.innerHTML=evoStorySourceExampleHTML(evoStoryCurrentIssues(m,m.proposal),m.sourceKind);
    host.hidden=!m.sourceKind;
    $$('[data-evo-source-example]').forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.evoSourceExample===m.sourceKind)));
    return;
  }
  const openSources=e.target.closest('[data-evo-open-sources]');
  if(openSources){
    const sources=$('#evoSourceDetails');
    if(sources){sources.open=true;sources.querySelector('summary').focus()}
    return;
  }
  const detailTab=e.target.closest('[data-evo-detail-tab]');if(detailTab)return evoSetDetailTab(detailTab.dataset.evoDetailTab);
  if(e.target.closest('[data-evo-list-back]'))return evoBack();
  if(e.target.closest('[data-evo-reload]'))return renderEvolutionView();
  if(e.target.closest('[data-evo-review-regressions]')&&evo.modal){const m=evo.modal,r=m.proposal?.replays?.find(r=>r.outcome==='regressed');if(r){m.compareFilter='regressed';evoRenderComparisonList(m);return evoOpenStoryEvidence({type:'replay',id:r.id},e.target.closest('[data-evo-review-regressions]'))}}
  const evidenceRun=e.target.closest('[data-evo-evidence-run]');if(evidenceRun&&!evidenceRun.disabled)return evoOpenStoryEvidence({type:'run',id:evidenceRun.dataset.evoEvidenceRun},evidenceRun);
  const evidenceReplay=e.target.closest('[data-evo-evidence-replay]');if(evidenceReplay)return evoSelectEvidence({type:'replay',id:evidenceReplay.dataset.evoEvidenceReplay},true,true);
  if(e.target.closest('[data-evo-evidence-retry]')&&evo.modal?.evidence){const m=evo.modal;m.evidenceCache.delete(`${m.evidence.type}:${m.evidence.id}`);return evoSelectEvidence(m.evidence)}
  const sampleFilter=e.target.closest('[data-evo-sample-filter]');if(sampleFilter&&evo.modal){evo.modal.compareFilter=sampleFilter.dataset.evoSampleFilter;evoRenderComparisonList(evo.modal);$(`[data-evo-sample-filter="${evo.modal.compareFilter}"]`)?.focus({preventScroll:true});return}
  const section=e.target.closest('[data-evo-list-section]');
  if(section){
    evo.list.section=section.dataset.evoListSection;evo.list.page=0;evoUpdateWorkspaceTasks();
    $('[data-evo-list-section][aria-pressed="true"]')?.focus({preventScroll:true});return;
  }
  if(e.target.closest('[data-evo-list-reset]')){
    Object.assign(evo.list,{status:'all',sop:'',q:'',page:0});evoUpdateWorkspaceTasks();
    $('[data-evo-task-search]')?.focus();return;
  }
  const unifiedPage=e.target.closest('[data-evo-unified-page]');
  if(unifiedPage&&!unifiedPage.disabled){evo.list.page=Number(unifiedPage.dataset.evoUnifiedPage);evoUpdateHomeResults();$('#evoUnifiedList button')?.focus();return}
  const rediagnose=e.target.closest('[data-evo-rediagnose]');if(rediagnose&&!rediagnose.disabled)return evoDiagnose(rediagnose);
  const open=e.target.closest('[data-evo-open]');if(open)return evoOpenFinding(open.dataset.evoOpen,open.dataset.cluster);
  if(e.target.closest('[data-evo-change-decisions]')){evo.tab='proposals';evo.changes={q:'',status:'decide',page:0};evoRender();$('#evoTab-proposals')?.focus({preventScroll:true});return}
  const changePage=e.target.closest('[data-evo-change-page]');
  if(changePage&&!changePage.disabled){evo.changes.page=Number(changePage.dataset.evoChangePage);evoUpdateChanges();$('#evoChangeList [data-evo-change-page]:not(:disabled)')?.focus({preventScroll:true});return}
  const assetGroup=e.target.closest('[data-evo-asset-group]');if(assetGroup)return evoOpenAssetGroup(assetGroup.dataset.evoAssetGroup);
  const process=e.target.closest('[data-evo-process]');if(process){return evoOpenProposalProcess(process.dataset.evoProcess)}
  if(e.target.closest('[data-evo-detail-refresh]')){const m=evo.modal;if(m?.proposalId){m.evidenceCache.clear();return evoLoadDetailProposal(m)}return;}
  const listPage=e.target.closest('[data-evo-list-page]');
  if(listPage&&!listPage.disabled){evo.page=Number(listPage.dataset.evoListPage);evoUpdateIssueList();$('#evoIssueList [aria-current="page"]')?.focus({preventScroll:true});return}
  if(e.target.closest('[data-evo-clear-selection]')){evo.selected.clear();evoUpdateIssueList();$('#evoIssueList [data-evo-select-page]')?.focus({preventScroll:true});return}
  const batch=e.target.closest('[data-evo-batch-snooze]');if(batch&&!batch.disabled)return evoSnoozeSelected(batch);
  if(scope.id==='kbDrawer'&&!evoDrawerOwned())return;
  if(e.target.id==='evoFindingModal'||e.target.closest('[data-evo-close]'))return evoCloseFinding();
  const record=e.target.closest('[data-evo-record-run]');
  if(record){
    e.preventDefault();
    evoCloseFinding(false);switchView('runs');
    if(record.hasAttribute('data-evo-run-eval'))state.runDetailTab='eval';
    showRunDetail(record.dataset.evoRecordRun);
    return;
  }
  if(e.target.closest('[data-evo-record-retry]'))return evo.modal&&evoLoadFindingRuns(evo.modal);
  const page=e.target.closest('[data-evo-record-page]');
  if(page&&!page.disabled&&evo.modal){
    const direction=page.dataset.evoRecordPage;
    evo.modal.page+=Number(direction);evoRenderFindingRuns();
    ($(`#evoFindingRecords [data-evo-record-page="${direction}"]:not(:disabled)`)||$('#evoFindingRecords [data-evo-record-page]:not(:disabled)'))?.focus({preventScroll:true});
    return;
  }
  const t=e.target.closest('[data-evo-tab],[data-evo-group],[data-evo-status],[data-evo-finding],[data-evo-proposal],[data-evo-asset],[data-evo-level],[data-evo-dismiss],[data-evo-snooze],[data-evo-propose],[data-evo-propose-asset],[data-evo-approve],[data-evo-canary],[data-evo-reject],[data-evo-rollback],[data-evo-version],[data-evo-unpin],[data-evo-stage],[data-evo-replay-nodes]');
  if(!t||t.disabled)return;
  const d=t.dataset;
  if(d.evoTab){evoNavigate(['assets','samples'].includes(d.evoTab)?`#/evolution/settings/${d.evoTab}`:'#/evolution');$(`#evoTab-${d.evoTab}`)?.focus({preventScroll:true});return}
  if(d.evoGroup){evo.groups[d.evoGroup]=t.getAttribute('aria-expanded')!=='true';evoRender();return}
  if(d.evoStatus){evo.filter.status=d.evoStatus;evo.page=0;evo.selected.clear();evoRender();$(`[data-evo-status="${CSS.escape(d.evoStatus)}"]`)?.focus({preventScroll:true});return}
  if(d.evoFinding)return evoOpenFinding(d.evoFinding,d.evoCluster);
  if(d.evoProposal)return evoOpenProposal(d.evoProposal);
  if(d.evoAsset)return evoOpenAsset(d.evoAsset,d.id);
  if(d.evoLevel!==undefined){if(!t.classList.contains('active'))evoSetLevel(d.kind,d.id,Number(d.evoLevel));return}
  if(d.evoDismiss)return evoDismiss(d.evoDismiss);
  if(d.evoSnooze)return evoSnooze(d.evoSnooze,Number(d.days)||0,t);
  if(d.evoPropose)return evoPropose({findingId:d.evoPropose},t);
  if(d.evoProposeAsset)return evoPropose({assetKind:d.evoProposeAsset,assetId:d.id},t);
  if(d.evoApprove)return evoApprove(d.evoApprove,d.force==='1',t,d.trial||'');
  if(d.evoCanary)return evoStartCanary(d.evoCanary,t);
  if(d.evoReject)return evoReject(d.evoReject,t,d.trial==='1');
  if(d.evoRollback)return evoRollback(d.kind,d.id,Number(d.evoRollback),t);
  if(d.evoVersion)return evoOpenAsset(d.kind,d.id,Number(d.evoVersion));
  if(d.evoUnpin)return evoUnpin(d.evoUnpin,t);
  if(d.evoStage){if(d.evoStage!==evo.stage)evoSelectStage(d.evoStage);return}
  if(d.evoReplayNodes)return evoToggleReplayNodes(t);
});
document.addEventListener('click',e=>{
  const run=e.target.closest('#evolutionView [data-kb-run]');
  if(run){e.preventDefault();switchView('runs');showRunDetail(run.dataset.kbRun)}
});
// Search redraws only the issue list while preserving input focus and cursor position.
document.addEventListener('compositionstart',e=>{if(e.target.closest?.('#evolutionView'))evo.composing=true});
document.addEventListener('compositionend',e=>{if(e.target.closest?.('#evolutionView'))evo.composing=false});
document.addEventListener('input',e=>{
  if(e.target.matches('#evoWorkspaceTasks [data-evo-task-search]')){
    evo.list.q=e.target.value;evo.list.page=0;evoUpdateHomeResults();return;
  }
  const changes=e.target.closest?.('#evolutionView [data-evo-change-search]');
  if(changes){evo.changes.q=changes.value;evoUpdateChanges(true);return}
  const input=e.target.closest?.('#evolutionView [data-evo-search]');if(!input)return;
  evo.filter.q=input.value;evoUpdateIssueList(true);
});
document.addEventListener('change',e=>{
  if(e.target.matches('#evoWorkspaceTasks [data-evo-task-filter]')){
    evo.list[e.target.dataset.evoTaskFilter]=e.target.value;evo.list.page=0;evoUpdateHomeResults();return;
  }
  if(e.target.matches('#evoDetailPage [data-evo-evidence-node]')&&evo.modal?.evidenceData){evo.modal.evidenceNode=e.target.value;evoRenderEvidence(evo.modal,evo.modal.evidenceData);$('[data-evo-evidence-node]')?.focus({preventScroll:true});return}
  if(e.target.matches('#evolutionView [data-evo-change-status]')){evo.changes.status=e.target.value;evoUpdateChanges(true);return}
  if(e.target.matches('#evolutionView [data-evo-kind-select], #evolutionView [data-evo-sort], #evolutionView [data-evo-days]')){
    evo.filter[e.target.hasAttribute('data-evo-sort')?'sort':e.target.hasAttribute('data-evo-days')?'days':'kind']=e.target.value;
    evoUpdateIssueList(true);
  }
  if(e.target.matches('#evolutionView [data-evo-select]')){
    const key=e.target.dataset.evoSelect;
    if(e.target.checked)evo.selected.add(key);else evo.selected.delete(key);
    evoUpdateIssueList();$(`[data-evo-select="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
  }
  if(e.target.matches('#evolutionView [data-evo-select-page]')){
    const checked=e.target.checked;
    evoFilteredIssues().slice(evo.page*10,(evo.page+1)*10).forEach(r=>{if(checked)evo.selected.add(evoIssueKey(r));else evo.selected.delete(evoIssueKey(r))});
    evoUpdateIssueList();$('#evoIssueList [data-evo-select-page]')?.focus({preventScroll:true});
  }
  if(e.target.matches('#evoDetailPage [data-evo-record-status]')&&evo.modal){evo.modal.status=e.target.value;evo.modal.page=0;evoRenderFindingRuns()}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&e.target.closest?.('.evo-row-menu[open]')){const menu=e.target.closest('.evo-row-menu');menu.open=false;menu.querySelector('summary').focus();e.preventDefault();return}
  const tab=e.target.closest?.('.evo-tabs [role="tab"]');
  if(tab&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
    const tabs=[...tab.parentElement.querySelectorAll('[role="tab"]')],i=tabs.indexOf(tab);
    const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
    e.preventDefault();tabs[next].click();return;
  }
},true);
(()=>{
  const view=document.getElementById('evolutionView');
  if(view)new MutationObserver(()=>{if(!view.classList.contains('active')){clearTimeout(evo.poll);evoCloseFinding(false);if(evoDrawerOwned())evoDrawerClose()}}).observe(view,{attributes:true,attributeFilter:['class']});
  const drawer=document.getElementById('kbDrawer');
  if(drawer)new MutationObserver(()=>{if(!drawer.classList.contains('open')&&drawer.classList.contains('evo-owned'))drawer.classList.remove('evo-owned','evo-wide')}).observe(drawer,{attributes:true,attributeFilter:['class']});
})();
