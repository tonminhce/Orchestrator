import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip'];

// Product copy must contain no Han characters; user data (data-i18n-data / data-i18n-skip) stays as typed.
function leftoverHan(root) {
  const left = [];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('[data-i18n-data],[data-i18n-skip],code')) continue;
    for (const node of el.childNodes) if (node.nodeType === 3 && HAN.test(node.nodeValue)) left.push(node.nodeValue.trim());
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (value && HAN.test(value)) left.push(`${name}="${value}"`);
    }
  }
  return left;
}

const CONNECTOR_NAME = '\u56e2\u961f Obsidian \u7b14\u8bb0';
const SOURCE_NAME = '\u5e93\u5b58\u7cfb\u7edf';
const DOC_1_TITLE = '\u5e93\u5b58\u4f30\u503c\u8bf4\u660e';
const DOC_2_TITLE = '\u53d1\u5e03\u4e0e\u56de\u6eda';
const LOOP_NAME = '\u5e93\u5b58\u7f3a\u9677\u4fee\u590d LOOP';
const NODE_NAME = '\u5f00\u53d1\u5b9e\u73b0';
const QUERY_TEXT = '\u5e93\u5b58\u4f30\u503c';
const CHAT_TITLE = '\u5148\u67e5\u4e00\u4e0b\u5e93\u5b58\u4f30\u503c\u76f8\u5173\u7684\u89c4\u5219\uff08INV-RULE-9\uff09\uff0c\u7136\u540e\u5b9e\u73b0';
const ROUTES = [
  { method: 'GET', path: '/api/knowledge/connectors', body: [{
    id: 'kb_obs', name: CONNECTOR_NAME, type: 'obsidian', endpoint: 'http://127.0.0.1:27123',
    enabled: true, secretConfigured: true, config: { timeoutSec: 30 },
  }] },
  { method: 'GET', path: '/api/knowledge/usage', body: {
    totalCalls: 6, totalDocumentCalls: 4, totalCitedCount: 1,
    connectors: [{ connectorId: 'kb_obs', connectorName: CONNECTOR_NAME, callCount: 6 }],
    documents: [{
      connectorId: 'kb_obs', connectorName: CONNECTOR_NAME, sourceName: SOURCE_NAME, documentId: 'doc-1',
      title: DOC_1_TITLE, searchHitCount: 2, readCount: 2, citedCount: 1, callCount: 4,
      topCallers: [
        { kind: 'sop', label: LOOP_NAME, subLabel: `${NODE_NAME} · ${NODE_NAME}`, callCount: 2, runId: 'run-1', nodeId: 'implement' },
        { kind: 'chat', label: CHAT_TITLE, subLabel: 'Personal conversation', callCount: 1, sessionId: 'ses-1' },
      ],
    }, {
      connectorId: 'kb_obs', connectorName: CONNECTOR_NAME, sourceName: SOURCE_NAME, documentId: 'doc-2',
      title: DOC_2_TITLE, searchHitCount: 1, readCount: 0, citedCount: 0, callCount: 2,
      // Callers without a title: the server falls back to the default kind name.
      topCallers: [
        { kind: 'sop', label: 'Personal conversation', callCount: 1, runId: 'run-named' },
        { kind: 'scheduled', label: 'Scheduled task', subLabel: 'Scheduled task', callCount: 1 },
        { kind: 'chat', label: 'Personal conversation', subLabel: 'Personal conversation', callCount: 1 },
      ],
    }],
  } },
  { method: 'GET', path: /^\/api\/knowledge\/usage\/events/, body: {
    total: 2, hasMore: false,
    items: [
      { id: 1, connectorId: 'kb_obs', connectorName: CONNECTOR_NAME, sourceName: SOURCE_NAME, documentId: 'doc-1',
        title: DOC_1_TITLE, action: 'read', query: QUERY_TEXT, cited: true, calledAt: '2026-11-27T10:30:00Z',
        caller: { kind: 'sop', workflowName: LOOP_NAME, agentName: NODE_NAME, nodeName: NODE_NAME, runId: 'run-1', nodeId: 'implement' } },
      { id: 2, connectorId: 'kb_obs', connectorName: CONNECTOR_NAME, documentId: 'doc-1', title: DOC_1_TITLE,
        action: 'search', calledAt: '2026-11-27T10:31:00Z', caller: { kind: 'chat', sessionTitle: CHAT_TITLE, sessionId: 'ses-1' } },
    ],
  } },
];

async function renderEnglishKnowledge(t, prepare) {
  const app = await loadApp({ lang: 'en', routes: ROUTES });
  t.after(app.close);
  app.evaluate('toast = () => {};');
  app.evaluate("switchView('knowledge')");
  await settle(12);
  if (prepare) await prepare(app);
  const root = app.document.createElement('div');
  root.innerHTML = app.document.querySelector('#kbHeadDesc').outerHTML + app.document.querySelector('#knowledgeRoot').innerHTML;
  return { app, root };
}

