import { useEffect, useMemo, useState } from "react";
import { api, parseReply } from "./api.js";
import { uiText } from "./display-copy.js";

export const loopRunStatus = {
  succeeded: "done", running: "Running", waiting: "Needs review",
  waiting_approval: "Needs review", pending: "Pending", queued: "Pending",
  failed: "Failed", canceled: "Cancelled", cancelled: "Cancelled",
  skipped: "Skipped", paused: "Paused",
};

export function loopRunStatusLabel(item, { step = false } = {}) {
  if (item?.pauseRequested) return loopRunStatus.paused;
  if (step && item?.status === "waiting_approval" && /paused by user/i.test(item.activity || ""))
    return loopRunStatus.paused;
  if (step && item?.status === "succeeded")
    return /^(?:manually passed|passed by operator|skipped by operator)/i.test(item.activity || "")
      ? uiText("Skipped manually", "Skipped manually")
      : uiText("Finished", "Execution finished");
  return loopRunStatus[item?.status] || item?.status;
}

export function openLoopRun(runId) {
  if (window.parent !== window) {
    window.parent.postMessage(
      { type: "agentflow-chat-open-view", view: "runs", runId },
      location.origin,
    );
  } else location.href = `/#/runs/${encodeURIComponent(runId)}`;
}

export function runFailureGuidance(node) {
  if (!["failed", "waiting_approval"].includes(node?.status)) return null;
  const error = node.error || "";
  const kind = node.recoveryState || node.failureKind || (/origin differs from the frozen clone url/i.test(error)
    ? "repository_snapshot_mismatch"
    : !node.gateResult && /(?:^|\b)(?:clear )?submit_gate_result|without a terminal result/i.test(error)
      ? "missing_node_result"
      : "");
  if (kind === "repository_snapshot_mismatch") return {
    kind,
    reason: "The repository address connected to the workspace differs from the address saved when this run started.",
    next: "If the project binding changed, start a new run with the current settings. Retrying the original run or updating the LOOP definition still uses the repository saved at start. If the binding did not change, fix the workspace and retry."
  };
  if (kind === "missing_node_result") return {
    kind,
    reason: "The executor exited before submitting a verifiable node result, so the flow stopped here.",
    next: "Review this run's artifacts and worker logs, then retry the current node. If it keeps happening, check the role and gate settings."
  };
  return null;
}

