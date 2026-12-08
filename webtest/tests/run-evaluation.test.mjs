import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from '../lib/load-app.mjs';

const run = {
  id: 'run-eval', status: 'succeeded', workflowId: 'sop',
  executionContext: { projectId: 'project' },
  workflowSnapshot: {
    id: 'sop', name: 'Delivery Flow',
    nodes: [{ id: 'verify', name: 'Verify delivery', agentId: 'reviewer' }],
  },
};

function mount(app, selected = run) {
  app.evaluate(`{
    const run = ${JSON.stringify(selected)};
    state.selectedRun = run.id;
    state.activeRun = run;
    const host = document.querySelector('#runDetail');
    host.innerHTML = '<div data-run-pane="eval">' + runEvalPaneHTML(run) + '</div>';
    bindRunEvalPane(run, host);
  }`);
  return app.document.querySelector('[data-run-pane="eval"]');
}

test('evaluation follows server stages and ignores partial model output', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const running = { id: 'eval-1', runId: run.id, status: 'running', model: 'codex:model-x' };
  app.router.get('/api/runs/run-eval/eval', running);
  const pane = mount(app);
  await app.evaluate(`loadRunEval('${run.id}')`);
  assert.equal(pane.querySelector('[data-start-run-eval]').disabled, true);
  assert.equal(pane.querySelector('[aria-current="step"]').textContent.trim(), "Queued");

  const [source] = app.window.EventSource.instances.filter(stream => stream.url.endsWith('/eval/stream'));
  source.emit({ stage: 'collecting' }, 'thought');
  source.emit({ stage: 'evaluating' }, 'thought');
  const status = pane.querySelector('.run-eval-live [role="status"]');
  assert.equal(pane.querySelector('[aria-current="step"]').textContent.trim(), "Analyzing & scoring");
  assert.equal(pane.querySelectorAll('.run-eval-steps .is-complete').length, 2);
  for (const text of ['can', 'use', 'descriptive', 'IDs']) source.emit({ kind: 'thinking', text }, 'thought');
  source.emit({ stage: 'collecting' }, 'thought'); // Replay after reconnect.
  assert.doesNotMatch(pane.textContent, /descriptive/);
  assert.match(status.textContent, /Inspecting workflow structure/);

  source.readyState = app.window.EventSource.CONNECTING;
  source.dispatchEvent(new app.window.Event('error'));
  assert.match(status.textContent, /Reconnecting to evaluation/);
  source.readyState = app.window.EventSource.OPEN;
  source.dispatchEvent(new app.window.Event('open'));
  assert.match(status.textContent, /Inspecting workflow structure/);

  source.emit({ stage: 'validating' }, 'thought');
  assert.equal(pane.querySelector('[aria-current="step"]').textContent.trim(), "Validating & saving");
  source.emit({ ...running, status: 'succeeded', score: 84, passed: true, result: { summary: 'Verification completed.' } }, 'done');
  assert.equal(source.readyState, app.window.EventSource.CLOSED);
  assert.match(pane.querySelector('.run-eval-verdict').textContent, /84[\s\S]*Verification completed/);
  assert.equal(pane.querySelector('[data-start-run-eval]').textContent, "Re-evaluate");
});

test('evaluation updates are scoped to the selected run', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const running = { id: 'eval-1', runId: run.id, status: 'running' };
  app.router.get('/api/runs/run-eval/eval', running);
  app.router.get('/api/runs/another/eval', { id: 'eval-2', runId: 'another', status: 'running' });

  mount(app);
  await app.evaluate(`loadRunEval('${run.id}')`);
  const originalSource = app.window.EventSource.instances.at(-1);
  const otherPane = mount(app, { ...run, id: 'another' });
  await app.evaluate(`loadRunEval('another')`);
  const currentSource = app.window.EventSource.instances.at(-1);
  assert.equal(originalSource.readyState, app.window.EventSource.CLOSED);
  originalSource.emit({ ...running, status: 'succeeded', score: 82 }, 'done');
  assert.equal(otherPane.querySelector('[aria-current="step"]').textContent.trim(), "Queued");

  currentSource.emit({ error: 'Executor unavailable' }, 'error');
  assert.match(otherPane.querySelector('.run-eval-failed').textContent, /Executor unavailable/);
  assert.equal(otherPane.querySelector('[data-start-run-eval]').disabled, false);
});

