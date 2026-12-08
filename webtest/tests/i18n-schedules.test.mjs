import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip'];

async function englishPage(extra = []) {
  const dom = new JSDOM('<html lang="en" data-lang="en"><body></body></html>', { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
  for (const file of ['boot.js', 'i18n-en.js', 'i18n.js', ...extra]) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

// Product copy must contain no Han characters; user data (data-i18n-skip, data-i18n-data) stays as typed.
function leftoverHan(root, { skipHidden = false } = {}) {
  const left = [];
  const skip = `[data-i18n-data],[data-i18n-skip],code${skipHidden ? ',[hidden]' : ''}`;
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest(skip)) continue;
    for (const node of el.childNodes) if (node.nodeType === 3 && HAN.test(node.nodeValue)) left.push(node.nodeValue.trim());
    const dataAttrs = (el.getAttribute('data-i18n-data-attrs') || '').split(/\s+/);
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (value && HAN.test(value) && !dataAttrs.includes(name)) left.push(`${name}="${value}"`);
    }
  }
  return left;
}

const NAME = '\u5de1\u68c0-README\u6458\u8981';
const JOB_CURSOR = '\u5de1\u68c0-Cursor';
const JOB_PI = '\u5de1\u68c0-Pi';
const REPLY = '\u5f53\u524d\u9879\u76ee\u5171\u6709 1 \u6761\u9700\u6c42\u3002';
const ERROR = 'CLI \u5f02\u5e38\u9000\u51fa\uff0c\u672a\u5b8c\u6210\u672c\u8f6e\u56de\u590d';
const JOBS = [
  { id: 'job-ok', projectId: 'project-1', name: NAME, skipDispatch: true, assistantPrompt: 'x', enabled: true, intervalSec: 3600, lastStatus: 'success', lastRunAt: '2026-11-27T05:27:21Z', lastSessionId: 'ses-gone', lastSessionGone: true, lastAssistantMessage: REPLY },
  { id: 'job-failed', projectId: 'project-1', name: JOB_CURSOR, skipDispatch: true, assistantPrompt: 'y', enabled: false, intervalSec: 3600, lastStatus: 'failed', lastRunAt: '2026-11-27T05:32:17Z', lastSessionId: 'ses-failed', lastError: ERROR },
  { id: 'job-live', projectId: 'project-1', name: JOB_PI, skipDispatch: true, assistantPrompt: 'z', enabled: true, sessionMode: 'fixed', intervalSec: 3600, lastStatus: 'running', lastRunAt: '2026-11-27T05:32:09Z', lastSessionId: 'ses-live' },
];
const EXECUTIONS = [
  { id: 'sjx-1', jobId: 'job-ok', jobName: NAME, jobKind: 'assistant', projectId: 'project-1', traceId: '0123456789abcdef0123456789abcdef', triggerOrigin: 'manual_run', status: 'success', assistantMessage: REPLY, sessionId: 'ses-gone', sessionGone: true, startedAt: '2026-11-27T05:27:21Z', finishedAt: '2026-11-27T05:28:24Z', durationMs: 63000 },
  { id: 'sjx-2', jobId: 'job-failed', jobName: JOB_CURSOR, jobKind: 'assistant', projectId: 'project-1', traceId: 'fedcba9876543210fedcba9876543210', triggerOrigin: 'manual_run', status: 'failed', error: ERROR, sessionId: 'ses-failed', startedAt: '2026-11-27T05:32:17Z', finishedAt: '2026-11-27T05:32:17Z', durationMs: 400 },
];
const routes = (items = EXECUTIONS) => [
  { method: 'GET', path: '/api/assistant/models', body: { default: 'glm-test', models: [{ id: 'glm-test', name: 'GLM Test', family: 'glm' }], engines: [{ id: 'codebuddy', name: 'CodeBuddy', configured: true }] } },
  { method: 'GET', path: /^\/api\/schedule-job-executions\/dashboard\?/, body: { items, total: items.length, records: items.length, recentFailed: 1, overview: { current: { total: 2, finished: 2, success: 1, failed: 1, running: 0, avgMs: 31700 }, previous: { total: 0 } } } },
];

function collectNodes(app, selectors) {
  const root = app.document.createElement('div');
  root.innerHTML = selectors.map((s) => app.document.querySelector(s).outerHTML).join('');
  return root;
}

