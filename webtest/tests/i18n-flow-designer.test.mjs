import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff\u3000-\u303f\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]/;

test('LOOP designer, Runs and Requirements views render natively in English with zero Han characters', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'Pause for human approval'), 'Pause for human approval');

  app.evaluate(`
    switchView('flow');
    state.workflow={...clone(state.data.workflows[0]),id:'designer-en',projectId:state.projectFilter,
      nodes:[
        {id:'n1',name:'Implement',type:'agent',agentId:state.data.agents[0]?.id||'',position:{x:80,y:80},artifactOutputs:[],onFailure:'fail'},
        {id:'n2',name:'Approve',type:'approval',position:{x:340,y:80},rejectTo:'n1'},
      ],
      edges:[{id:'e1',source:'n1',target:'n2'}],sandboxProfileId:state.data.sandboxes[0]?.id||'local'};
    state.selectedNode='n1';
    state.workflowDirty=false;
    renderCanvas();renderProperties();flowPalette.bind();flowPalette.render();
  `);
  await settle(2);
  const flowView = app.document.getElementById('flowView');
  assert.doesNotMatch(flowView.textContent, HAN);
  assert.equal(app.document.querySelector('#properties')?.getAttribute('aria-label'), 'Step properties');
  assert.match(flowView.textContent, /Step properties|Properties|Main settings|Role settings|Main|Check order|Advanced/);
  assert.match(flowView.textContent, /Linked knowledge bases · 0/);
  assert.equal(app.document.querySelector('#flowPaletteQ')?.getAttribute('placeholder'), 'Search roles or nodes');
  assert.match(app.document.querySelector('#edges .fd-e title')?.textContent || '', /Click to configure condition/);

  app.evaluate(`switchView('runs'); renderRuns();`);
  await settle(2);
  const runsView = app.document.getElementById('runsView');
  assert.doesNotMatch(runsView.textContent, HAN);
  assert.match(runsView.textContent, /Live updates|No runs in progress/);

  app.evaluate(`switchView('issues'); renderIssues();`);
  await settle(2);
  const issuesView = app.document.getElementById('issuesView');
  assert.doesNotMatch(issuesView.textContent, HAN);
  assert.match(issuesView.textContent, /Platform|Requirements/);
});

test('the palette search empty state keeps the query as typed', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate(`
    switchView('flow');
    state.workflow={...clone(state.data.workflows[0]),id:'palette-flow',projectId:state.projectFilter,
      nodes:[{id:'plan',name:'Plan',type:'agent',agentId:state.data.agents[0]?.id||'',position:{x:80,y:80},artifactOutputs:[],onFailure:'fail'}],
      edges:[],sandboxProfileId:state.data.sandboxes[0]?.id||'local'};
    state.workflowDirty=false;renderCanvas();renderProperties();flowPalette.bind();flowPalette.render();
  `);
  const doc = app.document;
  const empty = doc.getElementById('flowPaletteEmpty');
  assert.ok(empty.hasAttribute('data-i18n-data'), 'the query in the empty state is user text');
  const query = '\u4ee3\u7801\u5ba1\u67e5';
  const search = doc.getElementById('flowPaletteQ');
  search.value = query;
  search.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  assert.equal(empty.hidden, false);
  assert.equal(empty.textContent, `No nodes match \u201c${query}\u201d`);
});

test('a role gate without commands reads "Human approval" in the check order', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const html = app.evaluate(`(() => {
    const agent = {...clone(state.data.agents[0]), id: 'gate-role', verification: [{id: 'g1', name: 'Sign-off', commands: []}]};
    state.data.agents.push(agent);
    return nodeGatePane({id: 'n1', name: 'Plan', type: 'agent', agentId: 'gate-role', artifactOutputs: []});
  })()`);
  assert.match(html, /<code>Human approval<\/code>/);
  assert.doesNotMatch(html, HAN);
});

test('the LOOP wizard normalizes built-in sandbox labels and keeps project copy intact', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const name = '\u8bbe\u7f6e';
  const description = '\u5237\u65b0';
  const loopDraftName = '\u4ea4\u4ed8 · AI \u9a8c\u8bc1';
  const projectSandboxName = 'Docker \u9a8c\u8bc1';
  const starterDescription = 'Take backend requirements from clarification through independent review and delivery.';
  app.evaluate(`
    state.data.workflows = [
      { id: 'generic-backend-delivery', generic: true, name: 'Backend delivery LOOP', description: ${JSON.stringify(starterDescription)} },
      { id: 'project-template', status: 'published', name: ${JSON.stringify(name)}, description: ${JSON.stringify(description)}, sandboxProfileId: 'generic-docker', nodes: [{ id: 'verify' }] },
    ];
    state.data.sandboxes = [
      { id: 'generic-docker', projectId: 'platform', shared: true, name: 'Generic backend container sandbox' },
      { id: 'project-sandbox', projectId: state.projectFilter, name: ${JSON.stringify(projectSandboxName)} },
    ];
    openSOPWizard();
    document.querySelector('#sopCreateForm').elements.name.value = ${JSON.stringify(loopDraftName)};
    setSOPWizardStep(2);
  `);
  const wizard = app.document.querySelector('#sopCreateModal');
  const card = (id) => wizard.querySelector(`input[value="${id}"]`).closest('.template-choice');
  assert.equal(card('generic-backend-delivery').querySelector('p').textContent, starterDescription);
  assert.equal(card('project-template').querySelector('b').textContent, name);
  assert.equal(card('project-template').querySelector('p').textContent, description);
  assert.equal(card('project-template').querySelector('small').textContent, 'Recommended · 1 step');
  const option = (id) => wizard.querySelector(`#sopCreateSandbox option[value="${id}"]`).textContent;
  assert.equal(option('generic-docker'), 'Docker sandbox · Shared');
  assert.equal(option('project-sandbox'), projectSandboxName);

  app.evaluate(`document.querySelector('#sopTemplateChoices input[value="project-template"]').click(); setSOPWizardStep(3)`);
  const summary = wizard.querySelector('#sopCreateSummary');
  const [loopName, , source, sandbox] = summary.querySelectorAll('b');
  assert.equal(loopName.textContent, loopDraftName);
  assert.equal(source.textContent, `Based on \u201c${name}\u201d`);
  assert.equal(sandbox.textContent, 'Docker sandbox');
  assert.equal(summary.lastElementChild.querySelector('b').textContent, '1 step · 0 dependencies');
});
