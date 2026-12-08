import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff\u3000-\u303f\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]/;
const SECRET = '\u673a\u5bc6\u7814\u53d1\u9879\u76ee';
const JOINED = '\u652f\u4ed8\u7f51\u5173\u91cd\u6784';

// A non-member browsing the project list in English: the directory holds a
// project they have not joined (a restricted card) next to one they are in.
async function directoryApp(t) {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.router.get('/api/project-join-requests', []);
  app.router.get('/api/projects?scope=all', [
    { id: 'secret', key: 'SEC', name: SECRET, color: '#7c3aed', ownerId: 1, restricted: true },
    { id: 'joined', key: 'PAY', name: JOINED, color: '#16a34a', ownerId: 1, members: [{ userId: 3, role: 'member' }] },
  ]);
  app.evaluate(`
    state.authRequired=true;state.currentUser={id:3,loginName:'applicant'};
    state.data.users=[{id:1,loginName:'owner'},state.currentUser];
    state.data.projects=[{id:'joined',key:'PAY',name:${JSON.stringify(JOINED)},color:'#16a34a',ownerId:1,members:[{userId:3,role:'member'}]}];
    state.projectAdminDetailId=null;state.projectJoinLoadedAt=Date.now();activeViewName=()=> 'projects';
  `);
  return app;
}

async function renderList(app, filter, query = '') {
  app.evaluate(`state.projectAdminFilter=${JSON.stringify(filter)};state.projectAdminQuery=${JSON.stringify(query)};state.projectDirectoryLoadedAt=0;renderProjectList()`);
  await settle();
  await settle();
  return app.document.querySelector('#projectAdminList');
}

const uiText = text => text.replaceAll(SECRET, '').replaceAll(JOINED, '');

test('English mode renders the restricted card of a project the user has not joined', async t => {
  const app = await directoryApp(t);
  assert.equal(app.window.lfLang(), 'en');
  assert.equal(app.document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfT('ignored', 'English'), 'English');

  const host = await renderList(app, 'all');
  const card = host.querySelector('[data-project-restricted="secret"]');
  assert.ok(card, 'the unjoined project is shown as a restricted card');
  const text = card.textContent.replace(/\s+/g, ' ');
  assert.doesNotMatch(uiText(text), HAN, text);
  assert.match(text, /Project details are visible to project members only/);
  assert.match(text, /Not joined · Details visible after approval/);
  assert.equal(card.getAttribute('aria-label'), `Project you have not joined: ${SECRET}`);
  const open = host.querySelector('[data-project-open="joined"]');
  assert.equal(open.getAttribute('aria-label'), `Open project ${JOINED}`);
});

test('English mode renders the empty project list states', async t => {
  const app = await directoryApp(t);
  app.evaluate('state.data.projects=[]');
  let text = (await renderList(app, 'mine')).textContent.replace(/\s+/g, ' ');
  assert.doesNotMatch(text, HAN, text);
  assert.match(text, /You haven't joined any projects yet/);
  assert.match(text, /Browse all projects/);
  text = (await renderList(app, 'all', 'zzzz-no-match')).textContent.replace(/\s+/g, ' ');
  assert.doesNotMatch(text, HAN, text);
  assert.match(text, /No matching projects/);
  assert.match(text, /Clear filters/);
});

test('English mode renders the project list search box and filter labels without Han characters', async t => {
  const app = await directoryApp(t);
  const search = app.document.querySelector('#projectAdminSearch');
  assert.ok(search, 'the project list has a search box');
  for (const value of [
    search.getAttribute('placeholder'),
    search.getAttribute('aria-label'),
    app.document.querySelector('#projectAdminFilters').getAttribute('aria-label'),
  ]) {
    assert.ok(value, 'label present');
    assert.doesNotMatch(value, HAN, value);
  }
});