async function scheduleApp(t, executions) {
  const app = await loadApp({ lang: 'en', routes: routes(executions) });
  t.after(app.close);
  app.evaluate('toast = () => {};');
  app.router.get('/api/schedule-jobs', () => app.evaluate('state.data.scheduleJobs'));
  app.evaluate(`state.projectFilter='project-1';state.data.schedulerEnabled=true;state.data.scheduleJobs=${JSON.stringify(JOBS)};switchView('aiSchedules');renderScheduleJobs()`);
  await settle(6);
  return app;
}

test('English AI schedule list keeps job names and AI replies as written and leaves no Han product copy', async (t) => {
  const app = await scheduleApp(t);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'Run history'), 'Run history');

  const root = collectNodes(app, ['#aiSchedulesView .tabs, #aiSchedulesView [role=tablist]', '#aiScheduleProjectPanel']);
  assert.deepEqual(leftoverHan(root), []);
  const names = [...root.querySelectorAll('.schedule-job-main b [data-i18n-skip]')].map((el) => el.textContent);
  assert.deepEqual(names.sort(), [NAME, JOB_CURSOR, JOB_PI].sort());
  const text = root.textContent.replace(/\s+/g, ' ');
  assert.ok(text.includes(REPLY), 'the AI reply stays verbatim');
  assert.ok(root.querySelector('[data-edit-schedule="job-ok"] small').textContent.endsWith(`, ${REPLY}`), 'the reply keeps its separator');
  assert.ok(text.includes(ERROR), 'the server error stays verbatim');
  assert.match(text, /3 tasks/);
  assert.match(text, new RegExp(`Failed: ${ERROR.slice(0, 8)}`));
  assert.match(text, /Hourly · Same session · Running/);
  assert.deepEqual([...root.querySelectorAll('.schedule-latest-btn')].map((el) => el.textContent), ['Run history (session cleaned up)', 'View failed conversation ↗', 'View live run ↗']);
  assert.equal(root.querySelector('[data-toggle-schedule="job-ok"]').getAttribute('aria-label'), `Enable ${NAME}`);
  assert.equal(root.querySelector('[data-schedule-menu="job-ok"]').getAttribute('aria-label'), `More actions: ${NAME}`);
});

test('English AI schedule editor shows the latest-run bar and run options in English', async (t) => {
  const app = await scheduleApp(t);
  await app.evaluate(`openScheduleJobModal('assistant',state.data.scheduleJobs.find(j=>j.id==='job-failed'))`);
  await settle(6);
  const root = collectNodes(app, ['#scheduleModal']);
  assert.deepEqual(leftoverHan(root, { skipHidden: true }), []);
  const bar = root.querySelector('#scheduleLatestExecBar');
  assert.match(bar.textContent, /Latest run/);
  assert.equal(bar.querySelector('[data-modal-run-schedule]').textContent, 'Run once now');
  assert.equal(bar.querySelector('[data-modal-jump-latest]').textContent, 'View failed conversation ↗');
  assert.equal(bar.querySelector('.schedule-latest-exec-summary').textContent, ERROR, 'the error is shown as written');
  assert.equal(root.querySelector('#scheduleSaveAndRun').textContent, 'Save and run now');
  assert.equal(root.querySelector('[type=submit]').textContent, 'Save only');
  assert.match(root.querySelector('.schedule-open-after-run').textContent, /Open the conversation after running/);
});

test('English AI schedule editor keeps the live-run hint in English while a run is in progress', async (t) => {
  const app = await scheduleApp(t);
  await app.evaluate(`openScheduleJobModal('assistant',state.data.scheduleJobs.find(j=>j.id==='job-live'))`);
  await settle(6);
  const root = collectNodes(app, ['#scheduleLatestExecBar']);
  assert.deepEqual(leftoverHan(root), []);
  assert.match(root.textContent, /Running on the server\. Once the conversation is ready, click to watch it live\./);
  assert.equal(root.querySelector('[data-modal-jump-latest]').textContent, 'View live run ↗');
});

