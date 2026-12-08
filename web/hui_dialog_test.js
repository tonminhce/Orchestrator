const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createDOM } = require('./hui_fake_dom');

// Runs the afConfirm / afPrompt / afAlert block of app.js on its own.
const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const start = source.indexOf('let confirmPromiseResolve');
const end = source.indexOf('function highlightCode');
assert.ok(start > 0 && end > start, 'dialog block found in app.js');
const block = source.slice(start, end);
assert.doesNotMatch(block, /window\.(confirm|prompt|alert)\b/, 'no native dialog fallback');

(async () => {
  const dom = createDOM();
  const { document, window } = dom;
  const nativeCalls = [];
  window.confirm = () => { nativeCalls.push('confirm'); return true; };
  window.prompt = () => { nativeCalls.push('prompt'); return 'x'; };
  window.alert = () => { nativeCalls.push('alert'); };
  window.$ = selector => document.querySelector(selector);
  window.console = { error() {} };
  dom.run(block + '\n;globalThis.__dialogs={afConfirm,afPrompt,afAlert,afOpenDialog};', 'app-dialogs.js');
  const { afConfirm, afPrompt, afAlert } = window.__dialogs;
  const $ = window.$;
  const open = () => !!$('#confirmModal')?.classList.contains('open');
  const key = (target, k, init) => target.dispatchEvent(dom.event('keydown', { bubbles: true, key: k, ...init }));

  const opener = dom.html('<button id="deleteEntry">Delete</button>');
  opener.focus();
  assert.strictEqual($('#confirmModal'), null);
  let pending = afConfirm({ title: "Delete the distilled entry", message: "Delete this capture entry?", confirmText: "Delete", danger: true });
  const modal = $('#confirmModal');
  assert.ok(modal, 'the dialog is created from its template when the page has none');
  assert.ok(open());
  const card = modal.querySelector('.confirm-modal-card');
  assert.strictEqual(card.getAttribute('role'), 'dialog');
  assert.strictEqual(card.getAttribute('aria-modal'), 'true');
  assert.strictEqual($('#confirmTitle').textContent, "Delete the distilled entry");
  assert.strictEqual($('#confirmMessage').textContent, "Delete this capture entry?");
  assert.strictEqual($('#confirmOkBtn').textContent, "Delete");
  assert.strictEqual($('#confirmOkBtn').className, 'button danger-btn', 'danger confirms use the red solid button');
  assert.strictEqual($('#confirmIconWrap').className, 'confirm-icon-wrap danger');
  assert.strictEqual($('#confirmIcon svg').getAttribute('data-icon'), 'trash', 'Harness icon, not an emoji');
  assert.ok($('#confirmPromptWrap').hidden);
  assert.strictEqual(document.activeElement, $('#confirmCancelBtn'), 'danger confirms start focus on cancel');
  key($('#confirmCancelBtn'), 'Enter');
  assert.ok(open(), 'Enter on the focused cancel button does not confirm a danger dialog');

  key($('#confirmCancelBtn'), 'Tab', { shiftKey: true });
  assert.strictEqual(document.activeElement, $('#confirmOkBtn'), 'Shift+Tab moves to the confirm button');
  key($('#confirmOkBtn'), 'Tab');
  assert.strictEqual(document.activeElement, $('#confirmCancelBtn'), 'Tab wraps inside the dialog');

  $('#confirmCancelBtn').click();
  assert.strictEqual(await pending, false, 'cancel resolves false');
  assert.ok(!open());
  assert.strictEqual(document.activeElement, opener, 'focus returns to the opener');

  pending = afConfirm('Continue?');
  key($('#confirmOkBtn'), 'Escape');
  assert.strictEqual(await pending, false, 'Escape cancels');
  pending = afConfirm({ message: 'Write back?', info: true });
  assert.strictEqual($('#confirmIconWrap').className, 'confirm-icon-wrap info');
  assert.strictEqual($('#confirmOkBtn').className, 'button primary');
  modal.dispatchEvent(dom.event('click', { bubbles: true }));
  assert.strictEqual(await pending, false, 'backdrop click cancels');
  pending = afConfirm({ message: 'Are you sure?' });
  assert.strictEqual($('#confirmTitle').textContent, "Confirm action");
  assert.strictEqual($('#confirmIcon svg').getAttribute('data-icon'), 'warning');
  key(modal.querySelector('.confirm-modal-card'), 'Enter');
  assert.strictEqual(await pending, true, 'Enter confirms');

  const first = afConfirm({ title: 'First' });
  const second = afConfirm({ title: 'Second' });
  assert.strictEqual($('#confirmTitle').textContent, 'First', 'a second request waits in the queue');
  $('#confirmOkBtn').click();
  assert.strictEqual(await first, true);
  assert.ok(open(), 'the queued dialog opens next');
  assert.strictEqual($('#confirmTitle').textContent, 'Second');
  $('#confirmCancelBtn').click();
  assert.strictEqual(await second, false);
  assert.ok(!open());

  pending = afPrompt({ title: 'Send back to upstream step', message: 'Explain rework reason', label: 'Rework reason', multiline: true, confirmText: "Send back" });
  const area = $('#confirmPromptMultiline');
  assert.ok(!$('#confirmPromptWrap').hidden);
  assert.ok(!area.hidden && $('#confirmPromptInput').hidden, 'multiline prompts use the textarea');
  assert.strictEqual($('#confirmPromptLabel').textContent, 'Rework reason');
  assert.strictEqual($('#confirmPromptLabel').getAttribute('for'), 'confirmPromptMultiline');
  assert.strictEqual(document.activeElement, area);
  assert.strictEqual($('#confirmIcon svg').getAttribute('data-icon'), 'edit');
  area.value = 'Missing acceptance test cases';
  key(area, 'Enter');
  assert.ok(open(), 'plain Enter in the textarea inserts a newline');
  key(area, 'Enter', { ctrlKey: true });
  assert.strictEqual(await pending, 'Missing acceptance test cases', 'Ctrl+Enter submits the text');

  pending = afPrompt({ title: "Rename", defaultValue: 'Old name' });
  const input = $('#confirmPromptInput');
  assert.ok(!input.hidden && area.hidden);
  assert.strictEqual(input.value, 'Old name');
  key(input, 'Enter');
  assert.strictEqual(await pending, 'Old name');
  pending = afPrompt("Reason");
  $('#confirmCancelBtn').click();
  assert.strictEqual(await pending, null, 'cancelled prompts resolve null');

  pending = afAlert({ type: 'err', title: "Couldn't save", message: 'Network error' });
  assert.ok($('#confirmCancelBtn').hidden, 'alerts have a single button');
  assert.strictEqual($('#confirmOkBtn').textContent, "Got it");
  assert.strictEqual($('#confirmIcon svg').getAttribute('data-icon'), 'alert');
  $('#confirmOkBtn').click();
  assert.strictEqual(await pending, undefined);
  pending = afConfirm({ message: 'Confirm again' });
  assert.ok(!$('#confirmCancelBtn').hidden, 'the cancel button comes back for confirms');
  $('#confirmOkBtn').click();
  await pending;

  // The generic handlers in app.js bind(): Escape drops .open from the topmost
  // modal, and a backdrop pointerdown drops .open from that modal.
  const underlying = dom.html('<div id="syncModal" class="modal open"><button id="syncBtn">Sync</button></div>');
  document.body.appendChild(modal);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const top = [...document.querySelectorAll('.modal.open')].pop();
    if (top) top.classList.remove('open');
  });
  modal.addEventListener('pointerdown', e => { if (e.target === modal) modal.classList.remove('open'); });

  pending = afConfirm({ message: 'Discard changes?' });
  document.activeElement?.blur?.();
  key(document.body, 'Escape');
  assert.strictEqual(await pending, false, 'Escape cancels even when focus is outside the dialog');
  assert.ok(underlying.classList.contains('open'), 'that Escape does not also close the modal underneath');
  pending = afConfirm({ message: 'Delete again?' });
  assert.ok(open(), 'the next dialog still opens after an outside Escape');
  $('#confirmOkBtn').click();
  assert.strictEqual(await pending, true);

  pending = afConfirm({ message: 'Click backdrop' });
  modal.dispatchEvent(dom.event('pointerdown', { bubbles: true }));
  assert.ok(!open());
  await dom.settle();
  assert.strictEqual(await pending, false, 'closing the dialog from outside settles the pending call');
  pending = afConfirm({ message: 'After backdrop' });
  assert.ok(open(), 'the queue is not stuck after a backdrop close');
  $('#confirmOkBtn').click();
  assert.strictEqual(await pending, true);

  pending = afConfirm({ message: 'Closed externally' });
  modal.classList.remove('open');
  const next = afConfirm({ message: 'Next up' });
  assert.strictEqual(await pending, false, 'a dialog closed behind our back is settled before the next opens');
  assert.ok(open());
  assert.strictEqual($('#confirmMessage').textContent, 'Next up');
  $('#confirmOkBtn').click();
  assert.strictEqual(await next, true);

  assert.deepStrictEqual(nativeCalls, [], 'browser dialogs are never used');
  console.log('hui dialog ok');
})().catch(err => { console.error(err); process.exit(1); });
