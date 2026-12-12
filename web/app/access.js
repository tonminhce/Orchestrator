// Access keys: create and revoke access keys, and copy the universal MCP connection prompt.
function accessMcpAgentPrompt(base,token){
  const endpoint = `${base}/mcp`;
  const rawToken = String(token || '').trim();
  const hasToken = !!rawToken && rawToken !== '<YOUR_PERSONAL_TOKEN>' && rawToken !== '<API_TOKEN>';
  const tokenValue = hasToken ? rawToken : '<API_TOKEN>';
  if(hasToken){
    return `Connect your current CLI/client to the Orqestra platform MCP server (Streamable HTTP, suggested server name: orqestra) and verify the connection.\n\nConnection details:\n- ENDPOINT: ${endpoint}\n- API_TOKEN: ${tokenValue}\n- Header: Authorization: Bearer ${tokenValue}\n\nRequirements:\n1. Add or update this server in your user-level MCP configuration using your client's native method, preserving existing MCP servers and never writing credentials into project repositories.\n2. The endpoint and access key above are ready to use; do not ask for them again or leave placeholders.\n3. Verify the connection (for example via tools/list or your client's MCP check) and mask the key in your final reply.`;
  }
  return `Connect your current CLI/client to the Orqestra platform MCP server (Streamable HTTP, suggested server name: orqestra) and verify the connection.\n\nConnection details:\n- ENDPOINT: ${endpoint}\n- API_TOKEN: <API_TOKEN>\n- Header: Authorization: Bearer <API_TOKEN>\n\nRequirements:\n1. Add or update this server in your user-level MCP configuration using your client's native method, preserving existing MCP servers and never writing credentials into project repositories.\n2. API_TOKEN is currently a placeholder; ask me for a real access key (from Orqestra Settings -> Access keys) before writing the config, and never save the placeholder literally.\n3. Verify the connection (for example via tools/list or your client's MCP check) and mask the key in your final reply.`;
}
// Publicly displayed fixed endpoint: prefer APP_DOMAIN injected by deployment to avoid hardcoding a fixed domain.
function getPublicBaseURL(){
  const configured = (typeof window !== 'undefined' && (window.__AGENTFLOW_APP_DOMAIN__ || window.__AGENTFLOW_PUBLIC_BASE_URL__))
    || (typeof state !== 'undefined' && state?.appDomain ? state.appDomain : '');
  return accessPublicBaseURL(configured, typeof window !== 'undefined' ? window.location : null);
}
// Connection snippets carry a Bearer Token: an explicit scheme in config takes precedence, otherwise follow the current page;
// URLs generated on HTTPS pages are not downgraded to http://. Only keep http when config explicitly specifies http://
// with a non-443 port, because rewriting an HTTP-only port to https:// would point to a port without TLS.
function accessPublicBaseURL(configured, page){
  const secure = page?.protocol === 'https:';
  const fallback = (secure ? 'https:' : 'http:') + '//' + (page?.host || 'orqestra.example.com');
  const raw = String(configured || '').trim();
  if(!raw) return fallback;
  const explicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  let url;
  try{ url = new URL(explicitScheme ? raw : (secure ? 'https://' : 'http://') + raw) }catch(_){ return fallback }
  if(!['http:','https:'].includes(url.protocol) || !url.host) return fallback;
  const explicitHTTPPort = explicitScheme && url.protocol === 'http:' && url.port && url.port !== '443';
  if(secure && !explicitHTTPPort) url.protocol = 'https:';
  return url.protocol + '//' + url.host + url.pathname.replace(/\/+$/, '');
}
function accessViewActive(){return !!$('#guideView')?.classList.contains('active')}
let credentialFocusRequest=0;
function cancelCredentialFocus(){credentialFocusRequest++}
function gotoCredential(name,sshRemote){
  const request=++credentialFocusRequest;
  if(!Object.hasOwn(CREDENTIAL_FIELDS,name)&&!credentialKind(name)?.agentCli){switchView('settings');return}
  if(name==='gitSshKey')return openGitSSHKeys(sshRemote);
  if(name==='gitHttpCredentials')return openGitHTTPCredentials();
  switchView('settings');
  const requestedRoute=settingsRouteTransition;
  const focusAfter=performance.now()+150;
  const focusCredential=()=>{
    const transition=settingsRouteTransition;
    if(request!==credentialFocusRequest||(transition&&transition!==requestedRoute))return;
    if(transition&&transition.target!=='settings')return;
    if(activeViewName()!=='settings'){
      // The outgoing workspace drawer closes before settings is mounted.
      // A different route cancels this request instead of stealing focus later.
      if(transition===requestedRoute&&transition?.phase==='closing')requestAnimationFrame(focusCredential);
      return;
    }
    if(performance.now()<focusAfter){requestAnimationFrame(focusCredential);return}
    const panel=document.querySelector('#personalSettingsContent #credentialPanel'),row=panel?.querySelector(`[data-credential-row="${name}"]`);
    if(!panel?.getClientRects().length)return;
    if(name==='executors'){
      const group=panel.querySelector('[data-credential-group="model"]');
      if(matchMedia('(max-width:1000px)').matches)setSettingsSidebarExpanded(false);
      group?.scrollIntoView({block:'nearest',behavior:'instant'});
      const select=group?.querySelector('[data-credential-add-menu]');
      if(select)window.HuiSelect?.enhance(select)?.open();
      return;
    }
    // Missing credentials open the wizard on its fill-in step; configured ones expand in place.
    if(row?.classList.contains('is-configured'))revealCredentialRow(name);
    else openCredentialWizard(name);
  };
  requestAnimationFrame(focusCredential);
}
// Personal credential fields and the errors they cause. Keep the rules in
// sync with chatbot/src/credentials.js.
const CREDENTIAL_FIELDS={executors:"Executor",codeBuddyApiKey:'CodeBuddy API Key',codexApiKey:'Codex API Key',claudeCodeApiKey:'Claude Code API Key',gitToken:'GitHub Git Token',gitSshKey:"Git SSH keys",gitHttpCredentials:"Git access tokens"};
const CREDENTIAL_RULES=[
  ['executors',/configure at least one CLI credential|select an executor with personal credentials configured/i],
  ['codexApiKey',/Codex[^\n]{0,64}(?:API Key|\b40[13]\b)|\b40[13]\b[^\n]{0,64}Codex/i],
  ['claudeCodeApiKey',/Claude Code[^\n]{0,16}API Key/i],
  ['codeBuddyApiKey',/CodeBuddy[^\n]{0,20}(API Key|Key|credential)/i],
  ['gitSshKey',/Git SSH (?:key|private key)/i],
  ['gitToken',/Git Token|could not read Username|Authentication failed|HTTP Basic: Access denied|terminal prompts disabled|requested URL returned error: 40[13]/i],
];
function credentialHint(text){
  const message=String(text||'');
  if(!message)return null;
  const rule=CREDENTIAL_RULES.find(([,re])=>re.test(message));
  const owner=/\bOwner\b|account owner/i.test(message);
  if(rule)return {field:rule[0],label:CREDENTIAL_FIELDS[rule[0]],owner};
  const cli=CREDENTIAL_KINDS.find(kind=>kind.agentCli&&new RegExp(`\\b${kind.name}[^\\n]{0,20}API Key`,'i').test(message));
  return cli?{field:cli.key,label:cli.short,owner}:null;
}
function credentialActionHTML(text){
  const hint=credentialHint(text);
  if(!hint)return '';
  return `<div class="credential-action"><button type="button" class="button ghost small" data-goto-credential="${hint.field}">Configure ${escapeHTML(hint.label)} →</button>${hint.owner?'<small>Must be configured by the owner in Personal settings</small>':''}</div>`;
}
document.addEventListener('click',e=>{
  const button=e.target.closest?.('[data-goto-credential]');
  if(button)gotoCredential(button.dataset.gotoCredential);
});
// renderAll() repaints every page, so only the active Access keys page may fetch
// the token list; Bearer sessions get 401 there and would poison the state.
function renderGuide(openCreate=false){if($('#accessBody')&&accessViewActive())renderAccessTokens(openCreate)}
// loadAccessTokens always settles accessTokensStatus, and only repaints when the
// user is still on Access keys, so a slow or failing request can never leave the
// loading placeholder on top of another page.
async function loadAccessTokens(){
  state.accessTokensStatus='loading';state.accessTokensError='';
  try{
    const list=await api('/api/auth/tokens',{silent:true});
    state.accessTokens=Array.isArray(list)?list:[];
    state.accessTokensStatus='ready';
  }catch(e){
    state.accessTokens=[];state.accessTokensStatus='error';state.accessTokensError=e.message||"Failed to load";
  }
  if(accessViewActive())renderAccessTokens();
}
const accessRevealedSecrets=new Map();
function resetAccessViewDraft(){accessRevealedSecrets.clear()}
function isAccessTokenSelectable(t){
  return !!(t && (t.retrievable || (state.revealedToken && t.id === state.revealedTokenId) || accessRevealedSecrets.has(t.id)));
}
async function resolveAccessTokenSecret(id){
  if(!id)return '';
  if(state.revealedToken && id === state.revealedTokenId){
    accessRevealedSecrets.set(id, state.revealedToken);
    return state.revealedToken;
  }
  if(accessRevealedSecrets.has(id))return accessRevealedSecrets.get(id);
  const ownerId = state.currentUser?.id;
  const res = await api(`/api/auth/tokens/${encodeURIComponent(id)}/reveal`, {method:'POST', silent:true});
  const plain = String(res?.token || '').trim();
  if(!plain)throw new Error('Could not retrieve the access key');
  if(accessViewActive() && state.currentUser?.id === ownerId){
    accessRevealedSecrets.set(id, plain);
  }
  return plain;
}
async function copyMcpPromptForToken(base, tokenId, button){
  const direct = (tokenId && (accessRevealedSecrets.get(tokenId) || (tokenId === state.revealedTokenId ? state.revealedToken : '')))
    || (!tokenId && state.revealedToken) || '';
  const okMsg = 'Prompt copied. Paste it into your AI CLI chat and send it.';
  if(direct){
    return copyText(accessMcpAgentPrompt(base, direct), okMsg);
  }
  if(!tokenId){
    return copyText(
      accessMcpAgentPrompt(base, ''),
      'Prompt template copied. Replace <API_TOKEN> with your access key before sending.'
    );
  }
  if(button) button.disabled = true;
  try{
    if(typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function' && window.isSecureContext){
      let revealErr = null;
      const textBlobPromise = resolveAccessTokenSecret(tokenId).then(
        secret => new Blob([accessMcpAgentPrompt(base, secret)], {type:'text/plain'}),
        err => { revealErr = err; throw err; }
      );
      try{
        await navigator.clipboard.write([new ClipboardItem({'text/plain': textBlobPromise})]);
        toast(okMsg);
        return;
      }catch(clipErr){
        if(revealErr) throw revealErr;
        const secret = await resolveAccessTokenSecret(tokenId);
        return copyText(accessMcpAgentPrompt(base, secret), okMsg);
      }
    }
    const secret = await resolveAccessTokenSecret(tokenId);
    return copyText(accessMcpAgentPrompt(base, secret), okMsg);
  }catch(err){
    toast(err.message || 'Failed to load access key', 'err');
  }finally{
    if(button && button.isConnected) button.disabled = false;
  }
}
function accessTokenSetupHTML({base,token,activeTokens,selectableTokens,selectedId}){
  const endpoint = `${base}/mcp`;
  const revealed = !!token;
  const hasSelected = !!(selectedId && selectableTokens.some(t => t.id === selectedId)) || revealed;
  const badge = revealed
    ? `<div class="token-created">${huiIcon('check')}Access key created</div>`
    : `<div class="token-setup-badge">${huiIcon('connector')}Universal MCP connection</div>`;
  const note = revealed
    ? ''
    : selectableTokens.length > 0
      ? `<p class="token-setup-note">Select an existing access key on the right to copy a ready-to-use setup prompt without manually filling in or editing placeholders.</p>`
      : activeTokens.length > 0
        ? `<p class="token-setup-note">Only legacy keys exist right now (created without retrievable plaintext). Create a new key below to select it directly, or copy the template containing the API_TOKEN placeholder first.</p>`
        : `<p class="token-setup-note">No usable access keys yet. Create an access key below to select it and copy a complete prompt, or copy the template with the API_TOKEN placeholder first.</p>`;
  const keySelector = activeTokens.length > 0
    ? `<label class="token-select-field">
        <span>Select access key</span>
        <select class="select" data-mcp-token-select>
          ${selectableTokens.length === 0 ? `<option value="" selected disabled>${escapeHTML('No selectable keys yet (create one below)')}</option>` : ''}
          ${activeTokens.map(t => {
            const canPick = isAccessTokenSelectable(t);
            const isSelected = canPick && t.id === selectedId;
            const meta = canPick
              ? `${t.prefix}••••`
              : `${t.prefix}•••• · legacy`;
            return `<option value="${escapeHTML(t.id)}" data-i18n-skip data-option-icon="key" data-meta="${escapeHTML(meta)}"${isSelected ? ' selected' : ''}${canPick ? '' : ' disabled'}>${escapeHTML(t.name)} (${escapeHTML(t.prefix)}••••)</option>`;
          }).join('')}
        </select>
      </label>`
    : '';
  const footer = revealed
    ? `<div class="token-reveal-footer">
      <details class="token-key-info">
        <summary>
          ${huiIcon('key')}<span>View or copy access key</span>${huiIcon('chevron-down','token-key-chevron')}
          <small>Shown only once</small>
        </summary>
        <div class="token-key-controls">
          <code>${escapeHTML(token)}</code>
          <button type="button" class="button ghost small" data-copy-revealed>Copy key only</button>
          <p>Use this key when manually configuring MCP or calling the REST API.</p>
        </div>
      </details>
      <button type="button" class="button ghost small" data-close-revealed>Hide key</button>
    </div>`
    : '';
  return `<section class="token-reveal${revealed ? ' is-revealed' : ''}${hasSelected ? ' has-token' : ''}" data-revealed="${revealed ? '1' : '0'}" aria-labelledby="token-setup-title">
    <div class="token-setup-layout">
      <div class="token-setup-intro">
        ${badge}
        <h2 id="token-setup-title" tabindex="-1">Connect to Orqestra platform MCP</h2>
        <p>Once connected, you can query projects, requirements, and run progress in any AI CLI or client chat regardless of client type.</p>
        <div class="token-endpoint-box">
          <div class="token-endpoint-head">
            <span>MCP endpoint</span>
            <span class="token-endpoint-proto">Streamable HTTP</span>
          </div>
          <div class="token-endpoint-row">
            <code>${escapeHTML(endpoint)}</code>
            <button type="button" class="button ghost small" data-copy-endpoint aria-label="Copy endpoint">${huiIcon('copy')}<span>Copy endpoint</span></button>
          </div>
        </div>
        ${note}
      </div>
      <div class="token-setup-action">
        <div class="token-connection" aria-hidden="true">
          <span class="token-connection-mark"><img src="/favicon.svg?v=2" width="28" height="28" alt=""></span>
          <span class="token-connection-link">${huiIcon('connector')}</span>
          <span class="token-connection-mark token-connection-cli">${huiIcon('terminal')}</span>
        </div>
        <div class="token-paste" aria-live="polite">
          <h3 id="token-paste-title">Configure in AI CLI</h3>
          <p id="token-paste-hint"></p>
        </div>
        ${keySelector}
        <button type="button" class="button ${revealed ? 'primary' : 'hui-btn-soft'}" data-copy-mcp-prompt>${huiIcon('copy')}Copy MCP setup prompt</button>
        <p class="token-copy-note" id="token-copy-note"></p>
      </div>
    </div>
    ${footer}
  </section>`;
}
function bindAccessTokenSetup(panel,base,token,selectedId){
  const endpoint = `${base}/mcp`;
  const copyPrompt = panel.querySelector('[data-copy-mcp-prompt]');
  const copyEndpoint = panel.querySelector('[data-copy-endpoint]');
  const tokenSelect = panel.querySelector('[data-mcp-token-select]');
  const hint = panel.querySelector('#token-paste-hint');
  const copyNote = panel.querySelector('#token-copy-note');
  function currentTokenId(){
    if(tokenSelect) return tokenSelect.value || '';
    return selectedId || '';
  }
  function syncPromptState(){
    const activeId = currentTokenId();
    const hasToken = !!activeId || !!token;
    panel.classList.toggle('has-token', hasToken);
    hint.textContent = hasToken
      ? 'Paste the prompt into your AI CLI chat and send it. The CLI will configure and verify the connection on its own.'
      : 'Create and select an access key below to copy a ready-to-use prompt, or copy the template with a placeholder first.';
    copyNote.innerHTML = hasToken
      ? `${huiIcon('lock')}${escapeHTML('Includes endpoint and the selected access key')}`
      : `${huiIcon('key')}${escapeHTML('Includes endpoint; provide your access key before sending')}`;
    window.AgentFlowHarnessIcons?.hydrate(copyNote);
    copyPrompt.onclick = () => copyMcpPromptForToken(base, activeId, copyPrompt);
  }
  syncPromptState();
  if(copyEndpoint){
    copyEndpoint.onclick = () => copyText(endpoint, 'MCP endpoint copied');
  }
  if(tokenSelect){
    tokenSelect.addEventListener('change', () => {
      state.selectedMcpTokenId = tokenSelect.value || '';
      syncPromptState();
      if(state.selectedMcpTokenId){
        resolveAccessTokenSecret(state.selectedMcpTokenId).catch(() => {});
      }
    });
  }
  const copyRaw = panel.querySelector('[data-copy-revealed]');
  if(copyRaw) copyRaw.onclick = () => copyText(token,"Access key copied");
  const closeRevealed = panel.querySelector('[data-close-revealed]');
  if(closeRevealed) closeRevealed.onclick = () => {
    state.revealedToken = '';
    state.revealedTokenId = '';
    renderAccessTokens();
    $('#accessTokenForm input')?.focus();
  };
  return { syncPromptState, tokenSelect };
}
function renderAccessTokens(openCreate=false){
  const body=$('#accessBody'),user=state.currentUser,isGuest=!user||user.isGuest;
  if(isGuest){
    state.revealedToken='';state.revealedTokenId='';state.selectedMcpTokenId='';resetAccessViewDraft();
    body.innerHTML=`<div class="access-card access-tokens"><div class="token-empty"><b>Please sign in first</b><p>Access keys must be bound to a signed-in user.</p><button type="button" class="button primary" data-access-login>Sign in to request</button></div></div>`;
    body.querySelector('[data-access-login]').onclick=()=>{if(state.loginUrl)location.href=state.loginUrl};
    return;
  }
  if(state.accessTokensStatus==='idle'){loadAccessTokens()}
  if(state.accessTokensStatus==='loading'){body.innerHTML='<div class="access-card access-tokens"><div class="token-empty">Loading access keys…</div></div>';return}
  if(state.accessTokensStatus==='error'){
    body.innerHTML=`<div class="access-card access-tokens"><div class="token-empty"><b>Failed to load access keys</b><p>${escapeHTML(state.accessTokensError)}</p><div style="display:flex;gap:8px;justify-content:center"><button type="button" class="button primary small" data-retry-tokens>Retry</button><button type="button" class="button ghost small" data-access-login>Sign in again</button></div></div></div>`;
    body.querySelector('[data-retry-tokens]').onclick=()=>{state.accessTokensStatus='idle';renderAccessTokens()};
    body.querySelector('[data-access-login]').onclick=()=>{if(state.loginUrl)location.href=state.loginUrl};
    return;
  }
  const prevForm = body.querySelector('#accessTokenForm');
  const draftName = prevForm?.elements?.name?.value || '';
  const draftDays = prevForm?.elements?.expiresInDays?.value || '';
  const prevReveal = body.querySelector('.token-reveal');
  const reveal = state.revealedToken || '';
  const sameRevealMode = prevReveal && prevReveal.dataset.revealed === (reveal ? '1' : '0');
  const keyInfoOpen = sameRevealMode && !!prevReveal.querySelector('.token-key-info')?.open;
  const createMoreOpen = !!body.querySelector('.token-create-more')?.open;
  const activeElement = document.activeElement;
  const restoreFocusSelector = activeElement && body.contains(activeElement)
    ? (activeElement.matches('[data-mcp-token-select]') ? '[data-mcp-token-select]' : activeElement.closest('#accessTokenForm') && activeElement.name === 'name' ? '#accessTokenForm [name="name"]' : '')
    : '';
  const base = getPublicBaseURL();
  const now = Date.now();
  const tokens = (Array.isArray(state.accessTokens) ? state.accessTokens : []).filter(t => !t.revokedAt);
  const activeTokens = tokens.filter(t => !t.expiresAt || Date.parse(t.expiresAt) > now);
  const selectableTokens = activeTokens.filter(isAccessTokenSelectable);
  let selectedId = state.selectedMcpTokenId || '';
  if(!selectableTokens.some(t => t.id === selectedId)){
    selectedId = (state.revealedTokenId && selectableTokens.some(t => t.id === state.revealedTokenId))
      ? state.revealedTokenId
      : (selectableTokens[0]?.id || '');
  }
  state.selectedMcpTokenId = selectedId;
  const rows = tokens.map(t => {
    const expired = t.expiresAt && Date.parse(t.expiresAt) <= now;
    const expiry = t.expiresAt ? `Expires ${new Date(t.expiresAt).toLocaleDateString()}` : "Does not expire";
    const canCopyRow = !expired && isAccessTokenSelectable(t);
    return `<div class="token-row${expired ? ' revoked' : ''}">
      <span class="token-row-icon">${huiIcon('key')}</span>
      <div class="token-row-main"><b>${escapeHTML(t.name)}</b><code>${escapeHTML(t.prefix)}••••••••</code></div>
      <div class="token-meta">Created ${relativeTime(t.createdAt)} · ${t.lastUsedAt ? `Last used ${relativeTime(t.lastUsedAt)}` : "Never used"} · ${expired ? "Expired" : expiry}</div>
      ${expired ? '' : `<div class="token-row-actions">
        ${canCopyRow ? `<button type="button" class="button ghost small" data-copy-token-prompt="${escapeHTML(t.id)}">${huiIcon('copy')}<span>Copy prompt</span></button>` : ''}
        <button type="button" class="button danger-outline small" data-revoke-token="${escapeHTML(t.id)}">Revoke</button>
      </div>`}
    </div>`;
  }).join('');
  const activeCount = activeTokens.length;
  const setupCard = accessTokenSetupHTML({base, token: reveal, activeTokens, selectableTokens, selectedId});
  const form = `<form id="accessTokenForm" class="token-create-form">
    <label>Key name<input class="input" name="name" required maxlength="128" placeholder="e.g. My AI CLI"></label>
    <label>Expiration<select class="select" name="expiresInDays">
      <option value="30">${'30 days'}</option><option value="90" selected>${'90 days'}</option>
      <option value="180">${'180 days'}</option><option value="365">${'365 days'}</option>
    </select></label>
    <button type="submit" class="button ${reveal ? 'ghost' : 'primary'}">Create access key</button>
  </form>`;
  body.innerHTML = `${setupCard}
    <section class="token-manager" aria-labelledby="token-list-title">
      ${reveal ? '' : form}
      <div class="token-list-heading">
        <h2 id="token-list-title">My access keys</h2>
        <span>${activeCount} active</span>
      </div>
      <div class="token-list">${rows || '<div class="token-empty">No access keys yet. Create one to connect to the REST API and MCP.</div>'}</div>
      ${reveal ? `<details class="token-create-more"><summary class="button ghost small">${huiIcon('plus')}Create new key</summary>${form}</details>` : ''}
    </section>`;
  const nextForm = body.querySelector('#accessTokenForm');
  if(nextForm){
    if(draftName) nextForm.elements.name.value = draftName;
    if(draftDays && [...nextForm.elements.expiresInDays.options].some(o => o.value === draftDays)) nextForm.elements.expiresInDays.value = draftDays;
  }
  if(keyInfoOpen){
    const info = body.querySelector('.token-key-info');
    if(info) info.open = true;
  }
  if(createMoreOpen){
    const more = body.querySelector('.token-create-more');
    if(more) more.open = true;
  }
  const setupBinding = bindAccessTokenSetup(body.querySelector('.token-reveal'), base, reveal, selectedId);
  body.querySelector('#accessTokenForm')?.addEventListener('submit',createPersonalToken);
  body.querySelectorAll('[data-copy-token-prompt]').forEach(b=>b.onclick=()=>{
    const id=b.dataset.copyTokenPrompt;
    state.selectedMcpTokenId=id;
    if(setupBinding?.tokenSelect && [...setupBinding.tokenSelect.options].some(o=>o.value===id&&!o.disabled)){
      setupBinding.tokenSelect.value=id;
      setupBinding.syncPromptState();
    }
    copyMcpPromptForToken(base,id,b);
  });
  body.querySelectorAll('[data-revoke-token]').forEach(b=>b.onclick=()=>revokePersonalToken(b.dataset.revokeToken));
  window.AgentFlowHarnessIcons?.hydrate(body);
  if(restoreFocusSelector){
    body.querySelector(restoreFocusSelector)?.focus?.({preventScroll:true});
  }
}
async function createPersonalToken(e){
  e.preventDefault();const form=e.currentTarget;
  const submit=form.querySelector('button[type="submit"]');
  if(submit)submit.disabled=true;
  try{
    const result = await api('/api/auth/tokens',{method:'POST',body:JSON.stringify({name:form.elements.name.value.trim(),expiresInDays:Number(form.elements.expiresInDays.value)})});
    form.elements.name.value='';
    const createdId = result.metadata?.id || '';
    if(createdId && result.token){
      accessRevealedSecrets.set(createdId, result.token);
      state.selectedMcpTokenId = createdId;
    }
    state.revealedToken = result.token;
    state.revealedTokenId = createdId;
    await loadAccessTokens();
    if(accessViewActive()) $('#token-setup-title')?.focus();
    toast("Access key created",'ok');
  }catch(err){toast(err.message,'err')}
  finally{if(submit&&submit.isConnected)submit.disabled=false}
}
async function revokePersonalToken(id){
  if(!(await afConfirm({title:'Revoke access key',message:'API and MCP clients using this access key will stop working immediately. Revoke it?',danger:true,confirmText:'Revoke'})))return;
  try{
    await api(`/api/auth/tokens/${encodeURIComponent(id)}`,{method:'DELETE'});
    accessRevealedSecrets.delete(id);
    if(id && id === state.revealedTokenId){
      state.revealedToken = '';
      state.revealedTokenId = '';
    }
    if(id && id === state.selectedMcpTokenId){
      state.selectedMcpTokenId = '';
    }
    await loadAccessTokens();
    toast("Access key revoked",'ok');
  }catch(err){toast(err.message,'err')}
}


