// Both the SOP editor / run modal and the conversation composer use the same selection UI.
window.editKnowledgeRefs = async function editKnowledgeRefs(project, refs, save) {
  const getRefId = r => String(r?.connectorId || r?.mcpServerId || '').trim();
  const parseSourceDisplay = (rawName, rawId) => {
    const text = String(rawName || rawId || '').trim();
    const m = text.match(/^\[([^\]]+)\]\s*(.+)$/);
    if (m) return { name: m[2].trim(), space: m[1].trim() };
    return { name: text, space: '' };
  };

  const dialog = document.createElement('dialog');
  dialog.className = 'knowledge-ref-dialog';

  const head = document.createElement('div');
  head.className = 'kr-head';
  const title = document.createElement('h3');
  title.textContent = "Link my knowledge";
  const lead = document.createElement('p');
  lead.className = 'kr-lead';
  lead.textContent = "Choose which personal knowledge connectors this conversation, node, or run can search in read-only mode.";
  const sublead = document.createElement('p');
  sublead.className = 'kr-sublead';
  sublead.textContent = "Only your enabled connectors are shown; credentials stay encrypted on the server, never enter the sandbox, and only read-only tools are allowed.";
  head.append(title, lead, sublead);

  const list = document.createElement('div');
  list.className = 'kr-list';

  const status = document.createElement('p');
  status.className = 'kr-status';
  status.setAttribute('role', 'status');

  const footer = document.createElement('div');
  footer.className = 'knowledge-ref-footer';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'button ghost';
  cancel.textContent = "Cancel";
  cancel.onclick = () => dialog.close();
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'button primary';
  apply.textContent = "Save";
  apply.disabled = true;
  footer.append(cancel, apply);

  dialog.append(head, list, status, footer);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();

  const readers = [];
  const load = async path => {
    const sep = project ? (path.includes('?') ? '&' : '?') + 'projectId=' + encodeURIComponent(project) : '';
    const response = await fetch(path + sep);
    if (!response.ok) throw new Error("Failed to load knowledge bases");
    return response.json();
  };

  const refreshApplyState = () => {
    let valid = true;
    for (const read of readers) {
      const state = read(true);
      if (state && state.error) {
        valid = false;
        break;
      }
    }
    apply.disabled = !valid;
  };

  try {
    status.textContent = "Loading your knowledge connectors…";
    const rawOptions = await load('/api/knowledge/reference-options');
    const options = Array.isArray(rawOptions) ? [...rawOptions] : [];
    for (const ref of (refs || [])) {
      const rid = getRefId(ref);
      if (rid && !options.some(s => s.id === rid)) {
        options.push({ id: rid, name: rid + ' (expired or unauthorized)', missing: true });
      }
    }

    for (const s of options) {
      const card = document.createElement('div');
      card.className = 'kr-service';

      const srvHead = document.createElement('label');
      srvHead.className = 'kr-service-head';
      const srvTitle = document.createElement('span');
      srvTitle.className = 'kr-service-title';
      const enabled = document.createElement('input');
      enabled.type = 'checkbox';
      const previous = (refs || []).find(r => getRefId(r) === s.id);
      enabled.checked = !!previous;
      srvTitle.dataset.i18nData = '';
      srvTitle.append(enabled, document.createTextNode(s.name || s.id));
      const srvId = document.createElement('span');
      srvId.className = 'kr-service-id';
      srvId.textContent = s.typeName ? `${s.typeName} · ${s.id}` : s.id;
      srvHead.append(srvTitle, srvId);
      card.append(srvHead);

      const body = document.createElement('div');
      body.className = 'kr-service-body';

      const scopeField = document.createElement('div');
      scopeField.className = 'kr-field';
      const scopeLabel = document.createElement('span');
      scopeLabel.className = 'kr-label';
      scopeLabel.textContent = "Search scope";
      const mode = document.createElement('select');
      mode.className = 'kr-control';
      mode.add(new Option("All readable sources in this connector", 'all'));
      mode.add(new Option("Selected sub-sources only", 'allowlist'));
      mode.value = (previous?.mode === 'allowlist' || previous?.sources?.length) ? 'allowlist' : 'all';
      scopeField.append(scopeLabel, mode);

      const allowField = document.createElement('div');
      allowField.className = 'kr-field';
      const allowLabelRow = document.createElement('div');
      allowLabelRow.className = 'kr-label-row';
      const allowLabel = document.createElement('span');
      allowLabel.className = 'kr-label';
      allowLabel.textContent = "Select sub-sources";
      const allowCount = document.createElement('span');
      allowCount.className = 'kr-count';
      allowLabelRow.append(allowLabel, allowCount);

      const choices = document.createElement('div');
      choices.className = 'kr-sources';

      const adv = document.createElement('details');
      adv.className = 'kr-advanced';
      const advSum = document.createElement('summary');
      advSum.textContent = "Advanced: edit or inspect source IDs";
      const sourcesInput = document.createElement('input');
      sourcesInput.className = 'kr-control';
      sourcesInput.placeholder = "Source IDs, comma-separated";
      sourcesInput.dataset.i18nData = '';
      sourcesInput.setAttribute('aria-label', `Allowed source IDs for ${s.name || s.id}`);
      sourcesInput.value = (previous?.sources || []).join(', ');
      adv.append(advSum, sourcesInput);

      allowField.append(allowLabelRow, choices, adv);

      const canScope = s.scoped !== false || !!(previous?.sources?.length);
      if (canScope) body.append(scopeField, allowField);
      card.append(body);
      list.append(card);

      const selectedSet = () => new Set(
        sourcesInput.value.split(/[,\uff0c]/).map(x => x.trim()).filter(Boolean)
      );

      const syncChoiceUI = () => {
        const ids = selectedSet();
        choices.querySelectorAll('.kr-source-row').forEach(row => {
          const cb = row.querySelector('input[type="checkbox"]');
          const on = ids.has(row.dataset.sourceId);
          if (cb) cb.checked = on;
          row.classList.toggle('selected', on);
        });
        if (mode.value === 'allowlist') {
          if (ids.size === 0) {
            allowCount.textContent = "Select at least one sub-source";
            allowCount.className = 'kr-count warn';
          } else {
            allowCount.textContent = `${ids.size} ${ids.size === 1 ? 'sub-source' : 'sub-sources'} selected`;
            allowCount.className = 'kr-count ok';
          }
        } else {
          allowCount.textContent = '';
          allowCount.className = 'kr-count';
        }
        refreshApplyState();
      };

      let loaded = false;
      const update = async () => {
        body.hidden = !enabled.checked || !canScope;
        mode.disabled = !enabled.checked;
        const showAllow = enabled.checked && canScope && mode.value === 'allowlist';
        allowField.hidden = !showAllow;

        if (showAllow && !loaded && !s.missing) {
          loaded = true;
          choices.innerHTML = '<div class="kr-source-row"><span class="kr-source-meta">Loading sub-sources…</span></div>';
          try {
            const response = await fetch(`/api/knowledge/connectors/${encodeURIComponent(s.id)}/sources`);
            if (!response.ok) throw new Error("Failed to load sub-sources");
            const available = await response.json();
            const items = Array.isArray(available) ? available : [];
            choices.innerHTML = '';
            if (!items.length) {
              choices.innerHTML = '<div class="kr-source-row"><span class="kr-source-meta">This connector did not return any sub-sources. Select “All readable sources in this connector” instead.</span></div>';
            }
            for (const source of items) {
              const info = parseSourceDisplay(source.name, source.id);
              const row = document.createElement('label');
              row.className = 'kr-source-row';
              row.dataset.sourceId = source.id;
              const cb = document.createElement('input');
              cb.type = 'checkbox';
              const box = document.createElement('span');
              box.className = 'kr-source-info';
              const nm = document.createElement('span');
              nm.className = 'kr-source-name';
              nm.dataset.i18nData = '';
              nm.textContent = info.name;
              const meta = document.createElement('span');
              meta.className = 'kr-source-meta';
              meta.dataset.i18nData = '';
              meta.textContent = info.space ? `Space: ${info.space}` : source.id;
              box.append(nm, meta);
              row.append(cb, box);

              cb.addEventListener('change', () => {
                const ids = selectedSet();
                if (cb.checked) ids.add(source.id);
                else ids.delete(source.id);
                sourcesInput.value = [...ids].join(', ');
                syncChoiceUI();
              });
              choices.append(row);
            }
          } catch (e) {
            loaded = false;
            choices.innerHTML = '';
            const errRow = document.createElement('div');
            errRow.className = 'kr-source-row';
            const errMeta = document.createElement('span');
            errMeta.className = 'kr-source-meta';
            errMeta.textContent = e?.message || "Failed to load sub-sources";
            errRow.append(errMeta);
            choices.append(errRow);
          }
        }
        syncChoiceUI();
      };

      sourcesInput.addEventListener('input', syncChoiceUI);
      enabled.addEventListener('change', update);
      mode.addEventListener('change', update);
      update();

      readers.push(silent => {
        if (!enabled.checked) return null;
        if (s.missing) {
          if (silent) return { error: "Remove expired connectors" };
          throw new Error("Remove expired connector: " + s.name);
        }
        const selected = mode.value === 'allowlist' ? [...selectedSet()] : [];
        if (mode.value === 'allowlist' && !selected.length) {
          if (silent) return { error: "Select at least one sub-source" };
          throw new Error(`Select at least one sub-source for “${s.name || s.id}”`);
        }
        return { connectorId: s.id, mode: mode.value, sources: selected };
      });
    }

    if (options.length) {
      status.textContent = '';
    } else {
      status.textContent = "You have no personal knowledge connectors yet.";
      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'button ghost small kr-goto-kb';
      goBtn.textContent = "Go to \"My Knowledge\" to add a connector";
      goBtn.onclick = () => {
        dialog.close();
        if (typeof window.switchView === 'function') {
          window.switchView('knowledge');
        } else if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'agentflow-chat-open-view', view: 'knowledge' }, window.location.origin);
        } else {
          window.location.assign('/#knowledge');
        }
      };
      list.append(goBtn);
    }
    refreshApplyState();

    apply.onclick = async () => {
      apply.disabled = true;
      status.className = 'kr-status';
      status.textContent = "Validating and saving…";
      try {
        const nextRefs = readers.map(read => read(false)).filter(Boolean);
        const sep = project ? '?projectId=' + encodeURIComponent(project) : '';
        const response = await fetch('/api/knowledge/reference-check' + sep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ knowledgeRefs: nextRefs }),
        });
        if (!response.ok) {
          const errPayload = await response.json().catch(() => ({}));
          throw new Error(errPayload.error || "Reference validation failed");
        }
        await save(nextRefs);
        dialog.close();
      } catch (e) {
        status.className = 'kr-status error';
        status.textContent = e.message;
        refreshApplyState();
      }
    };
  } catch (e) {
    status.className = 'kr-status error';
    status.textContent = e.message;
  }
};
