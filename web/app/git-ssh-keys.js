let gitSSHKeyCache = null;

function loadGitSSHKeys(refresh = false) {
  const userId = state.currentUser?.id;
  if (!userId || state.currentUser.isGuest) return Promise.resolve([]);
  if (!gitSSHKeyCache || gitSSHKeyCache.userId !== userId) gitSSHKeyCache = {userId, keys:null, pending:null};
  const cache = gitSSHKeyCache;
  if (cache.pending) return cache.pending;
  if (!refresh && cache.keys) return Promise.resolve(cache.keys);
  cache.pending = api(`/api/users/${encodeURIComponent(userId)}/git-ssh-keys`, {silent:true})
    .then(keys => cache.keys = Array.isArray(keys) ? keys : [])
    .finally(() => { cache.pending = null; });
  return cache.pending;
}

async function renderGitSSHMissingHint(element, remote) {
  if (!element) return;
  const version = element.sshHintVersion = (element.sshHintVersion || 0) + 1;
  const userId = state.currentUser?.id;
  element.hidden = true;
  element.textContent = '';
  if (remote?.provider !== 'ssh') return;
  try {
    const keys = await loadGitSSHKeys();
    if (element.sshHintVersion !== version || state.currentUser?.id !== userId) return;
    if (keys.some(key => globalThis.OrqestraGitSSHHost(key.host) === remote.host)) return;
    element.textContent = `No SSH key configured for ${remote.host}. You can add one later in Personal settings → Git SSH keys.`;
  } catch {
    if (element.sshHintVersion !== version || state.currentUser?.id !== userId) return;
    element.textContent = "Unable to load SSH key settings. Please try again later.";
  }
  element.hidden = false;
}

function refreshGitSSHWarnings() {
  if (repoDrawerOpen()) syncRepoDrawerDetect();
  if ($('#repositoryModal')?.classList.contains('open')) renderRepositoryCredentialHint();
}

window.addEventListener('focus', () => {
  gitSSHKeyCache = null;
  refreshGitSSHWarnings();
});

