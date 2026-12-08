let roomsPollTimer = 0;

function roomProjectId() {
  return state.projectFilter || '';
}

function roomWorkflowChoices() {
  return (state.data?.workflows || []).filter(w => catalogGeneric(w)
    ? w.status !== 'draft'
    : w.status === 'published' && (catalogOwned(w.projectId) || catalogShared(w.projectId, w.shared)));
}

function roomWorkflowLabel(w) {
  return (w.name || w.id) + (catalogGeneric(w) ? " (starter)" : '');
}

function activeRoom() {
  const rs = roomState();
  return (rs.items || []).find(item => item.id === rs.activeId) || null;
}

function roomGreeting() {
  const hour = new Date().getHours();
  const part = hour < 6 ? "Good evening" : hour < 11 ? "Good morning" : hour < 14 ? "Good afternoon" : hour < 18 ? "Good afternoon" : "Good evening";
  const user = state.currentUser;
  const name = user && !user.isGuest ? (user.chineseName || user.loginName || '') : '';
  return name ? part + ', ' + name : part;
}

function roomState() {
  if (!state.rooms) state.rooms = {items: [], activeId: '', sops: [], active: false, mode: 'chat'};
  if (!Array.isArray(state.rooms.sops)) state.rooms.sops = [];
  if (state.rooms.mode !== 'issue') state.rooms.mode = 'chat';
  return state.rooms;
}

function setRoomMode(mode) {
  roomState().mode = mode === 'issue' ? 'issue' : 'chat';
  syncRoomComposer();
  $('#roomInput')?.focus();
}

function roomRunTerminal(status) {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

function bindRooms() {
  const create = $('#newRoom');
  const form = $('#roomComposer');
  if (!create || create.dataset.bound) return;
  create.dataset.bound = '1';
  create.onclick = createRoom;
  $('#renameRoom').onclick = renameRoom;
  $('#roomModeChat').onclick = () => setRoomMode('chat');
  $('#roomModeIssue').onclick = () => setRoomMode('issue');
  form.onsubmit = event => {
    event.preventDefault();
    submitRoomComposer();
  };
  $('#roomDispatch').onclick = () => {
    if (roomTargetPicked()) dispatchRoomIssue();
    else openRoomMention({targetsOnly: true});
  };
  const input = $('#roomInput');
  input.addEventListener('keydown', event => {
    if (roomMentionKey(event)) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submitRoomComposer();
    }
  });
  input.addEventListener('input', () => {
    syncRoomComposer();
    updateRoomMention();
  });
  input.addEventListener('click', updateRoomMention);
  document.addEventListener('mousedown', event => {
    if (!event.target.closest?.('.room-composer-box')) closeRoomMention();
  });
  $('#roomSOP').addEventListener('change', event => {
    const id = event.target.value;
    if (id) toggleRoomSOP(id, true);
    event.target.value = '';
  });
  document.addEventListener('change', event => {
    if (event.target?.id === 'projectSwitcher' && state.currentView === 'rooms') loadRooms();
  });
}

function toggleRoomSOP(id, force) {
  const rs = roomState();
  const has = rs.sops.includes(id);
  const want = force === undefined ? !has : force;
  if (want && !has) {
    if (rs.sops.length >= 5) return toast("Dispatch to at most 5 LOOPs at a time");
    rs.sops.push(id);
  }
  if (!want && has) rs.sops = rs.sops.filter(item => item !== id);
  if ($('#roomSOPList')) fillRoomSOPList();
  else syncRoomComposer();
}

function roomTargetPicked() {
  return roomState().sops.length > 0;
}

