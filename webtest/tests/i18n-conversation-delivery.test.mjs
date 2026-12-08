import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { loadApp } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const squash = s => s.replace(/\s+/g, ' ').trim();

// A requirement handled in the chat workspace: the repo card, the delivery pane
// and the acceptance pane are the three places that speak about the chat flow.
const ISSUE = {
  id: 'conv-1', projectId: 'p1', number: 7, source: 'local', title: 'Negative stock deduction allowed',
  status: 'in_review', conversationSessionId: 'chat-1', assigneeUserId: 7, createdAt: '2026-12-01T02:00:00Z',
};
const BRANCH = {
  repository: 'invkit', webUrl: 'https://github.com/Robert0622/invkit', baseBranch: 'main',
  workBranch: 'feature/conv-1-20261201',
};

async function conversationPanes(lang = 'en') {
  const app = await loadApp({ lang });
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.projects=[{id:'p1',key:'SWP',name:'Sweep',ownerId:7,members:[]}];state.projectFilter='p1';
    state.data.workflows=[];
    state.data.runs=[{id:'run-ws',kind:'workspace',projectId:'p1',executionContext:{issueId:'conv-1',projectId:'p1'},repositories:[${JSON.stringify(BRANCH)}]}];
  `);
  const out = app.evaluate(`(() => {
    const issue=${JSON.stringify(ISSUE)};
    const data={run:state.data.runs[0],requirement:{conversation:{sessionId:'chat-1',available:true,branches:[${JSON.stringify(BRANCH)}]}}};
    return {
      delivery: conversationDeliveryHTML(issue,data),
      pane: deliveryPane(issue,data),
      accept: acceptancePane(issue,data),
      stage: conversationIssueStage(issue),
    };
  })()`);
  return { app, out };
}

test('English chat-workspace delivery and acceptance copy is fully English', async (t) => {
  const { app, out } = await conversationPanes('en');
  t.after(app.close);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'English'), 'English');

  const stage = `${out.stage.label} ${out.stage.hint} ${out.stage.short}`;
  const dom = new JSDOM(`<!doctype html><html><body>${out.delivery}${out.pane}${out.accept}${stage}</body></html>`);
  t.after(() => dom.window.close());
  const host = dom.window.document.body;
  const text = squash(host.textContent);
  assert.match(text, /Chat delivery/);
  assert.match(text, /Pushed directly · Awaiting acceptance/);
  assert.match(text, /Code delivery/);
  assert.match(text, /Repositories & branches/);
  assert.match(text, /Acceptance/);
  assert.match(text, /Changes were pushed straight to the shared branch/);
  assert.match(text, /Pushed directly/);
  assert.match(text, /Changes were pushed directly to the shared branch with no MR/);
  const attrs = [...host.querySelectorAll('[title],[aria-label],[placeholder]')]
    .flatMap((el) => ['title', 'aria-label', 'placeholder'].map((name) => el.getAttribute(name) || '')).join(' ');
  assert.match(attrs, /Open repository Robert0622\/invkit in GitHub/);
  const rest = text.split('invkit').join('');
  assert.ok(!HAN.test(rest), `Han characters left in English chat delivery copy: ${rest}`);
  assert.ok(!HAN.test(attrs), `Han characters left in English tooltips: ${attrs}`);
});

test('designer canvas edge tooltips render in English with zero Han characters', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate(`
    switchView('flow');
    state.workflow={
      id:'edge-tip-flow',projectId:state.projectFilter,name:'Edge Tooltip Flow',
      nodes:[
        {id:'a',name:'Generate acceptance report',type:'script',position:{x:80,y:80}},
        {id:'b',name:'Please confirm the acceptance report',type:'approval',position:{x:360,y:80}},
      ],
      edges:[{id:'e1',source:'a',target:'b'}],
    };
    renderCanvas();
  `);
  const edgeTitle = app.document.querySelector('#edges .fd-e title')?.textContent || '';
  assert.equal(edgeTitle, 'Generate acceptance report → Please confirm the acceptance report · Click to configure condition');
  assert.doesNotMatch(edgeTitle, HAN);
});

test('English MR outcome card reads naturally without glued fragments', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const bodies = app.evaluate(`(() => {
    const base=${JSON.stringify({ id: 'conv-mr', projectId: 'p1', number: 8, source: 'local', title: 'MR delivery', status: 'in_review', conversationSessionId: 'chat-8' })};
    const mk=(state)=>({...base,deliveryState:'merged',deliveryMrState:state,deliveryMrs:[{url:'https://git.example.com/team/svc/-/merge_requests/3',state}]});
    return {merged:issueOutcome(mk('merged')).body,integrated:issueOutcome(mk('integrated')).body};
  })()`);
  const dom = new JSDOM(`<!doctype html><html><body>${bodies.merged}${bodies.integrated}</body></html>`);
  t.after(() => dom.window.close());
  const text = squash(dom.window.document.body.textContent);
  assert.match(text, /Linked MR merged into the default branch\. To keep changing it, retrigger to start a new LOOP run\./);
  assert.match(text, /Linked MR merged into the integration branch, not yet the default branch\./);
  assert.ok(!/mergedDefault|mergedIntegration/.test(text), `Glued MR outcome copy: ${text}`);
  assert.ok(!HAN.test(text), `Han characters left in English MR outcome card: ${text}`);
});

test('English branch chip keeps a non-ASCII branch name verbatim', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const customBranch = 'feature/\u5f85\u9a8c\u6536';
  const branch = { ...BRANCH, workBranch: customBranch };
  const html = app.evaluate(`(() => {
    state.data.projects=[{id:'p1',key:'SWP',name:'Sweep',ownerId:7,members:[]}];state.projectFilter='p1';
    state.data.runs=[{id:'run-ws',kind:'workspace',projectId:'p1',executionContext:{issueId:'conv-1',projectId:'p1'},repositories:[${JSON.stringify(branch)}]}];
    const issue=${JSON.stringify(ISSUE)};
    const data={run:state.data.runs[0],requirement:{conversation:{sessionId:'chat-1',available:true,branches:[${JSON.stringify(branch)}]}}};
    return conversationDeliveryHTML(issue,data);
  })()`);
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`);
  t.after(() => dom.window.close());
  const host = dom.window.document.body;
  assert.ok(host.textContent.includes(customBranch), 'branch name was rewritten');
  const titles = [...host.querySelectorAll('.conv-branch')].map((el) => el.getAttribute('title') || '');
  assert.ok(titles.some((title) => title === `Open branch ${customBranch} in GitHub`), `tooltip mismatch: ${titles.join(' | ')}`);
});