test('English mode leaves no Han product copy in My knowledge (gallery, connector card, usage by document)', async (t) => {
  const { app, root } = await renderEnglishKnowledge(t);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'My knowledge'), 'My knowledge');
  assert.deepEqual(leftoverHan(root), []);
  const text = root.textContent.replace(/\s+/g, ' ');
  assert.match(text, /6 calls in total · 4 document hits\/reads · cited 1 time\b/);
  assert.match(text, new RegExp(`Connector: ${CONNECTOR_NAME}`));
  assert.match(text, /Timeout: 30s/);
  assert.match(text, /Popular knowledge bases · Quick connect/);
  assert.ok(root.querySelector('.kb-card h3, h3[data-i18n-data]').textContent.includes(CONNECTOR_NAME));
  const pills = [...root.querySelectorAll('.kb-usage-caller-name')].map(el => el.textContent);
  assert.deepEqual(pills, [`${LOOP_NAME} · ${NODE_NAME}`, CHAT_TITLE, 'Personal conversation', 'Scheduled task', 'Personal chat']);
});

test('English mode leaves no Han product copy in the knowledge call history and keeps user titles intact', async (t) => {
  const { root } = await renderEnglishKnowledge(t, async (app) => {
    app.document.querySelector('[data-kb-usage-tab="events"]').click();
    await settle(12);
  });
  assert.ok(root.querySelector('[data-kb-usage-events-table]'));
  assert.deepEqual(leftoverHan(root), []);
  const text = root.textContent.replace(/\s+/g, ' ');
  assert.match(text, /Showing 2 of 2 \(up to 2,000 records from the last 30 days are kept per user\)/);
  const callers = [...root.querySelectorAll('.kb-usage-caller-main')].map(el => el.textContent);
  assert.deepEqual(callers, [LOOP_NAME, CHAT_TITLE]);
  const subs = [...root.querySelectorAll('.kb-usage-caller-jump .kb-usage-doc-sub')].map(el => el.textContent);
  assert.deepEqual(subs, [NODE_NAME]);
});

test('caller sub-labels drop repeated role/node names and the kind already shown on the badge', async (t) => {
  const app = await loadApp({ lang: 'en', routes: ROUTES });
  t.after(app.close);
  app.evaluate("switchView('knowledge')");
  await settle(12);
  const names = [...app.document.querySelectorAll('.kb-usage-caller-name')].map(el => el.textContent);
  assert.deepEqual(names, [`${LOOP_NAME} · ${NODE_NAME}`, CHAT_TITLE, 'Personal conversation', 'Scheduled task', 'Personal chat']);
});

test('English caller pills normalize server fallback names cleanly', async (t) => {
  const { root } = await renderEnglishKnowledge(t);
  const pills = [...root.querySelectorAll('.kb-usage-caller-pill')];
  const scheduled = pills.find(el => el.querySelector('.kb-usage-caller-tag').textContent === 'Scheduled task');
  const chat = pills.filter(el => el.querySelector('.kb-usage-caller-tag').textContent === 'Personal chat').pop();
  assert.ok(scheduled && chat);
  assert.equal(scheduled.querySelector('.kb-usage-caller-name').textContent, 'Scheduled task');
  assert.equal(scheduled.getAttribute('title'), 'Scheduled task · Scheduled task');
  assert.equal(chat.querySelector('.kb-usage-caller-name').textContent, 'Personal chat');
  assert.equal(chat.getAttribute('title'), 'Personal chat · Personal chat');
  assert.deepEqual(leftoverHan(root), []);
});

test('English counts use singular forms for one item', async (t) => {
  const app = await loadApp({
    lang: 'en',
    routes: ROUTES.map(r => r.path === '/api/knowledge/usage'
      ? { ...r, body: { ...r.body, totalCalls: 1, totalDocumentCalls: 1, totalCitedCount: 1, connectors: [{ connectorId: 'kb_obs', connectorName: CONNECTOR_NAME, callCount: 1 }] } }
      : r),
  });
  t.after(app.close);
  app.evaluate('toast = () => {};');
  app.evaluate("switchView('knowledge')");
  await settle(12);
  const text = app.document.querySelector('#knowledgeRoot').textContent.replace(/\s+/g, ' ');
  assert.match(text, /1 call in total · 1 document hit\/read · cited 1 time\b/);
  assert.match(text, /\b1 call\b/);
  assert.doesNotMatch(text, /\b1 (calls|times|docs)\b/);
});

test('English Linked knowledge dialog keeps the unavailable-connector suffix in English', async (t) => {
  const app = await loadApp({ lang: 'en', routes: [{ method: 'GET', path: '/api/knowledge/reference-options', body: [] }] });
  t.after(app.close);
  app.evaluate('toast = () => {};');
  app.evaluate("window.editKnowledgeRefs('', [{ connectorId: 'kb_gone' }], async () => {})");
  await settle(12);
  const modal = app.document.querySelector('.kr-service')?.closest('.modal, [role="dialog"], .kr-modal') || app.document.querySelector('.kr-service').parentElement;
  const titles = [...modal.querySelectorAll('.kr-service-title')].map(el => el.textContent);
  assert.deepEqual(titles, ['kb_gone (expired or unauthorized)']);
  const aria = modal.querySelector('.kr-control[aria-label]').getAttribute('aria-label');
  assert.equal(aria, 'Allowed source IDs for kb_gone (expired or unauthorized)');
});
