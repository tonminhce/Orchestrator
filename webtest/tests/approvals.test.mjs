import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

test('approval helpers explain gates, failures, pauses, and contextual payloads', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const result = app.evaluate(`
    (() => {
      const run={id:'approval-run',status:'waiting',workflowId:'flow-1',pauseRequested:false,
        workflowSnapshot:{id:'flow-1',name:'Delivery LOOP',version:1,revision:1,nodes:[
          {id:'build',name:'Build',type:'script'},
          {id:'review',name:'Human acceptance',type:'approval',rejectTo:'build',taskPrompt:'Check test results'},
          {id:'ship',name:'Release',type:'agent'}],
          edges:[{source:'build',target:'review'},{source:'review',target:'ship'}]},
        nodes:{build:{status:'succeeded'},review:{status:'waiting_approval',gateResult:{decision:'human',actionRequired:'Check screenshots',
          reason:'Visual diff',summary:'Needs confirmation',findings:[{title:'Button color',evidence:'Screenshot 1'}]}}}};
      state.data.runs=[run];state.activeRun=run;
      return {
        waiting:waitingNodeId(run),
        reason:approvalWaitReason(run,'review'),
        sections:humanGateSectionsHTML(run.nodes.review,run,run.workflowSnapshot.nodes[1]),
        buttons:waitingActionButtons(run.id,'review',run.nodes.review,run.workflowSnapshot.nodes[1],run.workflowSnapshot.nodes),
        context:withHumanContext({nodeId:'review',reason:'Human approval',context:'Please keep logs'}),
        paused:pausedRunPanelHTML({...run,pauseRequested:true,nodes:{review:{status:'waiting_approval',activity:'Paused by user'}}}),
        recovery:failedNodeRecoveryCalloutHTML(run.id,{id:'build',name:'Build',type:'script'},{error:'exit 1'}),
        agentRecovery:failedNodeRecoveryCalloutHTML(run.id,{id:'ship',name:'Release',type:'agent'},
          {error:'CodeBuddy API Key invalid',gateResult:{decision:'pass',summary:'Implemented',findings:[{title:'Check',evidence:'Failed'}]}}),
        callout:approvalCalloutHTML(run.workflowSnapshot.nodes[1],run.nodes.review,run.workflowSnapshot.nodes),
        retryPanel:failedResumePanelHTML({...run,status:'failed',nodes:{build:{status:'failed'}},
          workflowSnapshot:{...run.workflowSnapshot,nodes:[{id:'build',name:'Build',type:'script'}]}}),
        pausedNodes:pausedWorkflowNodes({...run,pauseRequested:true,nodes:{review:{status:'waiting_approval',activity:'Paused by user'}}}).map(n=>n.id),
        refresh:refreshRunSOPButtonHTML({...run,status:'waiting'})
      };
    })()
  `);
  assert.equal(result.waiting, 'review');
  assert.match(result.reason, /“Build” is done/);
  assert.match(result.reason, /Approving continues to “Release”/);
  assert.match(result.sections, /Visual diff|Button color|Screenshot 1/);
  assert.match(result.buttons, /Send back to “Build”/);
  assert.match(result.context.reason, /Human-supplied context/);
  assert.match(result.paused, /Run paused/);
  assert.doesNotMatch(result.recovery, /data-pass-node|data-approve/);
  assert.match(result.recovery, /Retry this step/);
  assert.match(result.agentRecovery, /Retry this step/);
  assert.match(result.agentRecovery, /Configure CodeBuddy API Key/);
  assert.match(result.callout, /Awaiting human approval/);
  assert.match(result.retryPanel, /Retry failed step/);
  assert.equal(JSON.stringify(result.pausedNodes), JSON.stringify(['review']));
});

