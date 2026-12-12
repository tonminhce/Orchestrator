// ================= Observability & Analytics =================
let refreshObsPending=null;
function showDirectRunButton(onFlow){
  const btn=$('#runButton');
  if(!btn)return;
  btn.style.display=onFlow&&isPreviewHost()?'':'none';
}
function isPreviewHost(){
  const host=String((typeof location!=='undefined'&&location.hostname)||'').toLowerCase();
  const domain=String((typeof state!=='undefined'&&state.appDomain)||(typeof window!=='undefined'&&window.__AGENTFLOW_APP_DOMAIN__)||'').toLowerCase();
  return host==='orqestra-test.example.com'||domain==='orqestra-test.example.com'||host.includes('-test.')||isLoopbackHost(host);
}
function renderObsTabs(){state.obsTab=obsNormalizeTab(state.obsTab)}
function obsNormalizeTab(tab){return tab==='delivery'?'delivery':'overview'}
function obsScope(){return state.obsScope==='project'?'project':'user'}
function obsTrendGrain(){return ['day','week','month','all'].includes(state.obsTrendGrain)?state.obsTrendGrain:'all'}
function obsApiGrain(){return obsTrendGrain()==='all'?'month':obsTrendGrain()}
function obsTrendMetric(){return ['comp','runs','issues','cost','rate'].includes(state.obsTrendMetric)?state.obsTrendMetric:'tokens'}
function obsTrendWindow(points){
  const grain=obsTrendGrain();
  if(grain==='all'||grain==='month')return points||[];
  return (points||[]).slice(grain==='week'?-12:-30);
}
function obsPeriodIndex(key,grain){
  key=String(key||'');
  if(grain==='month'){const m=key.match(/^(\d{4})-(\d{2})$/);return m?Number(m[1])*12+Number(m[2])-1:null}
  if(grain==='week'){const monday=obsWeekMonday(key);return monday?Math.round(monday.getTime()/604800000):null}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(key))return null;
  return Math.round(new Date(key+'T00:00:00Z').getTime()/86400000);
}
// trend only includes periods with data; when the window spans N periods, the same position in the previous window is shifted back by N periods.
// Periods earlier than the first trend point are recorded as null (not comparable), and missing periods inside the range are recorded as 0.
function obsTrendPrevPoints(trend,list,grain){
  grain=grain||obsTrendGrain();
  trend=trend||[];
  if(grain==='all'||!list||!list.length||!trend.length)return null;
  const first=obsPeriodIndex(list[0].date,grain),last=obsPeriodIndex(list[list.length-1].date,grain);
  const start=obsPeriodIndex(trend[0].date,grain);
  if(first==null||last==null||start==null)return null;
  const span=last-first+1;
  const byDate=new Map(trend.map(p=>[p.date,p]));
  const out=list.map(p=>{
    const idx=obsPeriodIndex(p.date,grain);
    if(idx==null||idx-span<start)return null;
    const key=obsStepPeriodKey(p.date,grain,-span);
    return byDate.get(key)||{date:key,tokens:0,costCny:0,runs:0,issues:0,succeeded:0,failed:0};
  });
  return out.some(Boolean)?out:null;
}
function obsWeekMonday(key){
  const m=String(key||'').match(/^(\d{4})-W(\d{2})$/);
  if(!m)return null;
  const year=Number(m[1]),week=Number(m[2]);
  const jan4=new Date(Date.UTC(year,0,4));
  const day=jan4.getUTCDay()||7;
  const monday=new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate()-(day-1)+(week-1)*7);
  return monday;
}
function obsDateToWeekKey(at){
  const d=new Date(Date.UTC(at.getUTCFullYear(),at.getUTCMonth(),at.getUTCDate()));
  const day=d.getUTCDay()||7;
  d.setUTCDate(d.getUTCDate()+4-day);
  const year=d.getUTCFullYear();
  const jan4=new Date(Date.UTC(year,0,4));
  const week=1+Math.round((d-jan4)/86400000/7);
  return `${year}-W${String(week).padStart(2,'0')}`;
}
function obsWeekLabel(key){
  const monday=obsWeekMonday(key);
  if(!monday)return String(key||'');
  const sunday=new Date(monday);
  sunday.setUTCDate(monday.getUTCDate()+6);
  const fmt=x=>`${x.getUTCMonth()+1}/${x.getUTCDate()}`;
  return `${fmt(monday)}–${fmt(sunday)}`;
}
function obsDefaultPeriodKey(grain){
  grain=grain||obsTrendGrain();
  const now=new Date();
  if(grain==='month')return `${now.getUTCFullYear()}-${String(now.getUTCMonth()+1).padStart(2,'0')}`;
  if(grain==='week')return obsDateToWeekKey(now);
  return now.toISOString().slice(0,10);
}
function obsPeriodKey(){
  if(obsTrendGrain()==='all')return '';
  const key=String(state.obsPeriodKey||'').trim();
  if(key)return key;
  const dates=[...(state.analytics?.trend||[]),...(state.analytics?.activityTrend||[]),...(state.analytics?.dashboard?.trend||[])].map(p=>p.date).filter(Boolean).sort();
  return dates.length?dates[dates.length-1]:obsDefaultPeriodKey();
}
function obsPeriodRange(key,grain){
  grain=grain||obsTrendGrain();
  key=String(key||'').trim();
  if(!key||grain==='all')return null;
  if(grain==='month'&&/^\d{4}-\d{2}$/.test(key)){
    const y=Number(key.slice(0,4)),m=Number(key.slice(5,7));
    const from=new Date(Date.UTC(y,m-1,1));
    const month=from.toLocaleDateString('en-US',{timeZone:'UTC',month:'short',year:'numeric'});
    return {from,to:new Date(Date.UTC(y,m,1)),label:month,shortLabel:month};
  }
  if(grain==='week'){
    const monday=obsWeekMonday(key);
    if(!monday)return null;
    const to=new Date(monday);
    to.setUTCDate(monday.getUTCDate()+7);
    return {from:monday,to,label:obsWeekLabel(key),shortLabel:obsWeekLabel(key)};
  }
  if(/^\d{4}-\d{2}-\d{2}$/.test(key)){
    const from=new Date(key+'T00:00:00Z');
    const to=new Date(from);
    to.setUTCDate(from.getUTCDate()+1);
    return {from,to,label:key,shortLabel:`${Number(key.slice(5,7))}/${Number(key.slice(8,10))}`};
  }
  return null;
}
function obsStepPeriodKey(key,grain,delta){
  grain=grain||obsTrendGrain();
  key=String(key||obsDefaultPeriodKey(grain));
  if(grain==='month'){
    const y=Number(key.slice(0,4)),m=Number(key.slice(5,7));
    const next=new Date(Date.UTC(y,m-1+delta,1));
    return `${next.getUTCFullYear()}-${String(next.getUTCMonth()+1).padStart(2,'0')}`;
  }
  if(grain==='week'){
    const monday=obsWeekMonday(key)||new Date();
    monday.setUTCDate(monday.getUTCDate()+delta*7);
    return obsDateToWeekKey(monday);
  }
  const day=new Date((/^\d{4}-\d{2}-\d{2}$/.test(key)?key:obsDefaultPeriodKey('day'))+'T00:00:00Z');
  day.setUTCDate(day.getUTCDate()+delta);
  return day.toISOString().slice(0,10);
}
// In-progress runs (running / awaiting approval) have a Go zero-value finishedAt (0001-01-01), which is not a finish time.
// Bucket them by createdAt to match the server trend points; otherwise day / week / month views would omit their usage and cost.
function obsTraceEventAt(t){
  for(const raw of [t?.finishedAt,t?.createdAt]){
    const at=raw?new Date(raw):null;
    if(at&&!Number.isNaN(at.getTime())&&at.getUTCFullYear()>1)return at;
  }
  return null;
}
function obsTraceInRange(t,range){
  if(!range)return true;
  const at=obsTraceEventAt(t);
  return !!at&&at>=range.from&&at<range.to;
}
function obsPercentile(values,pct){
  const list=(values||[]).filter(n=>n>0).slice().sort((a,b)=>a-b);
  if(!list.length)return 0;
  return list[Math.min(list.length-1,Math.max(0,Math.ceil(list.length*pct/100)-1))];
}
function obsTrendLabel(p){
  if(p&&p.label)return p.label;
  const d=p&&p.date||'';
  if(/^\d{4}-W\d{2}$/.test(d))return obsWeekLabel(d);
  if(/^\d{4}-\d{2}$/.test(d))return new Date(Date.UTC(Number(d.slice(0,4)),Number(d.slice(5))-1,1)).toLocaleDateString('en-US',{timeZone:'UTC',month:'short'});
  if(d.length>=10)return d.slice(5).replace('-','/');
  return d;
}
function obsTrendValue(p,metric){
  if(metric==='runs')return Number(p?.runs||0);
  if(metric==='issues')return Number(p?.issues||0);
  if(metric==='cost')return Number(p?.costCny||0);
  if(metric==='rate'){const attempts=Number(p?.succeeded||0)+Number(p?.failed||0);return attempts?Number(p?.succeeded||0)*100/attempts:0}
  return Number(p?.tokens||0);
}
function obsFormatTrendValue(v,metric){
  if(metric==='tokens')return formatTokens(v);
  if(metric==='cost')return '¥'+Number(v||0).toFixed(2);
  if(metric==='rate')return Math.round(Number(v||0))+'%';
  return String(Math.round(Number(v||0)));
}
function obsPeriodDelta(points,metric){
  const list=obsTrendWindow(points);
  if(list.length<2)return null;
  let idx=list.length-1;
  const selected=obsPeriodKey();
  if(selected){
    const found=list.findIndex(p=>p.date===selected);
    if(found>=0)idx=found;
  }
  if(idx<1)return null;
  const cur=list[idx],prev=list[idx-1];
  const current=obsTrendValue(cur,metric),previous=obsTrendValue(prev,metric);
  const delta=current-previous;
  const pct=previous?delta*100/previous:(current?100:0);
  return {current,previous,delta,pct,currentLabel:obsTrendLabel(cur),previousLabel:obsTrendLabel(prev)};
}
function obsDeltaChip(delta,invert){
  if(!delta)return '';
  const down=delta.delta<0,up=delta.delta>0;
  const tone=down?(invert?'good':'bad'):up?(invert?'bad':'good'):'flat';
  const arrow=down?'↓':up?'↑':'–';
  const pct=Math.abs(delta.pct);
  return `<em class="obs-delta ${tone}">${arrow} ${pct>=10?pct.toFixed(0):pct.toFixed(1)}% <span>${`vs. ${escapeHTML(delta.previousLabel)}`}</span></em>`;
}
function obsGrainCaption(){return (obsTrendGrain()==='all'||obsTrendGrain()==='month')?'Month':obsTrendGrain()==='week'?'Week':'Day'}
function obsRangeCaption(){
  if(obsTrendGrain()==='all')return 'All-time';
  const range=obsPeriodRange(obsPeriodKey(),obsTrendGrain());
  return range?range.shortLabel:'Current period';
}
function setObsTrendGrain(grain){
  grain=['day','week','month','all'].includes(grain)?grain:'all';
  if(obsTrendGrain()===grain)return;
  state.obsTrendGrain=grain;
  state.obsPeriodKey='';
  localStorage.setItem('agentflow.obsTrendGrain',grain);
  applyObsFilter();
}
function setObsPeriod(key,grain){
  key=String(key||'').trim();
  if(grain&&['day','week','month'].includes(grain)&&grain!==obsTrendGrain()){
    state.obsTrendGrain=grain;
    localStorage.setItem('agentflow.obsTrendGrain',grain);
    state.obsPeriodKey=key;
    applyObsFilter();
    return;
  }
  if(obsPeriodKey()===key)return;
  state.obsPeriodKey=key;
  renderObservability();
}
function obsShiftPeriod(step){
  const grain=obsTrendGrain();
  if(grain==='all')return;
  const next=obsStepPeriodKey(obsPeriodKey()||obsDefaultPeriodKey(grain),grain,step);
  if(step>0&&next>obsDefaultPeriodKey(grain))return;
  setObsPeriod(next);
}
function obsPeriodChoices(){
  const keys=new Set([...(state.analytics?.trend||[]),...(state.analytics?.activityTrend||[]),...(state.analytics?.dashboard?.trend||[])].map(t=>t.date).filter(Boolean));
  keys.add(obsPeriodKey()||obsDefaultPeriodKey());
  keys.add(obsDefaultPeriodKey());
  return [...keys].sort();
}
function obsPeriodPicker(){
  const grain=obsTrendGrain();
  if(grain==='all')return '';
  const key=obsPeriodKey()||obsDefaultPeriodKey(grain);
  let control='';
  if(grain==='day')control=`<input type="date" id="obsPeriodInput" class="obs-period-input" value="${escapeHTML(key)}" aria-label="Select date">`;
  else if(grain==='month')control=`<input type="month" id="obsPeriodInput" class="obs-period-input" value="${escapeHTML(key)}" aria-label="Select month">`;
  else control=`<select id="obsPeriodInput" class="obs-period-input" data-obs-select data-icon="calendar" aria-label="Select week">${obsPeriodChoices().map(w=>`<option value="${escapeHTML(w)}" ${w===key?'selected':''}>${escapeHTML(obsWeekLabel(w))}</option>`).join('')}</select>`;
  return `<div class="obs-period-picker" role="group" aria-label="Select period"><button type="button" class="obs-icon-btn" data-obs-period-step="-1" title="Previous period" aria-label="Previous period">${obsIcon('chevron-left')}</button>${control}<button type="button" class="obs-icon-btn" data-obs-period-step="1" title="Next period" aria-label="Next period">${obsIcon('chevron-right')}</button></div>`;
}
function setObsTrendMetric(metric){
  metric=['comp','runs','issues','cost','rate'].includes(metric)?metric:'tokens';
  if(obsTrendMetric()===metric)return;
  state.obsTrendMetric=metric;
  localStorage.setItem('agentflow.obsTrendMetric',metric);
  if(obsCardBuilders.trend&&document.querySelector('[data-obs-card="trend"]'))obsRefreshCard('trend');
  else renderObservability();
}
function obsTrendChart(points,metric){
  const list=obsTrendWindow(points);
  if(!list.length)return `<div class="detail-empty">No trend data</div>`;
  const w=760,h=210,l=52,r=18,t=16,b=36;
  const values=list.map(p=>obsTrendValue(p,metric));
  const max=Math.max(1,...values);
  const span=Math.max(1,list.length-1);
  const xs=list.map((_,i)=>list.length===1?l+(w-l-r)/2:l+i*(w-l-r)/span);
  const ys=values.map(v=>t+(h-t-b)*(1-v/max));
  const line=xs.map((x,i)=>(i?'L':'M')+x.toFixed(1)+','+ys[i].toFixed(1)).join(' ');
  const area=`${line} L${xs[xs.length-1].toFixed(1)},${h-b} L${xs[0].toFixed(1)},${h-b} Z`;
  const step=Math.max(1,Math.ceil(list.length/7));
  const labels=list.map((p,i)=>{
    if(i!==0&&i!==list.length-1&&i%step)return '';
    return `<text x="${xs[i].toFixed(1)}" y="${h-12}" text-anchor="middle">${escapeHTML(obsTrendLabel(p))}</text>`;
  }).join('');
  const yTicks=[0,0.5,1].map(p=>{
    const y=t+(h-t-b)*(1-p),val=max*p;
    return `<line x1="${l}" y1="${y.toFixed(1)}" x2="${w-r}" y2="${y.toFixed(1)}"/><text class="obs-chart-y" x="${l-8}" y="${(y+4).toFixed(1)}" text-anchor="end">${escapeHTML(obsFormatTrendValue(val,metric))}</text>`;
  }).join('');
  const selected=obsPeriodKey();
  const dots=xs.map((x,i)=>{
    const active=selected&&list[i].date===selected;
    return `<circle class="${active?'obs-chart-dot-active':''}" data-obs-period="${escapeHTML(list[i].date||'')}" cx="${x.toFixed(1)}" cy="${ys[i].toFixed(1)}" r="${active?5:list.length>16?2.4:3.4}"><title>${escapeHTML(obsTrendLabel(list[i]))}: ${obsFormatTrendValue(values[i],metric)} (click to view this period)</title></circle>`;
  }).join('');
  return `<svg class="obs-trend-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Usage trend">${yTicks}<path class="obs-chart-area" d="${area}"></path><path class="obs-chart-line" d="${line}"></path>${dots}${labels}</svg>`;
}
function obsCostUnknown(value){return Number(value?.costUnknownRuns||0)+Number(value?.conversationCostUnknownWorkspaces||0)}
function obsCostKnown(value){return obsCostUnknown(value)===0}
function obsScopedView(){
  const summary=state.analytics?.summary||{};
  const demo=state.analytics?.demo||{};
  const all=state.analytics?.runTraces||[];
  if(obsTrendGrain()==='all'){
    return {
      period:false,traces:all,total:summary.totalRuns||0,succeeded:summary.succeededRuns||0,failed:summary.failedRuns||0,cancelled:summary.cancelledRuns||0,
      reworked:summary.reworkedRuns||0,uniqueIssues:summary.uniqueIssues||0,tokens:summary.totalTokens||0,sopTokens:Math.max(0,(summary.totalTokens||0)-(summary.conversationTokens||0)),conversationTokens:summary.conversationTokens||0,conversationCost:summary.conversationCostCny||0,conversationCostKnown:!summary.conversationCostUnknownWorkspaces,
      conversationIssues:summary.conversationIssues||0,conversationWorkspaces:summary.conversationWorkspaces||0,conversationLinked:summary.conversationLinkedWorkspaces,inputTokens:summary.inputTokens||0,outputTokens:summary.outputTokens||0,
      cost:summary.totalCostCny||0,costKnown:obsCostKnown(summary),active:summary.activeRuns||0,p95:summary.executionP95DurationMs||0,
      avgExec:summary.executionAverageDurationMs||0,wait:summary.waitAverageDurationMs||0,runsPerIssue:summary.runsPerIssue,firstPass:summary.qualityRuns?summary.firstPassRate:null,
      successRate:summary.successRate,demo:demo||{}
    };
  }
  const range=obsPeriodRange(obsPeriodKey(),obsTrendGrain());
  const traces=all.filter(t=>obsTraceInRange(t,range));
  let succeeded=0,failed=0,cancelled=0,tokens=0,cost=0,human=0,toolOk=0,toolBad=0,auto=0;
  const issues=new Set(),durations=[];
  let costKnown=true,active=0;
  for(const t of traces){
    if(t.status==='succeeded')succeeded++;
    else if(t.status==='failed')failed++;
    else if(t.status==='cancelled')cancelled++;
    if(t.status==='running'||t.status==='waiting')active++;
    tokens+=Number(t.tokens||0);
    cost+=Number(t.costCny||0);
    if(t.costKnown===false)costKnown=false;
    human+=Number(t.humanInterventions||0);
    toolOk+=Number(t.toolCallsSucceeded||0);
    toolBad+=Number(t.toolCallsFailed||0);
    if(t.origin!=='external'&&t.status==='succeeded'&&!Number(t.humanInterventions||0))auto++;
    if(t.issueId)issues.add(t.issueId);
    if(t.origin==='external'){if(t.executionDurationMs!=null)durations.push(Number(t.executionDurationMs))}
    else if(t.durationMs)durations.push(Number(t.durationMs));
  }
  const covered=traces.filter(t=>t.origin!=='external'),coveredSucceeded=covered.filter(t=>t.status==='succeeded').length;
  const total=traces.length,attempts=succeeded+failed,observed=toolOk+toolBad;
  const point=(state.analytics?.trend||[]).find(p=>p.date===obsPeriodKey())||{};
  const conversationTokens=Number(point.conversationTokens||0),conversationCost=Number(point.conversationCostCny||0);
  return {
    period:true,traces,total,succeeded,failed,cancelled,reworked:null,uniqueIssues:issues.size,tokens:tokens+conversationTokens,sopTokens:tokens,conversationTokens,conversationCost,
    conversationIssues:Number(point.conversationIssues||0),conversationWorkspaces:Number(point.conversationWorkspaces||0),conversationLinked:null,inputTokens:null,outputTokens:null,
    cost:cost+conversationCost,costKnown:costKnown&&obsCostKnown(point),conversationCostKnown:!point.conversationCostUnknownWorkspaces,active,p95:obsPercentile(durations,95),avgExec:durations.length?Math.round(durations.reduce((a,b)=>a+b,0)/durations.length):0,
    wait:0,runsPerIssue:issues.size?traces.filter(t=>t.issueId).length/issues.size:null,firstPass:null,successRate:attempts?succeeded*100/attempts:0,
    demo:{
      coveredRuns:covered.length,coveredSucceededRuns:coveredSucceeded,averageTokensPerRun:total?tokens/total:0,toolCallsObserved:observed,toolCallsSucceeded:toolOk,toolCallsFailed:toolBad,
      toolSuccessRate:observed?toolOk*100/observed:0,humanInterventions:human,averageHumanInterventions:covered.length?human/covered.length:0,
      automatedSucceededRuns:auto,automationRate:coveredSucceeded?auto*100/coveredSucceeded:0
    }
  };
}
function ensureObsUserFilter(){
  if(state.obsScope==='project'){
    if(state.currentUser)state.obsUserFilterReady=true;
    return;
  }
  const user=state.currentUser;
  if(!user)return;
  const me=!user.isGuest&&user.id?String(user.id):'';
  if(state.obsUserFilterReady&&state.obsUserFilter)return;
  state.obsUserFilterReady=true;
  if(me){
    if(!state.obsUserFilter)state.obsUserFilter=me;
    return;
  }
  if(!state.obsUserFilter){
    const fallback=typeof obsUserChoices==='function'?obsUserChoices()[0]:null;
    if(fallback&&fallback.id)state.obsUserFilter=String(fallback.id);
    else state.obsScope='project';
  }
}
function setObsScope(scope){
  scope=scope==='project'?'project':'user';
  if(obsScope()===scope)return;
  if(scope==='project'){
    state.obsUserSaved=state.obsUserFilter||'';
  }else{
    const me=state.currentUser&&!state.currentUser.isGuest&&state.currentUser.id?String(state.currentUser.id):'';
    const next=state.obsUserFilter||state.obsUserSaved||me||(typeof obsUserChoices==='function'&&obsUserChoices()[0]?.id?String(obsUserChoices()[0].id):'');
    if(!next){
      if(typeof toast==='function')toast('No user available in guest mode; staying in project view');
      return;
    }
    state.obsUserFilter=next;
    state.obsUserFilterReady=true;
  }
  state.obsTokenSelectedUser='';
  state.obsScope=scope;
  localStorage.setItem('agentflow.obsScope',scope);
  resetListPages('obs-');
  return applyObsFilter();
}
async function switchObsTab(tab){
  state.obsTab=obsNormalizeTab(tab);
  if(state.obsTab==='delivery'&&(!state.obsAnalyticsFull||!obsAnalyticsMatchesCurrent()||state.obsAnalyticsLoading))return obsLoadAnalytics();
  renderObservability();
}
function obsAnalyticsContext(query){
  const params=new URLSearchParams(String(query||'').replace(/^\?/,''));
  params.delete('scope');params.delete('dashboard');params.sort();
  return params.toString();
}
function obsAnalyticsMatchesCurrent(){
  return state.obsAnalyticsDataContext==null||state.obsAnalyticsDataContext===obsAnalyticsContext(analyticsQuery());
}
let obsAnalyticsRequest=0;
async function obsLoadAnalytics(){
  ensureObsUserFilter();
  const request=++obsAnalyticsRequest,overview=state.obsTab!=='delivery'&&!state.obsDetailsOpen,query=analyticsQuery({overview}),context=obsAnalyticsContext(query);
  state.obsAnalyticsLoading=true;state.obsAnalyticsError='';
  renderObservability();
  try{
    const snapshot=await api('/api/analytics'+query,{silent:true});
    if(request!==obsAnalyticsRequest||context!==obsAnalyticsContext(analyticsQuery()))return;
    if(snapshot.dataErrors?.length)throw new Error('Unable to load analytics');
    state.analytics=snapshot;state.obsAnalyticsFull=!overview;state.obsAnalyticsDataContext=context;
  }catch(e){
    if(request===obsAnalyticsRequest){state.obsAnalyticsError=e.message||'Unable to load analytics';toast(state.obsAnalyticsError)}
  }finally{
    if(request===obsAnalyticsRequest){
      state.obsAnalyticsLoading=false;
      refreshObsCrossProject();
      renderObservability();
    }
  }
}
async function refreshObs(){return obsLoadAnalytics()}

