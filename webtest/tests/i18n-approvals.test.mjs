import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
// Names a person gave the LOOP, its steps and the requirement (escaped non-ASCII
// user data). The UI must show them as typed, never rewrite pieces of them.
const LOOP_NAME = '\u8d70\u67e5\u7f3a\u9677\u4fee\u590d LOOP (\u4e94\u6267\u884c\u5668)';
const STEP_IMPL = '\u5f00\u53d1\u5b9e\u73b0';
const STEP_TEST = '\u6d4b\u8bd5\u9a8c\u8bc1';
const STEP_SKIP = '\u8df3\u8fc7\u7684\u5206\u652f';
const STEP_ACCEPT = '\u4eba\u5de5\u9a8c\u6536';
const STEP_MR = '\u53d1\u8d77 MR';
const ISSUE_TITLE = 'count_words \u591a\u4e2a\u7a7a\u683c\u548c\u6362\u884c\u8ba1\u6570\u9519\u8bef';
const TASK_PROMPT = '\u53ea\u770b\u6d4b\u8bd5\u62a5\u544a';
const USER_DATA = [LOOP_NAME, STEP_TEST, STEP_ACCEPT, STEP_IMPL, STEP_MR, ISSUE_TITLE, TASK_PROMPT];

const run = {
  id: 'run-gate', projectId: 'p1', status: 'waiting', workflowId: 'sweep-fix', createdAt: '2026-11-29T02:00:00Z',
  executionContext: { responsibleUserId: 7, projectId: 'p1', issueId: 'gh-3' },
  workflowSnapshot: {
    id: 'sweep-fix', name: LOOP_NAME, version: 1, revision: 1,
    nodes: [
      { id: 'implement', name: STEP_IMPL, type: 'agent' },
      { id: 'test', name: STEP_TEST, type: 'agent' },
      { id: 'skipped', name: STEP_SKIP, type: 'agent' },
      { id: 'accept', name: STEP_ACCEPT, type: 'approval', rejectTo: 'implement', taskPrompt: TASK_PROMPT },
      { id: 'mr', name: STEP_MR, type: 'agent' },
    ],
    edges: [
      { source: 'implement', target: 'test' }, { source: 'test', target: 'accept' },
      { source: 'skipped', target: 'accept' }, { source: 'accept', target: 'mr' },
    ],
  },
  nodes: {
    implement: { status: 'succeeded' }, test: { status: 'succeeded' },
    skipped: { status: 'skipped' }, accept: { status: 'waiting_approval' },
  },
};