test('English run history keeps job names, AI replies and errors as written', async (t) => {
  const app = await scheduleApp(t);
  app.document.querySelector('[data-ai-schedule-tab="executions"]').click();
  await settle(8);
  const root = collectNodes(app, ['#scheduleExecList']);
  const names = [...root.querySelectorAll('.sched-exec-name')].map((el) => el.textContent);
  assert.deepEqual(names, [NAME, JOB_CURSOR]);
  const lines = [...root.querySelectorAll('.sched-exec-main p')].map((el) => el.textContent);
  assert.deepEqual(lines, [REPLY, ERROR]);
  assert.deepEqual([...root.querySelectorAll('.sched-exec-action > span')].map((el) => el.textContent), ['Session cleaned up', 'Open conversation']);
  assert.equal(root.querySelector('[data-schedule-menu="sjx-1"]').getAttribute('aria-label').startsWith(`More actions: ${NAME} `), true);
  const options = [...app.document.querySelectorAll('#scheduleExecJob option')].slice(1);
  assert.ok(options.length && options.every((o) => o.hasAttribute('data-i18n-skip')), 'job names in the filter carry skip marker');
});

test('English run-history filter keeps the chosen job name in the overview scope', async (t) => {
  const app = await scheduleApp(t);
  app.document.querySelector('[data-ai-schedule-tab="executions"]').click();
  await settle(8);
  const job = app.document.querySelector('#scheduleExecJob');
  job.value = 'job-ok';
  job.dispatchEvent(new app.window.Event('change'));
  await settle(8);
  const root = collectNodes(app, ['#scheduleExecOverviewScope', '#scheduleExecJob']);
  assert.equal(root.querySelector('#scheduleExecOverviewScope').textContent, `(Last 7 days · ${NAME})`);
  const [all, ...names] = [...root.querySelectorAll('option')].map((o) => o.textContent);
  assert.equal(all, 'All tasks');
  assert.deepEqual(names.sort(), [JOB_CURSOR, JOB_PI, NAME].sort());
});

test('a non-ASCII job name and AI reply are shown as typed', async (t) => {
  const app = await scheduleApp(t);
  const jobCopy = '\u6267\u884c\u8bb0\u5f55';
  const replyCopy = '\u4ee3\u7801\u5ba1\u67e5';
  app.evaluate(`state.data.scheduleJobs=[{id:'job-copy',projectId:'project-1',name:${JSON.stringify(jobCopy)},skipDispatch:true,assistantPrompt:'x',enabled:true,intervalSec:3600,lastStatus:'success',lastRunAt:'2026-11-27T05:27:21Z',lastAssistantMessage:${JSON.stringify(replyCopy)}}]; renderScheduleJobs()`);
  await settle(4);
  const root = collectNodes(app, ['#aiSchedulesView .tabs, #aiSchedulesView [role=tablist]', '#aiScheduleProjectPanel']);
  const row = root.querySelector('[data-edit-schedule="job-copy"]');
  assert.ok(row);
  assert.ok(row.textContent.includes(jobCopy), 'the task name is kept');
  assert.ok(row.textContent.includes(replyCopy), 'the AI reply is kept');
  assert.equal(root.querySelector('[data-schedule-menu="job-copy"]').getAttribute('aria-label'), `More actions: ${jobCopy}`);
  assert.equal(root.querySelector('[data-toggle-schedule="job-copy"]').getAttribute('aria-label'), `Enable ${jobCopy}`);
});

test('English run details label every field in English and keep the reply and run titles as written', async (t) => {
  const usage = { totalTokens: 1530, inputTokens: 1200, outputTokens: 330, cacheReadTokens: 900, cacheWriteTokens: 12 };
  const loopJobName = 'LOOP \u5de1\u68c0';
  const issueTitle = '\u6267\u884c\u8bb0\u5f55';
  const app = await scheduleApp(t, [
    { ...EXECUTIONS[0], model: 'deepseek-v4.1-flash', usage },
    { id: 'sjx-3', jobId: 'job-loop', jobName: loopJobName, jobKind: 'dispatch', projectId: 'project-1', traceId: 'aa'.repeat(16), triggerOrigin: 'schedule', status: 'success', pulled: 3, dispatched: 1, runs: [{ runId: 'run-1', issueTitle }], startedAt: '2026-11-27T06:00:00Z', finishedAt: '2026-11-27T06:00:05Z', durationMs: 5000 },
  ]);
  app.document.querySelector('[data-ai-schedule-tab="executions"]').click();
  await settle(8);
  const root = collectNodes(app, ['#scheduleExecList']);
  const labels = [...root.querySelectorAll('.sched-exec-fields dt, .sched-exec-detail-text > b')].map((el) => el.textContent);
  assert.deepEqual(labels.filter((text) => HAN.test(text)), []);
  for (const label of ['Start time', 'End time', 'Total tokens', 'Input tokens', 'Output tokens', 'Cache read tokens', 'Cache write tokens', 'AI reply', 'Candidates / started', 'Dispatched runs']) {
    assert.ok(labels.includes(label), `${label} is shown`);
  }
  assert.equal(root.querySelector('.sched-exec-detail pre')?.textContent, REPLY);
  assert.equal(root.querySelector('.sched-exec-run [data-i18n-skip]').textContent, issueTitle, 'a dispatched requirement title is kept as typed');
});