function runCost(r){return Number((state.analytics?.runTraces||[]).find(t=>t.runId===r.id)?.costCny||0)}
function runTokens(r){return Number(r.usage?.totalTokens||0)}
function runArtifactCount(r){return Number(r?.artifactCount??r?.artifacts?.length??0)}
function obsKpiRow(items){return `<div class="obs-kpi-grid">${items.map(c=>`<div class="obs-metric" style="--accent:${c.color}"><span>${c.label}</span><b>${c.value}</b><small>${c.foot||''}</small></div>`).join('')}</div>`}
function analyticsQuery(opts){
  opts=opts||{};
  const parts=[];
  const personal=obsScope()==='user';
  if(!opts.crossProject&&!personal){
    const base=projectQuery().replace(/^\?/,'');
    if(base)parts.push(base);
  }
  if(opts.overview)parts.push('scope=overview');
  if(!opts.crossProject)parts.push('dashboard=1');
  if(obsScope()==='user'&&state.obsUserFilter)parts.push('userId='+encodeURIComponent(state.obsUserFilter));
  if(state.obsOriginFilter)parts.push('origin='+encodeURIComponent(state.obsOriginFilter));
  if(state.obsSourceFilter)parts.push('issueSource='+encodeURIComponent(state.obsSourceFilter));
  if(['week','month'].includes(obsApiGrain()))parts.push('grain='+obsApiGrain());
  const tz=obsTimeZone();
  if(tz)parts.push('tz='+encodeURIComponent(tz));
  return parts.length?'?'+parts.join('&'):'';
}
async function refreshObsCrossProject(){
  if(obsScope()!=='user'||!state.obsUserFilter){state.obsCrossProject=null;return}
  // Personal scope queries across visible projects (plus the caller's own
  // project-less personal conversations), so projectUsage is already populated.
  state.obsCrossProject=state.analytics||null;
}

async function applyObsFilter(){return obsLoadAnalytics()}

function obsUserName(id){
  if(!id||id==='unassigned')return 'Unassigned';
  const user=userById(id);
  return user?userDisplay(user):String(id);
}
// User-entered names (requirement titles, LOOP names, project names, user names) are shown verbatim via data-i18n-skip.
function obsUserText(text){return `<span data-i18n-skip>${escapeHTML(text)}</span>`}
function obsLinkedIssue(run){
  const task=(state.data.tasks||[]).find(t=>t.runId===run?.id);
  const issueId=task?.issueId||run?.executionContext?.issueId;
  return issueId&&(state.data.issues||[]).find(i=>i.id===issueId);
}
function obsRunMatchesUser(run,uid){
  if(!uid)return true;
  const want=String(uid);
  if(String(run?.executionContext?.responsibleUserId||'')===want)return true;
  return String(obsLinkedIssue(run)?.assigneeUserId||'')===want;
}
function obsUserChoices(){
  const me=Number(state.currentUser?.id||0);
  const project=currentProject();
  const memberIds=new Set((project?.members||[]).map(m=>Number(m.userId)));
  if(project?.ownerId)memberIds.add(Number(project.ownerId));
  return [...(state.data.users||[])].sort((a,b)=>{
    const aid=Number(a.id),bid=Number(b.id);
    if(aid===me)return -1;
    if(bid===me)return 1;
    const am=memberIds.has(aid),bm=memberIds.has(bid);
    if(am!==bm)return am?-1:1;
    return userDisplay(a).localeCompare(userDisplay(b),'en');
  });
}
function obsFilterBar(){
  ensureObsUserFilter();
  const project=currentProject();
  const projectName=project?.name||project?.id||"Current project";
  const scope=obsScope();
  const selected=scope==='user'?(state.obsUserFilter||''):'';
  const current=userById(selected);
  const label=current?userDisplay(current):(selected?obsUserName(selected):'');
  const me=state.currentUser&&!state.currentUser.isGuest&&state.currentUser.id?String(state.currentUser.id):'';
  const people=obsUserChoices();
  const canPersonal=!!(me||people.length||selected);
  const userOptions=people.map(u=>{const id=String(u.id);return `<option value="${escapeHTML(id)}"${id===String(selected)?' selected':''} data-search="${escapeHTML(`${u.loginName||''} ${u.chineseName||''}`)}"${id===me?' data-meta="Me"':''}>${escapeHTML(userDisplay(u))}</option>`});
  if(selected&&!people.some(u=>String(u.id)===String(selected)))userOptions.push(`<option value="${escapeHTML(String(selected))}" selected>${escapeHTML(label)}</option>`);
  const originChoices=[['',"All runs"],['internal',"Platform"],['external',"External workflow"]];
  const sourceChoices=[['',"All sources"],['local',"Local"],['github','GitHub']];
  const sources=sourceChoices.map(([v,l])=>`<option value="${v}" ${(state.obsSourceFilter||'')===v?'selected':''}>${l}</option>`).join('');
  const grain=obsTrendGrain();
  const userFilter=scope==='user'&&userOptions.length?`<select id="obsUserFilter" data-obs-select data-icon="user" aria-label="Owner">${userOptions.join('')}</select>`:'';
  const originFilter=`<select id="obsOriginFilter" data-obs-select data-icon="run-live" aria-label="Runs">${originChoices.map(([v,l])=>`<option value="${v}" ${(state.obsOriginFilter||'')===v?'selected':''}>${l}</option>`).join('')}</select>`;
  const sourceFilter=`<select id="obsSourceFilter" data-obs-select data-icon="connector" aria-label="Requirement source">${sources}</select>`;
  const clear=(kind,title)=>`<button type="button" data-obs-clear-filter="${kind}" title="${title}" aria-label="${title}">${obsIcon('close',11)}</button>`;
  // Project names and owner names are user-supplied and kept verbatim.
  const pName=obsUserText(projectName),pLabel=obsUserText(label);
  const chips=[];
  if(scope==='project')chips.push(`<span class="obs-chip"><span>${`All members in "${pName}"`}</span></span>`);
  else if(selected&&me&&selected===me)chips.push(`<span class="obs-chip"><span>${`Personal · ${pLabel} (all projects & personal chats)`}</span></span>`);
  else if(selected)chips.push(`<span class="obs-chip"><span>${`Personal · ${pLabel} (visible projects, excluding private chats)`}</span>${clear('user',me?'Back to my stats':'Switch to project view')}</span>`);
  else chips.push(`<span class="obs-chip"><span>${`All members in "${pName}"`}</span></span>`);
  if(state.obsOriginFilter)chips.push(`<span class="obs-chip">${escapeHTML((originChoices.find(([v])=>v===state.obsOriginFilter)||[,state.obsOriginFilter])[1])}${clear('origin','Clear run origin')}</span>`);
  if(state.obsSourceFilter)chips.push(`<span class="obs-chip">${escapeHTML(`${obsSourceLabel(state.obsSourceFilter)} requirements`)}${clear('source','Clear requirement source')}</span>`);
  const cumulative=state.obsTab==='delivery';
  if(grain!=='all'&&!cumulative){
    const range=obsPeriodRange(obsPeriodKey(),grain);
    chips.push(`<span class="obs-chip">${escapeHTML(range?range.label:obsRangeCaption())}${clear('period',"Show all time")}</span>`);
  }
  const manage=obsCanManageSources()?`<button class="obs-btn ghost" id="obsManageSources" type="button" title="External data sources" aria-label="External data sources">${obsIcon('integration')}<span>External sources</span></button>`:'';
  if(cumulative)chips.push(`<span class="obs-chip">${'All-time delivery'}</span>`);
  const periodControls=cumulative?'':obsSeg('data-obs-grain',[['all',"All"],['day','Day'],['week','Week'],['month','Month']],grain)+obsPeriodPicker();
  return `<div class="obs-fbar"><div class="obs-fbar-row">${obsSeg('data-obs-scope',[['user',"Personal",!canPersonal,canPersonal?'':'Sign in to view personal stats','user'],['project',"Projects",0,'','users']],scope)}${userFilter}${originFilter}${sourceFilter}<span class="obs-sp"></span>${periodControls}${manage}</div><div class="obs-scopeline">${chips.join('')}</div></div>`;
}
function obsFilteredRuns(){
  let runs=obsScope()==='user'?(state.data.runs||[]):scopedRuns(state.data.runs||[]);
  if(obsScope()==='user'&&state.obsUserFilter)runs=runs.filter(r=>obsRunMatchesUser(r,state.obsUserFilter));
  if(state.obsSourceFilter)runs=runs.filter(r=>String(obsLinkedIssue(r)?.source||'local').toLowerCase()===state.obsSourceFilter);
  return runs;
}
function obsProjectName(id){
  if(!id||id==='unassigned')return 'Personal chats (no project)';
  const project=(state.data.projects||[]).find(p=>p.id===id);
  return project?.name||project?.key||id;
}
function obsUserTotals(){
  const bag={};
  for(const u of state.analytics?.userUsage||[]){
    const id=u.userId||'unassigned';
    const row=bag[id]||(bag[id]={userId:id,runs:0,success:0,failed:0,tokens:0,inputTokens:0,outputTokens:0,costCny:0,costKnown:true,executionDurationMs:0});
    row.runs+=u.runs||0;
    row.success+=u.success||0;
    row.failed+=u.failed||0;
    row.tokens+=u.tokens||0;
    row.inputTokens+=u.inputTokens||0;
    row.outputTokens+=u.outputTokens||0;
    row.costCny+=u.costCny||0;
    if(u.costKnown===false)row.costKnown=false;
    row.executionDurationMs+=u.executionDurationMs||0;
  }
  return Object.values(bag).sort((a,b)=>(b.tokens-a.tokens)||(b.runs-a.runs));
}
function obsTableCard(title,sub,headers,rows,colspan,pageKey){
  const list=Array.isArray(rows)?rows:(rows?[rows]:[]);
  const paged=pageKey?paginateList(pageKey,list):{items:list,total:list.length,size:list.length||1,page:1,pages:1,start:0,end:list.length};
  const body=paged.items.join('')||`<tr><td colspan="${colspan||headers.length}" class="detail-empty">${'No data'}</td></tr>`;
  return `<div class="obs-card" style="margin-bottom:14px"><div class="obs-card-title">${title}${sub?`<span class="sub">${sub}</span>`:''}</div><table class="obs-table"><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>${pageKey?pagerHTML(pageKey,paged):''}</div>`;
}
// costLabel distinguishes "0 cost" from "unrecognized cost", showing a placeholder instead of ¥0 when unknown.
function costLabel(value,known){
  const amount=Number(value||0);
  if(known===false&&amount<=0)return `<span class="muted">${'Unknown'}</span>`;
  return '¥'+(amount>0&&amount<.01?amount.toPrecision(3):amount.toFixed(2))+(known===false?' (partially unrecognized)':'');
}
function obsNoCostSamples(view){
  return view?.total===0&&view.costKnown&&!view.conversationWorkspaces&&!view.tokens&&!view.cost;
}
function obsDashboardCostText(view){
  if(obsNoCostSamples(view))return '—';
  if(!view?.costKnown&&Number(view?.cost||0)<=0)return 'Unknown';
  return costLabel(view.cost,!!view.costKnown);
}
function obsIcon(name,size){
  size=size||14;
  return `<svg class="agent-icon harness-icon" data-icon="${name}" width="${size}" height="${size}" aria-hidden="true" focusable="false"></svg>`;
}
function obsHydrateIcons(root){window.AgentFlowHarnessIcons?.hydrate?.(root||document)}
const OBS_EXPAND_ICON=obsIcon('expand');
const OBS_COLLAPSE_ICON=obsIcon('close');
// Harness Selector panels float on <body> (or inside the sources dialog) and
// outlive the innerHTML re-render that dropped their native select.
function obsDisposeSelects(){
  (state.obsSelects||[]).forEach(api=>api.dispose?.());
  state.obsSelects=[];
}
function obsEnhanceSelects(root,panelHost){
  const list=[];
  root.querySelectorAll('select[data-obs-select]').forEach(sel=>{
    const api=window.enhanceSelect?.(sel);
    if(!api)return;
    if(panelHost)panelHost.appendChild(api.panel);
    list.push(api);
  });
  return list;
}
let obsCardBuilders={};
let obsExpandState=null;
function obsChartFormatters(theme,reduced){return {theme,reduced,fmtTokens:formatTokens,fmtCost:v=>'¥'+Number(v||0).toFixed(2),label:obsTrendLabel}}
function renderObservability(){
  ensureObsUserFilter();
  renderObsTabs();
  const host=$('#obsBody');if(!host)return;
  state.obsTab=obsNormalizeTab(state.obsTab);
  $$('#obsTabs .obs-tab').forEach(b=>b.classList.toggle('active',b.dataset.obsTab===state.obsTab));
  const compatible=obsAnalyticsMatchesCurrent();
  const summary=compatible?(state.analytics?.summary||{}):{};
  $('#obsLiveState').classList.toggle('active',((summary.activeRuns||0)+(summary.waitingRuns||0))>0);
  $('#obsLiveState').classList.toggle('is-error',!!state.obsAnalyticsError);
  $('#obsLiveState').innerHTML='<i></i>'+escapeHTML(state.obsAnalyticsError?'Load failed':state.obsAnalyticsLoading?'Loading':'Data ready');
  const badge=$('#obsDeliveryCount');
  if(badge){const n=compatible?(state.analytics?.delivery?.issues||0):0;badge.hidden=!n;badge.textContent=n?`${n} ${n===1?'item':'items'}`:''}
  const reopen=obsExpandState?.key||'';
  if(reopen)obsCollapse({silent:true});
  obsDisposeCharts(host);
  obsDisposeSelects();
  obsCardBuilders={};
  const tab=state.obsTab;
  {
    const ready=compatible&&state.analytics&&(tab!=='delivery'||state.obsAnalyticsFull);
    const html=state.obsAnalyticsError||!ready?`<div class="detail-empty"${state.obsAnalyticsError?' role="alert"':''}>${escapeHTML(state.obsAnalyticsError||(state.obsAnalyticsLoading?'Loading analytics…':'No analytics available'))}</div>`:(tab==='delivery'?obsDelivery():obsOverview());
    host.innerHTML=`<div class="obs-pane active">${obsFilterBar()}${html}</div>`;
    state.obsSelects=obsEnhanceSelects(host);
    host.querySelectorAll('[data-obs-scope]').forEach(b=>b.onclick=()=>setObsScope(b.dataset.obsScope));
    host.querySelectorAll('[data-obs-grain]').forEach(b=>b.onclick=()=>setObsTrendGrain(b.dataset.obsGrain));
    host.querySelectorAll('[data-obs-period-step]').forEach(b=>b.onclick=()=>obsShiftPeriod(Number(b.dataset.obsPeriodStep)));
    const periodInput=host.querySelector('#obsPeriodInput');
    if(periodInput)periodInput.onchange=()=>setObsPeriod(periodInput.value);
    const userSelect=host.querySelector('#obsUserFilter');
    if(userSelect)userSelect.onchange=()=>{state.obsUserFilter=userSelect.value||'';resetListPages('obs-');applyObsFilter()};
    const originSelect=host.querySelector('#obsOriginFilter');if(originSelect)originSelect.onchange=()=>{state.obsOriginFilter=originSelect.value;resetListPages('obs-');applyObsFilter()};
    const sourceButton=host.querySelector('#obsManageSources');if(sourceButton)sourceButton.onclick=openObsSources;
    const obsSourceSel=host.querySelector('#obsSourceFilter');if(obsSourceSel)obsSourceSel.onchange=()=>{state.obsSourceFilter=obsSourceSel.value;resetListPages('obs-');applyObsFilter()};
  }
  const exportButton=$('#exportObsReport');
  if(exportButton)exportButton.disabled=!compatible||!state.analytics||!!state.obsAnalyticsLoading||!!state.obsAnalyticsError;
  host.setAttribute('aria-busy',String(!!state.obsAnalyticsLoading));
  obsBindActions(host);
  bindPager(host);
  obsHydrateIcons(host);
  obsMountCharts(host);
  if(reopen){const card=host.querySelector(`[data-obs-card="${reopen}"]`);if(card)obsExpand(card,{silent:true})}
}
// obsBindActions binds card interactions; re-called on new nodes after partial card re-renders.
function obsBindActions(root){
  if(typeof obsBindHumanTrendActions==='function')obsBindHumanTrendActions(root);
  if(typeof obsBindTokenActions==='function')obsBindTokenActions(root);
  if(typeof obsBindVibeActions==='function')obsBindVibeActions(root);
  root.querySelectorAll('[data-obs-metric]').forEach(b=>b.onclick=()=>setObsTrendMetric(b.dataset.obsMetric));
  root.querySelectorAll('[data-obs-period]').forEach(el=>el.onclick=e=>{e.stopPropagation();const key=el.dataset.obsPeriod;if(key)obsSelectTrendPeriod(key)});
  root.querySelectorAll('[data-open-run]').forEach(b=>b.onclick=e=>{if(e.target.closest&&e.target.closest('a'))return;obsCollapse();openRunFromId(b.dataset.openRun)});
  root.querySelectorAll('[data-jump]').forEach(b=>b.onclick=e=>{e.preventDefault();obsCollapse();switchView(b.dataset.jump)});
  root.querySelectorAll('[data-edit-issue]').forEach(b=>b.onclick=e=>{if(e.target.closest&&e.target.closest('a'))return;obsCollapse();const issue=(state.data.issues||[]).find(i=>i.id===b.dataset.editIssue);if(issue)openIssue(issue);else openIssueDetail(b.dataset.editIssue)});
  root.querySelectorAll('[data-obs-delivery]').forEach(b=>b.onclick=()=>obsSetDeliveryFilter(b.dataset.obsDelivery));
  root.querySelectorAll('[data-obs-funnel]').forEach(b=>b.onclick=e=>{e.preventDefault();obsSetDeliveryFilter(b.dataset.obsFunnel,true)});
  root.querySelectorAll('[data-obs-jump]').forEach(b=>b.onclick=e=>{e.preventDefault();obsJumpDetail(b.dataset.obsJump,b.dataset.obsHl||'')});
  root.querySelectorAll('[data-obs-close-details]').forEach(b=>b.onclick=()=>{
    state.obsDetailsOpen=false;
    renderObservability();
    document.querySelector('[data-obs-jump="traces"]')?.focus();
  });
  root.querySelectorAll('[data-obs-bd-dim]').forEach(b=>b.onclick=()=>{if(b.disabled)return;state.obsBdDim=b.dataset.obsBdDim;obsRefreshCard('breakdown')});
  root.querySelectorAll('[data-obs-bd-metric]').forEach(b=>b.onclick=()=>{if(b.disabled)return;state.obsBdMetric=b.dataset.obsBdMetric;obsRefreshCard('breakdown')});
  root.querySelectorAll('[data-obs-bd-row]').forEach(row=>{
    const i=Number(row.dataset.obsBdRow);
    row.onmouseenter=()=>obsBreakdownHover(i);
    row.onmouseleave=()=>obsBreakdownHover(null);
    row.onclick=()=>obsBreakdownJump(i);
  });
  root.querySelectorAll('[data-obs-heat-metric]').forEach(b=>b.onclick=()=>{state.obsHeatMetric=b.dataset.obsHeatMetric;obsRefreshCard('heat')});
  root.querySelectorAll('[data-obs-detail]').forEach(b=>b.onclick=()=>{state.obsDetailKeys=state.obsDetailKeys||{};state.obsDetailKeys[obsDetailScope()]=b.dataset.obsDetail;state.obsDetailQuery='';state.obsDetailHighlight='';obsRefreshCard('detail')});
  root.querySelectorAll('[data-obs-detail-search]').forEach(input=>input.oninput=()=>{state.obsDetailQuery=input.value;(obsDetailCurrent()?.tables||[]).forEach(t=>{if(t.pageKey)resetListPage(t.pageKey)});obsRefreshCard('detail');const next=document.querySelector('[data-obs-card="detail"] [data-obs-detail-search]');if(next){next.focus();next.setSelectionRange(next.value.length,next.value.length)}});
  root.querySelectorAll('[data-obs-export-csv]').forEach(b=>b.onclick=()=>obsExportCsv(b.dataset.obsExportCsv));
  root.querySelectorAll('[data-obs-clear-filter]').forEach(b=>b.onclick=()=>obsClearFilter(b.dataset.obsClearFilter));
  root.querySelectorAll('[data-obs-expand]').forEach(b=>b.onclick=e=>{e.stopPropagation();const card=b.closest('[data-obs-card]');if(obsExpandState&&obsExpandState.card===card)obsCollapse();else obsExpand(card)});
}
function obsRefreshCard(key){
  const builder=obsCardBuilders[key];
  const old=document.querySelector(`[data-obs-card="${key}"]`);
  if(!builder||!old){renderObservability();return}
  obsDisposeCharts(old);
  const tpl=document.createElement('template');
  tpl.innerHTML=builder().trim();
  const next=tpl.content.firstElementChild;
  if(!next){old.remove();return}
  if(old.classList.contains('is-expanded'))next.classList.add('is-expanded');
  old.replaceWith(next);
  if(obsExpandState&&obsExpandState.card===old){
    obsExpandState.card=next;
    const btn=next.querySelector('[data-obs-expand]');
    if(btn){btn.innerHTML=OBS_COLLAPSE_ICON;btn.title="Close";btn.setAttribute('aria-label',"Close expanded view")}
    obsRenderExpandExtra();
  }
  obsBindActions(next);
  bindPager(next);
  obsHydrateIcons(next);
  obsMountCharts(next);
  return next;
}
function obsRefreshPaged(key){
  const btn=document.querySelector(`[data-page-key="${key}"]`);
  const card=btn?.closest('[data-obs-card]');
  if(card&&obsCardBuilders[card.dataset.obsCard])obsRefreshCard(card.dataset.obsCard);
  else renderObservability();
}
function obsClearFilter(kind){
  if(kind==='period'){setObsTrendGrain('all');return}
  if(kind==='user'){
    if(obsScope()==='user'){
      const me=state.currentUser&&!state.currentUser.isGuest&&state.currentUser.id?String(state.currentUser.id):'';
      if(me&&String(state.obsUserFilter||'')!==me)state.obsUserFilter=me;
      else{setObsScope('project');return}
    }else{
      state.obsUserFilter='';
    }
  }
  else if(kind==='origin')state.obsOriginFilter='';
  else if(kind==='source')state.obsSourceFilter='';
  else return;
  resetListPages('obs-');
  applyObsFilter();
}
function obsSelectTrendPeriod(key){
  if(obsTrendGrain()==='all')setObsPeriod(key,'month');
  else setObsPeriod(key);
}

