import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

const reason = "A run is still open. Finish or stop it before deleting.";
const blockedIssue = {
  id: 'delete-feedback', projectId: 'project-1', title: 'International site plan upgrade',
  status: 'closed', closeSource: 'manual', source: 'local', priority: 'medium',
  deletionAllowed: false, closureAllowed: false,
  deletionBlock: { code: 'active', reason, runId: 'active-run' },
};

function showMenu(app, issue) {
  app.evaluate(`{
    state.data.issues=[${JSON.stringify(issue)}];
    state.data.tasks=[];state.data.runs=[];
    const trigger=document.createElement('button');
    document.body.appendChild(trigger);
    showIssueActionMenu({preventDefault(){},stopPropagation(){},currentTarget:trigger},'${issue.id}');
  }`);
  return app.document.querySelector('#issueActionPopover');
}

test('closed issue with active work shows the reason and links to the active run', async t => {
  const app = await loadApp();
  t.after(app.close);
  app.evaluate(`openRunFromId=(id,opts)=>window.deletionDestination={id,opts}`);
  app.evaluate(`state.issueDetailData={issue:${JSON.stringify({ ...blockedIssue, deletionBlock: { code:'active', reason:'Stale drawer data', runId:'stale-run' } })}}`);
  const menu = showMenu(app, blockedIssue);
  const deletion = menu.querySelector('[data-action="delete"]');
  assert.equal(deletion.disabled, true);
  assert.equal(app.document.getElementById(deletion.getAttribute('aria-describedby')).textContent, reason);
  assert.match(menu.textContent, /Reopen/);
  assert.match(menu.textContent, /View the related run/);
  assert.equal(menu.querySelector('[data-action="edit"]'), null);
  assert.equal(app.document.activeElement, menu.querySelector('[data-action="reopen"]'));
  app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  assert.equal(app.document.activeElement, menu.querySelector('[data-issue-deletion-context]'));
  menu.querySelector('[data-issue-deletion-context]').click();
  assert.deepEqual(structuredClone(app.evaluate('window.deletionDestination')), {
    id: 'active-run', opts: { forceRuns: true },
  });
  assert.equal(menu.hidden, true);
  assert.equal(app.router.calls.some(c => c.method === 'DELETE'), false);
});

test('ordinary, forced, clarifying, and unknown deletion states are shown in the menu', async t => {
  const app = await loadApp();
  t.after(app.close);
  let menu = showMenu(app, { ...blockedIssue, deletionAllowed: true, deletionBlock: undefined });
  assert.equal(menu.querySelector('[data-action="delete"]').disabled, false);
  assert.equal(menu.querySelector('[data-action="delete"]').textContent, "Delete requirement");
  assert.equal(menu.querySelector('.issue-delete-reason'), null);
  menu = showMenu(app, { ...blockedIssue, deletionAllowed: true, clarification: { status: 'analyzing' } });
  assert.equal(menu.querySelector('[data-action="delete"]').disabled, true);
  assert.match(menu.querySelector('.issue-delete-reason').textContent, /Clarification is running/);
  assert.match(menu.querySelector('[data-issue-deletion-context]').textContent, /View clarification/);
  menu = showMenu(app, { ...blockedIssue, status: 'done', deletionAllowed: true, deletionRequiresForce: true, deletionBlock: undefined });
  assert.equal(menu.querySelector('[data-action="delete"]').textContent, "Force delete");
  assert.equal(menu.querySelector('[data-action="delete"]').disabled, false);
  menu = showMenu(app, { ...blockedIssue, deletionAllowed: undefined, deletionBlock: undefined });
  assert.match(menu.querySelector('.issue-delete-reason').textContent, /Refresh and try again/);
  assert.doesNotMatch(menu.querySelector('.issue-delete-reason').textContent, /succeeded/);
});

