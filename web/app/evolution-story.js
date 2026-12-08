// Task brief, historical verification, and per-sample evidence.
// Icons and components follow Harness UI (MIT); see harness-ui-LICENSE.txt.
function evoStoryBrief(value,limit=72){
  const text=String(value||'').trim().replace(/\s+/g,' ');
  const sentence=text.match(/^.*?[.!?](?=\s|$)/u)?.[0]?.trim()||text;
  return [...sentence].length>limit?[...sentence].slice(0,limit).join('')+'…':sentence;
}
function evoStoryProblemText(m,p){
  const row=m.row;
  const raw=[p?.review?.problem,row?.title,row?.f?.summary,p?.title].find(value=>value?.trim()&&!/^\s*[·•]/.test(value));
  if(!/^agent submitted terminal failure:/i.test(raw?.trim()||''))return evoProblemText(raw);
  const check=evoStoryCurrentIssues(m,p).find(issue=>/^verification\s+.+?\s+command(?:\s|$)/i.test(issue.c.label||''));
  return check?.title||EVO_SIGNALS[row?.c?.kind]||"Step failed";
}
function evoStoryPoints(p){
  return (p?.review?.changes||[]).filter(x=>x&&x.before!==x.after&&
    (!x.before||p.baseContent?.includes(x.before))&&(!x.after||p.candidateContent?.includes(x.after))).slice(0,3);
}
function evoStoryCurrentIssues(m,p){
  const rows=evoGroupForAsset(p||m.row?.f)?.issues||[];
  return p?rows.filter(r=>r.f.id===p.findingId||r.f.proposalId===p.id):rows.filter(r=>r.f.id===m.row?.f.id);
}
function evoStoryProblemReplays(p){
  const seen=new Set();
  return (p?.replays||[]).filter(r=>r.sourceRunId&&['diagnosis','holdout'].includes(r.group)&&!seen.has(r.sourceRunId)&&seen.add(r.sourceRunId));
}
function evoStoryNodePickerHTML(ids,chosen,run){
  const nodes=run.workflowSnapshot?.nodes||[];
  const label=id=>{const node=nodes.find(n=>n.id===id);return node?.name&&node.name!==id?node.name:`Step ${ids.indexOf(id)+1}`};
  if(ids.length<=1)return ids.length?`<p class="evo-story-note" data-tooltip="${escapeHTML(chosen)}">${escapeHTML(label(chosen))}</p>`:'';
  return `<label class="evo-evidence-node-label">Execution step<select class="kb-input" data-evo-evidence-node>${ids.map(id=>`<option value="${escapeHTML(id)}"${id===chosen?' selected':''}>${escapeHTML(label(id))}</option>`).join('')}</select></label>`;
}
function evoStorySampleName(m,replay,index){
  const point=evoStoryPoints(m.proposal).find(x=>x.sourceRunIds?.includes(replay.sourceRunId));
  const record=m.data?.items?.find(r=>r.runId===replay.sourceRunId);
  const label=record?.issueTitle||point?.title;
  return label&&!/^\d+$/.test(label)?evoStoryBrief(label,32):`${EVO_GROUPS[replay.group]?.[0]||"Historical samples"} ${index+1}`;
}
function evoStoryProblemsHTML(m,p){
  const replays=evoStoryProblemReplays(p);
  if(replays.length)return replays.map((r,i)=>`<button type="button" class="evo-story-problem" data-evo-story-replay="${escapeHTML(r.id)}" aria-pressed="${m.evidence?.type==='replay'&&m.evidence.id===r.id}">${evoReviewIcon('alert')}<span><b>${escapeHTML(evoStorySampleName(m,r,i))}</b><small>${escapeHTML(evoHistoricalScore(r.sourceScore))} · ${escapeHTML(EVO_GROUPS[r.group]?.[0]||"Issue samples")}</small></span></button>`).join('')+`<small class="evo-story-problem-scope">${`${replays.length} problem samples · follow-ups excluded`}</small>`;
  const issues=evoStoryCurrentIssues(m,p);
  return issues.map(issue=>`<button type="button" class="evo-story-problem" data-evo-related-finding="${escapeHTML(issue.f.id)}" data-cluster="${escapeHTML(issue.key)}" aria-pressed="${issue.f.id===m.row?.f.id&&issue.key===m.row?.key}">${evoReviewIcon('alert')}<span><b data-tooltip="${escapeHTML(issue.title)}">${escapeHTML(evoStoryBrief(issue.title,44))}</b><small>${issue.c.runs||0} ${(issue.c.runs||0)===1?'run':'runs'}</small></span></button>`).join('')||'<p class="evo-story-empty">No issue samples available</p>';
}
const EVO_STORY_OUTCOMES=[
  ['fixed',"Improved",'ok','arrow-up'],['unchanged',"Unchanged",'','arrow-right'],
  ['regressed',"Regression",'err','arrow-up'],['changed',"Conclusion changed",'info','refresh'],
  ['blocked',"Blocking",'warn','alert']
];
function evoStoryHasScore(score){return Number.isInteger(score)&&score>=0&&score<EVO_SCORES.length}
function evoStoryEffectHTML(p){
  const rows=p?.replays||[];
  if(!rows.length)return '';
  const pairs=rows.filter(r=>evoTime(r.finishedAt)&&r.outcome&&r.outcome!=='blocked'&&
    evoStoryHasScore(r.sourceScore)&&evoStoryHasScore(r.score));
  const number=value=>new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(value);
  const token=value=>value>=1000?`${number(value/1000)}k`:number(value);
  const duration=ms=>{
    const seconds=ms/1000;
    return seconds<60?`${number(seconds)}s`:`${Math.floor(seconds/60)}m ${Math.floor(seconds%60)}s`;
  };
  const metrics=[
    ["First-pass success rate",r=>Number(r.sourceScore===2),r=>Number(r.score===2),n=>`${number(n*100)}%`,true],
    ["Avg tokens",r=>r.sourceMeasurements?.tokens,r=>r.replayMeasurements?.tokens,token],
    ["Avg tool calls",r=>r.sourceMeasurements?.toolCalls,r=>r.replayMeasurements?.toolCalls,n=>`${number(n)} calls`],
    ["Avg run time",r=>r.sourceMeasurements?.executionMs,r=>r.replayMeasurements?.executionMs,duration]
  ];
  const average=values=>values.reduce((sum,n)=>sum+n,0)/values.length;
  const width=(value,scale)=>Math.max(0,Math.min(100,value/scale*100));
  const cards=metrics.map(([label,before,after,format,rate])=>{
    const measured=pairs.map(r=>[before(r),after(r)]).filter(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=0);
    if(!measured.length)return `<article class="evo-effect-card"><h3>${label}</h3><div class="evo-effect-empty">None</div></article>`;
    const a=average(measured.map(row=>row[0])),b=average(measured.map(row=>row[1]));
    const change=rate?(b-a)*100:a?(b/a-1)*100:null;
    const sign=change===null?null:Math.round(change*10)/10;
    const tone=sign&&((rate?sign:-sign)>0)?'ok':sign?'err':'';
    const scale=rate?1:Math.max(1,a,b);
    return `<article class="evo-effect-card">
      <header><h3>${label}</h3>${sign!==null?kbBadge(`${sign>0?'+':''}${number(sign)}${rate?' pp':'%'}`,tone):''}</header>
      <div class="evo-effect-value" aria-label="${escapeHTML(`Original ${format(a)}, replay ${format(b)}`)}"><span>${format(a)}</span><span aria-hidden="true">→</span><b>${format(b)}</b></div>
      <div class="evo-effect-bars" data-tone="${tone}" aria-hidden="true"><i style="width:${width(a,scale)}%"></i><i style="width:${width(b,scale)}%"></i></div>
      ${measured.length<pairs.length?`<small>${`${measured.length} measured`}</small>`:''}
    </article>`;
  }).join('');
  return `<section id="evoStoryEffects" class="evo-story-section" aria-labelledby="evoEffectTitle">
    <header class="evo-story-section-head"><h2 id="evoEffectTitle">${evoReviewIcon('chart')}Revision effect</h2><span class="evo-muted" data-tooltip="Usage and duration are compared over the replayed execution scope; reused steps are excluded on both sides.">${pairs.length}/${rows.length} comparable · replay</span></header>
    <div class="evo-effect-grid">${cards}</div>
  </section>`;
}
function evoStoryReplayTable(m){
  const all=m.proposal?.replays||[],list=all.filter(r=>m.compareFilter==='all'||r.outcome===m.compareFilter);
  if(!list.length)return '<p class="evo-story-empty">None</p>';
  return `<table class="evo-story-results">
    <caption class="evo-review-sr">Original run and replay outcomes saved during verification</caption>
    <thead><tr><th scope="col">Sample</th><th scope="col">Outcome</th></tr></thead>
    <tbody>${list.map(r=>{
      const [key,label,tone,icon]=EVO_STORY_OUTCOMES.find(([key])=>key===r.outcome)||['pending',"Pending judgment",'','clock'];
      const selected=m.evidence?.type==='replay'&&m.evidence.id===r.id;
      return `<tr data-evo-story-row="${escapeHTML(r.id)}" class="${selected?'is-selected':''}">
        <td><button type="button" aria-haspopup="dialog" aria-controls="evoEvidenceDialog" data-evo-story-replay="${escapeHTML(r.id)}" aria-pressed="${selected}">
          <span class="evo-story-case-mark">${evoReviewIcon(r.group==='pinned'?'pin':'doc')}</span>
          <span><b>${escapeHTML(evoStorySampleName(m,r,all.indexOf(r)))}</b></span>
        </button></td>
        <td class="evo-story-outcome" data-outcome="${key}">${kbBadge(`${evoReviewIcon(icon)}${label}`,tone)}</td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;
}
function evoStoryValidationHTML(p,filter='all'){
  const title=`<h2 id="evoReplayTitle" tabindex="-1"><span class="evo-story-case-mark">${evoReviewIcon('flask')}</span>Replay cases</h2>`;
  const s=p?.summary,rows=p?.replays||[];
  if(!rows.length)return `${title}<p class="evo-story-empty">None</p>`;
  const status=s?.passed?kbBadge("Verified",'ok'):p.status==='validating'?kbBadge("Replaying",'info'):
    s&&s.finished>0&&s.finished>=s.total?kbBadge("Verification failed",'err'):'';
  const counts=EVO_STORY_OUTCOMES.map(([key,label,tone,icon])=>[key,label,tone,icon,s?.[key]??rows.filter(r=>r.outcome===key).length]);
  return `${title}
    <div class="evo-story-validation-toolbar">
      <div class="evo-story-validation-summary">
        ${!status||p.status==='validating'?`<span>Completed <b>${s?.finished??rows.filter(r=>evoTime(r.finishedAt)).length}/${s?.total||rows.length}</b></span>`:''}
        ${status}
      </div>
      <div class="evo-story-counts" role="group" aria-label="Filter by replay outcome">
        ${[['all',"All",'','',rows.length],...counts.filter(([key,,,,count])=>['fixed','unchanged','regressed'].includes(key)||count||filter===key)].map(([key,label,,icon,count])=>
          `<button type="button" data-evo-sample-filter="${key}" data-outcome="${key}"${count?'':' data-empty'} aria-pressed="${filter===key}">
            ${icon?evoReviewIcon(icon):''}${label} ${count}
          </button>`
        ).join('')}
      </div>
    </div>
    <div id="evoComparisonList"></div>
    <footer class="evo-story-validation-foot">
      <details><summary>Where samples come from</summary><ul><li>Diagnosis: selected from problem runs for the improver to reference.</li><li>Holdout: also from problem runs, used only for replay verification.</li><li>Regression: selected from recent successful runs.</li><li>Pinned: successful runs manually pinned in run details.</li></ul></details>
      <details><summary>Judgment criteria</summary><p>Compares run scores recorded at verification creation: failed, succeeded after rework, first-pass success. Unchanged does not mean identical artifacts; historical results do not represent production performance.</p>${s?.verdict?`<p>${escapeHTML(evoResultText(s.verdict))}</p>`:''}</details>
    </footer>`;
}
const EVO_STORY_SOURCES=[
  ['node_failed','alert',"Failure cases"],['rework','refresh',"Rework cases"],
  ['user_feedback','user',"User feedback"],['eval_low','chart',"Low eval score"],['sop_detection','alert',"LOOP auto-detection"]
];
function evoFindingPriorityHTML(finding){
  const label={high:'High',medium:'Medium',low:'Low'}[finding?.severity];
  return label?`<span class="evo-priority" data-severity="${finding.severity}" aria-label="${label} priority">${label}</span>`:'';
}
function evoStorySourceExampleHTML(issues,kind){
  const issue=issues.find(r=>r.c.kind===kind);
  if(!issue)return '';
  const occurrence=issue.c.occurrences?.[0],runId=occurrence?.runId||issue.c.runId;
  return `<p>${escapeHTML(evoProblemText(occurrence?.detail||issue.title))}</p>${runId?evoEvidenceRunLink(runId,"Open the full run ↗"):''}`;
}
function evoStoryProblemEvidenceHTML(m,p){
  const issues=evoStoryCurrentIssues(m,p),kinds=m.row?.f.triage?.kinds||{};
  const cards=EVO_STORY_SOURCES.map(([kind,icon,label])=>{
    const matches=issues.filter(r=>r.c.kind===kind);
    const count=kinds[kind]??(matches.length===1?matches[0].c.runs:0);
    const example=matches[0]?.title||'';
    return count>0||example?`<article class="evo-story-signal" data-signal="${kind}">
      <h3>${evoReviewIcon(icon)}${label}${count>0?`<b>${Number(count)} ${Number(count)===1?'run':'runs'}</b>`:''}</h3>
      ${example?`<p data-tooltip="${escapeHTML(example)}">${escapeHTML(evoStoryBrief(example,50))}</p>`:''}
      ${example?`<button type="button" class="kb-btn quiet small" data-evo-source-example="${kind}" aria-expanded="${m.sourceKind===kind}" aria-controls="evoStorySourceExample">${kind==='user_feedback'?'View feedback':'View example'} ${evoReviewIcon('arrow-right')}</button>`:
        `<button type="button" class="kb-btn quiet small" data-evo-open-sources aria-controls="evoSourceDetails">${'View records'} ${evoReviewIcon('arrow-right')}</button>`}
    </article>`:'';
  }).filter(Boolean);
  if(!issues.length&&!cards.length)return '';
  const expanded=evoStorySourceExampleHTML(issues,m.sourceKind);
  return `<section class="evo-story-section evo-story-signal-section">
    <div class="evo-story-signals">${cards.join('')||`<article class="evo-story-signal">
      <h3>${evoReviewIcon('alert')}${'Related issues'} <b>${`${issues.length} types`}</b></h3>
      <button type="button" class="kb-btn quiet small" data-evo-open-sources aria-controls="evoSourceDetails">${'View records'} ${evoReviewIcon('arrow-right')}</button>
    </article>`}</div>
    <div id="evoStorySourceExample" class="evo-story-source-example"${expanded?'':' hidden'}>${expanded}</div>
  </section>`;
}
function evoStoryReleaseAdvice(m,p){
  const scores=p.releaseEvaluation?.scores,canary=p.canary,version=m.liveVersion;
  const review=scores&&(scores.after<scores.threshold?"The revision is below the eval pass line.":scores.after<scores.before?"The revision scores below the original.":'');
  if(p.status==='released')return p.watch?.status==='degraded'?['err',"Rollback suggested","Regression detected after publish."]:['ok',"Published",''];
  if(p.status==='rolled_back')return ['',"Rolled back",''];
  if(p.status==='rejected')return ['',"Not adopted",''];
  if(p.status==='failed')return ['err',"Hold publish",canary?.status==='failed'?"The trial detected a regression.":"See the failure reasons above."];
  if(p.status==='drafting'||p.status==='validating')return ['info',"Waiting for replay verification",''];
  if(!p.summary?.passed)return ['warn',"Hold publish","Replay has not passed yet."];
  if(!p.candidateContent)return ['warn',"Hold publish","No revision yet."];
  if(evoGroupForAsset(p)?.conflict)return ['warn',"Hold publish","This object has parallel revisions."];
  if(version?.liveHash&&version.liveHash!==p.baseHash)return ['err',"Hold publish","The live body changed; regenerate the revision."];
  if(p.status==='canary'&&canary?.status!=='passed'){
    return ['warn',"Continue trial",canary?.minRuns>0?`Decided after ${canary.minRuns} valid runs per arm.`:"Waiting for trial results."];
  }
  if(p.summary.regressed>0)return ['warn',"Replay review suggested","Replay contains regression cases."];
  if(review)return ['warn',"Score review suggested",review];
  if(p.status==='pending')return ['info',"Trial suggested first","Replay passed; verify with new runs."];
  if(!version?.liveHash)return ['warn',m.liveVersionError?"Refresh the version":"Checking version",''];
  return scores?['ok',"Publish suggested","Trial passed and evals met."]:['ok',"Trial passed",''];
}
function evoStoryReleaseAdviceHTML(m,p){
  const [tone,title,note]=evoStoryReleaseAdvice(m,p);
  const icon=tone==='ok'?'check':tone==='err'?'alert':'clock';
  return `<div class="evo-release-advice" data-tone="${tone}"><strong>${evoReviewIcon(icon)}${title}</strong>${note?`<p>${note}</p>`:''}</div>`;
}
function evoStoryReleaseHTML(m,p){
  const evaluation=p.releaseEvaluation,scores=evaluation?.scores;
  const replay=p.replays?.find(r=>r.id===evaluation?.replayId);
  const sample=replay?evoStorySampleName(m,replay,p.replays.indexOf(replay)):'';
  const links=evaluation?`<div class="evo-release-eval-links">${[['Original run evaluation',evaluation.sourceRunId],['Replay run evaluation',evaluation.replayRunId]].map(([label,id])=>
    `<a href="#/runs/${encodeURIComponent(id)}" data-evo-record-run="${escapeHTML(id)}" data-evo-run-eval>${label} ↗</a>`).join('')}</div>`:'';
  const delta=scores?scores.after-scores.before:0;
  return `<section id="evoStoryRelease" class="evo-story-section evo-story-card" aria-labelledby="evoReleaseTitle">
    <header class="evo-story-section-head"><h2 id="evoReleaseTitle">${evoReviewIcon('sparkles')}Publish recommendation</h2></header>
    <div id="evoReleaseAdvice" role="status">${evoStoryReleaseAdviceHTML(m,p)}</div>
    <div class="evo-release-eval">
      <div class="evo-release-eval-head"><b>Smart eval</b>${scores?`<span>${`pass mark ${scores.threshold} pts`}</span>`:''}</div>
      ${scores?`<div class="evo-release-score">
        <span>Original <b>${scores.before}</b></span><span aria-hidden="true">→</span><span>Revision <strong>${scores.after}</strong> ${'pts'}</span>
        ${kbBadge(`${delta>0?'+':''}${delta} pts`,delta>0?'ok':delta<0?'err':'')}
      </div>
      <details id="evoReleaseEvalDetails">
        <summary>View score breakdown</summary>
        <p>${[sample,scores.model].filter(Boolean).map(escapeHTML).join(' · ')}</p>
        <table><thead><tr><th scope="col">Dimension</th><th scope="col">Weight</th><th scope="col">Original</th><th scope="col">Revision</th></tr></thead>
          <tbody>${scores.dimensions.map(d=>`<tr><th scope="row">${escapeHTML(d.name)}</th><td>${d.weight}%</td><td>${d.before}</td><td>${d.after}</td></tr>`).join('')}</tbody>
        </table>
        ${links}
      </details>`:`<p>No comparable scores yet${links?". Use the same model to score both runs.":''}</p>${links}`}
    </div>
  </section>`;
}
function evoStoryDetailHTML(m,p){
  const asset=p||m.row?.f,group=evoGroupForAsset(asset);
  const problems=evoStoryProblemEvidenceHTML(m,p)||(!p?`
    <section class="evo-story-section">
      <header class="evo-story-section-head"><h2>${evoReviewIcon('alert')}Related issues</h2></header>
      <div id="evoStoryProblems" class="evo-story-problems">${evoStoryProblemsHTML(m,p)}</div>
    </section>`:'');
  return `
    <div id="evoReviewWorkbench" class="evo-review-workbench evo-story-workbench">
      <div id="evoProblemBox" class="evo-review-status" role="status">${p?.error?escapeHTML(p.error):''}</div>
      <div class="evo-story-layout">
        <div class="evo-story-main">
          <section id="evoFullChange" class="evo-story-section evo-story-card"><div id="evoLinkedChange">${evoReviewChangeHTML(m,p)}</div></section>
          <section id="evoValidationResults" class="evo-story-validation" aria-labelledby="evoReplayTitle">
            ${evoStoryValidationHTML(p,m.compareFilter)}
          </section>
          ${problems||m.row?`<details id="evoProblemEvidenceDetails" class="evo-story-expand">
            <summary>View issue evidence</summary>
            ${problems}
            ${m.row?`<details id="evoSourceDetails" class="evo-detail-more">
              <summary>View linked runs</summary>
              <div id="evoProblemRecords">${evoReviewProblemsHTML(m,p)}</div>
            </details>`:''}
          </details>`:''}
        </div>
        ${p?`<aside class="evo-story-rail" aria-label="Revision effect and publish recommendation">${evoStoryEffectHTML(p)}${evoStoryReleaseHTML(m,p)}</aside>`:''}
      </div>
      <footer class="evo-review-footer">
        <span>${evoReviewIcon('history')}<span id="evoLiveVersion">${p?"Checking the live version":"No body revisions yet"}</span></span>
        <div>${asset?`
          <button type="button" class="kb-btn quiet small" data-evo-queue="${escapeHTML(asset.assetKind)}" data-id="${escapeHTML(asset.assetId)}">${evoReviewIcon('queue')}Follow-ups ${evoFollowupCount(group)}</button>
          <button type="button" class="kb-btn quiet small" data-evo-asset="${escapeHTML(asset.assetKind)}" data-id="${escapeHTML(asset.assetId)}">${evoReviewIcon('history')}Versions</button>`:''}${p?`
          <button type="button" class="kb-btn quiet small" data-evo-process="${escapeHTML(p.id)}">${evoReviewIcon('queue')}Process</button>
          <button type="button" class="kb-btn quiet small" data-evo-detail-refresh aria-label="Refresh status">${evoReviewIcon('refresh')}</button>`:''}
        </div>
      </footer>
      ${group?.conflict?'<p class="evo-bad evo-conflict-note">Parallel revisions exist for this object; trial and publish are disabled.</p>':''}
      <div id="evoTrialHost"></div>
    </div>`;
}
function evoStoryEvidenceDialogHTML(){
  return `<dialog id="evoEvidenceDialog" aria-labelledby="evoEvidenceTitle">
    <div class="evo-story-dialog-inner">
      <header class="evo-story-dialog-head">
        <div><span id="evoEvidenceCount"></span><h2 id="evoEvidenceTitle"></h2></div>
        <button type="button" class="kb-btn quiet small" data-evo-evidence-close aria-label="Close sample">${evoReviewIcon('close')}</button>
      </header>
      <div id="evoStoryBehavior" aria-live="polite"></div>
      <details id="evoEvidenceDetails" class="evo-story-evidence-details">
        <summary>Run input and raw records</summary>
        <div id="evoEvidenceBody" aria-live="polite"></div>
      </details>
    </div>
  </dialog>`;
}
function evoStoryUpdateSelection(m){
  const host=$('#evoEvidenceTitle');if(!host)return;
  const selected=m.evidence,replays=m.proposal?.replays||[];
  const index=selected?.type==='replay'?replays.findIndex(r=>r.id===selected.id):-1;
  const record=selected?.type==='run'?m.data?.items?.find(r=>r.runId===selected.id):null;
  host.textContent=index>=0?evoStorySampleName(m,replays[index],index):record?.issueTitle||"Problem runs";
}
function evoOpenStoryEvidence(selection,button){
  const m=evo.modal,dialog=$('#evoEvidenceDialog');if(!m||!dialog||dialog.open)return;
  m.evidenceOpener=button||document.activeElement;
  $('#evoEvidenceDetails').open=false;
  m.evidenceNode='';
  dialog.showModal();
  $('[data-evo-evidence-close]')?.focus();
  evoSelectEvidence(selection);
}
function evoCloseStoryEvidence(m){
  if(evo.modal!==m||$('#evoEvidenceDialog')?.open)return;
  const selected=m.evidence,opener=m.evidenceOpener;
  m.evidence=null;m.evidenceRequest=null;m.evidenceData=null;m.evidenceOpener=null;
  evoRenderComparisonList(m);
  const row=selected?.type==='replay'&&$('#evoComparisonList')?.querySelector(`[data-evo-story-replay="${CSS.escape(selected.id)}"]`);
  (opener?.isConnected?opener:row||(selected?.type==='replay'?$('#evoReplayTitle'):$('#evoProblemEvidenceDetails > summary')))?.focus({preventScroll:true});
}
function evoStoryParseJSON(text){
  if(typeof text!=='string'||text.length>32768)return null;
  try{const v=JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i,'$1'));return v&&typeof v==='object'&&!Array.isArray(v)?v:null}catch{return null}
}
// A line diagram is only valid when both outputs point verbatim into the same
// input. No log wording or test names are used to infer correctness.
function evoStoryLogEvidence(input,before,after){
  const value=evoStoryParseJSON(input),a=evoStoryParseJSON(before),b=evoStoryParseJSON(after),lines=value?.lines;
  if(!Array.isArray(lines)||!lines.length||lines.length>2000||!lines.every(l=>typeof l==='string'))return null;
  const valid=v=>Number.isInteger(v?.evidence?.line)&&v.evidence.line>0&&v.evidence.line<=lines.length&&typeof v.evidence.text==='string'&&v.evidence.text===lines[v.evidence.line-1];
  return valid(a)&&valid(b)?{lines,before:a.evidence.line,after:b.evidence.line}:null;
}
function evoStoryChosenNode(m,data){
  const nodes=data.comparison?.nodes||[];
  return nodes.find(n=>n.id===m.evidenceNode)||nodes.find(n=>n.shaped&&!n.reused)||nodes.find(n=>n.changed)||nodes[0];
}
function evoStoryOutputs(m,data){
  const chosen=evoStoryChosenNode(m,data),id=chosen?.id;
  const artifact=data.artifactEvidence?.[id]?.pairs?.find(x=>x.before!==undefined&&x.after!==undefined);
  return {chosen,before:artifact?.before??data.source?.run?.nodes?.[id]?.output,after:artifact?.after??data.candidate?.run?.nodes?.[id]?.output,name:artifact?.name||"Step output",artifact};
}
function evoStorySampleSummary(m,data){
  const {replay,record,source,candidate}=data;
  if(record)return evoStoryBrief(evoProblemText(record.detail?.replace(/^agent submitted terminal failure:\s*/i,'')||record.issueTitle),80)||"No issue summary";
  if(replay.outcome==='blocked')return "This sample did not finish replay.";
  if(!evoTime(replay.finishedAt)||!replay.outcome)return "Replay result pending judgment.";
  const {chosen,before,after}=evoStoryOutputs(m,data);
  const input=source.run?.input;
  const sameInput=typeof input==='string'&&input===candidate.run?.input;
  const current=!evoReplaySourceChanged(replay,source);
  if(chosen&&!chosen.reused&&sameInput&&current&&!source.error&&!candidate.error){
    const log=evoStoryLogEvidence(input,before,after);
    if(log&&log.before!==log.after)return `Log pointer moved from line ${log.before} to line ${log.after}: ${evoStoryBrief(log.lines[log.after-1],52)}`;
    const changes=evoReviewJSONChanges(before,after);
    const field=changes?.find(change=>change.path==='reason'&&change.after)||changes?.find(change=>!change.path.startsWith('evidence.'));
    if(field){
      const label={reason:'Reason',decision:'Decision',category:'Category',queue:'Queue'}[field.path]||`"${field.path}"`;
      const brief=value=>evoStoryBrief(value,30);
      if(field.before===undefined)return `Added ${label}: ${brief(field.after)}`;
      if(field.after===undefined)return `Removed ${label}.`;
      return `${label} changed from "${brief(field.before)}" to "${brief(field.after)}".`;
    }
    if(changes?.length===0)return "This sample's structured output is unchanged.";
  }
  const point=evoStoryPoints(m.proposal).find(change=>change.title&&change.sourceRunIds?.includes(replay.sourceRunId));
  if(point&&replay.outcome==='fixed')return `Key change: ${evoStoryBrief(point.title,48)}`;
  return {
    fixed:"This sample's run results improved.",
    unchanged:"This sample's run results are unchanged.",
    changed:"Replay changed the judgment.",
    regressed:"This sample's run results regressed."
  }[replay.outcome]||"No confirmable fix summary.";
}
function evoStorySampleResultHTML(replay){
  if(!replay)return '';
  const before=evoHistoricalScore(replay.sourceScore);
  const after=replay?.outcome&&evoTime(replay.finishedAt)&&replay.outcome!=='blocked'?evoHistoricalScore(replay.score):"Incomplete";
  return `<div class="evo-story-dialog-result">
    <span>Original run <b>${escapeHTML(before)}</b></span>${evoReviewIcon('arrow-right')}<span>Replay <b>${escapeHTML(after)}</b></span>
  </div>`;
}
function evoStoryRenderBehavior(m,data){
  const host=$('#evoStoryBehavior');if(!host||evo.modal!==m)return;
  host.innerHTML=`${evoStorySampleResultHTML(data.replay)}<h3>${data.replay?"Change summary":"Issue summary"}</h3><p>${escapeHTML(evoStorySampleSummary(m,data))}</p>`;
  evoStoryUpdateSelection(m);
  const artifacts=$('#evoStoryArtifactEvidence');
  if(artifacts)artifacts.innerHTML=evoStoryArtifactEvidenceHTML(m,data);
  window.AgentFlowHarnessIcons?.hydrate(host);
}
function evoStoryArtifactEvidenceHTML(m,data){
  const slot=data.artifactEvidence?.[evoStoryChosenNode(m,data)?.id];
  if(!slot)return '';
  if(slot.loading)return '<p class="evo-muted" role="status">Loading structured artifacts…</p>';
  return slot.pairs.map(pair=>`<details class="evo-review-input"><summary>${'Structured artifact · '}${escapeHTML(pair.name)}</summary><div class="evo-output-pair"><section><h3>Original run artifact</h3>${pair.before===undefined?'<p class="evo-muted">Artifact unavailable; open the full run to view.</p>':`<pre class="evo-output-excerpt" tabindex="0">${escapeHTML(pair.before)}</pre>`}</section><section><h3>Replay artifact</h3>${pair.after===undefined?'<p class="evo-muted">Artifact unavailable; open the full run to view.</p>':`<pre class="evo-output-excerpt" tabindex="0">${escapeHTML(pair.after)}</pre>`}</section></div></details>`).join('');
}
function evoStoryArtifactPairs(source,candidate,nodeID){
  const artifacts=run=>(run?.artifacts||[]).filter(a=>a.id&&a.nodeId===nodeID&&((a.mediaType||'').split(';')[0]==='application/json'||/\.json$/i.test(a.path||''))&&Number.isFinite(a.size)&&a.size>=0&&a.size<=32768&&(!run.nodes?.[nodeID]?.attempt||a.attempt===run.nodes[nodeID].attempt));
  const pairs=[];
  for(const a of artifacts(source)){
    const matches=artifacts(candidate).filter(b=>a.name===b.name&&a.path===b.path);
    // Ambiguous artifact registrations are kept in the raw run view.
    if(matches.length!==1||artifacts(source).filter(x=>x.name===a.name&&x.path===a.path).length!==1)continue;
    pairs.push({name:a.path||a.name,source:a,candidate:matches[0]});if(pairs.length===3)break;
  }
  return pairs;
}
async function evoStoryReadArtifact(runID,artifact){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const res=await fetch(`/api/runs/${encodeURIComponent(runID)}/artifacts/${encodeURIComponent(artifact.id)}`,{signal:controller.signal});
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    if(Number(res.headers.get('content-length'))>32768)throw new Error("Artifact too large");
    const reader=res.body?.getReader();if(!reader)throw new Error("The current browser cannot read the artifact");
    const chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768)throw new Error("Artifact too large");chunks.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    const text=new TextDecoder().decode(bytes);if(!evoStoryParseJSON(text))throw new Error("Not a structured JSON artifact");return text;
  }finally{clearTimeout(timer)}
}
async function evoStoryLoadArtifacts(m,data){
  if(!data.replay||data.source?.error||data.candidate?.error)return;
  const chosen=evoStoryChosenNode(m,data);if(!chosen||chosen.reused)return;
  data.artifactEvidence||={};if(data.artifactEvidence[chosen.id])return;
  const pairs=evoStoryArtifactPairs(data.source.run,data.candidate.run,chosen.id);if(!pairs.length)return;
  const slot=data.artifactEvidence[chosen.id]={loading:true,pairs:[]};
  const current=()=>evo.modal===m&&m.projectId===evoProjectId()&&m.evidenceData===data&&m.evidenceNode===chosen.id&&evoActive()&&$('#evoEvidenceDialog')?.open!==false;
  if(current())evoStoryRenderBehavior(m,data);
  slot.pairs=await Promise.all(pairs.map(async pair=>{
    const sides=await Promise.allSettled([evoStoryReadArtifact(data.source.run.id,pair.source),evoStoryReadArtifact(data.candidate.run.id,pair.candidate)]);
    return {name:pair.name,before:sides[0].status==='fulfilled'?sides[0].value:undefined,after:sides[1].status==='fulfilled'?sides[1].value:undefined};
  }));
  slot.loading=false;if(current())evoStoryRenderBehavior(m,data);
}
document.addEventListener('click',event=>{
  const dialog=$('#evoEvidenceDialog');
  if(dialog?.open&&(event.target===dialog||event.target.closest?.('[data-evo-evidence-close]'))){
    dialog.close();return;
  }
  const trigger=event.target.closest?.('[data-evo-story-replay],[data-evo-story-row]');
  if(!trigger||!evo.modal)return;
  const row=trigger.closest('[data-evo-story-row]');
  const button=row?.querySelector('[data-evo-story-replay]')||trigger;
  if(!button.disabled)evoOpenStoryEvidence({type:'replay',id:button.dataset.evoStoryReplay},button);
});