function syncRoomComposer() {
  const rs = roomState();
  const issue = rs.mode === 'issue';
  const names = new Map(roomWorkflowChoices().map(w => [w.id, roomWorkflowLabel(w)]));
  rs.sops = rs.sops.filter(id => names.has(id));
  const picks = $('#roomSOPPicks');
  if (picks) {
    picks.innerHTML = rs.sops.map(id => `<button type="button" class="room-pick" data-unpick="${escapeHTML(id)}" title="Remove">${escapeHTML(names.get(id))}<i>×</i></button>`).join('');
    picks.querySelectorAll('[data-unpick]').forEach(button => { button.onclick = () => toggleRoomSOP(button.dataset.unpick, false); });
  }
  $('#roomSOP')?.closest('.room-chip')?.classList.toggle('on', rs.sops.length > 0);
  $('#roomComposer')?.classList.toggle('is-issue', issue);
  $('#roomModeChat')?.classList.toggle('on', !issue);
  $('#roomModeIssue')?.classList.toggle('on', issue);
  const input = $('#roomInput');
  if (input) input.placeholder = issue ? "First line is the Issue title, followed by the description. Type @ to pick a LOOP" : "Send a message, type @ to mention someone";
  const picked = roomTargetPicked();
  const dispatch = $('#roomDispatch');
  if (dispatch) {
    dispatch.textContent = !picked ? "Create & dispatch" : rs.sops.length > 1 ? `Create & dispatch ${rs.sops.length} LOOPs` : "Create & dispatch";
    dispatch.title = picked ? "First line is the Issue title; the rest is the description" : "Pick a LOOP first";
  }
  const hint = $('#roomTargetHint');
  if (hint) {
    hint.textContent = !picked
      ? "Pick one or more LOOPs. First line is the title; press Enter to create."
      : (rs.sops.length > 1 ? `Press Enter to dispatch to ${rs.sops.length} LOOPs in parallel.` : `Press Enter to create an Issue and dispatch to LOOP "${names.get(rs.sops[0])}".`);
  }
  $('#roomSend')?.classList.toggle('ready', !!input?.value.trim());
  document.querySelectorAll('[data-room-pick]').forEach(button => {
    button.classList.toggle('picked', rs.sops.includes(button.dataset.roomPick));
  });
}

async function loadRooms() {
  bindRooms();
  const rs = roomState();
  const projectId = roomProjectId();
  fillRoomTargets();
  if (!projectId) {
    renderRoomList([]);
    renderRoomThread(null, []);
    renderRoomResources(null);
    return;
  }
  try {
    const rooms = await api('/api/rooms?projectId=' + encodeURIComponent(projectId), {silent: true});
    rs.items = rooms || [];
    if (!rs.items.some(room => room.id === rs.activeId)) rs.activeId = rs.items[0]?.id || '';
    renderRoomList(rs.items);
    await openRoom(rs.activeId);
  } catch (error) {
    toast(error.message);
  }
}

// Poll faster while a dispatched run is still moving so progress feels live.
// Idle rooms back off to 15s; the server only reloads runs whose revision moved.
function scheduleRoomPoll() {
  clearTimeout(roomsPollTimer);
  const delay = roomState().active ? 4000 : 15000;
  roomsPollTimer = setTimeout(async () => {
    if (state.currentView === 'rooms' && roomState().activeId && !document.hidden) await refreshRoomMessages();
    if (state.currentView === 'rooms') scheduleRoomPoll();
  }, delay);
}

function fillRoomTargets() {
  const sop = $('#roomSOP');
  if (!sop) return;
  sop.innerHTML = '<option value="">Add LOOP…</option>' + roomWorkflowChoices().map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(roomWorkflowLabel(item))}</option>`).join('');
  syncRoomComposer();
}

function renderRoomList(rooms) {
  const host = $('#roomList');
  const count = $('#roomCount');
  if (count) count.textContent = String(rooms.length);
  if (!host) return;
  if (!rooms.length) {
    host.innerHTML = '<div class="room-empty"><b>No rooms yet</b><p>Click + in the top right to create a room</p></div>';
    return;
  }
  host.innerHTML = rooms.map(room => `<button type="button" class="room-item ${room.id === roomState().activeId ? 'active' : ''}" data-room="${escapeHTML(room.id)}"><i>#</i><span>${escapeHTML(room.name)}</span><small title="Room members (project members)">${`${(room.members || []).length}`}</small></button>`).join('');
  host.querySelectorAll('[data-room]').forEach(button => {
    button.onclick = () => openRoom(button.dataset.room);
  });
}

async function openRoom(id, keepScroll) {
  const rs = roomState();
  rs.activeId = id || '';
  renderRoomList(rs.items || []);
  const room = (rs.items || []).find(item => item.id === id);
  renderRoomResources(room);
  const title = $('#roomTitle');
  const subtitle = $('#roomSubtitle');
  const rename = $('#renameRoom');
  if (title) title.textContent = room?.name || "Select a room";
  if (subtitle) subtitle.textContent = room ? `${(room.members || []).length} project members` : "Select or create a room on the left first";
  if (rename) rename.hidden = !room;
  if (!id) {
    renderRoomThread(null, []);
    return;
  }
  try {
    const messages = await api('/api/rooms/' + encodeURIComponent(id) + '/messages', {silent: true});
    renderRoomThread(room, messages || [], keepScroll);
  } catch (error) {
    toast(error.message);
  }
  scheduleRoomPoll();
}

