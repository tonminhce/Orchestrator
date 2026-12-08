import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const CJK = /[\u3400-\u9fff\u3000-\u303f\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip', 'alt'];

test('built-in project names and new role presets render in English before editing', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'Orqestra Demo Project'), 'Orqestra Demo Project');

  const customProject = '\u4ea4\u73ed\u9879\u76ee';
  app.evaluate(`
    state.data.projects=[{id:'welcome',key:'LOOP',name:'Orqestra Demo Project'},{id:'custom',key:'QA',name:${JSON.stringify(customProject)}}];
    state.projectFilter='welcome';
    renderProjectSwitcher();
    openAgentWizard();
  `);
  const options = [...app.document.querySelectorAll('#projectSwitcher option')];
  assert.equal(options[0].textContent, 'LOOP · Orqestra Demo Project');
  assert.equal(options[1].textContent, `QA · ${customProject}`);
  const grid = app.document.querySelector('#agentPresetHost');
  assert.doesNotMatch(grid.textContent, HAN);
  grid.querySelector('[data-agent-preset="coordinator"]').click();
  const form = app.document.querySelector('#agentForm');
  assert.equal(form.elements.name.value, 'Delivery coordinator');
  assert.match(form.elements.description.value, /Checks the pull request/);
  assert.match(app.evaluate('state.agentDraft.prompt'), /Verify the pull request/);
});

test('English role cards and editors preserve names and descriptions supplied by the project', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customRole = '\u9700\u6c42\u5b9a\u578b';
  app.evaluate(`
    state.data.agents=[{id:'generic-project-refund-review',projectId:state.projectFilter,name:${JSON.stringify(customRole)},description:${JSON.stringify(customRole)},prompt:${JSON.stringify(customRole)},version:1}];
    switchView('agents');
  `);
  const card = app.document.querySelector('[data-agent-id="generic-project-refund-review"]');
  assert.ok(card);
  card.click();
  await settle(3);
  assert.equal(card.querySelector('b').textContent, customRole);
  assert.equal(card.querySelector('small').textContent, customRole);
  assert.equal(app.document.querySelector('#agentWizardTitle').textContent, `Edit ${customRole}`);
  assert.equal(app.document.querySelector('#agentForm').elements.name.value, customRole);
});

test('English shared sandbox detail normalizes the display name and built-in LOOP reference', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate(`
    state.data.sandboxes=[{id:'generic-docker',name:'Generic backend container sandbox',projectId:'platform',shared:true,driver:'docker'}];
    state.data.workflows=[{id:'welcome-workflow',name:'Platform check · script & approval',sandboxProfileId:'generic-docker'}];
    state.sandboxScope='shared';
    switchView('sandboxes');
    state.assetQuery='Docker sandbox';
    renderAssets();
  `);
  const card = app.document.querySelector('[data-asset-id="generic-docker"]');
  assert.ok(card, 'the normalized name is searchable');
  card.click();
  await settle(3);
  const field = app.document.querySelector('#assetFieldName');
  assert.equal(field.disabled, true);
  assert.equal(field.value, 'Docker sandbox');
  assert.match(app.document.querySelector('[data-asset-refs]').textContent, /Platform check · script & approval/);
  assert.equal(app.evaluate('state.data.sandboxes[0].name'), 'Generic backend container sandbox');
});

const COMPONENT_CAPTIONS = '#repoDrawerBranchHead,#repoDrawerRename,#skillhubCategory,#skillhubSort';

function leftover(document) {
  const left = [];
  const skip = '[data-i18n-skip],script,style,noscript,pre,.markdown-body,' + COMPONENT_CAPTIONS;
  const walk = (node) => {
    if (node.nodeType === 8) return;
    if (node.nodeType === 3) {
      const parent = node.parentElement;
      if (!parent || parent.closest(skip)) return;
      if (CJK.test(node.nodeValue || '')) left.push(node.nodeValue.trim());
      return;
    }
    if (node.nodeType !== 1 || node.closest?.(skip)) return;
    for (const name of ATTRS) {
      const value = node.getAttribute(name);
      if (value && CJK.test(value)) left.push(`${name}=${value.trim()}`);
    }
    for (const child of node.childNodes) walk(child);
  };
  walk(document.body);
  if (CJK.test(document.title || '')) left.push(`title=${document.title}`);
  return left;
}