test('drawer uses fresh server restrictions and displays the task that prevents deletion', async t => {
  const app = await loadApp();
  t.after(app.close);
  const taskReason = "A task is still open. Finish or stop it before deleting.";
  const issue = { ...blockedIssue, deletionBlock: { code: 'active', reason: taskReason, taskId: 'queued-task' } };
  app.router.get('/api/issues/delete-feedback', { issue, comments: [] });
  app.router.get('/api/issues/delete-feedback/requirement', {});
  app.router.get('/api/tasks/queued-task', {
    id: 'queued-task', issueId: issue.id, status: 'queued', createdAt: '2026-01-01T00:00:00Z',
  });
  app.evaluate(`state.data.issues=[${JSON.stringify({ ...issue, deletionAllowed: true, deletionBlock: undefined })}];state.data.tasks=[];state.data.runs=[]`);
  await app.evaluate(`openIssueDetail('delete-feedback','overview')`);
  assert.equal(app.evaluate('state.issueDetailData.issue.deletionAllowed'), false);
  assert.equal(app.evaluate('state.data.issues[0].deletionAllowed'), false);
  const drawer = app.document.querySelector('#issueDetailBody');
  assert.equal(drawer.querySelector('[data-delete-issue]').disabled, true);
  assert.equal(drawer.querySelector('.issue-delete-reason').textContent, taskReason);
  drawer.querySelector('[data-issue-deletion-context]').click();
  await settle(4);
  assert.equal(app.evaluate('state.issueDetailTab'), 'activity');
  assert.match(drawer.textContent, /Task blocking deletion/);
  assert.match(drawer.textContent, /queued-task/);
  assert.match(drawer.textContent, /Pending/);
  await app.evaluate(`deleteIssueById('delete-feedback')`);
  assert.equal(app.router.calls.some(c => c.method === 'DELETE'), false);

  app.router.get('/api/issues/delete-feedback', { issue: { ...issue, deletionAllowed: true, deletionRequiresForce: true, deletionBlock: undefined }, comments: [] });
  await app.evaluate(`openIssueDetail('delete-feedback','overview')`);
  assert.equal(app.evaluate('state.issueDetailData.issue.deletionAllowed'), true);
  const force = drawer.querySelector('[data-delete-issue]');
  assert.equal(force.disabled, false);
  assert.equal(force.textContent, "Force delete");
  assert.equal(drawer.querySelector('.issue-delete-reason'), null);
  force.click();
  assert.equal(app.document.querySelector('#confirmTitle').textContent, "Force-delete requirement");
  assert.match(app.document.querySelector('#confirmMessage').textContent, /logs, outputs, and workspaces.*cannot be undone/);
  assert.doesNotMatch(app.document.querySelector('#confirmMessage').textContent, /TAPD|Gongfeng/);
  app.document.querySelector('#confirmCancelBtn').click();
  await settle(4);
  assert.equal(app.router.calls.some(c => c.method === 'DELETE'), false);

  force.click();
  app.document.querySelector('#confirmOkBtn').click();
  await settle(4);
  assert.equal(app.router.calls.find(c => c.method === 'DELETE')?.search, '?force=true');
});

test('bulk selection explains protected rows and escapes server-provided reasons', async t => {
  const app = await loadApp();
  t.after(app.close);
  const malicious = '<img src=x onerror=alert(1)>';
  const issue = { ...blockedIssue, title: malicious, deletionBlock: { code: 'active', reason: malicious } };
  app.evaluate(`
    state.data.issues=[${JSON.stringify(issue)},${JSON.stringify({ ...blockedIssue, id: 'allowed', deletionAllowed: true, deletionBlock: undefined })}];
    state.projectFilter='';state.issueQuery='';state.issueRunFilter='';state.issueStatusFilter='';state.issueAssigneeFilter='';
    state.data.tasks=[];state.data.runs=[];state.issueView='table';
    setIssueSelectionMode(true);
  `);
  const host = app.document.querySelector('#issueBulkActions');
  const blocked = app.document.querySelector('[data-issue-select="delete-feedback"]');
  assert.equal(blocked.disabled, true);
  assert.match(blocked.getAttribute('aria-label'), /onerror/);
  assert.match(host.querySelector('.issue-bulk-blocked summary').textContent, /1 items cannot be deleted/);
  assert.equal(host.querySelector('.issue-bulk-blocked p').textContent, malicious);
  assert.equal(host.querySelector('img'), null);
  assert.equal(app.document.querySelector('[data-issue-select="allowed"]').disabled, false);
  host.querySelector('.issue-bulk-blocked summary').click();
  assert.equal(host.querySelector('.issue-bulk-blocked').open, true);
  app.document.querySelector('[data-issue-select="allowed"]').click();
  assert.equal(host.querySelector('.issue-bulk-blocked').open, true, 'selection changes preserve expanded reasons');
  app.evaluate(`openIssueDetail=(id,tab)=>window.deletionDestination={id,tab}`);
  host.querySelector('[data-issue-deletion-context]').click();
  assert.deepEqual(structuredClone(app.evaluate('window.deletionDestination')), { id: issue.id, tab: 'activity' });
});
