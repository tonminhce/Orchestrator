// A complete software change through real model roles and an actual human gate.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {api,post,cleanup,ensureProject,waitRun,nodeOf} from '../lib/api.mjs';
import {cfg} from '../lib/env.mjs';
import {createAgent,createWorkflow,agentNode,script,approval,startRun} from '../lib/fixtures.mjs';

before(ensureProject);
after(cleanup);

test('real delivery LOOP plans, fixes code, reviews, tests, waits for approval and delivers',{skip:!cfg.model,timeout:900_000},async()=>{
  const common='This is a real automated acceptance run inside an isolated project. Only work on the test task in the current working directory; do not access the network, install dependencies, run Git, or modify test files.';
  const plan=await createAgent('delivery-plan',common+' Read mathutil.py and test_mathutil.py, then write plan.md briefly explaining the goal and implementation plan for clamp. Do not modify code.');
  const implement=await createAgent('delivery-implement',common+' Read plan.md, fix clamp in mathutil.py so the existing tests pass, and run python3 -m unittest test_mathutil. Write implementation.md recording the actual changes and test results.');
  const review=await createAgent('delivery-review',common+' Independently inspect mathutil.py and test_mathutil.py and run python3 -m unittest test_mathutil. Do not modify code. Write your genuine review conclusion in review.md, starting the first line with APPROVED if passing or REJECT with details if defective.');
  const deliver=await createAgent('delivery-summary',common+' Read plan.md, implementation.md, review.md, and verification.txt, then write delivery.md summarizing the completed changes, test results, and deliverable list. Write the summary only; do not modify code or existing reports.');
  const artifact=(name,path,mediaType='text/markdown')=>({name,path,mediaType,required:true});
  const fixture=[
    "cat > mathutil.py <<'PY'",'def clamp(value, lower, upper):','    return value','PY',
    "cat > test_mathutil.py <<'PY'",'import unittest','from mathutil import clamp','class ClampTests(unittest.TestCase):',
    '    def test_lower(self): self.assertEqual(0, clamp(-2, 0, 10))',
    '    def test_inside(self): self.assertEqual(4, clamp(4, 0, 10))',
    '    def test_upper(self): self.assertEqual(10, clamp(12, 0, 10))','PY',
  ].join('\n');
  const workflow=await createWorkflow('real-delivery',[
    script('fixture',fixture),
    agentNode('plan',plan,{artifactOutputs:[artifact('plan','plan.md')]}),
    agentNode('implement',implement,{artifactOutputs:[artifact('implementation','implementation.md'),artifact('code','mathutil.py','text/x-python')]}),
    agentNode('review',review,{artifactOutputs:[artifact('review','review.md')]}),
    script('verify','set -eu\npython3 -m unittest test_mathutil -v > verification.txt 2>&1\ngrep -q APPROVED review.md\nsha256sum mathutil.py > code.sha256',{artifactOutputs:[artifact('verification','verification.txt','text/plain')]}),
    approval('accept','implement'),
    agentNode('delivery',deliver,{artifactOutputs:[artifact('delivery','delivery.md')]}),
    script('confirm','set -eu\npython3 -m unittest test_mathutil\nsha256sum -c code.sha256'),
  ]);
  const {id}=await startRun(workflow,'Fix clamp bounds clamping, complete independent review, testing, and human acceptance, then deliver.');
  const waiting=await waitRun(id,r=>r.status==='waiting',{label:'real delivery awaiting human acceptance',timeoutMs:720_000});
  for(const node of ['plan','implement','review','verify'])assert.equal(nodeOf(waiting,node).status,'succeeded',node);
  assert.equal(nodeOf(waiting,'accept').status,'waiting_approval');
  const code=waiting.artifacts.find(a=>a.name==='code');assert.ok(code?.sha256);
  const reviewArtifact=waiting.artifacts.find(a=>a.name==='review');assert.ok(reviewArtifact);
  const reviewText=await api('GET',`/api/runs/${id}/artifacts/${encodeURIComponent(reviewArtifact.id)}`,undefined,{raw:true});
  assert.match(reviewText.text,/APPROVED/);
  await post(`/api/runs/${id}/approve`,{nodeId:'accept',context:'Verified independent review, three real Python tests, and the code artifact.'});
  const done=await waitRun(id,r=>r.status==='succeeded',{label:'real delivery completed',timeoutMs:150_000});
  assert.equal(nodeOf(done,'delivery').status,'succeeded');
  assert.equal(nodeOf(done,'confirm').status,'succeeded');
  assert.ok(done.artifacts.find(a=>a.name==='delivery'));
  assert.equal(done.artifacts.find(a=>a.name==='code').sha256,code.sha256);
  for(const node of ['plan','implement','review','delivery'])assert.ok(nodeOf(done,node).usage?.totalTokens>0,`${node}: no real model usage`);
  console.log('# Real delivery: four model roles, three passing Python tests, approved human gate, unchanged code hash after delivery.');
});