test('the Harness select panel and trigger keep user-data options and attributes in sync', async (t) => {
  const en = await englishPage(['app/hui-select.js']);
  t.after(() => en.close());
  const doc = en.document;
  const tick = () => new Promise((resolve) => en.setTimeout(resolve, 0));
  const customTask = '\u6267\u884c\u8bb0\u5f55';
  const customFailed = '\u4efb\u52a1\u5931\u8d25';
  const options = () => [
    new en.Option('All tasks', ''),
    ...[[NAME, 'job-ok'], [customTask, 'job-copy']].map(([name, id]) => { const o = new en.Option(name, id); o.dataset.i18nSkip = ''; return o; }),
    new en.Option(customFailed, 'job-data'),
  ];
  const inline = doc.createElement('select');
  inline.append(...options());
  inline.options[3].setAttribute('data-i18n-data', '');
  doc.body.append(inline);
  await tick();
  inline.dispatchEvent(new en.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  await tick();
  const labels = (root) => [...root.querySelectorAll('.hui-select-option-label')].map((el) => el.textContent);
  const panel = doc.querySelector('.hui-select-panel');
  assert.ok(panel, 'the inline panel opens on mousedown');
  assert.deepEqual(labels(panel), ['All tasks', NAME, customTask, customFailed]);
  assert.deepEqual([...panel.querySelectorAll('.hui-select-option-label')].map((el) => [el.hasAttribute('data-i18n-skip'), el.hasAttribute('data-i18n-data')]), [[false, false], [true, false], [true, false], [false, true]]);
  en.HuiSelect.closeAll?.();

  const trigger = doc.createElement('select');
  trigger.append(...options());
  doc.body.append(trigger);
  const api = en.HuiSelect.enhance(trigger);
  const value = () => api.trigger.querySelector('.hui-select-value');
  await tick();
  assert.equal(value().textContent, 'All tasks');
  const pick = (index) => { trigger.options[index].selected = true; trigger.dispatchEvent(new en.Event('change')); };
  pick(2);
  await tick();
  assert.equal(value().textContent, customTask);
  assert.ok(value().hasAttribute('data-i18n-skip'));
  pick(0);
  await tick();
  assert.equal(value().textContent, 'All tasks');
  assert.equal(value().hasAttribute('data-i18n-skip'), false);
  api.trigger.click();
  await tick();
  assert.deepEqual(labels(api.panel), ['All tasks', NAME, customTask, customFailed]);
});

test('AI schedule, shared-schedule and bot source files contain pure English UI copy with zero Han characters', async () => {
  for (const rel of ['app/sync-schedule.js', 'app/shared-schedules.js', 'app/bots.js']) {
    const code = await readFile(path.join(WEB_ROOT, rel), 'utf8');
    assert.doesNotMatch(code, HAN, `${rel} contains Han characters`);
  }
  const shared = await readFile(path.join(WEB_ROOT, 'app/shared-schedules.js'), 'utf8');
  assert.match(shared, /Shared task market/);
  assert.match(shared, /Published version/);
});

test('English publish toast names the Shared task market without rewriting the task name', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate('window.__toasts = []; toast = (m) => window.__toasts.push(m);');
  const promptText = '\u68c0\u67e5\u9700\u6c42';
  const source = { id: 'source-job', projectId: 'project-1', name: NAME, skipDispatch: true, assistantPrompt: promptText };
  app.evaluate(`state.data.scheduleJobs=${JSON.stringify([source])};renderScheduleJobs()`);
  app.router.get('/api/shared-schedule-tasks', []);
  app.router.post('/api/schedule-jobs/source-job/publish', (call) => ({ id: 'shared-1', sourceProjectId: 'project-1', sourceJobId: 'source-job', ...call.body, version: 1 }));
  app.document.querySelector('[data-publish-schedule]').click();
  await settle(4);
  const form = app.document.querySelector('#sharedSchedulePublishForm');
  form.elements.prompt.value = promptText;
  form.dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle(5);
  const toasts = [...app.evaluate('window.__toasts')];
  assert.deepEqual(toasts, ['Published version 1 to the Shared task market. Other projects can subscribe to it now']);
});

