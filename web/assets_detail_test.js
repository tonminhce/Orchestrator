const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// argv[2]: app/assets.js, argv[3]: app.js
const assetsSrc = fs.readFileSync(process.argv[2], 'utf8');
const appSrc = fs.readFileSync(process.argv[3], 'utf8');
function slice(src, from, to) {
  const start = src.indexOf(from);
  assert.ok(start >= 0, `${from} not found`);
  const end = src.indexOf(to, start);
  assert.ok(end > start, `${to} not found after ${from}`);
  return src.slice(start, end);
}

const calls = [];
const ctx = {
  state: {},
  location: { hash: '' },
  history: { state: null, pushState() {}, replaceState() {}, back() {} },
  escapeHTML: v => String(v ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c])),
  lfT: zh => zh,
  huiIcon: name => `<i data-icon="${name}"></i>`,
  catalogOwned: projectId => !!ctx.state.projectFilter && projectId === ctx.state.projectFilter,
  catalogForeign: projectId => !!projectId && projectId !== ctx.state.projectFilter,
  catalogShared: (projectId, shared) => !projectId || (!!shared && projectId !== ctx.state.projectFilter),
  catalogVisible: (projectId, shared) => ctx.catalogOwned(projectId) || ctx.catalogShared(projectId, shared),
  catalogGeneric: () => false,
  workflowDisplayName: workflow => workflow.name || workflow.id,
  runnableWorkflowOptions: () => [],
  renderMarkdown: md => `<p>${md}</p>`,
  lines: v => String(v || '').split('\n').map(x => x.trim()).filter(Boolean),
  toast: msg => calls.push(['toast', msg]),
  api: async (url, opts) => { calls.push(['api', url, opts]); return {}; },
  afConfirm: async () => true,
  activeViewName: () => ctx.state.assetType,
  $: () => null,
  $$: () => [],
  renderWorkflowMeta() {},
  renderProperties() {},
  renderAgentAssetsPanel() {},
};
vm.createContext(ctx);
vm.runInContext(assetsSrc, ctx);
vm.runInContext(slice(appSrc, 'function routePart(', 'function runRouteId('), ctx);
vm.runInContext(slice(appSrc, 'function assetRouteId(', 'async function applyAgentRoute('), ctx);

function reset(type, data) {
  ctx.state = {
    projectFilter: 'p1',
    assetType: type,
    selectedAsset: null,
    assetQuery: '',
    ruleScope: 'project', skillScope: 'project', sandboxScope: 'project',
    data: { projects: [{ id: 'p1', name: "This project" }, { id: 'p2', name: 'Platform shared' }], agents: [], sandboxes: [], workflows: [], rules: [], skills: [], ...data },
  };
}

// ---------- Cards: three share states, no actions on the card ----------
reset('rules', {
  rules: [
    { id: 'core', name: 'Orqestra core rule', description: 'General guidelines', projectId: 'p1', shared: false, priority: 110, global: true, workflowIds: ['a', 'b'] },
    { id: 'go-sql', name: 'Go/SQL', description: '', projectId: 'p1', shared: true, priority: 100 },
    { id: 'tapd', name: 'TAPD sync', description: 'Write-back convention', projectId: 'p2', shared: true, priority: 80 },
  ],
  agents: [{ id: 'clarify', name: "Requirement clarification", rules: ['core'] }],
});
const own = ctx.assetCardHTML(ctx.state.data.rules[0]);
assert.ok(own.includes('class="asset-card" role="link" tabindex="0" data-asset-id="core"'), own);
assert.ok(own.includes('<span class="asset-status "><i></i>Not shared</span>'), own);
assert.ok(own.includes('Edit<i data-icon="chevron-right">'), own);
assert.ok(own.includes('data-icon="gate"'), 'rules use the gate icon');
assert.ok(own.includes('Priority 110') && own.includes('Global · 2 LOOPs') && own.includes('Used by 1 role'), own);
const shared = ctx.assetCardHTML(ctx.state.data.rules[1]);
assert.ok(shared.includes('<span class="asset-status is-on"><i></i>Shared</span>'), shared);
assert.ok(shared.includes("No description") && shared.includes("Not used yet"), shared);
const foreign = ctx.assetCardHTML(ctx.state.data.rules[2]);
assert.ok(foreign.includes('<span class="asset-status is-from"><i></i>From <span data-i18n-skip>Platform shared</span></span>'), foreign);
assert.ok(foreign.includes('View<i data-icon="chevron-right">'), foreign);
for (const html of [own, shared, foreign]) {
  assert.ok(!/<button/.test(html), 'cards carry no buttons');
  assert.ok(!/data-(share|delete)-asset/.test(html), 'share/delete moved off the card');
  assert.ok(!/class="[^"]*\bopen\b/.test(html), 'card classes must not collide with .open menu state');
}
for (const [type, icon] of [['rules', 'gate'], ['skills', 'skills'], ['sandboxes', 'server']]) {
  assert.strictEqual(ctx.assetIconName(type), icon);
}

