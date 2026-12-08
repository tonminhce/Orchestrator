// Simplified evolution view, reusing real data, evidence, and actions from evolution.js.
function evoOccupiesAsset(p){return ['drafting','validating','pending','canary'].includes(p?.status)||(p?.status==='released'&&['watching','degraded'].includes(p.watch?.status))}
function evoAssetQueue(kind,id){return (evo.overview?.queue||[]).filter(q=>q.assetKind===kind&&q.assetId===id&&q.status==='queued')}
function evoAssetGroups(){
  const groups=new Map();
  const get=asset=>{const key=asset.assetKind&&asset.assetId?evoAssetKey(asset.assetKind,asset.assetId):`proposal:${asset.id}`;if(!groups.has(key))groups.set(key,{key:`asset:${key}`,asset,issues:[],proposals:[],queue:[]});return groups.get(key)};
  for(const r of evoIssueRows())get(r.f).issues.push(r);
  for(const p of evoAllProposals())get(p).proposals.push(p);
  for(const q of evo.overview?.queue||[])if(q.status==='queued')get(q).queue.push(q);
  return [...groups.values()].map(g=>{
    const active=g.proposals.filter(evoOccupiesAsset),rank=p=>p.watch?.status==='degraded'?0:p.summary?.regressed>0?1:2;
    active.sort((a,b)=>rank(a)-rank(b)||(Date.parse(b.updatedAt||b.createdAt)||0)-(Date.parse(a.updatedAt||a.createdAt)||0));
    g.p=active[0]||g.proposals[0]||null;g.conflict=active.length>1;
    g.r=g.issues.find(r=>r.f.id===g.p?.findingId||r.f.proposalId===g.p?.id)||g.issues.find(r=>r.f.status==='open')||g.issues[0]||null;
    g.asset=g.p||g.r?.f||g.asset;g.title=g.p?.title||g.r?.title||"Improvements awaiting action";
    return g;
  });
}
function evoGroupForAsset(asset){return asset?evoAssetGroups().find(g=>g.asset.assetKind===asset.assetKind&&g.asset.assetId===asset.assetId):null}
function evoOpenAssetGroup(key){
  const group=evoAssetGroups().find(g=>g.key===key);if(!group)return;
  if(group.p)evoOpenProposal(group.p.id);else if(group.r)evoOpenFinding(group.r.f.id,group.r.key);else return evoOpenQueue(group.asset.assetKind,group.asset.assetId);
  if(evo.modal)evo.modal.openerKey=group.key;
}
function evoGroupFacts(group){
  const current=group.issues.filter(r=>!group.p||r.f.id===group.p.findingId||r.f.proposalId===group.p.id),runs=new Set();
  for(const r of current){for(const x of r.c.occurrences||[])if(x.runId)runs.add(x.runId);for(const x of r.f.sampleRunIds||[])runs.add(x)}
  const queued=evoFollowupCount(group);
  return `${runs.size?`${runs.size} problem runs`:current.length?`${current.length} issue signals`:'No linked problem samples'}${queued?` · ${queued} follow-ups`:''}${group.proposals.length>1?` · ${group.proposals.length-1} past attempts`:''}`;
}
function evoFollowupCount(group){
  if(!group)return 0;
  const current=group.p?.findingId||group.r?.f.id;
  const pending=new Set((group.issues||[]).filter(r=>r.f.id!==current&&r.f.status==='open'&&!r.f.proposalId&&!group.queue.some(q=>q.findingId===r.f.id)).map(r=>r.f.id));
  return group.queue.length+pending.size;
}
function evoOpenQueue(kind,id){
  const group=evoGroupForAsset({assetKind:kind,assetId:id}),items=evoAssetQueue(kind,id),busy=group?.proposals.some(evoOccupiesAsset),level=evoLevelOf(kind,id),key=evoAssetKey(kind,id);
  const pending=[...new Map((group?.issues||[]).filter(r=>r.f.status==='open'&&!r.f.proposalId&&!items.some(q=>q.findingId===r.f.id)).map(r=>[r.f.id,r])).values()];
  const body=`<p class="evo-panel-lead">Only one active improvement is processed per role or rule. Related issues are merged; follow-up improvements wait until the current revision, verification, canary, and post-release observation complete.</p>${pending.map(r=>`<section class="evo-queue-item"><h3>${escapeHTML(r.title)}</h3><button type="button" class="kb-btn small" data-evo-propose="${escapeHTML(r.f.id)}"${level<2?' disabled':''}>${busy?'Queue follow-up':"Start revision"}</button></section>`).join('')}${items.map((q,i)=>`<section class="evo-queue-item"><h3>${i+1}. ${escapeHTML(q.title||'Follow-up improvement')}</h3><p>Revision draft not generated yet. When started, it will regenerate from the latest body and run verification.</p><button type="button" class="kb-btn small" data-evo-queue-start="${escapeHTML(q.id)}"${busy||level<2?' disabled':''}>Start this improvement</button><button type="button" class="kb-btn quiet small" data-evo-queue-reject="${escapeHTML(q.id)}">Remove from queue</button></section>`).join('')||'<p class="evo-muted">No queued improvements.</p>'}${group?.proposals.length>1?`<h3>Past attempts and conflicting revisions</h3>${group.proposals.map(p=>`<button type="button" class="kb-btn small" data-evo-proposal="${escapeHTML(p.id)}">${escapeHTML(p.title||p.id)} · ${escapeHTML(evoChangeState(p).label)}</button>`).join('')}`:''}<p class="evo-muted">Finishing the current improvement does not auto-start the next one. L3 only auto-advances canary trial, release, and regression rollback for the current revision.</p>`;
  evoDrawerOpen(evoProductName(group?.asset.assetName||id,group?.asset.assetKind||kind,group?.asset.assetId||id),"Later improvements and handling rules",body,'',{openerKey:`asset:${key}`,wide:true});
}
async function evoQueueAction(id,start,btn){
  const context={pid:evo.projectId,detail:evo.modal},seq=kb.drawer.seq;
  if(!await afConfirm({title:start?"Queue improvement":"Remove from queue",message:start?"Will read the latest body, regenerate the revision and run historical verification; the old revision is not reused.":"This improvement without a revision will leave the queue."}))return;
  if(context.pid!==evoProjectId()||!evoActive()||kb.drawer.seq!==seq)return;
  btn.disabled=true;
  try{const result=await api(`/api/evolution/queue/${encodeURIComponent(id)}/${start?'start':'reject'}`,{method:'POST',body:'{}'});toast(start?"Started generating a new revision":"Removed from queue",'ok');if(kb.drawer.seq===seq)evoDrawerClose();await evoAfterChange(start?result.id:'',context)}catch(err){toast(err.message,'err');btn.disabled=false}
}
async function evoAdjustTraffic(id,btn){
  const context={pid:evo.projectId,detail:evo.modal},p=context.detail?.proposal,percent=Number($('#evoTrafficPercent')?.value);
  if(!p||p.id!==id||p.status!=='canary'||p.canary?.status!=='running'||!EVO_CANARY_PERCENTS.includes(percent))return;
  if(percent===p.canary.percent){toast("This ratio is already in use",'ok');return}
  if(!await afConfirm({title:'Adjust canary traffic',message:`Change canary traffic from ${p.canary.percent}% to ${percent}%? Existing runs and metrics are kept; only new runs are affected.`}))return;
  if(evo.modal!==context.detail||context.pid!==evoProjectId())return;
  btn.disabled=true;
  try{await api(`/api/evolution/proposals/${encodeURIComponent(id)}/canary/traffic`,{method:'POST',body:JSON.stringify({percent})});toast("Canary traffic adjusted",'ok');await evoAfterChange(id,context)}catch(err){toast(err.message,'err');if(btn.isConnected)evoSyncTraffic()}
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-evo-queue],[data-evo-queue-start],[data-evo-queue-reject],[data-evo-related-finding],[data-evo-traffic-apply]');if(!button||button.disabled)return;
  if(button.hasAttribute('data-evo-traffic-apply'))return evoAdjustTraffic(button.dataset.evoTrafficApply,button);
  if(button.hasAttribute('data-evo-queue'))return evoOpenQueue(button.dataset.evoQueue,button.dataset.id);
  if(button.hasAttribute('data-evo-queue-start'))return evoQueueAction(button.dataset.evoQueueStart,true,button);
  if(button.hasAttribute('data-evo-queue-reject'))return evoQueueAction(button.dataset.evoQueueReject,false,button);
  if(button.hasAttribute('data-evo-related-finding')){evoOpenFinding(button.dataset.evoRelatedFinding,button.dataset.cluster);if(evo.modal)evoSetDetailTab('records')}
});
