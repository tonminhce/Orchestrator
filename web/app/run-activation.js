// Keep restoration and LOOP execution distinct. Only the final control response
// means the run has restarted; a 202 means the background restore is underway.
const runActivationRequests=new Map();

function paintRunActivationProgress(id){
  const host=$('#runDetail');
  if(!host||host.dataset.runId!==id)return;
  const activation=runActivationRequests.get(id);
  const workspace=state.runWorkspace;
  const restoring=workspace?.runId===id&&workspace.restoring;
  const pending=activation||restoring;
  let notice=host.querySelector('[data-run-activation-status]');
  if(activation||(restoring&&state.runDetailTab!=='workspace')){
    if(!notice){
      notice=document.createElement('div');
      notice.dataset.runActivationStatus='';
      notice.className='run-section-label';
      notice.setAttribute('role','status');
      notice.setAttribute('aria-live','polite');
      host.querySelector('.run-detail-header')?.after(notice);
    }
    notice.textContent=activation
      ? (activation.restoring?"Restoring the workspace; execution continues when done. Please wait…":"Submitting the execution request; please wait…")
      : "Restoring the workspace in the background; you can continue when done. Please wait…";
  }else notice?.remove();
  host.querySelectorAll('[data-rerun-from-here],[data-resume-run],[data-retry-node],[data-resume-paused]').forEach(button=>{
    if(pending&&!button.disabled){button.dataset.activationDisabled='true';button.disabled=true}
    else if(!pending&&button.dataset.activationDisabled){delete button.dataset.activationDisabled;button.disabled=false}
  });
}

async function waitForRunWorkspaceRestore(id, isCurrent=()=>true){
  for(;;){
    await new Promise(resolve=>setTimeout(resolve,1000));
    if(!isCurrent())return;
    const status=await api(`/api/runs/${encodeURIComponent(id)}/workspace/restore`,{silent:true});
    if(status.status==='ready')return;
    if(status.status==='failed')throw new Error(status.error||"Workspace restore failed; retry");
    if(status.status!=='restoring')throw new Error("The workspace restore state changed; start the operation again");
  }
}

function requestRunActivation(id,action,body={}){
  const intent=JSON.stringify({action,body});
  const existing=runActivationRequests.get(id);
  if(existing)return existing.intent===intent?existing.promise:Promise.reject(new Error(typeof lfT==='function'?'An execution request is already in progress. Wait for it to finish before trying again.':"An execution request is already in progress; wait for it to finish"));
  // Freeze the viewed attempt before restoration starts. A delayed replay
  // cannot reset a newer attempt completed by another operator in the meantime.
  const node=body.nodeId?cachedRun(id)?.nodes?.[body.nodeId]:null;
  if(action==='retry'&&node&&!body.expected)body={...body,expected:{status:node.status,attempt:node.attempt||0,reworkCount:node.reworkCount||0}};
  const pending={restoring:false,promise:null,intent};
  runActivationRequests.set(id,pending);
  paintRunActivationProgress(id);
  pending.promise=(async()=>{
    for(;;){
      const result=await api(`/api/runs/${encodeURIComponent(id)}/${action}`,{method:'POST',headers:{'Content-Type':'application/json','Prefer':'respond-async'},body:JSON.stringify(body)});
      if(result.workspaceRestore?.status!=='restoring')return result;
      pending.restoring=true;
      paintRunActivationProgress(id);
      await waitForRunWorkspaceRestore(id);
      pending.restoring=false;
      paintRunActivationProgress(id);
    }
  })().finally(()=>{
    runActivationRequests.delete(id);
    paintRunActivationProgress(id);
  });
  return pending.promise;
}