test('paused scripts can only be skipped from advanced recovery and still require a usable route', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const run = {
    id: 'paused-script', status: 'waiting', pauseRequested: true,
    workflowSnapshot: {
      nodes: [{id:'route', name:'Route', type:'script'}, {id:'next', name:'Next', type:'script'}],
      edges: [{source:'route', target:'next', condition:{type:'route', values:['next']}}],
    },
    nodes: {route:{status:'waiting_approval', activity:"Paused by user"}},
  };
  for (const [edges, canPass] of [[run.workflowSnapshot.edges, false], [[], true]]) {
    const paused = {...run, workflowSnapshot:{...run.workflowSnapshot, edges}};
    const panel = app.document.createElement('div');
    panel.innerHTML = app.evaluate(`pausedRunPanelHTML(${JSON.stringify(paused)})`);
    assert.ok(panel.querySelector('[data-resume-paused]'));
    assert.equal(panel.querySelector('[data-pass-node]'), null);
    panel.innerHTML = app.evaluate(`pausedRunPanelHTML(${JSON.stringify(paused)},{advanced:true})`);
    const advanced = panel.querySelector('.run-advanced-recovery');
    assert.equal(Boolean(advanced?.querySelector('[data-pass-node]')), canPass);
    if (advanced) assert.equal(advanced.open, false);
  }
});

test('technical waits are not approvable and show diagnostics with the correct recovery path', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const run = {
    id: 'run-technical', status:'waiting', workflowId:'flow-1',
    workflowSnapshot:{ id:'flow-1', nodes:[{id:'review',type:'agent',name:'Review node'}] },
    nodes:{review:{nodeId:'review',status:'waiting_approval',error:'Exited without a terminal result: clear submit_gate_result missing after resuming CLI session'}},
  };
  app.evaluate(`state.data.runs=[${JSON.stringify(run)}];state.activeRun=state.data.runs[0]`);
  const output = app.document.createElement('div');
  output.innerHTML = app.evaluate(`humanDecisionPanelHTML('run-technical','review',state.activeRun.nodes.review,
    state.activeRun.workflowSnapshot.nodes[0],state.activeRun.workflowSnapshot.nodes,state.activeRun)`);
  assert.match(output.querySelector('.callout-content').textContent, /exited before submitting a result that this step could verify/);
  assert.doesNotMatch(output.querySelector('.callout-content').textContent, /submit_gate_result/);
  assert.match(output.querySelector('details pre').textContent, /submit_gate_result/);
  assert.equal(output.querySelector('[data-approve]'), null);
  assert.ok(output.querySelector('[data-retry-node="run-technical"]'));
  assert.equal(app.evaluate('approvalSelectable(state.activeRun)'), false);
  await app.evaluate(`approveRun('run-technical','review')`);
  assert.equal(app.router.calls.some(c=>c.path==='/api/runs/run-technical/approve'), false);

  app.evaluate(`Object.assign(state.activeRun.nodes.review,{recoveryState:'retry_decision_required',error:'Worker stopped'});`);
  output.innerHTML = app.evaluate(`humanDecisionPanelHTML('run-technical','review',state.activeRun.nodes.review,
    state.activeRun.workflowSnapshot.nodes[0],state.activeRun.workflowSnapshot.nodes,state.activeRun)`);
  assert.ok(output.querySelector('[data-decline-retry]'));
  assert.equal(output.querySelector('[data-approve]'), null);
  await app.evaluate(`approveRun('run-technical','review')`);
  assert.equal(app.router.calls.some(c=>c.path==='/api/runs/run-technical/approve'), false);

  app.evaluate(`Object.assign(state.activeRun.nodes.review,{recoveryState:'none',error:'Please confirm even if the notes mention max turns'});`);
  assert.equal(app.evaluate('approvalSelectable(state.activeRun)'), true);

  app.evaluate(`state.activeRun.status='failed';state.activeRun.nodes.review={
    nodeId:'review',status:'failed',error:'repository example: origin differs from the frozen clone URL'}`);
  output.innerHTML = app.evaluate('failedResumePanelHTML(state.activeRun)');
  assert.match(output.querySelector('.callout-content').textContent,/Retrying or updating the LOOP definition keeps the repository saved with this run/);
  assert.ok(output.querySelector('[data-run-recovery-new].primary'));
  assert.ok(output.querySelector('[data-retry-node].ghost'));
  assert.match(output.querySelector('details pre').textContent,/origin differs from the frozen clone URL/);
});