// ---------- Shared components ----------
function obsSeg(attr,items,active,small){
  return `<div class="obs-seg${small?' sm':''}" role="group">${items.map(([id,label,disabled,title,icon])=>`<button type="button" ${attr}="${escapeHTML(id)}" class="${id===active?'active':''}"${disabled?' disabled':''}${title?` title="${escapeHTML(title)}"`:''}>${icon?obsIcon(icon):''}${label}</button>`).join('')}</div>`;
}
function obsCard(key,title,sub,tools,body,opts){
  opts=opts||{};
  const expand=opts.expand?`<button type="button" class="obs-x-btn" data-obs-expand="${escapeHTML(key)}" title="Expand view" aria-label="Expand view">${OBS_EXPAND_ICON}</button>`:'';
  return `<section class="obs-card2 ${opts.klass||''}" data-obs-card="${escapeHTML(key)}"><header class="obs-card-head"><div class="obs-card-heading"><h3>${title}</h3>${opts.headExtra||''}${sub?`<p>${sub}</p>`:''}</div><div class="obs-card-tools">${tools||''}${expand}</div></header>${body}</section>`;
}
function obsSpark(values){
  const list=(values||[]).map(v=>Number(v)).filter(v=>Number.isFinite(v));
  if(list.length<2)return '<div class="obs-spark is-empty"></div>';
  const w=120,h=24,max=Math.max(...list),min=Math.min(...list);
  const d=list.map((v,i)=>(i?'L':'M')+(i*w/(list.length-1)).toFixed(1)+','+(h-2-(h-4)*(v-min)/((max-min)||1)).toFixed(1)).join('');
  return `<svg class="obs-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.3" vector-effect="non-scaling-stroke"/></svg>`;
}
function obsMeter(pct){
  const v=Math.max(0,Math.min(100,Number(pct)||0));
  return `<div class="obs-meter" aria-hidden="true"><i style="width:${v.toFixed(1)}%"></i></div>`;
}
// obsDelta period-over-period change text: invert=true means decrease is favorable (tokens, cost, duration).
function obsDelta(cur,prev,invert,unit){
  cur=Number(cur);prev=Number(prev);
  if(!Number.isFinite(cur)||!Number.isFinite(prev))return '';
  if(unit==='pt'){
    const diff=cur-prev,up=diff>0.05,down=diff<-0.05;
    const tone=!up&&!down?'flat':((invert?down:up)?'good':'bad');
    return `<span class="obs-dl ${tone}">${up?'↑':down?'↓':'–'}${Math.abs(diff).toFixed(Math.abs(diff)>=10?0:1)} pt</span>`;
  }
  if(!prev)return '';
  const pct=(cur-prev)*100/prev,up=pct>0.05,down=pct<-0.05;
  const tone=!up&&!down?'flat':((invert?down:up)?'good':'bad');
  return `<span class="obs-dl ${tone}">${up?'↑':down?'↓':'–'}${Math.abs(pct).toFixed(Math.abs(pct)>=10?0:1)}%</span>`;
}
function obsKpi(o){
  const tip=o.tip&&o.tip.length?`<div class="obs-kpi-tip" role="tooltip">${o.tip.map(r=>Array.isArray(r)?`<div><span>${r[0]}</span><b>${r[1]}</b></div>`:`<p>${r}</p>`).join('')}</div>`:'';
  const viz=o.meter!=null?obsMeter(o.meter):(o.spark||'<div class="obs-spark is-empty"></div>');
  return `<div class="obs-kpi${tip?' has-tip':''}${o.missing?' is-missing':''}"${tip?' tabindex="0"':''}><div class="obs-kpi-label">${o.label}</div><div class="obs-kpi-value"><b class="num" data-obs-count>${o.value}</b>${o.unit?`<u>${o.unit}</u>`:''}${o.delta||''}</div>${viz}<div class="obs-kpi-foot">${o.foot||''}</div>${tip}</div>`;
}
function obsKpiGroup(title,items,aside){
  return `<div class="obs-kg"><h4><span>${title}</span>${aside?`<span>${aside}</span>`:''}</h4><div class="obs-ks">${items.map(obsKpi).join('')}</div></div>`;
}
function obsKpiGroups(groups,klass){
  return `<div class="obs-kgroups ${klass||''}">${groups.join('')}</div>`;
}
function obsInsightList(items){
  items=(items||[]).filter(Boolean).slice(0,3);
  if(!items.length)return '';
  return `<div class="obs-insights cols-${items.length}">${items.map(i=>`<div class="obs-ins"><p>${i.text}</p>${i.action?`<a href="#" ${i.action}>${escapeHTML(i.label||"View")}</a>`:''}</div>`).join('')}</div>`;
}
function obsSignedTokens(v){return (v>0?'+':v<0?'−':'')+formatTokens(Math.abs(v))}
function obsSignedPct(p){return (p>0?'+':p<0?'−':'')+Math.abs(p).toFixed(Math.abs(p)>=10?0:1)+'%'}
function obsTraceSourceLabel(t){return t.origin==='external'?("External ·  "+(t.workflowName||"Workflow")):(t.workflowName||obsSourceLabel(t.issueSource||'local'))}
function obsFailureGroups(){
  const groups=new Map();
  for(const f of state.analytics?.failures||[]){
    const code=String(f.code||'').trim()||"Unknown error";
    const g=groups.get(code)||{code,count:0,nodes:new Set()};
    g.count+=Number(f.count||0);
    if(f.nodeId)g.nodes.add(f.nodeId);
    groups.set(code,g);
  }
  return [...groups.values()].sort((a,b)=>b.count-a.count);
}
function obsFailureLatest(code,traces){
  let latest=null;
  for(const t of traces||[]){
    if(t.status!=='failed'||!t.errorMessage)continue;
    const msg=String(t.errorMessage);
    if(!(msg.includes(code)||code.includes(msg.slice(0,60))))continue;
    const at=obsTraceEventAt(t);
    if(at&&(!latest||at>latest))latest=at;
  }
  return latest;
}
// obsInsights generates deterministic insights from comparisons; omits items whose conditions are not met.
function obsInsights(view,kind){
  const a=state.analytics||{};
  const items=[];
  if(kind==='delivery'){
    const d=a.delivery||{},summary=a.summary||{};
    if(d.issues){
      const ratio=`<b>${d.delivered||0} / ${d.issues}</b>`;
      const active=(a.deliveries||[]).filter(obsDeliveryInProgress);
      const waiting=active.filter(obsDeliveryAwaitsApproval).length;
      const running=active.length-waiting;
      const statuses=[
        running?`${running} in progress`:'',
        waiting?`${waiting} awaiting approval`:'',
      ].filter(Boolean);
      items.push({text:[`${ratio} delivered`,...statuses].join(' · '),
        action:`data-obs-funnel="${waiting?'waiting':running?'in-progress':'all'}"`,label:'View'});
    }
    // End-to-end averages per requirement while execution averages per run; denominators differ, so list side by side.
    if(d.averageDurationMs&&d.averageExecutionDurationMs){
      items.push({text:`Requirements average <b>${duration(d.averageDurationMs)}</b> end to end; a single run averages ${duration(d.averageExecutionDurationMs)}`});
    }
    if(summary.runsPerIssue!=null&&d.issues){
      const runs=`<b>${Number(summary.runsPerIssue).toFixed(2)}</b>`,fails=summary.failuresPerIssue!=null?Number(summary.failuresPerIssue).toFixed(2):null;
      items.push({text:`${runs} runs per requirement${fails!=null?`, ${fails} failed`:''}`});
    }
    return obsInsightList(items);
  }
  const trend=a.trend||[];
  const tokenDelta=obsTrendGrain()==='all'?null:obsPeriodDelta(trend,'tokens');
  if(tokenDelta&&Math.abs(tokenDelta.pct)>=1){
    const range=obsPeriodRange(obsPeriodKey(),obsTrendGrain());
    const prevRange=range?obsPeriodRange(obsStepPeriodKey(obsPeriodKey(),obsTrendGrain(),-1),obsTrendGrain()):null;
    const bag=new Map();
    for(const t of a.runTraces||[]){
      const cur=obsTraceInRange(t,range),prev=prevRange&&obsTraceInRange(t,prevRange);
      if(!cur&&!prev)continue;
      const name=obsTraceSourceLabel(t);
      bag.set(name,(bag.get(name)||0)+(cur?1:-1)*Number(t.tokens||0));
    }
    const top=[...bag.entries()].sort((x,y)=>Math.abs(y[1])-Math.abs(x[1]))[0];
    const sameDir=top&&Math.sign(top[1])===Math.sign(tokenDelta.delta);
    items.push({text:`Tokens <b>${obsSignedPct(tokenDelta.pct)}</b> period-over-period${sameDir?`, driven by ${escapeHTML(top[0])} (${obsSignedTokens(top[1])})`:''}`,action:'data-obs-jump="sops"',label:"LOOP details"});
  }else{
    const flows=[...(a.workflows||[])].filter(w=>w.tokens>0).sort((x,y)=>y.tokens-x.tokens);
    const total=flows.reduce((n,w)=>n+w.tokens,0);
    if(flows.length>=2&&total)items.push({text:`<b>${escapeHTML(flows[0].name||flows[0].key)}</b> accounts for ${(flows[0].tokens*100/total).toFixed(0)}% of tokens across ${flows.length} LOOPs`,action:'data-obs-jump="sops"',label:"LOOP details"});
  }
  const cache=obsCacheStats(view);
  const models=[...(a.models||[])].filter(m=>m.tokens>0).sort((x,y)=>y.tokens-x.tokens);
  const modelTotal=models.reduce((n,m)=>n+m.tokens,0);
  if(cache.rate!=null||models.length){
    const parts=[];
    if(cache.rate!=null)parts.push(`Cache hit <b>${cache.rate.toFixed(0)}%</b>${cache.prevRate!=null?` (${(cache.rate-cache.prevRate)>=0?'+':'−'}${Math.abs(cache.rate-cache.prevRate).toFixed(0)} pt vs. prev)`:''}`);
    if(models.length&&modelTotal)parts.push(`${escapeHTML(models[0].name||models[0].key)} accounts for ${(models[0].tokens*100/modelTotal).toFixed(0)}%`);
    items.push({text:parts.join('; '),action:'data-obs-jump="models"',label:"Model details"});
  }
  const failed=view.failed||0;
  const groups=obsFailureGroups();
  if(failed>0&&groups.length){
    const all=groups.reduce((n,g)=>n+g.count,0);
    const top=groups[0];
    const credential=/api[ _-]?key|credential|unauthori[sz]ed|\b401\b|invalid[ _-]?token|token (?:invalid|expired)/i.test(top.code);
    const reason=view.period
      ?`; top cumulative cause: ${escapeHTML(top.code)} (${top.count})`
      :(groups.length===1||top.count===all?`; all caused by ${escapeHTML(top.code)}`:`; most frequent: ${escapeHTML(top.code)} (${top.count})`);
    items.push({text:`<b>${`${failed} ${failed===1?'failure':'failures'}`}</b>${reason}`,action:credential?'data-jump="settings"':'data-obs-jump="fails"',label:credential?"Configure credentials":"Failure details"});
  }else if(failed>0){
    items.push({text:`<b>${`${failed} ${failed===1?'failure':'failures'}`}</b>`,action:'data-obs-jump="fails"',label:"Failure details"});
  }
  return obsInsightList(items);
}
function obsCacheStats(view){
  const summary=state.analytics?.summary||{};
  const list=obsTrendWindow(state.analytics?.trend||[]);
  if(!view.period){
    const base=Number(summary.inputTokens||0)+Number(summary.cacheReadTokens||0);
    return {rate:base?Number(summary.cacheHitRate||0):null,read:summary.cacheReadTokens||0,write:summary.cacheWriteTokens||0,prevRate:null,series:list.map(obsTrendCacheHit).filter(v=>v!=null),known:true};
  }
  const sel=obsPeriodKey();
  const idx=list.findIndex(p=>p.date===sel);
  const point=idx>=0?list[idx]:null;
  const prev=idx>0?list[idx-1]:null;
  return {rate:point?obsTrendCacheHit(point):null,read:point?.cacheReadTokens,write:point?.cacheWriteTokens,prevRate:prev?obsTrendCacheHit(prev):null,series:list.map(obsTrendCacheHit).filter(v=>v!=null),known:!!point};
}