// runProblems lists what a person has to act on: failed nodes with their
// error and human gates with what they wait for. Mirrors assistantRunProblems
// in internal/httpapi/assistant_run_view.go.
export function runProblems(run) {
  if (
    !run?.nodes ||
    ["succeeded", "canceled", "cancelled"].includes(run.status)
  )
    return [];
  const defs = run.workflowSnapshot?.nodes || [];
  const ids = [
    ...defs.map((n) => n.id),
    ...Object.keys(run.nodes)
      .filter((id) => !defs.some((n) => n.id === id))
      .sort(),
  ];
  const out = [];
  for (const id of ids) {
    const node = run.nodes[id];
    if (!node || !["failed", "waiting_approval"].includes(node.status))
      continue;
    const def = defs.find((n) => n.id === id) || {};
    const gate = node.gateResult || {};
    const recovery = run.pauseRequested ? null : runFailureGuidance(node);
    let reason = "";
    if (recovery) reason = recovery.reason;
    else if (node.status === "failed")
      reason =
        (node.error || "").trim() ||
        (gate.reason || "").trim() ||
        "The node failed without a recorded error. Open the node to see what it did.";
    else
      reason =
        [gate.reason, gate.actionRequired]
          .map((s) => (s || "").trim())
          .filter(Boolean)
          .join("; Action required: ") ||
        (node.error || "")
          .replace(/^\s*agent requested human confirmation:\s*/i, "")
          .trim() ||
        (def.type === "approval"
          ? approvalWaitReason(run, id)
          : "Awaiting human approval");
    const waiting = node.status === "waiting_approval" && !recovery && !run.pauseRequested;
    if (node.status === "waiting_approval" && !waiting && !recovery) continue;
    out.push({
      key: [run.id, id, node.attempt, node.reworkCount, node.status].join(":"),
      runId: run.id,
      nodeId: id,
      nodeName: def.name || id,
      kind: waiting ? "waiting_approval" : "failed",
      // approval: a gate set in the LOOP; agent: the agent asked a person.
      ...(waiting
        ? { gate: def.type === "approval" ? "approval" : "agent" }
        : {}),
      reason,
      ...(recovery ? { recovery, technicalDetail: node.error } : {}),
      expected: {
        status: node.status,
        attempt: node.attempt || 0,
        reworkCount: node.reworkCount || 0,
      },
    });
  }
  return out;
}
// approvalWaitReason explains why an approval (human gate) node stops the run.
// Mirrors domain.ApprovalWaitReason in internal/domain/approval_reason.go.
export function approvalWaitReason(run, nodeId) {
  const wf = run?.workflowSnapshot || {};
  const nodes = wf.nodes || [];
  const edges = wf.edges || [];
  const index = nodes.findIndex((n) => n.id === nodeId);
  if (index < 0) return uiText("Awaiting human approval", "Waiting for human approval");
  const node = nodes[index];
  const name = (id) => nodes.find((n) => n.id === id)?.name || id;
  let upstream = edges
    .filter((e) => e.target === nodeId && e.source)
    .map((e) => e.source);
  let downstream = edges
    .filter((e) => e.source === nodeId && e.target)
    .map((e) => e.target);
  if (!edges.length) {
    upstream = index > 0 ? [nodes[index - 1].id] : [];
    downstream = index + 1 < nodes.length ? [nodes[index + 1].id] : [];
  }
  const completedUpstream = upstream
    .filter((id) => run?.nodes?.[id]?.status === "succeeded");
  const title = (wf.name || "").trim();
  const instructions = (node.taskPrompt || "").trim();
  const quote = (id) => `“${name(id)}”`;
  const workflow = title ? `The LOOP “${title}”` : "This LOOP";
  const ready = completedUpstream.length
    ? ` Review the results from ${completedUpstream.map(quote).join(", ")}.`
    : "";
  const next = downstream.length
    ? ` Approving continues to ${downstream.map(quote).join(", ")}.`
    : " Approving completes the run.";
  const rework = node.rejectTo ? ` Send the work back to ${quote(node.rejectTo)} if it needs changes.` : "";
  const requirements = instructions ? ` Approval requirements: ${instructions}` : "";
  return `${workflow} is waiting for approval at this step.${ready}${next}${rework}${requirements}`;
}
export function conversationRunIDs(session) {
  const ids = new Set();
  const add = (id) => {
    if (typeof id === "string" && /^run-[\w-]+$/.test(id)) ids.add(id);
  };
  add(session?.runId);
  for (const message of session?.messages || []) {
    (message.runIds || []).forEach(add);
    for (const asset of message.assets || [])
      if (asset.kind === "run") add(asset.id);
    for (const ref of message.references || [])
      if (ref.type === "run") add(ref.id);
    if (message.role !== "assistant") continue;
    const reply = parseReply(message);
    for (const draft of reply.drafts || []) {
      if (
        !draft.saved ||
        !["runs_start", "issues_dispatch", "runs_retry"].includes(draft.tool)
      )
        continue;
      const result = draft.savedResult?.data || draft.savedResult;
      add(result?.runId);
      add(result?.id);
    }
    // Historical replies predate runIds metadata. Resolve only explicit run IDs,
    // then verify each against the server and the conversation's project.
    for (const match of (reply.message || "").matchAll(/\brun-[a-zA-Z0-9_-]+/g))
      add(match[0]);
  }
  return [...ids];
}

// A retired free-collaboration run or a chat workspace is where the assistant edits
// files, not a LOOP: it has no nodes and never finishes, so the panel's
// "LOOP runs" list showed it as "Waiting · 0/0 steps" — even for a conversation
// that is itself such a run. None of them are listed.
export function isConversationWorkspaceRun(run) {
  return Boolean(
    run &&
      (run.workflowId === "free-collaboration" ||
        run.workflowId === "conversation-workspace" ||
        run.kind === "workspace"),
  );
}

export function useConversationRuns(session, refreshKey = 0) {
  const [state, setState] = useState({ sessionId: null, runs: [] });
  const ids = useMemo(() => conversationRunIDs(session), [session]);
  const key = ids.join(",");
  useEffect(() => {
    let current = true,
      timer;
    setState((old) => ({
      sessionId: session?.id,
      runs:
        old.sessionId === session?.id
          ? old.runs.filter((r) => ids.includes(r.id))
          : [],
    }));
    const load = async () => {
      const rows = await Promise.allSettled(
        ids.map((id) => api(`/api/runs/${encodeURIComponent(id)}`)),
      );
      if (!current) return;
      const runs = rows
        .filter((r) => r.status === "fulfilled")
        .map((r) => r.value)
        .filter(
          (run) =>
            (!session?.projectId ||
              run.executionContext?.projectId === session.projectId) &&
            !isConversationWorkspaceRun(run),
        );
      setState({ sessionId: session?.id, runs });
      if (
        runs.some(
          (run) =>
            !["succeeded", "failed", "canceled", "cancelled"].includes(
              run.status,
            ),
        )
      )
        timer = setTimeout(load, 2500);
    };
    if (ids.length) void load();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [session?.id, session?.projectId, session?.updatedAt, key, refreshKey]);
  return state.sessionId === session?.id ? state.runs : [];
}
