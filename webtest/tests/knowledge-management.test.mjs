import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

const DEFAULT_TYPES = [
  {
    type: 'obsidian',
    name: "Obsidian Local Vault",
    description: "Read-only search of Obsidian Vault folders, full-text notes and tags via Local REST API plugin",
    supportsSubSources: true,
    defaultAuthType: 'bearer',
    fields: [
      { key: 'endpoint', label: "Local REST API URL", kind: 'url', required: true },
      { key: 'token', label: 'API Key', kind: 'secret', required: true, secret: true },
      { key: 'tlsInsecureSkipVerify', label: "Trust local self-signed TLS (true/false)", kind: 'text', required: false },
    ],
  },
  {
    type: 'notion',
    name: "Notion Knowledge Base",
    description: "Read-only search of authorized Notion pages, databases and block content via Internal Integration Token",
    supportsSubSources: true,
    defaultAuthType: 'bearer',
    fields: [
      { key: 'endpoint', label: "Notion API URL (Optional)", kind: 'url', required: false },
      { key: 'token', label: 'Integration Token', kind: 'secret', required: true, secret: true },
    ],
  },
  {
    type: 'siyuan',
    name: "SiYuan Note",
    description: "Read-only search of local or LAN SiYuan notebooks, blocks and Markdown via kernel API (:6806)",
    supportsSubSources: true,
    defaultAuthType: 'api_key',
    fields: [
      { key: 'endpoint', label: "SiYuan Service URL", kind: 'url', required: true },
      { key: 'token', label: 'API Token', kind: 'secret', required: true, secret: true },
    ],
  },
  {
    type: 'feishu',
    name: "Feishu Wiki / Docs",
    description: "Read-only access to authorized Feishu Wiki spaces and Docx via self-built app with auto-renewed token",
    supportsSubSources: true,
    defaultAuthType: 'headers',
    fields: [
      { key: 'endpoint', label: "Feishu Open API URL (Optional)", kind: 'url', required: false },
      { key: 'appId', label: 'App ID', kind: 'text', required: true },
      { key: 'token', label: 'App Secret', kind: 'secret', required: true, secret: true },
    ],
  },
  {
    type: 'weknora',
    name: "WeKnora Knowledge Base",
    description: "Connect a personal or team WeKnora instance through its read-only REST API (lists knowledge bases, hybrid search and chunk reading)",
    supportsSubSources: true,
    defaultAuthType: 'api_key',
    fields: [
      { key: 'endpoint', label: "WeKnora URL", kind: 'url', required: true },
      { key: 'token', label: 'API Key', kind: 'secret', required: true, secret: true },
    ],
  },
  {
    type: 'mcp',
    name: "Generic knowledge MCP (Streamable HTTP)",
    description: 'Connect any read-only knowledge base service implementing the Streamable HTTP MCP protocol',
    supportsSubSources: true,
    defaultAuthType: 'bearer',
    fields: [
      { key: 'endpoint', label: "MCP server URL", kind: 'url', required: true },
      { key: 'token', label: "Bearer Token (optional)", kind: 'secret', required: false, secret: true },
      { key: 'headers', label: "Auth headers (optional)", kind: 'kv', required: false, secret: true },
    ],
  },
];

async function openKnowledge(t, routes) {
  const app = await loadApp({ routes });
  t.after(app.close);
  app.evaluate('window.__kbToasts = []; toast = (m, k) => window.__kbToasts.push({ m, k });');
  app.evaluate("switchView('knowledge')");
  await settle(10);
  return app;
}

const callsTo = (app, method, fragment) => app.router.calls
  .filter((call) => call.method === method && `${call.path}${call.search}`.includes(fragment));
const lastCall = (app, method, fragment) => callsTo(app, method, fragment).at(-1);
const normalizeRealm = (v) => structuredClone(v);