async function standalonePage(name, script, hash, reply, lang = 'en') {
  const html = await readFile(path.join(WEB_ROOT, name), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: `http://127.0.0.1/${name}${hash}` });
  const { window } = dom;
  window.localStorage.setItem('orqestra.lang', lang);
  window.fetch = async (url) => {
    const body = reply(new URL(url, 'http://127.0.0.1/').pathname);
    return { ok: true, status: 200, json: async () => body };
  };
  for (const file of ['boot.js', 'i18n-en.js', 'i18n.js', script]) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file })
      .runInContext(dom.getInternalVMContext());
  }
  await new Promise((resolve) => setTimeout(resolve, 60));
  return window;
}

test('English mode leaves no Han characters in the static shell or the standalone pages', async () => {
  const pages = ['index.html', 'login.html', 'bot-approve.html', 'bot-bind.html', 'knowledge-oauth-done.html', 'gongfeng-oauth-done.html'];
  for (const name of pages) {
    const html = await readFile(path.join(WEB_ROOT, name), 'utf8');
    assert.match(html, /i18n\.js/, `${name} missing i18n.js`);
    assert.doesNotMatch(html, HAN, `${name} contains Han characters`);
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
    for (const file of ['boot.js', 'i18n-en.js', 'i18n.js']) {
      new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file })
        .runInContext(dom.getInternalVMContext());
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(dom.window.lfLang(), 'en', name);
    assert.equal(dom.window.document.documentElement.dataset.lang, 'en', name);
    assert.deepEqual(leftover(dom.window.document), [], name);
    dom.window.close();
  }
});

test('the injected build badge and prompt editor source use pure English copy', async () => {
  const vscodeJs = await readFile(path.join(WEB_ROOT, 'vscode.js'), 'utf8');
  assert.doesNotMatch(vscodeJs, HAN);
  assert.match(vscodeJs, /Build commit /);
  const promptEditor = await readFile(path.join(WEB_ROOT, '../chatbot/src/prompt-editor-entry.jsx'), 'utf8');
  assert.doesNotMatch(promptEditor, HAN);
  assert.match(promptEditor, /\+ Reference a project asset/);
});

test('the chat binding page reads as English and keeps names as typed', async () => {
  const userName = '\u674e\u56db';
  const channelName = 'WeCom';
  const botName = '\u7814\u53d1\u52a9\u624b';
  const projectName = '\u652f\u4ed8\u9879\u76ee';
  const sender = '\u674e*';
  const signedIn = { user: { chineseName: userName, isGuest: false } };
  const pending = { status: 'pending', channelName, botName, projectName, sender, loginName: 'lisi' };
  const bind = await standalonePage('bot-bind.html', 'bot-bind.js', `#request=${'a'.repeat(64)}`,
    (p) => (p === '/api/auth/current' ? signedIn : pending));
  assert.deepEqual(leftover(bind.document), [], 'bot-bind: account confirmation');
  assert.equal(bind.document.getElementById('account').textContent, `${userName} · lisi`);
  bind.document.getElementById('claim').click();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(leftover(bind.document), [], 'bot-bind: confirmation command');
  bind.close();

  const linked = await standalonePage('bot-bind.html', 'bot-bind.js', `#request=${'a'.repeat(64)}`,
    (p) => (p === '/api/auth/current' ? signedIn : { status: 'confirmed', loginName: 'lisi' }));
  assert.match(linked.document.getElementById('content').textContent, /now linked to lisi\./);
  assert.deepEqual(leftover(linked.document), [], 'bot-bind: linked');
  linked.close();
});

const NAME_BRANCH = '\u5206\u652f';
const approvalDraft = (overrides = {}) => ({
  status: 'pending',
  botName: '\u7814\u53d1\u52a9\u624b',
  projectName: '\u652f\u4ed8\u9879\u76ee',
  expiresAt: '2026-12-05T00:00:00Z',
  operations: [`1. Save requirement: ${NAME_BRANCH} (repo: ${NAME_BRANCH}) (LOOP: ${NAME_BRANCH})`],
  workflows: [{ id: 'w-zh', name: NAME_BRANCH }, { id: 'w-en', name: 'Branch' }],
  repositories: [{ id: 'r-zh', name: NAME_BRANCH }, { id: 'r-en', name: 'Branch' }],
  newIssues: [{ index: 0, title: NAME_BRANCH, workflowId: '', defaultWorkflowName: '', repositoryId: '', defaultRepositoryName: NAME_BRANCH }],
  ...overrides,
});
const approvalPage = (draft, lang = 'en') => standalonePage('bot-approve.html', 'bot-approve.js', `#draft=${'b'.repeat(32)}`,
  (p) => (p === '/api/auth/current' ? { user: { isGuest: false } } : draft), lang);