// ---------- Search filter and scope counts ----------
assert.deepStrictEqual(ctx.assetFilteredItems().map(a => a.id), ['core', 'go-sql']);
ctx.state.assetQuery = 'GO';
assert.deepStrictEqual(ctx.assetFilteredItems().map(a => a.id), ['go-sql']);
ctx.state.assetQuery = 'guidelines';
assert.deepStrictEqual(ctx.assetFilteredItems().map(a => a.id), ['core'], 'description matches');
ctx.state.assetQuery = 'zzz';
assert.strictEqual(ctx.assetFilteredItems().length, 0);
assert.ok(ctx.assetGridEmptyHTML().includes('No rule matches &quot;zzz&quot;'), 'search empty state wins');
ctx.state.assetQuery = '';
assert.ok(ctx.assetGridEmptyHTML().includes("No rules in this project yet") && ctx.assetGridEmptyHTML().includes('data-empty-new'));
ctx.state.ruleScope = 'shared';
assert.deepStrictEqual(ctx.assetFilteredItems().map(a => a.id), ['tapd']);
assert.ok(ctx.assetGridEmptyHTML().includes('No rules shared by other projects yet'));
assert.ok(!ctx.assetGridEmptyHTML().includes('data-empty-new'), 'no create in shared scope');
assert.strictEqual(ctx.assetScopeItems('project').length, 2);
assert.strictEqual(ctx.assetScopeItems('shared').length, 1);
assert.deepStrictEqual({ ...ctx.assetFindVisible('tapd') }.scope, 'shared');
assert.deepStrictEqual({ ...ctx.assetFindVisible('core') }.scope, 'project');
assert.strictEqual(ctx.assetFindVisible('missing'), null);
ctx.state.ruleScope = 'project';

// ---------- Detail head: owned, new, read-only, delete blocked ----------
const buttons = html => (html.match(/data-asset-(back|cancel|share|delete|save)\b/g) || []).map(s => s.replace('data-asset-', ''));
let head = ctx.assetDetailHeadHTML({ id: 'plain', name: 'Plain', projectId: 'p1', shared: false }, {});
assert.deepStrictEqual(buttons(head), ['back', 'share', 'delete', 'save']);
assert.ok(head.includes("Share with other projects") && head.includes("Not shared") && head.includes("Delete rule"));
assert.ok(head.includes('data-asset-dirty hidden'), 'dirty hint hidden until edited');
assert.ok(head.includes('type="submit" form="assetForm"'), 'head save submits the persistent form');
assert.ok(!head.includes('data-asset-delete disabled'), 'unblocked delete stays enabled');
assert.ok(ctx.assetDetailHeadHTML({ id: 'plain', name: 'Plain', projectId: 'p1' }, { dirty: true }).includes('data-asset-dirty >'));

head = ctx.assetDetailHeadHTML({ id: 'go-sql', name: 'Go', projectId: 'p1', shared: true }, {});
assert.ok(head.includes("Unshare") && head.includes('asset-badge is-on">Shared'));
assert.ok(head.includes('data-asset-delete disabled aria-disabled="true"'));
assert.ok(head.includes('A shared rule can&#39;t be deleted. Stop sharing it first'), 'shared reason is written out');

head = ctx.assetDetailHeadHTML(ctx.state.data.rules[0], {});
assert.ok(head.includes('data-asset-delete disabled') && head.includes('This rule is still used by 1 role (Requirement clarification)'), head);

