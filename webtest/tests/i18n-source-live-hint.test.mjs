import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;

test('English mode renders the new-issue markdown hint and runs live state in English', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'Live updates'), 'Live updates');

  const doc = app.document;
  assert.equal(doc.querySelector('#reqMarkdownHint').textContent.trim(), 'Supports Markdown and pasting images');
  const live = doc.querySelector('#runsLiveState [data-live-text]');
  app.evaluate(`
    const now = new Date().toISOString();
    state.data.runs=[{id:'run-live',projectId:state.projectFilter,workflowId:'flow-1',status:'running',createdAt:now,updatedAt:now,executionContext:{projectId:state.projectFilter}}];
    renderRunOverview();
  `);
  assert.equal(live.textContent.trim(), 'Live updates');
  assert.doesNotMatch(doc.querySelector('#reqMarkdownHint').textContent, HAN);
  assert.doesNotMatch(doc.querySelector('#runsLiveState').textContent, HAN);

  app.evaluate('state.data.runs=[]; renderRunOverview();');
  assert.equal(live.textContent.trim(), 'No runs in progress');
  assert.doesNotMatch(live.textContent, HAN);
});

async function approvalsWindow() {
  const dom = new JSDOM('<!doctype html><html lang="en" data-lang="en"><body></body></html>', {
    runScripts: 'outside-only',
    url: 'http://127.0.0.1/',
  });
  for (const file of ['boot.js', 'i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file })
      .runInContext(dom.getInternalVMContext());
  }
  const w = dom.window;
  w.escapeHTML = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  w.isScriptWorkflowNode = () => false;
  w.failedNodeDef = (run) => (typeof run === 'object' ? { id: 'review', name: 'review' } : null);
  w.humanContextFieldHTML = () => '<textarea data-human-context rows="3"></textarea>';
  w.runRecoveryKind = () => '';
  new vm.Script(await readFile(path.join(WEB_ROOT, 'app/approvals.js'), 'utf8'), { filename: 'app/approvals.js' })
    .runInContext(dom.getInternalVMContext());
  return dom;
}

test('Failed-step retry button renders as one whole English phrase', async (t) => {
  const dom = await approvalsWindow();
  t.after(() => dom.window.close());
  const w = dom.window;
  const markup = w.failedResumePanelHTML({ id: 'run-1' });
  const host = w.document.createElement('div');
  host.innerHTML = markup;
  const label = host.querySelector('button').textContent.trim();
  assert.equal(label, 'Add context and retry failed step');
  assert.ok(!HAN.test(label), `Han characters in ${label}`);

  w.isScriptWorkflowNode = () => true;
  const scriptMarkup = w.failedResumePanelHTML({ id: 'run-2' });
  const scriptHost = w.document.createElement('div');
  scriptHost.innerHTML = scriptMarkup;
  assert.equal(scriptHost.querySelector('button').textContent.trim(), 'Retry failed step');
});