test('a stream snapshot from a replica without the job keeps the evaluation running', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const running = { id: 'eval-1', runId: run.id, status: 'running' };
  app.router.get('/api/runs/run-eval/eval', running);
  const pane = mount(app);
  await app.evaluate(`loadRunEval('${run.id}')`);
  const source = app.window.EventSource.instances.at(-1);

  source.emit(running, 'done');
  assert.equal(pane.querySelector('.run-eval-failed'), null);
  assert.equal(pane.querySelector('[data-start-run-eval]').disabled, true);
  assert.notEqual(source.readyState, app.window.EventSource.CLOSED);
  source.emit({ ...running, status: 'succeeded', score: 84, result: { summary: 'Evaluation completed.' } }, 'done');
  assert.match(pane.querySelector('.run-eval-verdict').textContent, /Evaluation completed/);
});

test('recommendations preview the actual change and show the server writeback outcome', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const prompt = 'Verify artifacts before delivery and attach <completion-evidence>.';
  const recommendation = {
    id: 'append', action: 'append_task_prompt', target: 'agent', nodeId: 'verify',
    set: { instructionsDelta: prompt },
  };
  const report = {
    id: 'eval-1', runId: run.id, status: 'succeeded', score: 67, passed: false,
    facts: { editableCatalog: { agents: [{ id: 'reviewer', name: 'Reviewer role', shared: true }] } },
    result: {
      summary: 'Insufficient delivery evidence.',
      dimensions: { delivery: 50, tokens: 88 },
      findings: [
        { severity: 'info', dimension: 'tokens', message: 'Cache available.' },
        { severity: 'error', dimension: 'delivery', message: 'Missing verification evidence.', evidence: 'seq 42: <missing>' },
      ],
      recommendations: [
        recommendation,
        { id: 'limit', action: 'workflow.update_node', nodeId: 'verify', set: { maxReworks: 0 } },
        { id: 'partial', action: 'append_instructions', target: 'agent', targetId: 'reviewer' },
      ],
    },
  };
  const resultWith = (patch) => ({
    ...report, result: { ...report.result, recommendations: [
      { ...recommendation, ...patch }, ...report.result.recommendations.slice(1),
    ] },
  });
  app.router.get('/api/runs/run-eval/eval', report);
  app.router.post('/api/runs/run-eval/eval/apply', resultWith({ applyError: 'This role has been removed' }));
  const pane = mount(app);
  await app.evaluate(`loadRunEval('${run.id}')`);

  const firstFinding = pane.querySelectorAll('.run-eval-list')[0].firstElementChild;
  assert.match(firstFinding.textContent, /Delivery completeness/);
  assert.equal(firstFinding.querySelector('details').open, false);
  assert.equal(firstFinding.querySelector('pre').textContent, 'seq 42: <missing>');
  assert.match(pane.querySelector('.run-eval-verdict').textContent, /Below threshold/);

  const row = (id) => pane.querySelector(`[data-eval-recommendation="${id}"]`);
  assert.match(row('append').textContent, /Append role instructions[\s\S]*Reviewer role[\s\S]*Verify delivery/);
  assert.equal(row('append').querySelector('pre').textContent, prompt);
  assert.match(row('limit').querySelector('dl').textContent, /Maximum reworks0/);
  assert.match(row('partial').textContent, /Advisory/);
  assert.equal(row('partial').querySelector('[data-apply-eval]'), null);

  row('append').querySelector('details').open = true;
  app.evaluate(`window.afConfirm = async () => false`);
  await row('append').querySelector('[data-apply-eval]').onclick();
  const calls = () => app.router.calls.filter(call => call.path.endsWith('/eval/apply'));
  assert.equal(calls().length, 0);

  app.evaluate(`window.afConfirm = async (options) => { window.lastEvalConfirmation = options; return true; }`);
  await row('append').querySelector('[data-apply-eval]').onclick();
  assert.match(app.window.lastEvalConfirmation.message, /Roles · Reviewer role[\s\S]*evaluation copy in this project/);
  assert.deepEqual(calls()[0].body, { evalId: 'eval-1', recommendationIds: ['append'] });
  assert.match(row('append').querySelector('[role="alert"]').textContent, /This role has been removed/);
  assert.equal(row('append').querySelector('details').open, true);
  assert.doesNotMatch(app.document.body.textContent, /Recommendation applied/);

  app.router.post('/api/runs/run-eval/eval/apply', resultWith({ status: 'applied', appliedTargetId: 'reviewer-project' }));
  app.router.get('/api/agents', [{ id: 'reviewer-project', name: 'Reviewer role (eval copy)' }]);
  await row('append').querySelector('[data-apply-eval]').onclick();
  assert.match(row('append').textContent, /Applied[\s\S]*Reviewer role \(eval copy\)/);
  assert.equal(row('append').querySelector('[data-open-eval-target]').dataset.openEvalId, 'reviewer-project');
  assert.equal(row('append').querySelector('[data-apply-eval]'), null);
});

