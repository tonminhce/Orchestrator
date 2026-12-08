// LOOP proposals and AI assistant preferences against a real MySQL platform.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {api, get, post, put, del, track, cleanup, ensureProject} from '../lib/api.mjs';
import {cfg, uid} from '../lib/env.mjs';

before(ensureProject);
after(cleanup);

function proposalSession(draft) {
  return {
    projectId: cfg.projectId,
    title: 'LOOP proposal',
    messages: [
      {role: 'user', content: 'Build a points leaderboard'},
      {role: 'assistant', content: JSON.stringify({message: 'Recommend running a LOOP', drafts: [draft]})},
    ],
  };
}

const startProposal = {
  tool: 'issues_dispatch',
  path: {id: 'issue-1'},
  proposal: {reason: 'Handle the whole requirement with a LOOP', timing: 'start'},
};

test('assistant preferences persist and reject an oversized rule', async () => {
  const initial = await get('/api/assistant/preferences');
  assert.equal(initial.proactiveRoles, false);
  assert.equal(initial.proactiveSops, false);
  const saved = await put('/api/assistant/preferences', {
    proactiveRoles: true,
    proactiveSops: false,
    instructions: 'Lead with the conclusion',
  });
  assert.equal(saved.proactiveRoles, true);
  assert.equal(saved.proactiveSops, false);
  assert.equal(saved.instructions, 'Lead with the conclusion');
  const again = await get('/api/assistant/preferences');
  assert.deepEqual(
    {proactiveRoles: again.proactiveRoles, proactiveSops: again.proactiveSops, instructions: again.instructions},
    {proactiveRoles: true, proactiveSops: false, instructions: 'Lead with the conclusion'},
  );
  await api('PUT', '/api/assistant/preferences', {proactiveRoles: false, proactiveSops: false, instructions: 'a'.repeat(4001)}, {expect: 400});
  const kept = await get('/api/assistant/preferences');
  assert.equal(kept.instructions, 'Lead with the conclusion');
  await put('/api/assistant/preferences', {proactiveRoles: false, proactiveSops: false, instructions: ''});
});

test('declining a start proposal returns one follow-up and then stays closed', async () => {
  const id = uid('proposal');
  track(`session ${id}`, () => del(`/api/assistant/sessions/${id}`));
  await put(`/api/assistant/sessions/${id}`, proposalSession(startProposal));
  const declined = await post(`/api/assistant/sessions/${id}/proposals`, {
    messageIndex: 1,
    draftIndex: 0,
    decision: 'declined',
  });
  assert.equal(declined.followUp.text, "No LOOP. You finish this directly.");
  assert.equal(JSON.parse(declined.session.messages[1].content).drafts[0].decision, 'declined');
  await api('POST', `/api/assistant/sessions/${id}/proposals`, {
    messageIndex: 1,
    draftIndex: 0,
    decision: 'accepted',
  }, {expect: 409});
});

test('accepting a proposal records the decision without a follow-up', async () => {
  const id = uid('proposal');
  track(`session ${id}`, () => del(`/api/assistant/sessions/${id}`));
  await put(`/api/assistant/sessions/${id}`, proposalSession(startProposal));
  const accepted = await post(`/api/assistant/sessions/${id}/proposals`, {
    messageIndex: 1,
    draftIndex: 0,
    decision: 'accepted',
  });
  assert.equal(accepted.followUp, null);
  assert.equal(JSON.parse(accepted.session.messages[1].content).drafts[0].decision, 'accepted');
});

test('muting an optional proposal does not continue the turn, and a plain draft is rejected', async () => {
  const id = uid('proposal');
  track(`session ${id}`, () => del(`/api/assistant/sessions/${id}`));
  await put(`/api/assistant/sessions/${id}`, proposalSession({
    tool: 'issues_save',
    body: {projectId: cfg.projectId, title: 'Points leaderboard', kind: 'requirement', workflowId: 'delivery'},
    proposal: {reason: "Optional follow-up work", timing: 'end'},
  }));
  const muted = await post(`/api/assistant/sessions/${id}/proposals`, {
    messageIndex: 1,
    draftIndex: 0,
    decision: 'muted',
  });
  assert.equal(muted.followUp, null);
  assert.equal(JSON.parse(muted.session.messages[1].content).drafts[0].decision, 'muted');

  const plain = uid('proposal');
  track(`session ${plain}`, () => del(`/api/assistant/sessions/${plain}`));
  await put(`/api/assistant/sessions/${plain}`, proposalSession({tool: 'issues_dispatch', path: {id: 'issue-1'}}));
  await api('POST', `/api/assistant/sessions/${plain}/proposals`, {
    messageIndex: 1,
    draftIndex: 0,
    decision: 'declined',
  }, {expect: 400});
  await api('POST', `/api/assistant/sessions/${id}/proposals`, {
    messageIndex: 1,
    draftIndex: 0,
    decision: 'nope',
  }, {expect: 400});
});
