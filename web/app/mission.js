/* Mission Control · Software Factory Operations View */
(function () {
  const mcState = {
    scope: 'project', // 'project' | 'all'
    snapshot: null,
    loading: false,
    error: '',
    lastUpdatedAt: null,
    reqSeq: 0,
  };

  function mcEsc(s) {
    return typeof escapeHTML === 'function'
      ? escapeHTML(s)
      : String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  function mcIcon(name, size = 16) {
    return `<svg class="agent-icon harness-icon" data-icon="${mcEsc(name)}" width="${size}" height="${size}" aria-hidden="true" focusable="false"></svg>`;
  }

  function mcFormatTokens(n) {
    const v = Number(n) || 0;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(v >= 100_000 ? 0 : 1)}k`;
    return String(v);
  }

  function mcFormatClock(date) {
    if (!date) return 'Not loaded';
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return 'Updated';
    const pad = n => String(n).padStart(2, '0');
    return `Updated ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function mcWaitAge(iso) {
    if (!iso) return '—';
    const ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) return 'just now';
    const mins = Math.floor(ms / 60000);
    if (mins < 1) return '< 1m';
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    if (hrs < 24) return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h`;
  }

  function mcAppState() {
    return typeof state !== 'undefined' ? state : (window.state || null);
  }

  function mcCurrentProject() {
    const st = mcAppState();
    const pid = st?.projectFilter || '';
    if (!pid) return null;
    return (st?.data?.projects || []).find(p => p.id === pid) || { id: pid, name: pid, key: '' };
  }

  function mcTierBadge(gate) {
    if (!gate || !gate.effectiveTier) return '';
    const tier = String(gate.effectiveTier).toLowerCase();
    const tone = tier === 'ship' ? 'success' : tier === 'ask' ? 'warn' : 'accent';
    return `<span class="hui-badge" data-size="sm" data-tone="${tone}"><span class="hui-badge-label">${tier.toUpperCase()}</span></span>`;
  }

  function mcHoldoutBadge(gate) {
    if (!gate || !gate.holdoutTotal) return '';
    const failed = Number(gate.holdoutFailed || 0);
    const tone = failed > 0 ? 'error' : 'success';
    const label = failed > 0
      ? `Holdout ${gate.holdoutPassed}/${gate.holdoutTotal} caught`
      : `Holdout ${gate.holdoutPassed}/${gate.holdoutTotal} pass`;
    return `<span class="hui-badge" data-size="sm" data-tone="${tone}"><span class="hui-badge-label">${mcEsc(label)}</span></span>`;
  }

  function mcOpenProjectFactory(projectId) {
    const st = mcAppState();
    const targetId = projectId || st?.projectFilter || (st?.data?.projects || [])[0]?.id || '';
    if (!targetId) {
      if (typeof switchView === 'function') switchView('projects');
      return;
    }
    if (st) {
      st.projectAdminDetailId = targetId;
      st.projectAdminTab = 'factory';
    }
    if (typeof projectAdminHash === 'function') {
      location.hash = projectAdminHash(targetId, 'factory');
    } else if (typeof switchView === 'function') {
      switchView('projects');
    }
  }

  function mcOpenRun(runId) {
    if (!runId) return;
    if (typeof openRunFromId === 'function') {
      openRunFromId(runId);
      return;
    }
    if (typeof switchView === 'function') switchView('runs');
    if (typeof showRunDetail === 'function') showRunDetail(runId);
  }

  function mcSyncScopeButtons() {
    const proj = mcCurrentProject();
    const projectBtn = document.querySelector('#mcScopeBar [data-mc-scope="project"]');
    const allBtn = document.querySelector('#mcScopeBar [data-mc-scope="all"]');
    const effectiveScope = mcState.scope === 'project' && proj ? 'project' : 'all';
    if (projectBtn) {
      projectBtn.hidden = !proj;
      projectBtn.classList.toggle('active', effectiveScope === 'project');
      projectBtn.setAttribute('aria-selected', String(effectiveScope === 'project'));
      const labelEl = projectBtn.querySelector('[data-mc-project-label]');
      if (labelEl && proj) {
        labelEl.textContent = proj.key ? `${proj.key} · ${proj.name}` : (proj.name || proj.id);
      }
      const dotEl = projectBtn.querySelector('.mc-scope-dot');
      if (dotEl && proj?.color) dotEl.style.background = proj.color;
    }
    if (allBtn) {
      allBtn.classList.toggle('active', effectiveScope === 'all');
      allBtn.setAttribute('aria-selected', String(effectiveScope === 'all'));
    }
  }

  function mcUpdateLiveState() {
    const live = document.getElementById('mcLiveState');
    if (!live) return;
    const span = live.querySelector('[data-updated]');
    const hasActive = Boolean((mcState.snapshot?.activeRuns || []).length || (mcState.snapshot?.waitingApprovals || []).length);
    live.classList.toggle('active', hasActive && !mcState.error);
    if (span) {
      span.textContent = mcState.loading ? 'Refreshing…' : mcFormatClock(mcState.lastUpdatedAt);
    }
  }

  function renderMissionSnapshot() {
    const body = document.getElementById('missionBody');
    if (!body) return;
    mcSyncScopeButtons();
    mcUpdateLiveState();

    if (mcState.loading && !mcState.snapshot) {
      body.innerHTML = `<div class="mc-empty"><div class="mc-empty-icon">${mcIcon('arc-spinner', 18)}</div><strong>Loading Mission Control…</strong><p>Aggregating live fleet slots, team review queue, blind holdout checks, and token governance.</p></div>`;
      window.AgentFlowHarnessIcons?.hydrate?.(body);
      return;
    }
    if (mcState.error && !mcState.snapshot) {
      body.innerHTML = `<div class="mc-alert-banner"><div class="mc-alert-main">${mcIcon('alert', 16)}<div><strong>Failed to load Mission Control</strong><p>${mcEsc(mcState.error)}</p></div></div><button type="button" class="button small" data-mc-retry>Retry</button></div>`;
      bindMissionBody(body);
      window.AgentFlowHarnessIcons?.hydrate?.(body);
      return;
    }

    const snap = mcState.snapshot || {};
    const load = snap.platformLoad || {};
    const occupied = Number(load.occupiedRuns ?? load.occupied ?? 0);
    const limit = Number(snap.platformRunLimit || 0);
    const parked = Number(load.parkedRuns ?? load.parked ?? 0);
    const queued = Number(load.queuedRuns ?? load.queued ?? 0);
    const activeRuns = Array.isArray(snap.activeRuns) ? snap.activeRuns : [];
    const runningCount = Math.max(activeRuns.length, Number(load.runningRuns ?? 0));
    const waiting = Array.isArray(snap.waitingApprovals) ? snap.waitingApprovals : [];
    const overdue = Number(snap.overdueApprovals || 0);
    const failed24h = Number(snap.failedRuns24h || 0);
    const blockers = Array.isArray(snap.baselineBlockers) ? snap.baselineBlockers : [];
    const holdoutScenarios = Number(snap.holdoutScenarios || 0);
    const holdoutEvals = Number(snap.holdoutEvaluations || 0);
    const holdoutCaught = Number(snap.holdoutCaught || 0);
    const catchRate = Number(snap.holdoutCatchRate || 0);
    const autonomy = snap.autonomyBreakdown || { ship: 0, show: 0, ask: 0 };
    const totalDecisions = Number(autonomy.ship || 0) + Number(autonomy.show || 0) + Number(autonomy.ask || 0);
    const gov = snap.governance || {};
    const budget = snap.budget || {};
    const mqSummary = snap.mergeQueueSummary || { enabled: false, mode: 'orqestra', queued: 0, verifying: 0, conflict: 0, resolving: 0, merged24h: 0, failed24h: 0, activeTotal: 0 };
    const mqItems = Array.isArray(snap.mergeQueueItems) ? snap.mergeQueueItems : [];
    const specSummary = snap.specKitSummary || { constitutionConfigured: false, constitutionVersion: 1, strictGateEnabled: false, totalSpecs: 0, signedOff: 0, inReview: 0, draft: 0, lockedHoldouts: 0 };
    const deliveries = Array.isArray(snap.recentDeliveries) ? snap.recentDeliveries : [];
    const projId = snap.projectId || mcAppState()?.projectFilter || '';

    // Slot utilization %
    const slotPct = limit > 0 ? Math.min(100, Math.round((occupied / limit) * 100)) : 0;
    const slotTone = slotPct >= 90 ? 'error' : slotPct >= 70 ? 'warn' : 'info';

    // Budget primary display — spotlight whichever cap (daily vs monthly) has higher burn %
    const dailyUsed = Number(budget.dailyTokensUsed || 0);
    const dailyCap = Number(budget.dailyTokenBudget || 0);
    const monthlyUsed = Number(budget.monthlyTokensUsed || 0);
    const monthlyCap = Number(budget.monthlyTokenBudget || 0);
    const rawDailyPct = dailyCap > 0 ? Math.round((dailyUsed / dailyCap) * 100) : 0;
    const rawMonthlyPct = monthlyCap > 0 ? Math.round((monthlyUsed / monthlyCap) * 100) : 0;
    const preferMonthly = monthlyCap > 0 && (dailyCap <= 0 || rawMonthlyPct > rawDailyPct);
    const budgetLabel = preferMonthly ? 'Monthly Token Budget' : (dailyCap > 0 ? 'Daily Token Budget' : 'Token Governance');
    const primaryUsed = preferMonthly ? monthlyUsed : (dailyCap > 0 ? dailyUsed : monthlyUsed);
    const primaryCap = preferMonthly ? monthlyCap : dailyCap;
    const rawBudgetPct = preferMonthly ? rawMonthlyPct : rawDailyPct;
    const budgetPct = Math.min(100, rawBudgetPct);
    const budgetTone = budget.exceeded ? 'error' : rawBudgetPct >= 80 ? 'warn' : 'accent';
    const budgetValHTML = primaryCap > 0
      ? `${mcFormatTokens(primaryUsed)} <small>/ ${mcFormatTokens(primaryCap)}</small>`
      : `${mcFormatTokens(dailyUsed || monthlyUsed)} <small>uncapped</small>`;

    // Alert banner when budget exceeded or baseline blockers exist
    let alertHTML = '';
    if (budget.exceeded) {
      alertHTML += `<div class="mc-alert-banner">
        <div class="mc-alert-main">${mcIcon('warning', 17)}<div><strong>Project token budget exceeded (${mcEsc((budget.budgetAction || 'block').toUpperCase())})</strong><p>${mcEsc(budget.exceedReason || 'Scheduled automation dispatches are guarded until budget resets or cap is raised.')}</p></div></div>
        <button type="button" class="button small" data-mc-open-factory="${mcEsc(projId)}">Adjust budget</button>
      </div>`;
    }
    if (blockers.length) {
      alertHTML += `<div class="mc-alert-banner">
        <div class="mc-alert-main">${mcIcon('alert', 17)}<div><strong>${blockers.length} Baseline Alignment Blocker${blockers.length === 1 ? '' : 's'}</strong><p>${mcEsc(blockers[0].message || blockers[0].repository || 'Scheduled baseline merge requires human conflict resolution.')}</p></div></div>
        <button type="button" class="button small" data-mc-nav="aiSchedules">Inspect automations</button>
      </div>`;
    }

    // Hero KPI Strip (4 cards)
    const kpiHTML = `<section class="mc-kpi-grid" aria-label="Factory overview">
      <article class="mc-kpi-card">
        <div class="mc-kpi-top">
          <div class="mc-kpi-icon" data-tone="${slotTone}">${mcIcon('metric-running', 18)}</div>
          <div class="mc-kpi-meta">
            <span class="mc-kpi-label">Live Fleet &amp; Slots</span>
            <div class="mc-kpi-value">${occupied}${limit > 0 ? ` <small>/ ${limit} slots</small>` : ' <small>active</small>'}</div>
            <div class="mc-kpi-sub"><strong>${runningCount}</strong> running · <strong>${parked}</strong> parked · <strong>${queued}</strong> queued</div>
          </div>
        </div>
        <div class="mc-meter" aria-hidden="true"><div class="mc-meter-fill" data-tone="${slotTone}" style="width:${slotPct}%"></div></div>
        <div class="mc-kpi-foot">
          <span class="mc-kpi-sub">${snap.platformServerOnline !== false ? '<strong style="color:var(--hui-success)">Server Engine Online</strong>' : '<strong style="color:var(--hui-error)">Server Engine Offline</strong>'}${Number(snap.runnersTotal || 0) > 0 ? ` · +${Number(snap.runnersOnline || 0)}/${Number(snap.runnersTotal || 0)} VMs` : ''}</span>
          <button type="button" class="mc-link-btn" data-mc-nav="runners">Server Engine ${mcIcon('arrow-right', 12)}</button>
        </div>
      </article>

      <article class="mc-kpi-card">
        <div class="mc-kpi-top">
          <div class="mc-kpi-icon" data-tone="${overdue > 0 ? 'error' : waiting.length > 0 ? 'warn' : 'success'}">${mcIcon('pending-review', 18)}</div>
          <div class="mc-kpi-meta">
            <span class="mc-kpi-label">Team Review Queue</span>
            <div class="mc-kpi-value">${waiting.length} <small>awaiting</small></div>
            <div class="mc-kpi-sub">${overdue > 0 ? `<span class="is-alert">${overdue} overdue &gt; 1h</span>` : '0 overdue'} · <strong>${failed24h}</strong> failed (24h)</div>
          </div>
        </div>
        <div class="mc-meter" aria-hidden="true"><div class="mc-meter-fill" data-tone="${overdue > 0 ? 'error' : waiting.length > 0 ? 'warn' : 'success'}" style="width:${waiting.length ? Math.min(100, Math.max(12, Math.round((overdue / waiting.length) * 100))) : 0}%"></div></div>
        <div class="mc-kpi-foot">
          <span class="mc-kpi-sub">${waiting.length ? 'Human review bottleneck' : 'All gates clear'}</span>
          <button type="button" class="mc-link-btn" data-mc-nav="approvals">Open queue ${mcIcon('arrow-right', 12)}</button>
        </div>
      </article>

      <article class="mc-kpi-card">
        <div class="mc-kpi-top">
          <div class="mc-kpi-icon" data-tone="${holdoutScenarios > 0 ? 'success' : 'neutral'}">${mcIcon('sandbox-shield', 18)}</div>
          <div class="mc-kpi-meta">
            <span class="mc-kpi-label">Holdout Catch Rate</span>
            <div class="mc-kpi-value">${holdoutEvals > 0 ? `${Math.round(catchRate)}%` : '—'} <small>${holdoutScenarios} blind</small></div>
            <div class="mc-kpi-sub"><strong>${holdoutCaught}</strong> caught / <strong>${holdoutEvals}</strong> evaluated</div>
          </div>
        </div>
        <div class="mc-meter" aria-hidden="true"><div class="mc-meter-fill" data-tone="success" style="width:${holdoutEvals > 0 ? Math.min(100, Math.round(catchRate)) : 0}%"></div></div>
        <div class="mc-kpi-foot">
          <span class="mc-kpi-sub">${holdoutScenarios > 0 ? 'Blind scenarios enforced' : 'Add blind scenarios'}</span>
          <button type="button" class="mc-link-btn" data-mc-open-factory="${mcEsc(projId)}">Holdout suite ${mcIcon('arrow-right', 12)}</button>
        </div>
      </article>

      <article class="mc-kpi-card">
        <div class="mc-kpi-top">
          <div class="mc-kpi-icon" data-tone="${budgetTone}">${mcIcon('token', 18)}</div>
          <div class="mc-kpi-meta">
            <span class="mc-kpi-label">${mcEsc(budgetLabel)}</span>
            <div class="mc-kpi-value">${budgetValHTML}</div>
            <div class="mc-kpi-sub">${gov.serviceIdentityEnabled ? '<strong>Service bot</strong> active' : 'Personal token fallback'} · <strong>${Number(snap.sharedKnowledgeCount || 0)}</strong> shared KB</div>
          </div>
        </div>
        <div class="mc-meter" aria-hidden="true"><div class="mc-meter-fill" data-tone="${budgetTone}" style="width:${budgetPct}%"></div></div>
        <div class="mc-kpi-foot">
          <span class="mc-kpi-sub">${primaryCap > 0 ? `${rawBudgetPct}% used · ${mcEsc(budget.budgetAction || 'block')}` : 'No cap configured'}</span>
          <button type="button" class="mc-link-btn" data-mc-open-factory="${mcEsc(projId)}">Governance ${mcIcon('arrow-right', 12)}</button>
        </div>
      </article>
    </section>`;

    // Left Column — Panel 1: Waiting Reviews & Bottlenecks
    const waitingBodyHTML = waiting.length
      ? waiting.slice(0, 8).map(item => {
          const isParked = String(item.admission || '').toLowerCase() === 'parked';
          const rail = item.overdue ? 'error' : 'warn';
          return `<div class="mc-run-row" data-rail="${rail}">
            <div class="mc-run-main">
              <div class="mc-run-top">
                <strong class="mc-run-title" title="${mcEsc(item.title)}">${mcEsc(item.title)}</strong>
                ${mcTierBadge(item.gateDecision)}
                ${mcHoldoutBadge(item.gateDecision)}
                ${item.overdue ? '<span class="hui-badge" data-size="sm" data-tone="error"><span class="hui-badge-label">Overdue</span></span>' : ''}
                ${isParked ? '<span class="hui-badge" data-size="sm" data-tone="neutral"><span class="hui-badge-label">Slot parked</span></span>' : ''}
              </div>
              <div class="mc-run-meta">
                <span class="mc-mono">${mcEsc(item.issueId || item.runId)}</span>
                <span>${mcEsc(item.workflowName || 'LOOP')}${item.activeStep ? ` · ${mcEsc(item.activeStep)}` : ''}</span>
                <span>Reviewer: ${mcEsc(item.reviewerName || 'Unassigned')}</span>
                <span>Waiting ${mcEsc(mcWaitAge(item.updatedAt))}</span>
              </div>
            </div>
            <div class="mc-run-actions">
              ${!isParked ? `<button type="button" class="button small" data-mc-park="${mcEsc(item.runId)}" title="Release runner slot while keeping this review waiting">${mcIcon('pause', 13)} Park slot</button>` : ''}
              <button type="button" class="button small hui-btn-soft" data-mc-nav="approvals">Open review</button>
            </div>
          </div>`;
        }).join('')
      : `<div class="mc-empty">
          <div class="mc-empty-icon">${mcIcon('check', 18)}</div>
          <strong>Review queue is clear</strong>
          <p>No runs are stalled waiting for human review. Low-risk verified changes flow cleanly through Ship / Show / Ask.</p>
        </div>`;

    // Left Column — Panel 2: Refinery Merge Queue
    const mqTone = status => ({
      queued: 'neutral',
      rebasing: 'info',
      verifying: 'info',
      merging: 'info',
      conflict: 'error',
      resolving: 'warn',
      merged: 'success',
      failed: 'error',
      cancelled: 'neutral',
    }[String(status || '').toLowerCase()] || 'neutral');
    const mqRail = status => ({
      conflict: 'error',
      failed: 'error',
      resolving: 'warn',
      rebasing: 'info',
      verifying: 'info',
      merging: 'info',
      merged: 'success',
    }[String(status || '').toLowerCase()] || 'neutral');
    const mqModeLabel = mqSummary.mode === 'gitlab_train' ? 'GitLab Merge Train' : 'Orqestra Queue';
    const refineryBodyHTML = mqItems.length
      ? mqItems.slice(0, 8).map(it => {
          const st = String(it.status || 'queued').toLowerCase();
          const active = ['queued', 'rebasing', 'verifying', 'merging', 'conflict', 'resolving'].includes(st);
          const ciTone = it.ciStatus === 'passed' ? 'success' : it.ciStatus === 'failed' ? 'error' : it.ciStatus === 'running' ? 'info' : 'neutral';
          const hoTone = it.holdoutStatus === 'passed' ? 'success' : it.holdoutStatus === 'failed' ? 'error' : 'neutral';
          const filesHTML = Array.isArray(it.conflictFiles) && it.conflictFiles.length
            ? `<div class="mc-mq-files">${it.conflictFiles.map(f => `<span class="mc-mq-file">${mcEsc(f)}</span>`).join('')}</div>`
            : '';
          const specHTML = it.specContext
            ? `<details class="mc-spec-brief"><summary>Spec-Aware Conflict Resolution Brief${it.conflictAttempts ? ` · attempt ${it.conflictAttempts}` : ''}</summary><pre>${mcEsc(it.specContext)}</pre></details>`
            : '';
          const tier = String(it.autonomyTier || 'show').toLowerCase();
          const tierTone = tier === 'ship' ? 'success' : tier === 'ask' ? 'warn' : 'accent';
          return `<div class="mc-run-row" data-rail="${mqRail(st)}">
            <div class="mc-run-main">
              <div class="mc-run-top">
                ${active ? `<span class="mc-mq-pos">#${Number(it.position || 1)}</span>` : ''}
                <strong class="mc-run-title" title="${mcEsc(it.title)}">${mcEsc(it.title)}</strong>
                <span class="hui-badge" data-size="sm" data-tone="${mqTone(st)}"><span class="hui-badge-label">${mcEsc(st)}</span></span>
                <span class="hui-badge" data-size="sm" data-tone="${tierTone}"><span class="hui-badge-label">${tier.toUpperCase()}</span></span>
                <span class="hui-badge" data-size="sm" data-tone="${ciTone}"><span class="hui-badge-label">CI: ${mcEsc(it.ciStatus || 'unknown')}</span></span>
                <span class="hui-badge" data-size="sm" data-tone="${hoTone}"><span class="hui-badge-label">Holdout: ${mcEsc(it.holdoutStatus || 'pending')}</span></span>
              </div>
              <div class="mc-run-meta">
                ${it.mrIid ? `<span class="mc-mono">!${it.mrIid}</span>` : ''}
                ${it.sourceBranch ? `<span class="mc-mono">${mcEsc(it.sourceBranch)} → ${mcEsc(it.targetBranch || 'main')}</span>` : `<span class="mc-mono">→ ${mcEsc(it.targetBranch || 'main')}</span>`}
                ${it.lastError ? `<span style="color:var(--hui-error)">${mcEsc(it.lastError)}</span>` : ''}
              </div>
              ${filesHTML}
              ${specHTML}
            </div>
            <div class="mc-run-actions">
              ${st === 'conflict' ? `<button type="button" class="button small hui-btn-soft" data-mc-mq-resolve="${mcEsc(it.id)}" data-mc-mq-proj="${mcEsc(it.projectId)}">${mcIcon('sparkles', 13)} Resolve with Spec</button>` : ''}
              ${st === 'queued' && Number(it.position) > 1 ? `<button type="button" class="button small" data-mc-mq-promote="${mcEsc(it.id)}" data-mc-mq-proj="${mcEsc(it.projectId)}">Promote</button>` : ''}
              ${(st === 'conflict' || st === 'failed' || st === 'resolving') ? `<button type="button" class="button small" data-mc-mq-retry="${mcEsc(it.id)}" data-mc-mq-proj="${mcEsc(it.projectId)}">Retry</button>` : ''}
              ${active ? `<button type="button" class="button small" data-mc-mq-cancel="${mcEsc(it.id)}" data-mc-mq-proj="${mcEsc(it.projectId)}">Dequeue</button>` : ''}
            </div>
          </div>`;
        }).join('')
      : `<div class="mc-empty">
          <div class="mc-empty-icon">${mcIcon('branch', 18)}</div>
          <strong>Merge queue is clear</strong>
          <p>${mqSummary.enabled ? 'Approved and Ship-tier GitLab MRs will serialize here for speculative rebase, Holdout re-check, and conflict-safe merge.' : 'Enable Refinery Merge Queue in Project Factory settings to sequence concurrent MRs and auto-resolve conflicts using Requirement Specs.'}</p>
        </div>`;

    const refineryPanelHTML = `<section class="mc-panel">
      <div class="mc-panel-head">
        <div class="mc-panel-title-wrap">
          <h2>Refinery Merge Queue</h2>
          <span class="mc-count-pill ${mqSummary.conflict > 0 ? 'is-error' : mqSummary.activeTotal > 0 ? 'is-warn' : ''}">${mqSummary.activeTotal}</span>
          <span class="hui-badge" data-size="sm" data-tone="${mqSummary.enabled ? 'accent' : 'neutral'}"><span class="hui-badge-label">${mcEsc(mqSummary.enabled ? mqModeLabel : 'Off')}</span></span>
        </div>
        <div class="mc-panel-actions">
          ${projId && mqSummary.activeTotal > 0 ? `<button type="button" class="button small hui-btn-soft" data-mc-mq-process="${mcEsc(projId)}">${mcIcon('play', 12)} Process queue</button>` : ''}
          <button type="button" class="mc-link-btn" data-mc-open-factory="${mcEsc(projId)}">Configure ${mcIcon('arrow-right', 12)}</button>
        </div>
      </div>
      <div class="mc-mq-strip">
        <span><strong>${mqSummary.queued}</strong> queued</span>
        <span><strong>${mqSummary.verifying}</strong> verifying</span>
        <span><strong${mqSummary.conflict > 0 ? ' style="color:var(--hui-error)"' : ''}>${mqSummary.conflict}</strong> conflict</span>
        <span><strong>${mqSummary.resolving}</strong> resolving</span>
        <span><strong>${mqSummary.merged24h}</strong> merged (24h)</span>
      </div>
      <div class="mc-panel-body">${refineryBodyHTML}</div>
    </section>`;

    // Left Column — Panel 3: Active Running & Queued Fleet
    const fleetBodyHTML = activeRuns.length
      ? activeRuns.slice(0, 8).map(item => {
          const running = item.status === 'running';
          return `<div class="mc-run-row" data-rail="${running ? 'info' : 'neutral'}">
            <div class="mc-run-main">
              <div class="mc-run-top">
                <strong class="mc-run-title" title="${mcEsc(item.title)}">${mcEsc(item.title)}</strong>
                <span class="hui-badge" data-size="sm" data-tone="${running ? 'info' : 'neutral'}"><span class="hui-lamp"></span><span class="hui-badge-label">${running ? 'Running' : 'Queued'}</span></span>
                ${item.admission ? `<span class="hui-badge" data-size="sm" data-tone="neutral"><span class="hui-badge-label">${mcEsc(item.admission)}</span></span>` : ''}
              </div>
              <div class="mc-run-meta">
                <span class="mc-mono">${mcEsc(item.issueId || item.runId)}</span>
                <span>${mcEsc(item.workflowName || 'LOOP')}${item.activeStep ? ` · ${mcEsc(item.activeStep)}` : ''}</span>
                <span>Updated ${mcEsc(typeof relativeTime === 'function' ? relativeTime(item.updatedAt) : mcWaitAge(item.updatedAt))}</span>
              </div>
            </div>
            <div class="mc-run-actions">
              <button type="button" class="button small" data-mc-open-run="${mcEsc(item.runId)}">Inspect run</button>
            </div>
          </div>`;
        }).join('')
      : `<div class="mc-empty">
          <div class="mc-empty-icon">${mcIcon('run-live', 18)}</div>
          <strong>Fleet is idle</strong>
          <p>No LOOP executions are actively running right now. Dispatch from Requirements or trigger via GitLab label intake.</p>
        </div>`;

    // Right Column — Panel 3: Autonomy Tier Distribution
    const shipPct = totalDecisions > 0 ? Math.round((autonomy.ship / totalDecisions) * 100) : 0;
    const showPct = totalDecisions > 0 ? Math.round((autonomy.show / totalDecisions) * 100) : 0;
    const askPct = totalDecisions > 0 ? Math.max(0, 100 - shipPct - showPct) : 0;

    const autonomyHTML = `<section class="mc-panel">
      <div class="mc-panel-head">
        <div class="mc-panel-title-wrap">
          <h2>Autonomy Distribution</h2>
          <span class="mc-count-pill">${totalDecisions}</span>
        </div>
        <button type="button" class="mc-link-btn" data-mc-open-factory="${mcEsc(projId)}">Policy ${mcIcon('arrow-right', 12)}</button>
      </div>
      <div class="mc-panel-body">
        <div class="mc-autonomy-bar" role="img" aria-label="Ship ${shipPct}%, Show ${showPct}%, Ask ${askPct}%">
          ${totalDecisions > 0 ? `
            ${autonomy.ship ? `<div class="mc-autonomy-seg is-ship" style="width:${shipPct}%"></div>` : ''}
            ${autonomy.show ? `<div class="mc-autonomy-seg is-show" style="width:${showPct}%"></div>` : ''}
            ${autonomy.ask ? `<div class="mc-autonomy-seg is-ask" style="width:${askPct}%"></div>` : ''}
          ` : ''}
        </div>
        <div class="mc-autonomy-rows">
          <div class="mc-autonomy-row">
            <span class="mc-tier-dot is-ship"></span>
            <div class="mc-tier-info"><strong>Ship · Auto-verified</strong><span>Small diffs passing all blind holdouts</span></div>
            <div class="mc-tier-val">${Number(autonomy.ship || 0)}<small>${shipPct}%</small></div>
          </div>
          <div class="mc-autonomy-row">
            <span class="mc-tier-dot is-show"></span>
            <div class="mc-tier-info"><strong>Show · Evidence Bundle</strong><span>1-reviewer approval with diff + holdout report</span></div>
            <div class="mc-tier-val">${Number(autonomy.show || 0)}<small>${showPct}%</small></div>
          </div>
          <div class="mc-autonomy-row">
            <span class="mc-tier-dot is-ask"></span>
            <div class="mc-tier-info"><strong>Ask · Strict CODEOWNERS</strong><span>Sensitive paths, test deletions, or holdout failure</span></div>
            <div class="mc-tier-val">${Number(autonomy.ask || 0)}<small>${askPct}%</small></div>
          </div>
        </div>
      </div>
    </section>`;

    // Right Column — Panel 4: Governance & Integrations Readiness
    const dailyPct = dailyCap > 0 ? Math.min(100, Math.round((dailyUsed / dailyCap) * 100)) : 0;
    const monthlyPct = monthlyCap > 0 ? Math.min(100, Math.round((monthlyUsed / monthlyCap) * 100)) : 0;
    const readinessHTML = `<section class="mc-panel">
      <div class="mc-panel-head">
        <div class="mc-panel-title-wrap">
          <h2>Governance &amp; Integrations</h2>
        </div>
        <button type="button" class="mc-link-btn" data-mc-open-factory="${mcEsc(projId)}">Configure ${mcIcon('arrow-right', 12)}</button>
      </div>
      <div class="mc-budget-meters">
        <div class="mc-budget-line">
          <div class="mc-budget-line-head">
            <span>Daily token spend</span>
            <code>${mcFormatTokens(dailyUsed)} / ${dailyCap > 0 ? mcFormatTokens(dailyCap) : '∞'}</code>
          </div>
          <div class="mc-meter"><div class="mc-meter-fill" data-tone="${dailyPct >= 100 ? 'error' : dailyPct >= 80 ? 'warn' : 'accent'}" style="width:${dailyPct}%"></div></div>
        </div>
        <div class="mc-budget-line">
          <div class="mc-budget-line-head">
            <span>Monthly token spend</span>
            <code>${mcFormatTokens(monthlyUsed)} / ${monthlyCap > 0 ? mcFormatTokens(monthlyCap) : '∞'}</code>
          </div>
          <div class="mc-meter"><div class="mc-meter-fill" data-tone="${monthlyPct >= 100 ? 'error' : monthlyPct >= 80 ? 'warn' : 'info'}" style="width:${monthlyPct}%"></div></div>
        </div>
      </div>
      <div class="mc-readiness-list">
        <div class="mc-readiness-row">
          <div class="mc-readiness-left">
            <strong>Spec Kit &amp; Constitution</strong>
            <span>${specSummary.constitutionConfigured ? `Constitution v${Number(specSummary.constitutionVersion) || 1}${specSummary.strictGateEnabled ? ' · Strict Sign-off Gate' : ''}` : 'Starter Constitution v1'} · ${Number(specSummary.signedOff || 0)} signed off · ${Number(specSummary.inReview || 0) + Number(specSummary.draft || 0)} draft · ${Number(specSummary.lockedHoldouts || 0)} spec holdouts</span>
          </div>
          <div class="mc-readiness-right">
            <span class="hui-badge" data-size="sm" data-tone="${specSummary.strictGateEnabled ? 'info' : specSummary.signedOff > 0 ? 'success' : 'neutral'}"><span class="hui-badge-label">${specSummary.strictGateEnabled ? 'Strict Gate' : specSummary.signedOff > 0 ? `${specSummary.signedOff} signed` : 'Ready'}</span></span>
            <button type="button" class="mc-link-btn" data-mc-nav="issues">Specs</button>
          </div>
        </div>
        <div class="mc-readiness-row">
          <div class="mc-readiness-left">
            <strong>GitLab Service Identity</strong>
            <span>${gov.serviceIdentityEnabled ? `${mcEsc(gov.serviceAccountName || 'Factory bot')}${gov.gitlabHost ? ` · ${mcEsc(gov.gitlabHost)}` : ''}` : 'Using member personal GitLab tokens'}</span>
          </div>
          <div class="mc-readiness-right">
            <span class="hui-badge" data-size="sm" data-tone="${gov.serviceIdentityEnabled && gov.gitlabTokenConfigured ? 'success' : 'neutral'}"><span class="hui-badge-label">${gov.serviceIdentityEnabled && gov.gitlabTokenConfigured ? 'Active' : 'Fallback'}</span></span>
          </div>
        </div>
        <div class="mc-readiness-row">
          <div class="mc-readiness-left">
            <strong>Project-Shared Knowledge</strong>
            <span>${Number(snap.sharedKnowledgeCount || 0)} read-only team connector${Number(snap.sharedKnowledgeCount || 0) === 1 ? '' : 's'} accessible to all squad members</span>
          </div>
          <div class="mc-readiness-right">
            <button type="button" class="mc-link-btn" data-mc-nav="knowledge">View</button>
          </div>
        </div>
        <div class="mc-readiness-row">
          <div class="mc-readiness-left">
            <strong>Telegram Review Bot</strong>
            <span>${snap.telegramBotConfigured ? `${mcEsc(snap.telegramBotHandle || snap.telegramBotName || 'Telegram Bot')}${snap.telegramTargetName ? ` · ${mcEsc(snap.telegramTargetName)}` : ' · Send /start to link chat'}` : 'Connect a Telegram bot for 24/7 review & conflict alerts'}</span>
          </div>
          <div class="mc-readiness-right">
            ${snap.telegramBotConfigured && snap.telegramBotId ? `<button type="button" class="button small hui-btn-soft" data-mc-test-telegram="${mcEsc(snap.telegramBotId)}">Test alert</button>` : ''}
            <button type="button" class="mc-link-btn" data-mc-nav="bots">${snap.telegramBotConfigured ? 'Manage' : 'Connect'}</button>
          </div>
        </div>
        <div class="mc-readiness-row">
          <div class="mc-readiness-left">
            <strong>Refinery Merge Queue</strong>
            <span>${mqSummary.enabled ? `${mcEsc(mqModeLabel)} · ${mqSummary.activeTotal} active · ${mqSummary.merged24h} merged (24h)` : 'Disabled — MRs merge manually or via direct MWPS'}</span>
          </div>
          <div class="mc-readiness-right">
            <span class="hui-badge" data-size="sm" data-tone="${mqSummary.conflict > 0 ? 'error' : mqSummary.enabled ? 'success' : 'neutral'}"><span class="hui-badge-label">${mqSummary.conflict > 0 ? `${mqSummary.conflict} conflict` : mqSummary.enabled ? 'Active' : 'Off'}</span></span>
          </div>
        </div>
        <div class="mc-readiness-row">
          <div class="mc-readiness-left">
            <strong>GitLab Webhooks</strong>
            <span>Real-time MR @orqestra commands, CI auto-repair, and label intake</span>
          </div>
          <div class="mc-readiness-right">
            <span class="hui-badge" data-size="sm" data-tone="${snap.webhooksEnabled ? 'success' : 'neutral'}"><span class="hui-badge-label">${snap.webhooksEnabled ? 'Enabled' : 'Off'}</span></span>
          </div>
        </div>
      </div>
      ${deliveries.length ? `<div class="mc-wh-feed">
        <div class="mc-wh-title">Recent GitLab webhook events</div>
        ${deliveries.slice(0, 5).map(d => `<div class="mc-wh-item">
          <span class="hui-badge" data-size="sm" data-tone="${d.status === 'processed' ? 'success' : d.status === 'failed' ? 'error' : 'neutral'}"><span class="hui-badge-label">${mcEsc(d.status)}</span></span>
          <code class="mc-mono">${mcEsc(d.eventType || d.action || 'event')}</code>
          <span class="mc-wh-sum" title="${mcEsc(d.summary || '')}">${mcEsc(d.summary || d.action || '—')}</span>
          <span class="mc-mono" style="color:var(--hui-tertiary)">${mcEsc(typeof relativeTime === 'function' ? relativeTime(d.createdAt) : '')}</span>
        </div>`).join('')}
      </div>` : ''}
    </section>`;

    body.innerHTML = `
      ${alertHTML}
      ${kpiHTML}
      <div class="mc-ops-grid">
        <div class="mc-col">
          <section class="mc-panel">
            <div class="mc-panel-head">
              <div class="mc-panel-title-wrap">
                <h2>Waiting for Human Decision</h2>
                <span class="mc-count-pill ${overdue > 0 ? 'is-error' : waiting.length > 0 ? 'is-warn' : ''}">${waiting.length}</span>
              </div>
              <button type="button" class="mc-link-btn" data-mc-nav="approvals">All reviews ${mcIcon('arrow-right', 12)}</button>
            </div>
            <div class="mc-panel-body">${waitingBodyHTML}</div>
          </section>
          ${refineryPanelHTML}
          <section class="mc-panel">
            <div class="mc-panel-head">
              <div class="mc-panel-title-wrap">
                <h2>Live Running &amp; Queued Fleet</h2>
                <span class="mc-count-pill">${activeRuns.length}</span>
              </div>
              <button type="button" class="mc-link-btn" data-mc-nav="runs">Pipeline runs ${mcIcon('arrow-right', 12)}</button>
            </div>
            <div class="mc-panel-body">${fleetBodyHTML}</div>
          </section>
        </div>
        <div class="mc-col">
          ${autonomyHTML}
          ${readinessHTML}
        </div>
      </div>
    `;

    bindMissionBody(body);
    window.AgentFlowHarnessIcons?.hydrate?.(body);
  }

  function bindMissionBody(body) {
    body.querySelectorAll('[data-mc-nav]').forEach(btn => {
      btn.onclick = () => {
        if (typeof switchView === 'function') switchView(btn.dataset.mcNav);
      };
    });
    body.querySelectorAll('[data-mc-open-factory]').forEach(btn => {
      btn.onclick = () => mcOpenProjectFactory(btn.dataset.mcOpenFactory);
    });
    body.querySelectorAll('[data-mc-open-run]').forEach(btn => {
      btn.onclick = () => mcOpenRun(btn.dataset.mcOpenRun);
    });
    body.querySelectorAll('[data-mc-retry]').forEach(btn => {
      btn.onclick = () => refreshMissionControl(false);
    });
    body.querySelectorAll('[data-mc-park]').forEach(btn => {
      btn.onclick = async () => {
        const runId = btn.dataset.mcPark;
        btn.disabled = true;
        try {
          await api(`/api/runs/${encodeURIComponent(runId)}/park`, { method: 'POST' });
          toast('Runner slot released — review remains in queue', 'ok');
          await refreshMissionControl(true);
        } catch (err) {
          toast(err.message || 'Failed to park run slot', 'err');
          btn.disabled = false;
        }
      };
    });
    body.querySelectorAll('[data-mc-test-telegram]').forEach(btn => {
      btn.onclick = async () => {
        const botId = btn.dataset.mcTestTelegram;
        btn.disabled = true;
        try {
          const res = await api(`/api/notification-bots/${encodeURIComponent(botId)}/test`, { method: 'POST', body: '{}' });
          toast(`Telegram alert sent to ${res?.targetName || 'chat'}`, 'ok');
          await refreshMissionControl(true);
        } catch (err) {
          toast(err.message || 'Telegram test failed', 'err');
        } finally {
          btn.disabled = false;
        }
      };
    });
    body.querySelectorAll('[data-mc-mq-process]').forEach(btn => {
      btn.onclick = async () => {
        const pid = btn.dataset.mcMqProcess;
        btn.disabled = true;
        try {
          const res = await api(`/api/projects/${encodeURIComponent(pid)}/merge-queue/process`, { method: 'POST' });
          toast(res?.detail || `Refinery step: ${res?.action || 'done'}`, res?.action?.includes('fail') || res?.action?.includes('conflict') ? 'warn' : 'ok');
          await refreshMissionControl(true);
        } catch (err) {
          toast(err.message || 'Failed to process merge queue', 'err');
          btn.disabled = false;
        }
      };
    });
    body.querySelectorAll('[data-mc-mq-resolve]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.mcMqResolve, pid = btn.dataset.mcMqProj;
        btn.disabled = true;
        try {
          const res = await api(`/api/projects/${encodeURIComponent(pid)}/merge-queue/items/${encodeURIComponent(id)}/resolve-conflict`, { method: 'POST' });
          toast(res?.reworkDispatched ? 'Spec-Aware Conflict Resolution dispatched to coding LOOP' : 'Dual-spec conflict resolution brief prepared', 'ok');
          await refreshMissionControl(true);
        } catch (err) {
          toast(err.message || 'Failed to launch conflict resolution', 'err');
          btn.disabled = false;
        }
      };
    });
    body.querySelectorAll('[data-mc-mq-promote]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.mcMqPromote, pid = btn.dataset.mcMqProj;
        btn.disabled = true;
        try {
          await api(`/api/projects/${encodeURIComponent(pid)}/merge-queue/items/${encodeURIComponent(id)}/promote`, { method: 'POST' });
          toast('Promoted MR to front of merge queue', 'ok');
          await refreshMissionControl(true);
        } catch (err) {
          toast(err.message || 'Failed to promote item', 'err');
          btn.disabled = false;
        }
      };
    });
    body.querySelectorAll('[data-mc-mq-retry]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.mcMqRetry, pid = btn.dataset.mcMqProj;
        btn.disabled = true;
        try {
          await api(`/api/projects/${encodeURIComponent(pid)}/merge-queue/items/${encodeURIComponent(id)}/retry`, { method: 'POST' });
          toast('Re-queued MR for Refinery verification', 'ok');
          await refreshMissionControl(true);
        } catch (err) {
          toast(err.message || 'Failed to retry item', 'err');
          btn.disabled = false;
        }
      };
    });
    body.querySelectorAll('[data-mc-mq-cancel]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.mcMqCancel, pid = btn.dataset.mcMqProj;
        if (!await afConfirm({ title: 'Dequeue Merge Request', message: 'Remove this Merge Request from the Refinery Merge Queue?', danger: true, confirmText: 'Dequeue' })) return;
        btn.disabled = true;
        try {
          await api(`/api/projects/${encodeURIComponent(pid)}/merge-queue/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
          toast('Removed MR from merge queue', 'ok');
          await refreshMissionControl(true);
        } catch (err) {
          toast(err.message || 'Failed to dequeue item', 'err');
          btn.disabled = false;
        }
      };
    });
  }

  function bindMissionHeader() {
    const refreshBtn = document.getElementById('refreshMission');
    if (refreshBtn && !refreshBtn.dataset.mcBound) {
      refreshBtn.dataset.mcBound = '1';
      refreshBtn.onclick = () => refreshMissionControl(false);
    }
    const scopeBar = document.getElementById('mcScopeBar');
    if (scopeBar && !scopeBar.dataset.mcBound) {
      scopeBar.dataset.mcBound = '1';
      scopeBar.querySelectorAll('[data-mc-scope]').forEach(btn => {
        btn.onclick = () => {
          mcState.scope = btn.dataset.mcScope === 'all' ? 'all' : 'project';
          refreshMissionControl(false);
        };
      });
    }
  }

  async function refreshMissionControl(silent = false) {
    bindMissionHeader();
    const seq = ++mcState.reqSeq;
    const proj = mcCurrentProject();
    const useProject = mcState.scope === 'project' && proj;
    const query = useProject ? `?projectId=${encodeURIComponent(proj.id)}` : '';
    mcState.loading = true;
    mcState.error = '';
    if (!silent || !mcState.snapshot) renderMissionSnapshot();
    else mcUpdateLiveState();
    try {
      const snap = await api(`/api/mission-control${query}`, { silent: true });
      if (seq !== mcState.reqSeq) return;
      mcState.snapshot = snap;
      mcState.lastUpdatedAt = new Date();
      mcState.error = '';
    } catch (err) {
      if (seq !== mcState.reqSeq) return;
      mcState.error = err?.message || 'Failed to load Mission Control';
      if (!silent) toast(mcState.error, 'err');
    } finally {
      if (seq === mcState.reqSeq) {
        mcState.loading = false;
        renderMissionSnapshot();
      }
    }
  }

  function renderMissionControl(opts) {
    bindMissionHeader();
    refreshMissionControl(Boolean(opts?.silent));
  }

  window.renderMissionControl = renderMissionControl;
  window.refreshMissionControl = refreshMissionControl;
})();
