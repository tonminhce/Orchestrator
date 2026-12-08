const GIT_HTTP_PLATFORMS = [['github', 'GitHub / GitHub Enterprise'], ['gitlab', 'GitLab'], ['other', "Other platform"]];

function gitHTTPDefaultUsername(platform) {
  return platform === 'gitlab' ? 'oauth2' : 'x-access-token';
}

function openGitHTTPCredentials(options = {}) {
  const user = state.currentUser;
  if (!user?.id || user.isGuest) return;

  const previous = $('#gitHTTPCredentialDialog');
  if (previous?.open) return;
  const opener = document.activeElement;
  const endpoint = `/api/users/${encodeURIComponent(user.id)}/git-http-credentials`;
  let creds = [];
  let instances = [];
  let editing = null;
  let deleting = '';
  let busy = false;
  let repoCheckOpener = null;

  const dialog = document.createElement('dialog');
  dialog.id = 'gitHTTPCredentialDialog';
  dialog.className = 'git-ssh-dialog git-http-dialog';
  dialog.setAttribute('aria-labelledby', 'gitHTTPCredentialTitle');
  dialog.innerHTML = `
    <header class="git-ssh-dialog-head">
      <h2 id="gitHTTPCredentialTitle">Git Access Tokens (by Host)</h2>
      <button type="button" class="credential-btn ghost icon" data-http-cred-close aria-label="Close">${credentialGlyph('close', 16)}</button>
    </header>
    <p class="git-ssh-description">Tokens match by protocol, host, and port. The platform and workspace use the credentials of the current round's assignee or speaker.</p>
    <p class="git-ssh-status" role="status">Loading credentials…</p>
    <div class="git-ssh-key-list"></div>
    <button type="button" class="credential-btn primary" data-http-cred-add disabled>Add token</button>
    <form class="git-ssh-key-form" hidden>
      <h3></h3>
      <label class="credential-field" data-git-https-instance hidden>
        <span>${'Git instance'}</span>
        <div class="credential-input is-plain">
          <select name="instance" class="git-http-select"></select>
        </div>
      </label>
      ${credentialFieldHTML({label:"Git host", name:'host', type:'text', placeholder:"github.com or gitlab.example.org:8443", hint:"For a manual entry, enter the HTTPS host. HTTP instances are authorized by a platform admin."})}
      <label class="credential-field">
        <span>Platform</span>
        <div class="credential-input is-plain">
          <select name="platform" class="git-http-select" aria-label="Platform" aria-describedby="gitHTTPCredentialPlatformHint">
            ${GIT_HTTP_PLATFORMS.map(([value, label]) => `<option value="${value}">${escapeHTML(label)}</option>`).join('')}
          </select>
        </div>
        <small id="gitHTTPCredentialPlatformHint">GitHub and GitLab support gh / glab authentication and PR/MR merge status sync. Agents can also create PR/MRs on other platforms; check merge status on the hosting platform.</small>
      </label>
      ${credentialFieldHTML({label:"Name", name:'name', type:'text', placeholder:"For example, Company GitLab", hint:null})}
      ${credentialFieldHTML({label:"Personal access token", name:'token', placeholder:"Paste a personal access token", hint:"Not shown again after saving; leave blank when editing to keep the current token."})}
      ${credentialFieldHTML({label:"Git username (optional)", name:'username', type:'text', placeholder:'x-access-token', hint:"Fill this in when the Git server requires a username."})}
      <footer class="git-ssh-form-actions">
        <button type="button" class="credential-btn secondary" data-http-cred-cancel>Cancel</button>
        <button type="submit" class="credential-btn primary">Save token</button>
      </footer>
    </form>
    <form class="git-ssh-key-form" data-http-repo-check hidden>
      <h3>${'Check repository access'}</h3>
      ${credentialFieldHTML({label:'HTTP clone URL', name:'repoUrl', type:'url'})}
      <footer class="git-ssh-form-actions">
        <button type="button" class="credential-btn secondary" data-http-repo-check-cancel>${'Cancel'}</button>
        <button type="submit" class="credential-btn primary">${'Check'}</button>
      </footer>
    </form>`;

  const list = dialog.querySelector('.git-ssh-key-list');
  const status = dialog.querySelector('.git-ssh-status');
  const add = dialog.querySelector('[data-http-cred-add]');
  const form = dialog.querySelector('form');
  const repoCheck = dialog.querySelector('[data-http-repo-check]');
  const repoURL = repoCheck.elements.repoUrl;
  repoURL.required = true;
  const field = key => form.elements.namedItem(key);
  const [instance, host, platform, name, username, token] = ['instance', 'host', 'platform', 'name', 'username', 'token'].map(field);
  const instanceField = instance.closest('.credential-field');
  const manualFields = [host, platform, name, username].map(input => input.closest('.credential-field'));
  const submit = form.querySelector('button[type="submit"]');
  host.maxLength = 267;
  name.maxLength = 80;
  username.maxLength = 128;
  token.maxLength = 4096;
  host.required = true;

  function setStatus(message = '', error = false) {
    status.textContent = message;
    status.classList.toggle('is-error', error);
    status.hidden = !message;
  }

  function credentialSummary(cred) {
    const platformLabel = (GIT_HTTP_PLATFORMS.find(([value]) => value === cred.platform) || [, cred.platform])[1];
    const tags = [platformLabel, cred.managed ? "Managed by the platform" : ''].filter(Boolean);
    return `<div class="git-ssh-key-summary"><b>${escapeHTML(cred.name)}</b><small><code>${escapeHTML(cred.host)}</code> · ${tags.map(escapeHTML).join(' · ')}</small></div>`;
  }

  function renderList() {
    list.innerHTML = creds.map(cred => {
      const id = escapeHTML(cred.id);
      const verify = cred.host.startsWith('http://')
        ? `<button type="button" class="credential-btn ghost" data-http-cred-verify="${id}">${'Check repository access'}</button>`
        : cred.platform !== 'other' || cred.managed ? `<button type="button" class="credential-btn ghost" data-http-cred-verify="${id}">Verify token</button>` : '';
      const actions = cred.managed
        ? verify
        : deleting === cred.id
          ? `<span>Delete this token?</span><button type="button" class="credential-btn ghost" data-http-cred-keep>Cancel</button><button type="button" class="credential-btn danger-solid" data-http-cred-remove="${id}">Confirm delete</button>`
          : `${verify}<button type="button" class="credential-btn ghost" data-http-cred-edit="${id}">Edit</button><button type="button" class="credential-btn ghost" data-http-cred-delete="${id}">Delete</button>`;
      return `<div class="git-ssh-key-row">${credentialSummary(cred)}${actions}</div>`;
    }).join('');
  }

  function openForm(cred) {
    closeRepoCheck(false);
    editing = cred;
    deleting = '';
    renderList();
    form.reset();
    form.hidden = false;
    add.hidden = true;
    form.querySelector('h3').textContent = cred ? "Edit token" : "Add token";
    const choices = cred ? [] : instances.filter(item =>
      (!options.platform || item.platform === options.platform) && !creds.some(saved => saved.host === item.host));
    instanceField.hidden = !choices.length;
    instance.innerHTML = choices.length ? `
      <option value="" disabled selected>${'Select an instance'}</option>
      ${choices.map(item => `<option value="${escapeHTML(item.host)}">${escapeHTML(item.host)}</option>`).join('')}
      <option value="@manual">${'Enter an HTTPS host'}</option>` : '';
    updateInstanceFields();
    host.value = cred?.host || '';
    host.readOnly = !!cred;
    platform.value = cred?.platform || options.platform || 'github';
    name.value = cred?.name || '';
    name.placeholder = "For example, Company GitLab";
    username.value = cred?.username || '';
    username.placeholder = gitHTTPDefaultUsername(platform.value);
    token.required = !cred;
    token.placeholder = cred ? "Leave blank to keep the current token" : "Paste a personal access token";
    (cred ? name : instanceField.hidden ? host : instance).focus();
  }

  function updateInstanceFields() {
    const manual = instanceField.hidden || instance.value === '@manual';
    manualFields.forEach(label => { label.hidden = !manual; });
    if (!manual && instance.value.startsWith('http://')) username.closest('.credential-field').hidden = false;
    host.required = manual;
    instance.required = !instanceField.hidden;
    submit.disabled = busy || (!manual && !instance.value);
  }

  function closeForm() {
    form.reset();
    form.hidden = true;
    add.hidden = false;
    editing = null;
    add.focus();
  }

  function setBusy(on) {
    busy = on;
    dialog.toggleAttribute('aria-busy', on);
    updateInstanceFields();
  }

  async function request(method, body, id) {
    if (busy) return;
    closeRepoCheck(false);
    setBusy(true);
    setStatus(method === 'PUT' ? "Saving…" : "Deleting…");
    try {
      creds = await api(id ? `${endpoint}/${encodeURIComponent(id)}` : endpoint, {
        method, silent:true, ...(body ? {body:JSON.stringify(body)} : {}),
      });
      storeCredentialUser({...credentialUser(), id:user.id, gitHttpCredentialsConfigured:creds.length > 0, gitHubCredentialConfigured:creds.some(credential=>credential.host==='github.com')});
      renderCredentialGitGroup();
      notifyCredentialsChanged();
      deleting = '';
      renderList();
      if (method === 'PUT') closeForm();
      setStatus(method === 'PUT' ? "Token saved" : "Token deleted");
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      setBusy(false);
    }
  }

  function closeRepoCheck(restoreFocus = true) {
    repoCheck.hidden = true;
    repoCheck.reset();
    repoCheck.onsubmit = null;
    if (restoreFocus) repoCheckOpener?.focus({preventScroll:true});
    repoCheckOpener = null;
  }

  function openRepoCheck(cred, button) {
    repoCheckOpener = button;
    repoCheck.reset();
    repoURL.placeholder = `${cred.host}/team/repo.git`;
    repoCheck.hidden = false;
    repoURL.focus();
    repoCheck.onsubmit = event => {
      event.preventDefault();
      const repoUrl = repoURL.value.trim();
      if (busy || !repoUrl) return;
      closeRepoCheck();
      return verify(cred, repoUrl);
    };
  }

  async function verify(cred, repoUrl) {
    if (busy) return;
    const body = repoUrl ? JSON.stringify({repoUrl}) : undefined;
    setBusy(true);
    setStatus("Verifying…");
    try {
      const result = await api(`${endpoint}/${encodeURIComponent(cred.id)}/verify`, {method:'POST', silent:true, ...(body ? {body} : {})});
      if (result?.repositoryReadable) setStatus('Repository is readable');
      else if (result?.valid) setStatus(result.login ? `Token valid, account ${result.login}` : "Token valid");
      else setStatus(result?.error || "Token verification failed", true);
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      setBusy(false);
    }
  }

  dialog.onclick = event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    const action = button.dataset;
    if ('httpCredClose' in action) return dialog.close();
    if ('httpCredCancel' in action) return closeForm();
    if ('httpRepoCheckCancel' in action) return closeRepoCheck();
    if ('httpCredAdd' in action) return openForm(null);
    if (action.httpCredVerify) {
      const cred = creds.find(item => item.id === action.httpCredVerify);
      if (cred?.host.startsWith('http://')) return openRepoCheck(cred, button);
      closeRepoCheck(false);
      if (cred) return verify(cred);
    }
    if (action.httpCredEdit) return openForm(creds.find(cred => cred.id === action.httpCredEdit));
    if (action.httpCredRemove) return request('DELETE', null, action.httpCredRemove);
    if (action.httpCredDelete || 'httpCredKeep' in action) {
      closeRepoCheck(false);
      deleting = action.httpCredDelete || '';
      renderList();
      (list.querySelector('[data-http-cred-remove]') || add).focus();
    }
  };
  host.addEventListener('change', () => {
    if (editing) return;
    const scope = globalThis.OrqestraGitHTTPSHost(host.value);
    if (scope === 'github.com') platform.value = 'github';
    else if (/(^|\.)gitlab\./.test(scope)) platform.value = 'gitlab';
    username.placeholder = gitHTTPDefaultUsername(platform.value);
    name.placeholder = scope || "For example, Company GitLab";
  });
  platform.addEventListener('change', () => { username.placeholder = gitHTTPDefaultUsername(platform.value); });
  instance.addEventListener('change', updateInstanceFields);
  form.onsubmit = event => {
    event.preventDefault();
    if (submit.disabled) return;
    const selected = instanceField.hidden ? null : instances.find(item => item.host === instance.value);
    const body = selected ? {
      host:selected.host, platform:selected.platform, name:selected.host.slice(0, 80), token:token.value,
      ...(selected.host.startsWith('http://') && username.value.trim() ? {username:username.value.trim()} : {}),
    } : {
      host:host.value, platform:platform.value, name:name.value.trim() || globalThis.OrqestraGitHTTPSHost(host.value),
      username:username.value.trim() || (editing ? '' : gitHTTPDefaultUsername(platform.value)),
      token:token.value,
    };
    if (editing) body.id = editing.id;
    return request('PUT', body);
  };
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.metaKey || event.ctrlKey) event.stopPropagation();
  });
  dialog.addEventListener('cancel', event => {
    if (busy || !repoCheck.hidden) event.preventDefault();
    if (!busy && !repoCheck.hidden) closeRepoCheck();
  });
  dialog.addEventListener('close', () => {
    form.reset();
    dialog.remove();
    (opener?.isConnected ? opener : $('#credentialPanel [data-credential-add-menu="platform"]'))?.focus({preventScroll:true});
  });
  document.body.append(dialog);
  dialog.showModal();
  hydrateCredentialIcons(dialog);
  Promise.all([
    api(endpoint, {silent:true}),
    api('/api/git-https-hosts', {silent:true}).catch(() => []),
    api('/api/git-http-hosts', {silent:true}).catch(() => []),
  ]).then(([items, secureChoices, plainChoices]) => {
    if (!dialog.open) return;
    creds = Array.isArray(items) ? items : [];
    instances = [secureChoices, plainChoices].flatMap(choices => Array.isArray(choices) ? choices : []);
    add.disabled = false;
    setStatus(creds.length ? '' : "No Git access tokens configured yet");
    renderList();
    const selected = creds.find(cred => cred.id === options.id);
    if (selected && !selected.managed) openForm(selected);
    else if (options.add) openForm(null);
  }).catch(error => setStatus(error.message, true));
}