function openGitSSHKeys(remote = '', options = {}) {
  const user = state.currentUser;
  if (!user?.id || user.isGuest) return;

  const previous = $('#gitSSHKeyDialog');
  if (previous?.open) return;
  const opener = document.activeElement;
  const repository = globalThis.OrqestraGitSSH?.(remote);
  const endpoint = `/api/users/${encodeURIComponent(user.id)}/git-ssh-keys`;
  let keys = [];
  let editing = null;
  let deleting = '';
  let busy = false;

  const dialog = document.createElement('dialog');
  dialog.id = 'gitSSHKeyDialog';
  dialog.className = 'git-ssh-dialog';
  dialog.setAttribute('aria-labelledby', 'gitSSHKeyTitle');
  dialog.innerHTML = `
    <header class="git-ssh-dialog-head">
      <h2 id="gitSSHKeyTitle">Git SSH Keys</h2>
      <button type="button" class="credential-btn ghost icon" data-ssh-key-close aria-label="Close">${credentialGlyph('close', 16)}</button>
    </header>
    <p class="git-ssh-description">Configure one personal key per SSH host; repositories on the same host share it automatically. SSH keys are only used for Git clone and push, not for creating PR/MRs; creating PR/MRs requires an access token.</p>
    <p class="git-ssh-status" role="status">Loading keys…</p>
    <div class="git-ssh-key-list"></div>
    <button type="button" class="credential-btn primary" data-ssh-key-add disabled>Add key</button>
    <form class="git-ssh-key-form" hidden>
      <h3></h3>
      ${credentialFieldHTML({label:"Key name", name:'name', type:'text', placeholder:"For example, GitLab or Gitea", hint:null})}
      ${credentialFieldHTML({label:"SSH host", name:'host', type:'text', placeholder:"gitlab.com or git.example.org:2222", hint:"The default port is 22."})}
      ${credentialFieldHTML({label:"SSH private key", name:'privateKey', multiline:true, placeholder:"Paste the complete OpenSSH or PEM private key", hint:"Add the public key to your hosting account and grant repository access. Pushing requires write access."})}
      <footer class="git-ssh-form-actions">
        <button type="button" class="credential-btn secondary" data-ssh-key-cancel>Cancel</button>
        <button type="submit" class="credential-btn primary">Save key</button>
      </footer>
    </form>`;

  const list = dialog.querySelector('.git-ssh-key-list');
  const status = dialog.querySelector('.git-ssh-status');
  const add = dialog.querySelector('[data-ssh-key-add]');
  const form = dialog.querySelector('form');
  const name = form.elements.namedItem('name');
  const host = form.elements.namedItem('host');
  const privateKey = form.elements.namedItem('privateKey');
  name.maxLength = 80;
  host.maxLength = 2048;
  name.required = host.required = true;

  function setStatus(message = '', error = false) {
    status.textContent = message;
    status.classList.toggle('is-error', error);
    status.hidden = !message;
  }

  function renderList() {
    list.innerHTML = keys.map(key => {
      const id = escapeHTML(key.id);
      return `<div class="git-ssh-key-row">
        <div class="git-ssh-key-summary"><b>${escapeHTML(key.name)}</b><small><code>${escapeHTML(key.host)}</code></small></div>
        ${deleting === key.id
          ? `<span>Delete this key?</span><button type="button" class="credential-btn ghost" data-ssh-key-keep>Cancel</button><button type="button" class="credential-btn danger-solid" data-ssh-key-remove="${id}">Confirm delete</button>`
          : `<button type="button" class="credential-btn ghost" data-ssh-key-edit="${id}">Edit</button><button type="button" class="credential-btn ghost" data-ssh-key-delete="${id}">Delete</button>`}
      </div>`;
    }).join('');
  }

  function openForm(key, prefill) {
    editing = key;
    deleting = '';
    renderList();
    form.reset();
    form.hidden = false;
    add.hidden = true;
    form.querySelector('h3').textContent = key ? "Edit key" : "Add key";
    name.value = key?.name || prefill?.host || '';
    host.value = key?.host || prefill?.host || '';
    host.readOnly = !!key;
    privateKey.required = !key;
    privateKey.placeholder = key ? "Leave blank to keep the current private key" : "Paste the complete OpenSSH or PEM private key";
    (prefill ? privateKey : name).focus();
  }

  function closeForm() {
    form.reset();
    form.hidden = true;
    add.hidden = false;
    editing = null;
    add.focus();
  }

  async function request(method, body, id) {
    if (busy) return;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    const save = form.querySelector('button[type="submit"]');
    save.disabled = true;
    setStatus(method === 'PUT' ? "Saving…" : "Deleting…");
    try {
      keys = await api(id ? `${endpoint}/${encodeURIComponent(id)}` : endpoint, {
        method, silent:true, ...(body ? {body:JSON.stringify(body)} : {}),
      });
      gitSSHKeyCache = {userId:user.id, keys, pending:null};
      storeCredentialUser({...credentialUser(), id:user.id, gitSshKeyConfigured:keys.length > 0});
      renderCredentialGitGroup();
      notifyCredentialsChanged();
      refreshGitSSHWarnings();
      deleting = '';
      renderList();
      if (method === 'PUT') closeForm();
      setStatus(method === 'PUT' ? "Key saved" : "Key deleted");
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      busy = false;
      save.disabled = false;
      dialog.removeAttribute('aria-busy');
    }
  }

  dialog.onclick = event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    const action = button.dataset;
    if ('sshKeyClose' in action) return dialog.close();
    if ('sshKeyCancel' in action) return closeForm();
    if ('sshKeyAdd' in action) return openForm(null, null);
    if (action.sshKeyEdit) return openForm(keys.find(key => key.id === action.sshKeyEdit), null);
    if (action.sshKeyRemove) return request('DELETE', null, action.sshKeyRemove);
    if (action.sshKeyDelete || 'sshKeyKeep' in action) {
      deleting = action.sshKeyDelete || '';
      renderList();
      const confirmation = list.querySelector('[data-ssh-key-remove]');
      (confirmation || add).focus();
    }
  };
  form.onsubmit = event => {
    event.preventDefault();
    return request('PUT', {id:editing?.id, name:name.value, host:host.value, privateKey:privateKey.value});
  };
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.metaKey || event.ctrlKey) event.stopPropagation();
  });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    form.reset();
    dialog.remove();
    (opener?.isConnected ? opener : $('#credentialPanel [data-credential-add-menu="platform"]'))?.focus({preventScroll:true});
  });
  document.body.append(dialog);
  dialog.showModal();
  hydrateCredentialIcons(dialog);
  loadGitSSHKeys(true).then(items => {
    if (!dialog.open) return;
    keys = items;
    add.disabled = false;
    setStatus(keys.length ? '' : "No Git SSH keys configured yet");
    renderList();
    if (repository) {
      const existing = keys.find(key => globalThis.OrqestraGitSSHHost(key.host) === repository.host);
      openForm(existing || null, repository);
    } else {
      const selected = keys.find(key => key.id === options.id);
      if (selected || options.add) openForm(selected || null, null);
    }
  }).catch(error => setStatus(error.message, true));
}
