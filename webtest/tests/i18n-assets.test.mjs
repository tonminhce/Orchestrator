import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip'];

async function englishPage() {
  const dom = new JSDOM('<html data-lang="en"><body></body></html>', { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
  for (const file of ['i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

// Product copy must contain no Han characters. User data (data-i18n-data, data-i18n-skip,
// attributes listed in data-i18n-data-attrs, form values) is preserved as typed.
function leftoverHan(root) {
  const left = [];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('[data-i18n-data],[data-i18n-skip],code,textarea,[hidden]')) continue;
    for (const node of el.childNodes) if (node.nodeType === 3 && HAN.test(node.nodeValue)) left.push(node.nodeValue.trim());
    const dataAttrs = (el.getAttribute('data-i18n-data-attrs') || '').split(/\s+/);
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (value && HAN.test(value) && !dataAttrs.includes(name)) left.push(`${name}="${value}"`);
    }
  }
  return left;
}

// Escaped non-ASCII names/descriptions supplied by a team.
const PROJECT = '\u5168\u91cf\u8d70\u67e5\u9879\u76ee';
const OTHER_PROJECT = '\u540e\u7aef \u9879\u76ee';
const AGENT_NAME = '\u540e\u7aef \u89d2\u8272';
const RULE = { id: 'py-rule', projectId: 'project-1', name: 'Python \u89c4\u5219', description: 'Run pytest before committing', content: '# r', priority: 5 };
const SKILL = { id: 'pr-skill', projectId: 'project-1', name: 'PR Clarification', description: 'Generate acceptance criteria from requirements', files: { 'SKILL.md': 'x' } };
const SANDBOX = { id: 'sweep-native', projectId: 'project-1', name: 'Sweep native sandbox', description: 'Local sandbox for full sweep', driver: 'native' };
const SHARED = { id: 'shared-docker', projectId: 'project-2', shared: true, name: 'Shared backend container sandbox', description: 'Shared by other projects', driver: 'docker', dockerfile: { content: 'FROM a\nRUN b\n' } };
const FLOW = 'Sweep LOOP-CodeBuddy';
const MCP = { id: 'mcp-kb', scope: 'project', projectId: 'project-1', name: 'GitHub Knowledge Base', description: 'Search GitHub project docs', transport: 'stdio', command: 'echo' };

async function assetApp(t) {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate('toast = () => {};');
  app.evaluate(`
    state.projectFilter='project-1';
    state.data.projects=[{...state.data.projects[0],name:${JSON.stringify(PROJECT)}},{id:'project-2',name:${JSON.stringify(OTHER_PROJECT)}}];
    state.data.rules=[${JSON.stringify(RULE)}];
    state.data.skills=[${JSON.stringify(SKILL)}];
    state.data.sandboxes=[${JSON.stringify(SANDBOX)},${JSON.stringify(SHARED)}];
    state.data.agents=[{...state.data.agents[0],name:${JSON.stringify(AGENT_NAME)},rules:['py-rule'],skills:['pr-skill']}];
    state.data.workflows=[{...state.data.workflows[0],name:${JSON.stringify(FLOW)},sandboxProfileId:'sweep-native'}];
    state.data.mcpServers=[${JSON.stringify(MCP)}];
  `);
  return app;
}

const pane = (app, sel) => app.document.querySelector(sel);

test('i18n shim reports English mode and returns values cleanly', async (t) => {
  const win = await englishPage();
  t.after(() => win.close());
  assert.equal(win.lfLang(), 'en');
  assert.equal(win.document.documentElement.dataset.lang, 'en');
  assert.equal(win.lfT('ignored', 'English copy'), 'English copy');
  assert.equal(win.lfTranslate('Sample UI text'), 'Sample UI text');
});

for (const [type, asset, scopeKey] of [['rules', RULE, 'ruleScope'], ['skills', SKILL, 'skillScope'], ['sandboxes', SANDBOX, 'sandboxScope']]) {
  test(`English ${type} pages keep the names and descriptions people typed and render English UI copy`, async (t) => {
    const app = await assetApp(t);
    app.evaluate(`state.assetType='${type}';state.${scopeKey}='project';switchView('${type}');renderAssets()`);
    const list = pane(app, '#assetListPane');
    const card = list.querySelector(`[data-asset-id="${asset.id}"]`);
    assert.equal(card.querySelector('h3').textContent, asset.name);
    assert.equal(card.querySelector('.asset-card-desc').textContent, asset.description);
    assert.match(card.getAttribute('aria-label'), new RegExp(`^Edit (rule|skill|sandbox) "${asset.name}"$`));
    assert.deepEqual(leftoverHan(list), []);

    app.evaluate(`state.${scopeKey}='shared';renderAssets()`);
    const shared = pane(app, '#assetListPane');
    assert.deepEqual(leftoverHan(shared), []);
    if (type === 'sandboxes') {
      const foreign = shared.querySelector(`[data-asset-id="${SHARED.id}"]`);
      assert.equal(foreign.querySelector('h3').textContent, SHARED.name);
      assert.equal(foreign.getAttribute('aria-label'), `View sandbox "${SHARED.name}"`);
      assert.match(foreign.textContent, new RegExp(`From ${OTHER_PROJECT}`), 'the owning project name stays as typed');
      assert.match(foreign.textContent, /Dockerfile · 2 lines/);
    }

    app.evaluate(`state.${scopeKey}='project';openAssetDetail('${asset.id}')`);
    await settle(2);
    const detail = pane(app, '#assetDetailPane');
    assert.equal(detail.querySelector('.asset-dname').textContent, asset.name);
    assert.equal(detail.querySelector('.asset-dtitle-text p').textContent, asset.description);
    assert.equal(detail.querySelector('#assetCrumbs .is-current').textContent, asset.name);
    const refs = [...detail.querySelectorAll('.asset-refs li span')].map((el) => el.textContent);
    assert.deepEqual(refs, [type === 'sandboxes' ? FLOW : AGENT_NAME]);
    assert.deepEqual(leftoverHan(detail), []);

    app.evaluate(`closeAssetDetail({force:true})`);
    await settle(2);
    app.evaluate(`openAssetDetail('__new__')`);
    await settle(2);
    const creating = pane(app, '#assetDetailPane');
    assert.deepEqual(leftoverHan(creating), []);
  });
}

test('English asset copy that only appears on demand contains no Han characters', async (t) => {
  const app = await assetApp(t);
  const en = await englishPage();
  t.after(() => en.close());
  const texts = JSON.parse(app.evaluate(`
    const out=[];
    for(const type of ['rules','skills','sandboxes']){
      state.assetType=type;
      out.push(assetEmptyHint(),assetSharedDescription(type),assetPageCopy(type).desc,assetGridEmptyHTML());
      state[assetScopeKey(type)]='shared';out.push(assetGridEmptyHTML());state[assetScopeKey(type)]='project';
      out.push(assetDetailHeadHTML({id:'x',name:'n',projectId:'project-1',shared:true},{}));
      out.push(assetDetailHeadHTML({id:'x',name:'n',projectId:'project-2',shared:true},{}));
      out.push(assetRefsCardHTML({id:'none'}));
      out.push(assetOverviewCardHTML({id:'x',projectId:'project-1'}),assetOverviewCardHTML({id:'x',projectId:'project-1',shared:true}));
    }
    JSON.stringify(out);
  `));
  const root = en.document.createElement('div');
  root.innerHTML = texts.map((s) => `<div>${s}</div>`).join('');
  assert.deepEqual(leftoverHan(root), []);
});

test('English MCP page keeps server, project and user names as typed', async (t) => {
  const app = await assetApp(t);
  const userName = '\u738b \u672c\u5730';
  app.evaluate(`state.currentUser={...state.currentUser,loginName:'wang',chineseName:${JSON.stringify(userName)},isGuest:false};state.mcpScope='project';switchView('mcp');renderMCPManagement()`);
  const view = pane(app, '#mcpView');
  const card = view.querySelector('.mcp-market-card.is-installed');
  assert.equal(card.querySelector('h3').textContent, MCP.name);
  assert.equal(card.querySelector('p').textContent, MCP.description);
  assert.equal(card.querySelector('small').textContent, PROJECT);
  assert.equal(view.querySelector('#mcpScopeHint span').textContent, `Added to "${PROJECT}"; it won't appear in other projects.`);
  assert.deepEqual(leftoverHan(view), []);

  app.evaluate(`state.mcpScope='personal';renderMCPManagement()`);
  const personal = pane(app, '#mcpView');
  assert.equal(personal.querySelector('#mcpScopeHint span').textContent, `Only visible to wang(${userName}).`, 'a user display name stays untouched');
  assert.deepEqual(leftoverHan(personal), []);

  app.evaluate(`openCustomMCPModal()`);
  await settle(2);
  const modal = pane(app, '#customMcpModal');
  assert.deepEqual(leftoverHan(modal), []);
});

test('afConfirm marks a message that quotes user data, and clears the mark for the next dialog', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const msg = () => app.document.querySelector('#confirmMessage');
  const first = app.evaluate(`afConfirm({message:'Delete sandbox "Sweep native sandbox"?',messageData:true})`);
  await settle(2);
  assert.equal(msg().hasAttribute('data-i18n-data'), true);
  app.document.querySelector('#confirmCancelBtn').click();
  assert.equal(await first, false);
  const second = app.evaluate(`afConfirm({message:'Continue?'})`);
  await settle(2);
  assert.equal(msg().hasAttribute('data-i18n-data'), false);
  app.document.querySelector('#confirmCancelBtn').click();
  await second;
  for (const open of [`afPrompt({message:'Pasted content includes 2 servers'},'')`, `afAlert({message:'Pasted content includes 2 servers'})`]) {
    const marked = app.evaluate(`afConfirm({message:'Delete rule "Python rule"?',messageData:true})`);
    await settle(2);
    app.document.querySelector('#confirmCancelBtn').click();
    await marked;
    const next = app.evaluate(open);
    await settle(2);
    assert.equal(msg().hasAttribute('data-i18n-data'), false, `${open} clears data-i18n-data after a messageData confirm`);
    app.document.querySelector('#confirmCancelBtn').hidden ? app.document.querySelector('#confirmOkBtn').click() : app.document.querySelector('#confirmCancelBtn').click();
    await next;
  }
});

test('English asset and MCP pages keep non-ASCII user names as typed and show English UI placeholders', async (t) => {
  const app = await assetApp(t);
  const projTest = '\u6d4b\u8bd5';
  const projShared = '\u5171\u4eab';
  const sbxName = '\u6c99\u7bb1';
  const ruleDesc = '\u89c4\u5219';
  const sharedName = '\u4ee3\u7801\u5ba1\u67e5';
  const flowName = '\u6267\u884c\u8bb0\u5f55';
  app.evaluate(`
    state.data.projects=[{...state.data.projects[0],name:${JSON.stringify(projTest)}},{id:'project-2',name:${JSON.stringify(projShared)}}];
    state.data.sandboxes=[{id:'dict-sbx',projectId:'project-1',name:${JSON.stringify(sbxName)},description:${JSON.stringify(ruleDesc)},driver:'native'},{id:'dict-shared',projectId:'project-2',shared:true,name:${JSON.stringify(sharedName)},driver:'native'},{id:'plat',projectId:'platform',shared:true,name:${JSON.stringify(projShared)},driver:'native'}];
    state.data.workflows=[{...state.data.workflows[0],name:${JSON.stringify(flowName)},sandboxProfileId:'dict-sbx'}];
    state.data.mcpServers=[{id:'mcp-dict',scope:'project',projectId:'project-1',name:${JSON.stringify(sharedName)},description:${JSON.stringify(projTest)},transport:'stdio',command:'echo'},{id:'mcp-nodesc',scope:'project',projectId:'project-1',name:${JSON.stringify(ruleDesc)},transport:'stdio',command:'echo'}];
    state.assetType='sandboxes';state.sandboxScope='project';switchView('sandboxes');renderAssets();
  `);
  const list = pane(app, '#assetListPane');
  const card = list.querySelector('[data-asset-id="dict-sbx"]');
  assert.equal(card.querySelector('h3').textContent, sbxName);
  assert.equal(card.querySelector('.asset-card-desc').textContent, ruleDesc);
  assert.equal(card.getAttribute('aria-label'), `Edit sandbox "${sbxName}"`);
  assert.match(list.querySelector('#assetCount').textContent, /^Sandboxes in this project\d/);

  app.evaluate(`state.sandboxScope='shared';renderAssets()`);
  const shared = pane(app, '#assetListPane');
  assert.match(shared.querySelector('#assetCount').textContent, /^Shared sandboxes\d/);
  const foreign = shared.querySelector('[data-asset-id="dict-shared"]');
  assert.equal(foreign.querySelector('h3').textContent, sharedName);
  assert.equal(foreign.querySelector('.asset-card-desc').textContent, 'No description', 'an empty description shows the English placeholder');
  assert.match(foreign.querySelector('.asset-status').textContent, new RegExp(`^From ${projShared}$`), 'a custom project name stays untouched');
  assert.match(shared.querySelector('[data-asset-id="plat"] .asset-status').textContent, /^From Platform$/, 'platform-owned assets read as Platform, not the raw id');

  app.evaluate(`state.sandboxScope='project';openAssetDetail('dict-sbx')`);
  await settle(2);
  const detail = pane(app, '#assetDetailPane');
  assert.equal(detail.querySelector('.asset-dname').textContent, sbxName);
  assert.equal(detail.querySelector('.asset-dtitle-text p').textContent, ruleDesc);
  assert.equal(detail.querySelector('#assetCrumbs .is-current').textContent, sbxName);
  assert.deepEqual([...detail.querySelectorAll('.asset-refs li span')].map((el) => el.textContent), [flowName]);

  const overview = app.document.createElement('div');
  overview.innerHTML = app.evaluate(`assetOverviewCardHTML({id:'x',projectId:'project-2',shared:true})`);
  assert.deepEqual([...overview.querySelectorAll('dd')].map((el) => el.textContent), [projShared, 'Shared by another project']);

  app.evaluate(`state.mcpScope='project';switchView('mcp');renderMCPManagement()`);
  const mcp = pane(app, '#mcpView');
  const [dict, nodesc] = mcp.querySelectorAll('.mcp-market-card.is-installed');
  assert.equal(dict.querySelector('h3').textContent, sharedName);
  assert.equal(dict.querySelector('p').textContent, projTest);
  assert.equal(dict.querySelector('small').textContent, projTest, 'a custom project name stays untouched');
  assert.equal(nodesc.querySelector('h3').textContent, ruleDesc);
  assert.equal(nodesc.querySelector('p').textContent, 'No description');
});
