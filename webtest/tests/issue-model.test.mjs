import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from '../lib/load-app.mjs';

test('issue model derives lanes, health, stages, outcomes, and action markup', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const result = structuredClone(app.evaluate(`(() => {
    state.data.workflows=[
      {id:'wf-product',name:'Product delivery',sopLane:'product',nodes:[{id:'p1',name:'Define'}],edges:[]},
      {id:'wf-back',name:'Backend delivery',sopLane:'backend',tags:['backend'],nodes:[{id:'b1',name:'Implement'}],edges:[]},
      {id:'wf-fix',name:'Bug fix',sopLane:'repair',nodes:[{id:'f1',name:'Fix'}],edges:[]}
    ];
    state.data.projects=[{id:'p1',name:'Project',workflowId:'wf-back',
      sopBindings:[{workflowId:'wf-product',order:2},{workflowId:'wf-back',order:1}]}];
    const base={id:'i1',projectId:'p1',kind:'requirement',source:'local',status:'backlog',
      title:'Requirement',workflowId:'wf-product',assigneeUserId:1,
      sopBindings:[{id:'s1',workflowId:'wf-product',order:1,assigneeUserId:1},
                   {id:'s2',workflowId:'wf-back',order:2,assigneeUserId:2}]};
    state.data.issues=[base];
    state.data.tasks=[];
    state.data.runs=[];
    const laneNames=clientIssueLanes(base).map(x=>[x.lane,x.status,x.label]);
    const inferred=['Product','generic-frontend delivery','Design delivery','requirement-development','issue-fix','misc']
      .map((name,i)=>inferSOPLane({id:'x'+i,name}));
    const playbooks=normalizePlaybookList([
      {id:'one',name:'Bundle 1',default:true,bindings:[{workflowId:'wf-product'}]},
      {id:'one',name:'Duplicate',default:true,bindings:[]},
      {id:'two',name:'Bundle 2',default:true,bindings:[{workflowId:'wf-back',assigneeUserId:'2'}]}
    ]);
    const running={id:'r1',workflowId:'wf-product',status:'running',createdAt:'2026-01-01',
      executionContext:{issueId:'i1'},workflowSnapshot:state.data.workflows[0],
      nodes:{p1:{status:'running',attempt:1}}};
    state.data.runs=[running];
    const activeStage=issueCurrentStage(base);
    const activeActor=issueActor(base);
    const activeOutcome=issueOutcome(base);
    const failed={...running,id:'r2',status:'failed',createdAt:'2026-02-01',
      nodes:{p1:{status:'failed',error:'tests failed'}}};
    state.data.runs=[failed];
    const failedStage=issueCurrentStage(base);
    const failedOutcome=issueOutcome(base);
    const waiting={...running,id:'r3',status:'waiting',createdAt:'2026-03-01',
      nodes:{p1:{status:'waiting_approval'}}};
    state.data.runs=[waiting];
    const waitingStage=issueCurrentStage(base);
    const mrIssue={...base,deliveryState:'merged',deliveryMrState:'merged',
      deliveryMrs:[{url:'https://git.example.com/team/repo/-/merge_requests/17',state:'merged',repository:'repo'}]};
    const closed={...base,status:'closed',closeSource:'manual'};
    return {
      normalized:['Product','front','Backend','uiux','bugfix','strange'].map(normalizeSOPLane),
      inferred,laneNames,playbooks,
      bindingOrder:projectSOPBindings(state.data.projects[0]).map(x=>x.workflowId),
      names:playbookNames(state.data.projects[0]),
      quick:issueSOPQuickAdds(base,new Set(['wf-product'])).map(x=>x.workflowId),
      activeStage,activeActor,activeOutcome,failedStage,failedOutcome,waitingStage,
      mrList:deliveryMRList(mrIssue),mrLabel:deliveryLockedLabel(mrIssue),
      mrButtons:deliveryMRButtons(mrIssue),block:deliveryBlockReason(mrIssue),
      closedOutcome:issueOutcome(closed),reopen:reopenDeliveredButton(closed),
      triggerClosed:triggerSOPButton(closed),retrigger:canRetriggerIssue(mrIssue,failed),
      retriggerHTML:retriggerButton(mrIssue,failed),
      chips:[laneStatusLabel('attention'),sopLaneLabel('repair'),issueOwnerSummary(base)]
    };
  })()`));
  assert.deepEqual(result.normalized, ['product','frontend','backend','design','repair','other']);
  assert.deepEqual(result.inferred, ['other','frontend','design','backend','repair','other']);
  assert.deepEqual(result.bindingOrder, ['wf-back','wf-product']);
  assert.equal(result.playbooks.length, 2);
  assert.equal(result.playbooks.filter(x => x.default).length, 1);
  assert.deepEqual(result.laneNames, [['product','not_started','Product delivery'],['backend','not_started','Backend delivery']]);
  assert.deepEqual(result.quick, ['wf-back','wf-fix']);
  assert.equal(result.activeStage.label, 'Define');
  assert.equal(result.activeActor.title, 'Agent running');
  assert.equal(result.activeOutcome.key, 'active');
  assert.match(result.failedStage.label, /Failed/);
  assert.equal(result.failedOutcome.title, "Run failed");
  assert.equal(result.waitingStage.key, 'waiting');
  assert.equal(result.mrList[0].iid, 17);
  assert.equal(result.mrLabel, 'MR merged');
  assert.match(result.mrButtons, /merge_requests\/17/);
  assert.match(result.block, /MR merged/);
  assert.equal(result.closedOutcome.title, "Requirement closed");
  assert.match(result.reopen, /Reopen/);
  assert.match(result.triggerClosed, /Close/);
  assert.equal(result.retrigger, true);
  assert.match(result.retriggerHTML, /Retrigger/);
  assert.deepEqual(result.chips, ["Needs attention","Fix",'Unassigned · +1']);
  const edge = structuredClone(app.evaluate(`(() => {
    const base={id:'edge',projectId:'p1',title:'Edge',source:'local',kind:'requirement',
      status:'backlog',workflowId:'wf-product',clarification:{status:'ready'}};
    state.data.issues=[base];state.data.tasks=[];state.data.runs=[];
    const stages=[];
    stages.push(issueCurrentStage({...base,status:'closed',closeSource:'manual'}).label);
    stages.push(issueCurrentStage({...base,status:'done'}).label);
    stages.push(issueCurrentStage(base).label);
    state.data.tasks=[{id:'t-edge',issueId:'edge',status:'queued'}];
    stages.push(issueCurrentStage(base).label);
    state.data.tasks=[];state.data.runs=[{id:'success',workflowId:'wf-product',status:'succeeded',
      executionContext:{issueId:'edge'},nodes:{p1:{status:'succeeded'}}}];
    stages.push(issueCurrentStage(base).label);
    state.data.runs=[{id:'cancel',workflowId:'wf-product',status:'cancelled',
      executionContext:{issueId:'edge'},nodes:{p1:{status:'cancelled'}}}];
    stages.push(issueCurrentStage(base).label);
    state.data.tasks=[];state.data.runs=[];
    const asked={...base,clarification:{status:'in_progress',questions:[{id:'q1',question:'Q?',options:['A','B']}]}};
    stages.push(issueCurrentStage(asked).label,issueCurrentStage(asked).key,issueRunHealth(asked));
    stages.push(issueCurrentStage({...base,clarification:{status:'in_progress',questions:[]}}).label);
    const askedTrigger=triggerSOPButton(asked);
    const actionKinds=[
      issueActionButtons({...base,status:'closed',closeSource:'manual'}),
      issueActionButtons({...base,clarification:{status:'analyzing'}}),
      issueActionButtons({...base,clarification:{status:'needs_user',gated:true}})
    ];
    const triggers=[
      triggerSOPButton({...base,clarification:{status:'ready',writeBackStatus:'pending'},source:'tapd',
        externalRef:{externalId:'T-1'}}),
      triggerSOPButton({...base,clarification:{status:'needs_user',gated:true}})
    ];
    return {stages,actionKinds,triggers,askedTrigger,externals:[
      issueExternalState({externalRef:{externalState:' Closed '}}),
      issueExternallyDone({externalRef:{externalState:'Done'}}),
      issueInPlanning({externalRef:{externalState:'planning'}})
    ]};
  })()`));
  assert.deepEqual(edge.stages, ["Closed","done","Clarification complete","Pending","Delivered",'Cancelled · Define',"Needs clarification",'clarifying','not_started',"Waiting to run"]);
  assert.match(edge.askedTrigger, /data-dispatch-issue/);
  assert.match(edge.actionKinds.join(' '), /More actions/);
  assert.match(edge.triggers[0], /Confirm summary/);
  assert.match(edge.triggers[1], /Trigger/);
  assert.deepEqual(edge.externals, ["closed",true,true]);
  app.evaluate(`
    state.data.issues=[{id:'menu-edge',projectId:'p1',title:'Menu issue',status:'backlog',
      priority:'medium',closureAllowed:true,deletionAllowed:true,workflowId:'wf-product'}];
    state.projectFilter='p1';renderIssues();
    const button=document.querySelector('[data-issue-menu]');
    showIssueActionMenu({preventDefault(){},stopPropagation(){},currentTarget:button},'menu-edge');
  `);
  assert.match(app.document.querySelector('#issueActionPopover').textContent, /Edit requirement/);
  assert.match(app.document.querySelector('#issueActionPopover').textContent, /Close requirement/);
});

test('read-only project members can open requirements and logs without mutation controls', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const result = app.evaluate(`(() => {
    state.authRequired = true;
    state.currentUser = { id: 62, loginName: 'viewer' };
    state.data.projects = [{ id: 'handoff', ownerId: 81, members: [{ userId: 62, role: 'viewer' }] }];
    const issue = { id: 'refund', projectId: 'handoff', status: 'todo', deletionAllowed: true };
    const run = { id: 'refund-run', status: 'failed', nodes: {} };
    const row = issueActionButtons(issue);
    const detail = issueProgressActionsHTML(issue, run, { includeIssueActions: true });
    const writable = issueCanDelete(issue);
    state.data.projects[0].members[0].role = 'member';
    return { row, detail, writable, restored: issueCanDelete(issue) };
  })()`);
  assert.match(result.row, /data-open-issue="refund"/);
  assert.match(result.detail, /data-open-logs="refund-run"/);
  assert.doesNotMatch(result.row + result.detail, /data-(?:edit|delete|trigger|dispatch|retry|reopen)-issue/);
  assert.equal(result.writable, false);
  assert.equal(result.restored, true);
});
