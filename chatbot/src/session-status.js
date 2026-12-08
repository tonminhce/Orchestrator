const states = {
  running: { state: "running", label: "Replying", icon: "arc-spinner", busy: true },
  // An external write is paused until the speaker answers: a still clock, not
  // a spinner, because nothing is running while the turn waits for a person.
  waiting_approval: { state: "waiting_approval", label: "Awaiting approval", icon: "pending-approval" },
  // Completed replies no longer show a checkmark: the sidebar only highlights
  // in-progress, failed, and awaiting-input states, avoiding a checkmark on every row.
  completed: { state: "completed", label: "Reply finished" },
  failed: { state: "failed", label: "Reply failed", icon: "alert" },
  // Manual stop, like completion, is a terminal state: the sidebar stops showing
  // the stop square so stopped conversations don't keep a clickable-looking stop icon.
  cancelled: { state: "cancelled", label: "Reply stopped" },
  interrupted: { state: "interrupted", label: "Reply interrupted", icon: "warning" },
  idle: { state: "idle", label: "No reply in progress", icon: "chat" },
};

// A generation describes a model reply, never the completion of a project/task.
// Only the selected session supplies live generation/submission information.
// Pending external writes only count while a turn is still running: once it
// ends there is nothing left to approve.
export function sessionReplyStatus(session, { generation, busy = false, approvalCount = 0 } = {}) {
  const matching = generation && (!generation.sessionId || generation.sessionId === session.id);
  const value = busy
    ? approvalCount > 0
      ? "waiting_approval"
      : "running"
    : (matching && generation.status) || session.generationStatus;
  return states[value === "canceled" ? "cancelled" : value] || states.idle;
}

// A completed reply the reader has not opened yet carries a blue dot, as in
// Codex; once read, a completed row is quiet again.
const unreadState = { state: "unread", label: "Unread reply", dot: true };

export function sidebarReplyStatus(status, unread = false) {
  return unread && status.state === "completed" ? unreadState : status;
}

// Run sessions only earn a chip while something needs the reader: a running
// LOOP, a run waiting for a person, or a failure. Finished runs stay quiet; the
// title already says which LOOP they belong to.
const runStates = {
  running: { state: "running", label: "Running" },
  waiting: { state: "waiting", label: "Todo" },
  failed: { state: "failed", label: "Failed" },
};

export function runSessionState(session) {
  if (!session?.shared || !session?.runId) return null;
  const state = runStates[session.runStatus];
  if (!state) return null;
  return { ...state, label: session.runStatusLabel || state.label };
}

// The title someone gave the conversation, or "" while it still carries the
// default "New chat" the server stores on creation. Only a given title is user text.
export function sessionName(session) {
  const title = session?.displayTitle || session?.title || "";
  if (session?.parentSessionId && !session.titleEdited && title.startsWith("Branch ·  ")) {
    return `Branch · ${title.slice("Branch ·  ".length)}`;
  }
  return title === "New chat" && !session?.displayTitle && !session?.titleEdited ? "" : title;
}

// The hover text of a history row. A run conversation's title says what the
// run does, so its LOOP and run state are named here instead of in the row.
export function sessionTooltip(session, { projectName = "", replyLabel = "" } = {}) {
  const run = Boolean(session?.shared && session?.runId);
  const title = sessionName(session) || "New chat";
  const sop = run && session.sopName && !title.includes(session.sopName) ? session.sopName : "";
  return [title, projectName, sop, run ? session.runStatusLabel || replyLabel : replyLabel]
    .filter(Boolean)
    .join(" · ");
}
