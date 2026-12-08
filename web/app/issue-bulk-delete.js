function setIssueSelectionMode(enabled){
  if(state.issueBulkDeleting)return;
  state.issueSelectionMode=!!enabled;
  state.issueSelection?.clear();
  state.issueBulkDeleteResult=null;
  renderIssues();
}

function issueSelectionFilterKey(){
  return JSON.stringify([state.projectFilter||'',state.sourceFilter||'',state.issueStatusFilter||'',state.issueAssigneeFilter||'',state.issueRunFilter||'',state.issueQuery||'']);
}

function syncIssueSelection(issues){
  if(!state.issueSelection)state.issueSelection=new Set();
  if(!state.issueSelectionMode)state.issueSelection.clear();
  const scope=issueSelectionFilterKey();
  if(state.issueSelectionScope!==scope){
    state.issueSelection.clear();
    state.issueSelectionScope=scope;
    if(!state.issueBulkDeleting)state.issueBulkDeleteResult=null;
  }
  const allowed=new Set(issues.filter(issueCanDelete).map(i=>i.id));
  for(const id of state.issueSelection){
    if(!allowed.has(id))state.issueSelection.delete(id);
  }
}

function issueSelectAllCheckbox(label,showLabel=false){
  if(!state.issueSelectionMode)return '';
  return `<label class="issue-select-label${showLabel?' issue-bulk-select':''}" title="${escapeHTML(label)}"><input type="checkbox" class="issue-select-checkbox" data-issue-select-page aria-label="${escapeHTML(label)}">${showLabel?`<span>${escapeHTML(label)}</span>`:''}</label>`;
}

function issueSelectionCheckbox(issue){
  if(!state.issueSelectionMode)return '';
  const allowed=issueCanDelete(issue),disabled=state.issueBulkDeleting||!allowed;
  const hint=allowed?"Select this requirement":issueDeletionBlock(issue).reason;
  return `<label class="issue-select-label" title="${escapeHTML(hint)}" draggable="false"><input type="checkbox" class="issue-select-checkbox" data-issue-select="${escapeHTML(issue.id)}" aria-label="Select requirement ${escapeHTML(issue.title||issue.id)}${allowed?'':`: ${escapeHTML(hint)}`}"${state.issueSelection?.has(issue.id)?' checked':''}${disabled?' disabled':''}></label>`;
}

function renderIssueBulkActions(visibleIssues){
  const entry=$('#startIssueSelection');
  if(entry){entry.hidden=!!state.issueSelectionMode;entry.onclick=()=>setIssueSelectionMode(true)}
  const host=$('#issueBulkActions');if(!host)return;
  host.hidden=!state.issueSelectionMode;
  if(!state.issueSelectionMode){host.innerHTML='';return}
  const selected=state.issueSelection.size,busy=state.issueBulkDeleting,progress=state.issueBulkDeleteProgress,result=state.issueBulkDeleteResult;
  const scope=state.issueView==='kanban'?"Select all deletable issues":"Select all deletable issues on this page";
  const force=(state.data.issues||[]).some(i=>state.issueSelection.has(i.id)&&i.deletionRequiresForce===true);
  const buttonText=busy?(progress?`Deleting ${progress.completed}/${progress.total}…`:"Waiting for confirmation…"):force?"Force delete selected":"Delete selected";
  const blocked=visibleIssues.filter(i=>!issueCanDelete(i));
  const reasonsOpen=host.querySelector('.issue-bulk-blocked')?.open;
  host.innerHTML=`<div class="issue-bulk-toolbar">
    <div class="issue-bulk-summary">${issueSelectAllCheckbox(scope,true)}<span aria-live="polite">Selected <b>${selected}</b></span><small>Selection persists across pages; changing filters clears it</small></div>
    <div class="issue-bulk-buttons"><button type="button" class="button ghost small" data-issue-cancel-selection${busy?' disabled':''}>Cancel</button><button type="button" class="button ghost small" data-issue-clear-selection${!selected||busy?' disabled':''}>Clear selection</button><button type="button" class="button danger-outline small" data-issue-bulk-delete${!selected||busy?' disabled':''}>${buttonText}</button></div>
  </div>${blocked.length?`<details class="issue-bulk-blocked"${reasonsOpen?' open':''}><summary>${blocked.length} items cannot be deleted; view reasons</summary><ul>${blocked.map(i=>`<li><div><b>${escapeHTML(i.title||i.id)}</b><p>${escapeHTML(issueDeletionBlock(i).reason)}</p></div>${issueDeletionContextHTML(i)}</li>`).join('')}</ul></details>`:''}${result?.failures.length?`<details class="issue-bulk-result" open><summary>Deleted ${result.deleted}, ${result.failures.length} failed</summary><ul>${result.failures.map(f=>`<li><b>${escapeHTML(f.title||f.id)}</b>: ${escapeHTML(f.message)}</li>`).join('')}</ul></details>`:''}`;
  bindIssueDeletionContext(host);
  host.querySelector('[data-issue-cancel-selection]').onclick=()=>setIssueSelectionMode(false);
  host.querySelector('[data-issue-clear-selection]').onclick=()=>{state.issueSelection.clear();renderIssueBulkActions(visibleIssues);bindIssueSelection(visibleIssues)};
  host.querySelector('[data-issue-bulk-delete]').onclick=deleteSelectedIssues;
}

