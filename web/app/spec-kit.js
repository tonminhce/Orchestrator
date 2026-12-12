(() => {
  'use strict';

  const MODEL_STORAGE_KEY = 'agentflow.specKitModel';
  const specKitCache = new Map();
  const modelCatalogCache = new Map(); // projectId -> { loading, error, engines, models, preferences }

  function appState() {
    return typeof state !== 'undefined' ? state : window.state;
  }

  function skEsc(v) {
    if (typeof escapeHTML === 'function') return escapeHTML(String(v ?? ''));
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function skIcon(name, size = 14) {
    return `<svg class="agent-icon harness-icon" data-icon="${skEsc(name)}" width="${size}" height="${size}" aria-hidden="true" focusable="false"></svg>`;
  }

  function readSavedModel() {
    try {
      return (
        localStorage.getItem(MODEL_STORAGE_KEY) ||
        localStorage.getItem('agentflow.orchestratorModel') ||
        localStorage.getItem('agentflow.assistantModel') ||
        ''
      );
    } catch {
      return '';
    }
  }

  function saveModelChoice(id) {
    try {
      if (id) localStorage.setItem(MODEL_STORAGE_KEY, id);
    } catch {}
  }

  function countTaskCheckboxes(md) {
    const lines = String(md || '').split('\n');
    let total = 0;
    let done = 0;
    for (const line of lines) {
      if (/^\s*[-*]\s+\[[xX ]\]/.test(line)) {
        total++;
        if (/^\s*[-*]\s+\[[xX]\]/.test(line)) done++;
      }
    }
    return { done, total };
  }

  function statusBadgeHTML(status) {
    const s = String(status || 'draft').toLowerCase();
    if (s === 'signed_off') {
      return '<span class="hui-badge" data-size="sm" data-tone="success"><span class="hui-lamp"></span><span class="hui-badge-label">Signed off</span></span>';
    }
    if (s === 'in_review') {
      return '<span class="hui-badge" data-size="sm" data-tone="warn"><span class="hui-lamp"></span><span class="hui-badge-label">In review</span></span>';
    }
    return '<span class="hui-badge" data-size="sm" data-tone="neutral"><span class="hui-lamp is-hollow"></span><span class="hui-badge-label">Draft</span></span>';
  }

  function cloneDraft(sk) {
    return {
      phase: sk?.phase || 'specify',
      status: sk?.status || 'draft',
      autonomyMode: sk?.autonomyMode || 'show',
      diffBudgetFiles: Number(sk?.diffBudgetFiles) || 15,
      diffBudgetLoc: Number(sk?.diffBudgetLoc) || 500,
      specMd: sk?.specMd || '',
      clarifications: Array.isArray(sk?.clarifications) ? sk.clarifications.map(c => ({ ...c })) : [],
      planMd: sk?.planMd || '',
      tasksMd: sk?.tasksMd || '',
    };
  }

  function getEntry(issueId) {
    return specKitCache.get(issueId) || null;
  }

  function selectableModelsFromCatalog(cat) {
    if (!cat) return [];
    const engines = Array.isArray(cat.engines) ? cat.engines : [];
    const models = Array.isArray(cat.models) ? cat.models : [];
    const configuredMap = new Map();
    for (const eng of engines) {
      if (eng?.configured && !eng?.serverMissing) {
        configuredMap.set(eng.id, eng);
      } else if (eng?.configured && eng?.executionTarget?.pool === 'runner') {
        configuredMap.set(eng.id, eng);
      }
    }
    const out = [];
    for (const m of models) {
      if (!m?.id) continue;
      const engId = m.engine || (m.id.includes(':') ? m.id.split(':')[0] : 'codebuddy');
      const eng = configuredMap.get(engId);
      if (!eng) continue;
      out.push({
        id: m.id,
        name: m.name || m.id,
        engineId: engId,
        engineName: eng.name || engId,
        executionTarget: eng.executionTarget || null,
        executionMachine: eng.executionMachine || '',
      });
    }
    return out;
  }

  function resolveSelectedModel(entry, catalog) {
    const list = selectableModelsFromCatalog(catalog);
    if (!list.length) return null;
    if (entry.selectedModel) {
      const exact = list.find(m => m.id === entry.selectedModel);
      if (exact) return exact;
    }
    const saved = readSavedModel();
    if (saved) {
      const hit = list.find(m => m.id === saved);
      if (hit) {
        entry.selectedModel = hit.id;
        return hit;
      }
    }
    const prefEng = catalog?.preferences?.executor;
    const prefMod = catalog?.preferences?.model;
    if (prefEng && prefMod) {
      const hit = list.find(m => m.id === prefMod || m.id === `${prefEng}:${prefMod}`);
      if (hit) {
        entry.selectedModel = hit.id;
        return hit;
      }
    }
    entry.selectedModel = list[0].id;
    return list[0];
  }

  async function loadModelCatalog(projectId, issue, host, { force = false } = {}) {
    if (!projectId) return;
    const prev = modelCatalogCache.get(projectId);
    if (prev && !force && !prev.error) return;
    modelCatalogCache.set(projectId, { loading: true, error: '', engines: [], models: [] });
    try {
      const q = new URLSearchParams({ surface: 'sop-designer', projectId });
      if (force) q.set('refresh', '1');
      const data = await api(`/api/assistant/models?${q.toString()}`, { silent: true });
      modelCatalogCache.set(projectId, { loading: false, error: '', ...(data || {}) });
    } catch (e) {
      // Fallback to general /api/assistant/models if sop-designer scope check declines
      try {
        const data = await api('/api/assistant/models', { silent: true });
        modelCatalogCache.set(projectId, { loading: false, error: '', ...(data || {}) });
      } catch (e2) {
        modelCatalogCache.set(projectId, { loading: false, error: e2.message || e.message || 'Could not load AI models', engines: [], models: [] });
      }
    }
    if (host && appState()?.issueDetailTab === 'speckit' && appState()?.issueDetailData?.issue?.id === issue.id) {
      paintSpecKit(issue, host);
    }
  }

  async function fetchSpecKit(issue, host, { silent = false } = {}) {
    if (!issue?.id) return;
    const prev = getEntry(issue.id);
    if (!prev && host) {
      host.innerHTML = '<div class="detail-empty">Loading Spec Kit workspace…</div>';
    }
    void loadModelCatalog(issue.projectId, issue, host);
    try {
      const res = await api(`/api/issues/${encodeURIComponent(issue.id)}/spec-kit`, { silent: true });
      const sk = res?.specKit || {};
      const entry = {
        issueId: issue.id,
        data: res,
        draft: cloneDraft(sk),
        activeStep: prev?.activeStep || (sk.status === 'signed_off' ? 'implement' : (sk.phase || 'specify')),
        dirty: false,
        aiOpen: prev?.aiOpen ?? true,
        aiScope: prev?.aiScope || 'auto', // auto (= current phase or all)
        aiDraftText: prev?.aiDraftText || '',
        aiBusy: prev?.aiBusy || false,
        aiStatus: prev?.aiStatus || '',
        aiStreamPreview: prev?.aiStreamPreview || '',
        aiAbort: prev?.aiAbort || null,
        selectedModel: prev?.selectedModel || readSavedModel(),
      };
      specKitCache.set(issue.id, entry);
      if (host && appState()?.issueDetailTab === 'speckit' && appState()?.issueDetailData?.issue?.id === issue.id) {
        paintSpecKit(issue, host);
      }
    } catch (e) {
      if (!silent && typeof toast === 'function') toast(e.message || 'Failed to load Spec Kit', 'err');
      if (host) host.innerHTML = `<div class="detail-empty">${skEsc(e.message || 'Could not load Spec Kit')}</div>`;
    }
  }

  function phaseForAppliedField(field) {
    const f = String(field || '').toLowerCase();
    if (f.includes('spec')) return 'specify';
    if (f.includes('clar')) return 'clarify';
    if (f.includes('plan')) return 'plan';
    if (f.includes('task')) return 'tasks';
    return 'specify';
  }

  function renderAIChatPanelHTML(issue, entry, writable) {
    const sk = entry.data?.specKit || {};
    const history = Array.isArray(sk.chatHistory) ? sk.chatHistory : [];
    const catalog = modelCatalogCache.get(issue.projectId);
    const models = selectableModelsFromCatalog(catalog);
    const chosen = resolveSelectedModel(entry, catalog);

    const modelOptionsHTML = models.length
      ? models.map(m => {
          const suffix = m.executionMachine ? ` · ${m.executionMachine}` : '';
          return `<option value="${skEsc(m.id)}"${chosen?.id === m.id ? ' selected' : ''}>${skEsc(m.engineName)} · ${skEsc(m.name)}${skEsc(suffix)}</option>`;
        }).join('')
      : `<option value="">${catalog?.loading ? 'Loading AI models…' : 'No AI model configured'}</option>`;

    const setupCalloutHTML = !catalog?.loading && !models.length
      ? `<div class="sk-ai-setup-callout">
          <strong>Connect an AI model to generate Spec &amp; Plan</strong>
          <span>Configure an API key (Antigravity <code>agy</code>, Claude Code, Codex, Gemini, custom gateway) in Personal Settings — or connect a runner with CLI login — just like Flow AI Orchestrator.</span>
          <div class="sk-ai-setup-actions">
            <button type="button" class="button primary small" data-sk-open-settings>Open Personal Settings</button>
            ${writable ? '<button type="button" class="button ghost small" data-sk-gen="all">Use starter template</button>' : ''}
          </div>
        </div>`
      : '';

    const disabledAI = !writable || entry.aiBusy || !models.length;
    const quickChips = [
      { phase: 'all', cmd: '/speckit.all', tip: 'Generate full Spec Kit (spec, clarify, plan, tasks)' },
      { phase: 'specify', cmd: '/speckit.specify', tip: 'Draft spec.md & Given/When/Then acceptance criteria' },
      { phase: 'clarify', cmd: '/speckit.clarify', tip: 'Surface ambiguities & edge cases' },
      { phase: 'plan', cmd: '/speckit.plan', tip: 'Design plan.md against Project Constitution' },
      { phase: 'tasks', cmd: '/speckit.tasks', tip: 'Break down atomic tasks.md within Diff Budget' },
    ];

    const feedItemsHTML = history.length
      ? history.map(msg => {
          const isUser = msg.role === 'user';
          const applied = Array.isArray(msg.appliedFields) && msg.appliedFields.length
            ? `<div class="sk-ai-applied">${msg.appliedFields.map(f => `<button type="button" class="sk-ai-applied-pill" data-sk-jump="${phaseForAppliedField(f)}">✓ ${skEsc(f)}</button>`).join('')}</div>`
            : '';
          const metaParts = [];
          if (!isUser && msg.model) metaParts.push(msg.model);
          if (msg.createdAt) {
            try { metaParts.push(new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })); } catch {}
          }
          return `<div class="sk-ai-msg ${isUser ? 'is-user' : 'is-assistant'}">
            <div class="sk-ai-bubble">${skEsc(msg.content || '')}${applied}</div>
            ${metaParts.length ? `<div class="sk-ai-meta">${skEsc(metaParts.join(' · '))}</div>` : ''}
          </div>`;
        }).join('')
      : `<div class="sk-ai-welcome">
          <strong>AI Spec Kit Architect</strong>
          Chat naturally (Tiếng Việt or English) or click a <code>/speckit.*</code> command above. AI reads your <code>constitution.md</code>, Project Rules, and linked repos to draft &amp; iteratively refine <code>spec.md</code>, <code>clarify</code>, <code>plan.md</code>, and <code>tasks.md</code>.
        </div>`;

    const liveHTML = entry.aiBusy
      ? `<div class="sk-ai-live">
          <div class="sk-ai-live-head">${skIcon('arc-spinner', 14)}<span>${skEsc(entry.aiStatus || 'Generating Spec Kit with AI…')}</span></div>
          ${entry.aiStreamPreview ? `<pre class="sk-ai-live-stream">${skEsc(entry.aiStreamPreview.slice(-360))}</pre>` : ''}
        </div>`
      : '';

    const currentPhaseLabel = entry.activeStep === 'implement' ? 'all' : entry.activeStep;
    const scopeText = entry.aiScope === 'phase' ? `Scope: ${currentPhaseLabel}` : 'Scope: Auto / All';

    return `<aside class="sk-ai-panel" aria-label="AI Spec Architect">
      <div class="sk-ai-head">
        <div class="sk-ai-head-title">
          ${skIcon('sparkles', 15)}
          <strong>AI Spec Architect</strong>
        </div>
        <div class="sk-ai-head-actions">
          ${writable && history.length ? `<button type="button" class="hui-icon-btn" data-sk-chat-clear title="New Spec Kit chat" aria-label="New Spec Kit chat">${skIcon('refresh', 14)}</button>` : ''}
          <button type="button" class="hui-icon-btn" data-sk-ai-toggle title="Collapse AI panel" aria-label="Collapse AI panel">${skIcon('close', 14)}</button>
        </div>
      </div>
      <div class="sk-ai-model-bar">
        <select class="select" data-sk-ai-model aria-label="AI Model" ${!models.length || entry.aiBusy ? 'disabled' : ''}>${modelOptionsHTML}</select>
        <button type="button" class="hui-icon-btn" data-sk-models-refresh title="Refresh AI models" aria-label="Refresh AI models">${skIcon('refresh', 13)}</button>
      </div>
      ${setupCalloutHTML}
      <div class="sk-ai-chips">
        ${quickChips.map(c => `<button type="button" class="sk-ai-chip" data-sk-cmd="${c.phase}" title="${skEsc(c.tip)}" ${disabledAI ? 'disabled' : ''}>${c.cmd}</button>`).join('')}
      </div>
      <div class="sk-ai-feed" data-sk-ai-feed>
        ${feedItemsHTML}
        ${liveHTML}
      </div>
      <div class="sk-ai-composer">
        <textarea class="sk-ai-input" data-sk-ai-input rows="2" placeholder="Chat with AI to draft or refine spec.md, plan.md, tasks.md… (⌘/Ctrl+Enter)" ${!writable || entry.aiBusy ? 'disabled' : ''}>${skEsc(entry.aiDraftText || '')}</textarea>
        <div class="sk-ai-composer-foot">
          <button type="button" class="sk-ai-scope-btn" data-sk-ai-scope title="Toggle whether AI updates only the current phase or any relevant Spec Kit file">${skEsc(scopeText)}</button>
          <div style="display:flex;gap:6px">
            ${entry.aiBusy
              ? `<button type="button" class="button danger-outline small" data-sk-ai-stop>${skIcon('stop', 12)} Stop</button>`
              : `<button type="button" class="button primary small" data-sk-ai-send ${disabledAI ? 'disabled' : ''}>${skIcon('send', 12)} Send</button>`}
          </div>
        </div>
      </div>
    </aside>`;
  }

  function paintSpecKit(issue, host) {
    const entry = getEntry(issue.id);
    if (!entry || !host) return;
    const drawer = document.getElementById('issueDetailDrawer');
    if (drawer) {
      drawer.classList.toggle('is-speckit-studio', !!entry.aiOpen);
    }

    const res = entry.data || {};
    const sk = res.specKit || {};
    const constitution = res.constitution || { version: 1, content: '', requireSignedSpecForDispatch: false };
    const candidates = Array.isArray(res.candidates) ? res.candidates : [];
    const lockedHoldouts = Array.isArray(res.lockedHoldouts) ? res.lockedHoldouts : [];
    const d = entry.draft;
    const writable = typeof issueProjectWritable === 'function' ? issueProjectWritable(issue.projectId) : true;
    const isSigned = sk.status === 'signed_off';
    const openClars = (d.clarifications || []).filter(c => !c.resolved).length;
    const totalClars = (d.clarifications || []).length;
    const tasksStat = countTaskCheckboxes(d.tasksMd);
    const active = entry.activeStep || 'specify';
    const models = selectableModelsFromCatalog(modelCatalogCache.get(issue.projectId));

    const steps = [
      { id: 'specify', num: '1', label: 'Specify', sub: d.specMd.trim() ? 'spec.md ready' : 'spec.md', done: !!d.specMd.trim() },
      { id: 'clarify', num: '2', label: 'Clarify', sub: totalClars ? (openClars ? `${openClars} open` : `${totalClars} resolved`) : 'Q&A', done: totalClars > 0 && openClars === 0 },
      { id: 'plan', num: '3', label: 'Plan', sub: d.planMd.trim() ? 'plan.md ready' : 'plan.md', done: !!d.planMd.trim() },
      { id: 'tasks', num: '4', label: 'Tasks', sub: tasksStat.total ? `${tasksStat.done}/${tasksStat.total} done` : 'tasks.md', done: tasksStat.total > 0 },
      { id: 'implement', num: isSigned ? '✓' : '5', label: 'Implement', sub: isSigned ? 'Unlocked' : 'Sign-off gate', done: isSigned },
    ];

    const stepperHTML = `<div class="sk-stepper" role="tablist" aria-label="Spec Kit phases">
      ${steps.map(st => `<button type="button" class="sk-step${active === st.id ? ' is-active' : ''}${st.done ? ' is-done' : ''}" role="tab" aria-selected="${active === st.id}" data-sk-step="${st.id}">
        <span class="sk-step-num">${st.num}</span>
        <span class="sk-step-label"><strong>${st.label}</strong><small>${skEsc(st.sub)}</small></span>
      </button>`).join('')}
    </div>`;

    const contractHTML = `<div class="sk-contract">
      <div class="sk-contract-field">
        <label for="skAutonomy">Autonomy</label>
        <select id="skAutonomy" class="select" data-sk-field="autonomyMode" ${writable ? '' : 'disabled'}>
          <option value="ship"${d.autonomyMode === 'ship' ? ' selected' : ''}>Ship · Auto-verify</option>
          <option value="show"${d.autonomyMode === 'show' ? ' selected' : ''}>Show · 1 Reviewer</option>
          <option value="ask"${d.autonomyMode === 'ask' ? ' selected' : ''}>Ask · CODEOWNERS</option>
        </select>
      </div>
      <div class="sk-contract-field">
        <label for="skMaxFiles">Diff budget</label>
        <input id="skMaxFiles" type="number" class="sk-num" min="1" max="200" data-sk-field="diffBudgetFiles" value="${Number(d.diffBudgetFiles) || 15}" aria-label="Max files" ${writable ? '' : 'disabled'}>
        <span>files</span>
        <input id="skMaxLoc" type="number" class="sk-num" min="20" max="20000" step="10" data-sk-field="diffBudgetLoc" value="${Number(d.diffBudgetLoc) || 500}" aria-label="Max LOC" ${writable ? '' : 'disabled'}>
        <span>LOC</span>
      </div>
      <span class="sk-contract-spacer"></span>
      <span class="sk-chip${lockedHoldouts.length ? ' is-ok' : ''}">${skIcon('lock', 12)} ${lockedHoldouts.length} blind holdout${lockedHoldouts.length === 1 ? '' : 's'}</span>
      <span class="sk-chip">Constitution v${Number(constitution.version) || 1}</span>
    </div>`;

    const phaseAIAction = (phase, label) => {
      if (!writable) return '';
      if (models.length) {
        return `<button type="button" class="button hui-btn-soft small" data-sk-cmd="${phase}" ${entry.aiBusy ? 'disabled' : ''}>${skIcon('sparkles', 13)} ${label}</button>`;
      }
      return `<button type="button" class="button ghost small" data-sk-gen="${phase}">${skIcon('doc', 13)} Insert template</button>`;
    };

    let stageHTML = '';
    if (active === 'specify') {
      const unlockableCount = candidates.filter(c => !c.alreadyLocked).length;
      const candHTML = candidates.length
        ? candidates.map(c => `<label class="sk-ho-row">
            <input type="checkbox" data-sk-cand="${skEsc(c.key)}" ${c.alreadyLocked ? 'checked disabled' : 'checked'} ${writable ? '' : 'disabled'}>
            <div class="sk-ho-row-body">
              <div class="sk-ho-row-title">
                <span>${skEsc(c.title)}</span>
                ${c.alreadyLocked ? '<span class="hui-badge" data-size="sm" data-tone="success"><span class="hui-badge-label">Locked blind</span></span>' : '<span class="hui-badge" data-size="sm" data-tone="accent"><span class="hui-badge-label">Candidate</span></span>'}
              </div>
              <p class="sk-ho-row-desc">${skEsc(c.description || '')}</p>
            </div>
          </label>`).join('')
        : '<div class="sk-empty">Ask <b>AI Spec Architect</b> (<code>/speckit.specify</code>) to draft <code>spec.md</code> with <code>**Given** … **When** … **Then** …</code> Acceptance Scenarios — Orqestra will extract blind Holdout candidates automatically.</div>';

      stageHTML = `<div class="sk-stage">
        <div class="sk-stage-head">
          <div class="sk-stage-head-left">
            <h4>Feature Specification</h4>
            <span class="sk-file-pill">spec.md</span>
          </div>
          ${phaseAIAction('specify', 'Draft spec.md with AI')}
        </div>
        <textarea class="sk-editor" data-sk-editor="specMd" rows="12" placeholder="# Feature Specification&#10;&#10;## User Scenarios & Testing&#10;- **Given** … **When** … **Then** …" ${writable ? '' : 'readonly'}>${skEsc(d.specMd)}</textarea>
        <div class="sk-ho-box">
          <div class="sk-ho-head">
            <div>
              <h5>Spec-to-Holdout Verification Gate</h5>
              <p>Lock Acceptance Scenarios as blind Holdout Checks hidden from Coder agents.</p>
            </div>
            ${writable ? `<button type="button" class="button hui-btn-soft small" data-sk-lock-holdouts ${unlockableCount ? '' : 'disabled'}>${skIcon('lock', 13)} Lock selected (${unlockableCount})</button>` : ''}
          </div>
          <div class="sk-ho-list">${candHTML}</div>
        </div>
      </div>`;
    } else if (active === 'clarify') {
      const clarHTML = d.clarifications.length
        ? d.clarifications.map((cl, idx) => `<div class="sk-clar-item${cl.resolved ? ' is-resolved' : ''}" data-sk-clar-idx="${idx}">
            <div class="sk-clar-top">
              <input type="text" class="sk-clar-q" data-sk-clar-q="${idx}" value="${skEsc(cl.question)}" placeholder="Ambiguity or technical question…" ${writable ? '' : 'readonly'}>
              ${writable ? `<button type="button" class="hui-icon-btn" data-sk-clar-del="${idx}" aria-label="Remove question">${skIcon('close', 13)}</button>` : ''}
            </div>
            <textarea class="sk-clar-a" data-sk-clar-a="${idx}" rows="2" placeholder="Agreed answer / architectural decision…" ${writable ? '' : 'readonly'}>${skEsc(cl.answer || '')}</textarea>
            <div class="sk-clar-foot">
              <label class="sk-clar-toggle">
                <input type="checkbox" role="switch" data-sk-clar-res="${idx}" ${cl.resolved ? 'checked' : ''} ${writable ? '' : 'disabled'}>
                <span>${cl.resolved ? 'Resolved' : 'Open ambiguity (blocks sign-off)'}</span>
              </label>
              <span class="mono" style="font-size:11px;color:var(--hui-subtle)">${skEsc(cl.id || `clar-${idx + 1}`)}</span>
            </div>
          </div>`).join('')
        : '<div class="sk-empty">No open clarifications yet. Ask <b>AI Spec Architect</b> (<code>/speckit.clarify</code>) or click <b>+ Add question</b>.</div>';

      stageHTML = `<div class="sk-stage">
        <div class="sk-stage-head">
          <div class="sk-stage-head-left">
            <h4>Clarify Ambiguities</h4>
            <span class="sk-file-pill">${openClars} open / ${totalClars} total</span>
          </div>
          <div style="display:flex;gap:6px">
            ${phaseAIAction('clarify', 'Find ambiguities with AI')}
            ${writable ? '<button type="button" class="button small" data-sk-clar-add>+ Add question</button>' : ''}
          </div>
        </div>
        <div class="sk-clar-list">${clarHTML}</div>
      </div>`;
    } else if (active === 'plan') {
      stageHTML = `<div class="sk-stage">
        <div class="sk-stage-head">
          <div class="sk-stage-head-left">
            <h4>Technical Implementation Plan</h4>
            <span class="sk-file-pill">plan.md</span>
          </div>
          ${phaseAIAction('plan', 'Design plan.md with AI')}
        </div>
        <details class="sk-const-ref">
          <summary>
            <span>${skEsc(constitution.title || 'Project Constitution')} (constitution.md · v${Number(constitution.version) || 1})</span>
            <span class="sk-chip">${constitution.requireSignedSpecForDispatch ? 'Strict Sign-off Gate ON' : 'Advisory'}</span>
          </summary>
          <pre>${skEsc(constitution.content || 'No constitution configured yet.')}</pre>
        </details>
        <textarea class="sk-editor" data-sk-editor="planMd" rows="12" placeholder="# Technical Implementation Plan&#10;&#10;## 1. Constitution Compliance Check&#10;..." ${writable ? '' : 'readonly'}>${skEsc(d.planMd)}</textarea>
      </div>`;
    } else if (active === 'tasks') {
      const pct = tasksStat.total ? Math.round((tasksStat.done / tasksStat.total) * 100) : 0;
      stageHTML = `<div class="sk-stage">
        <div class="sk-stage-head">
          <div class="sk-stage-head-left">
            <h4>Atomic Execution Tasks</h4>
            <span class="sk-file-pill">tasks.md</span>
          </div>
          ${phaseAIAction('tasks', 'Generate tasks.md with AI')}
        </div>
        <div class="sk-task-meter">
          <span class="mono">${tasksStat.done} / ${tasksStat.total} checked (${pct}%)</span>
          <div class="sk-meter-track"><div class="sk-meter-fill" style="width:${pct}%"></div></div>
        </div>
        <textarea class="sk-editor" data-sk-editor="tasksMd" rows="12" placeholder="# Execution Tasks&#10;&#10;- [ ] T001 ..." ${writable ? '' : 'readonly'}>${skEsc(d.tasksMd)}</textarea>
      </div>`;
    } else {
      const signedInfo = isSigned
        ? `Signed off by <strong>${skEsc(sk.signedOffByName || 'Team Lead')}</strong>${sk.signedOffAt ? ` · ${skEsc(new Date(sk.signedOffAt).toLocaleString())}` : ''}. Constitution v${Number(sk.constitutionVersion || constitution.version || 1)} and Spec Kit are automatically injected into every LOOP run for this requirement.`
        : 'Co-author <code>spec.md</code>, <code>plan.md</code>, and <code>tasks.md</code> with AI Spec Architect, resolve clarifications, lock blind Holdouts, and click <strong>Sign off Spec &amp; Unlock Implement</strong>.';
      stageHTML = `<div class="sk-stage">
        <div class="sk-impl-card${isSigned ? ' is-signed' : ''}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:8px">
              <h4 style="margin:0;font-size:14px">${isSigned ? 'Spec Kit Signed Off — Ready for Factory Execution' : 'Ready for Spec Sign-off Gate'}</h4>
              ${statusBadgeHTML(sk.status)}
            </div>
            ${isSigned && writable ? `<button type="button" class="button primary small" data-sk-launch>${skIcon('play', 13)} Launch Factory LOOP</button>` : ''}
          </div>
          <p class="sk-sub">${signedInfo}</p>
          <div class="sk-impl-grid">
            <div class="sk-impl-stat"><small>Autonomy Contract</small><strong>${skEsc(String(d.autonomyMode || 'show').toUpperCase())}</strong></div>
            <div class="sk-impl-stat"><small>Diff Budget</small><strong>≤ ${Number(d.diffBudgetFiles) || 15} files / ${Number(d.diffBudgetLoc) || 500} LOC</strong></div>
            <div class="sk-impl-stat"><small>Blind Holdouts</small><strong>${lockedHoldouts.length} locked</strong></div>
          </div>
        </div>
      </div>`;
    }

    const footerStatus = entry.dirty
      ? 'Unsaved edits in Spec Kit'
      : isSigned
        ? `Signed off · Constitution v${Number(sk.constitutionVersion || constitution.version || 1)}`
        : sk.updatedAt
          ? `Saved ${new Date(sk.updatedAt).toLocaleTimeString()}`
          : 'Chat with AI Spec Architect to generate spec & plan';

    host.innerHTML = `<div class="sk-studio${entry.aiOpen ? '' : ' is-ai-collapsed'}">
      <div class="sk-room">
        <section class="sk-card">
          <div class="sk-head">
            <div class="sk-head-left">
              <div class="sk-title-row">
                <h3>Spec Kit Room</h3>
                ${statusBadgeHTML(sk.status)}
                ${constitution.requireSignedSpecForDispatch ? '<span class="hui-badge" data-size="sm" data-tone="info"><span class="hui-badge-label">Strict Spec Gate</span></span>' : ''}
              </div>
              <p class="sk-sub">GitHub Spec-Kit workflow: Constitution → Specify → Clarify → Plan → Tasks → Sign off &amp; Lock blind Holdouts.</p>
            </div>
            <div class="sk-head-actions">
              ${writable ? `<button type="button" class="button ghost small" data-sk-gen="all" title="Insert offline GitHub Spec Kit starter skeleton without calling AI">${skIcon('doc', 13)} Starter template</button>` : ''}
              <button type="button" class="button ${entry.aiOpen ? 'hui-btn-soft' : 'primary'} small" data-sk-ai-toggle>${skIcon('sparkles', 13)} ${entry.aiOpen ? 'Hide AI chat' : 'AI Spec Architect'}</button>
            </div>
          </div>
          ${stepperHTML}
          ${contractHTML}
          ${stageHTML}
          <footer class="sk-footer">
            <span class="sk-footer-status">${skEsc(footerStatus)}</span>
            <div class="sk-footer-actions">
              ${writable ? `
                <button type="button" class="button small" data-sk-save="draft">Save draft</button>
                ${!isSigned && d.status !== 'in_review' ? '<button type="button" class="button ghost small" data-sk-save="in_review">Mark in review</button>' : ''}
                ${isSigned ? '<button type="button" class="button ghost small" data-sk-reopen>Re-open edits</button>' : '<button type="button" class="button primary small" data-sk-signoff>Sign off Spec &amp; Unlock Implement</button>'}
              ` : ''}
            </div>
          </footer>
        </section>
      </div>
      ${entry.aiOpen ? renderAIChatPanelHTML(issue, entry, writable) : ''}
    </div>`;

    window.AgentFlowHarnessIcons?.hydrate?.(host);
    host.querySelectorAll('select.select').forEach(sel => window.enhanceSelect?.(sel));
    const feed = host.querySelector('[data-sk-ai-feed]');
    if (feed) feed.scrollTop = feed.scrollHeight;
    bindSpecKitEvents(issue, host);
  }

  function syncDraftFromDOM(issueId, host) {
    const entry = getEntry(issueId);
    if (!entry || !host) return;
    const d = entry.draft;
    const autoSel = host.querySelector('[data-sk-field="autonomyMode"]');
    if (autoSel) d.autonomyMode = autoSel.value || 'show';
    const maxF = host.querySelector('[data-sk-field="diffBudgetFiles"]');
    if (maxF) d.diffBudgetFiles = Math.max(1, Number(maxF.value) || 15);
    const maxL = host.querySelector('[data-sk-field="diffBudgetLoc"]');
    if (maxL) d.diffBudgetLoc = Math.max(20, Number(maxL.value) || 500);
    const ed = host.querySelector('[data-sk-editor]');
    if (ed) d[ed.dataset.skEditor] = ed.value;
    const aiInput = host.querySelector('[data-sk-ai-input]');
    if (aiInput) entry.aiDraftText = aiInput.value;
    host.querySelectorAll('[data-sk-clar-idx]').forEach(row => {
      const idx = Number(row.dataset.skClarIdx);
      if (!Number.isInteger(idx) || !d.clarifications[idx]) return;
      const q = row.querySelector('[data-sk-clar-q]');
      const a = row.querySelector('[data-sk-clar-a]');
      const r = row.querySelector('[data-sk-clar-res]');
      if (q) d.clarifications[idx].question = q.value;
      if (a) d.clarifications[idx].answer = a.value;
      if (r) d.clarifications[idx].resolved = !!r.checked;
    });
  }

  async function persistSpecKit(issue, host, statusOverride) {
    syncDraftFromDOM(issue.id, host);
    const entry = getEntry(issue.id);
    if (!entry) return false;
    const d = entry.draft;
    const status = statusOverride || (d.status === 'signed_off' ? 'signed_off' : (d.status || 'draft'));
    const body = {
      phase: entry.activeStep === 'implement' ? (d.phase || 'tasks') : entry.activeStep,
      status,
      autonomyMode: d.autonomyMode,
      diffBudgetFiles: Number(d.diffBudgetFiles) || 15,
      diffBudgetLoc: Number(d.diffBudgetLoc) || 500,
      specMd: d.specMd,
      clarifications: d.clarifications,
      planMd: d.planMd,
      tasksMd: d.tasksMd,
    };
    const res = await api(`/api/issues/${encodeURIComponent(issue.id)}/spec-kit`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    entry.data = res;
    entry.draft = cloneDraft(res?.specKit || {});
    entry.dirty = false;
    return true;
  }

  async function sendAIChatTurn(issue, host, { message = '', phaseOverride = '' } = {}) {
    const entry = getEntry(issue.id);
    if (!entry || entry.aiBusy) return;
    syncDraftFromDOM(issue.id, host);
    const catalog = modelCatalogCache.get(issue.projectId);
    const chosen = resolveSelectedModel(entry, catalog);
    if (!chosen) {
      toast('Configure an AI CLI/model in Settings → Personal Settings first', 'warn');
      return;
    }

    const msg = String(message || entry.aiDraftText || '').trim();
    const phase = phaseOverride || (entry.aiScope === 'phase' && entry.activeStep !== 'implement' ? entry.activeStep : 'all');
    if (!msg && !phaseOverride) {
      toast('Enter a prompt or click a /speckit.* command chip', 'warn');
      return;
    }

    if (entry.dirty) {
      try { await persistSpecKit(issue, host); } catch {}
    }

    entry.aiOpen = true;
    entry.aiBusy = true;
    entry.aiStatus = `Connecting to ${chosen.engineName} (${chosen.name})…`;
    entry.aiStreamPreview = '';
    if (!phaseOverride) entry.aiDraftText = '';
    const ctrl = new AbortController();
    entry.aiAbort = ctrl;
    paintSpecKit(issue, host);

    const payload = {
      message: msg,
      phase,
      model: chosen.id,
      stream: true,
    };
    if (chosen.executionTarget) payload.executionTarget = chosen.executionTarget;

    try {
      const response = await fetch(`/api/issues/${encodeURIComponent(issue.id)}/spec-kit/chat`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (!response.ok) {
        let errText = `HTTP ${response.status}`;
        try {
          const j = await response.json();
          if (j?.error) errText = j.error;
        } catch {}
        throw new Error(errText);
      }

      let finalResult = null;
      if (contentType.includes('text/event-stream') && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            currentEvent = 'message';
            const dataLines = [];
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (!dataLines.length) continue;
            let parsed = null;
            try { parsed = JSON.parse(dataLines.join('\n')); } catch {}
            if (currentEvent === 'status' && parsed?.text) {
              entry.aiStatus = parsed.text;
              const statusEl = host.querySelector('.sk-ai-live-head span');
              if (statusEl) statusEl.textContent = entry.aiStatus;
            } else if (currentEvent === 'delta' && parsed?.text) {
              entry.aiStreamPreview += parsed.text;
              const pre = host.querySelector('.sk-ai-live-stream');
              if (pre) pre.textContent = entry.aiStreamPreview.slice(-360);
              else paintSpecKit(issue, host);
            } else if (currentEvent === 'error') {
              throw new Error(parsed?.error || 'AI generation failed');
            } else if (currentEvent === 'result' && parsed) {
              finalResult = parsed;
            }
          }
        }
      } else {
        finalResult = await response.json();
      }

      if (finalResult?.specKit) {
        entry.data = finalResult;
        entry.draft = cloneDraft(finalResult.specKit);
        entry.dirty = false;
        const applied = Array.isArray(finalResult.appliedFields) ? finalResult.appliedFields : [];
        if (applied.length === 1) {
          entry.activeStep = phaseForAppliedField(applied[0]);
        } else if (phaseOverride && phaseOverride !== 'all') {
          entry.activeStep = phaseOverride;
        }
        toast(applied.length ? `AI updated ${applied.join(', ')}` : 'AI Spec Architect replied', 'ok');
      }
    } catch (e) {
      if (e?.name === 'AbortError') {
        toast('AI generation stopped', 'warn');
      } else {
        toast(e?.message || 'AI Spec Architect failed', 'err');
      }
    } finally {
      entry.aiBusy = false;
      entry.aiStatus = '';
      entry.aiStreamPreview = '';
      entry.aiAbort = null;
      if (host && appState()?.issueDetailTab === 'speckit' && appState()?.issueDetailData?.issue?.id === issue.id) {
        paintSpecKit(issue, host);
      }
    }
  }

  function bindSpecKitEvents(issue, host) {
    const entry = getEntry(issue.id);
    if (!entry) return;

    const markDirty = () => {
      entry.dirty = true;
      const st = host.querySelector('.sk-footer-status');
      if (st) st.textContent = 'Unsaved edits in Spec Kit';
    };

    host.querySelectorAll('[data-sk-step]').forEach(btn => {
      btn.onclick = () => {
        syncDraftFromDOM(issue.id, host);
        entry.activeStep = btn.dataset.skStep;
        paintSpecKit(issue, host);
      };
    });

    host.querySelectorAll('[data-sk-jump]').forEach(btn => {
      btn.onclick = () => {
        syncDraftFromDOM(issue.id, host);
        entry.activeStep = btn.dataset.skJump;
        paintSpecKit(issue, host);
      };
    });

    host.querySelectorAll('[data-sk-ai-toggle]').forEach(btn => {
      btn.onclick = () => {
        syncDraftFromDOM(issue.id, host);
        entry.aiOpen = !entry.aiOpen;
        paintSpecKit(issue, host);
      };
    });

    const modelSel = host.querySelector('[data-sk-ai-model]');
    if (modelSel) {
      modelSel.onchange = () => {
        entry.selectedModel = modelSel.value;
        saveModelChoice(entry.selectedModel);
      };
    }

    const refreshModelsBtn = host.querySelector('[data-sk-models-refresh]');
    if (refreshModelsBtn) {
      refreshModelsBtn.onclick = () => {
        void loadModelCatalog(issue.projectId, issue, host, { force: true });
      };
    }

    const openSettingsBtn = host.querySelector('[data-sk-open-settings]');
    if (openSettingsBtn) {
      openSettingsBtn.onclick = () => {
        if (typeof closeIssueDrawer === 'function') closeIssueDrawer();
        if (typeof switchView === 'function') switchView('settings');
      };
    }

    const clearChatBtn = host.querySelector('[data-sk-chat-clear]');
    if (clearChatBtn) {
      clearChatBtn.onclick = async () => {
        clearChatBtn.disabled = true;
        try {
          const res = await api(`/api/issues/${encodeURIComponent(issue.id)}/spec-kit/chat`, { method: 'DELETE' });
          entry.data = res;
          entry.draft = cloneDraft(res?.specKit || {});
          toast('Started a fresh Spec Kit AI chat', 'ok');
          paintSpecKit(issue, host);
        } catch (e) {
          toast(e.message || 'Could not clear chat', 'err');
          clearChatBtn.disabled = false;
        }
      };
    }

    const scopeBtn = host.querySelector('[data-sk-ai-scope]');
    if (scopeBtn) {
      scopeBtn.onclick = () => {
        syncDraftFromDOM(issue.id, host);
        entry.aiScope = entry.aiScope === 'phase' ? 'auto' : 'phase';
        paintSpecKit(issue, host);
      };
    }

    const aiInput = host.querySelector('[data-sk-ai-input]');
    if (aiInput) {
      aiInput.oninput = () => { entry.aiDraftText = aiInput.value; };
      aiInput.onkeydown = e => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          void sendAIChatTurn(issue, host);
        }
      };
    }

    const sendBtn = host.querySelector('[data-sk-ai-send]');
    if (sendBtn) {
      sendBtn.onclick = () => void sendAIChatTurn(issue, host);
    }

    const stopBtn = host.querySelector('[data-sk-ai-stop]');
    if (stopBtn) {
      stopBtn.onclick = () => entry.aiAbort?.abort?.();
    }

    host.querySelectorAll('[data-sk-cmd]').forEach(btn => {
      btn.onclick = () => {
        const phase = btn.dataset.skCmd || 'all';
        void sendAIChatTurn(issue, host, { phaseOverride: phase });
      };
    });

    host.querySelectorAll('[data-sk-field], [data-sk-editor], [data-sk-clar-q], [data-sk-clar-a]').forEach(el => {
      el.addEventListener('input', () => {
        syncDraftFromDOM(issue.id, host);
        markDirty();
        if (el.dataset.skEditor === 'tasksMd') {
          const stat = countTaskCheckboxes(el.value);
          const pct = stat.total ? Math.round((stat.done / stat.total) * 100) : 0;
          const lbl = host.querySelector('.sk-task-meter .mono');
          const fill = host.querySelector('.sk-meter-fill');
          if (lbl) lbl.textContent = `${stat.done} / ${stat.total} checked (${pct}%)`;
          if (fill) fill.style.width = `${pct}%`;
        }
      });
      el.addEventListener('change', () => {
        syncDraftFromDOM(issue.id, host);
        markDirty();
      });
    });

    host.querySelectorAll('[data-sk-clar-res]').forEach(sw => {
      sw.onchange = () => {
        syncDraftFromDOM(issue.id, host);
        entry.dirty = true;
        paintSpecKit(issue, host);
      };
    });

    const addClarBtn = host.querySelector('[data-sk-clar-add]');
    if (addClarBtn) {
      addClarBtn.onclick = () => {
        syncDraftFromDOM(issue.id, host);
        entry.draft.clarifications.push({
          id: `clar-${entry.draft.clarifications.length + 1}`,
          question: '',
          answer: '',
          resolved: false,
        });
        entry.dirty = true;
        paintSpecKit(issue, host);
        const inputs = host.querySelectorAll('[data-sk-clar-q]');
        inputs[inputs.length - 1]?.focus?.();
      };
    }

    host.querySelectorAll('[data-sk-clar-del]').forEach(btn => {
      btn.onclick = () => {
        syncDraftFromDOM(issue.id, host);
        const idx = Number(btn.dataset.skClarDel);
        if (Number.isInteger(idx)) {
          entry.draft.clarifications.splice(idx, 1);
          entry.dirty = true;
          paintSpecKit(issue, host);
        }
      };
    });

    host.querySelectorAll('[data-sk-gen]').forEach(btn => {
      btn.onclick = async () => {
        const phase = btn.dataset.skGen || 'all';
        btn.disabled = true;
        try {
          if (entry.dirty) await persistSpecKit(issue, host);
          const res = await api(`/api/issues/${encodeURIComponent(issue.id)}/spec-kit/generate`, {
            method: 'POST',
            body: JSON.stringify({ phase, overwrite: phase !== 'all' || !entry.draft.specMd.trim() }),
          });
          entry.data = res;
          entry.draft = cloneDraft(res?.specKit || {});
          entry.dirty = false;
          if (phase !== 'all') entry.activeStep = phase;
          toast(phase === 'all' ? 'Inserted GitHub Spec Kit starter template' : `Inserted ${phase} starter template`, 'ok');
          paintSpecKit(issue, host);
        } catch (e) {
          toast(e.message || 'Template scaffold failed', 'err');
          btn.disabled = false;
        }
      };
    });

    const lockBtn = host.querySelector('[data-sk-lock-holdouts]');
    if (lockBtn) {
      lockBtn.onclick = async () => {
        lockBtn.disabled = true;
        try {
          if (entry.dirty) await persistSpecKit(issue, host);
          const keys = [...host.querySelectorAll('[data-sk-cand]:checked:not(:disabled)')].map(el => el.dataset.skCand);
          if (!keys.length) {
            toast('Select at least one unlocked Acceptance Scenario first', 'warn');
            lockBtn.disabled = false;
            return;
          }
          const res = await api(`/api/issues/${encodeURIComponent(issue.id)}/spec-kit/spec-to-holdout`, {
            method: 'POST',
            body: JSON.stringify({ keys }),
          });
          entry.data = res;
          entry.draft = cloneDraft(res?.specKit || {});
          entry.dirty = false;
          const n = Array.isArray(res?.created) ? res.created.length : keys.length;
          toast(`Locked ${n} blind Holdout Scenario${n === 1 ? '' : 's'} from spec.md`, 'ok');
          paintSpecKit(issue, host);
        } catch (e) {
          toast(e.message || 'Failed to lock Holdouts', 'err');
          lockBtn.disabled = false;
        }
      };
    }

    host.querySelectorAll('[data-sk-save]').forEach(btn => {
      btn.onclick = async () => {
        const nextStatus = btn.dataset.skSave;
        btn.disabled = true;
        try {
          await persistSpecKit(issue, host, nextStatus === 'in_review' ? 'in_review' : undefined);
          toast(nextStatus === 'in_review' ? 'Spec Kit marked In Review' : 'Spec Kit saved', 'ok');
          paintSpecKit(issue, host);
        } catch (e) {
          toast(e.message || 'Save failed', 'err');
          btn.disabled = false;
        }
      };
    });

    const reopenBtn = host.querySelector('[data-sk-reopen]');
    if (reopenBtn) {
      reopenBtn.onclick = async () => {
        reopenBtn.disabled = true;
        try {
          await persistSpecKit(issue, host, 'in_review');
          entry.activeStep = 'specify';
          toast('Spec Kit re-opened for review edits', 'ok');
          paintSpecKit(issue, host);
        } catch (e) {
          toast(e.message || 'Could not reopen Spec Kit', 'err');
          reopenBtn.disabled = false;
        }
      };
    }

    const signBtn = host.querySelector('[data-sk-signoff]');
    if (signBtn) {
      signBtn.onclick = async () => {
        signBtn.disabled = true;
        try {
          await persistSpecKit(issue, host);
          if (!entry.draft.specMd.trim()) {
            toast('Draft or scaffold spec.md before signing off', 'err');
            signBtn.disabled = false;
            return;
          }
          const open = entry.draft.clarifications.filter(c => !c.resolved).length;
          let force = false;
          if (open > 0) {
            const ok = await afConfirm({
              title: 'Unresolved clarifications remain',
              message: `${open} clarification question${open === 1 ? '' : 's'} still open. Sign off anyway and unlock Factory implementation?`,
              confirmText: 'Sign off anyway',
            });
            if (!ok) {
              signBtn.disabled = false;
              return;
            }
            force = true;
          }
          const res = await api(`/api/issues/${encodeURIComponent(issue.id)}/spec-kit/sign-off`, {
            method: 'POST',
            body: JSON.stringify({ force }),
          });
          entry.data = res;
          entry.draft = cloneDraft(res?.specKit || {});
          entry.activeStep = 'implement';
          entry.dirty = false;
          toast('Spec Kit signed off! Implementation unlocked & Telegram notified.', 'ok');
          paintSpecKit(issue, host);
        } catch (e) {
          toast(e.message || 'Sign-off failed', 'err');
          signBtn.disabled = false;
        }
      };
    }

    const launchBtn = host.querySelector('[data-sk-launch]');
    if (launchBtn) {
      launchBtn.onclick = () => {
        if (typeof triggerIssue === 'function') triggerIssue(issue.id);
      };
    }
  }

  window.renderIssueSpecKitTab = function (issue, host) {
    if (!issue?.id || !host) return;
    const cached = getEntry(issue.id);
    if (cached) {
      void loadModelCatalog(issue.projectId, issue, host);
      paintSpecKit(issue, host);
      if (!cached.dirty && !cached.aiBusy) void fetchSpecKit(issue, host, { silent: true });
    } else {
      void fetchSpecKit(issue, host);
    }
  };
})();