if (!window.__roomsVisibilityBound) {
  window.__roomsVisibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.currentView === 'rooms' && roomState().activeId) {
      refreshRoomMessages().then(scheduleRoomPoll);
    }
  });
}

async function refreshRoomMessages() {
  const rs = roomState();
  const id = rs.activeId;
  const log = $('#roomLog');
  if (!id || !log) return;
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  try {
    const messages = await api('/api/rooms/' + encodeURIComponent(id) + '/messages', {silent: true});
    if (rs.activeId !== id) return;
    const room = (rs.items || []).find(item => item.id === id);
    renderRoomThread(room, messages || [], !near);
  } catch {}
}

function roomResGroup(title, count, body) {
  return `<section class="room-res-group"><div class="room-res-head"><span>${escapeHTML(title)}</span><em>${count}</em></div>${body || '<div class="room-res-more">None</div>'}</section>`;
}

const ROOM_MEMBER_ROLE_LABELS = {owner: "Owner", maintainer: "Maintainer", member: "Member", viewer: "Read-only"};
function roomMemberRoleLabel(role) {
  const key = String(role || '').trim().toLowerCase();
  return ROOM_MEMBER_ROLE_LABELS[key] || role || "Member";
}
function roomResItem(icon, iconClass, name, sub, pick) {
  const tag = pick ? 'button' : 'div';
  const attrs = pick ? ` type="button" data-room-pick="${escapeHTML(pick)}" title="Click to select as dispatch target"` : '';
  return `<${tag} class="room-res-item ${pick ? '' : 'static'}"${attrs}><span class="room-res-icon ${iconClass}">${escapeHTML(icon)}</span><span class="room-res-text"><b>${escapeHTML(name)}</b>${sub ? `<small>${escapeHTML(sub)}</small>` : ''}</span></${tag}>`;
}

function renderRoomResources(room) {
  const host = $('#roomResources');
  if (!host) return;
  if (!roomProjectId()) {
    host.innerHTML = '<div class="room-empty"><b>Select a project first</b><p>Once selected, room members will appear here and you can search LOOPs to dispatch.</p></div>';
    return;
  }
  const members = room?.members || [];
  const workflows = roomWorkflowChoices();
  host.innerHTML = [
    roomResGroup("Member", members.length, members.length
      ? members.map(m => `<div class="room-res-item static"><span class="room-res-text"><b>${escapeHTML(m.name || ("User " + m.userId))}<span class="room-member-tag">${escapeHTML(roomMemberRoleLabel(m.role))}</span></b></span></div>`).join('')
      : '<div class="room-res-more">No other members in this project yet</div>'),
    roomResGroup('LOOP', workflows.length, workflows.length
      ? `<input id="roomSOPSearch" class="room-sop-search" type="search" placeholder="Search LOOPs to dispatch" value="${escapeHTML(roomState().sopQuery || '')}"><div id="roomSOPList"></div>`
      : roomNoSOPHint())
  ].join('');
  const search = $('#roomSOPSearch');
  if (search) {
    search.oninput = () => {
      roomState().sopQuery = search.value;
      fillRoomSOPList();
    };
  }
  fillRoomSOPList();
  bindRoomGoSOPs(host);
}

function fillRoomSOPList() {
  const list = $('#roomSOPList');
  if (!list) return;
  const rs = roomState();
  const query = String(rs.sopQuery || '').trim().toLowerCase();
  const picked = new Set(rs.sops);
  const all = roomWorkflowChoices();
  const rest = all.filter(w => !picked.has(w.id));
  const shown = query
    ? all.filter(w => roomWorkflowLabel(w).toLowerCase().includes(query) || String(w.id).toLowerCase().includes(query))
    : (rs.sopExpanded ? all : all.filter(w => picked.has(w.id)).concat(rest.slice(0, 4)));
  const hidden = query || rs.sopExpanded ? 0 : Math.max(0, rest.length - 4);
  const toggle = !query && rest.length > 4
    ? `<button type="button" class="room-res-more room-res-expand" data-room-sop-expand="${rs.sopExpanded ? 'collapse' : 'expand'}">${rs.sopExpanded ? "Show less" : "Show " + hidden + " more"}</button>`
    : '';
  list.innerHTML = (shown.length
    ? shown.map(w => roomResItem('≡', 'sop', roomWorkflowLabel(w), (w.nodes || []).length ? (w.nodes.length + " steps") : "Click to create an issue", w.id)).join('')
    : '<div class="room-res-more">No matching LOOPs</div>')
    + toggle;
  list.querySelectorAll('[data-room-pick]').forEach(button => {
    button.onclick = () => {
      setRoomMode('issue');
      toggleRoomSOP(button.dataset.roomPick);
    };
  });
  list.querySelector('[data-room-sop-expand]')?.addEventListener('click', event => {
    rs.sopExpanded = event.currentTarget.dataset.roomSopExpand === 'expand';
    fillRoomSOPList();
  });
  syncRoomComposer();
}

