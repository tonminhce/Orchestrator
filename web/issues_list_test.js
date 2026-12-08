const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const src = fs.readFileSync(process.argv[2], 'utf8');
function slice(from, to) {
  const start = src.indexOf(from);
  assert.ok(start >= 0, `${from} not found`);
  const end = src.indexOf(to, start);
  assert.ok(end > start, `${to} not found after ${from}`);
  return src.slice(start, end);
}

const ctx = {
  escapeHTML: v => String(v ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c])),
  issuePriorityLabel: v => ({ urgent: "Urgent", high: 'High', medium: 'Medium', low: 'Low' }[v] || v),
  issueAssigneeName: i => i.name || '',
  issueKeyLabel: i => i.key,
};
vm.createContext(ctx);
vm.runInContext(slice('function issueStatusIcon(', 'function issueStatusText('), ctx);
vm.runInContext(slice('function issueKeyColumnWidth(', 'function issueTagTone('), ctx);

const tones = [
  [{ key: 'active', label: 'Implementing' }, 'info', 'lamp'],
  [{ key: 'active', label: "Pending" }, 'info', 'clock'],
  [{ key: 'waiting', label: "Design the approach" }, 'warn', 'user-hold'],
  [{ key: 'confirm', label: 'Awaiting confirmation · 82 pts' }, 'warn', 'pending-review'],
  [{ key: 'clarifying', label: "Needs clarification" }, 'warn', 'user-hold'],
  [{ key: 'attention', label: 'Failed · Implementing' }, 'error', 'alert'],
  [{ key: 'attention', label: 'Cancelled · Solution design' }, 'error', 'alert'],
  [{ key: 'closed', label: 'MR merged' }, 'success', 'check'],
  [{ key: 'closed', label: "Delivered" }, 'success', 'check'],
  [{ key: 'closed', label: "done" }, 'success', 'check'],
  [{ key: 'closed', label: "Merged into base" }, 'success', 'check'],
  [{ key: 'closed', label: "Closed" }, 'neutral', 'close'],
  [{ key: 'closed', label: 'MR closed' }, 'neutral', 'close'],
  [{ key: 'closed', label: "Gongfeng is closed" }, 'neutral', 'close'],
  [{ key: 'not_started', label: "Waiting to run" }, 'neutral', 'circle'],
  [undefined, 'neutral', 'circle'],
];
for (const [stage, tone, icon] of tones) {
  assert.deepStrictEqual({ ...ctx.issueStageTone(stage) }, { tone, icon }, `stage ${JSON.stringify(stage)}`);
}

const running = ctx.issueStageBadge({ key: 'active', label: 'Implementing' });
assert.match(running, /^<span class="hui-badge" data-tone="info" data-stage-icon="lamp"><span class="hui-lamp"/);
assert.ok(!running.includes('data-icon='), 'running badge uses the breathing lamp instead of an icon');
const failed = ctx.issueStageBadge({ key: 'attention', label: 'Failed · <b>x</b>' });
assert.ok(failed.includes('class="hui-badge" data-tone="error"'));
assert.ok(failed.includes('data-icon="alert"'));
assert.ok(failed.includes('<span class="hui-badge-label">Failed · &lt;b&gt;x&lt;/b&gt;</span>'), failed);

assert.ok(ctx.huiIcon('search').startsWith('<svg class="agent-icon harness-icon" data-icon="search" width="14" height="14"'));
assert.ok(ctx.huiIcon('edit', 'popover-icon').startsWith('<svg class="agent-icon harness-icon popover-icon" data-icon="edit"'));
assert.ok(ctx.huiIcon('x"><img>').includes('data-icon="x&quot;&gt;&lt;img&gt;"'));

for (const [pri, icon] of [['urgent', 'priority-bolt'], ['high', 'priority-high'], ['medium', 'priority-medium'], ['low', 'priority-low'], ['', 'priority-medium']]) {
  const html = ctx.issuePriorityMarkup(pri);
  assert.ok(html.includes(`class="issue-priority ${pri || 'medium'}"`), html);
  assert.ok(html.includes(`data-icon="${icon}"`), html);
}

// Assignee avatars use the platform avatar component (real photo + initial fallback) instead of drawing surnames locally.
ctx.userById = id => (Number(id) === 7 ? { id: 7, loginName: 'example-maintainer', chineseName: 'Example User' } : null);
ctx.userAvatarHTML = (user, spec = 100) => {
  const loginName = user && typeof user === 'object' ? user.loginName : String(user ?? '');
  const initial = ((user && user.chineseName) || loginName || 'U')[0] || 'G';
  return `<img class="user-avatar-img" src="/api/auth/photo/${Number(spec) || 100}/${encodeURIComponent(loginName)}.png" alt=""><span class="user-avatar-text">${ctx.escapeHTML(initial)}</span>`;
};
const ownerAvatar = ctx.issueOwnerAvatar({ assigneeUserId: 7, name: 'example-maintainer(Example User)' });
assert.ok(ownerAvatar.includes('class="issue-assignee-avatar"'), ownerAvatar);
assert.ok(ownerAvatar.includes('user-avatar-img'), ownerAvatar);
assert.ok(ownerAvatar.includes('/api/auth/photo/48/example-maintainer.png'), ownerAvatar);
assert.ok(ownerAvatar.includes('>E</span>'), ownerAvatar);
assert.ok(ctx.issueOwnerAvatar({ assigneeUserId: 404 }).includes('hui-avatar is-empty'));
assert.ok(ctx.issueOwnerAvatar({ assigneeId: 'a1', assigneeType: 'agent' }).includes('hui-avatar is-agent'));
assert.ok(ctx.issueOwnerAvatar({ assigneeId: 'a1', assigneeType: 'agent' }).includes('data-icon="robot"'));
// Unassigned: show text only, without a placeholder avatar box.
assert.strictEqual(ctx.issueOwnerAvatar({}), '');

// Source badge: distinguish Gongfeng / TAPD / platform-created, matching the source filter.
ctx.metricsIssueSource = issue => String(issue?.source || issue?.externalRef?.source || '').toLowerCase();
for (const [issue, label, tone] of [
  [{ source: 'gongfeng' }, "Gongfeng", 'gongfeng'],
  [{ source: 'tapd' }, 'TAPD', 'tapd'],
  [{ source: 'local' }, "Platform", 'local'],
  [{}, "Platform", 'local'],
  [{ externalRef: { source: 'tapd' } }, 'TAPD', 'tapd'],
]) {
  assert.strictEqual(ctx.issueSourceLabel(issue), label, JSON.stringify(issue));
  const chip = ctx.issueSourceMarkup(issue);
  assert.ok(chip.includes(`class="issue-source-chip tone-${tone}"`), chip);
  assert.ok(chip.includes(`>${label}</span>`), chip);
}

assert.strictEqual(ctx.issueKeyColumnWidth([{ key: 'AF-36' }]), '76px');
assert.strictEqual(ctx.issueKeyColumnWidth([{ key: 'AF-1036' }]), '96px');
assert.strictEqual(ctx.issueKeyColumnWidth([{ key: '1010000000100012345' }]), '120px');
assert.strictEqual(ctx.issueKeyColumnWidth([{ key: '10100000001000123456789012' }]), '120px');

console.log('issues list markup ok');
