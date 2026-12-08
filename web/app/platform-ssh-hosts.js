const platformSSHHostsEndpoint='/api/platform/git-ssh-hosts';

function platformSSHHostTrustHTML(){
  return `
    <section class="platform-admin-main-card" id="platformSSHHostTrustCard">
      <div class="platform-admin-head">
        <div class="platform-admin-head-meta">
          <h2>${'Trusted Git SSH hosts'}</h2>
          <p>${'Register Git server public keys for use across the platform.'}</p>
        </div>
        <button type="button" class="button primary" data-ssh-host-add>${'Add host'}</button>
      </div>
      <form class="platform-shared-key-form platform-ssh-host-form" autocomplete="off" hidden>
        <label class="platform-field">
          <span>${'SSH host'}</span>
          <input name="host" placeholder="git.example.org:2222" maxlength="260" required spellcheck="false">
          <small class="platform-field-hint">${'The default port is 22.'}</small>
        </label>
        <label class="platform-field">
          <span>${'Read keys from'}</span>
          <select name="runnerId">
            <option value="">${'Platform server'}</option>
          </select>
          <small class="platform-field-hint">${'For private hosts, select a personal Runner with access.'}</small>
        </label>
        <div class="platform-shared-key-actions">
          <button type="button" class="button ghost" data-ssh-host-cancel>${'Cancel'}</button>
          <button type="submit" class="button primary" data-ssh-host-probe>${'Read key and review fingerprint'}</button>
        </div>
        <details class="platform-host-manual">
          <summary>${'Enter public keys manually'}</summary>
          <label class="platform-field">
            <span>${'Server host public keys'}</span>
            <textarea name="publicKeys" rows="4" maxlength="16384" placeholder="ssh-ed25519 …" spellcheck="false"></textarea>
            <small class="platform-field-hint">${'Paste OpenSSH public keys from the Git provider, one per line.'}</small>
          </label>
          <button type="submit" class="button ghost" data-ssh-host-manual>${'Review entered keys'}</button>
        </details>
      </form>
      <div class="platform-admin-list" data-ssh-host-list aria-live="polite"></div>
    </section>`;
}

