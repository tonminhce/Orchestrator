import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff\u3000-\u303f\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]/;

test('English mode renders knowledge, bots, schedules, evolution, projects, observability and settings without Han characters', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'Overview'), 'Overview');

  app.evaluate(`
    state.data.scheduleJobs=[]; state.data.bots=[]; state.data.projects=[];
    switchView('knowledge');
    switchView('bots'); renderBots();
    switchView('aiSchedules'); renderScheduleJobs();
    switchView('evolution'); renderEvolutionView();
    switchView('projects'); renderProjectList();
    switchView('observability'); renderObservability();
    switchView('settings');
  `);
  await settle(6);

  for (const id of ['knowledgeView', 'botsView', 'aiSchedulesView', 'evolutionView', 'projectsView', 'observabilityView', 'settingsView']) {
    const el = app.document.getElementById(id);
    assert.ok(el, `missing #${id}`);
    assert.doesNotMatch(el.textContent, HAN, `#${id} contains Han characters`);
  }
  assert.match(app.document.getElementById('observabilityView').textContent, /Overview/);
  assert.match(app.document.getElementById('knowledgeView').textContent, /No personal knowledge base connectors yet/);
  assert.match(app.document.getElementById('botsView').textContent, /Bots|Records/);
  assert.match(app.document.getElementById('aiSchedulesView').textContent, /Shared task market|Run history/);
});

test('English mode pluralizes counts cleanly in rendered helpers', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  assert.equal(app.evaluate('sopWizardStepCount(1)'), '1 step');
  assert.equal(app.evaluate('sopWizardStepCount(3)'), '3 steps');
  assert.equal(app.evaluate('credentialConfiguredCount({})'), '0 personal credential types configured');
  assert.equal(app.evaluate('credentialConfiguredCount({ gitHubCredentialConfigured: true })'), '1 personal credential type configured');
  assert.equal(app.evaluate('credentialConfiguredCount({ gitHubCredentialConfigured: true, codexApiKeyConfigured: true })'), '2 personal credential types configured');
});

test('English mode preserves user-typed names with numbers and non-ASCII text', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const loopName = '\u6bcf 2 \u6b21\u91cd\u8bd5\u7684\u4fee\u590d LOOP\uff083 \u4e2a\u6a21\u578b\uff09';
  const botName = '\u503c\u73ed 3 \u4e2a\u4efb\u52a1\u63d0\u9192';
  assert.equal(app.window.lfTranslate(loopName), loopName);
  const botRow = app.evaluate(`botRowHTML({ id: 'b-num', name: ${JSON.stringify(botName)}, channel: 'wecom', enabled: true })`);
  const host = app.document.createElement('div');
  host.innerHTML = botRow;
  assert.equal(host.querySelector('.bot-row-name').textContent, botName);
});

test('English mode renders queued run callout and cancel confirmation in pure English', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const callout = app.evaluate(`queuedRunCalloutHTML({ id: 'run-q', status: 'queued' })`);
  assert.doesNotMatch(callout, HAN);
  assert.match(callout, /Queued; starts automatically when a run slot is free/);
  assert.match(callout, /You can cancel while queued\./);

  const runs = await readFile(path.join(WEB_ROOT, 'app', 'runs.js'), 'utf8');
  assert.doesNotMatch(runs, HAN);
  assert.match(runs, /Remove this run from the queue\? It will not start, and you can delete the record afterwards\./);
  assert.match(runs, /Remove from queue/);
});
