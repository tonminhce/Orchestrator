import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

// Issue #10: relative links in a SkillHub package open the package file instead
// of resolving to the platform origin (404), and an installed SkillHub skill is
// read-only apart from sharing.
const skillMd = [
  '# Coding Pro',
  '- [Implementation and contract](references/implementation.md)',
  '- [Debugging](./references/debugging.md#steps)',
  '- [Probe](<scripts/project_probe.py>)',
  '- [Outside package](../outside.md)',
  '- [Missing](references/missing.md)',
  '- [Docs](https://example.com/docs)',
  '',
  '```md',
  '[Link inside code block](references/implementation.md)',
  '```',
].join('\n');

test('SkillHub package docs link to files inside the package', async (t) => {
  const app = await loadApp({
    routes: [
      { path: /^\/api\/skillhub\/skills\/dev-god\?/, body: { skill: { name: 'Coding Pro.Skill', slug: 'dev-god', namespace: 'ake' }, latestVersion: { version: '1.2.4' } } },
      { path: /^\/api\/skillhub\/skills\/dev-god\/versions/, body: { versions: [{ version: '1.2.4' }] } },
      { path: /^\/api\/skillhub\/skills\/dev-god\/evaluation/, body: {} },
      { path: /^\/api\/skillhub\/skills\/dev-god\/files/, body: { files: [
        { path: 'SKILL.md', size: 300 }, { path: 'references/implementation.md', size: 40 },
        { path: 'references/debugging.md', size: 40 }, { path: 'scripts/project_probe.py', size: 40 },
      ] } },
      { path: /^\/api\/skillhub\/skills\/dev-god\/file\?/, body: call => {
        const path = new URLSearchParams(call.search).get('path');
        if (path === 'SKILL.md') return { path, previewable: true, content: skillMd };
        if (path === 'references/implementation.md') return { path, previewable: true, content: '# Implementation\n[Back to debugging](debugging.md)\n[Back to home](../SKILL.md)' };
        return { path, previewable: true, content: 'print(1)\n' };
      } },
    ],
  });
  t.after(app.close);

  const rewritten = app.evaluate(`skillhubPackageMarkdown(${JSON.stringify(skillMd)},'SKILL.md')`);
  assert.match(rewritten, /\(#skillhub-file=references%2Fimplementation\.md\)/);
  assert.match(rewritten, /\(#skillhub-file=references%2Fdebugging\.md\)/);
  assert.match(rewritten, /\(<#skillhub-file=scripts%2Fproject_probe\.py>\)/);
  assert.match(rewritten, /\(#skillhub-file=\)/, 'a link out of the package keeps an empty path');
  assert.match(rewritten, /\(https:\/\/example\.com\/docs\)/, 'external links are untouched');
  assert.match(rewritten, /\[Link inside code block\]\(references\/implementation\.md\)/, 'code blocks are untouched');
  assert.equal(app.evaluate(`skillhubResolvePackagePath('references','../scripts/a.py')`), 'scripts/a.py');

  await app.evaluate(`openSkillhubDrawer({slug:'dev-god',namespace:'ake',name:'Coding Pro.Skill'})`);
  await settle(12);
  const drawer = app.document.querySelector('#skillhubDrawer');
  const link = [...drawer.querySelectorAll('.skillhub-md a')].find(a => a.textContent === 'Implementation and contract');
  assert.ok(link, 'the overview renders SKILL.md links');
  assert.doesNotMatch(link.getAttribute('href'), /\/references\/implementation\.md$/, 'no longer points at the platform root');
  link.click();
  await settle(8);
  assert.equal(app.evaluate('state.skillhubDrawer.tab'), 'files');
  assert.equal(app.evaluate('state.skillhubDrawer.filePath'), 'references/implementation.md');
  assert.match(drawer.textContent, /Implementation/);

  // A link inside a nested doc resolves against that doc's folder.
  const nested = [...drawer.querySelectorAll('.skillhub-md a')].find(a => a.textContent === 'Back to debugging');
  nested.click();
  await settle(8);
  assert.equal(app.evaluate('state.skillhubDrawer.filePath'), 'references/debugging.md');

  // Missing and out-of-package targets explain themselves instead of navigating.
  const toasts = [];
  app.evaluate(`window.__toast=toast;toast=(m)=>{window.__toasts=(window.__toasts||[]).concat(m)}`);
  app.evaluate(`state.skillhubDrawer.tab='overview';renderSkillhubDrawer()`);
  for (const label of ['Missing', 'Outside package']) {
    [...drawer.querySelectorAll('.skillhub-md a')].find(a => a.textContent === label).click();
  }
  toasts.push(...app.evaluate('window.__toasts||[]'));
  assert.match(toasts[0], /references\/missing\.md is not in this skill package/);
  assert.match(toasts[1], /outside the skill package/);
  assert.equal(app.evaluate('state.skillhubDrawer.tab'), 'overview');
});

test('an installed SkillHub skill has no Save changes and keeps its name and description', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  app.evaluate(`
    state.data.skills.push({id:'dev-god',name:'Coding Pro',description:'From market',projectId:'project-1',files:[],
      source:{provider:'skillhub',namespace:'ake',slug:'dev-god',version:'1.2.4'}});
    state.assetType='skills';state.skillScope='project';state.selectedAsset='dev-god';renderAssets();
  `);
  await settle(4);
  const form = app.document.querySelector('#assetForm');
  const head = app.document.querySelector('#assetDetailHead');
  assert.ok(form, 'the detail form renders');
  assert.equal(app.document.querySelector('[data-asset-save]'), null, 'no Save changes in the header');
  assert.doesNotMatch(form.textContent, /Save changes/, 'no Save changes in the footer');
  assert.match(head.textContent, /From SkillHub · Read-only/);
  assert.equal(form.elements.name.readOnly, true);
  assert.equal(form.elements.description.readOnly, true);
  assert.ok(head.querySelector('[data-asset-share]'), 'sharing is still available');
  app.evaluate(`window.__toasts=[]; toast=(m)=>{window.__toasts.push(m)}`);
  form.dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle(2);
  assert.equal(app.router.calls.some(c => c.method === 'PUT' && c.path === '/api/skills'), false, 'saving is blocked');
  assert.match(app.evaluate(`(window.__toasts||[]).at(-1)||''`), /Skills from SkillHub are read-only/);

  // A skill made in this project still saves.
  app.evaluate(`state.data.skills.push({id:'own',name:'Custom',projectId:'project-1',files:[]});state.selectedAsset='own';renderAssets()`);
  await settle(4);
  assert.ok(app.document.querySelector('[data-asset-save]'));
});