test('English Shared task market, version dialog and subscription keep shared task data as written', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const sharedName = '\u4ee3\u7801\u5ba1\u67e5';
  const sourceProjectName = '\u6267\u884c\u8bb0\u5f55';
  const sharedDesc = '\u6d4b\u8bd5';
  const changeNote = '\u4fee\u590d';
  const promptText = '\u68c0\u67e5\u9700\u6c42';
  const shared = { id: 'shared-1', version: 2, sourceProjectId: 'p2', sourceProjectName, sourceJobId: 's', name: sharedName, description: sharedDesc, changeNote, prompt: promptText, intervalSec: 86400, parameters: [] };
  app.router.get('/api/shared-schedule-tasks', [shared]);
  app.router.get('/api/shared-schedule-tasks/shared-1/versions', [shared]);
  app.evaluate(`state.projectFilter='project-1';sharedScheduleCatalog=${JSON.stringify([shared])};renderSharedScheduleMarket()`);
  await settle(2);
  const market = collectNodes(app, ['#aiScheduleMarketPanel']);
  const card = market.querySelector('.mcp-market-card');
  assert.ok(card, 'the market card renders');
  assert.equal(card.querySelector('h3').textContent, sharedName);
  assert.equal(card.querySelector('.shared-schedule-market-source').textContent, sourceProjectName);
  assert.equal(card.querySelector('p').textContent, sharedDesc);

  await app.evaluate("openSharedScheduleVersions('shared-1', false)");
  await settle(4);
  const versions = collectNodes(app, ['#sharedScheduleVersionModal']);
  const versionText = versions.textContent.replace(/\s+/g, ' ');
  for (const kept of [sharedName, sourceProjectName, changeNote]) assert.ok(versionText.includes(kept), `version dialog keeps ${kept}: ${versionText}`);
  app.evaluate("document.querySelector('#sharedScheduleVersionModal').classList.remove('open')");

  await app.evaluate("selectAIScheduleTab('market')");
  app.document.querySelector('[data-subscribe-shared]').click();
  await settle(5);
  const binding = collectNodes(app, ['#sharedScheduleBinding']);
  const bindingText = binding.textContent.replace(/\s+/g, ' ');
  for (const kept of [sharedName, sourceProjectName, sharedDesc]) assert.ok(bindingText.includes(kept), `subscription keeps ${kept}: ${bindingText}`);
  assert.match(bindingText, new RegExp(`Source: ${sourceProjectName}`));
});

