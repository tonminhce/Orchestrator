import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;

test('English mode renders page copy and empty states without Han characters across tested views', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'No runs in progress'), 'No runs in progress');

  const html = await readFile(path.join(WEB_ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(html, HAN);

  app.evaluate(`
    state.data.runs=[]; state.data.projects=[]; state.data.issues=[]; state.data.sandboxes=[];
    state.data.scheduleJobs=[]; state.approvalItems=[];
    switchView('runs'); renderRuns();
    switchView('projects'); renderProjectList();
    state.assetType='sandboxes'; state.sandboxScope='project'; switchView('sandboxes'); renderAssets();
    switchView('aiSchedules'); renderScheduleJobs();
    switchView('access');
    switchView('approvals'); renderApprovals(true);
    switchView('issues'); renderIssues();
  `);
  await settle(6);

  const assistantHTML = app.evaluate("assistantPrefsFormHTML({ instructions: '', sendMode: 'enter', messageDuringGeneration: 'queue', approvalReviewMode: 'follow' })");
  assert.doesNotMatch(assistantHTML, HAN);

  assert.equal(app.document.querySelector('#runsLiveState [data-live-text]')?.textContent.trim(), 'No runs in progress');
  assert.equal(app.document.querySelector('#startIssueSelection')?.textContent.trim(), 'Bulk actions');
  assert.equal(app.document.querySelector('#projectAdminFilters [data-project-filter="mine"]')?.textContent.trim(), "I'm in");
  for (const id of ['runsView', 'projectsView', 'assetsView', 'aiSchedulesView', 'guideView', 'approvalsView', 'issuesView']) {
    const el = app.document.getElementById(id);
    assert.ok(el, `missing #${id}`);
    assert.doesNotMatch(el.textContent, HAN, `#${id} contains Han characters`);
  }
});

test('the i18n shim leaves user-authored names untouched', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const userName = '\u8d70\u67e5\u8d26\u53f7';
  assert.equal(app.window.lfTranslate(userName), userName);
  assert.equal(app.window.LF_I18N_EN[userName], undefined);
});

test('English mode renders the requirement table header as eleven aligned cells', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate(`switchView('issues'); renderIssues();`);
  await settle(2);
  const head = app.document.querySelector('#issueBoard .issue-table-head');
  assert.ok(head, 'issue table head rendered');
  const cells = [...head.querySelectorAll(':scope > span')].map(c => c.textContent);
  assert.equal(cells.length, 11);
  assert.deepEqual(cells, ['ID', 'Title', 'Source', 'Assignee', 'Repo', 'Priority', 'Linked LOOP', 'Status', 'Stage', 'Progress', 'Actions']);
  assert.equal(head.className, 'issue-table-row issue-table-head');
});

test('English mode keeps styled sibling blocks intact in rendered components', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const host = app.document.createElement('div');
  host.innerHTML = app.evaluate(`(() => {
    return themeSegmentHTML() + credentialPanelHTML({});
  })()`);
  assert.equal(host.querySelector('#uppThemeLabel').textContent, 'Appearance');
  assert.deepEqual([...host.querySelectorAll('[data-theme-pref]')].map(b => b.textContent.trim()), ['Light', 'Dark', 'System default']);
  assert.ok(host.querySelector('[data-credential-configured-count]'));
  assert.doesNotMatch(host.textContent, HAN);
});

test('English mode keeps a user-named project untouched alongside English UI badges', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const projectName = '\u6d4b\u8bd5\u9879\u76ee';
  const html = app.evaluate(`projectCardHTML({ id: 'p-custom', key: 'TST', name: ${JSON.stringify(projectName)}, workflowId: '' })`);
  const host = app.document.createElement('div');
  host.innerHTML = html;
  assert.equal(host.querySelector('h3 [data-i18n-skip]').textContent, projectName);
  assert.match(host.querySelector('.pa-card-desc').textContent, /No project description/);
  assert.doesNotMatch(host.querySelector('.pa-card-desc').textContent, HAN);
});