const optionTexts = (document, selector) => [...document.querySelectorAll(`${selector} option`)].map((o) => [o.value, o.textContent]);

test('the approval page keeps LOOP and repository names apart in English mode', async () => {
  const page = await approvalPage(approvalDraft(), 'en');
  const { document } = page;
  assert.deepEqual(optionTexts(document, 'select.wf'), [['', 'Project default LOOP (Source default)'], ['w-zh', NAME_BRANCH], ['w-en', 'Branch']]);
  assert.deepEqual(optionTexts(document, 'select.repo'), [['', `Project default repository (${NAME_BRANCH})`], ['r-zh', NAME_BRANCH], ['r-en', 'Branch']]);
  assert.equal(document.querySelector('ol li').textContent, `Save requirement: ${NAME_BRANCH} (repo: ${NAME_BRANCH}) (LOOP: ${NAME_BRANCH})`);
  assert.deepEqual(leftover(document).filter((s) => !s.includes(NAME_BRANCH)), [], 'bot-approve: pending');
  page.close();
});

test('the approval page renders English result lines and keeps names as typed', async () => {
  const results = [`Done: Save requirement: ${NAME_BRANCH} (LOOP: ${NAME_BRANCH})`, `Started: ${NAME_BRANCH} (run run-1)`, `Not started: ${NAME_BRANCH} (no available runner)`];
  const english = await approvalPage(approvalDraft({ status: 'executed', results }), 'en');
  assert.deepEqual([...english.document.querySelectorAll('ol')[1].children].map((li) => li.textContent), results);
  assert.deepEqual(leftover(english.document).filter((s) => !s.includes(NAME_BRANCH)), [], 'bot-approve: executed');
  english.close();
});

test('a requirement title that looks like a repository note is shown as supplied', async () => {
  const loginFix = '\u4fee\u590d\u767b\u5f55';
  const oldRepo = '\u65e7\u4ed3\u5e93';
  const newRepo = '\u65b0\u4ed3\u5e93';
  const line = `1. Save requirement: ${loginFix} (repo: ${oldRepo}) (repo: ${newRepo})`;
  const page = await approvalPage(approvalDraft({ operations: [line] }), 'en');
  assert.equal(page.document.querySelector('ol li').textContent, `Save requirement: ${loginFix} (repo: ${oldRepo}) (repo: ${newRepo})`);
  page.close();
});

test('the manual run dialog keeps LOOP names apart in English mode', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate(`state.data.workflows=[
    {id:'w-zh',projectId:state.projectFilter,name:${JSON.stringify(NAME_BRANCH)},enabled:true,status:'published',nodes:[{id:'n',type:'agent'}]},
    {id:'w-en',projectId:state.projectFilter,name:'Branch',enabled:true,status:'published',nodes:[{id:'n',type:'agent'}]}];
    runnableWorkflowOptions=()=>state.data.workflows;openRunModal('w-zh')`);
  await settle(2);
  const select = app.document.querySelector('#runWorkflowChoice');
  assert.deepEqual([...select.options].map((o) => [o.value, o.textContent]), [['w-zh', NAME_BRANCH], ['w-en', 'Branch']]);
});

test('the LOOP catalog shows scope counts in English and keeps the name in its accessible label', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customWorkflowName = '\u65b0\u5efa\u9879\u76ee';
  const rendered = app.evaluate(`(() => {
    const workflow = { id: 'project-workflow', projectId: state.projectFilter, name: ${JSON.stringify(customWorkflowName)}, nodes: [] };
    state.data.workflows = [workflow, { id: 'builtin-workflow', name: 'Release review', generic: true, nodes: [] }];
    state.sopScope = 'project';
    renderSOPCatalog();
    const card = document.querySelector('[data-sop="project-workflow"]').outerHTML;
    const projectCount = document.querySelector('#sopOverview .overview-metric.primary small').textContent;
    state.sopScope = 'generic';
    renderSOPCatalog();
    const genericCount = document.querySelector('#sopOverview .overview-metric.primary small').textContent;
    return { card, projectCount, genericCount };
  })()`);
  assert.equal(rendered.projectCount, '1 project LOOP');
  assert.equal(rendered.genericCount, '1 built-in LOOP');
  const host = app.document.createElement('div');
  host.innerHTML = rendered.card;
  assert.equal(host.querySelector('[data-sop="project-workflow"]').getAttribute('aria-label'), `Open LOOP designer: ${customWorkflowName}`);
});