reset('sandboxes', { sandboxes: [{ id: 'generic-docker', name: 'Generic Docker', projectId: 'p1', driver: 'docker' }] });
head = ctx.assetDetailHeadHTML(ctx.state.data.sandboxes[0], {});
assert.ok(head.includes('Built-in sandbox generic-docker cannot be deleted'), 'builtin reason');
assert.ok(ctx.assetOverviewCardHTML(ctx.state.data.sandboxes[0]).includes('<dt>Type</dt><dd>Built-in</dd>'));
assert.ok(ctx.assetCardHTML({ id: 'd', projectId: 'p1', driver: 'docker', dockerfile: { content: 'FROM x\nRUN y\n' } }).includes('Dockerfile · 2 lines'));
assert.ok(ctx.assetCardHTML({ id: 'd', projectId: 'p1', driver: 'docker' }).includes('Docker'));
assert.ok(ctx.assetCardHTML({ id: 'n', projectId: 'p1', driver: 'seatbelt' }).includes("Lightweight system isolation"));
assert.ok(ctx.assetCardHTML({ id: 'l', projectId: 'p1', driver: 'local' }).includes("Lightweight system isolation"), 'an unmigrated local row reads as native');

reset('skills', {});
ctx.state.selectedAsset = '__new__';
head = ctx.assetDetailHeadHTML({ id: '', name: '' }, { creating: true });
assert.deepStrictEqual(buttons(head), ['back', 'cancel', 'save']);
assert.ok(head.includes("New Skill") && head.includes("Create skill") && head.includes('Enter an ID and name, then open Files to upload the local skill.'));
assert.ok(!head.includes('asset-badge'), 'no status badge while creating');

reset('rules', { rules: [{ id: 'tapd', name: 'TAPD', projectId: 'p2', shared: true }] });
head = ctx.assetDetailHeadHTML(ctx.state.data.rules[0], {});
assert.deepStrictEqual(buttons(head), ['back']);
assert.ok(head.includes('From <span data-i18n-skip>Platform shared</span>') && head.includes("Read-only · Ready to use in this project"));

// ---------- Routes ----------
const route = hash => { ctx.location.hash = hash; return ctx.assetRouteId(); };
assert.strictEqual(route('#/rules/a%2Fb'), 'a/b');
assert.strictEqual(route('#/rules'), '');
assert.strictEqual(route('#/agents/x'), '');
assert.strictEqual(route('#/sandboxes/new'), 'new');
assert.strictEqual(ctx.assetViewHash('rules', 'a/b'), '#/rules/a%2Fb');
assert.strictEqual(ctx.assetViewHash('skills', '__new__'), '#/skills/new');
assert.strictEqual(ctx.assetViewHash('skills'), '#/skills');

// ---------- Form fields and save payloads per type ----------
function fakeForm(values) {
  const { contextFiles = {}, ...fields } = values;
  const elements = {};
  for (const [name, value] of Object.entries(fields)) elements[name] = typeof value === 'boolean' ? { checked: value, value: '' } : { value };
  const rows = Object.entries(contextFiles).map(([path, content]) => ({ querySelector: name => ({ value: name === '[data-context-path]' ? path : content }) }));
  return { elements, querySelectorAll: name => name === '[data-context-file]' ? rows : [], querySelector: () => null };
}
function renderedFieldNames(type, asset) {
  const form = { innerHTML: '', elements: { driver: { value: asset.driver || 'docker', form: null } }, querySelectorAll: () => [], querySelector: () => null };
  const saved$ = ctx.$;
  ctx.$ = sel => (sel === '#assetForm' ? form : null);
  ctx.state.selectedAsset = asset.id;
  ctx.renderAssetForm(asset);
  ctx.$ = saved$;
  return [...form.innerHTML.matchAll(/ name="([^"]+)"/g)].map(m => m[1]).sort();
}
async function save(type, existing, values) {
  reset(type, { [type]: [existing] });
  ctx.state.selectedAsset = existing.id;
  calls.length = 0;
  await ctx.saveAsset({ preventDefault() {}, currentTarget: fakeForm(values) });
  const put = calls.find(c => c[0] === 'api');
  assert.ok(put, `${type} save issued no request: ${JSON.stringify(calls)}`);
  assert.strictEqual(put[1], `/api/${type}`);
  return JSON.parse(put[2].body);
}