test('English run-history tab leaves no Han product copy in the overview, filters, table, menus or pager', async (t) => {
  const usage = { totalTokens: 1530, inputTokens: 1200, outputTokens: 330, cacheReadTokens: 900, cacheWriteTokens: 12 };
  const loopJobName = 'LOOP \u5de1\u68c0';
  const issueTitle = '\u6267\u884c\u8bb0\u5f55';
  const app = await scheduleApp(t, [
    { ...EXECUTIONS[0], model: 'deepseek-v4.1-flash', usage },
    EXECUTIONS[1],
    { id: 'sjx-3', jobId: 'job-loop', jobName: loopJobName, jobKind: 'dispatch', projectId: 'project-1', traceId: 'aa'.repeat(16), triggerOrigin: 'timer', status: 'success', pulled: 3, dispatched: 1, runs: [{ runId: 'run-1', issueTitle }], startedAt: '2026-11-27T06:00:00Z', finishedAt: '2026-11-27T06:00:05Z', durationMs: 5000 },
    { id: 'sjx-4', jobId: 'job-loop', jobName: loopJobName, jobKind: 'dispatch', projectId: 'project-1', traceId: 'bb'.repeat(16), triggerOrigin: 'timer', status: 'success', pulled: 0, dispatched: 0, startedAt: '2026-11-27T07:00:00Z', finishedAt: '2026-11-27T07:01:05Z', durationMs: 65000 },
    { id: 'sjx-5', jobId: 'job-live', jobName: JOB_PI, jobKind: 'assistant', projectId: 'project-1', triggerOrigin: 'timer', status: 'running', startedAt: '2026-11-27T08:00:00Z' },
  ]);
  app.document.querySelector('[data-ai-schedule-tab="executions"]').click();
  await settle(8);
  app.evaluate('scheduleExecOverview={current:{total:5,finished:4,success:3,failed:1,running:1,avgMs:3725000,metered:1,tokens:{total:1530}},previous:{total:2,finished:2,success:2,failed:0,avgMs:4000,metered:0}};renderScheduleExecutions()');
  await settle(2);
  app.document.querySelector('[data-exec-toggle="sjx-1"]').click();
  await settle(2);
  const root = collectNodes(app, ['#aiScheduleExecPanel']);
  assert.deepEqual(leftoverHan(root).filter((text) => text !== REPLY && text !== ERROR), []);
  const text = root.textContent.replace(/\s+/g, ' ');
  for (const copy of ['Run overview', 'Average duration', 'Total tokens', 'Trigger time', 'Copy diagnostics', 'Only this task', 'Edit task', 'Per page', 'Page 1 of 1', 'No run to view']) {
    assert.ok(text.includes(copy), `${copy} is shown: ${text}`);
  }
  assert.match(text, /1h 2m/, 'durations use English units');
  assert.match(text, /Candidates 3 · Started 1/);
  assert.equal(root.querySelector('[data-copy-trace]').getAttribute('aria-label'), `Copy the trace ID and diagnostics: ${'0123456789abcdef0123456789abcdef'}`);
  assert.ok([...root.querySelectorAll('.sched-exec-name')].map((el) => el.textContent).includes(loopJobName));
});

test('English run summary separates several requirement titles with a comma', async (t) => {
  const loopJobName = 'LOOP \u5de1\u68c0';
  const issueOne = '\u6267\u884c\u8bb0\u5f55';
  const issueTwo = '\u4fee\u590d\u767b\u5f55';
  const app = await scheduleApp(t, [
    { id: 'sjx-6', jobId: 'job-loop', jobName: loopJobName, jobKind: 'dispatch', projectId: 'project-1', traceId: 'bb'.repeat(16), triggerOrigin: 'timer', status: 'success', pulled: 3, dispatched: 2, runs: [{ runId: 'run-1', issueTitle: issueOne }, { runId: 'run-2', issueTitle: issueTwo }], startedAt: '2026-11-27T06:00:00Z', finishedAt: '2026-11-27T06:00:05Z', durationMs: 5000 },
  ]);
  app.document.querySelector('[data-ai-schedule-tab="executions"]').click();
  await settle(8);
  const root = collectNodes(app, ['#aiScheduleExecPanel']);
  const line = root.querySelector('.sched-exec-message').textContent.replace(/\s+/g, ' ');
  assert.equal(line, `Candidates 3 · Started 2 · ${issueOne}, ${issueTwo}`);
});

test('English copied run diagnostics use English field names', async (t) => {
  const app = await scheduleApp(t);
  app.document.querySelector('[data-ai-schedule-tab="executions"]').click();
  await settle(8);
  const report = app.evaluate("scheduleTraceDiagnostics('0123456789abcdef0123456789abcdef')");
  const lines = report.split('\n');
  assert.equal(lines[0], 'Scheduled task run diagnostics');
  for (const line of lines.slice(1)) assert.doesNotMatch(line.split(': ')[0], HAN, line);
  assert.ok(lines.includes(`Task: ${NAME} (job-ok)`), 'the task name is kept as written');
});