async function approvalCard(lang = 'en') {
  const app = await loadApp({ lang });
  app.router.get('/api/runs/run-gate', run);
  app.router.get('/api/runs', [run]);
  app.router.get('/api/tasks', []);
  app.router.get('/api/issues', []);
  const waitingSince = new Date(Date.now() - 20 * 1000).toISOString();
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.projects=[{id:'p1',key:'SWP',name:'Sweep',ownerId:7,members:[]}];state.projectFilter='p1';
    state.data.issues=[{id:'gh-3',projectId:'p1',number:3,source:'github',title:${JSON.stringify(ISSUE_TITLE)}}];
    state.data.runs=[${JSON.stringify({ ...run, events: [{ type: 'gate.waiting', nodeId: 'accept', timestamp: waitingSince }] })}];
    state.data.tasks=[{id:'task-3',runId:'run-gate',issueId:'gh-3',status:'running'}];
  `);
  await app.evaluate('renderApprovals(true)');
  const card = app.document.querySelector('#approvalList .ap-card');
  if (!card) throw new Error('no card: ' + app.document.querySelector('#approvalList')?.textContent + ' calls=' + JSON.stringify(app.router.calls.map(c => c.path)));
  const reason = app.evaluate(`approvalWaitReason(state.data.runs[0],'accept')`);
  return { app, card, reason };
}

const squash = s => s.replace(/\s+/g, ' ').trim();

test('English approvals card shows a whole English gate reason and keeps LOOP and step names as typed', async (t) => {
  const { app, card } = await approvalCard('en');
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'English'), 'English');

  const reason = [...card.querySelectorAll('.callout-section')]
    .find(s => s.querySelector('.callout-label')?.textContent === 'Why approval is needed');
  assert.ok(reason, `no reason label in: ${squash(card.textContent)}`);
  assert.equal(squash(reason.querySelector('.callout-text').textContent),
    `The LOOP “${LOOP_NAME}” has a human approval gate at this step: “${STEP_TEST}” is done, and a member with access needs to check the results and approve. ` +
    `Approving continues to “${STEP_MR}”; if it does not pass, send it back to “${STEP_IMPL}” to redo. Approval requirements: ${TASK_PROMPT}`);
  const meta = squash(card.querySelector('.ap-meta').textContent);
  assert.match(meta, new RegExp(`Stuck at “${STEP_ACCEPT}”`));
  assert.match(meta, /Just started waiting/);
  assert.equal(squash(card.querySelector('[data-reject]').textContent), `Send back to “${STEP_IMPL}” and rerun downstream`);
  // Apart from the user's own names, nothing on the card contains Han characters.
  let rest = card.textContent;
  for (const name of USER_DATA) rest = rest.split(name).join('');
  assert.ok(!HAN.test(rest), `Non-English product copy left on the card: ${squash(rest)}`);
});

test('i18n shim reports English mode and passes through strings unchanged', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('fallback', 'English'), 'English');
  assert.equal(app.window.lfT('only-first'), 'only-first');
  assert.equal(app.window.lfTranslate('Sample product copy'), 'Sample product copy');
});

test('English approval displays the seeded welcome LOOP and its rework step in English', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customName = '\u7528\u6237\u81ea\u5b9a\u4e49';
  const result = app.evaluate(`(() => {
    const workflow = {
      id:'welcome-workflow', name:'Platform check · script & approval', nodes:[
        {id:'prepare',name:'Generate acceptance report',type:'script'},
        {id:'approve',name:'Please confirm acceptance report',type:'approval',rejectTo:'prepare'},
        {id:'finish',name:'Finish acceptance',type:'script'},
      ],
    };
    const run={id:'run-welcome',status:'waiting',workflowSnapshot:workflow,nodes:{
      prepare:{status:'succeeded'},approve:{status:'waiting_approval'},
    }};
    return {
      reason:approvalWaitReason(run,'approve'),
      button:waitingActionButtons(run.id,'approve',run.nodes.approve,workflow.nodes[1],workflow.nodes,run),
      customized:workflowStepDisplayName(workflow,{id:'prepare',name:${JSON.stringify(customName)}}),
      customLoop:workflowStepDisplayName({id:'my-loop'},workflow.nodes[0]),
    };
  })()`);
  assert.match(result.reason, /The LOOP “Platform check · script & approval”/);
  assert.match(result.reason, /“Generate acceptance report” is done/);
  assert.match(result.reason, /Approving continues to “Finish acceptance”/);
  assert.match(result.button, /Send back to “Generate acceptance report” and rerun downstream/);
  assert.equal(result.customized, customName);
  assert.equal(result.customLoop, 'Generate acceptance report');
});

test('gate reason without neighbours or LOOP name and waiting time read naturally in English', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const out = app.evaluate(`(() => {
    const lone={workflowSnapshot:{nodes:[{id:'only',name:'Confirm',type:'approval'}],edges:[]}};
    const two={workflowSnapshot:{name:'Release',nodes:[{id:'a',name:'Build'},{id:'b',name:'Review'},{id:'g',name:'Gate',type:'approval'}],
      edges:[{source:'a',target:'g'},{source:'b',target:'g'}]},
      nodes:{a:{status:'succeeded'},b:{status:'succeeded'}}};
    const ago=s=>({events:[{type:'gate.waiting',nodeId:'g',timestamp:new Date(Date.now()-s*1000).toISOString()}]});
    return {
      lone:approvalWaitReason(lone,'only'),
      two:approvalWaitReason(two,'g'),
      wait:[30,5*60,3600,3*3600,86400,2*86400].map(s=>waitingForText(ago(s),'g')),
      callout:approvalCalloutHTML({id:'g',name:'Gate',type:'approval',rejectTo:'a'},{status:'waiting_approval'},two.workflowSnapshot.nodes),
    };
  })()`);
  assert.equal(out.lone, 'This LOOP has a human approval gate at this step, and a member with access needs to approve. Approving ends the run.');
  assert.equal(out.two, 'The LOOP “Release” has a human approval gate at this step: “Build”, “Review” are done, and a member with access needs to check the results and approve. Approving ends the run.');
  assert.match(out.callout, /Step: <b data-i18n-data>Gate<\/b>/);
  assert.match(out.callout, /data-i18n-data>Send back to “Build” and rerun downstream</);
  assert.deepEqual(JSON.parse(JSON.stringify(out.wait)), ['Just started waiting', 'Waiting 5 min', 'Waiting 1 hour', 'Waiting 3 hours', 'Waiting 1 day', 'Waiting 2 days']);
});

test('sending a run back prompts and toasts in English, with the step name as typed', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.router.post('/api/runs/run-gate/reject', { ok: true });
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.projects=[{id:'p1',key:'SWP',name:'Sweep',ownerId:7,members:[]}];
    state.data.runs=${JSON.stringify([{ ...run, events: [] }])};
    const b=document.createElement('button');b.dataset.target='implement';b.dataset.targetName=${JSON.stringify(STEP_IMPL)};window.__rejectBtn=b;
  `);
  const pending = app.evaluate(`rejectRun('run-gate','accept',window.__rejectBtn)`);
  await new Promise(r => setTimeout(r, 50));
  const dialog = app.document.querySelector('#confirmModal');
  assert.ok(dialog?.classList.contains('open'), 'reject prompt did not open');
  assert.equal(app.document.querySelector('#confirmTitle').textContent, `Send work back to “${STEP_IMPL}”`);
  const message = app.document.querySelector('#confirmMessage');
  assert.equal(message.textContent, `This resets “${STEP_IMPL}” and everything after it. Enter the reason:`);
  assert.ok(message.hasAttribute('data-i18n-data'));
  assert.ok(app.document.querySelector('#confirmTitle').hasAttribute('data-i18n-data'));
  const label = app.document.querySelector('#confirmPromptLabel');
  assert.equal(label.textContent, `Send work back to “${STEP_IMPL}”`);
  assert.ok(label.hasAttribute('data-i18n-data'), 'prompt label preserves user data');
  app.document.querySelector('#confirmOkBtn').click();
  await pending;
  await new Promise(r => setTimeout(r, 50));
  const last = [...app.document.querySelectorAll('.toast-item-msg')].pop();
  assert.ok(last, 'no toast after rejecting');
  assert.equal(last.textContent, `Sent back to “${STEP_IMPL}”. Rerunning downstream`);
  assert.ok(last.hasAttribute('data-i18n-data'), 'toast message preserves user data');
  const call = app.router.calls.find(c => c.path === '/api/runs/run-gate/reject');
  assert.equal(call?.body?.targetId, 'implement');
  assert.equal(call?.body?.reason, 'Verification failed — fix it upstream and resubmit');
});