function bindIssueSelection(visibleIssues){
  if(!state.issueSelectionMode)return;
  const root=$('#issuesView');if(!root)return;
  const eligible=visibleIssues.filter(issueCanDelete),selected=state.issueSelection;
  const byID=new Map((state.data.issues||[]).map(i=>[i.id,i]));
  root.querySelectorAll('.issue-select-label,.issue-bulk-select').forEach(label=>{
    label.onclick=e=>e.stopPropagation();
    label.ondragstart=e=>{e.preventDefault();e.stopPropagation()};
  });
  root.querySelectorAll('[data-issue-select]').forEach(input=>{
    const issue=byID.get(input.dataset.issueSelect);
    input.checked=selected.has(input.dataset.issueSelect);
    input.disabled=state.issueBulkDeleting||!issueCanDelete(issue);
    input.closest('.issue-table-row,.kanban-card')?.classList.toggle('is-selected',input.checked);
    input.onchange=()=>{
      if(input.disabled)return;
      if(input.checked)selected.add(input.dataset.issueSelect);else selected.delete(input.dataset.issueSelect);
      renderIssueBulkActions(visibleIssues);
      bindIssueSelection(visibleIssues);
    };
  });
  root.querySelectorAll('[data-issue-select-page]').forEach(input=>{
    const count=eligible.filter(i=>selected.has(i.id)).length;
    input.checked=eligible.length>0&&count===eligible.length;
    input.indeterminate=count>0&&count<eligible.length;
    input.disabled=state.issueBulkDeleting||!eligible.length;
    input.onchange=()=>{
      if(input.disabled)return;
      for(const issue of eligible){if(input.checked)selected.add(issue.id);else selected.delete(issue.id)}
      renderIssueBulkActions(visibleIssues);
      bindIssueSelection(visibleIssues);
    };
  });
}

async function deleteSelectedIssues(){
  if(!state.issueSelectionMode||state.issueBulkDeleting)return;
  const filtered=filteredIssues();
  syncIssueSelection(filtered);
  const issues=filtered.filter(i=>state.issueSelection.has(i.id));
  if(!issues.length)return toast("Select deletable issues first");
  const scope=issueSelectionFilterKey(),external=issues.some(i=>i.source==='tapd'||i.source==='gongfeng');
  const forceIDs=new Set(issues.filter(i=>i.deletionRequiresForce===true).map(i=>i.id));
  const names=issues.slice(0,5).map(i=>`“${i.title||i.id}”`).join(', ')+(issues.length>5?' and more':'');
  const forceNotice=forceIDs.size?` ${forceIDs.size} already have runs or are completed and will be force-deleted.`:'';
  state.issueBulkDeleting=true;
  renderIssues();
  try{
    const action=forceIDs.size?"Force delete":"Delete";
    if(!await afConfirm({title:"Delete selected requirements",message:`Delete ${issues.length} selected ${issues.length===1?'requirement':'requirements'} (${names})?${forceNotice}${issueDeletionWarning(forceIDs.size>0,external)}`,danger:true,confirmText:`${action} ${issues.length}`}))return;
    if(scope!==issueSelectionFilterKey())return toast("The filters changed; re-select the issues",'info');
    const result={deleted:0,failures:[]};
    state.issueBulkDeleteResult=result;
    state.issueBulkDeleteProgress={completed:0,total:issues.length};
    // Reuse the single-delete endpoint so each issue gets authoritative history
    // checks and full engine cleanup. One conflict must not abort the batch.
    for(const issue of issues){
      try{
        await api(issueDeletePath(issue.id,forceIDs.has(issue.id)),{method:'DELETE'});
        result.deleted++;
        state.issueSelection.delete(issue.id);
        state.data.issues=(state.data.issues||[]).filter(i=>i.id!==issue.id);
        state.data.tasks=(state.data.tasks||[]).filter(t=>t.issueId!==issue.id);
        if(state.issueDetailData?.issue?.id===issue.id){closeIssueDrawer();state.issueDetailData=null;}
        if(state.selectedIssue===issue.id)state.selectedIssue=null;
      }catch(err){result.failures.push({id:issue.id,title:issue.title,message:err.message||String(err)})}
      state.issueBulkDeleteProgress.completed++;
      renderIssues();
    }
    await refreshRuns();
    if(!result.failures.length)state.issueSelectionMode=false;
    toast(result.failures.length?`Deleted ${result.deleted} requirements; ${result.failures.length} failed — check the error details`:`Deleted ${result.deleted} ${result.deleted===1?'requirement':'requirements'}`,result.failures.length?'warn':'ok');
  }catch(err){toast(err.message,'err')}
  finally{
    state.issueBulkDeleting=false;
    state.issueBulkDeleteProgress=null;
    renderIssues();
  }
}
