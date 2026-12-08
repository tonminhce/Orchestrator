function percent(n){return `${Number(n||0).toFixed(0)}%`}
function formatTimestamp(value){
  if(!value)return '';
  const d=new Date(value);
  if(!Number.isFinite(d.getTime())||d.getFullYear()<1970)return '';
  return d.toLocaleString();
}
function duration(ms){ms=Number(ms||0);if(!ms)return '—';if(ms<1000)return `${ms}ms`;if(ms<60000)return `${(ms/1000).toFixed(1)}s`;if(ms<3600000)return `${(ms/60000).toFixed(1)}m`;return `${(ms/3600000).toFixed(1)}h`}
function metricsIssueSource(issue){return String(issue?.source||issue?.externalRef?.source||'').toLowerCase()}
function metricHealth(m, liveCount=0, waitingCount=m?.waitingRuns||0){
  if(waitingCount)return {key:'waiting',label:"Needs review",hint:`${waitingCount} awaiting confirmation`};
  if(liveCount)return {key:'active',label:"Running",hint:`${liveCount} running`};
  if(!m?.totalRuns)return {key:'never',label:"Never run",hint:'Ready for a first check'};
  if(m.failedRuns&&m.lastRunStatus==='failed')return {key:'blocked',label:"Blocked",hint:'Latest run failed'};
  if(m.succeededRuns)return {key:'closed',label:"Completed",hint:`${percent(m.closureRate)} completion rate`};
  return {key:'blocked',label:"Not closed",hint:'No successful run yet'};
}
