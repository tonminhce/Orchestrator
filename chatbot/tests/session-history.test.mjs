import { test } from "vitest";
import assert from "node:assert/strict";
import { emptyRunConversation, groupSessionHistory, idleRunConversation, scheduledSession } from "../src/session-history.js";

const projects = [
  { id: "mall", name: "Points Mall" },
  { id: "pay", name: "Payments" },
  { id: "mall-copy", name: "Points Mall" },
];
const session = (id, projectId, day, extra = {}) => ({
  id,
  title: id,
  projectId,
  updatedAt: `2026-10-${day}T00:00:00Z`,
  ...extra,
});
const sessions = [
  session("Mall old session", "mall", 20),
  session("Personal session", "", 29),
  session("Payments new session", "pay", 28),
  session("Mall new session", "mall", 27),
  session("Mall archived", "mall", 29, { archived: true }),
  session("Same-name project session", "mall-copy", 21),
  session("Unloaded project session", "missing", 22),
];

test("scheduled sessions are marked by source, with a legacy title fallback", () => {
  assert.equal(scheduledSession({ source: "scheduled", title: "Any" }), true);
  assert.equal(scheduledSession({ source: "chat", title: "Scheduled · Repo & LOOP classification" }), false);
  assert.equal(scheduledSession({ source: "sop", title: "Any" }), false);
  assert.equal(scheduledSession({ title: "Scheduled · Repo & LOOP classification" }), true);
  assert.equal(scheduledSession({ shared: true, title: "Scheduled · Shared run" }), false);
  assert.equal(scheduledSession({ title: "Regular chat" }), false);
  assert.equal(scheduledSession(null), false);
});

test("history is separated by project ID in one fixed order", () => {
  const groups = groupSessionHistory(sessions, projects, {
    archived: false,
    pinned: ["Mall old session"],
  });
  // Personal conversation first, then the project list order, then projects not in the list.
  assert.deepEqual(
    groups.map((group) => group.projectId),
    ["", "mall", "pay", "mall-copy", "missing"],
  );
  assert.deepEqual(
    groups[1].sessions.map((row) => row.id),
    ["Mall old session", "Mall new session"],
  );
  assert.equal(groups[3].name, "Points Mall");
  assert.equal(groups[4].name, "missing");
  assert.equal(groups[0].name, "Personal conversation");
  assert.equal(sessions[0].id, "Mall old session");
});

test("project order follows the project list, not the latest reply", () => {
  const groups = groupSessionHistory(
    sessions,
    [
      { id: "pay", name: "Payments" },
      { id: "mall", name: "Points Mall" },
    ],
    { archived: false },
  );
  // "Mall new session" is the newest row but Payments still comes first.
  assert.deepEqual(
    groups.map((group) => group.projectId),
    ["", "pay", "mall", "mall-copy", "missing"],
  );
});

test("archive and search retain project boundaries and omit empty groups", () => {
  const archived = groupSessionHistory(sessions, projects, { archived: true });
  assert.deepEqual(
    archived.map((group) => group.projectId),
    ["mall"],
  );
  assert.deepEqual(
    archived[0].sessions.map((row) => row.id),
    ["Mall archived"],
  );
  const search = groupSessionHistory(sessions, projects, {
    query: "  payments  ",
  });
  assert.deepEqual(
    search.map((group) => group.projectId),
    ["pay"],
  );
  const byTitle = groupSessionHistory(sessions, projects, {
    query: "New session",
    archived: false,
  });
  assert.deepEqual(
    byTitle.map((group) => group.projectId),
    ["mall", "pay"],
  );
  assert.deepEqual(
    groupSessionHistory(sessions, projects, { query: "nonexistent" }),
    [],
  );
});

test("personal view keeps its own group without treating unknown projects as personal", () => {
  const groups = groupSessionHistory(sessions, []);
  assert.equal(groups[0].name, "Personal conversation");
  assert.equal(groups[0].sessions.length, 1);
  assert.equal(groups.find((group) => group.projectId === "mall").name, "mall");
});

test("only finished runs nobody talked in count as idle", () => {
  const rows = [
    session("Regular session", "mall", 27),
    session("sop-a", "mall", 28, { shared: true, runId: "run-a", messageCount: 0, runStatus: "succeeded" }),
    session("sop-b", "mall", 29, { shared: true, runId: "run-b", messageCount: 2, runStatus: "succeeded" }),
    session("sop-c", "mall", 30, { shared: true, runId: "run-c", messageCount: 0, runStatus: "waiting" }),
    session("sop-d", "mall", 30, { shared: true, runId: "run-d", messageCount: 0, runStatus: "failed" }),
    session("sop-e", "mall", 30, { shared: true, runId: "run-e", messageCount: 0, runStatus: "cancelled" }),
    session("sop-f", "mall", 30, { shared: true, runId: "run-f", runStatus: "succeeded" }),
    session("sop-branch-x", "mall", 31, { shared: true, runId: "run-b", messageCount: 0, runStatus: "succeeded" }),
  ];
  assert.equal(emptyRunConversation(rows[1]), true);
  assert.equal(emptyRunConversation(rows[2]), false);
  assert.equal(emptyRunConversation(rows[0]), false);
  assert.deepEqual(
    rows.filter(idleRunConversation).map((row) => row.id),
    // sop-f: an unread message count never hides a run.
    ["sop-a", "sop-e"],
  );
  // Grouping itself no longer splits run conversations out.
  const groups = groupSessionHistory(rows, projects);
  assert.equal(groups[0].sessions.length, rows.length);
  assert.equal(groups[0].runSessions, undefined);
});

test("search also matches the LOOP of a run conversation", () => {
  const run = session("sop-a", "mall", 28, { shared: true, runId: "run-a", displayTitle: "#7 Fix login failure", sopName: "Generic backend delivery" });
  const groups = groupSessionHistory([run, session("Other", "mall", 27)], projects, { query: "backend delivery" });
  assert.deepEqual(groups[0].sessions.map((row) => row.id), ["sop-a"]);
});
