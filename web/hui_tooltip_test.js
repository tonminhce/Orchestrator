const assert = require('assert');
const path = require('path');
const { createDOM } = require('./hui_fake_dom');

(async () => {
  const dom = createDOM();
  const { document, window } = dom;
  dom.load(path.join(__dirname, 'app/hui-tooltip.js'));
  dom.load(path.join(__dirname, 'app/hui-tooltip.js'));
  const { HuiTooltip } = window;
  assert.ok(HuiTooltip, 'installs once, a second load is a no-op');

  const root = dom.html(`<div class="toolbar">
    <button id="copy" title="Copy link" aria-describedby="hint"><svg class="harness-icon"></svg></button>
    <span id="hint">Note</span>
    <button id="blank" title="  ">Empty</button>
    <div data-native><button id="raw" title="Browser tooltip">Native</button></div>
    <button id="off" data-hui-tooltip="off" title="Off">Off</button>
    <div title="Outer tooltip"><span id="inner">Inner</span></div>
  </div>`);
  const copy = root.querySelector('#copy');
  const icon = copy.querySelector('svg');
  const over = (target, init = {}) => target.dispatchEvent(dom.event('pointerover', { bubbles: true, pointerType: 'mouse', ...init }));
  const out = (target, relatedTarget = null) => target.dispatchEvent(dom.event('pointerout', { bubbles: true, relatedTarget }));
  const tip = () => document.getElementById('huiTooltip');

  over(icon);
  assert.strictEqual(tip(), null, 'nothing is shown before the delay');
  dom.advance(399);
  assert.strictEqual(tip(), null);
  dom.advance(1);
  assert.ok(tip(), 'shows after 400ms hover');
  assert.strictEqual(tip().getAttribute('role'), 'tooltip');
  assert.ok(!tip().hidden);
  assert.ok(tip().classList.contains('is-visible'));
  assert.strictEqual(tip().textContent, 'Copy link');
  assert.strictEqual(HuiTooltip.current(), copy);
  assert.strictEqual(copy.getAttribute('title'), null, 'the native title is parked so the browser bubble does not appear');
  assert.strictEqual(copy.getAttribute('data-hui-title'), 'Copy link');
  assert.strictEqual(copy.getAttribute('aria-describedby'), 'hint huiTooltip', 'existing descriptions are kept');
  assert.strictEqual(tip().dataset.placement, 'top');

  out(icon, copy);
  assert.strictEqual(HuiTooltip.current(), copy, 'moving within the element keeps the tooltip');
  copy.setAttribute('title', "Copied");
  await dom.settle();
  assert.strictEqual(tip().textContent, "Copied", 'title rewrites while shown update the bubble');
  assert.strictEqual(copy.getAttribute('title'), null);

  out(copy, root);
  assert.strictEqual(HuiTooltip.current(), null);
  assert.ok(tip().hidden);
  assert.strictEqual(copy.getAttribute('title'), "Copied", 'title is restored on leave');
  assert.strictEqual(copy.getAttribute('data-hui-title'), null);
  assert.strictEqual(copy.getAttribute('aria-describedby'), 'hint');

  over(copy);
  out(copy, root);
  dom.advance(500);
  assert.ok(tip().hidden, 'leaving before the delay cancels it');

  for (const id of ['blank', 'raw', 'off']) {
    over(root.querySelector('#' + id));
    dom.advance(500);
    assert.ok(tip().hidden, `#${id} gets no Harness tooltip`);
  }
  assert.strictEqual(root.querySelector('#raw').getAttribute('title'), 'Browser tooltip', '[data-native] keeps its native title');

  over(copy, { pointerType: 'touch' });
  dom.advance(500);
  assert.ok(tip().hidden, 'touch pointers are ignored');

  over(root.querySelector('#inner'));
  dom.advance(400);
  assert.strictEqual(tip().textContent, 'Outer tooltip', 'the nearest titled ancestor is used');
  document.dispatchEvent(dom.event('keydown', { key: 'Escape', bubbles: true }));
  assert.ok(tip().hidden, 'Escape hides');
  assert.strictEqual(root.querySelector('#inner').parentNode.getAttribute('title'), 'Outer tooltip');

  copy.focus();
  dom.advance(0);
  assert.strictEqual(HuiTooltip.current(), copy, 'keyboard focus shows immediately');
  root.querySelector('#blank').focus();
  assert.strictEqual(HuiTooltip.current(), null, 'blur hides');
  assert.strictEqual(copy.getAttribute('title'), "Copied");

  over(copy);
  dom.advance(400);
  document.dispatchEvent(dom.event('pointerdown', { bubbles: true }));
  assert.ok(tip().hidden, 'pressing anywhere hides');

  over(copy);
  dom.advance(400);
  window.dispatchEvent(dom.event('scroll'));
  assert.ok(tip().hidden, 'scrolling hides');

  over(copy);
  dom.advance(400);
  copy.remove();
  await dom.settle();
  assert.strictEqual(HuiTooltip.current(), null, 'removing the element hides its tooltip');
  assert.ok(tip().hidden);
  assert.strictEqual(copy.getAttribute('title'), "Copied", 'and leaves the title intact for re-insertion');

  console.log('hui tooltip ok');
})().catch(err => { console.error(err); process.exit(1); });