test('recommendations whose targetId names a node show the LOOP or role the server writes', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const report = {
    id: 'eval-node-target', runId: run.id, status: 'succeeded', score: 54, passed: false,
    facts: { editableCatalog: { agents: [{ id: 'reviewer', name: 'Reviewer role' }] } },
    result: {
      recommendations: [
        { id: 'retry', target: 'workflow', action: 'update_node', nodeId: 'verify', targetId: 'verify', set: { maxAttempts: 3 } },
        { id: 'prompt', target: 'agent', action: 'append_task_prompt', nodeId: 'verify', targetId: 'verify', text: 'Attach verification evidence.' },
      ],
    },
  };
  app.router.get('/api/runs/run-eval/eval', report);
  app.router.post('/api/runs/run-eval/eval/apply', report);
  const pane = mount(app);
  await app.evaluate(`loadRunEval('${run.id}')`);
  const row = (id) => pane.querySelector(`[data-eval-recommendation="${id}"]`);
  assert.match(row('retry').querySelector('.run-eval-target').textContent, /LOOP\s*Delivery Flow/);
  assert.match(row('prompt').querySelector('.run-eval-target').textContent, /Roles\s*Reviewer role/);

  app.evaluate(`window.afConfirm = async (options) => { window.lastEvalConfirmation = options; return true; }`);
  await row('retry').querySelector('[data-apply-eval]').onclick();
  assert.match(app.window.lastEvalConfirmation.message, /LOOP · Delivery Flow/);
});

test('a rejected start follows the evaluation that is already running', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  app.router.get('/api/assistant/models', {
    engines: [{ id: 'codex', name: 'Codex', personal: true }],
    models: [{ id: 'codex:model-x', name: 'Model X', engine: 'codex' }],
  });
  app.router.get('/api/runs/run-eval/eval', { id: 'eval-old', runId: run.id, status: 'succeeded', score: 80, result: {} });
  const pane = mount(app);
  await app.evaluate(`loadRunEval('${run.id}')`);

  // Another tab started an evaluation that this page has not seen yet.
  app.router.post('/api/runs/run-eval/eval', { status: 409, body: { error: "An evaluation is already running for this run." } });
  app.router.get('/api/runs/run-eval/eval', { id: 'eval-new', runId: run.id, status: 'running' });
  await app.evaluate(`startRunEval(state.activeRun)`);
  assert.equal(pane.querySelector('[data-start-run-eval]').disabled, true);
  assert.equal(pane.querySelector('[aria-current="step"]').textContent.trim(), "Queued");
  assert.ok(app.window.EventSource.instances.some(stream => stream.url.endsWith('/eval/stream') && stream.readyState !== 2));
});

test('the gate preview formats its yes and no values directly', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const preview = (required) => app.evaluate(`runEvalChange({
    gate: { id: 'unit', name: 'Unit tests', mode: 'mr', required: ${required} },
  }, 'agent.upsert_gate')`);
  const required = (value) => preview(value).fields.find(([label]) => label === 'Required')[1];
  assert.equal(required(false), 'No');
  assert.equal(required(true), 'Yes');
  assert.equal(app.window.LF_I18N_EN['No'], undefined);
});

test('a LOOP trace detection record is titled with the LOOP wording', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  app.evaluate(`state.runEval = ${JSON.stringify({
    id: 'sopdet-run-eval', runId: run.id, status: 'succeeded', sopDetection: true,
    result: { summary: 'Found 1 repeated call', findings: [{ message: 'Repeatedly read the same file', evidence: 'read README.md ×3' }] },
  })}`);
  const pane = mount(app);
  const panel = pane.querySelector('.run-eval-panel');
  assert.equal(panel.querySelector('h4').textContent.trim(), "LOOP auto-check");
  assert.doesNotMatch(panel.textContent, /SOP/);
  assert.match(panel.textContent, /Found 1 repeated call/);
  assert.match(panel.querySelector('li b').textContent, /Repeatedly read the same file/);
});