(async () => {
  const base = { name: 'N', description: 'D' };
  const sandboxFields = [
    'cpuCores', 'dependencyCache', 'description', 'dockerfileContent', 'driver',
    'environment', 'id', 'memoryMiB', 'name', 'privileged', 'readOnlyRootFS', 'storageMiB', 'toolchain',
  ];
  const cases = [
    ['rules', { id: 'r', projectId: 'p1', shared: true, priority: 100, content: 'x' },
      { id: 'r', ...base, priority: '120', content: '# hi', global: false },
      { id: 'r', name: 'N', description: 'D', projectId: 'p1', shared: true, priority: 120, content: '# hi', global: false, workflowIds: [] },
      ['content', 'description', 'global', 'id', 'name', 'priority']],
    ['skills', { id: 's', projectId: 'p1', fileRefs: [{ path: 'SKILL.md', size: 3 }], content: 'c', files: {} },
      { id: 's', ...base },
      { id: 's', name: 'N', description: 'D', projectId: 'p1', shared: false },
      ['description', 'id', 'name']],
    ['sandboxes', { id: 'x', projectId: 'p1', driver: 'docker', dockerfile: { content: 'FROM old' } },
      {
        id: 'x', ...base, driver: 'docker', toolchain: ' Python 3.12 ', environment: '{}',
        dockerfileContent: 'FROM x', contextFiles: { a: 'b' }, readOnlyRootFS: true,
        privileged: true, cpuCores: '1.25', memoryMiB: '1536', storageMiB: '8192',
      },
      {
        id: 'x', ...base, projectId: 'p1', shared: false, driver: 'docker', toolchain: 'Python 3.12',
        environment: {}, dockerfile: { content: 'FROM x', files: { a: 'b' } }, readOnlyRootFS: true,
        privileged: true, cpuMillicores: 1250, memoryMiB: 1536, storageMiB: 8192,
      },
      sandboxFields],
    ['sandboxes', { id: 'n', projectId: 'p1', driver: 'native', toolchain: 'JDK 21' },
      {
        id: 'n', ...base, driver: 'native', toolchain: '', environment: '{"JAVA_HOME":"/opt/jdk"}',
        dockerfileContent: 'FROM x', readOnlyRootFS: true,
        privileged: true, cpuCores: '1.25', memoryMiB: '1536', storageMiB: '8192',
      },
      { id: 'n', name: 'N', description: 'D', projectId: 'p1', shared: false, driver: 'native', toolchain: '', environment: { JAVA_HOME: '/opt/jdk' } },
      sandboxFields],
  ];
  for (const [type, existing, values, body, fields] of cases) {
    assert.deepStrictEqual(await save(type, existing, values), body, `${type} save payload`);
    assert.deepStrictEqual(renderedFieldNames(type, existing), fields, `${type} form fields`);
    assert.ok(calls.some(c => c[0] === 'toast' && c[1] === "Asset changes saved"), `${type} save toast`);
    assert.strictEqual(ctx.state.assetDirty, false, `${type} save clears dirty`);
  }
  reset('rules', { rules: [{ id: 'dup', projectId: 'p1' }] });
  ctx.state.selectedAsset = '__new__';
  calls.length = 0;
  await ctx.saveAsset({ preventDefault() {}, currentTarget: fakeForm({ id: 'dup', name: 'N', description: '' }) });
  assert.ok(calls.some(c => c[0] === 'toast' && /This ID already exists/.test(c[1])), 'duplicate id stays on the create page');
  assert.ok(!calls.some(c => c[0] === 'api'));

  const skill = { id: 'zip-skill', projectId: 'p1' };
  const savedSkill = { ...skill, fileRefs: [{ path: 'SKILL.md', size: 179 }, { path: 'rules/marker.txt', size: 19 }] };
  reset('skills', { skills: [skill] });
  ctx.state.selectedAsset = skill.id;
  Object.assign(ctx, {
    AbortController, Blob, FormData, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: async (url, { body }) => {
      assert.strictEqual(url, '/api/skills/zip-skill/files');
      assert.strictEqual(body.get('files').size, 410, 'request contains one ZIP');
      return { ok: true, json: async () => savedSkill };
    },
  });
  calls.length = 0;
  await ctx.uploadSkillFiles({ files: [{ name: 'skill.zip', size: 410, arrayBuffer: async () => new ArrayBuffer(410) }] });
  assert.strictEqual(ctx.state.data.skills[0], savedSkill);
  assert.match(ctx.state.skillUploadStatus, /Replaced with 2 files · 198 B/);
  assert.ok(calls.some(c => c[0] === 'toast' && c[1] === 'Replaced with 2 files · 198 B'));
  console.log('assets detail ok');
})().catch(err => { console.error(err); process.exit(1); });
