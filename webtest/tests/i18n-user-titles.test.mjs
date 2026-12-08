import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { loadApp } from '../lib/load-app.mjs';

const TITLE = '\u4fee\u590d Inventory.remove \u7684\u4e24\u4e2a\u7f3a\u9677';
const SHORT_DESC = '\u9a8c\u6536\uff1a\u8865\u5145\u5355\u6d4b';
const DESCRIPTION = `${TITLE}\n\n- Raise KeyError when remove is called for a missing SKU\n- Reject qty <= 0\n\n${SHORT_DESC}`;

async function fixture(t) {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate(`
    state.data.issues=[{id:'iss-1',projectId:'project-1',number:7,title:${JSON.stringify(TITLE)},description:${JSON.stringify(DESCRIPTION)},status:'in_progress'}];
    state.data.tasks=[{id:'task-1',issueId:'iss-1',runId:'run-9'}];
  `);
  return app;
}

const run = {
  id: 'run-9',
  status: 'waiting',
  workflowId: 'flow-1',
  executionContext: { issueId: 'iss-1', projectId: 'project-1' },
  workflowSnapshot: { id: 'flow-1', name: 'Delivery Flow', nodes: [{ id: 'gate', name: 'Review', type: 'approval' }] },
  nodes: { gate: { status: 'waiting_approval' } },
  createdAt: '2026-11-26T02:32:06Z',
};

function parseHTML(html) {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`).window.document.body;
}

test('English mode keeps a requirement title as typed in the run list, the kanban board and the approval queue', async (t) => {
  const app = await fixture(t);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'English'), 'English');

  const row = parseHTML(app.evaluate(`runRowHTML(${JSON.stringify(run)},state.data.workflows)`));
  assert.equal(row.querySelector('.run-row-title').textContent, TITLE);
  assert.equal(row.querySelector('.run-row-title').getAttribute('title'), TITLE);
  const card = parseHTML(app.evaluate('issueKanbanCard(state.data.issues[0])'));
  assert.equal(card.querySelector('h4').textContent, TITLE);
  const approval = parseHTML(app.evaluate(`approvalCardHTML(${JSON.stringify(run)})`));
  assert.equal(approval.querySelector('.ap-head b').textContent, TITLE);
});

test('English mode keeps the requirement description as typed in the run header', async (t) => {
  const app = await fixture(t);
  const header = parseHTML(app.evaluate(`runHeaderDescription(${JSON.stringify(DESCRIPTION)},${JSON.stringify(TITLE)},false)`));
  assert.equal(header.querySelector('.run-header-copy').textContent, DESCRIPTION.slice(TITLE.length).trim());
  const short = parseHTML(app.evaluate(`runHeaderDescription(${JSON.stringify(SHORT_DESC)},${JSON.stringify(TITLE)},false)`));
  assert.equal(short.querySelector('.run-header-copy').textContent, SHORT_DESC);
});

test('English mode formats the scheduled baseline title while keeping repository and standalone LOOP names verbatim', async (t) => {
  const app = await fixture(t);
  const repoName = '\u65b0\u5efa\u9879\u76ee';
  const align = { ...run, workflowId: 'scheduled-baseline-align', workflowSnapshot: { id: 'scheduled-baseline-align', name: 'align', nodes: [] }, repository: { name: repoName } };
  const approval = parseHTML(app.evaluate(`approvalCardHTML(${JSON.stringify(align)})`));
  assert.equal(approval.querySelector('.ap-head b').textContent, `${repoName} · Confirm baseline alignment`);

  const standalone = {
    ...run,
    id: 'standalone-run',
    executionContext: { projectId: 'project-1' },
    workflowSnapshot: { ...run.workflowSnapshot, name: repoName },
  };
  const standaloneCard = parseHTML(app.evaluate(`approvalCardHTML(${JSON.stringify(standalone)})`));
  assert.equal(standaloneCard.querySelector('.ap-head b').textContent, repoName);
});
