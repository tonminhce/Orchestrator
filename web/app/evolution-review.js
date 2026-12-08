// Evolution review workbench: issues, body diff, and per-case replay share existing proposal and evidence endpoints.
// Icons from Harness UI (MIT); see harness-ui-LICENSE.txt.
function evoReviewIcon(name){return `<svg class="agent-icon evo-review-icon harness-icon" data-icon="${name}" aria-hidden="true"></svg>`}
function evoReviewVersionHTML(asset,p,finding){
  if(!asset)return '';
  const version=p?.baseVersion?`v${p.baseVersion}`:"Before",after=p?.releasedVersion?`v${p.releasedVersion}`:"Revision";
  const workflows=evoFindingWorkflows(finding).map(w=>w.name);
  const object=`${evoKindLabel(asset.assetKind)} · ${evoProductName(asset.assetName||asset.assetId,asset.assetKind,asset.assetId)}`;
  const workflow=workflows.length===1?`<span>LOOP · ${escapeHTML(workflows[0])}</span>`:workflows.length>1?`<span data-tooltip="${escapeHTML(workflows.join(', '))}">${workflows.length} LOOPs</span>`:'';
  return `${workflow}<span>${escapeHTML(object)}</span>${p?`<span>${version}</span>${evoReviewIcon('arrow-right')}<span>${after}</span>`:''}`;
}
function evoReviewDiffPreview(lines){
  let oldLine=0,newLine=0;
  const shown=new Map();
  for(const [kind,text] of lines){
    if(kind!=='add')oldLine++;
    if(kind!=='del')newLine++;
    if(kind!=='ctx'&&text.trim()&&!shown.has(kind)){
      shown.set(kind,[text,kind==='add'?newLine:oldLine]);
    }
  }
  return ['del','add'].filter(kind=>shown.has(kind)).map(kind=>{
    const [text,line]=shown.get(kind);
    return `<div class="evo-diff-preview-line ${kind}"><span>${line}</span><b aria-label="${kind==='add'?"Add":"Delete"}">${kind==='add'?'+':'−'}</b><code>${escapeHTML(text)}</code></div>`;
  }).join('');
}
function evoReviewChangeHTML(m,p){
  const hasChange=!!p?.candidateContent;
  const stats=hasChange?evoDiffStats(p.baseContent,p.candidateContent):{add:0,del:0};
  const lines=hasChange?evoLineDiff(p.baseContent,p.candidateContent):[];
  const titles=[p?.baseVersion?`v${p.baseVersion}`:"Original",p?.releasedVersion?`v${p.releasedVersion}`:"Revision"];
  const collapse=evoReviewDiffPreview(lines);
  const open=m.diffExpanded||m.diffContext||m.diffSplit;
  const body=!hasChange?`<div class="evo-review-empty">${p?.status==='drafting'?"Generating the revision…":"No body changes"}</div>`:
    !open&&collapse?collapse:m.diffSplit?evoBeforeAfterHTML(p,!!m.diffContext,!m.diffContext,false):
    evoDiffHTML(p.baseContent||'',p.candidateContent,!!m.diffContext,false,!m.diffContext,titles);
  const reason=p?.review?.reason||p?.review?.changes?.[0]?.reason||p?.rationale||'';
  const contextLabel=m.diffContext?"Collapse unchanged content":"Show unchanged content";
  return `<header class="evo-review-filebar"><h2>${evoReviewIcon('edit')}${'Prompt changes'}</h2>${hasChange?`<div>
      <span class="evo-good" aria-label="${escapeHTML(`Added ${stats.add} lines`)}">+${stats.add}</span><span class="evo-bad" aria-label="${escapeHTML(`Removed ${stats.del} lines`)}">−${stats.del}</span>
      <button type="button" class="kb-btn quiet small" data-evo-diff-expand aria-expanded="${!!open}" aria-controls="evoReviewDiff">${open?'Collapse diff':'Full diff'}</button>
    </div>`:''}</header>
    ${reason?`<p class="evo-story-change-reason" data-tooltip="${escapeHTML(reason)}">${escapeHTML(evoStoryBrief(reason,100))}</p>`:''}
    ${hasChange&&open?`<div class="evo-diff-preview-tools">
      <button type="button" class="kb-btn quiet small" data-evo-diff-context aria-pressed="${!!m.diffContext}">${contextLabel}</button>
      <button type="button" class="kb-btn quiet small" data-evo-diff-split aria-pressed="${!!m.diffSplit}">${m.diffSplit?"Merged compare":"Side-by-side"}</button>
    </div>`:''}
    <div class="evo-review-diff${open?' is-expanded':''}${m.diffSplit?' is-split':''}" id="evoReviewDiff">${body}</div>`;
}
function evoReviewProblemsHTML(m,p){
  const r=m.row,issues=evoStoryCurrentIssues(m,p);
  const list=issues.map(issue=>`<button type="button" class="evo-review-problem" data-tooltip="${escapeHTML(issue.title)}" data-evo-related-finding="${escapeHTML(issue.f.id)}" data-cluster="${escapeHTML(issue.key)}" aria-pressed="${issue.f.id===r?.f.id&&issue.key===r?.key}">${evoReviewIcon('alert')}<span><b>${escapeHTML(issue.title)}</b><small>${issue.c.runs||0} ${(issue.c.runs||0)===1?'run':'runs'}</small></span>${evoReviewIcon('arrow-right')}</button>`).join('');
  const records=r?`<details class="evo-detail-more" id="evoRunDetails"><summary>Run records</summary><div id="evoRunPreview" class="evo-run-preview"></div><select class="kb-input" aria-label="Run outcome" data-evo-record-status><option value="">All outcomes</option><option value="failed">Failed</option><option value="succeeded">Succeeded</option><option value="reworked">Succeeded after rework</option><option value="unavailable">Record unavailable</option></select><div id="evoFindingRecords" aria-live="polite"></div></details><details class="evo-detail-more" id="evoDiagnosisDetails"><summary>Diagnosis and handling</summary>${evoFindingStats(r)}<div class="evo-finding-actions">${evoIssueState(r.f)==='done'?`<span>${escapeHTML(r.f.closeNote||"Archived")}</span>`:`<button type="button" class="kb-btn small" data-evo-snooze="${escapeHTML(r.f.id)}" data-days="${evoSnoozed(r.f)?0:EVO_SNOOZE_DAYS}"${r.f.status!=='open'?' disabled':''}>${evoSnoozed(r.f)?'Unsnooze':'Snooze 7 days'}</button>${evoDismissButtonHTML(r.f)}`}</div></details>`:'';
  return `<header class="evo-review-filebar"><span>${evoReviewIcon('alert')}${'Issues'}</span><span class="evo-muted">${issues.length}</span></header>${list||'<div class="evo-review-empty">No linked issues</div>'}<div class="evo-review-records">${records}</div>`;
}
// Preserve the whole-run score recorded at verification creation; pending / blocked must not default to score=0 and look like a failure.
function evoReviewScoreHTML(score,ready=true){
  const valid=ready&&Number.isInteger(score)&&score>=0&&score<=2;
  const [icon,tone,label]=!valid?['clock','',"Incomplete or unrecorded"]:score===2?['check','evo-good',"First-pass success"]:score===1?['refresh','evo-review-warn',"Success after rework"]:['close','evo-bad',"Failed"];
  return `<span class="evo-review-result ${tone}" role="img" aria-label="${label}" data-tooltip="${label}">${evoReviewIcon(icon)}</span>`;
}
function evoReviewReplayTable(m,wide=false){
  const records=m.proposal?.replays||[],visible=records.filter(r=>m.compareFilter==='all'||r.outcome===m.compareFilter);
  if(!records.length)return '<div class="evo-review-empty">No verification samples yet</div>';
  return `<table class="evo-review-results"><caption class="evo-review-sr">Original run and replay scores recorded at verification</caption><thead><tr><th>Sample</th><th data-tooltip="Original run score saved when creating verification">Original run</th><th>Replay</th>${wide?'<th>Outcome</th>':''}</tr></thead><tbody>${visible.map((replay,index)=>{
    const record=m.data?.items?.find(r=>r.runId===replay.sourceRunId),label=record?.issueTitle||replay.sourceRunId?.slice(-10)||`Sample ${index+1}`;
    const ready=!!evoTime(replay.finishedAt)&&!!replay.outcome&&replay.outcome!=='blocked';
    return `<tr class="${m.evidence?.type==='replay'&&m.evidence.id===replay.id?'is-selected':''}"><td><button type="button" data-evo-evidence-replay="${escapeHTML(replay.id)}" aria-pressed="${m.evidence?.type==='replay'&&m.evidence.id===replay.id}" data-tooltip="${escapeHTML(label)} · ${escapeHTML(replay.sourceRunId||label)}">${evoReviewIcon('doc')}<span>${escapeHTML(label)}</span></button></td><td>${evoReviewScoreHTML(replay.sourceScore)}</td><td>${evoReviewScoreHTML(replay.score,ready)}</td>${wide?`<td>${replay.outcome?evoStatusBadge(EVO_OUTCOMES,replay.outcome):'<span class="evo-muted">Pending</span>'}</td>`:''}</tr>`;
  }).join('')||`<tr><td colspan="${wide?4:3}" class="evo-muted">No matching outcomes</td></tr>`}</tbody></table>`;
}
function evoReviewValidationHTML(p){
  const s=p?.summary||{},records=p?.replays||[];
  const counts=[['all',"All",records.length],['fixed',"Fix",s.fixed],['regressed',"Regression",s.regressed],['unchanged',"Unchanged",s.unchanged],['changed',"Conclusion changed",s.changed],['blocked',"Blocking",s.blocked]].filter(([key,,n])=>key==='all'||n);
  return `<header class="evo-review-filebar"><span>${evoReviewIcon('flask')}${'Replay validation'}</span><span class="${s.passed?'evo-good':'evo-muted'}">${s.passed?evoReviewIcon('check'):evoReviewIcon('clock')}${s.finished||0} / ${s.total||records.length}</span></header><div class="evo-sample-filters" role="group" aria-label="Filter verification samples">${counts.map(([key,label,n])=>`<button type="button" data-evo-sample-filter="${key}" aria-pressed="${(evo.modal?.compareFilter||'all')===key}">${label}<span>${n||0}</span></button>`).join('')}</div><div id="evoValidationList"></div><details class="evo-review-reason"><summary>Verification criteria</summary><p>Scores reflect the whole-run outcome when verification was created. An improved score means this sample improved; "Unchanged" does not mean identical output.</p><p>Node outputs below show currently readable records; the original run may change after retries.</p>${s.verdict?`<p>${escapeHTML(evoResultText(s.verdict))}</p>`:''}${p?.error?`<p class="evo-bad">${escapeHTML(p.error)}</p>`:''}</details>`;
}
function evoReviewTrafficHTML(p){
  const c=p.canary,activeTrial=p.status==='canary'&&!!c,percent=activeTrial?Number(c.percent)||0:100;
  const options=EVO_CANARY_PERCENTS.map(value=>`<option value="${value}"${value===percent?' selected':''}>${value}%</option>`).join('');
  const setting=activeTrial&&c.status==='running'?`<div class="evo-traffic-setting">
    <select id="evoTrafficPercent" class="kb-input" aria-label="Canary traffic">${options}</select>
    <button type="button" class="kb-btn quiet small" data-evo-traffic-apply="${escapeHTML(p.id)}" disabled>Adjust ratio</button>
  </div>`:'';
  return `<div id="evoTrafficBlock" hidden>
    <div class="evo-traffic-track" role="img" aria-label="${escapeHTML(`${percent}% of new runs use the ${activeTrial?'draft':'new version'}`)}">
      <span style="width:${Math.max(0,Math.min(100,percent))}%"></span>
    </div>
    <div class="evo-traffic-legend"><span>${activeTrial?`Canary ${percent}%`:`New ${percent}%`}</span><span>${`Current ${100-percent}%`}</span></div>
    ${setting}
  </div>`;
}
function evoReviewTrialHTML(p){
  const c=p?.canary,w=p?.watch,trial=!!c&&!w;
  if(!trial&&!w)return '';
  const arms=trial?[[c.control,"Original"],[c.canary,"Trial version"]]:[[w.baseline,"Before publication"],[w.current,"After publish"]];
  return `<section class="evo-review-trial"><header>${evoReviewIcon('flask')}<b>${trial?"Trial":"Post-publish observation"}</b>${evoStatusBadge(trial?EVO_CANARY_STATUS:EVO_WATCH_STATUS,trial?c.status:w.status)}</header>${evoReviewTrafficHTML(p)}<table><thead><tr><th></th><th>Runs</th><th>First-pass</th></tr></thead><tbody>${arms.map(([a,label])=>`<tr><td>${label}</td><td>${a?.runs||0}${trial?` / ${c.minRuns}`:''}</td><td>${a?.runs>0&&Number.isFinite(a.clean)?`${a.clean}/${a.runs}`:'—'}</td></tr>`).join('')}</tbody></table>${!trial&&!w.baselineReady?'<small class="evo-muted">Pre-publish baseline not ready</small>':''}${(trial?c.verdict:w.verdict)?`<details><summary>Verdict</summary><p>${escapeHTML(trial?c.verdict:w.verdict)}</p></details>`:''}</section>`;
}
function evoReviewDetailHTML(m,p){return evoStoryDetailHTML(m,p)}