// ---------- Detail panel ----------
function obsRow(cells,attrs,cls){return {cells,attrs:attrs||'',cls:cls||''}}
function obsHtmlRows(list){
  return (list||[]).map(html=>{
    const m=String(html).match(/^<tr([^>]*)>([\s\S]*)<\/tr>$/);
    if(!m)return obsRow([html]);
    let attrs=m[1],cls='';
    attrs=attrs.replace(/\sclass="([^"]*)"/,(_,c)=>{cls=c;return ''});
    const cells=[...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x=>x[1]);
    return obsRow(cells,attrs.trim(),cls);
  });
}
function obsDetailScope(){return 'overview'}
function obsDetailGroups(){return obsUsageDetailGroups(obsScopedView())}
function obsDetailItems(groups){return (groups||obsDetailGroups()).flatMap(g=>g.items).filter(Boolean)}
function obsDetailCurrent(groups){
  const items=obsDetailItems(groups);
  const want=(state.obsDetailKeys||{})[obsDetailScope()];
  return items.find(i=>i.key===want)||items[0]||null;
}
function obsDetailCount(item){
  if(item.count!=null)return item.count;
  return (item.tables||[]).reduce((n,t)=>n+(t.rows||[]).length,0);
}
function obsRowText(row){return row.cells.map(c=>obsCsvText(c)).join(' ').toLowerCase()}
function obsDetailTable(tbl,query,highlight){
  const q=String(query||'').trim().toLowerCase();
  const rows=(tbl.rows||[]).filter(r=>!q||obsRowText(r).includes(q));
  const hl=String(highlight||'').trim().toLowerCase();
  const paged=tbl.pageKey?paginateList(tbl.pageKey,rows):{items:rows,total:rows.length,size:rows.length||1,page:1,pages:1,start:0,end:rows.length};
  const body=paged.items.map(r=>{
    const cls=[r.cls,hl&&obsRowText(r).includes(hl)?'obs-row-hl':''].filter(Boolean).join(' ');
    return `<tr${cls?` class="${cls}"`:''}${r.attrs?' '+r.attrs:''}>${r.cells.map(c=>`<td>${c}</td>`).join('')}</tr>`;
  }).join('')||`<tr><td colspan="${tbl.headers.length}" class="detail-empty">${escapeHTML(q?'No matching rows':tbl.empty||'No data')}</td></tr>`;
  return `${tbl.title?`<h4 class="obs-dtable-title">${tbl.title}${tbl.sub?`<span>${tbl.sub}</span>`:''}</h4>`:''}${tbl.lead||''}<div class="obs-tw"><table class="obs-table obs-dtable"><thead><tr>${tbl.headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>${tbl.pageKey?pagerHTML(tbl.pageKey,paged):''}`;
}
function obsDetailPanel(groups,active){
  groups=(groups||[]).map(g=>({...g,items:g.items.filter(Boolean)})).filter(g=>g.items.length);
  const items=groups.flatMap(g=>g.items);
  const item=items.find(i=>i.key===active)||items[0];
  if(!item)return '';
  const nav=groups.map(g=>`<h6>${g.group}</h6>`+g.items.map(it=>`<button type="button" data-obs-detail="${escapeHTML(it.key)}" class="${it.key===item.key?'active':''}">${it.title}<i>${obsDetailCount(it)}</i></button>`).join('')).join('');
  const query=state.obsDetailQuery||'';
  const tables=item.tables?.length;
  const tools=(tables?`<input type="search" class="obs-dsearch" data-obs-detail-search placeholder="Filter current table…" value="${escapeHTML(query)}" aria-label="Filter current table"><button type="button" class="obs-btn" data-obs-export-csv="${escapeHTML(item.key)}">${obsIcon('download')}CSV</button>`:'')+`<button type="button" class="obs-btn" data-obs-close-details>${'Close details'}</button>`;
  const body=tables?item.tables.map(t=>obsDetailTable(t,query,state.obsDetailHighlight)).join(''):(item.html||'');
  return `<section class="obs-dx" data-obs-card="detail" id="obsDetail"><nav class="obs-dnav" aria-label="Detail groups">${nav}</nav><div class="obs-dmain"><div class="obs-dtool"><div class="obs-dtool-title"><h3>${item.title}</h3>${item.sub?`<p>${item.sub}</p>`:''}</div>${tools}</div>${body}</div></section>`;
}
function obsDetailCard(){return obsDetailPanel(obsDetailGroups(),(state.obsDetailKeys||{})[obsDetailScope()])}
function obsPageToHighlight(item,highlight){
  const hl=String(highlight||'').trim().toLowerCase();
  if(!item||!hl)return;
  for(const tbl of item.tables||[]){
    if(!tbl.pageKey)continue;
    const idx=(tbl.rows||[]).findIndex(r=>obsRowText(r).includes(hl));
    if(idx>=0){state.listPages=state.listPages||{};state.listPages[tbl.pageKey]=Math.floor(idx/listPageSize(tbl.pageKey))+1}
  }
}
async function obsJumpDetail(key,highlight){
  obsCollapse();
  if(state.obsTab==='delivery'){obsSetDeliveryFilter(key||'all',true);return}
  state.obsDetailKeys=state.obsDetailKeys||{};
  state.obsDetailKeys[obsDetailScope()]=key;
  state.obsDetailQuery='';
  state.obsDetailHighlight=highlight||'';
  const opened=state.obsDetailsOpen;
  state.obsDetailsOpen=true;
  if(!state.obsAnalyticsFull||!obsAnalyticsMatchesCurrent())await obsLoadAnalytics();
  else if(!opened)renderObservability();
  if(!state.obsDetailsOpen||state.obsTab==='delivery'||state.obsAnalyticsError)return;
  obsPageToHighlight(obsDetailCurrent(),state.obsDetailHighlight);
  const card=obsRefreshCard('detail');
  if(!card)return;
  card.scrollIntoView?.({behavior:obsReducedMotion()?'auto':'smooth',block:'start'});
  const row=card.querySelector('.obs-row-hl');
  const wrap=row?.closest('.obs-tw');
  if(row&&wrap)wrap.scrollTop=Math.max(0,row.offsetTop-48);
}