test('every option that lists a name someone typed carries data-i18n-skip', async () => {
  const files = ['app/runners.js', 'app/issue-drawer.js', 'app/issues.js', 'app/evolution-home.js', 'app/sync-schedule.js', 'app/composer.js',
    'app/assets.js', 'app/observability-dashboard.js', 'evolution.js', 'app/flows.js', 'app/bots.js', 'app/projects.js', 'app/runs.js', 'app/agents.js'];
  const unmarked = [];
  for (const file of files) {
    const code = await readFile(path.join(WEB_ROOT, file), 'utf8');
    for (const m of code.matchAll(/<option\b([^>]*)>\$\{escapeHTML\((?:w|r|p|x|b|s|n|stale|executor)\??\.name/g)) {
      if (!/data-i18n-skip/.test(m[1])) unmarked.push(`${file}: ${m[0].slice(0, 80)}`);
    }
  }
  assert.deepEqual(unmarked, []);
});

test('a rule keeps typed LOOP names after selection and renders English step counts', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const selectedName = '\u65b0\u5efa\u9879\u76ee';
  const availName = '\u67e5\u770b\u8be6\u60c5';
  const markup = app.evaluate(`(() => {
    const host = document.createElement('div');
    host.id = 'ruleSOPPicker';
    host.dataset.ids = JSON.stringify(['selected']);
    document.body.append(host);
    runnableWorkflowOptions = () => [
      { id: 'selected', name: ${JSON.stringify(selectedName)}, nodes: [{}] },
      { id: 'available', name: ${JSON.stringify(availName)}, nodes: [{}, {}] },
    ];
    renderRuleSOPPicker();
    return host.innerHTML;
  })()`);
  const picker = app.document.createElement('div');
  picker.innerHTML = markup;
  const tag = picker.querySelector('[data-remove-rule-sop="selected"]');
  assert.equal(tag.firstChild.nodeValue, `${selectedName} · 1 step`);
  assert.equal(tag.title, 'Click to remove');
  assert.equal(picker.querySelector('option[value="available"]').textContent, `${availName} · 2 steps`);
});

test('bot instructions in web/app/bots.js and web/bot-bind.js are in English', async () => {
  const botsJs = await readFile(path.join(WEB_ROOT, 'app/bots.js'), 'utf8');
  assert.doesNotMatch(botsJs, HAN);
  assert.match(botsJs, /ask members to send "link account" to the Bot in a direct chat first/);
  const bindJs = await readFile(path.join(WEB_ROOT, 'bot-bind.js'), 'utf8');
  assert.doesNotMatch(bindJs, HAN);
  assert.match(bindJs, /send \/bind to the bot/);
});

test('the role prompt placeholder in web/app/flows.js is in English', async () => {
  const flowsJs = await readFile(path.join(WEB_ROOT, 'app/flows.js'), 'utf8');
  assert.doesNotMatch(flowsJs, HAN);
  assert.match(flowsJs, /Describe who this role is, what it does, in what order, and what it must not do\./);
  assert.match(flowsJs, /Example: You are an issue root-cause analyst/);
});

test('requirement titles, chips, and evolution rollback labels keep user names as typed', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customRuleName = '\u5de5\u7a0b\u4e0e\u9a8c\u8bc1\u7ea6\u675f';
  const bodyRoleName = '\u5f53\u524d\u6b63\u6587';
  const chipName = '\u68c0\u67e5\u51ed\u636e';
  const issueRest = '\u6392\u67e5\u5bb9\u5668\u62a5\u9519';

  assert.equal(app.evaluate(`evoProductName(${JSON.stringify(customRuleName)},'agent','custom-role')`), customRuleName);
  assert.equal(app.evaluate(`evoProductName(${JSON.stringify(customRuleName)},'rule','public-engineering')`), 'Engineering and verification rules');

  const titled = app.document.createElement('div');
  titled.className = 'issue-title-cell';
  titled.innerHTML = app.evaluate(`issueTitleMarkup(${JSON.stringify(`\u3010${chipName}\u3011${issueRest}`)})`);
  const chip = titled.querySelector('.issue-title-tag');
  assert.equal(chip.textContent, chipName);
  assert.equal(chip.getAttribute('title'), chipName);
  assert.equal(titled.querySelector('b').textContent, issueRest);

  const rollback = app.document.createElement('div');
  rollback.innerHTML = app.evaluate(`evoSOPVersionsTableHTML([
    { version: 'v2', current: false, rollbackVersion: 1, assetKind: 'agent', assetId: 'custom-role', assetName: ${JSON.stringify(customRuleName)}, metrics: {} },
    { version: 'v2', current: false, rollbackVersion: 1, assetKind: 'rule', assetId: 'public-engineering', assetName: ${JSON.stringify(customRuleName)}, metrics: {} },
    { version: 'v2', current: false, rollbackVersion: 1, assetKind: 'agent', assetId: 'body-role', assetName: ${JSON.stringify(bodyRoleName)}, metrics: {} }
  ], [
    { kind: 'agent', id: 'custom-role', name: ${JSON.stringify(customRuleName)} },
    { kind: 'rule', id: 'public-engineering', name: ${JSON.stringify(customRuleName)} },
    { kind: 'agent', id: 'body-role', name: ${JSON.stringify(bodyRoleName)} }
  ])`);
  const labels = [...rollback.querySelectorAll('[data-evo-rollback]')].map((node) => ({
    text: node.textContent,
    title: node.getAttribute('title'),
    id: node.getAttribute('data-id'),
  }));
  assert.equal(labels.find((item) => item.id === 'custom-role').text, `Roll back \u201c${customRuleName}\u201d to v1`);
  assert.equal(labels.find((item) => item.id === 'custom-role').title, `Roll \u201c${customRuleName}\u201d back to v1`);
  assert.equal(labels.find((item) => item.id === 'public-engineering').text, 'Roll back \u201cEngineering and verification rules\u201d to v1');
  const bodyRole = labels.find((item) => item.id === 'body-role');
  assert.equal(bodyRole.text, `Roll back \u201c${bodyRoleName}\u201d to v1`);
  assert.equal(bodyRole.title, `Roll \u201c${bodyRoleName}\u201d back to v1`);
});