function renderRoomThread(room, messages, keepScroll) {
  const log = $('#roomLog');
  if (!log) return;
  const previous = log.scrollTop;
  const rs = roomState();
  rs.active = messages.some(m => m.kind === 'dispatch' && m.runId && !m.runFinal && !roomRunTerminal(m.runStatus || ''));
  // Polls usually return the same thread; skip the rebuild so open artifact summaries,
  // text selection and scroll position survive.
  const signature = (room?.id || '') + '|' + JSON.stringify(messages);
  if (signature === rs.threadSignature && log.childElementCount) return;
  rs.threadSignature = signature;
  if (!room) {
    log.innerHTML = `<div class="room-hero"><h2>${escapeHTML(roomGreeting())}</h2><p>${roomProjectId() ? "Create or select a room on the left to start collaborating" : "Select a project in the top bar first"}</p></div>`;
    return;
  }
  const mine = Number(state.currentUser?.id) || 0;
  let prevRun = null;
  const dispatchRuns = new Set(messages.filter(m => m.kind === 'dispatch' && m.runId).map(m => m.runId));
  const visible = messages.filter(message => {
    if (message.kind === 'progress' && message.nodeId && message.nodeStatus === 'succeeded') return false;
    if (message.kind === 'progress' && !message.nodeId && dispatchRuns.has(message.runId)) return false;
    return true;
  });
  log.innerHTML = visible.map(message => {
    const html = roomMessageHTML(message, mine, prevRun);
    if (['dispatch', 'progress', 'approval'].includes(message.kind)) prevRun = message;
    else if (message.kind !== 'decision') prevRun = null;
    return html;
  }).join('') || roomGuideHTML();
  log.querySelector('[data-room-try-chat]')?.addEventListener('click', () => setRoomMode('chat'));
  log.querySelector('[data-room-try-issue]')?.addEventListener('click', () => {
    setRoomMode('issue');
    if (!roomTargetPicked()) openRoomMention({targetsOnly: true});
  });
  bindRoomGoSOPs(log);
  log.querySelectorAll('[data-open-issue]').forEach(button => {
    button.onclick = () => openIssueDetail(button.dataset.openIssue);
  });
  log.querySelectorAll('[data-open-run]').forEach(button => {
    button.onclick = () => { location.hash = '#/runs/' + encodeURIComponent(button.dataset.openRun); };
  });
  log.querySelectorAll('[data-decide]').forEach(button => {
    button.onclick = () => decideRoomStep(button.dataset.decide, button.dataset.run, button.dataset.node, button.dataset.name);
  });
  if (keepScroll) log.scrollTop = previous;
  else log.scrollTop = log.scrollHeight;
}

function roomRunStatusLabel(status) {
  return {running: "Running", waiting: "Waiting", succeeded: "done", failed: "Failed", cancelled: "Cancelled", queued: "Pending"}[status] || status || "Pending";
}

// Messages saved before the LOOP rename still carry SOP「…」 authors.
const ROOM_LOOP_AUTHOR = /^(?:LOOP|SOP)「(.*)」$/;

function roomIsSOPAuthor(name) {
  return ROOM_LOOP_AUTHOR.test(String(name || ''));
}

function roomAuthorName(name) {
  const match = ROOM_LOOP_AUTHOR.exec(String(name || ''));
  return match ? match[1] : String(name || '');
}

function roomAvatar(name) {
  if (roomIsSOPAuthor(name)) return '<span class="room-avatar sop">LOOP</span>';
  return `<span class="room-avatar">${escapeHTML(String(name || '?').slice(0, 1))}</span>`;
}