test('My knowledge page displays empty state and registered connector type cards', async (t) => {
  const app = await openKnowledge(t, [
    { method: 'GET', path: '/api/knowledge/connector-types', body: DEFAULT_TYPES },
    { method: 'GET', path: '/api/knowledge/connectors', body: [] },
  ]);

  const { document } = app.window;
  assert.equal(document.querySelector('#knowledgeView .kb-head h1').textContent.trim(), "My knowledge");
  assert.ok(lastCall(app, 'GET', '/api/knowledge/connector-types'));
  assert.ok(lastCall(app, 'GET', '/api/knowledge/connectors'));

  const typeCards = [...document.querySelectorAll('#knowledgeRoot .kb-type-card')];
  assert.equal(typeCards.length, 6);
  assert.ok(typeCards.some((el) => el.textContent.includes("Obsidian Local Vault")));
  assert.ok(typeCards.some((el) => el.textContent.includes("Notion Knowledge Base")));
  assert.ok(typeCards.some((el) => el.textContent.includes("SiYuan Note")));
  assert.ok(typeCards.some((el) => el.textContent.includes("Feishu Wiki / Docs")));
  assert.ok(typeCards.some((el) => el.textContent.includes("WeKnora Knowledge Base")));
  assert.ok(typeCards.some((el) => el.textContent.includes("Generic knowledge MCP")));
});

test('extensible dynamic form: third-party plugin type feishu_wiki can be tested and created without frontend changes', async (t) => {
  const customTypes = [
    ...DEFAULT_TYPES,
    {
      type: 'feishu_wiki',
      name: 'Feishu Knowledge Base (Read-only)',
      description: 'Connect personal visible Feishu wiki spaces via OpenAPI',
      supportsSubSources: true,
      defaultAuthType: 'oauth',
      fields: [
        { key: 'endpoint', label: 'Feishu Gateway URL', kind: 'url', required: true },
        { key: 'space_id', label: 'Wiki Space ID', kind: 'text', required: true },
        { key: 'token', label: 'App Token', kind: 'secret', required: true, secret: true },
      ],
    },
  ];
  const saved = [];
  const app = await openKnowledge(t, [
    { method: 'GET', path: '/api/knowledge/connector-types', body: customTypes },
    { method: 'GET', path: '/api/knowledge/connectors', body: () => saved },
    {
      method: 'POST',
      path: '/api/knowledge/connectors/check',
      body: { ok: true, latencyMs: 14, tools: ['search_knowledge', 'read_document'], sources: [{ id: 'sp-1', name: 'R&D Handbook' }] },
    },
    {
      method: 'POST',
      path: '/api/knowledge/connectors',
      status: 201,
      body: (call) => {
        const body = call.body;
        const created = {
          id: 'conn-feishu-1',
          ownerUserId: 1,
          name: body.name,
          type: body.type,
          endpoint: body.endpoint,
          config: body.config,
          secretConfigured: true,
          enabled: body.enabled !== false,
        };
        saved.push(created);
        return created;
      },
    },
  ]);

  const { document, Event } = app.window;
  document.querySelector('#kbAddConnectorBtn').click();
  await settle(5);

  const typeSelect = document.querySelector('#kbConnType');
  typeSelect.value = 'feishu_wiki';
  typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(2);

  assert.ok(document.querySelector('#kbField-space_id'), 'dynamically renders custom field space_id');
  document.querySelector('#kbConnName').value = 'My Feishu Space';
  document.querySelector('#kbField-endpoint').value = 'https://feishu.example.com';
  document.querySelector('#kbField-space_id').value = 'space-9527';
  document.querySelector('#kbField-token').value = 'secret-feishu-tok';

  document.querySelector('#kbConnDrawerCheckBtn').click();
  await settle(8);
  const checkCall = lastCall(app, 'POST', '/api/knowledge/connectors/check');
  assert.ok(checkCall);
  assert.equal(checkCall.body.type, 'feishu_wiki');
  assert.equal(checkCall.body.config.extra.space_id, 'space-9527');
  assert.equal(checkCall.body.secret.token, 'secret-feishu-tok');
  assert.ok(document.querySelector('#kbConnDrawerFeedback').textContent.includes("Connected"));

  document.querySelector('#kbConnDrawerSaveBtn').click();
  await settle(10);

  const createCall = lastCall(app, 'POST', '/api/knowledge/connectors');
  assert.ok(createCall);
  assert.equal(createCall.body.type, 'feishu_wiki');
  assert.equal(createCall.body.endpoint, 'https://feishu.example.com');
  assert.equal(createCall.body.config.extra.space_id, 'space-9527');
  assert.equal(createCall.body.secret.token, 'secret-feishu-tok');

  assert.ok(document.querySelector('[data-connector-id="conn-feishu-1"]'));
  assert.ok(document.querySelector('#knowledgeRoot').textContent.includes('My Feishu Space'));
  assert.ok(document.querySelector('#knowledgeRoot').textContent.includes('space-9527'));
});