test('bulk approve and bulk reject report counts in English', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.router.post(/\/api\/runs\/[^/]+\/approve$/, { ok: true });
  app.router.post(/\/api\/runs\/[^/]+\/reject$/, { ok: true });
  const runs = ['run-a', 'run-b'].map(id => ({ ...run, id, events: [] }));
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.projects=[{id:'p1',key:'SWP',name:'Sweep',ownerId:7,members:[]}];
    state.data.runs=${JSON.stringify(runs)};
    state.approvalItems=${JSON.stringify(runs)};
    approvalSelection().add(approvalKey('run-a','accept'));approvalSelection().add(approvalKey('run-b','accept'));
  `);
  const toasts = () => [...app.document.querySelectorAll('.toast-item-msg')].map(e => e.textContent);
  const approve = app.evaluate(`batchApproveApprovals()`);
  await new Promise(r => setTimeout(r, 50));
  app.document.querySelector('#confirmOkBtn').click();
  await approve;
  await new Promise(r => setTimeout(r, 50));
  assert.equal(toasts().pop(), 'Approved 2 runs');
  assert.equal(app.router.calls.filter(c => /\/approve$/.test(c.path)).length, 2);

  app.evaluate(`
    state.approvalItems=${JSON.stringify(runs)};
    approvalSelection().add(approvalKey('run-a','accept'));approvalSelection().add(approvalKey('run-b','accept'));
  `);
  const reject = app.evaluate(`batchRejectApprovals()`);
  await new Promise(r => setTimeout(r, 50));
  app.document.querySelector('#confirmOkBtn').click();
  await reject;
  await new Promise(r => setTimeout(r, 50));
  assert.equal(toasts().pop(), 'Sent back 2 runs');
  const last = [...app.document.querySelectorAll('.toast-item-msg')].pop();
  assert.ok(last.hasAttribute('data-i18n-data'));
});

test('the next dialog after a reject prompt clears data-i18n-data markers', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const prompt = app.evaluate(`afPrompt({title:'Send work back to “Implementation”',titleData:true,message:'x',messageData:true})`);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(app.document.querySelector('#confirmTitle').hasAttribute('data-i18n-data'));
  assert.ok(app.document.querySelector('#confirmPromptLabel').hasAttribute('data-i18n-data'));
  app.document.querySelector('#confirmCancelBtn').click();
  await prompt;
  const confirm = app.evaluate(`afConfirm({title:'Confirm action',message:'Continue?'})`);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(!app.document.querySelector('#confirmTitle').hasAttribute('data-i18n-data'), 'title marker leaked into the next dialog');
  assert.ok(!app.document.querySelector('#confirmMessage').hasAttribute('data-i18n-data'), 'message marker leaked into the next dialog');
  app.document.querySelector('#confirmCancelBtn').click();
  await confirm;
  const next = app.evaluate(`afPrompt({title:'Rename',label:'New name'})`);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(!app.document.querySelector('#confirmPromptLabel').hasAttribute('data-i18n-data'), 'label marker leaked into the next prompt');
  app.document.querySelector('#confirmCancelBtn').click();
  await next;
  const own = app.evaluate(`afPrompt({title:'Send work back to “Implementation”',titleData:true,label:'Rework reason'})`);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(app.document.querySelector('#confirmTitle').hasAttribute('data-i18n-data'));
  assert.ok(!app.document.querySelector('#confirmPromptLabel').hasAttribute('data-i18n-data'), 'an explicit label is not user data');
  app.document.querySelector('#confirmCancelBtn').click();
  await own;
});

test('bulk bar reads in English and keeps the count in sync', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const runs = ['run-a', 'run-b', 'run-c'].map(id => ({ ...run, id, events: [] }));
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.projects=[{id:'p1',key:'SWP',name:'Sweep',ownerId:7,members:[]}];
    state.data.runs=${JSON.stringify(runs)};state.approvalItems=state.data.runs;
  `);
  const bar = app.evaluate(`approvalBatchBarHTML(state.approvalItems)`);
  const host = app.document.createElement('div');host.innerHTML = bar;
  assert.equal(squash(host.querySelector('.ap-batch-all').textContent), 'Select all 3 approvable');
  assert.equal(host.querySelector('[data-ap-batch-count]').textContent, '0 selected');
  assert.equal(host.querySelector('.ap-batch-tip').textContent, 'Each run is approved in turn; results are summed up');
  assert.equal(host.querySelector('[data-ap-batch-reject]').textContent, 'Send back upstream');
  assert.equal(host.querySelector('[data-ap-batch-approve]').textContent, 'Approve selected');
  assert.ok(!HAN.test(host.textContent), squash(host.textContent));
  app.document.querySelector('#approvalBatch')?.remove();
  host.id = 'approvalBatch';app.document.body.appendChild(host);
  app.evaluate(`approvalSelection().add(approvalKey('run-a','accept'));approvalSelection().add(approvalKey('run-c','accept'));refreshApprovalBatchUI()`);
  assert.equal(host.querySelector('[data-ap-batch-count]').textContent, '2 selected');
});

test('bulk approve failures keep the LOOP name and error message in English', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.router.post('/api/runs/run-a/approve', { ok: true });
  app.router.post('/api/runs/run-b/approve', { status: 409, body: { error: 'Work item is delivered. Reopen it before triggering a LOOP' } });
  const runs = ['run-a', 'run-b'].map(id => ({ ...run, id, events: [] }));
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.projects=[{id:'p1',key:'SWP',name:'Sweep',ownerId:7,members:[]}];
    state.data.runs=${JSON.stringify(runs)};state.approvalItems=state.data.runs;
    approvalSelection().add(approvalKey('run-a','accept'));approvalSelection().add(approvalKey('run-b','accept'));
  `);
  const approve = app.evaluate(`batchApproveApprovals()`);
  await new Promise(r => setTimeout(r, 50));
  app.document.querySelector('#confirmOkBtn').click();
  await approve;
  await new Promise(r => setTimeout(r, 50));
  const last = [...app.document.querySelectorAll('.toast-item-msg')].pop();
  assert.equal(last.textContent, `Approved 1, 1 failed: ${LOOP_NAME}: Work item is delivered. Reopen it before triggering a LOOP`);
  assert.ok(last.hasAttribute('data-i18n-data'));
});