function roomDispatchHTML(message, author) {
  const failed = message.dispatchError ? `<p class="room-card-error">Dispatch failed: ${escapeHTML(message.dispatchError)}</p>` : '';
  const key = message.issueNumber ? '#' + message.issueNumber + ' ' : '';
  let run = '';
  if (message.runId) {
    const total = message.runTotal || 0;
    const done = message.runCompleted || 0;
    const pct = total ? Math.round(done * 100 / total) : 0;
    const status = message.runStatus || message.runFinal || 'queued';
    const current = (message.runCurrent || []).length ? "Now: " + message.runCurrent.join(', ') : '';
    run = `<div class="room-run ${escapeHTML(status)}"><div class="room-run-head"><b>${escapeHTML(message.workflowName || 'LOOP')}</b><span>${escapeHTML(roomRunStatusLabel(status))}${total ? ` · ${done}/${total} steps` : ''}</span></div><div class="room-run-track"><i style="width:${pct}%"></i></div>${current ? `<small>${escapeHTML(current)}</small>` : ''}</div>`;
  } else if (!message.dispatchError && !message.workflowId) {
    run = '<small class="room-card-note">Only a role was assigned; no LOOP was started</small>';
  }
  const head = message.lane ? `${author} dispatched in parallel` : `${author} created an Issue`;
  const actions = `<div class="room-card-actions"><button type="button" class="button ghost small" data-open-issue="${escapeHTML(message.issueId)}">Open Issue</button>${message.runId ? `<button type="button" class="button ghost small" data-open-run="${escapeHTML(message.runId)}">View run</button>` : ''}</div>`;
  return `<article class="room-message room-card ${message.dispatchError ? 'failed' : ''}"><header>${head}</header><b>${escapeHTML(key + (message.issueTitle || 'Issue'))}</b>${message.lane ? '' : `<p>Assigned to ${escapeHTML(message.targetName || "Unassigned")}</p>`}${message.body ? `<p>${escapeHTML(message.body)}</p>` : ''}${failed}${run}${actions}</article>`;
}

function roomProgressHTML(message, prev) {
  const status = message.nodeStatus || '';
  const icon = status === 'succeeded' ? '✓' : status === 'failed' ? '✗' : status === 'cancelled' ? '■' : '•';
  const lines = String(message.body || '').split('\n');
  const head = lines.shift();
  const rest = lines.join('\n').trim();
  const detail = rest ? `<details><summary>Output summary</summary><p>${escapeHTML(rest)}</p></details>` : '';
  const final = !message.nodeId;
  // Consecutive steps of one run already sit under its card; repeat the
  // issue / LOOP only when the thread switches to another run or chat.
  const sameRun = prev && prev.runId && prev.runId === message.runId;
  const sop = roomIsSOPAuthor(message.author);
  const where = sameRun ? '' : [message.issueNumber ? '#' + message.issueNumber : '', sop ? '' : message.workflowName || ''].filter(Boolean).join(' · ');
  return `<article class="room-progress ${escapeHTML(status)} ${final ? 'final' : ''}">${roomAvatar(message.author)}<div><header><b>${escapeHTML(roomAuthorName(message.author) || 'LOOP')}</b>${where ? `<span>${escapeHTML(where)}</span>` : ''}</header><p><i>${icon}</i>${escapeHTML(head)}</p>${detail}</div></article>`;
}

function roomApprovalHTML(message) {
  const attrs = `data-run="${escapeHTML(message.runId)}" data-node="${escapeHTML(message.nodeId)}" data-name="${escapeHTML(message.nodeName || message.nodeId)}"`;
  if (message.resolved) {
    return `<div class="room-decision">${escapeHTML(message.nodeName || "Approval")} resolved · <button type="button" class="room-link" data-open-run="${escapeHTML(message.runId)}">View run</button></div>`;
  }
  const actions = `<div class="room-card-actions"><button type="button" class="button primary small" data-decide="approve" ${attrs}>Approve</button>${message.canReject ? `<button type="button" class="button ghost small" data-decide="reject" ${attrs}>Send back</button>` : ''}<button type="button" class="button ghost small" data-open-run="${escapeHTML(message.runId)}">View run</button></div>`;
  const where = [message.issueNumber ? '#' + message.issueNumber : '', message.issueTitle || ''].filter(Boolean).join(' ');
  return `<article class="room-message room-card room-approval ${message.resolved ? 'resolved' : ''}"><header>${escapeHTML(roomAuthorName(message.author) || 'LOOP')} · ${escapeHTML(where)}</header><b>${message.resolved ? '✓' : '⏸'} ${escapeHTML(message.nodeName || '')} ${message.resolved ? 'Confirmed' : "Needs review"}</b>${message.resolved ? '' : `<p>${escapeHTML(message.body || '')}</p>`}${actions}</article>`;
}

