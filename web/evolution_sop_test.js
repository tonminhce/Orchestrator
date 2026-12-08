const assert = require('node:assert/strict');
const path = require('node:path');
const { createDOM } = require('./hui_fake_dom');

(async () => {
  const dom = createDOM();
  const w = dom.window;
  w.$ = s => dom.document.querySelector(s);
  w.$$ = s => [...dom.document.querySelectorAll(s)];
  w.escapeHTML = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  w.state = { projectFilter: 'p' };
  w.relativeTime = () => "just now";
  w.toast = () => {};
  w.kbBadge = (text, tone) => `<span class="hui-badge" data-tone="${tone || ''}">${text}</span>`;
  // lfT falls back to the Chinese copy in its absence; the fake DOM has no i18n scripts.
  w.lfT = zh => zh;
  w.kbCaption = text => `<p class="kb-caption">${text}</p>`;
  w.kbPanel = (head, body) => `<section class="kb-panel">${head}${body}</section>`;
  w.kbPanelTitle = (title, meta) => `<h3>${title}${meta ? ` <span>${meta}</span>` : ''}</h3>`;
  w.kbText = (t, d) => `<div><strong>${t}</strong><p>${d || ''}</p></div>`;
  w.kbValue = v => `<span>${v}</span>`;
  w.kbRow = (l, r) => `<div class="kb-row">${l}${r || ''}</div>`;
  w.kbDrawerIsOpen = () => false;
  w.kbDrawerClose = () => {};
  w.afConfirm = async () => true;
  w.afPrompt = async () => 'ok';
  w.history = { state: null, pushState() {}, replaceState() {}, back() {} };
  w.location = { hash: '#/evolution' };

  let boundModel = null;
  w.AgentFlowAssistantModels = {
    featurePickerHTML: name => `<select data-feature-executor></select><select data-feature-model name="${name || ''}"><option value="claude-code:sonnet-4" selected>Sonnet 4</option></select>`,
    bindFeaturePicker: (host, opts) => { boundModel = opts; return Promise.resolve(); },
  };

  for (const file of [
    'evolution.js',
    'app/evolution-simple.js',
    'app/evolution-review.js',
    'app/evolution-story.js',
    'app/evolution-home.js',
    'app/evolution-sop.js',
  ]) {
    dom.load(path.join(__dirname, file));
  }

  const api = dom.run('({evo, evoSOPState, evoHomeHTML, evoSOPDetailHTML, evoSOPAssertDialogHTML, evoSOPOpenAssertDialog, evoSOPGenerateAssertions, evoSOPSaveAssertions, evoSOPOpenPrefDialog, evoSOPPrefMove, evoSOPPrefToggle, evoSOPPrefApplyPreset, evoSOPSyncPrefModelUI, evoSOPSavePolicy})');
  const { evo } = api;
  evo.projectId = 'p';
  evo.overview = {
    health: [],
    sopDetection: { enabled: true, model: 'claude-sonnet-4' },
    sops: [
      {
        workflowId: 'wf-bug',
        workflowName: 'Auto bug fix',
        description: 'Locate and fix production defects',
        currentVersion: 'v3',
        enabled: true,
        preferences: ['tokens', 'tools'],
        batchSize: 10,
        model: 'codex:gpt-5',
        stage: 'gray',
        pendingRuns: 4,
        lastRunNote: "Last run · all succeeded, no anomalies",
        latestMetrics: { runs: 10, totalTokens: 480000, avgTokens: 48000, totalTools: 110, avgTools: 11, avgDuration: 72, cleanCount: 9, cleanRate: 0.9, score: 88, scoredRuns: 10, scoreSource: 'eval' },
        activeProposalId: 'evp-gray',
      },
      {
        workflowId: 'wf-feat',
        workflowName: 'Requirement delivery',
        currentVersion: 'v2',
        enabled: true,
        preferences: ['tokens', 'clean'],
        batchSize: 15,
        stage: 'optimize',
        pendingRuns: 15,
        lastRunNote: 'Last 1 run · LOOP trace efficiency anomaly',
        latestMetrics: { runs: 15, totalTokens: 1200000, avgTokens: 80000, totalTools: 300, avgTools: 20, avgDuration: 140, cleanCount: 11, cleanRate: 0.7333, score: 74, scoredRuns: 15, scoreSource: 'heuristic' },
        activeProposalId: 'evp-opt',
      },
      {
        workflowId: 'wf-doc',
        workflowName: 'Release notes summary',
        currentVersion: 'v1',
        enabled: false,
        preferences: ['duration'],
        batchSize: 5,
        stage: 'monitor',
        pendingRuns: 2,
        lastRunNote: "Last run · all succeeded, no anomalies",
        latestMetrics: { runs: 5, totalTokens: 150000, avgTokens: 30000, totalTools: 30, avgTools: 6, avgDuration: 35, cleanCount: 5, cleanRate: 1, score: 94, scoredRuns: 5, scoreSource: 'heuristic' },
      },
    ],
  };

  // 1. Home view has NO top auto-detection bar and NO round-progress column.
  const homeHTML = api.evoHomeHTML();
  assert.match(homeHTML, /evo-sop-home/);
  assert.doesNotMatch(homeHTML, /evo-sop-detect-bar/, 'home must not show redundant auto-detection banner');
  assert.match(homeHTML, /Auto bug fix/);
  assert.match(homeHTML, /Requirement delivery/);
  assert.match(homeHTML, /Fewer tokens › Fewer tool calls/);
  assert.match(homeHTML, /Every 15 runs/);
  assert.match(homeHTML, /Monitoring/);
  assert.match(homeHTML, /Optimizing/);
  assert.match(homeHTML, /Canary/);
  assert.doesNotMatch(homeHTML, /Round progress/, 'home table must not show current round progress column');
  assert.match(homeHTML, /evo-sop-dialog-close/, 'preference dialog uses dedicated neutral close icon button');

  // 2. Detail view has NO config bar, renders 5 core metrics, lifecycle callout, version & gray tabs, and side-by-side split diff.
  const detailPayload = {
    ...evo.overview.sops[0],
    versions: [
      { version: 'v2', current: false, metrics: { runs: 10, totalTokens: 760000, avgTokens: 76000, totalTools: 210, avgTools: 21, avgDuration: 110, cleanCount: 7, cleanRate: 0.7, score: 72, scoredRuns: 10, scoreSource: 'eval' } },
      { version: 'v3', current: true, metrics: { runs: 10, totalTokens: 480000, avgTokens: 48000, totalTools: 110, avgTools: 11, avgDuration: 72, cleanCount: 9, cleanRate: 0.9, score: 88, scoredRuns: 10, scoreSource: 'eval' } },
    ],
    grayRounds: [
      {
        proposalId: 'evp-gray',
        baseVersion: 'v3',
        target: 'v4',
        status: 'passed',
        percent: 50,
        minRuns: 5,
        control: { runs: 5, avgTokens: 48000, avgTools: 11, avgDuration: 72, cleanRate: 0.8, score: 86 },
        candidate: { runs: 5, avgTokens: 35000, avgTools: 8, avgDuration: 55, cleanRate: 1, score: 93 },
        recentRuns: [{ runId: 'run-gray-1', group: 'candidate', tokens: 34000, tools: 7, duration: 52, clean: true, score: 94 }],
      },
    ],
    activeProposal: {
      id: 'evp-gray',
      status: 'canary',
      title: 'Compress context to reduce repeated lookups',
      canary: { percent: 50, minRuns: 5, status: 'passed', control: { runs: 5 }, canary: { runs: 5 } },
    },
    batchMetrics: { runs: 10, totalTokens: 480000, avgTokens: 48000, totalTools: 110, avgTools: 11, avgDuration: 72, cleanCount: 9, cleanRate: 0.9, score: 88 },
    problems: [{ key: 'tools', title: 'Repeated grep tool calls', detail: 'Called 7 times in a row in one step', fix: 'Read index first before targeted search', hits: 7, runs: 4 }],
    changeFiles: [{ path: 'roles/coder.md', assetName: 'Developer', lines: [['ctx', 'Step 1'], ['del', 'Global grep'], ['add', 'Check index first']] }],
  };

  const trendHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'versions', metric: 'score', fileIndex: 0, diffMode: 'split', detail: detailPayload });
  assert.doesNotMatch(trendHTML, /evo-sop-config-bar/, 'detail view must not show redundant config bar');
  assert.match(trendHTML, /v3 live/);
  assert.match(trendHTML, /LOOP score/);
  assert.match(trendHTML, /Avg tokens/);
  assert.match(trendHTML, /Avg tool calls/);
  assert.match(trendHTML, /Avg run time/);
  assert.match(trendHTML, /First-pass success rate/);
  assert.match(trendHTML, /Average evaluation score of the last 10 runs/);
  assert.match(trendHTML, /P1 main goal/, 'detail view must badge the P1 preference KPI card');
  assert.match(trendHTML, /Publish v4/);

  const grayHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'gray', metric: 'score', fileIndex: 0, expandedGray: 'evp-gray', detail: detailPayload });
  assert.match(grayHTML, /v3 → v4/);
  assert.match(grayHTML, /run-gray-1/);
  assert.match(grayHTML, /Candidate/);

  // A rolled-back round must say Rolled back in the table, not a raw status token.
  const rolledDetail = { ...detailPayload, grayRounds: [{ ...detailPayload.grayRounds[0], status: 'rolled_back' }] };
  const rolledHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'gray', metric: 'score', detail: rolledDetail });
  assert.match(rolledHTML, /Rolled back/, 'rolled-back gray round must render Rolled back');
  assert.doesNotMatch(rolledHTML, />rolled_back</, 'rolled-back round must not leak the raw status token');

  const changeHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'change', scope: 'versions', metric: 'score', fileIndex: 0, diffMode: 'split', detail: detailPayload });
  assert.match(changeHTML, /Repeated grep tool calls/);
  assert.match(changeHTML, /roles\/coder\.md/);
  assert.match(changeHTML, /evo-sop-split-diff/, 'change tab defaults to side-by-side split diff');
  assert.match(changeHTML, /Before \(original\)/);
  assert.match(changeHTML, /After \(candidate\)/);
  assert.match(changeHTML, /Global grep/);
  assert.match(changeHTML, /Check index first/);

  // 2b. External Chatbot edit renders badge on version table and split diff when no RSI proposal is active.
  const chatbotDetail = {
    ...detailPayload,
    stage: 'monitor',
    activeProposal: null,
    lastProposal: null,
    changeFiles: [],
    versions: [
      { version: 'v3', current: false, assetKind: 'agent', assetId: 'coder', assetName: 'Developer', rollbackVersion: 1, metrics: { runs: 5, avgTokens: 70000, avgTools: 18, avgDuration: 95, cleanRate: 0.6, score: 68 } },
      { version: 'v3 · Chatbot', current: true, source: 'chatbot', changeNote: 'Chatbot edited "Developer"', metrics: { runs: 3, avgTokens: 42000, avgTools: 9, avgDuration: 55, cleanRate: 1, score: 92 } },
    ],
    assets: [{ kind: 'agent', id: 'coder', name: 'Developer', currentVersion: 2, versionCount: 2 }],
    recentEdits: [{
      id: 'agent:coder:v2',
      assetKind: 'agent',
      assetId: 'coder',
      assetName: 'Developer',
      version: 2,
      source: 'chatbot',
      createdAt: new Date().toISOString(),
      diff: { path: 'roles/coder.md', lines: [['del', 'Old instruction'], ['add', 'New instruction fixed by Chatbot']] },
    }],
  };
  const chatTrendHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'versions', metric: 'score', detail: chatbotDetail });
  assert.match(chatTrendHTML, /v3 · Chatbot/);
  assert.match(chatTrendHTML, /Chatbot edit/);
  assert.match(chatTrendHTML, /Versions &amp; rollback · v2|Versions & rollback · v2/, 'detail header must expose version & rollback entry');
  assert.match(chatTrendHTML, /Roll back “<span data-i18n-skip>Developer<\/span>” to v1/, 'historical version table must label rollback with asset name');

  // Read-only asset must NOT expose direct rollback button.
  const readOnlyDetail = { ...chatbotDetail, assets: [{ kind: 'agent', id: 'coder', name: 'Developer', currentVersion: 2, versionCount: 2, readOnly: true }] };
  const roTrendHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'versions', metric: 'score', detail: readOnlyDetail });
  assert.doesNotMatch(roTrendHTML, /data-evo-rollback=/, 'read-only asset must not render direct rollback button');

  // Unpassed gray round must disable publish button (P2-5).
  const runningGrayDetail = {
    ...detailPayload,
    activeProposal: { ...detailPayload.activeProposal, canary: { percent: 50, minRuns: 5, status: 'running', control: { runs: 2 }, canary: { runs: 2 } } },
  };
  const runningGrayHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'versions', metric: 'score', detail: runningGrayDetail });
  assert.match(runningGrayHTML, /data-evo-sop-publish="evp-gray"[^>]*disabled/, 'unpassed gray round must disable publish button');

  const chatChangeHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'change', scope: 'versions', metric: 'score', diffMode: 'split', detail: chatbotDetail });
  assert.match(chatChangeHTML, /New instruction fixed by Chatbot/);
  assert.match(chatChangeHTML, /evo-sop-split-diff/);

  // 2c. Failed last proposal surfaces error reason & retry action on detail callout instead of silent monitor state.
  const failedDetail = {
    ...detailPayload,
    stage: 'monitor',
    activeProposal: null,
    lastProposal: { id: 'evp-fail-1', status: 'failed', error: 'Improver call failed: model not configured' },
  };
  const failHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'versions', metric: 'score', detail: failedDetail });
  assert.match(failHTML, /Last optimization failed/);
  assert.match(failHTML, /Improver call failed: model not configured/);
  assert.match(failHTML, /Retry optimization/);

  // 3. Preference dialog renders P1/P2 priority badges, supports up/down reorder & presets, and binds real model picker.
  dom.html(`<section id="evolutionView" class="active"><header id="evoPageHead"><button data-evo-tab="assets">Evolution settings</button><button id="evoRefresh">Refresh</button><button id="evoDiagnose">Run diagnosis</button></header><div id="evoMetrics"></div><div id="evolutionBody">${homeHTML}</div></section>`);
  api.evoSOPOpenPrefDialog('wf-bug');
  assert.equal(boundModel?.model, 'codex:gpt-5', 'custom model must initialize feature picker');
  assert.equal(w.$('#evoSopModelPickerHost').hidden, false);
  assert.deepEqual([...api.evoSOPState.prefTarget.preferences], ['tokens', 'tools']);
  assert.match(w.$('#evoSopPrefOptions').textContent, /P1 main goal/);
  assert.equal(w.$('#evoSopPrefOptions [data-pref-key]').dataset.prefKey, 'tokens');
  api.evoSOPPrefMove('tools', -1);
  assert.deepEqual([...api.evoSOPState.prefTarget.preferences], ['tools', 'tokens'], 'moving tools up must promote it to P1');
  assert.equal(w.$('#evoSopPrefOptions [data-pref-key]').dataset.prefKey, 'tools', 'reordered P1 option must render first');
  api.evoSOPPrefToggle('duration', true);
  assert.deepEqual([...api.evoSOPState.prefTarget.preferences], ['tools', 'tokens', 'duration'], 'checking new preference appends as P3');
  api.evoSOPPrefApplyPreset('quality');
  assert.deepEqual([...api.evoSOPState.prefTarget.preferences], ['clean', 'tokens'], 'preset must set ordered priority chain');

  // 4. Policy save hits PUT /api/evolution/sops/:workflowId/policy with preferences, batchSize, and standalone model.
  const calls = [];
  w.api = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (url.includes('/policy')) return { workflowId: 'wf-bug', projectId: 'p', enabled: false, preferences: ['tokens', 'duration'], batchSize: 20, model: 'claude-code:sonnet-4' };
    return detailPayload;
  };
  const saved = await api.evoSOPSavePolicy('wf-bug', { enabled: false, preferences: ['tokens', 'duration'], batchSize: 20, model: 'claude-code:sonnet-4' });
  assert.equal(saved.batchSize, 20);
  assert.equal(saved.model, 'claude-code:sonnet-4');
  assert.equal(calls[0].method, 'PUT');
  assert.match(calls[0].url, /\/api\/evolution\/sops\/wf-bug\/policy$/);
  assert.deepEqual(calls[0].body.preferences, ['tokens', 'duration']);
  assert.equal(calls[0].body.model, 'claude-code:sonnet-4');
  assert.equal(w.$('[data-evo-sop-pref-open="wf-bug"]').disabled, false, 'preference button must re-enable after policy save');
  assert.equal(w.$('[data-evo-sop-toggle="wf-bug"]').disabled, false, 'switch must re-enable after policy save');

  // 5. SOP workbench hides diagnose button, keeps settings accessible for L0-L3/samples, and shows legacy detection only if already enabled (P2-8).
  evo.tab = 'assets';
  evo.overview.sopDetection = { enabled: false, model: '' };
  dom.run('evoRender()');
  assert.equal(w.$('#evoPageHead [data-evo-tab="assets"]').hidden, false, 'settings button must stay accessible for L0-L3 and samples');
  assert.equal(w.$('#evoDiagnose').hidden, true, 'diagnose button must be hidden in SOP workbench');
  assert.equal(w.$('#evoSOPDetection'), null, 'must hide legacy global SOP detection card when disabled');
  assert.ok(w.$('.evo-settings-title'), 'settings page must remain accessible');

  evo.overview.sopDetection = { enabled: true, model: 'claude-sonnet-4' };
  dom.run('evoRender()');
  assert.ok(w.$('#evoSOPDetection'), 'must allow turning off already-enabled legacy project SOP detection');

  // 6. Three-layer scorer UI: default-hidden assertion entry, process_v1 trace, and one-sentence generate+save dialog.
  const staticDetail = {
    ...detailPayload,
    assertionCount: 0,
    autoReleaseAllowed: false,
    assertions: [],
    latestMetrics: { ...detailPayload.latestMetrics, score: 86, scoreSource: 'process_v1', scorerVersion: 'v1.0', baselineReady: true, baselineScore: 77 },
    versions: [
      { version: 'v3', current: true, metrics: { ...detailPayload.latestMetrics, score: 86, scoreSource: 'process_v1', scorerVersion: 'v1.0', baselineReady: true, baselineScore: 77 } },
    ],
    latestScoreTrace: [
      { dimension: 'tokens', label: "Fewer tokens", delta: 6, reason: 'Tokens 140k (30% below 200k baseline), +6 pts' },
      { dimension: 'tools', label: 'Repeated calls', delta: -2, reason: 'Repeated tool calls (read_file ×3), -2 pts' },
    ],
  };
  const staticHTML = api.evoSOPDetailHTML({ workflowId: 'wf-bug', tab: 'trend', scope: 'versions', metric: 'score', traceOpen: true, detail: staticDetail });
  assert.match(staticHTML, /Result checks · Not set/, 'header shows compact assertion entry closed by default');
  assert.doesNotMatch(staticHTML, /id="evoSopAssertPrompt"/, 'assertion form must stay hidden from default SOP detail view');
  assert.match(staticHTML, /Rules only v1\.0 · baseline 77/);
  assert.match(staticHTML, /evo-sop-trace-strip/);
  assert.match(staticHTML, /Repeated tool calls \(read_file ×3\), -2 pts/);

  api.evoSOPState.view = { workflowId: 'wf-bug', tab: 'trend', scope: 'versions', metric: 'score', detail: staticDetail, seq: 1 };
  dom.html(`<section id="evolutionView" class="active"><div id="evolutionBody">${staticHTML}${api.evoSOPAssertDialogHTML()}</div></section>`);
  api.evoSOPOpenAssertDialog('wf-bug');
  const assertCalls = [];
  w.api = async (url, options = {}) => {
    assertCalls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (url.includes('/assertions/generate')) {
      return {
        source: 'rule',
        candidates: [{
          assertion: { id: 'eva-1', kind: 'json_valid', name: 'Must produce valid triage.json', enabled: true, path: 'triage.json', expression: 'artifact("triage.json").isValidJSON()' },
          expression: 'artifact("triage.json").isValidJSON()',
          testedRuns: 3,
          passedRuns: 3,
          allPassed: true,
        }],
      };
    }
    if (url.includes('/assertions')) {
      return { assertions: [{ id: 'eva-1', kind: 'json_valid', enabled: true }], assertionCount: 1, autoReleaseAllowed: true };
    }
    return staticDetail;
  };
  await api.evoSOPGenerateAssertions('Must produce triage.json');
  assert.equal(api.evoSOPState.assertTarget.candidates.length, 1);
  assert.match(w.$('#evoSopAssertCandidates').textContent, /Backtest 3\/3 ✓/);
  api.evoSOPState.assertTarget.assertions.push(api.evoSOPState.assertTarget.candidates[0].assertion);
  const savedAssert = await api.evoSOPSaveAssertions();
  assert.equal(savedAssert.autoReleaseAllowed, true);
  assert.match(assertCalls.find(c => c.method === 'PUT').url, /\/api\/evolution\/sops\/wf-bug\/assertions$/);

  console.log('evolution sop: clean home/detail, fixed switch scope, side-by-side diff, close icon, standalone model picker, and three-layer scorer passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