// ---------- CSV ----------
function obsCsvText(v){
  return obsPlain(v).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
}
function obsCsvCell(v){
  let s=obsCsvText(v);
  if(/^[=+\-@\t\r]/.test(s))s="'"+s;
  return /[",\r\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;
}
function obsCsvContent(tables){
  const lines=[];
  (tables||[]).forEach((t,i)=>{
    if(tables.length>1){if(i)lines.push('');lines.push(obsCsvCell(t.title||''))}
    lines.push(t.headers.map(obsCsvCell).join(','));
    for(const r of t.rows||[])lines.push(r.cells.map(obsCsvCell).join(','));
  });
  return '\ufeff'+lines.join('\r\n')+'\r\n';
}
function obsCsvFileName(title){
  const project=currentProject();
  const clean=s=>String(s||'').replace(/<[^>]+>/g,'').replace(/[\\/:*?"<>|\s]+/g,'_').replace(/^_+|_+$/g,'');
  return `${clean(title)||'details'}-${clean(project?.name||project?.id||'all-projects')}-${new Date().toISOString().slice(0,10)}.csv`;
}
function obsExportCsv(key){
  let item=null;
  if(key==='deliveries')item=obsDeliveryTableDef(true);
  else item=obsDetailItems().find(i=>i.key===key);
  if(!item||!item.tables?.length){toast("The current table has no data to export");return}
  const blob=new Blob([obsCsvContent(item.tables)],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=obsCsvFileName(item.title);
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}

// ---------- Expanded modal ----------
// Each view hosts its own .obs-expand container because modals inside hidden views cannot be shown.
function obsExpandModal(card){
  const modal=card?.closest?.('.view')?.querySelector?.('.obs-expand')||document.getElementById('obsExpand');
  if(modal&&!modal.dataset.bound){
    modal.dataset.bound='1';
    modal.addEventListener('click',e=>{if(e.target===modal)obsCollapse()});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&obsExpandState)obsCollapse()});
    modal.addEventListener('keydown',e=>{if(e.key==='Tab'&&obsExpandState)obsTrapFocus(modal,e)});
  }
  return modal;
}
const OBS_FOCUSABLE='a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function obsTrapFocus(modal,e){
  const box=modal.querySelector('.obs-expand-box');
  const list=[...(box?.querySelectorAll(OBS_FOCUSABLE)||[])].filter(el=>!el.hidden&&el.offsetParent!==null);
  if(!list.length){e.preventDefault();box?.focus({preventScroll:true});return}
  const first=list[0],last=list[list.length-1],active=document.activeElement;
  const inside=box.contains(active);
  if(e.shiftKey&&(active===first||!inside||active===box)){e.preventDefault();last.focus()}
  else if(!e.shiftKey&&(active===last||!inside)){e.preventDefault();first.focus()}
}
function obsExpandExtra(key){
  if(key!=='trend')return '';
  const list=obsTrendWindow(state.analytics?.trend||[]);
  if(!list.length)return '';
  const sel=obsPeriodKey();
  const rows=list.slice().reverse().map(p=>{const rate=obsTrendModeValue(p,'rate'),hit=obsTrendCacheHit(p);return `<tr class="run-row${p.date===sel?' obs-row-hl':''}" data-obs-period="${escapeHTML(p.date||'')}"><td>${escapeHTML(obsTrendLabel(p))}</td><td>${formatTokens(p.tokens)}</td><td>${costLabel(p.costCny,obsCostKnown(p))}</td><td>${p.runs||0}</td><td>${p.issues||0}</td><td>${rate==null?'—':rate.toFixed(0)+'%'}</td><td>${hit==null?'—':hit.toFixed(0)+'%'}</td></tr>`}).join('');
  const grainEn={day:'Daily',week:'Weekly',month:'Monthly',all:'Monthly'}[obsTrendGrain()];
  const colEn={day:'Day',week:'Week',month:'Month',all:'Month'}[obsTrendGrain()];
  return `<h4>${`${grainEn} breakdown`}<span>${'Click a row to select the period'}</span></h4><div class="obs-tw"><table class="obs-table"><thead><tr><th>${colEn}</th><th>Tokens</th><th>Cost</th><th>Runs</th><th>Requirements</th><th>Success rate</th><th>Cache hit</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function obsRenderExpandExtra(){
  const box=(obsExpandState?.modal||document.getElementById('obsExpand'))?.querySelector('.obs-expand-box');
  if(!box||!obsExpandState)return;
  box.querySelector('.obs-expand-extra')?.remove();
  const extra=obsExpandExtra(obsExpandState.key);
  if(!extra)return;
  box.insertAdjacentHTML('beforeend',`<div class="obs-expand-extra">${extra}</div>`);
  obsBindActions(box.querySelector('.obs-expand-extra'));
}
function obsExpand(card,opts){
  opts=opts||{};
  const modal=obsExpandModal(card);
  const box=modal?.querySelector('.obs-expand-box');
  if(!card||!box)return;
  if(obsExpandState)obsCollapse({silent:true});
  const holder=document.createComment('obs-expand');
  card.before(holder);
  box.innerHTML='';
  box.appendChild(card);
  card.classList.add('is-expanded');
  const trigger=card.querySelector('[data-obs-expand]');
  if(trigger){trigger.innerHTML=OBS_COLLAPSE_ICON;trigger.title="Close";trigger.setAttribute('aria-label',"Close expanded view");obsHydrateIcons(trigger)}
  obsExpandState={card,holder,key:card.dataset.obsCard,trigger,modal};
  obsRenderExpandExtra();
  modal.hidden=false;
  document.body.classList.add('obs-expand-open');
  box.focus({preventScroll:true});
  requestAnimationFrame(()=>{
    for(const el of card.querySelectorAll('[data-obs-chart]')){
      const entry=obsChartEntry(el.dataset.obsChart);
      if(entry&&entry.el===el){entry.chart.resize();if(!opts.silent)obsReplayChart(entry.key)}
    }
    obsMountCharts(card);
  });
}
function obsCollapse(opts){
  opts=opts||{};
  const st=obsExpandState;
  if(!st)return;
  obsExpandState=null;
  const modal=st.modal||document.getElementById('obsExpand');
  const box=modal?.querySelector('.obs-expand-box');
  const card=st.card;
  card.classList.remove('is-expanded');
  const btn=card.querySelector('[data-obs-expand]');
  if(btn){btn.innerHTML=OBS_EXPAND_ICON;btn.title="Expand view";btn.setAttribute('aria-label',"Expand view");obsHydrateIcons(btn)}
  if(st.holder.isConnected)st.holder.replaceWith(card);
  else{obsDisposeCharts(card);card.remove()}
  if(box)box.innerHTML='';
  if(modal)modal.hidden=true;
  document.body.classList.remove('obs-expand-open');
  if(card.isConnected){
    for(const el of card.querySelectorAll('[data-obs-chart]')){const entry=obsChartEntry(el.dataset.obsChart);if(entry&&entry.el===el)entry.chart.resize()}
    if(!opts.silent)btn?.focus({preventScroll:true});
  }
}

// ---------- Count-up animation ----------
function obsCountUp(el){
  if(!el||el.dataset.obsCounted)return;
  el.dataset.obsCounted='1';
  if(obsReducedMotion()||el.children.length)return;
  const text=el.textContent;
  const m=text.match(/^([^\d]*?)(\d[\d,]*(?:\.\d+)?)([\s\S]*)$/);
  if(!m||/\d/.test(m[3]))return;
  const raw=m[2].replace(/,/g,''),to=parseFloat(raw);
  if(!Number.isFinite(to)||to===0)return;
  const dec=(raw.split('.')[1]||'').length,comma=m[2].includes(',');
  const fmt=v=>{const s=comma?v.toLocaleString('en-US',{minimumFractionDigits:dec,maximumFractionDigits:dec}):v.toFixed(dec);return m[1]+s+m[3]};
  const start=performance.now(),dur=700;
  el.textContent=fmt(0);
  const step=now=>{
    if(!el.isConnected){el.textContent=text;return}
    const k=Math.min(1,Math.max(0,(now-start)/dur));
    if(k>=1){el.textContent=text;return}
    el.textContent=fmt(to*(1-Math.pow(1-k,3)));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function obsSourceLabel(s){return s==='gongfeng'?'Gongfeng':s==='tapd'?'TAPD':s==='local'?'Local':s==='github'?'GitHub':s||'—'}
function obsCategoryLabel(k){return ({requirement:"Feature",bugfix:'Bug fix',refactor:"Tech improvement",other:"Other"}[k])||k||"Uncategorized"}
function obsTraceLabel(t){return [t.origin==='external'?'External'+' · '+(t.workflowName||''):obsSourceLabel(t.issueSource||'local'),t.externalId||t.issueId||t.runId].filter(Boolean).join(' ')}
function obsOverview(){
  obsCardBuilders={summary:obsSummaryCard,vibe:obsVibeCard,human:obsHumanTrendCard,cost:obsSummaryCostCard,detail:obsDetailCard};
  const detail=state.obsDetailsOpen&&state.obsAnalyticsFull?obsDetailCard():'';
  return `<div class="obs-summary-layout">${obsSummaryCard()}${detail}<div class="obs-summary-pair">${obsVibeCard()}${obsHumanTrendCard()}</div>${obsSummaryCostCard()}</div>`;
}
function obsActivityView(){
  const a=state.analytics||{};
  if(!a.activity)return null;
  if(obsTrendGrain()==='all')return a.activity;
  return (a.activityTrend||[]).find(p=>p.date===obsPeriodKey())||{sessions:0,collaborativeSessions:0,requirements:0,sopRuns:0,
    ...(a.activity.sessionUsage?{sessionUsage:{},collaborativeUsage:{}}:{})};
}
function obsActivityUsageCard(a,collaborative){
  const usage=a?.[collaborative?'collaborativeUsage':'sessionUsage'];
  const missing=Number(usage?.missingReplies||0),reported=Number(usage?.reportedReplies||0);
  const undated=Number(usage?.undatedReplies||0);
  const input=formatTokens(usage?.inputTokens||0),output=formatTokens(usage?.outputTokens||0);
  const foot=missing
    ?`${missing} replies missing usage · reported usage only`
    :`Input ${input} / Output ${output}`;
  return {
    label:collaborative?'Collaborative session tokens':'Session tokens',
    value:!usage?'—':(!reported&&missing?'Not recorded':formatTokens(usage.tokens||0)),
    foot:usage?foot:'No usage recorded',
    tip:[
      collaborative?"Tokens from ordinary conversations where at least two people actually spoke. They are already included in conversation tokens. Do not add them again.":"Model usage of saved replies in ordinary conversations, by reply time. Excludes LOOP execution. History inherited by a branch is not counted again.",
      "The total uses totalTokens reported by the model. When that is missing, it is input plus output. Cache reads and writes are listed separately. Personal scope shows usage for conversations you created or joined.",
      ["Replies recorded",String(reported)],["Replies not collected",String(missing)],
      ["Cache reads",usage?formatTokens(usage.cacheReadTokens||0):'—'],["Cache writes",usage?formatTokens(usage.cacheWriteTokens||0):'—'],
      ...(undated?[`${undated} replies lack timestamps and are counted only in all-time usage.`]:[]),
    ],
  };
}
function obsActivityKpis(){
  const a=obsActivityView();
  const n=key=>a?String(a[key]||0):'—';
  const sessions=a?.sessions||0,collaborative=a?.collaborativeSessions||0;
  const rate=sessions?collaborative*100/sessions:0;
  return obsKpiGroups([obsKpiGroup("Vibe Coding and collaboration",[
    {label:"Conversations",value:n('sessions'),foot:"Conversations, including archived ones",tip:["Deduplicated by conversation ID. Excludes automatic LOOP discussions. Deleted conversations are not counted. Personal scope includes conversations you created or actually joined."]},
    {label:"Requirement created",value:n('requirements'),foot:"Distinct requirement IDs",tip:["Requirements created in the current scope, including synced ones. They do not have to have started a LOOP. Personal scope filters by the requirement owner. It does not infer that a conversation created the requirement."]},
    {label:'Requirement LOOPs',value:n('sopRuns'),foot:"LOOP runs started",tip:["Counts only top-level LOOP runs linked to a requirement. Repeat starts count separately. Excludes chat workspaces and child runs. Personal scope uses the run owner."]},
    {label:"Shared conversations",value:n('collaborativeSessions'),foot:a?(sessions?`${rate.toFixed(1)}% of sessions`:"No conversations"):"No metrics yet",meter:rate,tip:["At least two different users actually sent messages in the same regular session. Bot replies, scheduled triggers, system receipts and project member counts do not count as participants. Collaboration share = multi-user sessions ÷ sessions."]},
    obsActivityUsageCard(a,false),obsActivityUsageCard(a,true),
  ],'Counts by creation time, tokens by reply time'+' · '+escapeHTML(obsRangeCaption()))]);
}
function obsUsageKpis(view){
  const summary=state.analytics?.summary||{};
  const demo=view.demo||{};
  const trend=state.analytics?.trend||[];
  const list=obsTrendWindow(trend);
  const all=obsTrendGrain()==='all';
  const rangeName=obsRangeCaption();
  const total=view.total||0,succeeded=view.succeeded||0,failed=view.failed||0,reworked=view.reworked;
  const totalTokens=view.tokens||0,totalCost=view.cost||0;
  const d=metric=>all?null:obsPeriodDelta(trend,metric);
  const dl=(delta,invert)=>delta?obsDelta(delta.current,delta.previous,invert):'';
  const prevLabel=d('tokens')?.previousLabel||'';
  const cache=obsCacheStats(view);
  const spark=metric=>obsSpark(list.map(p=>metric==='rate'?obsTrendModeValue(p,'rate'):obsTrendValue(p,metric)).filter(v=>v!=null));
  const cum=(text)=>view.period?text:'';
  const tokenTotal=formatTokens(totalTokens);
  const tokenFoot=view.inputTokens!=null
    ?`Input ${formatTokens(view.inputTokens)} / Output ${formatTokens(view.outputTokens)}`
    :view.period
      ?`${tokenTotal} this ${obsTrendGrain()}`
      :`${tokenTotal} all time`;
  const successFoot=`${succeeded} succeeded / ${failed} failed${view.firstPass!=null?` · First-pass ${total?percent(view.firstPass):'—'}`:''}`;
  const costFoot='CNY · reported first, public rates when missing';
  const costTip='Prefer valid executor-reported USD amounts, including explicit zero, at 1 USD = 7 CNY. CodeBuddy’s compatibility zero is treated as missing. Missing reports use public model rates; unavailable estimates remain unknown. Credits are not currency.';
  const deltaTip=prevLabel?[`Compared with: ${escapeHTML(prevLabel)}`]:[];
  const convTokens=view.conversationTokens||0,convCost=view.conversationCost||0;
  const convTip=convTokens?[["Of which code changes via conversation",formatTokens(convTokens)]]:[];
  const usage=obsKpiGroup("Usage · LOOP and coding conversations",[
    {label:`${rangeName} tokens`,value:tokenTotal,delta:dl(d('tokens'),true),spark:spark('tokens'),foot:tokenFoot,tip:[["Input",view.inputTokens!=null?formatTokens(view.inputTokens):'—'],["Output",view.outputTokens!=null?formatTokens(view.outputTokens):'—'],["Cache reads",formatTokens(cache.read||0)],["Cache writes",formatTokens(cache.write||0)],...convTip,...(view.period?[["All time",formatTokens(summary.totalTokens)]]:[]),...deltaTip]},
    {label:`${rangeName} cost`,value:costLabel(totalCost,view.costKnown),delta:dl(d('cost'),true),spark:spark('cost'),foot:costFoot+cum(` · Total ${costLabel(summary.totalCostCny,obsCostKnown(summary))}`),tip:[...(convCost?[["Of which code changes via conversation",costLabel(convCost,view.conversationCostKnown!==false)]]:[]),costTip,...deltaTip]},
    {label:"Cache hit rate",value:cache.rate==null?'—':cache.rate.toFixed(0),unit:cache.rate==null?'':'%',delta:cache.rate!=null&&cache.prevRate!=null?obsDelta(cache.rate,cache.prevRate,false,'pt'):'',meter:cache.rate==null?0:cache.rate,foot:`${'Cache reads'} ${formatTokens(cache.read||0)}`,tip:["Cache hit = cache reads ÷ (input + cache reads). Higher is more economical."]},
  ]);
  const output=obsKpiGroup("LOOP output and quality",[
    {label:`${rangeName} runs`,value:String(total),delta:dl(d('runs')),spark:spark('runs'),foot:`${view.active||0} active${cum(` · Total ${summary.totalRuns||0}`)}`,tip:['Counts LOOP runs only; chat workspaces are excluded.',["Success",String(succeeded)],["Failed",String(failed)],["Cancel",String(view.cancelled||0)],...deltaTip]},
    {label:`${rangeName} requirements`,value:String(view.uniqueIssues||0),delta:dl(d('issues')),spark:spark('issues'),foot:`${view.runsPerIssue!=null?Number(view.runsPerIssue).toFixed(1):'—'} runs/req${cum(` · Total ${summary.uniqueIssues||0}`)}`,tip:['Requirements with LOOP runs, deduplicated by Issue / TAPD ID; direct chat edits are shown under "Changed in chat" below.',...deltaTip]},
    {label:"Success rate",value:total?percent(view.successRate):'—',meter:total?view.successRate:0,foot:successFoot,tip:["Success rate = successes ÷ (successes + failures), excluding cancellations and in-progress runs."]},
    {label:'P95 run time',value:view.p95?duration(view.p95):'—',foot:`Avg ${view.avgExec?duration(view.avgExec):'—'}${view.wait?` · Wait ${duration(view.wait)}`:''}`,tip:['P95: 95% of executions complete within this duration. External workflows use reported execution times.']},
  ],escapeHTML(rangeName));
  const conv=obsConversationKpis(view,rangeName,totalTokens,totalCost);
  const loop=obsKpiGroup('Loop automation',[
    {label:"Avg tokens / Run",value:total?formatTokens(demo.averageTokensPerRun):'—',foot:`LOOP ${formatTokens(view.sopTokens??totalTokens)} ÷ ${total} runs`},
    {label:"Tool call success rate",value:demo.toolCallsObserved?percent(demo.toolSuccessRate):'—',meter:demo.toolCallsObserved?demo.toolSuccessRate:0,foot:`${demo.toolCallsSucceeded||0} succeeded / ${demo.toolCallsFailed||0} failed · finished events only`},
    {label:"Avg. human interventions",value:demo.coveredRuns?Number(demo.averageHumanInterventions||0).toFixed(2):'—',foot:`${demo.humanInterventions||0} human decisions ÷ ${demo.coveredRuns||0} platform runs · excl. pause/resume`},
    {label:"Automation rate",value:demo.coveredSucceededRuns?percent(demo.automationRate):'—',meter:demo.coveredSucceededRuns?demo.automationRate:0,foot:`${demo.automatedSucceededRuns||0} fully automated / ${demo.coveredSucceededRuns||0} platform succeeded`},
  ],`<span class="obs-info" tabindex="0">Notes<span class="obs-tip" role="tooltip">${view.period?`Counts runs in ${escapeHTML(rangeName)} only; click the trend chart to switch periods. `:'All numbers drill down to workflow_task_id, run_id, trace_id, and raw events. '}${'Counts LOOP runs only (excludes direct chat edits). Auto-completion rate covers runs with platform events; external summaries do not infer human interventions.'}</span></span>`);
  return obsKpiGroups([output,usage])+(conv?obsKpiGroups([conv],'is-loop'):'')+obsKpiGroups([loop],'is-loop');
}
// obsConversationKpis groups everything done by changing code directly in a
// conversation, without a LOOP. Empty when there is none.
function obsConversationKpis(view,rangeName,totalTokens,totalCost){
  const summary=state.analytics?.summary||{};
  if(!(summary.conversationWorkspaces||summary.conversationIssues||summary.conversationTokens))return '';
  const tokens=view.conversationTokens||0,cost=view.conversationCost||0,spaces=view.conversationWorkspaces||0;
  const share=(part,whole)=>whole>0?Math.min(100,part*100/whole):0;
  const pct=v=>v>0&&v<1?'<1%':Math.round(v)+'%';
  const tokenShare=share(tokens,totalTokens),costShare=share(cost,totalCost);
  return obsKpiGroup("Change code in chat · no LOOP",[
    {label:`${rangeName} requirements`,value:String(view.conversationIssues||0),foot:`${view.period?`${summary.conversationIssues||0} total, `:''}${summary.conversationIssuesWithMr||0} with PR · ${summary.conversationIssuesDelivered||0} delivered`,tip:["Issues identified in conversations and linked to conversation workspaces, deduplicated per issue.",'Requirements completed directly in chat are marked "Delivered in chat" on the Delivery tab once their PR merges into the default branch.']},
    {label:`${rangeName} tokens`,value:formatTokens(tokens),meter:tokenShare,foot:`${pct(tokenShare)} of all tokens`,tip:['Included in total tokens under Spend above.']},
    {label:`${rangeName} cost`,value:costLabel(cost,view.conversationCostKnown!==false),meter:costShare,foot:`${pct(costShare)} of total cost`,tip:['Included in total cost under Spend above.']},
    {label:`${rangeName} workspaces`,value:String(spaces),foot:view.conversationLinked!=null?`${view.conversationLinked} linked · ${Math.max(0,spaces-view.conversationLinked)} unlinked`:"Counted by creation time",tip:['Counts each opened chat workspace. Workspaces are not LOOP runs and do not count toward run count, success rate, or duration.']},
  ],`<span class="obs-info" tabindex="0">Notes<span class="obs-tip" role="tooltip">Covers direct code edits made in conversations without running a LOOP. Tokens and cost are included in Usage totals above; workspaces and requirements are excluded from LOOP output/quality and Loop automation.</span></span>`);
}

// ---------- Trend ----------
function obsTrendCard(){
  const trend=state.analytics?.trend||[];
  const list=obsTrendWindow(trend);
  const grainName=obsGrainCaption();
  const unit={day:'day',week:'week',month:'month',all:'month'}[obsTrendGrain()];
  const metric=obsTrendMetric();
  const tokenDelta=obsPeriodDelta(trend,'tokens'),issueDelta=obsPeriodDelta(trend,'issues');
  const last=list[list.length-1]||{};
  const seg=obsSeg('data-obs-metric',[['tokens','Token'],['comp',"Composition"],['cost',"Cost"],['runs',"Runs"],['issues',"Requirements"],['rate',"Success rate"]],metric,true);
  const compare=`<div class="obs-trend-compare"><span>${`Latest ${unit} tokens (including the current period)`} <b>${obsFormatTrendValue(tokenDelta?tokenDelta.current:obsTrendValue(last,'tokens'),'tokens')}</b></span>${obsDeltaChip(tokenDelta,true)||'<em class="obs-delta flat">Insufficient data for period comparison</em>'}<span>Requirements <b>${obsFormatTrendValue(issueDelta?issueDelta.current:obsTrendValue(last,'issues'),'issues')}</b></span>${obsDeltaChip(issueDelta)||''}</div>`;
  const sel=obsPeriodKey();
  const prev=obsTrendPrevPoints(trend,list);
  const hasPrev=metric!=='comp'&&!!prev&&prev.some(p=>p&&obsTrendModeValue(p,metric)!=null);
  const legend=metric==='comp'?'<div class="obs-legend"><span><i style="background:var(--c1)"></i>Input</span><span><i style="background:var(--c2)"></i>Output</span><span><i style="background:var(--c3)"></i>Cache read</span><span><i style="background:var(--c4)"></i>Cache write</span></div>':`<div class="obs-legend"><span><i style="background:var(--c1)"></i>Current period</span>${hasPrev?'<span><i class="dash"></i>Previous period</span>':''}</div>`;
  const chart=obsChartSlot('trend',{
    empty:!list.length,emptyText:"No trend data",
    option:(theme,reduced)=>obsTrendOption(list,metric,sel,prev,obsChartFormatters(theme,reduced)),
    fallback:()=>obsTrendChart(trend,metric==='comp'?'tokens':metric),
    axisClick:idx=>{const p=list[idx];if(p&&p.date)obsSelectTrendPeriod(p.date)}
  },240);
  return obsCard('trend',"Trend",`Compare by ${unit}. Select a ${unit} to see its metrics.`,seg,`${compare}${chart}${legend}`,{expand:true,klass:'obs-trend-card'});
}

// ---------- Token breakdown ----------
const OBS_BREAKDOWN_DIMS=[['sop','LOOP'],['model',"Model"],['node',"Step"],['src',"Source"],['origin',"Run"],['cat',"Type"]];
function obsBreakdownRowsFor(dim){
  const a=state.analytics||{};
  if(dim==='model')return (a.models||[]).map(m=>({key:m.key,name:m.name||m.key,tokens:m.tokens,costCny:m.costCny}));
  if(dim==='node')return (a.nodes||[]).map(n=>({key:n.key,name:n.name||n.key,tokens:n.tokens,costCny:n.costCny||0}));
  if(dim==='src')return (a.issueSources||[]).map(s=>({key:s.key,name:obsSourceLabel(s.key),tokens:s.tokens,costCny:s.costCny}));
  if(dim==='cat')return (a.categories||[]).map(c=>({key:c.key,name:obsCategoryLabel(c.key),tokens:c.tokens,costCny:c.costCny}));
  if(dim==='origin'){
    const bag={internal:{key:'internal',name:'In-platform LOOPs',tokens:0,costCny:0},external:{key:'external',name:'External workflows',tokens:0,costCny:0}};
    for(const t of a.runTraces||[]){const b=bag[t.origin==='external'?'external':'internal'];b.tokens+=Number(t.tokens||0);b.costCny+=Number(t.costCny||0)}
    return Object.values(bag).filter(r=>r.tokens||r.costCny);
  }
  return (a.workflows||[]).map(w=>({key:w.key,name:w.name||w.key,tokens:w.tokens,costCny:w.costCny}));
}
// Conversation workspaces are not LOOP runs, so the LOOP-based dimensions miss
// them; one slice keeps every ring equal to the Token / cost totals. Sources
// already carry the usage of conversations that are linked to a requirement.
function obsBreakdownConversationRow(dim){
  const s=state.analytics?.summary||{};
  if(dim==='src'||!(s.conversationTokens||s.conversationCostCny))return null;
  return {key:'__conversation',name:'Coding in chat',tokens:Number(s.conversationTokens||0),costCny:Number(s.conversationCostCny||0),conversation:true};
}
function obsBreakdownRows(dim,metric){
  const conv=obsBreakdownConversationRow(dim);
  const pinned=conv&&obsBreakdownValue(conv,metric)>0?[conv]:[];
  const rows=obsBreakdownRowsFor(dim).filter(r=>obsBreakdownValue(r,metric)>0).sort((x,y)=>obsBreakdownValue(y,metric)-obsBreakdownValue(x,metric));
  const limit=6-pinned.length;
  if(rows.length<=limit)return [...rows,...pinned];
  // Conversation usage is often small: keep it visible instead of folding it.
  const rest=rows.slice(limit-1);
  return [...rows.slice(0,limit-1),{key:'__other',name:`${rest.length} other items`,tokens:rest.reduce((n,r)=>n+Number(r.tokens||0),0),costCny:rest.reduce((n,r)=>n+Number(r.costCny||0),0),other:true},...pinned];
}
function obsBreakdownState(){
  let dim=OBS_BREAKDOWN_DIMS.some(([k])=>k===state.obsBdDim)?state.obsBdDim:'sop';
  const metric=state.obsBdMetric==='cost'?'cost':'tokens';
  if(obsBreakdownRows(dim,metric).length<2){
    const alt=OBS_BREAKDOWN_DIMS.find(([k])=>obsBreakdownRows(k,metric).length>=2);
    if(alt&&!state.obsBdDim)dim=alt[0];
  }
  return {dim,metric};
}
function obsBreakdownTarget(dim){return ({sop:'sops',model:'models',node:'nodes',src:'dist',cat:'dist',origin:'traces'})[dim]||'sops'}
function obsBreakdownCard(){
  const {dim,metric}=obsBreakdownState();
  const rows=obsBreakdownRows(dim,metric);
  const total=obsBreakdownTotal(rows,metric);
  const fmt=metric==='cost'?(v=>'¥'+Number(v||0).toFixed(2)):formatTokens;
  const dims=obsSeg('data-obs-bd-dim',OBS_BREAKDOWN_DIMS.map(([k,l])=>{const n=obsBreakdownRows(k,metric).length;return [k,l,n<2,n<2?"This dimension has at most one group with data":'']}),dim,true);
  const metrics=obsSeg('data-obs-bd-metric',[['tokens','Token'],['cost',"Cost"]],metric,true);
  const legend=rows.map((r,i)=>`<button type="button" class="obs-bd-row" data-obs-bd-row="${i}" title="View details"><i style="background:${r.conversation?OBS_CONVERSATION_COLOR:['var(--c1)','var(--c2)','var(--c3)','var(--muted-2)','var(--c4)','var(--panel-3)'][Math.min(i,5)]}"></i><span>${escapeHTML(r.name)}</span><b>${fmt(obsBreakdownValue(r,metric))}</b><em>${total?(obsBreakdownValue(r,metric)*100/total).toFixed(0):0}%</em></button>`).join('');
  const chart=obsChartSlot('breakdown',{
    empty:!rows.length,emptyText:"No usage yet",
    option:(theme,reduced)=>obsBreakdownOption(rows,metric,obsChartFormatters(theme,reduced)),
    fallback:()=>`<div class="obs-bd-bars">${rows.map(r=>`<div><span>${escapeHTML(r.name)}</span>${obsMeter(total?obsBreakdownValue(r,metric)*100/total:0)}</div>`).join('')}</div>`,
    on:{click:p=>obsBreakdownJump(p.dataIndex),mouseover:p=>obsBreakdownMark(p.dataIndex),mouseout:()=>obsBreakdownMark(null)}
  },200);
  const cumulative=obsTrendGrain()!=='all';
  const center=rows.length?`<div class="obs-bd-center"><b>${fmt(total)}</b><span>${cumulative?"All time":''}${metric==='cost'?"Cost":'Token'}</span></div>`:'';
  return obsCard('breakdown',metric==='cost'?"Cost breakdown":"Token breakdown",cumulative?"Totals cover all periods. Select an item to see its details.":"Grouped by dimension. Select an item to see its details.",`${metrics}`,`<div class="obs-bd-dims">${dims}</div><div class="obs-bd"><div class="obs-bd-ring">${chart}${center}</div><div class="obs-bd-legend">${legend}</div></div>`,{expand:true});
}
function obsBreakdownMark(i){
  document.querySelectorAll('[data-obs-bd-row]').forEach(r=>r.classList.toggle('is-hover',i!=null&&Number(r.dataset.obsBdRow)===i));
}
function obsBreakdownHover(i){
  obsBreakdownMark(i);
  const entry=obsChartEntry('breakdown');
  if(!entry)return;
  entry.chart.dispatchAction({type:'downplay',seriesIndex:0});
  if(i!=null)entry.chart.dispatchAction({type:'highlight',seriesIndex:0,dataIndex:i});
}
function obsBreakdownJump(i){
  const {dim,metric}=obsBreakdownState();
  const row=obsBreakdownRows(dim,metric)[i];
  if(!row)return;
  if(row.conversation){state.obsDeliveryFilter='direct';switchObsTab('delivery');return}
  obsJumpDetail(obsBreakdownTarget(dim),row.other?'':(dim==='origin'?(row.key==='external'?"External":''):row.name));
}

// ---------- Quality ----------
function obsQualityCard(){
  const view=obsScopedView();
  const failed=view.failed||0,reworked=view.reworked,cancelled=view.cancelled||0,attempts=(view.succeeded||0)+failed;
  const groups=obsFailureGroups().slice(0,4);
  const max=Math.max(1,...groups.map(g=>g.count));
  const reasons=groups.map(g=>{
    const latest=obsFailureLatest(g.code,view.traces);
    return `<button type="button" class="obs-fail-row" data-obs-jump="fails" data-obs-hl="${escapeHTML(g.code.slice(0,60))}"><span title="${escapeHTML(g.code)}">${escapeHTML(g.code.slice(0,80))}</span><b>${g.count}</b><div class="obs-fail-meta">${obsMeter(g.count*100/max)}<em>${g.nodes.size?escapeHTML([...g.nodes].slice(0,2).join(', ')):'Run'}${latest?' · '+relativeTime(latest.toISOString()):''}</em></div></button>`;
  }).join('');
  const body=`<div class="obs-signal-row"><div><b data-obs-count>${failed}</b><span>Failed</span></div><div><b data-obs-count>${reworked==null?'—':reworked}</b><span>Reworked</span></div><div><b data-obs-count>${cancelled}</b><span>Cancelled</span></div><div><b>${attempts?percent(view.successRate):'—'}</b><span>Success rate</span></div></div>${reasons?`<h4 class="obs-sub-title">${view.period?'Failure reasons (cumulative)':"Failure reason"}<span>${view.period?"Does not change with the selected period; ":''}click a row to view failure details</span></h4><div class="obs-fails">${reasons}</div>`:'<div class="obs-ok">No failed runs</div>'}`;
  return obsCard('quality',"Quality signals","Failures first",`<a href="#" class="obs-link" data-obs-jump="nodes">Node details</a>`,body);
}

// ---------- Execution hours heatmap ----------
function obsTraceWeekHour(traces){
  const bag=new Map();
  for(const t of traces||[]){
    const at=obsTraceEventAt(t);
    if(!at)continue;
    const weekday=(at.getDay()+6)%7,hour=at.getHours();
    const k=weekday*24+hour;
    const c=bag.get(k)||{weekday,hour,runs:0,tokens:0,costCny:0};
    c.runs++;c.tokens+=Number(t.tokens||0);c.costCny+=Number(t.costCny||0);
    bag.set(k,c);
  }
  return [...bag.values()];
}
function obsHeatCells(view){
  if(view.period)return obsTraceWeekHour(view.traces);
  return state.analytics?.weekHour||null;
}
function obsHeatCard(){
  const view=obsScopedView();
  const cells=obsHeatCells(view);
  if(cells==null&&!(view.traces||[]).length)return '';
  const list=cells||obsTraceWeekHour(view.traces);
  const metric=state.obsHeatMetric==='runs'?'runs':'tokens';
  const peak=obsHeatPeak(list,metric);
  const weekdays=obsWeekdayLabels();
  const peakText=peak?`${'Peak'} ${weekdays[peak.weekday]} ${String(peak.hour).padStart(2,'0')}:00 · ${metric==='runs'?peak.value+' runs':formatTokens(peak.value)}`:'';
  const chart=obsChartSlot('heat',{
    empty:!list.length,emptyText:"No execution history",
    option:(theme,reduced)=>obsHeatOption(list,metric,obsChartFormatters(theme,reduced)),
    fallback:()=>{const grid=obsHeatMatrix(list);const max=Math.max(1,...grid.flat().map(c=>metric==='runs'?c.runs:c.tokens));return `<div class="obs-heat-fallback">${grid.map((row,d)=>`<div><span>${weekdays[d]}</span>${row.map((c,h)=>{const v=metric==='runs'?c.runs:c.tokens;return `<i title="${weekdays[d]} ${h}:00 · ${metric==='runs'?v+' runs':formatTokens(v)}" style="opacity:${v?(.15+.85*v/max).toFixed(2):.06}"></i>`}).join('')}</div>`).join('')}</div>`}
  },220);
  const tz=obsTimeZone();
  return obsCard('heat',"Execution hours",`${`Day of week × hour (${escapeHTML(tz)})`}${peakText?' · '+peakText:''}`,obsSeg('data-obs-heat-metric',[['tokens','Token'],['runs',"Runs"]],metric,true),chart,{expand:true});
}
function obsTimeZone(){
  try{return Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(e){return ''}
}

// ---------- Detail table definitions ----------
function obsDisplayRunStatus(run,status){
  return run.paused?'paused':run.awaitingApproval?'waiting_approval':status;
}
function obsTraceStatusHTML(trace){
  const status=obsDisplayRunStatus(trace,trace.status);
  return `<span class="status ${escapeHTML(status||'')}">${escapeHTML(obsRunStatusText(status)||'—')}</span>`;
}
function obsOutcomeText(stats){
  return stats.succeeded||stats.failed?percent(stats.successRate):'—';
}
function obsTraceRows(traces){
  return traces.map(t=>{
    const source=t.origin==='external'?'External'+' · '+(t.workflowName||''):obsSourceLabel(t.issueSource||'local');
    const issueRef=t.externalId||t.issueId||'—';
    const issue=t.externalUrl?`<a href="${escapeHTML(safeURL(t.externalUrl))}" target="_blank" rel="noopener noreferrer">${escapeHTML(source+' '+issueRef)}</a>`:`${escapeHTML(source+' '+issueRef)}`;
    const task=t.workflowTaskId?`<code title="${escapeHTML(t.workflowTaskId)}">${escapeHTML(t.workflowTaskId.slice(-12))}</code>`:'—';
    const runId=String(t.runId||''),traceId=String(t.traceId||t.runId||'');
    const relation=t.origin==='external'?`<code title="${escapeHTML(t.externalId||'')}">${'External run'} ${escapeHTML(t.externalId||'')}</code>`:`<div class="obs-trace-ids"><code title="${escapeHTML(runId)}">Run ${escapeHTML(runId.slice(-12))}</code><code title="${escapeHTML(traceId)}">Trace ${escapeHTML(traceId.slice(-12))}</code></div>`;
    const observed=(t.toolCallsSucceeded||0)+(t.toolCallsFailed||0);
    const tools=observed?`${t.toolCallsSucceeded||0}/${observed} succeeded`:(t.toolCalls?`${t.toolCalls} ${t.toolCalls===1?'call':'calls'} · results unreported`:'—');
    const error=t.errorMessage?`<span class="obs-trace-error" title="${escapeHTML(t.errorMessage)}">${escapeHTML(t.errorNodeId||'Run')} · ${escapeHTML(t.errorMessage)}</span>`:'—';
    return obsRow([issue,task,relation,obsTraceStatusHTML(t),t.durationMs?duration(t.durationMs):'—',formatTokens(t.tokens),costLabel(t.costCny,t.costKnown),tools,t.origin==='external'?"Not reported":String(t.humanInterventions||0),error],t.origin==='external'?'':`data-open-run="${escapeHTML(runId)}"`,'run-row');
  });
}
function obsApprovalTraceRows(traces){
  return traces.filter(t=>t.awaitingApproval).map(t=>{
    const runId=escapeHTML(t.runId||'');
    const issue=escapeHTML(obsTraceLabel(t));
    const steps=(t.approvalSteps||[]).join(', ');
    const reason=steps?`Awaiting a decision · ${steps}`
      :'The run is waiting for a decision';
    const open=`<button type="button" class="obs-btn">${'Review pending items'}</button>`;
    return obsRow([issue,`<code>${runId}</code>`,escapeHTML(reason),open],`data-open-run="${runId}"`,'run-row');
  });
}
function obsNodeStatuses(stats){
  const counts=stats.nodeStatuses;
  if(!counts)return '—';
  const statuses=[
    ['pending','Not started'],['running','Running'],
    ['waiting_approval','Needs approval'],['paused','Paused'],
    ['succeeded','Succeeded'],['failed','Failed'],
    ['skipped','Skipped'],['cancelled','Cancelled'],
  ];
  const parts=statuses.filter(([key])=>counts[key]).map(([key,label])=>`${label} ${counts[key]}`);
  const other=Object.entries(counts).reduce((sum,[key,count])=>sum+(statuses.some(([known])=>known===key)?0:count),0);
  if(other)parts.push(`${'Other'} ${other}`);
  return escapeHTML(parts.join(' · '))||'—';
}
function obsExecutionUsageTables(executors){
  const origins=obsBreakdownRowsFor('origin');
  const conversation=obsBreakdownConversationRow('origin');
  if(conversation)origins.push(conversation);
  const total=obsBreakdownTotal(origins,'tokens');
  return [
    {title:'Execution mode',headers:['Mode','Tokens','Token share','Recorded cost'],
      rows:origins.map(item=>obsRow([escapeHTML(item.name),formatTokens(item.tokens),total?percent(item.tokens*100/total):'—',costLabel(item.costCny)]))},
    {title:'By executor',sub:'LOOP steps with a recorded executor',
      headers:['Executor','Step executions','Tokens','Share of total tokens','Cost'],
      rows:executors.map(item=>obsRow([obsUserText(item.name||item.key),String(item.runs),formatTokens(item.tokens),percent(item.tokenSharePct||0),costLabel(item.costCny,item.costUnknownRuns<item.runs)]))},
  ];
}
function obsUsageDetailGroups(view){
  const a=state.analytics||{};
  const traces=view.traces||[];
  const stats=(a.workflows||[]).map(w=>({...w,name:w.name||w.key}));
  const nodeStats=a.nodes||[];
  const trend=obsTrendWindow(a.trend||[]);
  const grainName=obsGrainCaption();
  const selectedPeriod=obsPeriodKey();
  const maxTrend=Math.max(1,...trend.map(t=>t.tokens||0));
  const traceTable={headers:['TAPD / Requirement','workflow_task_id','Run / Trace',"Status","Duration",'Tokens',"Cost","Tool","Human","Error location"],rows:obsTraceRows(traces),pageKey:'obs-traces',empty:"No runs yet"};
  const waitingTable={headers:['Linked requirement','Run','Reason','Action'],rows:obsApprovalTraceRows(traces),pageKey:'obs-approval-runs',empty:'No runs awaiting approval in this scope'};
  const recent={headers:["Requirement / LOOP","Status","Duration",'Tokens',"Cost"],rows:traces.slice(0,8).map(t=>obsRow([escapeHTML(obsTraceLabel(t)),obsTraceStatusHTML(t),t.durationMs?duration(t.durationMs):'—',formatTokens(t.tokens),costLabel(t.costCny,t.costKnown)],t.origin==='external'?'':`data-open-run="${escapeHTML(t.runId||'')}"`,'run-row')),empty:"No runs yet"};
  const trendTable={headers:[grainName,"Runs","Requirements","Success","Failed",'Tokens',"Input / Output","Cost","Run duration",''],rows:trend.slice().reverse().map(t=>obsRow([escapeHTML(obsTrendLabel(t)),String(t.runs),String(t.issues||0),String(t.succeeded),String(t.failed||0),formatTokens(t.tokens),`${formatTokens(t.inputTokens)} / ${formatTokens(t.outputTokens)}`,costLabel(t.costCny,obsCostKnown(t)),t.executionDurationMs?duration(t.executionDurationMs):'—',`<span class="obs-mini-bar"><i style="width:${Math.round((t.tokens||0)*100/maxTrend)}%"></i></span>`],`data-obs-period="${escapeHTML(t.date||'')}"`,`run-row${t.date===selectedPeriod?' obs-period-active':''}`)),empty:"No trend data"};
  const sopTable={headers:['LOOP',"Runs","Success rate","Rework rate","Cancel rate",'Tokens',"Input / Output",'Token share',"Cost","Cost share","Avg run time"],rows:stats.map(w=>obsRow([`<b>${escapeHTML(w.name)}</b>`,String(w.runs),obsOutcomeText(w),w.qualityUnknownRuns===w.runs?'—':percent(w.reworkRate),percent(w.cancelRate),formatTokens(w.tokens),`${formatTokens(w.inputTokens)} / ${formatTokens(w.outputTokens)}`,w.tokenSharePct!=null?w.tokenSharePct.toFixed(1)+'%':'—',costLabel(w.costCny,!w.costUnknownRuns),w.costSharePct!=null?w.costSharePct.toFixed(1)+'%':'—',w.averageExecutionDurationMs?duration(w.averageExecutionDurationMs):'—']))};
  const modelTable={headers:["Model","Calls",'Tokens',"Input / Output",'Token share',"Cost","Cost share","Success rate","Avg run time"],rows:(a.models||[]).map(m=>obsRow([`<span class="mono">${escapeHTML(m.name||m.key)}</span>`,String(m.runs),formatTokens(m.tokens),`${formatTokens(m.inputTokens)} / ${formatTokens(m.outputTokens)}`,m.tokenSharePct!=null?m.tokenSharePct.toFixed(1)+'%':'—',costLabel(m.costCny,!m.costUnknownRuns),m.costSharePct!=null?m.costSharePct.toFixed(1)+'%':'—',m.qualityUnknownRuns===m.runs?'—':percent(m.successRate),m.averageExecutionDurationMs?duration(m.averageExecutionDurationMs):'—']))};
  const memberTable={title:"Members",sub:"All owners in the current project, sorted by tokens",headers:["Member","Runs","Success","Failed",'Tokens',"Input / Output","Cost","Run duration"],rows:obsUserTotals().map(u=>obsRow([`<b>${escapeHTML(obsUserName(u.userId))}</b>`,String(u.runs),String(u.success||0),String(u.failed||0),formatTokens(u.tokens),`${formatTokens(u.inputTokens)} / ${formatTokens(u.outputTokens)}`,costLabel(u.costCny,u.costKnown),u.executionDurationMs?duration(u.executionDurationMs):'—']))};
  const userTable={title:obsScope()==='project'?"Daily usage per member":'',headers:["Date","Member","Runs",'Tokens',"Input / Output","Cost","Run duration"],rows:(a.userUsage||[]).map(u=>obsRow([escapeHTML(u.date),`<b>${escapeHTML(obsUserName(u.userId))}</b>`,String(u.runs),formatTokens(u.tokens),`${formatTokens(u.inputTokens)} / ${formatTokens(u.outputTokens)}`,costLabel(u.costCny,u.costKnown),u.executionDurationMs?duration(u.executionDurationMs):'—'])),pageKey:'obs-users'};
  const srcTable={title:"Requirement types",sub:"Grouped by requirement source; completed counts deduplicated by requirement",headers:["Source","Linked runs",'LOOP succeeded',"Completed",'Tokens',"Cost","Avg runs"],rows:(a.issueSources||[]).map(s=>obsRow([`<b>${obsSourceLabel(s.key)}</b>`,String(s.runs),String(s.succeeded||0),String(s.completedIssues||0),formatTokens(s.tokens),costLabel(s.costCny,!s.costUnknownRuns),s.averageExecutionDurationMs?duration(s.averageExecutionDurationMs):'—']))};
  const catTable={title:"Orchestration types",sub:"Grouped by LOOP labels; completed requirements deduplicated",headers:["Label","Run","Success","Completed",'Tokens',"Cost"],rows:(a.categories||[]).map(c=>obsRow([`<b>${escapeHTML(obsCategoryLabel(c.key))}</b>`,String(c.runs),String(c.succeeded||0),String(c.completedIssues||0),formatTokens(c.tokens),costLabel(c.costCny,!c.costUnknownRuns)]))};
  const versionTable={title:'LOOP version comparison',sub:"Execution results across versions of the same LOOP. Marked as a small sample when successful and failed runs together are fewer than 5.",headers:['LOOP',"Version","Runs","Success rate","Avg run time",'Tokens',"Cost","Notice"],rows:(a.workflowVersions||[]).map(v=>obsRow([`<b>${escapeHTML(v.name||v.workflowId)}</b>`,`<span class="mono">v${v.version}</span>`,String(v.runs),obsOutcomeText(v),v.averageExecutionDurationMs?duration(v.averageExecutionDurationMs):'—',formatTokens(v.tokens),costLabel(v.costCny,!v.costUnknownRuns),v.insufficientSample?'<span class="muted">Small sample</span>':'—']))};
  const profileRows=stats.filter(w=>w.nodeCount>0).map(w=>obsRow([`<b>${escapeHTML(w.name)}</b>`,String(w.nodeCount),Object.entries(w.nodeTypes||{}).map(([k,v])=>`${escapeHTML(k)}×${v}`).join(', ')||'—',escapeHTML(obsCategoryLabel(w.category)),String(w.runs)]));
  const profileTable={title:'LOOP structure profile',sub:"Step count, step type mix, and controlled labels",headers:['LOOP',"Steps","Step types","Label","Usage"],rows:profileRows};
  const nodeTable={title:"Step quality",sub:'All time for the current filters · sorted by failed nodes',headers:['Node','Node status','Started','Reworked','Retry rate','Mean execution time','Tokens','Tool calls'],rows:[...nodeStats].sort((x,y)=>(y.failedNodes||0)-(x.failedNodes||0)).map(n=>obsRow([obsUserText(n.name||n.key),obsNodeStatuses(n),n.nodeStatuses?String(n.startedNodes||0):'—',String(n.reworkNodes||0),n.startedNodes?percent((n.retriedNodes||0)*100/n.startedNodes):'—',n.averageExecutionDurationMs?duration(n.averageExecutionDurationMs):'—',formatTokens(n.tokens),String(n.toolCalls||0)]))};
  const slowTable={title:"Slow steps",sub:"Sorted by avg run time",headers:["Step","Status","Started","Avg duration",'P95',"Success rate",'Tokens'],rows:[...nodeStats].filter(n=>n.averageExecutionDurationMs>0).sort((x,y)=>y.averageExecutionDurationMs-x.averageExecutionDurationMs).slice(0,10).map(n=>obsRow([escapeHTML(n.name||n.key),obsNodeStatuses(n),n.nodeStatuses?String(n.startedNodes||0):'—',duration(n.averageExecutionDurationMs),n.p95ExecutionDurationMs?duration(n.p95ExecutionDurationMs):'—',obsOutcomeText(n),formatTokens(n.tokens)]))};
  const failReasonTable={title:'Failure reasons',sub:'Includes failed attempts from runs that later recovered',headers:['Node','Error','Count'],rows:(a.failures||[]).map(f=>obsRow([escapeHTML(f.nodeId||'—'),`<span title="${escapeHTML(f.code||'')}">${escapeHTML((f.code||'').slice(0,80))}</span>`,String(f.count)])),empty:"No failure records"};
  const failRunTable={title:"Recent failures",headers:["Recent failures","Status","Error","Time"],rows:traces.filter(t=>t.status==='failed').slice(0,20).map(t=>obsRow([escapeHTML(obsTraceLabel(t)),obsTraceStatusHTML(t),t.errorMessage?`<span class="obs-trace-error" title="${escapeHTML(t.errorMessage)}">${escapeHTML(t.errorMessage.slice(0,80))}</span>`:'—',relativeTime(t.createdAt)],t.origin==='external'?'':`data-open-run="${escapeHTML(t.runId||'')}"`,'run-row')),empty:"No failed runs"};
  const cross=obsCrossProjectTable();
  return [
    {group:"Tracing",items:[
      {key:'traces',title:"Traceability",sub:'TAPD / Requirement → workflow_task_id → run_id / trace_id; click a row to inspect event details',tables:[traceTable]},
      {key:'waiting',title:'Runs awaiting approval',sub:'Runs are grouped by creation time. Select a row to open the run.',tables:[waitingTable]},
      {key:'recent',title:"Last run",sub:"Click to open the requirement",tables:[recent]},
    ]},
    {group:"Usage breakdown",items:[
      {key:'trend',title:"Trend details",sub:`${{Month:'Monthly',Week:'Weekly',Day:'Daily'}[grainName]||'Monthly'} · select a row to view that period`,tables:[trendTable]},
      {key:'sops',title:'LOOP overview',sub:"Success rate, rework, cancellations, and token / cost share by LOOP",tables:[sopTable]},
      {key:'models',title:"Usage by model",sub:"Tokens and cost per model",tables:[modelTable]},
      {key:'execution',title:'Execution usage',sub:'All time for the current filters',tables:obsExecutionUsageTables(a.executors||[])},
      {key:'users',title:obsScope()==='project'?"Member":"Daily usage per member",sub:"Owner × day",tables:obsScope()==='project'?[memberTable,userTable]:[userTable],count:(a.userUsage||[]).length},
      {key:'dist',title:"Type distribution",sub:"Requirement sources and LOOP reporting labels",tables:[srcTable,catTable]},
    ]},
    {group:"Quality",items:[
      {key:'nodes',title:"Step",sub:"Node quality and slow nodes",tables:[nodeTable,slowTable],count:nodeStats.length},
      {key:'fails',title:"Failed",sub:"Failure reasons and recent failed runs",tables:[failReasonTable,failRunTable],count:(a.failures||[]).length},
      {key:'versions',title:'LOOP versions',sub:"Version comparison and workflow structure",tables:profileRows.length?[versionTable,profileTable]:[versionTable],count:(a.workflowVersions||[]).length},
    ]},
    cross?{group:"People and projects",items:[cross]}:null,
  ].filter(Boolean);
}
function obsCrossProjectTable(){
  if(obsScope()!=='user'||!state.obsUserFilter)return null;
  const rows=state.analytics?.projectUsage||state.obsCrossProject?.projectUsage||[];
  if(!rows.length)return null;
  const current=state.projectFilter;
  const totalTokens=rows.reduce((n,r)=>n+(r.tokens||0),0);
  const hasPersonal=rows.some(r=>!r.projectId||r.projectId==='unassigned');
  const note=`Active across ${rows.length} scopes${hasPersonal?' (including personal chats)':''}. KPIs above include all scopes (${formatTokens(totalTokens)} total).`;
  return {key:'projects',title:"This owner by project",sub:note,tables:[{headers:["Projects","Runs","Requirements",'Tokens',"Cost"],rows:rows.map(r=>obsRow([`<b>${escapeHTML(obsProjectName(r.projectId))}</b>${r.projectId===current?'<span class="obs-pill">Current</span>':''}`,String(r.runs||0),String(r.uniqueIssues||0),formatTokens(r.tokens),costLabel(r.costCny,r.costKnown)],'',r.projectId===current?'obs-current-project':''))}]};
}
const OBS_DELIVERY_FILTERS=[['all','All'],['in-progress','In progress'],['waiting','Awaiting approval'],['delivered','Delivered'],['sop','LOOP succeeded'],['direct','Changed in chat'],['withmr','With a PR'],['mr','PR merged'],['baseline','Merged into baseline'],['github','GitHub'],['local','Local']];
function obsDeliveryMRs(it){
  const list=it.mrs?.length?it.mrs:it.mrUrl?[{url:it.mrUrl,project:it.mrProject,iid:it.mrIid,state:it.mrState}]:[];
  const seen=new Map();
  for(const mr of list){const key=mr.project&&mr.iid?`${mr.project.toLowerCase()}#${mr.iid}`:String(mr.url||'').replace(/^http:/,'https:').replace('/-/merge_requests/','/merge_requests/');if(key&&!seen.has(key))seen.set(key,mr)}
  return [...seen.values()];
}
// GitHub merge requests are PRs (#4); Gongfeng / GitLab are MRs (!3). The backend stores GitHub
// repositories as github:owner/repo (domain.ParseGongfengMRs); strip that internal prefix when displaying.
function obsRunStatusText(s){
  const map={queued:'Queued',running:'Running',waiting:'Waiting',waiting_approval:'Awaiting approval',paused:'Paused',succeeded:'Succeeded',failed:'Failed',cancelled:'Cancelled'};
  return map[s]||s||'';
}
function obsMRIsPR(mr) {
  if (String(mr?.project || '').startsWith('github:')) return true;
  if (!mr?.url) return false;
  try {
    const url = new URL(mr.url, window.location.origin);
    // Match the request at the end, including GitHub file and commit views.
    // A namespace such as /g/pull/8/-/merge_requests/3 still identifies an MR.
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      /\/pull\/\d+(?:\/(?:files|changes|commits|checks)(?:\/[a-f\d]+)?)?\/?$/i.test(url.pathname);
  } catch {
    return false;
  }
}
function obsMRRefText(mr){
  const repo=String(mr?.project||'').replace(/^github:/,''),iid=Number(mr?.iid)||0;
  return [repo,iid?`${obsMRIsPR(mr)?'#':'!'}${iid}`:''].filter(Boolean).join(' ')||'Open';
}
function obsDeliveryMRHTML(it){return obsDeliveryMRs(it).map(mr=>`<a href="${escapeHTML(safeURL(mr.url))}" target="_blank" rel="noopener noreferrer">${escapeHTML(obsMRRefText(mr))}</a> · ${obsMrLabel(mr.state)}`).join('<br>')||'—'}
function obsDeliveryInProgress(it){
  if(it.delivered)return false;
  if(it.directDelivery)return obsDeliveryMRs(it).some(mr=>['opened','reopened'].includes(mr.state));
  return ['running','waiting','queued','pending','paused'].includes(it.runStatus);
}
function obsDeliveryAwaitsApproval(it){return !!it.awaitingApproval&&!it.delivered&&!it.directDelivery}
function obsDeliveryMatches(it,filter){
  if(filter==='in-progress')return obsDeliveryInProgress(it);
  if(filter==='waiting')return obsDeliveryAwaitsApproval(it);
  if(filter==='delivered')return it.delivered;
  if(filter==='sop')return it.sopSucceeded;
  if(filter==='direct')return !!it.directDelivery;
  if(filter==='done')return it.sopSucceeded||(!!it.directDelivery&&obsDeliveryMRs(it).length>0);
  if(filter==='withmr')return obsDeliveryMRs(it).length>0;
  if(filter==='mr')return obsDeliveryMRs(it).some(mr=>mr.state==='merged');
  if(filter==='baseline')return obsDeliveryMRs(it).some(mr=>mr.state==='integrated');
  if(filter==='github'||filter==='local'||filter==='gongfeng'||filter==='tapd')return (it.source||'local')===filter;
  if(filter&&filter.startsWith('user:'))return String(it.userId||'unassigned')===filter.slice(5);
  return true;
}
function obsDeliveryStages(){
  const d=state.analytics?.delivery||{};
  // Labels are also rendered on the chart canvas, outside DOM i18n.
  return [{key:'all',name:'With runs',value:d.issues||0},{key:'done',name:d.directIssues?'LOOP succeeded / PR from chat':'LOOP succeeded',value:(d.sopSucceeded||0)+(d.directWithMr||0)},{key:'withmr',name:'With a PR',value:d.withMr||0},{key:'mr',name:'With a merged PR',value:d.issuesWithMergedMr??d.mrMerged??0},{key:'delivered',name:'Delivered',value:d.delivered||0}];
}
function obsSetDeliveryFilter(filter,scroll){
  state.obsDeliveryFilter=filter||'all';
  resetListPage('obs-deliveries');
  obsCollapse({silent:!scroll});
  if(!obsRefreshCard('deliveries'))return;
  obsRefreshCard('funnel');
  obsRefreshCard('owners');
  if(scroll)document.querySelector('[data-obs-card="deliveries"]')?.scrollIntoView({behavior:obsReducedMotion()?'auto':'smooth',block:'start'});
}
function obsDelivery(){
  const projectScope=obsScope()==='project';
  obsCardBuilders={funnel:obsFunnelCard,deliveries:obsDeliveriesCard};
  if(projectScope)obsCardBuilders.owners=obsOwnersCard;
  const d=state.analytics?.delivery||{};
  const summary=state.analytics?.summary||{};
  const kpis=obsKpiGroups([
    obsKpiGroup('Delivery results',[
      {label:'Delivered',value:String(d.delivered||0),meter:d.issues?d.delivered*100/d.issues:0,
        foot:`LOOP succeeded or delivered from chat, and on the default branch · ${d.issues||0} with runs${d.directIssues?` (${d.directIssues} changed only in chat)`:''}`,
        tip:['"Merged" and "Delivered" count the default branch only.','A requirement changed directly in chat has no LOOP; it counts as delivered once its PR merges into the default branch.']},
      {label:'Requirements / bugs with runs',value:`${d.requirementCount||0} / ${d.bugFixCount||0}`,foot:'Grouped by LOOP labels, requirements deduplicated'},
      {label:'PRs merged',value:String(d.mrMerged||0),meter:(d.totalMrs??d.withMr)?d.mrMerged*100/(d.totalMrs??d.withMr):0,foot:`Counted per PR · default branch; ${d.mrIntegrated||0} merged into baseline`},
      ...(projectScope?[{label:'Weekly throughput per person',value:summary.weeklyActiveContributors?Number(summary.weeklyThroughputPerUser||0).toFixed(2):'—',foot:`Last 7 days: ${summary.weeklyDeliveredIssues||0} delivered / ${summary.weeklyActiveContributors||0} people`}]:[]),
    ]),
    obsKpiGroup('Time and rework',[
      {label:'Avg run time',value:d.averageExecutionDurationMs?duration(d.averageExecutionDurationMs):'—',foot:`P50 ${d.p50ExecutionDurationMs?duration(d.p50ExecutionDurationMs):'—'} · P95 ${d.p95ExecutionDurationMs?duration(d.p95ExecutionDurationMs):'—'}`,tip:['Run time = the sum of every run of the requirement, node by node.']},
      {label:'Avg end-to-end time',value:d.averageDurationMs?duration(d.averageDurationMs):'—',foot:`${formatTokens(d.totalTokens||0)} tokens in total`,tip:['End to end = from start to finish of the latest run of the requirement, waiting included.']},
      {label:'Avg runs per requirement',value:summary.runsPerIssue!=null?Number(summary.runsPerIssue).toFixed(2):'—',foot:`${summary.failuresPerIssue!=null?Number(summary.failuresPerIssue).toFixed(2):'—'} failures per requirement · ${summary.inProgressIssues||0} in progress`},
    ]),
  ]);
  return `${obsInsights(obsScopedView(),'delivery')}${kpis}${projectScope?`<div class="obs-grid2">${obsFunnelCard()}${obsOwnersCard()}</div>`:obsFunnelCard()}${obsDeliveriesCard()}`;
}
function obsFunnelCard(){
  const stages=obsDeliveryStages();
  const filter=state.obsDeliveryFilter||'all';
  const active=stages.findIndex(s=>s.key===filter);
  const empty=!stages[0].value;
  const chart=obsChartSlot('funnel',{
    empty,emptyText:'No runs with requirement context yet',
    option:(theme,reduced)=>obsFunnelOption(stages,{...obsChartFormatters(theme,reduced),active}),
    fallback:()=>{const max=Math.max(1,...stages.map(s=>s.value));return `<div class="obs-funnel-fallback">${stages.map(s=>`<button type="button" data-obs-funnel="${s.key}"><span>${escapeHTML(s.name)}</span>${obsMeter(s.value*100/max)}<b>${s.value}</b></button>`).join('')}</div>`},
    on:{click:p=>obsSetDeliveryFilter(stages[p.dataIndex]?.key||'all',true)}
  },210);
  return obsCard('funnel','Delivery stages','Select a stage to filter the requirements below',filter!=='all'?`<button type="button" class="obs-btn ghost" data-obs-delivery="all">${'Clear filter'}</button>`:'',chart,{expand:true});
}
function obsOwnerRows(){
  const bag=new Map();
  for(const it of state.analytics?.deliveries||[]){
    const id=String(it.userId||'unassigned');
    const r=bag.get(id)||{id,name:obsUserName(it.userId),delivered:0,active:0,undelivered:0,total:0,durationMs:0,durations:0,tokens:0,costCny:0,costKnown:true};
    r.total++;
    if(it.delivered)r.delivered++;
    else if(obsDeliveryInProgress(it))r.active++;
    else r.undelivered++;
    if(it.durationMs){r.durationMs+=Number(it.durationMs);r.durations++}
    r.tokens+=Number(it.tokens||0);
    r.costCny+=Number(it.costCny||0);
    if(it.costKnown===false)r.costKnown=false;
    bag.set(id,r);
  }
  return [...bag.values()].map(r=>({...r,avgMs:r.durations?Math.round(r.durationMs/r.durations):0,durationLabel:r.durations?duration(Math.round(r.durationMs/r.durations)):'—'})).sort((a,b)=>(b.delivered-a.delivered)||(b.total-a.total));
}
function obsOwnersCard(){
  const rows=obsOwnerRows();
  const top=rows.slice(0,8);
  const filter=state.obsDeliveryFilter||'all';
  const chart=obsChartSlot('owners',{
    empty:!rows.length,emptyText:'No owner data yet',
    option:(theme,reduced)=>obsOwnersOption(top,obsChartFormatters(theme,reduced)),
    fallback:()=>`<div class="obs-bd-bars">${top.map(r=>`<div><span>${obsUserText(r.name)}</span>${obsMeter(r.total?r.delivered*100/r.total:0)}<b>${r.delivered}/${r.total}</b></div>`).join('')}</div>`,
    axisClick:idx=>{const r=top[idx];if(r)obsSetDeliveryFilter('user:'+r.id,true)}
  },Math.max(120,top.length*30+16));
  const table=rows.length?`<div class="obs-tw"><table class="obs-table"><thead><tr><th>${'Owner'}</th><th>${'Delivered'}</th><th>${'In progress'}</th><th>${'Not delivered'}</th><th>${'Avg end to end'}</th><th>Tokens</th><th>${'Cost'}</th></tr></thead><tbody>${rows.map(r=>`<tr class="run-row${filter==='user:'+r.id?' obs-row-hl':''}" data-obs-delivery="user:${escapeHTML(r.id)}"><td><b>${obsUserText(r.name)}</b></td><td>${r.delivered}</td><td>${r.active}</td><td>${r.undelivered}</td><td>${r.durationLabel}</td><td>${formatTokens(r.tokens)}</td><td>${costLabel(r.costCny,r.costKnown)}</td></tr>`).join('')}</tbody></table></div>`:'';
  const [delivered,active,undelivered]=['Delivered','In progress','Not delivered'];
  return obsCard('owners','By owner','Delivered / in progress / not delivered; click a person to filter the details','',`<div class="obs-legend"><span><i style="background:var(--c1)"></i>${delivered}</span><span><i style="background:var(--c3)"></i>${active}</span><span><i style="background:var(--c4)"></i>${undelivered}</span></div>${chart}${table}`,{expand:true});
}
function obsMrLabel(s){return s==='merged'?`<span class="obs-mr merged">${'Merged'}</span>`:s==='integrated'?`<span class="obs-mr integrated">${'Merged into baseline'}</span>`:({opened:'Pending merge',reopened:'Reopened',closed:'Closed',none:'No PR',unknown:'Merge pending check'}[s]||s||'—')}
// A conversation requirement has no LOOP status: its state is its MRs'.
function obsDirectDeliveryText(it){
  if(it.delivered)return 'Delivered from chat';
  const states=obsDeliveryMRs(it).map(mr=>mr.state);
  if(!states.length)return 'Changing code in chat';
  if(states.some(s=>s==='merged'||s==='integrated'))return 'Chat · PR merged';
  if(states.every(s=>s==='closed'))return 'Chat · PR closed';
  return 'Chat · PR pending merge';
}
function obsDeliveryStatusText(it){return it.directDelivery?obsDirectDeliveryText(it):it.sopSucceeded?'LOOP succeeded':(obsRunStatusText(obsDisplayRunStatus(it,it.runStatus))||'—')}
function obsDeliveryStatusTone(it){
  if(it.directDelivery)return it.delivered?'accent':'info';
  if(it.sopSucceeded)return 'success';
  const s=String(it.runStatus||'').toLowerCase();
  if(s==='succeeded')return 'success';
  if(s==='failed'||s==='error')return 'error';
  if(s==='waiting_approval'||s==='waiting'||s==='paused')return 'warn';
  if(s==='running'||s==='queued'||s==='pending')return 'info';
  return 'neutral';
}
function obsDeliveryStatusHTML(it){
  const tone=obsDeliveryStatusTone(it),s=String(it.runStatus||'').toLowerCase();
  const running=!it.directDelivery&&['running','queued','pending'].includes(s);
  const lamp=running?'<span class="hui-lamp" aria-hidden="true"><i></i></span>':'';
  return `<span class="hui-badge" data-size="sm" data-tone="${tone}">${lamp}<span class="hui-badge-label">${escapeHTML(obsDeliveryStatusText(it))}</span></span>`;
}
// Issue key: external items show #iid / TAPD ID; local requirements use the project key + number,
// falling back to internal ID only for legacy records without a number.
function obsDeliveryIssueKey(it){
  if(Number(it?.externalIid)>0)return `#${it.externalIid}`;
  if(it?.externalId)return String(it.externalId);
  if(Number(it?.issueNumber)>0&&typeof issueKeyLabel==='function')return issueKeyLabel({source:'local',projectId:it.projectId,number:it.issueNumber});
  return String(it?.issueId||'');
}
function obsDeliveryTableDef(all){
  const items=state.analytics?.deliveries||[];
  const filter=state.obsDeliveryFilter||'all';
  const visible=items.filter(it=>obsDeliveryMatches(it,filter));
  const rows=visible.map(it=>{
    const issue=obsDeliveryIssueKey(it);
    const mr=obsDeliveryMRHTML(it);
    const startedLanes=(it.lanes||[]).filter(l=>l.started);
    const sop=startedLanes.length?startedLanes.map(l=>`${obsUserText(l.label)}${l.status==='succeeded'?'✓':''}`).join(' / '):obsUserText(it.workflowName||it.workflowId||'');
    const runs=Number(it.runCount)||0;
    return obsRow([`${obsSourceLabel(it.source)} ${escapeHTML(issue)}`,`<b>${obsUserText(it.title||it.issueId)}</b>`,sop,obsDeliveryStatusHTML(it),duration(it.durationMs),it.executionDurationMs?duration(it.executionDurationMs):'—',it.cycleDurationMs?duration(it.cycleDurationMs):'—',it.directDelivery?'Chat':`${runs} ${runs===1?'run':'runs'}`,it.userId&&it.userId!=='unassigned'?obsUserText(obsUserName(it.userId)):escapeHTML(obsUserName(it.userId)),formatTokens(it.tokens),costLabel(it.costCny,it.costKnown),mr,it.delivered?'Delivered':'Not delivered'],`data-edit-issue="${escapeHTML(it.issueId)}"`,'run-row');
  });
  return {key:'deliveries',title:'Requirement delivery details',tables:[{headers:['ID','Title','LOOP','Flow','End to end','Run time','Cycle','Runs','Owner','Tokens','Cost','PR','Delivery'],rows,pageKey:all?'':'obs-deliveries',empty:'No runs with requirement context yet'}],items,filter};
}
function obsDeliveriesCard(){
  const def=obsDeliveryTableDef();
  const {items,filter}=def;
  const userFilter=filter.startsWith('user:')?filter:'';
  const chips=OBS_DELIVERY_FILTERS.map(([id,label])=>{const n=items.filter(it=>obsDeliveryMatches(it,id)).length;return `<button type="button" data-obs-delivery="${id}" class="${filter===id?'active':''}">${label}<i>${String(n)}</i></button>`}).join('')+(userFilter?`<button type="button" class="active" data-obs-delivery="all" title="${'Clear owner filter'}">${obsUserText(obsUserName(userFilter.slice(5)))} ×</button>`:'');
  const body=`<div class="obs-chips">${chips}</div>${obsDetailTable(def.tables[0],'','')}`;
  return obsCard('deliveries',def.title,'Duration is the end-to-end time of the latest run. Run time = sum of LOOP step time across all runs. Cycle = first run to last run. "Merged" and "Delivered" count the default branch only.',`<button type="button" class="obs-btn" data-obs-export-csv="deliveries">${obsIcon('download')}CSV</button>`,body,{klass:'obs-deliveries'});
}
function obsPlain(v){return String(v==null?'':v).replace(/<[^>]+>/g,'')}
function obsReportScope(){
  const project=currentProject();
  const projectScope=obsScope()==='project';
  const dim=projectScope?'Project':'Personal';
  const me=state.currentUser&&!state.currentUser.isGuest&&state.currentUser.id?String(state.currentUser.id):'';
  const who=projectScope?(project?.name||project?.id||'Current project'):(state.obsUserFilter?obsUserName(state.obsUserFilter):'All members');
  const scopeProject=projectScope?(project?.name||project?.id||'All projects'):(me&&String(state.obsUserFilter||'')===me?'All projects & personal chats':'Visible projects');
  const source=(state.obsSourceFilter?obsSourceLabel(state.obsSourceFilter):'All requirement sources')+' · '+(state.obsOriginFilter?({internal:'In-platform runs',external:'External workflows'}[state.obsOriginFilter]||''):'All runs');
  return {project:scopeProject, dim, who, source, at:new Date().toLocaleString('en')};
}
function obsReportTable(title,headers,rows){
  if(!rows)return `<section class="block"><h2>${title}</h2><p class="empty">${'No data'}</p></section>`;
  return `<section class="block"><h2>${title}</h2><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></section>`;
}
async function exportObsReport(){
  ensureObsUserFilter();
  const context=obsAnalyticsContext(analyticsQuery()),period=obsPeriodKey();
  toast("Generating report…");
  try{
    if(!state.obsAnalyticsFull){
      const snapshot=await api('/api/analytics'+analyticsQuery({overview:false}),{silent:true});
      if(context!==obsAnalyticsContext(analyticsQuery())||period!==obsPeriodKey()){toast('The analytics scope changed. Export again.');return}
      state.analytics=snapshot;state.obsAnalyticsDataContext=context;
      state.obsAnalyticsFull=true;
    }
    const html=buildObsReportHTML();
    const blob=new Blob([html],{type:'text/html;charset=utf-8'});
    const a=document.createElement('a');
    const scope=obsReportScope();
    const stamp=new Date().toISOString().slice(0,10);
    a.href=URL.createObjectURL(blob);
    a.download=`${'Orqestra-usage-report'}-${scope.project}-${scope.who}-${stamp}.html`;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
    toast("HTML report exported",'ok');
  }catch(e){toast(e.message||"Export failed",'err')}
}
function buildObsReportHTML(){
  const scope=obsReportScope(),summary=state.analytics?.summary||{},d=state.analytics?.delivery||{};
  const costView={total:summary.totalRuns||0,conversationWorkspaces:summary.conversationWorkspaces||0,tokens:summary.totalTokens||0,cost:summary.totalCostCny||0,costKnown:obsCostKnown(summary)};
  const activity=state.analytics?.activity;
  const workflows=state.data.workflows||[];
  const stats=(state.analytics?.workflows||[]).map(w=>({...w,name:w.name||workflows.find(x=>x.id===w.key)?.name||w.key}));
  const wfRows=stats.map(w=>`<tr><td>${escapeHTML(w.name)}</td><td>${w.runs}</td><td>${obsOutcomeText(w)}</td><td>${w.qualityUnknownRuns===w.runs?'—':percent(w.reworkRate)}</td><td>${formatTokens(w.tokens)}</td><td>${obsPlain(costLabel(w.costCny,!w.costUnknownRuns))}</td><td>${w.averageExecutionDurationMs?duration(w.averageExecutionDurationMs):'—'}</td></tr>`).join('');
  const modelRows=(state.analytics?.models||[]).map(m=>`<tr><td>${escapeHTML(m.name||m.key)}</td><td>${m.runs}</td><td>${formatTokens(m.tokens)}</td><td>${formatTokens(m.inputTokens)} / ${formatTokens(m.outputTokens)}</td><td>${m.tokenSharePct!=null?m.tokenSharePct.toFixed(1)+'%':'—'}</td><td>${obsPlain(costLabel(m.costCny,!m.costUnknownRuns))}</td></tr>`).join('');
  const userRows=(state.analytics?.userUsage||[]).slice(0,40).map(u=>`<tr><td>${escapeHTML(u.date)}</td><td>${escapeHTML(obsUserName(u.userId))}</td><td>${u.runs}</td><td>${formatTokens(u.tokens)}</td><td>${formatTokens(u.inputTokens)} / ${formatTokens(u.outputTokens)}</td><td>${obsPlain(costLabel(u.costCny,u.costKnown))}</td></tr>`).join('');
  const memberRows=obsUserTotals().map(u=>`<tr><td>${escapeHTML(obsUserName(u.userId))}</td><td>${u.runs}</td><td>${u.success||0}</td><td>${u.failed||0}</td><td>${formatTokens(u.tokens)}</td><td>${formatTokens(u.inputTokens)} / ${formatTokens(u.outputTokens)}</td><td>${obsPlain(costLabel(u.costCny,u.costKnown))}</td></tr>`).join('');
  const srcRows=(state.analytics?.issueSources||[]).map(s=>`<tr><td>${obsSourceLabel(s.key)}</td><td>${s.runs}</td><td>${s.succeeded||0}</td><td>${s.completedIssues||0}</td><td>${formatTokens(s.tokens)}</td><td>${obsPlain(costLabel(s.costCny,!s.costUnknownRuns))}</td></tr>`).join('');
  const versionRows=(state.analytics?.workflowVersions||[]).map(v=>`<tr><td>${escapeHTML(v.name||v.workflowId)}</td><td>v${v.version}</td><td>${v.runs}</td><td>${obsOutcomeText(v)}</td><td>${formatTokens(v.tokens)}</td><td>${obsPlain(costLabel(v.costCny,!v.costUnknownRuns))}</td></tr>`).join('');
  const trendRows=obsTrendWindow(state.analytics?.trend||[]).slice().reverse().map(t=>`<tr><td>${escapeHTML(t.date||obsTrendLabel(t))}</td><td>${t.runs}</td><td>${t.issues||0}</td><td>${t.succeeded}</td><td>${t.failed||0}</td><td>${formatTokens(t.tokens)}</td><td>${obsPlain(costLabel(t.costCny,obsCostKnown(t)))}</td><td>${t.executionDurationMs?duration(t.executionDurationMs):'—'}</td></tr>`).join('');
  const projectRows=(state.obsCrossProject?.projectUsage||state.analytics?.projectUsage||[]).map(r=>`<tr><td>${escapeHTML(obsProjectName(r.projectId))}</td><td>${r.runs||0}</td><td>${r.uniqueIssues||0}</td><td>${formatTokens(r.tokens)}</td><td>${obsPlain(costLabel(r.costCny,r.costKnown))}</td></tr>`).join('');
  const deliveryRows=(state.analytics?.deliveries||[]).slice(0,80).map(it=>`<tr><td>${obsSourceLabel(it.source)} ${escapeHTML(obsDeliveryIssueKey(it))}</td><td>${escapeHTML(it.title||it.issueId)}</td><td>${escapeHTML(it.workflowName||it.workflowId)}</td><td>${escapeHTML(obsDeliveryStatusText(it))}</td><td>${escapeHTML(obsUserName(it.userId))}</td><td>${formatTokens(it.tokens)}</td><td>${obsPlain(costLabel(it.costCny,it.costKnown))}</td><td>${obsDeliveryMRHTML(it)}</td><td>${it.delivered?'Delivered':'Not delivered'}</td></tr>`).join('');
  const kpis=[
    ...(activity?[
      ['Sessions',activity.sessions||0,'Plain chats, by creation time'],
      ['Requirements',activity.requirements||0,'Deduplicated by requirement ID, including synced ones'],
      ['Requirement LOOPs',activity.sopRuns||0,'Top-level requirement LOOP runs'],
      ['Collaborative sessions',activity.collaborativeSessions||0,activity.sessions?`${(Number(activity.collaborativeSessions||0)*100/activity.sessions).toFixed(1)}% of sessions · at least two speakers`:'No sessions'],
      ...[false,true].map(collaborative=>{const card=obsActivityUsageCard(activity,collaborative);return [card.label,card.value,card.foot]}),
    ]:[]),
    ['Runs',summary.totalRuns||0,`${summary.activeRuns||0} active`],
    ['Success rate',(summary.succeededRuns||summary.failedRuns)?percent(summary.successRate):'—',(summary.succeededRuns||summary.failedRuns)?`${summary.succeededRuns||0} succeeded / ${summary.failedRuns||0} failed`:'No succeeded or failed runs'],
    ['First pass',summary.totalRuns?percent(summary.firstPassRate):'—',`${summary.reworkedRuns||0} reworked`],
    ['Tokens',formatTokens(summary.totalTokens),`in ${formatTokens(summary.inputTokens)} / out ${formatTokens(summary.outputTokens)}`],
    ['Cost',obsDashboardCostText(costView),obsNoCostSamples(costView)?'No cost samples':obsCostUnknown(summary)?`${obsCostUnknown(summary)} unknown runs`:'All known'],
    ['Cache hit',(Number(summary.inputTokens||0)+Number(summary.cacheReadTokens||0))?Number(summary.cacheHitRate||0).toFixed(0)+'%':'—',`cache read ${formatTokens(summary.cacheReadTokens||0)}`],
    ['P95 run time',summary.executionP95DurationMs?duration(summary.executionP95DurationMs):'—',summary.executionAverageDurationMs?`avg ${duration(summary.executionAverageDurationMs)}`:'—'],
    ['Chat to code',`${summary.conversationIssues||0} requirements`,`${summary.conversationWorkspaces||0} workspaces · ${formatTokens(summary.conversationTokens||0)} · ${obsPlain(costLabel(summary.conversationCostCny||0,!summary.conversationCostUnknownWorkspaces))}`],
    ['Delivered',d.delivered||0,`${d.issues||0} requirements with runs`],
    ['Merged PRs',d.mrMerged||0,`${d.mrIntegrated||0} on the baseline`],
  ].map(([l,v,f])=>`<article><span>${l}</span><b>${v}</b><small>${f}</small></article>`).join('');
  return `<!doctype html><html lang="${'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(scope.project)} ${'usage report'}</title>
<style>
:root{--text:#152033;--muted:#5b6b82;--line:#e6ebf3;--bg:#f5f7fb;--card:#fff;--blue:#3b6cff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Noto Sans SC",sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:36px 28px 64px}header{margin-bottom:28px}
.eyebrow{margin:0;color:var(--blue);font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
h1{margin:6px 0 8px;font-size:28px}header p{margin:0;color:var(--muted)}
.meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.meta span{padding:5px 10px;border:1px solid var(--line);border-radius:999px;background:var(--card);font-size:12px;color:var(--muted)}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:22px 0}
.kpis article{padding:16px 16px 14px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
.kpis span,.kpis small{display:block;color:var(--muted);font-size:12px}.kpis b{display:block;margin:6px 0 4px;font-size:24px;letter-spacing:-.03em}
.block{margin:22px 0;padding:18px 18px 8px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
.block h2{margin:0 0 12px;font-size:16px}table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;color:var(--muted);font-size:11px;padding:8px;border-bottom:1px solid var(--line)}td{padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.empty{color:var(--muted);padding:12px 0}footer{margin-top:28px;color:var(--muted);font-size:12px}
@media print{body{background:#fff}.wrap{padding:0}.kpis article,.block{break-inside:avoid}}
@media(max-width:800px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style></head><body><div class="wrap">
<header><p class="eyebrow">Orqestra</p><h1>${'Usage report'}</h1><p>${'Success rate and first-pass rate show quality. Tokens, cost and run time show investment. Delivery shows whether the LOOP finished and the PR merged.'}</p>
<div class="meta"><span>${'Project'} ${escapeHTML(scope.project)}</span><span>${'Dimension'} ${escapeHTML(scope.dim)}</span><span>${obsScope()==='project'?'Scope':'Owner'} ${escapeHTML(scope.who)}</span><span>${'Source'} ${escapeHTML(scope.source)}</span><span>${'Generated'} ${escapeHTML(scope.at)}</span></div></header>
<section class="kpis">${kpis}</section>
${obsReportTable('LOOP overview',['LOOP',"Runs","Success rate","Rework rate",'Tokens',"Cost","Avg run time"],wfRows)}
${obsReportTable('Model usage',["Model","Calls",'Tokens',"Input / Output","Token share","Cost"],modelRows)}
${obsScope()==='project'?obsReportTable('Members',["Member","Runs","Success","Failed",'Tokens',"Input / Output","Cost"],memberRows):''}
${obsReportTable('Daily usage by member',["Date","Member","Runs",'Tokens',"Input / Output","Cost"],userRows)}
${obsReportTable('Requirement sources',["Source","Linked runs","LOOP succeeded","Completed",'Tokens',"Cost"],srcRows)}
${obsReportTable('LOOP versions',['LOOP',"Version","Runs","Success rate",'Tokens',"Cost"],versionRows)}
${obsReportTable(obsGrainCaption()+' trend',["Period","Runs","Requirements","Success","Failed",'Tokens',"Cost","Run duration"],trendRows)}
${projectRows?obsReportTable('Projects',["Projects","Runs","Requirements",'Tokens',"Cost"],projectRows):''}
${obsReportTable('Delivery details',["ID","Title",'LOOP',"Flows","Assignee",'Tokens',"Cost",'PR',"Delivery"],deliveryRows)}
<footer>${'Exported by Orqestra analytics. Logs and traces live in the run list.'}</footer>
</div></body></html>`;
}