function roomMessageHTML(message, mine, prev) {
  const own = mine > 0 && Number(message.userId) === mine;
  const author = escapeHTML(message.author || "Room members");
  switch (message.kind) {
    case 'dispatch': return roomDispatchHTML(message, author);
    case 'progress': return roomProgressHTML(message, prev);
    case 'approval': return roomApprovalHTML(message);
    case 'decision': return `<div class="room-decision"><b>${author}</b> ${escapeHTML(message.body || '')}</div>`;
  }
  return `<article class="room-message ${own ? 'mine' : ''}"><header>${author}</header><p>${roomTextHTML(message.body || '')}</p></article>`;
}

// roomTextHTML escapes a chat line and highlights @mentions; mentions of the
// current user get an extra class so they stand out.
function roomTextHTML(text) {
  const me = String(state.currentUser?.loginName || '').toLowerCase();
  const names = (activeRoom()?.members || []).map(m => escapeHTML(m.name || '')).filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(^|\\s)@(${names.length ? names.join('|') + '|' : ''}[A-Za-z0-9_.-]+)`, 'g');
  return escapeHTML(text).replace(pattern, (all, lead, name) => {
    const mine = me && name.toLowerCase().startsWith(me);
    return `${lead}<span class="room-at${mine ? ' me' : ''}">@${name}</span>`;
  });
}

function roomNoSOPHint() {
  return '<div class="room-res-more">No dispatchable LOOPs in this project yet. <button type="button" class="room-link" data-room-go-sops>Go to LOOP Templates to create or copy one</button></div>';
}

function bindRoomGoSOPs(host) {
  host?.querySelectorAll('[data-room-go-sops]').forEach(button => {
    button.onclick = () => switchView('sops');
  });
}

function roomGuideHTML() {
  const noSOP = !roomWorkflowChoices().length;
  return `<div class="room-guide">
    <h2>${escapeHTML(roomGreeting())}</h2>
    <p class="room-guide-lead">Chat here, or dispatch a requirement to a LOOP. Roles are configured inside the flow, so you don't need to pick them again.</p>
    <ol>
      <li><b>Chat</b><span>Press Enter to send, Shift+Enter for a newline. Use <code>@</code> to mention teammates.</span></li>
      <li><b>Create Issue</b><span>Switch to Create Issue, pick one or more LOOPs, write the title on the first line, and press Enter to dispatch.</span></li>
    </ol>
    <div class="room-guide-actions"><button type="button" class="button ghost small" data-room-try-chat>Send a message</button><button type="button" class="button primary small" data-room-try-issue>Create an Issue</button>${noSOP ? '<button type="button" class="button ghost small" data-room-go-sops>No LOOPs in this project yet — go to Templates</button>' : ''}</div>
  </div>`;
}

function roomMentionState() {
  const rs = roomState();
  if (!rs.mention) rs.mention = {open: false, items: [], index: 0, start: -1, targetsOnly: false};
  return rs.mention;
}

function roomMentionToken(input) {
  const before = input.value.slice(0, input.selectionStart);
  const match = before.match(/(^|\s)@([^\s@]{0,30})$/);
  return match ? {start: before.length - match[2].length - 1, query: match[2]} : null;
}

function roomMentionItems(query, targetsOnly) {
  const q = String(query || '').trim().toLowerCase();
  const hit = (...values) => !q || values.some(value => String(value || '').toLowerCase().includes(q));
  const items = [];
  const wantSOP = targetsOnly || roomState().mode === 'issue';
  if (wantSOP) {
    roomWorkflowChoices().forEach(w => {
      if (hit(w.name, w.id)) items.push({kind: 'sop', id: w.id, name: roomWorkflowLabel(w), sub: (w.nodes || []).length ? w.nodes.length + "  steps, runs immediately after dispatch" : "Runs immediately after dispatch"});
    });
  }
  if (!targetsOnly) {
    (activeRoom()?.members || []).forEach(m => {
      if (hit(m.name)) items.push({kind: 'member', id: String(m.userId), name: m.name || "User " + m.userId, sub: roomMemberRoleLabel(m.role)});
    });
  }
  return items.slice(0, 40);
}

function openRoomMention({targetsOnly = false, token = null} = {}) {
  const ms = roomMentionState();
  ms.open = true;
  ms.targetsOnly = targetsOnly;
  ms.start = token ? token.start : -1;
  ms.items = roomMentionItems(token?.query || '', targetsOnly);
  ms.index = 0;
  renderRoomMention(token?.query || '');
}

function closeRoomMention() {
  const ms = roomMentionState();
  ms.targetsOnly = false;
  if (!ms.open) return;
  ms.open = false;
  const box = $('#roomMention');
  if (box) box.hidden = true;
}

function updateRoomMention() {
  const input = $('#roomInput');
  if (!input) return;
  const token = roomMentionToken(input);
  if (token && (!token.query || roomMentionItems(token.query, false).length)) openRoomMention({token});
  else if (!roomMentionState().targetsOnly) closeRoomMention();
}

function renderRoomMention(query) {
  const box = $('#roomMention');
  const ms = roomMentionState();
  if (!box) return;
  const groups = [['sop', 'LOOP · Create & run'], ['member', "Members · mention"]];
  let html = ms.targetsOnly ? '<div class="room-mention-title">Pick the LOOP to run for this Issue</div>' : '';
  groups.forEach(([kind, label]) => {
    const rows = ms.items.map((item, index) => ({item, index})).filter(row => row.item.kind === kind);
    if (!rows.length && !(kind === 'sop' && !query && !roomWorkflowChoices().length)) return;
    html += `<div class="room-mention-group">${escapeHTML(label)}</div>`;
    if (!rows.length) html += roomNoSOPHint();
    html += rows.map(({item, index}) => `<button type="button" class="room-mention-item ${index === ms.index ? 'active' : ''}" data-mention="${index}"><span class="room-res-icon ${item.kind === 'member' ? '' : item.kind}">${escapeHTML(item.kind === 'sop' ? '≡' : (item.name || '?').slice(0, 1))}</span><span><b>${escapeHTML(item.name)}</b><small>${escapeHTML(item.sub || '')}</small></span></button>`).join('');
  });
  if (!ms.items.length && !html.includes('room-mention-group')) html += `<div class="room-mention-empty">${`No ${roomState().mode === 'issue' || ms.targetsOnly ? 'LOOPs or members' : 'members'} matching “${escapeHTML(query)}”`}</div>`;
  box.innerHTML = html;
  box.hidden = false;
  box.querySelectorAll('[data-mention]').forEach(button => {
    button.onmousedown = event => event.preventDefault();
    button.onclick = () => pickRoomMention(ms.items[Number(button.dataset.mention)]);
  });
  bindRoomGoSOPs(box);
  box.querySelector('.room-mention-item.active')?.scrollIntoView({block: 'nearest'});
}

function roomMentionKey(event) {
  const ms = roomMentionState();
  if (!ms.open || event.isComposing) return false;
  if (event.key === 'Escape') {
    event.preventDefault();
    ms.targetsOnly = false;
    closeRoomMention();
    return true;
  }
  if (!ms.items.length) return false;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    ms.index = (ms.index + (event.key === 'ArrowDown' ? 1 : ms.items.length - 1)) % ms.items.length;
    renderRoomMention(roomMentionToken($('#roomInput'))?.query || '');
    return true;
  }
  if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
    event.preventDefault();
    pickRoomMention(ms.items[ms.index]);
    return true;
  }
  return false;
}

function pickRoomMention(item) {
  const input = $('#roomInput');
  const ms = roomMentionState();
  if (!item || !input) return;
  if (ms.start >= 0) {
    const caret = input.selectionStart;
    const insert = item.kind === 'member' ? '@' + item.name + ' ' : '';
    input.value = input.value.slice(0, ms.start) + insert + input.value.slice(caret).replace(/^ /, insert ? '' : '');
    const next = ms.start + insert.length;
    input.setSelectionRange(next, next);
  }
  if (item.kind === 'sop') {
    roomState().mode = 'issue';
    toggleRoomSOP(item.id, true);
  }
  ms.targetsOnly = false;
  closeRoomMention();
  syncRoomComposer();
  input.focus();
  if (item.kind === 'sop' && !input.value.trim()) toast("LOOP selected. Write the Issue title on the first line and press Enter to create");
}

async function decideRoomStep(action, runId, nodeId, name) {
  const id = roomState().activeId;
  if (!id) return;
  let reason = '';
  if (action === 'reject') {
    reason = await afPrompt({title: `Send back "${name}"`, message: "Describe what to change. This is passed to the step being sent back.", label: "Reason", placeholder: "e.g. Edge cases not covered", confirmText: "Send back"});
    if (reason == null) return;
  }
  try {
    await api('/api/rooms/' + encodeURIComponent(id) + '/decisions', {method: 'POST', body: JSON.stringify({runId, nodeId, action, reason: String(reason || '').trim()})});
    toast(action === 'approve' ? "Approved" : "Sent back");
    await refreshRoomMessages();
  } catch (error) {
    toast(error.message);
  }
}

async function renameRoom() {
  const room = activeRoom();
  if (!room) return toast("Select a room first");
  const name = await afPrompt({title: "Rename room", message: "The new name appears in the room list and top bar.", label: "Room name", placeholder: "e.g. Requirements on-call", defaultValue: room.name, confirmText: "Save"});
  if (name == null) return;
  const next = String(name).trim();
  if (!next || next === room.name) return;
  try {
    const updated = await api('/api/rooms/' + encodeURIComponent(room.id), {method: 'PATCH', body: JSON.stringify({name: next})});
    room.name = updated.name || next;
    renderRoomList(roomState().items || []);
    const title = $('#roomTitle');
    if (title) title.textContent = room.name;
    toast("Renamed");
  } catch (error) {
    toast(error.message);
  }
}

async function createRoom() {
  const projectId = roomProjectId();
  if (!projectId) return toast("Select a project in the top bar first");
  const name = await afPrompt({title: "New room", message: "The room name appears in this project's room list.", label: "Room name", placeholder: "e.g. Requirements on-call", confirmText: "Create"});
  if (!name || !String(name).trim()) return;
  try {
    const room = await api('/api/rooms', {method: 'POST', body: JSON.stringify({projectId, name: String(name).trim()})});
    roomState().activeId = room.id;
    await loadRooms();
    toast("Room created");
  } catch (error) {
    toast(error.message);
  }
}

function submitRoomComposer() {
  if (roomState().mode === 'issue') dispatchRoomIssue();
  else sendRoomMessage();
}

async function sendRoomMessage() {
  const id = roomState().activeId;
  const input = $('#roomInput');
  const body = input?.value.trim();
  if (!id) return toast("Select a room first");
  if (!body) return;
  try {
    await api('/api/rooms/' + encodeURIComponent(id) + '/messages', {method: 'POST', body: JSON.stringify({body})});
    input.value = '';
    closeRoomMention();
    syncRoomComposer();
    await openRoom(id);
  } catch (error) {
    toast(error.message);
  }
}

function splitRoomIssueText(text) {
  const lines = String(text || '').split('\n');
  const title = (lines.shift() || '').trim().slice(0, 200);
  return {title, description: lines.join('\n').trim()};
}

async function dispatchRoomIssue() {
  const rs = roomState();
  const id = rs.activeId;
  if (!id) return toast("Select a room first");
  const {title, description} = splitRoomIssueText($('#roomInput')?.value);
  const workflowIds = rs.sops.slice();
  if (!title) return toast("Write the Issue title on the first line");
  if (!workflowIds.length) return toast("Select a LOOP to dispatch");
  const button = $('#roomDispatch');
  button.disabled = true;
  try {
    const result = await api('/api/rooms/' + encodeURIComponent(id) + '/issues', {method: 'POST', body: JSON.stringify({title, description, workflowIds})});
    $('#roomInput').value = '';
    rs.sops = [];
    rs.mode = 'chat';
    closeRoomMention();
    syncRoomComposer();
    if (result.issue) {
      const items = state.data.issues || [];
      const index = items.findIndex(issue => issue.id === result.issue.id);
      if (index >= 0) items[index] = result.issue;
      else items.unshift(result.issue);
      state.data.issues = items;
    }
    await openRoom(id);
    const started = (result.tasks || []).length;
    toast(result.dispatchError ? 'Issue created, but some dispatches failed: ' + result.dispatchError : (started ? `Issue created and started ${started} LOOP(s); progress will appear on the card` : 'Issue created, but no LOOP was started'));
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

bindRooms();
if ((state.currentView || activeViewName()) === 'rooms') loadRooms();