test('the generic captions render in English', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate('setRepoDrawerCaptions()');
  assert.equal(app.document.getElementById('repoDrawerBranchHead').textContent, 'Branches');
  assert.equal(app.document.getElementById('repoDrawerRename').textContent, 'Rename');
  assert.equal(app.evaluate("edgeConditionLabel({condition:{type:'route',values:[]}})"), 'Condition');
  assert.equal(app.evaluate("botChannelLabel('feishu')"), 'Feishu');
  assert.match(await readFile(path.join(WEB_ROOT, 'app/skillhub.js'), 'utf8'), /setAttribute\('aria-label','Category'\)[^\n]*setAttribute\('aria-label','Sort'\)/);
});

test('notification Bot options format chat type and state in English while preserving user names', async (t) => {
  const botA = '\u503c\u73ed Bot';
  const groupName = '\u7814\u53d1\u503c\u73ed\uff08\u505c\u7528\uff09';
  const botB = 'A \u00b7 \u7fa4\u804a\uff1aB';
  const botC = '\u65e7 Bot';
  const bots = `[
    {id:'a',name:${JSON.stringify(botA)},enabled:true,target:{type:'group',name:${JSON.stringify(groupName)}}},
    {id:'b',name:${JSON.stringify(botB)},enabled:true,target:{type:'single',name:'Alice'}},
    {id:'c',name:${JSON.stringify(botC)},enabled:false,target:null}]`;
  const en = await loadApp({ lang: 'en' });
  t.after(en.close);
  assert.deepEqual(JSON.parse(en.evaluate(`JSON.stringify(${bots}.map(b=>notificationBotLabel(b,true)))`)), [
    `${botA} · Group: ${groupName}`, `${botB} · Direct: Alice`, `${botC} · No chat linked (disabled)`,
  ]);
});