test('connector list, keeping existing secret on edit, toggle, test, view sub-sources, and delete', async (t) => {
  let connectors = [
    {
      id: 'mcp-1',
      ownerUserId: 1,
      name: 'Personal R&D KB',
      type: 'mcp',
      endpoint: 'https://kb.example.com/mcp',
      config: { timeoutSec: 30 },
      secretConfigured: true,
      enabled: true,
    },
  ];
  const app = await openKnowledge(t, [
    { method: 'GET', path: '/api/knowledge/connector-types', body: DEFAULT_TYPES },
    { method: 'GET', path: '/api/knowledge/connectors', body: () => connectors },
    {
      method: 'PUT',
      path: '/api/knowledge/connectors/mcp-1',
      body: (call) => {
        const b = call.body;
        connectors = connectors.map((c) => (c.id === 'mcp-1' ? { ...c, name: b.name ?? c.name, enabled: b.enabled ?? c.enabled, config: b.config ?? c.config } : c));
        return connectors[0];
      },
    },
    {
      method: 'POST',
      path: '/api/knowledge/connectors/mcp-1/check',
      body: { ok: true, latencyMs: 11, tools: ['kb_search', 'kb_fetch'] },
    },
    {
      method: 'GET',
      path: '/api/knowledge/connectors/mcp-1/sources',
      body: [{ id: 'arch', name: 'System Architecture', docCount: 12 }, { id: 'faq', name: 'Troubleshooting Guide', docCount: 5 }],
    },
    {
      method: 'DELETE',
      path: '/api/knowledge/connectors/mcp-1',
      body: () => {
        connectors = [];
        return { ok: true };
      },
    },
  ]);

  const { document } = app.window;
  assert.ok(document.querySelector('[data-connector-id="mcp-1"]').textContent.includes("Secret stored encrypted"));

  // Leave secret blank when editing name; must not send empty token or clearSecret: true
  document.querySelector('[data-kb-edit="mcp-1"]').click();
  await settle(4);
  document.querySelector('#kbConnName').value = 'Personal R&D KB v2';
  document.querySelector('#kbConnDrawerSaveBtn').click();
  await settle(8);

  const putEdit = lastCall(app, 'PUT', '/api/knowledge/connectors/mcp-1');
  assert.equal(putEdit.body.name, 'Personal R&D KB v2');
  assert.equal(putEdit.body.clearSecret, undefined);
  assert.equal(putEdit.body.secret, undefined);

  // Disable connector
  document.querySelector('[data-kb-toggle="mcp-1"]').click();
  await settle(8);
  assert.equal(lastCall(app, 'PUT', '/api/knowledge/connectors/mcp-1').body.enabled, false);

  // Test connection and view sub-sources
  document.querySelector('[data-kb-check="mcp-1"]').click();
  await settle(8);
  assert.ok(document.querySelector('[data-connector-id="mcp-1"]').textContent.includes('kb_search'));

  document.querySelector('[data-kb-sources="mcp-1"]').click();
  await settle(8);
  assert.ok(document.querySelector('[data-connector-id="mcp-1"]').textContent.includes('System Architecture'));
  assert.ok(document.querySelector('[data-connector-id="mcp-1"]').textContent.includes('12 docs'));

  // Two-step inline delete
  document.querySelector('[data-kb-delete="mcp-1"]').click();
  await settle(4);
  document.querySelector('[data-kb-confirm-delete="mcp-1"]').click();
  await settle(10);
  assert.ok(lastCall(app, 'DELETE', '/api/knowledge/connectors/mcp-1'));
  assert.equal(document.querySelector('[data-connector-id="mcp-1"]'), null);
});

