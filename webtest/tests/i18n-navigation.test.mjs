import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip'];

async function englishPage(html) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
  for (const file of ['boot.js', 'i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

function leftoverHan(roots) {
  const left = [];
  for (const root of roots) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.closest('[data-i18n-skip]')) continue;
      for (const node of el.childNodes) if (node.nodeType === 3 && HAN.test(node.nodeValue)) left.push(node.nodeValue.trim());
      for (const name of ATTRS) {
        const value = el.getAttribute(name);
        if (value && HAN.test(value)) left.push(`${name}="${value}"`);
      }
    }
  }
  return left;
}

test('English mode leaves no Han characters in the navigation, the top bar or the Personal settings heading', async (t) => {
  const window = await englishPage(await readFile(path.join(WEB_ROOT, 'index.html'), 'utf8'));
  t.after(() => window.close());
  const { document } = window;
  assert.equal(window.lfLang(), 'en');
  assert.equal(document.documentElement.dataset.lang, 'en');
  assert.equal(window.lfT('ignored', 'Personal settings'), 'Personal settings');
  const roots = [...document.querySelectorAll('#platformRail, #settingsSidebar, .topbar, #settingsView .page-heading')];
  assert.equal(roots.length, 4);
  assert.deepEqual(leftoverHan(roots), []);
  assert.equal(document.querySelector('#settingsSidebar [data-view="settings"] .nav-label').textContent, 'Personal settings');
  assert.equal(document.querySelector('#platformRail [data-view="observability"]').dataset.tooltip, 'Usage');
});

test('English mode renders every page title and navigation control without Han characters', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const titles = app.evaluate('viewTitles()');
  const nonEnglish = Object.entries(titles).filter(([, title]) => HAN.test(title));
  assert.deepEqual(nonEnglish, []);
  assert.equal(titles.settings, 'Personal settings');
  assert.equal(titles.approvals, 'Needs review');
  assert.equal(titles.issues, 'Requirements');
  const navRoots = [
    app.document.querySelector('#platformRail'),
    app.document.querySelector('#settingsSidebar'),
    app.document.querySelector('.topbar'),
  ].filter(Boolean);
  assert.deepEqual(leftoverHan(navRoots), []);
});

test('the profile appearance group and each theme render in English', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const segment = app.evaluate('themeSegmentHTML()');
  const host = app.document.createElement('div');
  host.innerHTML = segment;
  assert.equal(host.querySelector('#uppThemeLabel').textContent, 'Appearance');
  assert.deepEqual(Array.from(host.querySelectorAll('[data-theme-pref]'), el => el.textContent.trim()), ['Light', 'Dark', 'System default']);
  assert.doesNotMatch(host.textContent, HAN);
});

test('English mode renders the LOOP evaluation panel in English', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const panel = app.document.createElement('div');
  panel.innerHTML = app.evaluate("runEvalPaneHTML({id:'run-english',status:'succeeded'})");
  assert.equal(panel.querySelector('h3').textContent, 'LOOP run evaluation');
  assert.doesNotMatch(panel.textContent, HAN);
});

test('English mode renders the Personal settings credential panel without Han characters', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const panel = app.document.createElement('div');
  panel.innerHTML = app.evaluate('credentialPanelHTML({})');
  assert.deepEqual(leftoverHan([panel]), []);
  assert.match(panel.textContent, /personal credential/i);
  assert.match(panel.textContent, /Check run requirements in templates/);
});

test('English mode renders how a requirement that never ran will be handled', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const copy = JSON.parse(app.evaluate(`
    const pid=state.projectFilter||state.data.projects[0].id;
    const none={id:'iss-none',projectId:pid,number:61,kind:'requirement',source:'local',status:'backlog',title:'x',sopMode:'none'};
    const bound={...none,id:'iss-sop',sopMode:'',workflowId:state.data.workflows[0].id};
    state.data.tasks=[];state.data.runs=[];
    const outcome=issueOutcome(none),actor=issueActor(none);
    JSON.stringify([outcome.title,outcome.short,outcome.body,actor.title,actor.sub,
      issueTriggerLabel(none,{issue:none},false),issueTriggerLabel(bound,{issue:bound},false)]);
  `));
  for (const text of copy) assert.doesNotMatch(text, HAN, text);
});