function obsCanManageSources(){
  const p=currentProject(),u=state.currentUser;
  return !!(p&&u&&!u.isGuest&&(u.isPlatformAdmin||Number(p.ownerId)===Number(u.id)||(p.members||[]).some(m=>Number(m.userId)===Number(u.id)&&m.role==='maintainer')));
}
async function openObsSources(){
  const project=currentProject();if(!project)return toast("Select a project first");
  const dialog=document.createElement('dialog');dialog.className='obs-source-dialog';
  const memberIds=new Set([project.ownerId,...(project.members||[]).map(m=>m.userId)].map(Number));
  const users=(state.data.users||[]).filter(u=>memberIds.has(Number(u.id)));
  const options=users.map(u=>`<option value="${Number(u.id)}">${escapeHTML(userDisplay(u))}</option>`).join('');
  dialog.setAttribute('aria-label',`${project.name} · External data sources`);
  dialog.innerHTML=`<header class="obs-source-head">${obsIcon('integration',16)}<h3>${escapeHTML(project.name)} · External data sources</h3><button class="obs-icon-btn" data-close type="button" title="Close" aria-label="Close">${obsIcon('close')}</button></header><div class="obs-source-body"><p>Create dedicated reporting credentials for external workflows. The token is shown only once at creation and can be revoked at any time.</p><div data-sources>Loading…</div><form data-create><label class="field">Data source name<input name="name" required maxlength="100" placeholder="e.g. Team code review pipeline"></label><label class="field">Expires in (days)<input name="days" type="number" min="1" max="365" value="90" required></label><p>Owner mapping (optional): map external accounts to members of this project. Records without a mapped owner are grouped under "Unassigned".</p><div data-mappings></div><div class="obs-source-actions"><button type="button" class="button ghost" data-add>${obsIcon('plus')}Add owner mapping</button><button class="button primary" type="submit">${obsIcon('plus')}Create data source</button></div></form><div data-created hidden><p>Save this token now — it cannot be viewed again after closing.</p><textarea data-token readonly aria-label="Reporting token"></textarea><button type="button" class="button ghost" data-copy>${obsIcon('copy')}Copy token</button><p>Ingestion endpoint</p><code>${escapeHTML(location.origin+'/api/insights/v1/ingest')}</code><p>Report an execution summary on completion or failure; retries with the same ID are deduplicated. See docs/external-workflow-usage.md in the repository for the protocol and script.</p></div></div>`;
  const selects=new Set();
  document.body.appendChild(dialog);
  dialog.onclose=()=>{selects.forEach(picker=>picker.dispose());selects.clear();dialog.remove()};
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  obsHydrateIcons(dialog);
  dialog.showModal();
  // Revoking immediately stops external workflows from reporting, so require inline confirmation first with focus defaulting to Keep.
  let sources=[],revoking='',createdSourceId='';
  function renderSources(){
    const box=dialog.querySelector('[data-sources]');
    box.innerHTML=sources.length?sources.map(s=>{
      const id=escapeHTML(s.id),name=escapeHTML(s.name);
      const status=s.revokedAt?"Revoked":new Date(s.expiresAt)<=new Date()?"Expired":"Valid until "+new Date(s.expiresAt).toLocaleDateString();
      const action=s.revokedAt?'':revoking===s.id
        ?`<span class="obs-source-confirm" role="group" aria-label="${escapeHTML(`Confirm revoke ${name}`)}"><span>${`Revoking “${name}” immediately stops external workflows using this token from reporting.`}</span><button type="button" class="button ghost" data-revoke-keep>Keep</button><button type="button" class="button danger-btn" data-revoke-confirm="${id}">Confirm revoke</button></span>`
        :`<button type="button" class="obs-icon-btn" data-revoke="${id}" title="Revoke" aria-label="${escapeHTML(`Revoke ${name}`)}">${obsIcon('close')}</button>`;
      return `<div class="obs-source-row obs-source-item">${obsIcon('key')}<span><b>${name}</b><code>${escapeHTML(s.tokenPrefix)}</code><em>${status}</em></span>${action}</div>`;
    }).join(''):'<p class="muted">No external data sources yet</p>';
    obsHydrateIcons(box);
    box.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=()=>{revoking=b.dataset.revoke;renderSources();box.querySelector('[data-revoke-keep]')?.focus()});
    box.querySelector('[data-revoke-keep]')?.addEventListener('click',()=>{const id=revoking;revoking='';renderSources();box.querySelector(`[data-revoke="${CSS.escape(id)}"]`)?.focus()});
    box.querySelector('[data-revoke-confirm]')?.addEventListener('click',async e=>{
      const b=e.currentTarget,id=b.dataset.revokeConfirm;b.disabled=true;
      try{
        await api('/api/insights/v1/sources/'+encodeURIComponent(id),{method:'DELETE'});
        revoking='';
        // Clear the newly created plaintext token once it is revoked.
        if(id===createdSourceId){createdSourceId='';dialog.querySelector('[data-token]').value='';dialog.querySelector('[data-created]').hidden=true}
        toast("Revoked; this data source will no longer accept reports");
        await refresh();
      }catch(err){toast(err.message);b.disabled=false}
    });
  }
  async function refresh(){
    try{
      const items=await api('/api/insights/v1/sources?projectId='+encodeURIComponent(project.id),{silent:true});
      if(!dialog.isConnected)return;
      sources=items||[];
      if(!sources.some(s=>s.id===revoking&&!s.revokedAt))revoking='';
      renderSources();
    }catch(e){dialog.querySelector('[data-sources]').textContent=e.message}
  }
  // Pressing Escape first dismisses inline revoke confirmation; pressing again closes the dialog.
  dialog.addEventListener('cancel',e=>{if(!revoking)return;e.preventDefault();const id=revoking;revoking='';renderSources();dialog.querySelector(`[data-revoke="${CSS.escape(id)}"]`)?.focus()});
  dialog.querySelector('[data-add]').onclick=()=>{
    const row=document.createElement('div');row.className='obs-source-row';row.dataset.mapping='';
    row.innerHTML=`<input required maxlength="128" placeholder="External account" aria-label="External account"><span class="obs-source-pick"><select required data-obs-select data-icon="user" aria-label="Platform owner"><option value="">Select owner</option>${options}</select></span><button type="button" class="obs-icon-btn" title="Remove" aria-label="${'Remove owner mapping'}">${obsIcon('trash')}</button>`;
    dialog.querySelector('[data-mappings]').appendChild(row);
    // Native <dialog> sits in the top layer, so mount dropdown panels inside it rather than document.body.
    const [picker]=obsEnhanceSelects(row,dialog);
    if(picker){
      selects.add(picker);
      const select=picker.select;
      select.addEventListener('invalid',()=>picker.trigger.classList.add('is-invalid'));
      select.addEventListener('change',()=>picker.trigger.classList.toggle('is-invalid',!select.value));
    }
    row.querySelector('.obs-icon-btn').onclick=()=>{if(picker){picker.dispose();selects.delete(picker)}row.remove()};
    obsHydrateIcons(row);
  };
  dialog.querySelector('[data-copy]').onclick=async()=>{try{await navigator.clipboard.writeText(dialog.querySelector('[data-token]').value);toast('Token copied')}catch(e){toast("Copy the token manually")}};
  dialog.querySelector('[data-create]').onsubmit=async e=>{
    e.preventDefault();const form=e.currentTarget,button=form.querySelector('[type=submit]'),userMappings=Object.create(null);
    for(const row of form.querySelectorAll('[data-mapping]')){const key=row.querySelector('input').value.trim();if(!key||Object.hasOwn(userMappings,key))return toast("External accounts can't be empty or duplicated");userMappings[key]=Number(row.querySelector('select').value)}
    button.disabled=true;
    try{
      const result=await api('/api/insights/v1/sources',{method:'POST',body:JSON.stringify({projectId:project.id,name:form.elements.name.value,expiresInDays:Number(form.elements.days.value),userMappings})});
      createdSourceId=result.source?.id||result.id||'';dialog.querySelector('[data-created]').hidden=false;dialog.querySelector('[data-token]').value=result.token;form.reset();selects.forEach(picker=>picker.refresh());await refresh();
    }catch(e){toast(e.message)}finally{button.disabled=false}
  };
  await refresh();
}