test('editKnowledgeRefs supports legacy mcpServerId and saves connectorId and allowlist', async (t) => {
  const app = await loadApp({
    routes: [
      {
        method: 'GET',
        path: /^\/api\/knowledge\/reference-options/,
        body: [
          { id: 'conn-wk', name: 'My WeKnora', type: 'weknora', typeName: "WeKnora Knowledge Base", scoped: true },
        ],
      },
      {
        method: 'GET',
        path: '/api/knowledge/connectors/conn-wk/sources',
        body: [
          { id: 'kb-a', name: '[R&D] API Spec' },
          { id: 'kb-b', name: 'Old Draft' },
        ],
      },
      { method: 'POST', path: /^\/api\/knowledge\/reference-check/, body: { ok: true } },
    ],
  });
  t.after(app.close);

  const { window } = app;
  const { document, Event } = window;
  let savedRefs = null;
  const done = window.editKnowledgeRefs('project-1', [{ mcpServerId: 'conn-wk', mode: 'all' }], (next) => {
    savedRefs = next;
  });
  await settle(12);

  const dialog = document.querySelector('dialog.knowledge-ref-dialog');
  assert.ok(dialog);
  const serviceCheckbox = dialog.querySelector('.kr-service-head input[type="checkbox"]');
  assert.equal(serviceCheckbox.checked, true, 'preserves checked state for legacy mcpServerId');

  const modeSelect = dialog.querySelector('select.kr-control');
  modeSelect.value = 'allowlist';
  modeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(12);

  const rows = [...dialog.querySelectorAll('.kr-source-row input[type="checkbox"]')];
  assert.equal(rows.length, 2);
  rows[0].checked = true;
  rows[0].dispatchEvent(new Event('change', { bubbles: true }));
  await settle(4);

  dialog.querySelector('.knowledge-ref-footer .button.primary').click();
  await settle(12);
  await done;

  assert.deepEqual(normalizeRealm(savedRefs), [{ connectorId: 'conn-wk', mode: 'allowlist', sources: ['kb-a'] }]);
  const checkCall = lastCall(app, 'POST', '/api/knowledge/reference-check');
  assert.deepEqual(normalizeRealm(checkCall.body.knowledgeRefs), normalizeRealm(savedRefs));
});

test('manual LOOP run modal supports overriding personal knowledge bases and resets on reopen', async (t) => {
  const app = await loadApp({
    routes: [
      {
        method: 'GET',
        path: /^\/api\/knowledge\/reference-options/,
        body: [{ id: 'conn-1', name: 'Personal Repo', type: 'mcp', typeName: "Generic knowledge MCP", scoped: false }],
      },
      { method: 'POST', path: /^\/api\/knowledge\/reference-check/, body: { ok: true } },
      { method: 'POST', path: '/api/runs', status: 201, body: (call) => ({ id: 'run-new', status: 'running', executionContext: { knowledgeRefs: call.body.knowledgeRefs } }) },
      { method: 'GET', path: '/api/runs/run-new', body: { id: 'run-new', status: 'succeeded', nodes: {} } },
    ],
  });
  t.after(app.close);

  const { window } = app;
  const { document } = window;

  window.openRunModal('flow-1');
  await settle(4);
  assert.equal(document.querySelector('#runKnowledgeRefsSummary').textContent, "Defaults to each step or role");

  document.querySelector('#runKnowledgeRefsBtn').click();
  await settle(10);
  const dialog = document.querySelector('dialog.knowledge-ref-dialog');
  dialog.querySelector('.kr-service-head input[type="checkbox"]').click();
  dialog.querySelector('.knowledge-ref-footer .button.primary').click();
  await settle(10);

  assert.equal(document.querySelector('#runKnowledgeRefsSummary').textContent, 'Override for this run: 1 connector selected');
  assert.equal(document.querySelector('#runKnowledgeRefsResetBtn').hidden, false);

  document.querySelector('#runInput').value = 'Check the docs';
  document.querySelector('#confirmRun').click();
  await settle(12);

  const runCall = lastCall(app, 'POST', '/api/runs');
  assert.deepEqual(normalizeRealm(runCall.body.knowledgeRefs), [{ connectorId: 'conn-1', mode: 'all', sources: [] }]);

  // Reopening the modal restores defaults without carrying over the last override
  window.openRunModal('flow-1');
  await settle(4);
  assert.equal(document.querySelector('#runKnowledgeRefsSummary').textContent, "Defaults to each step or role");
  assert.equal(document.querySelector('#runKnowledgeRefsResetBtn').hidden, true);
});