test('each image removal button announces its own file name', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const fileZh = '\u5206\u652f.png';
  app.evaluate(`reqImages.push({file:{name:${JSON.stringify(fileZh)}},url:'blob:a'},{file:{name:'Branch.png'},url:'blob:b'});renderReqImages()`);
  const list = app.document.getElementById('reqImages');
  assert.deepEqual([...list.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')), [`Remove image ${fileZh}`, 'Remove image Branch.png']);
});

test('a complete action label on the approval page renders cleanly in English', async () => {
  const page = await approvalPage(approvalDraft({ status: 'executed', operations: ['1. Save repository'], results: ['Done: Save repository'] }), 'en');
  const lists = page.document.querySelectorAll('ol');
  assert.equal(lists[0].textContent, 'Save repository');
  assert.equal(lists[1].textContent, 'Done: Save repository');
  page.close();
});

test('every Bot setup screen reads as English for WeCom, Feishu and DingTalk', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const panes = ['botCredentialPaneHTML', 'botTenantPaneHTML', 'botDingTalkTenantPaneHTML', 'botTargetPaneHTML', 'botPushTargetPaneHTML', 'botTestPaneHTML', 'botRowHTML', 'botCredentialPreparationHTML', 'botCorpFieldHTML', 'botChannelFieldHTML', 'botWriteFieldHTML'];
  const tenantName = '\u67d0\u4f01\u4e1a';
  const left = app.evaluate(`(() => {
    const HAN = /[\\u3400-\\u9fff]/, out = new Set();
    for (const channel of ['wecom', 'feishu', 'dingtalk']) for (const tenantState of ['awaiting_confirmation', 'locked', 'conflict']) for (const fn of ${JSON.stringify(panes)}) {
      botUI.sessions = [];
      botUI.selected = {id:'b1',projectId:state.projectFilter,ownerId:'user-1',name:'Ops Bot',botId:'x',channel,enabled:true,tenantState,tenantExpected:'ding123',
        tenantCandidate:{tenantKey:'t1',conflict:'t2',receivedAt:'2026-12-01T00:00:00Z'},tenantName:${JSON.stringify(tenantName)},tenantKey:'t1',
        target:{id:'t',type:'single',name:'Alice',verifiedAt:'2026-12-01'},secretConfigured:true,health:'ready',connection:'connected'};
      const host = document.createElement('div');
      host.innerHTML = window[fn](botUI.selected, true) || '';
      for (const el of [host, ...host.querySelectorAll('*')]) {
        if (el.closest('[data-i18n-skip],[data-i18n-data],code,pre')) continue;
        for (const n of el.childNodes) if (n.nodeType === 3 && HAN.test(n.nodeValue)) out.add(fn + ': ' + n.nodeValue.trim());
        for (const a of ['placeholder', 'title', 'aria-label']) { const v = el.getAttribute(a); if (v && HAN.test(v)) out.add(fn + ': ' + a + '=' + v); }
      }
    }
    return JSON.stringify([...out]);
  })()`);
  assert.deepEqual(JSON.parse(left), []);
  for (const channel of ['wecom', 'feishu', 'dingtalk']) {
    const form = app.document.createElement('div');
    form.innerHTML = app.evaluate(`botCredentialPaneHTML({channel:${JSON.stringify(channel)},name:'Ops Bot'},true)`);
    assert.equal(form.querySelector('option[value="readonly"]').textContent, 'Read-only queries');
    if (channel === 'wecom') assert.match(form.querySelector('#botForm .bot-hint').textContent, /Send \/new to start a new conversation\./);
  }
});

test('English project cards and default LOOP options display built-in demo names in English and preserve user names', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customProject = '\u65b0\u5efa\u9879\u76ee';
  const panel = app.document.createElement('div');
  panel.innerHTML = app.evaluate(`(() => {
    const seed = {id:'welcome', name:'Orqestra Demo Project', workflowId:'welcome-workflow'};
    const user = {id:'user-project', name:${JSON.stringify(customProject)}};
    state.data.workflows = [{id:'welcome-workflow', name:'Platform check · script & approval'}];
    return projectCardHTML(seed) + projectCardHTML(user) + projectDefaultSOPField(seed);
  })()`);
  const [demo, user] = panel.querySelectorAll('.pa-card');
  assert.equal(demo.getAttribute('aria-label'), 'Open project Orqestra Demo Project');
  assert.equal(user.querySelector('h3 [data-i18n-skip]').textContent, customProject);
  assert.equal(panel.querySelector('option:checked').textContent, 'Platform check · script & approval');
});