let commandMatches=[],commandSelectedIndex=0;
async function commandInProject(projectId,action){
  if(projectId){
    const project=(state.data.projects||[]).find(p=>p.id===projectId);
    if(!project||project.restricted)return toast('This project is unavailable','warn');
    if(projectId!==state.projectFilter&&!await selectProject(projectId))return;
  }
  return action();
}
function openCommandIssue(issue){
  return commandInProject(issue.projectId,async()=>{
    if(state.currentView!=='issues')await switchView('issues');
    await openIssueDetail(issue.id);
  });
}
function commandCatalog(){
  const pages=[['collaboration',"AI workspace","Chat with AI, assign tasks and follow progress"],['issues',"Requirements","Check progress, trigger or retry"],['approvals',"Needs review","Approve or send back stuck requirements"],['mission',"Mission Control","Live factory fleet, bottlenecks, holdout catch rate & token budget"],['observability',"Usage","Usage analytics · Tokens & quality"],['settings',"Personal settings","Account, models and execution credentials"],['projects',"Project configuration","Projects, members & repos"],['bots',"Channels","WeCom, Feishu and DingTalk bot channels"],['sops',"Templates","Requirement delivery & issue fixes"],['runs',"Runs","View step logs and artifacts"],['aiSchedules',"Scheduled task","Scheduled prompts, LOOP triggers and shared tasks"],['agents',"Roles","Manage Roles and capability assets"],['evolution',"RSI Workbench","Diagnose issues, run records and fix proposals"],['mcp',"Capability assets · MCP","Add a project or personal MCP"],['rules',"Capability assets · Rules","Behavior and execution constraints for this project"],['skills',"Capability assets · Skills","Skills and attachments for this project"],['runners',"Runners","Run tasks on your own computer or a CVM"],['sandboxes',"Sandboxes","Isolation, Dockerfile and environment variables"],['guide',"Access keys","Create and revoke access keys"]].map(([view,title,meta])=>({kind:"Pages",title,meta,workflowShortcut:view==='sops',action:()=>switchView(view)}));
  const projects=new Map((state.data.projects||[]).map(project=>[project.id,project]));
  const projectName=id=>projects.get(id)?.name||(id?'Shared source project':'Platform');
  const currentOnly=$('#commandScopeFilter')?.value==='project'&&!!state.projectFilter;
  const ownProject=id=>currentOnly?id===state.projectFilter:!id||Boolean(projects.has(id)&&!projects.get(id).restricted);
  const issues=(state.data.issues||[]).filter(i=>ownProject(i.projectId)).map(i=>({kind:"Requirements",title:i.title,id:i.id,key:issueKeyFor(i,projects.get(i.projectId)),project:projectName(i.projectId),meta:issueStatusText(i),match:q=>issueMatchesQuery(i,projects.get(i.projectId),q),action:()=>openCommandIssue(i)}));
  const runs=sopRuns(state.data.runs).filter(r=>ownProject(runProjectId(r))).map(r=>({kind:"Runs",title:runIssueTitle(r),id:r.id,key:r.id,project:projectName(runProjectId(r)),meta:`${runDisplayStatus(r)} · ${r.workflowSnapshot?.name||r.workflowId}`,action:()=>commandInProject(runProjectId(r),()=>openRunFromId(r.id,{forceRuns:true}))}));
  const sops=(state.data.workflows||[])
    .filter(w=>catalogGeneric(w)||ownProject(w.projectId)||w.status!=='archived'&&catalogShared(w.projectId,w.shared))
    .map(w=>{
      const builtIn=catalogGeneric(w);
      const source=builtIn?'Built-in template':w.sourceProjectName||projectName(w.projectId);
      const status=w.status==='archived'?"Archived":w.status==='published'?"Published":"Draft";
      return {kind:'LOOP',title:w.name,id:w.id,key:w.id,project:source,meta:status,aliases:['sop','sops','loop','loops',"Flows","Templates",w.description,...(w.tags||[])],action:()=>{
        if(builtIn)return openGenericTemplateModal(w.id);
        const project=!currentOnly&&!w.shared?w.projectId:'';
        return commandInProject(project,()=>openSOPDesigner(w.id));
      }};
    });
  const agents=(state.data.agents||[]).filter(a=>ownProject(a.projectId)||catalogShared(a.projectId,a.shared)).map(a=>({kind:'Agent',title:a.name,id:a.id,key:a.id,project:projectName(a.projectId),meta:a.description,action:()=>commandInProject(a.shared?'':a.projectId,async()=>{await switchView('agents');if(activeViewName()==='agents')openAgentWizard(a)})}));
  const actions=[
    {kind:"Actions",title:"New LOOP",meta:"Create LOOP draft",workflowShortcut:true,action:openSOPWizard},
    {kind:"Actions",title:"Search conversations",meta:"Find conversations you can access by title, project, or message",action:openNativeChatSearch}
  ];
  return [...actions,...pages,...issues,...runs,...sops,...agents];
}
let commandOpener,commandLoad;
function loadCommandScope(){
  if(commandLoad)return;
  commandLoad=refreshIssues().finally(()=>{commandLoad=null;if(!$('#commandPalette').hidden)renderCommandResults(true)});
}
function openCommandPalette(){
  if(!state.data)return;
  const host=$('#commandPalette');
  if(host.hidden)commandOpener=document.activeElement;
  host.hidden=false;
  $('#commandSearch').value='';
  if(!state.issueSnapshotReady)loadCommandScope();
  renderCommandResults();
  requestAnimationFrame(()=>{if(!host.hidden)$('#commandSearch').focus()});
}
function closeCommandPalette(){$('#commandPalette').hidden=true;commandOpener?.focus?.({preventScroll:true})}
function moveCommandSelection(delta){
  if(!commandMatches.length)return;
  commandSelectedIndex=(commandSelectedIndex+delta+commandMatches.length)%commandMatches.length;
  highlightCommandSelection();
}
function highlightCommandSelection(){
  $$('#commandResults [data-command-index]').forEach((el,i)=>{
    el.classList.toggle('selected',i===commandSelectedIndex);
    if(i===commandSelectedIndex)el.scrollIntoView({block:'nearest'});
  });
}
function renderCommandResults(keepSelection=false){
  const previous=keepSelection===true?commandMatches[commandSelectedIndex]:null;
  const q=$('#commandSearch').value.normalize('NFKC').trim().toLocaleLowerCase();
  const project=(state.data.projects||[]).find(p=>p.id===state.projectFilter);
  const scope=$('#commandScope');
  const scopeFilter=$('#commandScopeFilter');
  if(scopeFilter){scopeFilter.querySelector('[value="project"]').disabled=!project;if(!project)scopeFilter.value='all'}
  if(scope)scope.textContent=scopeFilter?.value==='project'&&project
    ? `${project.name||project.id} · Includes shared workflows and built-in templates`
    : 'All accessible projects · Includes shared workflows and built-in templates';
  const catalog=commandCatalog();
  const workflowQuery=/^(?:sops?|loops?|flows?)$/.test(q);
  const matched=catalog.filter(x=>{
    if(workflowQuery&&(x.kind==='LOOP'||x.workflowShortcut))return true;
    if(!q||x.match?.(q))return true;
    const searchable=[x.kind,x.title,x.key,x.id,x.project,x.meta,window.lfTranslate?.(x.title),...(x.aliases||[])].filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase();
    return searchable.includes(q)||Boolean(x.aliases&&q.split(/\s+/).every(term=>searchable.includes(term)));
  });
  const workflows=workflowQuery?matched.filter(x=>x.kind==='LOOP'):[];
  const results=workflowQuery?[...workflows,...matched.filter(x=>x.kind!=='LOOP').slice(0,12)]:matched.slice(0,12);
  const labels={Actions:'Actions',Pages:'Pages',Requirements:'Requirements',Runs:'Runs',LOOP:'LOOP workflows',Agent:'Roles'};
  const groups=new Map();
  for(const item of results){
    if(!groups.has(item.kind))groups.set(item.kind,[]);
    groups.get(item.kind).push(item);
  }
  commandMatches=[...groups.values()].flat();
  commandSelectedIndex=previous?Math.max(0,commandMatches.findIndex(x=>x.kind===previous.kind&&x.id===previous.id&&x.title===previous.title)):0;
  let index=0;
  const buttons=[...groups.entries()].map(([kind,items])=>`<h3 class="command-group" data-i18n-skip>${labels[kind]||kind}</h3>`+items.map(x=>{
    const i=index++;
    return `<button data-command-index="${i}" type="button" class="${i===commandSelectedIndex?'selected':''}"><span class="command-kind">${escapeHTML(x.kind)}</span><span><b${x.id?' data-i18n-data':''}>${escapeHTML(x.title)}</b><small>${[x.key,x.project,x.meta].filter(Boolean).map((value,at)=>`<span${x.id&&at<2?' data-i18n-skip':''}>${escapeHTML(value)}</span>`).join(' · ')}</small></span><em aria-hidden="true">↵</em></button>`;
  }).join('')).join('');
  const status=commandLoad
    ?`<p class="command-result-status" role="status" data-i18n-skip>${'Loading requirements and runs in this scope…'}</p>`
    :state.issueSnapshotError&&!state.issueSnapshotReady
      ?`<div class="command-result-status"><span role="status" data-i18n-skip>${'Could not load requirements and runs'}</span><button class="button ghost small" type="button" data-command-retry>Retry</button></div>`
      :'';
  const noWorkflow=workflowQuery&&!workflows.length?`<p class="command-result-status" data-i18n-skip>${'There are no workflows in this scope.'}</p>`:'';
  const empty=buttons||status?'':'<div class="command-empty"><b>No matching results</b><span>Try a different title, ID, or page name</span></div>';
  $('#commandResults').innerHTML=noWorkflow+buttons+status+empty;
  const retry=$('[data-command-retry]');
  if(retry)retry.onclick=()=>{loadCommandScope();renderCommandResults()};
}
function executeCommand(index){const item=commandMatches[index];if(!item)return;closeCommandPalette();item.action()}