test('frontend hides OAuth entry and four primary native connector cards prefill native types and fields and save', async t => {
  const savedConnectors = [];
  const savedPayloads = [];

  const app = await loadApp({
    routes: [
      { method: 'GET', path: '/api/knowledge/connector-types', body: DEFAULT_TYPES },
      {
        method: 'GET',
        path: '/api/knowledge/connectors',
        body: () => savedConnectors,
      },
      {
        method: 'POST',
        path: '/api/knowledge/connectors',
        status: 201,
        body: call => {
          const body = call.body;
          savedPayloads.push(body);
          const created = {
            id: `conn-${body.type}-${savedConnectors.length + 1}`,
            name: body.name,
            type: body.type,
            endpoint: body.endpoint,
            enabled: body.enabled !== false,
            secretConfigured: Boolean(body.secret),
            config: body.config || {},
          };
          savedConnectors.push(created);
          return created;
        },
      },
    ],
  });
  t.after(app.close);

  const { window } = app;
  const { document } = window;

  app.evaluate('window.__kbToasts = []; toast = (m, k) => window.__kbToasts.push({ m, k });');
  app.evaluate("switchView('knowledge')");
  await settle(10);

  // 1. Does not request /api/knowledge/oauth/presets, and no OAuth one-click button appears on the page
  assert.equal(callsTo(app, 'GET', '/api/knowledge/oauth/presets').length, 0);
  assert.equal(document.querySelector('[data-kb-vendor-auth]'), null);

  // 2. Renders the four primary native personal knowledge base cards
  for (const key of ['obsidian', 'notion', 'feishu', 'weknora']) {
    const card = document.querySelector(`.kb-vendor-card[data-vendor-key="${key}"]`);
    assert.ok(card, `should render ${key} template card`);
    assert.equal(card.getAttribute('data-vendor-state'), 'unconfigured');
  }

  // 3. Click Obsidian Quick Setup, verify native obsidian type and endpoint + local TLS fields are prefilled
  document.querySelector('[data-kb-vendor-setup="obsidian"]').click();
  await settle(6);

  const drawer = document.querySelector('#kbConnDrawer');
  assert.equal(drawer.querySelector('#kbOAuthCard'), null, 'frontend should completely hide OAuth card');
  assert.equal(drawer.querySelector('#kbConnType').value, 'obsidian');
  assert.equal(drawer.querySelector('#kbField-endpoint').value, 'https://127.0.0.1:27124');
  assert.equal(drawer.querySelector('#kbField-tlsInsecureSkipVerify').value, 'true');

  drawer.querySelector('#kbField-token').value = 'obs-test-000';
  drawer.querySelector('#kbConnDrawerSaveBtn').click();
  await settle(12);

  const obsPayload = savedPayloads.at(-1);
  assert.equal(obsPayload.type, 'obsidian');
  assert.equal(obsPayload.endpoint, 'https://127.0.0.1:27124');
  assert.equal(obsPayload.config.extra.tlsInsecureSkipVerify, 'true');
  assert.equal(obsPayload.secret.token, 'obs-test-000');
  assert.equal(obsPayload.config.extra.oauthMode, undefined);

  const updatedObsCard = document.querySelector('.kb-vendor-card[data-vendor-key="obsidian"]');
  assert.equal(updatedObsCard.getAttribute('data-vendor-state'), 'configured');
  assert.equal(updatedObsCard.classList.contains('is-authorized'), true);

  // 4. Click Feishu Quick Setup, verify native feishu type and appId + App Secret fields render
  document.querySelector('[data-kb-vendor-setup="feishu"]').click();
  await settle(6);

  assert.equal(drawer.querySelector('#kbConnType').value, 'feishu');
  assert.equal(drawer.querySelector('#kbField-endpoint').value, 'https://open.feishu.cn');
  assert.ok(drawer.querySelector('#kbField-appId'), 'Feishu drawer should render App ID input');
  assert.ok(drawer.querySelector('#kbField-token'), 'Feishu drawer should render App Secret input');

  drawer.querySelector('#kbField-appId').value = 'cli_a5829100';
  drawer.querySelector('#kbField-token').value = 'feishu-test-000';
  drawer.querySelector('#kbConnDrawerSaveBtn').click();
  await settle(12);

  const feishuPayload = savedPayloads.at(-1);
  assert.equal(feishuPayload.type, 'feishu');
  assert.equal(feishuPayload.endpoint, 'https://open.feishu.cn');
  assert.equal(feishuPayload.config.extra.appId, 'cli_a5829100');
  assert.equal(feishuPayload.secret.token, 'feishu-test-000');

  const updatedFeishuCard = document.querySelector('.kb-vendor-card[data-vendor-key="feishu"]');
  assert.equal(updatedFeishuCard.getAttribute('data-vendor-state'), 'configured');
  assert.equal(document.querySelector('[data-kb-authorize]'), null);

  // 5. Click WeKnora Quick Setup, verify native weknora type is selected and saved
  document.querySelector('[data-kb-vendor-setup="weknora"]').click();
  await settle(6);

  assert.equal(drawer.querySelector('#kbConnType').value, 'weknora');
  assert.equal(drawer.querySelector('#kbField-endpoint').value, 'https://weknora.example.com');
  assert.ok(drawer.querySelector('#kbField-token'), 'WeKnora drawer should render API Key input');

  drawer.querySelector('#kbField-token').value = 'wk-api-key-789';
  drawer.querySelector('#kbConnDrawerSaveBtn').click();
  await settle(12);

  const wkPayload = savedPayloads.at(-1);
  assert.equal(wkPayload.type, 'weknora');
  assert.equal(wkPayload.endpoint, 'https://weknora.example.com');
  assert.equal(wkPayload.secret.token, 'wk-api-key-789');

  const updatedWkCard = document.querySelector('.kb-vendor-card[data-vendor-key="weknora"]');
  assert.equal(updatedWkCard.getAttribute('data-vendor-state'), 'configured');
});