test('English Shared task market, details, subscription and publish dialogs leave no Han product copy', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate('toast = () => {};');
  const sourceProjectName = '\u6765\u6e90\u9879\u76ee';
  const sharedName = '\u5468\u62a5\u5de1\u68c0';
  const promptText = '\u68c0\u67e5\u9700\u6c42';
  const paramLabel = '\u5929\u6570';
  const shared = { id: 'shared-1', version: 2, sourceProjectId: 'p2', sourceProjectName, sourceJobId: 's', name: sharedName, description: '', changeNote: '', prompt: promptText, intervalSec: 86400, parameters: [{ name: 'days', label: paramLabel, type: 'integer', required: true, default: '7' }], references: [] };
  const v1 = { ...shared, version: 1, parameters: [] };
  const source = { id: 'source-job', projectId: 'project-1', name: NAME, skipDispatch: true, assistantPrompt: promptText };
  const subscribed = { id: 'sub-job', projectId: 'project-1', name: sharedName, skipDispatch: true, sharedTaskId: 'shared-1', sharedTaskVersion: 1, parameterValues: {}, intervalSec: 86400 };
  app.router.get('/api/shared-schedule-tasks', [shared]);
  app.router.get('/api/shared-schedule-tasks/shared-1/versions', [shared, v1]);
  app.router.get('/api/schedule-jobs', () => app.evaluate('state.data.scheduleJobs'));
  app.evaluate(`state.projectFilter='project-1';state.data.schedulerEnabled=true;state.data.scheduleJobs=${JSON.stringify([source, subscribed])};switchView('aiSchedules');renderScheduleJobs()`);
  await settle(4);
  await app.evaluate("selectAIScheduleTab('market')");
  await settle(4);
  const market = collectNodes(app, ['#sharedScheduleSearchField', '#aiScheduleMarketPanel']);
  assert.deepEqual(leftoverHan(market), []);
  assert.match(market.textContent.replace(/\s+/g, ' '), /1 parameter/);
  assert.match(market.textContent.replace(/\s+/g, ' '), /1 subscribed in this project/);

  await app.evaluate("openSharedScheduleVersions('shared-1', false)");
  await settle(4);
  const details = collectNodes(app, ['#sharedScheduleVersionModal']);
  const asWritten = (text) => text !== shared.prompt;
  assert.deepEqual(leftoverHan(details).filter(asWritten), []);
  assert.match(details.querySelector('small').textContent, new RegExp(`^${paramLabel} \\(days, integer, required, default 7\\)$`));

  app.evaluate("document.querySelector('#sharedScheduleVersionModal').classList.remove('open')");
  app.document.querySelector('[data-subscribe-shared]').click();
  await settle(5);
  const binding = collectNodes(app, ['#sharedScheduleBinding']);
  assert.deepEqual(leftoverHan(binding).filter(asWritten), []);
  assert.equal(binding.querySelector('[data-shared-param="days"]').getAttribute('aria-label'), paramLabel);
  assert.equal(binding.querySelector('.shared-schedule-values label [data-i18n-skip]').textContent, paramLabel);
  const requiredLabel = binding.querySelector('.shared-schedule-values label');
  assert.equal(requiredLabel.firstElementChild.textContent, `${paramLabel} *`);
  assert.deepEqual([...requiredLabel.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim()), []);
  app.evaluate('closeScheduleJobModal()');

  await app.evaluate("selectAIScheduleTab('project')");
  app.evaluate('renderScheduleJobs()');
  await settle(2);
  const upgrade = app.document.querySelector('[data-shared-versions="sub-job"]');
  assert.ok(upgrade, 'the subscription offers the new version');
  upgrade.click();
  await settle(6);
  const editor = collectNodes(app, ['#sharedScheduleBinding', '#sharedScheduleVersionEditor']);
  assert.deepEqual(leftoverHan(editor).filter(asWritten), []);
  assert.equal(editor.querySelector('#sharedScheduleVersionEditor')?.getAttribute('aria-label'), 'Subscription version comparison');
  for (const label of editor.querySelectorAll('.shared-schedule-values label')) {
    assert.deepEqual([...label.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim()), [], 'the required mark stays in the name cell');
  }
  app.evaluate('closeScheduleJobModal()');

  app.document.querySelector('[data-publish-schedule="source-job"]').click();
  await settle(4);
  app.document.querySelector('#sharedScheduleAddParameter, [data-add-shared-parameter]')?.click();
  await settle(1);
  const publish = collectNodes(app, ['#sharedSchedulePublishModal']);
  assert.deepEqual(leftoverHan(publish), []);
});

test('English LOOP dispatch tab leaves no Han product copy', async (t) => {
  const app = await scheduleApp(t);
  await app.evaluate("selectAIScheduleTab('trigger')");
  await settle(4);
  const root = collectNodes(app, ['#aiScheduleTriggerPanel']);
  assert.deepEqual(leftoverHan(root), []);
  assert.match(root.textContent, /Click \u201cSet up trigger\u201d/);
});