test('the model picker keeps custom display names as entered, including the opened popup', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customModelName = '\u9700\u6c42\u540d\u79f0';
  const models = [{ id: 'm-zh', name: customModelName }, { id: 'm-en', name: 'Requirement name' }];
  app.router.get('/api/assistant/models', {
    engines: [{ id: 'codex', name: 'Codex', configured: true, personal: true }],
    models: models.map((m) => ({ ...m, engine: 'codex' })),
  });
  app.evaluate(`(() => {
    const host = document.createElement('div');
    host.innerHTML = window.AgentFlowAssistantModels.featurePickerHTML('model');
    document.body.append(host);
    window.lfModelHost = host;
    return window.AgentFlowAssistantModels.bindFeaturePicker(host, {});
  })()`);
  await settle(6);
  app.evaluate(`(() => {
    window.enhanceSelect(window.lfModelHost.querySelector('[data-feature-model]'));
    window.lfModelHost.querySelector('.hui-select-trigger').click();
  })()`);
  await settle(3);

  const markup = app.evaluate(`(() => {
    const id = window.lfModelHost.querySelector('.hui-select-trigger').getAttribute('aria-controls');
    return window.lfModelHost.innerHTML + (document.getElementById(id)?.outerHTML || '');
  })()`);
  const host = app.document.createElement('div');
  host.innerHTML = markup;
  assert.deepEqual([...host.querySelectorAll('[data-feature-model] option')].map((o) => o.textContent),
    [customModelName, 'Requirement name']);
  const popup = [...host.querySelectorAll('.hui-select-option-label')].map((n) => n.textContent);
  assert.ok(popup.length >= 2, `popup did not render: ${popup.length}`);
  assert.deepEqual(popup, [customModelName, 'Requirement name']);
});

test('the model picker rows and trigger keep custom display names as entered', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customModelName = '\u9700\u6c42\u540d\u79f0';
  const models = `[{id:'m-zh',name:${JSON.stringify(customModelName)}},{id:'m-en',name:'Requirement name'}]`;
  const markup = app.evaluate(`(() => {
    const host = document.createElement('div');
    host.innerHTML = '<div class="ai-model-toggle"><span class="ai-model-icon"></span><span data-model-label></span></div><div class="ai-model-menu"></div>';
    document.body.append(host);
    window.AgentFlowAssistantModels.renderOptions(host.querySelector('.ai-model-menu'), ${models}, 'm-zh', () => {});
    window.AgentFlowAssistantModels.paintItem(host.querySelector('.ai-model-toggle'), ${models}[0]);
    return host.innerHTML;
  })()`);
  const host = app.document.createElement('div');
  host.innerHTML = markup;
  assert.deepEqual([...host.querySelectorAll('.ai-model-name')].map((n) => n.textContent), [customModelName, 'Requirement name']);
  assert.equal(host.querySelector('[data-model-label]').textContent, customModelName);
});

test('English requirement actions and the fallback model use English product copy', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate('renderReqFooter()');
  assert.equal(app.document.querySelector('#reqCreate').textContent, 'Create requirement');
  const modelLabel = app.evaluate(`(() => {
    const button = document.createElement('button');
    button.innerHTML = '<span data-model-label></span>';
    window.AgentFlowAssistantModels.paint(button, window.AgentFlowAssistantModels.DEFAULT);
    return button.textContent;
  })()`);
  assert.equal(modelLabel, 'Default');
});

test('chatbot platform action names resolve cleanly in English with zero Han characters', async () => {
  const code = await readFile(path.join(WEB_ROOT, '../chatbot/src/platform.js'), 'utf8');
  assert.doesNotMatch(code, HAN);
  for (const label of ['Start LOOP', 'Approve step', 'Send back step', 'Retry step', 'Cancel run', 'Pause run', 'Resume run', 'Dispatch LOOP', 'Save requirement', 'Save LOOP', 'Publish LOOP', 'Save role', 'Save job']) {
    assert.ok(code.includes(label), `missing ${label} in chatbot/src/platform.js`);
  }
});

test('the trial-send toast keeps the recipient name as saved', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const targetName = '\u6d4b\u8bd5\u901a\u77e5 · st***-1';
  const bot = { id: 'bot-1', projectId: 'project-1', ownerId: 'user-1', name: 'Ops Bot', botId: 'cli_x', channel: 'feishu',
    enabled: true, secretConfigured: true, tenantState: 'locked',
    target: { id: 't1', type: 'single', name: targetName, verifiedAt: '2026-12-01T00:00:00Z' } };
  app.router.put(/\/api\/notification-bots\//, bot);
  app.evaluate(`botUI.projectId=state.projectFilter;botUI.loading=false;botUI.items=[${JSON.stringify(bot)}];
    botOpenEditor(botUI.items[0]);botUI.selected={...botUI.items[0],_targetChanged:true};botUI.step=3;renderBots()`);
  await settle(2);
  app.document.querySelector('#botSaveTarget').click();
  await settle(6);
  const msg = app.document.querySelector('#toastContainer .toast-item-msg');
  assert.ok(msg, 'toast rendered');
  assert.equal(msg.textContent, `Trial message sent. Saved recipient ${targetName}`);
});