function evoReviewOutputHTML(node,error){
  if(error)return `<p class="evo-muted">${'Record unavailable: '}${escapeHTML(error)}</p>`;
  if(!node)return '<p class="evo-muted">Did not reach this step or no record</p>';
  const text=node.output||node.error||node.gateResult?.summary||node.feedback||'',long=text.length>400||text.split('\n').length>8;
  return `${evoNodeSideHTML({status:node.status,rework:node.reworkCount,decision:node.gateResult?.decision})}${text?`<div class="evo-review-output"><pre class="evo-output-excerpt" tabindex="0">${escapeHTML(text)}</pre>${long?'<button type="button" class="evo-review-expand" data-evo-output-expand aria-expanded="false">Expand records</button>':''}</div>`:'<p class="evo-muted">No output recorded</p>'}`;
}
// Structured outputs only compare real field values; fall back to raw records when enumeration is incomplete without inferring domain meaning.
function evoReviewJSONChanges(before,after){
  function fields(text){
    if(typeof text!=='string'||text.length>20000)return null;
    let value;try{value=JSON.parse(text)}catch{return null}
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    const out=new Map();let overflow=false;
    function visit(item,path){
      if(item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).length&&path.length<5){for(const [key,v] of Object.entries(item))visit(v,[...path,key]);return}
      if(out.size>=24){overflow=true;return}
      out.set(JSON.stringify(path),{path:path.join('.'),value:JSON.stringify(item),text:typeof item==='string'?item:JSON.stringify(item)});
    }
    visit(value,[]);return overflow?null:out;
  }
  const a=fields(before),b=fields(after);if(!a||!b)return null;
  const rows=[];
  for(const key of new Set([...a.keys(),...b.keys()])){const old=a.get(key),next=b.get(key);if(old?.value!==next?.value){const sameText=old?.text===next?.text;rows.push({path:(next||old).path,before:sameText?old?.value:old?.text,after:sameText?next?.value:next?.text})}}
  return rows.length<=12?rows:null;
}
function evoReviewEvidenceHTML(m,data){
  if(data.record){
    const {record,run}=data,nodes=run.nodes&&!Array.isArray(run.nodes)?run.nodes:{},ids=Object.keys(nodes);
    const chosen=ids.includes(m.evidenceNode)?m.evidenceNode:ids.includes(record.nodeId)?record.nodeId:ids.find(id=>nodes[id].status==='failed')||ids[0]||'';m.evidenceNode=chosen;
    return `<div class="evo-review-evidence-meta">${evoEvidenceRunLink(record.runId,"Full run ↗")}</div><div class="evo-evidence-signal"><p>${escapeHTML(record.detail||"No signal summary")}</p></div><h4>Run input</h4><pre class="evo-output-excerpt" tabindex="0">${escapeHTML(run.input||"Input not recorded")}</pre>${evoStoryNodePickerHTML(ids,chosen,run)}<section>${evoReviewOutputHTML(nodes[chosen])}</section>`;
  }
  const {replay,comparison,source,candidate}=data,chosen=evoStoryChosenNode(m,data);
  m.evidenceNode=chosen?.id||'';
  const ids=comparison.nodes.map(node=>node.id);
  const side=(title,data,id)=>`<section>
    <h4>${title} ${evoEvidenceRunLink(id,"Full run ↗")}</h4>
    <h5>Run input</h5><pre class="evo-output-excerpt" tabindex="0">${escapeHTML(data.run?.input||"Input not recorded")}</pre>
    <h5>Step output</h5>${evoReviewOutputHTML(data.run?.nodes?.[chosen?.id],data.error)}
  </section>`;
  return `${evoReplaySourceChanged(replay,source)?'<p class="evo-review-warn">The original run state has changed. Showing the latest records; historical scores remain as recorded at verification.</p>':''}
    ${replay.error?`<p class="evo-bad">${escapeHTML(replay.error)}</p>`:''}
    ${ids.length>1?evoStoryNodePickerHTML(ids,m.evidenceNode,{workflowSnapshot:{nodes:comparison.nodes}}):''}
    ${chosen?.reused?'<p class="evo-muted">This step reused the original result and was not re-run during replay.</p>':''}
    <div class="evo-output-pair">${side("Original run",source,replay.sourceRunId)}${side("Revision replay",candidate,replay.runId)}</div>
    <div id="evoStoryArtifactEvidence"></div>
    <details class="evo-review-reason"><summary>Judgment rationale</summary>${evoReplayJudgmentHTML(replay,source)}${chosen?.source?.reason?`<p>${escapeHTML(chosen.source.reason)}</p>`:''}${chosen?.replay?.reason?`<p>${escapeHTML(chosen.replay.reason)}</p>`:''}</details>`;
}
document.addEventListener('click',event=>{
  const button=event.target.closest?.('[data-evo-diff-split],[data-evo-diff-context],[data-evo-diff-expand],[data-evo-output-expand],[data-evo-trial-close]');if(!button||button.disabled||!evo.modal)return;
  const m=evo.modal;
  if(button.hasAttribute('data-evo-trial-close')){$('#evoDetailCanary')?.close();return}
  if(button.hasAttribute('data-evo-output-expand')){const expanded=button.getAttribute('aria-expanded')!=='true';button.closest('.evo-review-output').classList.toggle('is-expanded',expanded);button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?"Collapse records":"Expand records";return}
  const key=button.hasAttribute('data-evo-diff-split')?'diffSplit':button.hasAttribute('data-evo-diff-context')?'diffContext':'diffExpanded';
  if(key==='diffExpanded'){
    m.diffExpanded=!(m.diffExpanded||m.diffSplit||m.diffContext);
    if(!m.diffExpanded)m.diffSplit=m.diffContext=false;
  }else m[key]=!m[key];
  const selector=button.hasAttribute('data-evo-diff-split')?'[data-evo-diff-split]':button.hasAttribute('data-evo-diff-context')?'[data-evo-diff-context]':'[data-evo-diff-expand]';
  $('#evoLinkedChange').innerHTML=evoReviewChangeHTML(m,m.proposal);window.AgentFlowHarnessIcons?.hydrate($('#evoLinkedChange'));$(selector)?.focus({preventScroll:true});
});