test('approval list sends context and removes the approved run after refreshing', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const run = {
    id: 'approval-run', projectId: 'project-1', status: 'waiting', workflowId: 'flow-approval', createdAt: '2026-10-20T10:00:00Z',
    executionContext: { responsibleUserId: 7, projectId: 'project-1' },
    workflowSnapshot: {
      id: 'flow-approval', name: 'Delivery LOOP', version: 1, revision: 1,
      nodes: [{ id: 'review', name: "Acceptance", type: 'approval', taskPrompt: 'Confirm result' }], edges: [],
    },
    nodes: { review: { status: 'waiting_approval' } },
  };
  app.router.get('/api/runs/approval-run', run);
  app.router.post('/api/runs/approval-run/approve', { ok: true });
  app.router.get('/api/runs', [{ ...run, status: 'running' }]);
  app.router.get('/api/tasks', []);
  app.router.get('/api/issues', []);
  app.router.post('/api/runs/approval-run/retry', { ...run, status: 'running' });
  app.router.post('/api/runs/approval-run/resume', { ...run, status: 'running' });
  app.router.post('/api/runs/approval-run/pause', { ok: true });
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.runs=${JSON.stringify([run])};
    state.data.tasks=[];state.data.issues=[];
  `);
  await app.evaluate(`renderApprovals(true)`);
  const card = app.document.querySelector('#approvalList .ap-card');
  assert.match(card.textContent, /Delivery LOOP/);
  assert.match(card.textContent, /Why approval is needed/);
  const draft = card.querySelector('[data-human-context]');
  draft.value = 'Approved, keep screenshot';
  draft.focus();
  draft.setSelectionRange(2, 4, 'forward');

  await app.evaluate('renderApprovals(true)');
  const refreshed = app.document.querySelector('#approvalList .ap-card');
  const refreshedDraft = refreshed.querySelector('[data-human-context]');
  assert.equal(refreshedDraft.value, 'Approved, keep screenshot');
  assert.equal(app.document.activeElement, refreshedDraft);
  assert.equal(refreshedDraft.selectionStart, 2);
  assert.equal(refreshedDraft.selectionEnd, 4);
  refreshed.querySelector('[data-approve]').click();
  await settle(6);
  const call = app.router.calls.find(c => c.path === '/api/runs/approval-run/approve');
  assert.equal(call.method, 'POST');
  assert.equal(call.body.context, 'Approved, keep screenshot');
  assert.equal(app.document.querySelector('#approvalList .ap-card'), null);
  assert.match(app.document.querySelector('#approvalList').textContent, /No requirements need your decision/);

  app.evaluate(`
    state.data.runs=[${JSON.stringify(run)}];
    state.activeRun=state.data.runs[0];
    const root=document.createElement('div');root.className='human-decision';
    root.innerHTML='<textarea data-human-context>Extra test logs</textarea><button id="retry-source"></button>';
    document.body.append(root);
  `);
  await app.evaluate(`retryWaitingNode('approval-run','review',document.querySelector('#retry-source'))`);
  assert.equal(app.router.calls.find(c => c.path === '/api/runs/approval-run/retry').body.context, 'Extra test logs');
  await app.evaluate(`resumePausedRun('approval-run',document.querySelector('#retry-source'))`);
  assert.equal(app.router.calls.find(c => c.path === '/api/runs/approval-run/resume').body.context, 'Extra test logs');
  const patched = app.evaluate(`patchCachedRun('approval-run',{pauseRequested:true});state.activeRun.pauseRequested`);
  assert.equal(patched, true);
  app.evaluate(`window.__pauseRun=pauseRun('approval-run')`);
  await settle(2);
  app.document.querySelector('#confirmOkBtn').click();
  await app.evaluate(`window.__pauseRun`);
  assert.ok(app.router.calls.some(c => c.method === 'POST' && c.path === '/api/runs/approval-run/pause'));
});

test('skip reasons keep route labels verbatim while naming upstream nodes', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const texts = app.evaluate(`
    (() => {
      const wf={nodes:[{id:'classify',name:'Classify'},{id:'small',name:'Small branch'},{id:'large',name:'Large branch'},
        {id:'classification',name:'Another node'},{id:'size',name:'Size node'}]};
      const numeric={nodes:[{id:'0',name:'Zero node'},{id:'small',name:'Small branch'}]};
      const punctuation={nodes:[...numeric.nodes,{id:'build; check',name:'Build Check'}]};
      const nestedGraph={nodes:[{id:'a',name:'First'},{id:'b',name:'Second'},{id:'a skipped (b',name:'Unrelated'}],
        edges:[{source:'a',target:'join'},{source:'b',target:'a'}]};
      const joinedReason='a skipped; b skipped';
      const ambiguousRoute='a route [small] branch not selected; b route [large] branch not selected';
      const joinedGraph={nodes:[...nestedGraph.nodes,{id:'a skipped; b',name:'Combined'}],
        edges:[{source:'a',target:'join'},{source:'b',target:'join'},{source:'a skipped; b',target:'join'}]};
      const quotedArtifact='a artifact p /x condition not matched "x condition not matched true; b route [y"; c route [z] branch not selected';
      const quotedGraph={nodes:[...joinedGraph.nodes,{id:'c',name:'Third'}],
        edges:['a','b','c'].map(source=>({source,target:'join'}))};
      const join={id:'join',name:'Join'};
      return {
        route: skipReasonText({skipReason:'classify route [small] branch not selected'},wf,{name:'Large branch'}),
        artifact: skipReasonText({skipReason:'classify artifact classification /size condition not matched "small"'},wf,{name:'Large branch'}),
        plain: skipReasonText({skipReason:'classify skipped'},wf,{name:'Large branch'}),
        nested: skipReasonText({skipReason:'small skipped (classify artifact classification /size condition not matched "small; large"); large matched another condition; default branch not selected'},wf,{name:'Join'}),
        numeric: skipReasonText({skipReason:'0 route [small] branch not selected'},numeric,{name:'Small branch'}),
        graphNested: skipReasonText({skipReason:'a skipped (b route [small] branch not selected)'},nestedGraph,join),
        ambiguousJoin: skipReasonText({skipReason:joinedReason},joinedGraph,join),
        ambiguousRoute: skipReasonText({skipReason:ambiguousRoute},joinedGraph,join),
        ambiguousQuotedArtifact: skipReasonText({skipReason:quotedArtifact},quotedGraph,join),
        overlappingMarkers: skipReasonText({skipReason:quotedArtifact.replace('x condition not matched true','x condition not matched condition not matched true')},quotedGraph,join),
        uniqueJoin: skipReasonText({skipReason:joinedReason},{...joinedGraph,edges:joinedGraph.edges.slice(0,2)},join),
        uniqueNested: skipReasonText({skipReason:'a skipped (b route [small] branch not selected)'},
          {...nestedGraph,edges:[...nestedGraph.edges,{source:'a skipped (b',target:'join'}]},join),
        punctuationId: skipReasonText({skipReason:'build; check skipped'},punctuation,{name:'Join'}),
        punctuationPointer: skipReasonText({skipReason:'build; check artifact classification /field; 0 skipped condition not matched true; 0 skipped'},punctuation,{name:'Join'}),
      };
    })()
  `);
  // The upstream node keeps its display name; the reported route label does not.
  assert.equal(texts.route, 'Upstream Classify route [small] branch not selected; skipped Large branch');
  assert.equal(texts.artifact, 'Upstream Classify artifact classification /size condition not matched "small"; skipped Large branch');
  assert.equal(texts.plain, 'Upstream Classify skipped; skipped Large branch');
  assert.equal(texts.nested, 'Upstream Small branch skipped (Classify artifact classification /size condition not matched "small; large"); Large branch matched another condition; default branch not selected; skipped Join');
  // A numeric node id must not corrupt the protected route label.
  assert.equal(texts.numeric, 'Upstream Zero node route [small] branch not selected; skipped Small branch');
  assert.equal(texts.graphNested, 'Upstream First skipped (Second route [small] branch not selected); skipped Join');
  assert.equal(texts.ambiguousJoin, 'a skipped; b skipped');
  assert.equal(texts.ambiguousRoute, 'a route [small] branch not selected; b route [large] branch not selected');
  assert.equal(texts.ambiguousQuotedArtifact, 'a artifact p /x condition not matched "x condition not matched true; b route [y"; c route [z] branch not selected');
  assert.equal(texts.overlappingMarkers, 'a artifact p /x condition not matched "x condition not matched condition not matched true; b route [y"; c route [z] branch not selected');
  assert.equal(texts.uniqueJoin, 'Upstream First skipped; Second skipped; skipped Join');
  assert.equal(texts.uniqueNested, texts.graphNested);
  assert.equal(texts.punctuationId, 'Upstream Build Check skipped; skipped Join');
  assert.equal(texts.punctuationPointer, 'Upstream Build Check artifact classification /field; 0 skipped condition not matched true; Zero node skipped; skipped Join');
});