test('knowledge center renders connector and document usage counts, caller events, and supports reset', async (t) => {
  const jumpedRuns = [];
  const { document, window } = await openKnowledge(t, [
    { method: 'GET', path: '/api/knowledge/connector-types', body: DEFAULT_TYPES },
    {
      method: 'GET',
      path: '/api/knowledge/connectors',
      body: [{
        id: 'kb_1',
        name: 'R&D Docs',
        type: 'weknora',
        endpoint: 'https://weknora.example.com',
        enabled: true,
        secretConfigured: true,
      }],
    },
    {
      method: 'GET',
      path: '/api/knowledge/usage',
      body: {
        totalCalls: 5,
        totalDocumentCalls: 3,
        totalCitedCount: 2,
        connectors: [{ connectorId: 'kb_1', connectorName: 'R&D Docs', callCount: 5 }],
        documents: [{
          connectorId: 'kb_1',
          connectorName: 'R&D Docs',
          sourceName: 'Backend Specs',
          documentId: 'doc-1',
          title: 'Go Service Guidelines',
          searchHitCount: 2,
          readCount: 1,
          citedCount: 2,
          callCount: 3,
          topCallers: [{
            kind: 'sop',
            label: 'Delivery LOOP',
            subLabel: 'Backend Architect · Implementation',
            callCount: 2,
            runId: 'run-42',
            nodeId: 'node-dev',
          }],
        }],
      },
    },
    {
      method: 'GET',
      path: '/api/knowledge/usage/events',
      body: {
        total: 1,
        hasMore: false,
        items: [{
          id: 101,
          readId: 'read-1',
          connectorId: 'kb_1',
          connectorName: 'R&D Docs',
          sourceName: 'Backend Specs',
          documentId: 'doc-1',
          title: 'Go Service Guidelines',
          action: 'read',
          query: 'guidelines',
          cited: true,
          calledAt: '2026-11-25T10:30:00Z',
          caller: {
            kind: 'sop',
            workflowName: 'Delivery LOOP',
            agentName: 'Backend Architect',
            nodeName: 'Implementation',
            runId: 'run-42',
            nodeId: 'node-dev',
          },
        }],
      },
    },
    { method: 'DELETE', path: '/api/knowledge/usage', body: { ok: true } },
  ]);

  window.openRunFromId = (runId) => jumpedRuns.push(runId);

  const badge = document.querySelector('[data-kb-conn-calls="kb_1"]');
  assert.ok(badge, 'should display connector call count badge');
  assert.match(badge.textContent, /5 calls/);

  const usageSection = document.querySelector('[data-kb-usage-section]');
  assert.ok(usageSection, 'should display knowledge base and document call stats section');
  assert.match(usageSection.textContent, /Go Service Guidelines/);
  assert.match(usageSection.textContent, /5 calls in total/);
  assert.match(usageSection.textContent, /cited 2 times/);
  assert.match(usageSection.textContent, /Delivery LOOP/);

  // Switch to caller history tab and verify SOP caller row + jump link.
  document.querySelector('[data-kb-usage-tab="events"]').click();
  await settle(10);
  const eventsTable = document.querySelector('[data-kb-usage-events-table]');
  assert.ok(eventsTable, 'switching to call details tab should display usage events table');
  assert.match(eventsTable.textContent, /Delivery LOOP/);
  assert.match(eventsTable.textContent, /Backend Architect · Implementation/);
  assert.match(eventsTable.textContent, /Document reads/);
  assert.match(eventsTable.textContent, /Cited/);

  eventsTable.querySelector('[data-kb-jump-caller]').click();
  assert.deepEqual(jumpedRuns, ['run-42']);

  document.querySelector('[data-kb-reset-usage]').click();
  await settle(8);
  assert.equal(document.querySelector('[data-kb-usage-section]'), null);
});

