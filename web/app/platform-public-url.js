const platformPublicURLEndpoint = '/api/platform/public-url';

// Platform management -> Public URL. This URL is embedded in outbound links sent
// by the platform: IM account binding links, write confirmation links, and run
// detail links in notifications. Without it, the bot can only reply that it
// cannot generate a binding link.
//
// "Use the address I opened" reads the browser's own location.origin rather than
// reading or trusting the server Host header: this value is embedded into
// single-use tokenized binding links, so a spoofable value would be a phishing vector.
function platformPublicURLHTML() {
  return `
    <section class="platform-admin-main-card" id="platformPublicURLCard">
      <div class="platform-admin-head">
        <div class="platform-admin-head-meta">
          <h2>${'Platform public address'}</h2>
          <p>${'The address users open this platform on. It goes into the links the platform sends elsewhere: chat account binding, write confirmation, and the run detail link in notifications.'}</p>
        </div>
      </div>
      <div class="platform-admin-row" data-public-url-current>
        <div class="platform-admin-info" data-i18n-skip></div>
      </div>
      <form class="platform-shared-key-form" autocomplete="off">
        <label class="platform-field">
          <span>${'Public address'}</span>
          <input name="value" type="url" placeholder="https://orqestra.example.com" maxlength="512" spellcheck="false" autocapitalize="off" required>
          <small class="platform-field-hint">${'Host and port only, e.g. https://orqestra.example.com or http://203.0.113.10:8090. It must be reachable from the phone that opens the chat link.'}</small>
        </label>
        <div class="platform-shared-key-actions">
          <button type="button" class="button ghost" data-public-url-fill>${'Use the address I opened'}</button>
          <button type="button" class="button ghost danger" data-public-url-clear hidden>${'Clear'}</button>
          <button type="submit" class="button primary">${'Save'}</button>
        </div>
      </form>
    </section>`;
}

async function loadPlatformPublicURL(host) {
  const card = host.querySelector('#platformPublicURLCard');
  if (!card) return;
  const form = card.querySelector('form');
  const field = form.elements.namedItem('value');
  const current = card.querySelector('[data-public-url-current] .platform-admin-info');
  const fill = card.querySelector('[data-public-url-fill]');
  const clear = card.querySelector('[data-public-url-clear]');
  const save = form.querySelector('button[type="submit"]');
  let busy = false;

  function sourceBadge(view) {
    if (view.source === 'settings') return `<span class="platform-source-badge source-default">${'Platform setting'}</span>`;
    if (view.source === 'env') return `<span class="platform-source-badge source-env">${'Environment'}</span>`;
    return `<span class="platform-source-badge source-builtin">${'Not configured'}</span>`;
  }

  function render(view) {
    const lines = [`<strong>${view.value ? escapeHTML(view.value) : 'Not configured: chat binding and confirmation links cannot be built'}</strong>`, sourceBadge(view)];
    // The page setting takes precedence over the environment variable, so explain what is overridden to avoid confusion.
    if (view.source === 'settings' && view.envValue && view.envValue !== view.value) {
      lines.push(`<small>${'AGENTFLOW_PUBLIC_URL is currently'} <code>${escapeHTML(view.envValue)}</code>${', overridden by this setting.'}</small>`);
    }
    if (view.source === 'env') {
      lines.push(`<small>${'From the deployment environment; saving here overrides it.'}</small>`);
    }
    if (view.warning) lines.push(`<small class="bot-record-error">${escapeHTML(view.warning)}</small>`);
    if (view.updatedBy) lines.push(`<small>${'Last changed by'}: ${escapeHTML(view.updatedBy)}${view.updatedAt ? ` · ${escapeHTML(new Date(view.updatedAt).toLocaleString())}` : ''}</small>`);
    current.innerHTML = lines.join('');
    field.value = view.stored || '';
    field.placeholder = view.envValue || 'https://orqestra.example.com';
    clear.hidden = !view.stored;
  }

  async function change(action) {
    if (busy) return;
    busy = true;
    [save, clear, fill].forEach(button => { button.disabled = true; });
    try {
      render(await action());
    } catch (error) {
      toast(error.message, 'err');
    } finally {
      [save, clear, fill].forEach(button => { button.disabled = false; });
      busy = false;
    }
  }

  fill.onclick = () => { field.value = location.origin; field.focus(); };
  form.onsubmit = event => {
    event.preventDefault();
    change(async () => {
      const view = await api(platformPublicURLEndpoint, {method: 'PUT', body: JSON.stringify({value: field.value.trim()})});
      toast(view.warning || 'Public address saved', view.warning ? 'err' : 'ok');
      return view;
    });
  };
  clear.onclick = async () => {
    if (busy || !await afConfirm({
      title: 'Clear public address',
      message: 'Clearing the setting uses the deployment environment address. If it is unset, the platform cannot generate chat binding or confirmation links.',
      confirmText: 'Clear',
      danger: true,
    }) || !card.isConnected || clear.hidden) return;
    return change(async () => {
      const view = await api(platformPublicURLEndpoint, {method: 'DELETE'});
      toast(view.source === 'env'
        ? 'Cleared. The environment address now applies'
        : 'Cleared. No public address is configured', 'ok');
      return view;
    });
  };

  try {
    render(await api(platformPublicURLEndpoint, {silent: true}));
  } catch (error) {
    current.innerHTML = `<small class="bot-record-error">${escapeHTML(error.message)}</small>`;
  }
}
