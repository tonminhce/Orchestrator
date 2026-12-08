async function importMcpJsonFile(e){
  const file=e.target.files&&e.target.files[0];if(e.target)e.target.value='';
  if(!file)return;
  try{
    const data=JSON.parse(await file.text());
    const res=await api('/api/mcp-servers/import',{method:'POST',body:JSON.stringify(data)});
    (res.servers||[]).forEach(v=>{const i=(state.data.mcpServers||[]).findIndex(x=>x.id===v.id);if(i>=0)state.data.mcpServers[i]=v;else state.data.mcpServers.push(v)});
    state.assetType='mcpServers';state.selectedAsset=res.servers?.[0]?.id||state.selectedAsset;renderAssets();toast(`Imported ${res.imported} MCP server${res.imported===1?'':'s'}`);
  }catch(err){toast(err.message||'Invalid JSON')}
}
function closeRevisionHistory(){$('#revisionModal')?.classList.remove('open');state.revisionSelected=null}
function revisionPayload(rev){
  if(typeof rev.payload!=='string')return rev.payload;
  try{return JSON.parse(rev.payload)}catch{return {}}
}
async function openRevisionHistory(kind,id,name){
  if(!id)return toast("Save first to see history");
  state.revisionKind=kind;state.revisionEntity=id;state.revisionSelected=null;
  $('#revisionTitle').textContent=`Version history for ${name||id}`;
  const items=await api(kind==='workflow'?`/api/workflows/${encodeURIComponent(id)}/revisions`:`/api/agents/${encodeURIComponent(id)}/revisions`);
  state.revisionItems=items||[];
  $('#revisionList').innerHTML=items.length?items.map(r=>{
    const workflow=kind==='workflow'&&revisionPayload(r);
    const unpublished=(workflow?.status==='draft'||workflow?.status==='archived')&&!workflowVersionLabel(workflow);
    const summary=unpublished?r.name:r.summary||r.name;
    const version=unpublished?(workflow.status==='archived'?'Archived':'Draft'):`v${r.version}`;
    return `<button type="button" class="revision-item" data-rev="${escapeHTML(r.id)}"><b>${escapeHTML(summary)}</b><small>${version}${r.revision?` · #${r.revision}`:''} · ${new Date(r.createdAt).toLocaleString()}</small></button>`;
  }).join(''):`<p class="prop-hint">No history yet. A previous version is kept after you save a change.</p>`;
  $('#revisionDiff').textContent='Select a past version to compare it with the current one.';
  $('#revisionRestore').disabled=true;
  $('#revisionList').onclick=ev=>{const btn=ev.target.closest('[data-rev]');if(btn)showRevisionDiff(btn.dataset.rev)};
  $('#revisionModal').classList.add('open');
}
function showRevisionDiff(id){
  const rev=(state.revisionItems||[]).find(x=>x.id===id);if(!rev)return;
  state.revisionSelected=id;
  $$('#revisionList .revision-item').forEach(el=>el.classList.toggle('active',el.dataset.rev===id));
  let current={};
  if(state.revisionKind==='workflow')current=state.workflow||{};
  else current=(state.data.agents||[]).find(a=>a.id===state.revisionEntity)||{};
  const prev=revisionPayload(rev);
  $('#revisionDiff').textContent=lineDiff(JSON.stringify(prev,null,2),JSON.stringify(current,null,2));
  $('#revisionRestore').disabled=false;
}
function lineDiff(oldText,newText){
  const oldLines=oldText.split('\n'),newLines=newText.split('\n'),oldSet=new Set(oldLines),newSet=new Set(newLines),out=[];
  oldLines.forEach(l=>{if(!newSet.has(l))out.push('- '+l)});
  newLines.forEach(l=>{if(!oldSet.has(l))out.push('+ '+l)});
  return out.join('\n')||'No visible differences from the current version';
}
async function restoreSelectedRevision(){
  const id=state.revisionSelected;if(!id)return;
  if(!await afConfirm({title:"Revert version",message:"Reverting replaces the current definition with this version and records a new history entry. Completed LOOP runs aren't affected. Continue?",confirmText:"Revert",isDanger:true}))return;
  try{
    const kind=state.revisionKind,entity=state.revisionEntity;
    const saved=await api(kind==='workflow'?`/api/workflows/${encodeURIComponent(entity)}/revisions/${encodeURIComponent(id)}/restore`:`/api/agents/${encodeURIComponent(entity)}/revisions/${encodeURIComponent(id)}/restore`,{method:'POST',body:'{}'});
    if(kind==='workflow'){state.workflow=clone(saved);const i=state.data.workflows.findIndex(w=>w.id===saved.id);if(i>=0)state.data.workflows[i]=clone(saved);markWorkflowClean();renderAll()}
    else{const i=state.data.agents.findIndex(a=>a.id===saved.id);if(i>=0)state.data.agents[i]=saved;else state.data.agents.push(saved);selectAgent(saved,true)}
    closeRevisionHistory();toast("Reverted to selected version");
  }catch(err){toast(err.message)}
}