test('the chat side panel keeps names as typed and contains zero Han characters', async () => {
  const checks = [
    ['SidePanel.jsx', /<strong data-i18n-skip=\{artifact\.name === actionName\(draft\.tool\) \? undefined : ""\}>\{artifact\.name\}<\/strong>/g, 1],
    ['SidePanel.jsx', /<strong data-i18n-skip="">\{artifact\.name\}<\/strong>/g, 1],
    ['SidePanel.jsx', /<span data-i18n-skip="">\{repository\.name \|\| repository\.id\}<\/span>/g, 1],
    ['SidePanel.jsx', /<h3 data-i18n-skip="">\{openRun\.workflowSnapshot\?\.name \|\| openRun\.id\}<\/h3>/g, 1],
  ];
  for (const [file, pattern, count] of checks) {
    const code = await readFile(path.join(WEB_ROOT, '../chatbot/src', file), 'utf8');
    assert.doesNotMatch(code, HAN);
    assert.equal((code.match(pattern) || []).length, count, `${file}: ${pattern}`);
  }
});

test('a clarification answer is collected as the model wrote it', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const qText = '\u9700\u6c42\u540d\u79f0\u600e\u4e48\u5b9a\uff1f';
  const optA = '\u9700\u6c42\u540d\u79f0';
  const optB = '\u5206\u652f';
  const questions = [{ question: qText, options: [optA, optB] }];
  const html = app.evaluate(`clarifyQuestionCardsHTML(${JSON.stringify(questions)}, null)`);
  const host = app.document.createElement('div');
  host.innerHTML = html;
  app.document.body.append(host);
  host.querySelectorAll('.issue-clarify-option').forEach((button) => button.classList.add('selected'));
  const reply = app.evaluate('collectIssueClarifyReply()');
  assert.equal(reply, `1. ${qText} ${optA}, ${optB}`);
});

test('CSS pseudo-elements define English copy', async () => {
  const chat = await readFile(path.join(WEB_ROOT, 'chat-codex.css'), 'utf8');
  const mcp = await readFile(path.join(WEB_ROOT, 'app/mcp.css'), 'utf8');
  assert.match(chat, /html\[data-lang="en"\] \.collab-image-thumb\.is-broken::after\{content:'Image failed to load'\}/);
  assert.match(chat, /html\[data-lang="en"\] #collaborationView \.ai-compose-box\.is-dragging::after\{content:'Drop to upload an image or file'\}/);
  assert.match(mcp, /html\[data-lang="en"\] :is\(#mcpView, #aiSchedulesView\) \.hui-select-trigger::before \{ content: "Scope"; \}/);
});

test('rendered English views leave no Han product copy', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const views = [
    'collaboration', 'issues', 'runs', 'approvals', 'sops', 'flow', 'agents', 'mcp',
    'observability', 'projects', 'settings', 'bots', 'aiSchedules', 'assets', 'knowledge',
  ];
  for (const view of views) {
    try { app.evaluate(`switchView(${JSON.stringify(view)})`); } catch { /* A view with empty fixture data can throw; the shell is still checked. */ }
    await settle(2);
  }
  const left = app.evaluate(`(() => {
    const HAN = /[\\u3400-\\u9fff]/;
    const skip = '[data-i18n-skip],[data-i18n-data],script,style,noscript,.monaco-editor,.xterm,.log-line,.run-log,.markdown-body,[contenteditable="true"],${COMPONENT_CAPTIONS}';
    const left = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!(el instanceof Element) || el.closest(skip)) continue;
      for (const node of el.childNodes) {
        if (node.nodeType === 3 && HAN.test(node.nodeValue || '')) left.push(node.nodeValue.trim());
      }
      for (const name of ['placeholder','title','aria-label','data-tip','data-tooltip']) {
        const value = el.getAttribute(name);
        if (value && HAN.test(value)) left.push(name + '=' + value.trim());
      }
    }
    return [...new Set(left)];
  })()`);
  assert.deepEqual([...left], []);
});