async function loadPlatformSSHHosts(host){
  const card=host.querySelector('#platformSSHHostTrustCard');
  if(!card)return;
  const list=card.querySelector('[data-ssh-host-list]');
  const form=card.querySelector('form');
  const add=card.querySelector('[data-ssh-host-add]');
  const hostField=form.elements.namedItem('host');
  const runnerField=form.elements.namedItem('runnerId');
  const keysField=form.elements.namedItem('publicKeys');
  const manualDetails=form.querySelector('details');
  let entries=[];
  let editing=null;
  let busy=false;

  const refreshRunners=async()=>{
    try{
      const runners=await api('/api/runners?mine=1',{silent:true});
      const selected=runnerField.value;
      runnerField.options.length=1;
      for(const runner of runners){
        if(runner.status==='online')runnerField.add(new Option(runner.name||runner.id,runner.id));
      }
      if(Array.from(runnerField.options).some(option=>option.value===selected))runnerField.value=selected;
    }catch{
      runnerField.options.length=1;
    }
  };
  const showForm=(entry)=>{
    editing=entry||null;
    hostField.value=editing?.host||'';
    hostField.readOnly=Boolean(editing);
    runnerField.value='';
    keysField.value=entry?.publicKeys||'';
    manualDetails.open=false;
    form.hidden=false;
    (editing?form.querySelector('[data-ssh-host-probe]'):hostField).focus();
    void refreshRunners();
  };
  const hideForm=()=>{
    editing=null;
    form.reset();
    form.hidden=true;
  };
  const setBusy=(value)=>{
    busy=value;
    add.disabled=value;
    for(const field of form.elements)field.disabled=value;
    for(const button of list.querySelectorAll('button'))button.disabled=value;
  };
  const render=()=>{
    list.innerHTML=entries.length?entries.map((entry,index)=>`
      <div class="platform-admin-row" data-git-host-entry>
        <div class="platform-admin-info platform-ssh-host-info" data-i18n-skip>
          <strong>${escapeHTML(entry.host||'Empty hostname')}</strong>
          ${entry.invalid
            ?`<span class="hui-badge" data-size="sm" data-tone="warn"><span class="hui-badge-label">${entry.invalidHost?'Invalid host':'Invalid public keys'}</span></span>`
            :entry.fingerprints.map(value=>`<code>${escapeHTML(value)}</code>`).join('')}
        </div>
        <div class="platform-admin-actions">
          ${entry.invalidHost?'':`<button type="button" class="button ghost small" data-ssh-host-edit="${index}">${entry.invalid?'Repair keys':'Edit keys'}</button>`}
          <button type="button" class="button ghost small danger" data-ssh-host-remove="${index}">${'Remove'}</button>
        </div>
      </div>`).join(''):`<p class="prop-hint">${'No Git SSH hosts registered.'}</p>`;
    setPlatformTabCount(host,'gitHostTrust',host.querySelectorAll('[data-git-host-entry]').length);
  };

  const refresh=async()=>{
    entries=await api(platformSSHHostsEndpoint,{silent:true});
    render();
  };
  const showWriteError=async(err)=>{
    toast(err.message,'err');
    if(err.code==='ssh_host_trust_changed'){
      try{
        await refresh();
      }catch(refreshError){
        toast(refreshError.message,'err');
      }
    }
  };

  add.onclick=()=>showForm();
  form.querySelector('[data-ssh-host-cancel]').onclick=()=>{
    hideForm();
    add.focus();
  };
  form.onsubmit=async(event)=>{
    event.preventDefault();
    if(busy)return;
    const manual=event.submitter?.hasAttribute('data-ssh-host-manual');
    const input={host:hostField.value.trim()};
    if(manual)input.publicKeys=keysField.value.trim();
    else input.probe={runnerId:runnerField.value};
    setBusy(true);
    try{
      const preview=await api(`${platformSSHHostsEndpoint}/preview`,{method:'POST',body:JSON.stringify(input)});
      const message=[
        preview.host,
        preview.fingerprints.join('\n'),
        'Compare these fingerprints with the Git provider before trusting these keys across the platform.',
        editing&&'Saving replaces the public keys in this registration.',
      ].filter(Boolean).join('\n\n');
      if(!await afConfirm({title:'Confirm SSH host fingerprints',message,confirmText:'Trust host'}))return;
      const endpoint=editing?`${platformSSHHostsEndpoint}/${encodeURIComponent(editing.host)}`:platformSSHHostsEndpoint;
      const body=JSON.stringify({host:preview.host,publicKeys:preview.publicKeys});
      const options={method:editing?'PUT':'POST',body};
      if(editing)options.headers={'Content-Type':'application/json','If-Match':JSON.stringify(editing.revision)};
      const entry=await api(endpoint,options);
      entries=entries.filter(item=>item.host!==entry.host).concat(entry).sort((a,b)=>a.host.localeCompare(b.host));
      hideForm();
      render();
      toast('Git SSH host trust saved','ok');
    }catch(err){
      await showWriteError(err);
    }finally{
      setBusy(false);
    }
  };
  list.onclick=async(event)=>{
    if(busy)return;
    const edit=event.target.closest('[data-ssh-host-edit]');
    if(edit){
      showForm(entries[Number(edit.dataset.sshHostEdit)]);
      return;
    }
    const remove=event.target.closest('[data-ssh-host-remove]');
    if(!remove)return;
    const entry=entries[Number(remove.dataset.sshHostRemove)];
    if(!entry)return;
    const hostname=entry.host||'Empty hostname';
    const endpoint=entry.invalid
      ?`${platformSSHHostsEndpoint}?host=${encodeURIComponent(entry.host)}`
      :`${platformSSHHostsEndpoint}/${encodeURIComponent(entry.host)}`;
    setBusy(true);
    try{
      const confirmed=await afConfirm({
        title:'Remove SSH host trust',
        message:`Remove the registration for ${hostname}?`,
        confirmText:'Remove',
        danger:true,
      });
      if(!confirmed)return;
      await api(endpoint,{
        method:'DELETE',
        headers:{'If-Match':JSON.stringify(entry.revision)},
      });
      entries=entries.filter(item=>item.host!==entry.host);
      if(editing?.host===entry.host)hideForm();
      render();
      toast('Git SSH host trust removed','ok');
    }catch(err){
      await showWriteError(err);
    }finally{
      setBusy(false);
    }
  };

  list.textContent='Loading trusted hosts…';
  setBusy(true);
  try{
    await refresh();
  }catch(err){
    list.textContent=err.message;
  }finally{
    setBusy(false);
  }
}
