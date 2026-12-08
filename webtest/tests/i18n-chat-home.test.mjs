import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;

async function englishPage() {
  const dom = new JSDOM('<!doctype html><html lang="en" data-lang="en"><body></body></html>', {
    runScripts: 'outside-only',
    url: 'http://127.0.0.1/',
  });
  for (const file of ['boot.js', 'i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

test('the chat frame loads the English-only shim scripts and contains no Han characters', async () => {
  const html = await readFile(path.join(WEB_ROOT, '../chatbot/index.html'), 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<script src="\/boot\.js"><\/script>/);
  assert.match(html, /<script src="\/i18n-en\.js"><\/script>/);
  assert.match(html, /<script src="\/i18n\.js"><\/script>/);
  assert.doesNotMatch(html, HAN);
});

test('i18n shim in the chat frame reports English mode and passes through strings unchanged', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  assert.equal(window.lfLang(), 'en');
  assert.equal(window.document.documentElement.dataset.lang, 'en');
  assert.equal(window.lfT('ignored', 'From a requirement to step-by-step delivery.'), 'From a requirement to step-by-step delivery.');
  const userText = '\u89c4\u5212\u8fb9';
  assert.equal(window.lfTranslate(userText), userText);
  assert.equal(window.lfTranslate('Runner: Orqestra cloud'), 'Runner: Orqestra cloud');
});

test('chat home source components use idiomatic English copy with zero Han characters', async () => {
  const chatRoot = path.join(WEB_ROOT, '../chatbot/src');
  const checks = [
    ['HomeWelcome.jsx', /From a requirement to step-by-step delivery\./],
    ['ExecutionMachinePicker.jsx', /Orqestra cloud/],
    ['SandboxPicker.jsx', /Let the agent choose/],
    ['App.jsx', /New chat/],
    ['App.jsx', /Scheduled task/],
  ];
  for (const [file, pattern] of checks) {
    const code = await readFile(path.join(chatRoot, file), 'utf8');
    assert.doesNotMatch(code, HAN, `${file} contains Han characters`);
    assert.match(code, pattern, `${file} missing expected English copy ${pattern}`);
  }
});

test('chat DOM markup preserves user-supplied names and non-ASCII text verbatim', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  const savedLabel = '\u4fdd\u5b58';
  const personalLabel = '\u4e2a\u4eba';
  const cancelLabel = '\u53d6\u6d88';
  window.document.body.innerHTML = `
    <button class="session-link" data-i18n-skip-attrs="title" title="${savedLabel} · ${personalLabel} · Reply finished">
      <span data-i18n-skip="">${savedLabel}</span>
      <span class="session-project-tag" data-i18n-skip="">${cancelLabel}</span>
      <span class="session-project-tag session-source-tag">Scheduled</span>
    </button>
    <button class="session-link"><span>New chat</span></button>
    <div class="conversation-title"><button data-i18n-skip="" title="${savedLabel}" aria-label="${savedLabel}">${savedLabel}</button></div>
    <div class="message-column"><div class="user-bubble" data-i18n-skip="">${cancelLabel}</div><div class="markdown" data-i18n-skip=""><p>${savedLabel}</p></div><span class="live-elapsed">Awaiting approval</span></div>
    <section aria-label="${personalLabel} conversations"><button class="sidebar-section-heading"><span data-i18n-skip="" title="${personalLabel}">${personalLabel}</span></button></section>`;
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  const $ = (selector) => window.document.querySelector(selector);
  const rows = window.document.querySelectorAll('.session-link');
  assert.equal(rows[0].querySelector('span').textContent, savedLabel);
  assert.equal(rows[0].getAttribute('title'), `${savedLabel} · ${personalLabel} · Reply finished`);
  assert.equal(rows[0].querySelectorAll('.session-project-tag')[0].textContent, cancelLabel);
  assert.equal(rows[0].querySelectorAll('.session-project-tag')[1].textContent, 'Scheduled');
  assert.equal(rows[1].textContent, 'New chat');
  assert.equal($('.conversation-title button').textContent, savedLabel);
  assert.equal($('.conversation-title button').getAttribute('aria-label'), savedLabel);
  assert.equal($('.user-bubble').textContent, cancelLabel);
  assert.equal($('.markdown').textContent, savedLabel);
  assert.doesNotMatch($('.live-elapsed').textContent, HAN);
  const section = $('section');
  assert.equal(section.querySelector('span').textContent, personalLabel);
  assert.equal(section.getAttribute('aria-label'), `${personalLabel} conversations`);
});

test('display-copy helpers resolve English UI text when data-lang is en', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  const code = await readFile(path.join(WEB_ROOT, '../chatbot/src/display-copy.js'), 'utf8');
  const commonJs = code
    .replace(/export function /g, 'function ')
    + '\nwindow.__dc = { isEnglishUI, uiText, displayCopy, displayProjectName };';
  new vm.Script(commonJs, { filename: 'display-copy.js' }).runInContext(
    vm.createContext(window),
  );
  assert.equal(window.__dc.isEnglishUI(), true);
  assert.equal(window.__dc.uiText('ignored', 'English text'), 'English text');
  assert.equal(window.__dc.displayCopy('Line 1\nLine 2'), 'Line 1\nLine 2');
  assert.equal(window.__dc.displayProjectName('welcome', 'Orqestra Demo Project'), 'Orqestra Demo Project');
});
