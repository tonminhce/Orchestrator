import { test } from "vitest";
import assert from "node:assert/strict";
import {
  definitionTarget,
  projectEntryTarget,
  reconcileOperation,
  visibleSidebarArtifact,
  actionName,
} from "../src/platform.js";
import { nodeConversationItems } from "../src/node-conversation.js";

test("saved clone opens the new workflow, while unconfirmed drafts never link to the source", () => {
  const artifact = {
    kind: "sop",
    draft: {
      tool: "workflows_clone",
      path: { id: "source" },
      body: { id: "copy", projectId: "Projects" },
      saved: true,
      savedResult: { id: "copy" },
    },
  };
  assert.equal(
    definitionTarget(artifact).href,
    "/?projectId=Projects#/flow/copy",
  );
  assert.equal(
    definitionTarget({
      ...artifact,
      draft: { ...artifact.draft, saved: false },
    }),
    null,
  );
  assert.equal(
    definitionTarget({ kind: "role", asset: { id: "role / one" } }, "project")
      .href,
    "/?projectId=project#/agents/role%20%2F%20one",
  );
});
test("only the matching approved node resolves a historical approval draft", () => {
  const artifact = {
    draft: {
      tool: "runs_approve",
      path: { id: "run-1" },
      body: { nodeId: "review" },
    },
  };
  assert.equal(
    reconcileOperation(artifact, [
      { id: "other", nodes: { review: { status: "succeeded" } } },
    ]),
    artifact,
  );
  assert.equal(
    reconcileOperation(artifact, [
      {
        id: "run-1",
        nodes: {
          other: { status: "succeeded" },
          review: { status: "waiting_approval" },
        },
      },
    ]),
    artifact,
  );
  const resolved = reconcileOperation(artifact, [
    { id: "run-1", nodes: { review: { status: "succeeded" } } },
  ]);
  assert.equal(resolved.draft.resolved, true);
  assert.equal(visibleSidebarArtifact(resolved), false);
  assert.equal(
    visibleSidebarArtifact({
      ...artifact,
      draft: { ...artifact.draft, decision: "rejected" },
    }),
    false,
  );
  assert.equal(artifact.draft.resolved, undefined);
  assert.equal(actionName("runs_approve"), "Approve step");
});
test("files stay at their own publication position and same-named node outputs never cross", () => {
  const files = [
    { id: "one", nodeId: "a", name: "result", attempt: 1 },
    { id: "two", nodeId: "b", name: "result", attempt: 1 },
  ];
  const node = { nodeId: "a", output: "Done" };
  const events = [
    { sequence: 1, category: "output", message: "Done" },
    {
      sequence: 2,
      category: "artifact",
      name: "artifact.published",
      attributes: { artifactId: "one" },
    },
    { sequence: 3, category: "tool", message: "Verify and continue" },
  ];
  const items = nodeConversationItems(events, files, node);
  assert.deepEqual(
    items.map((x) => x.type),
    ["reply", "artifact", "activity"],
  );
  assert.equal(items[1].artifact.id, "one");
  assert.equal(items.filter((x) => x.type === "reply").length, 1);
  assert.equal(
    nodeConversationItems([], files, node, { hasMore: true }).length,
    0,
  );
});
test("tool start/finish coalesce, mirrored hooks disappear and legacy files remain readable", () => {
  const events = [
    {
      sequence: 1,
      category: "tool",
      source: { adapter: "anthropic-stream-v1" },
      tool: { name: "Read", callId: "one" },
      message: "Read /tmp/report.md",
      phase: "start",
    },
    {
      sequence: 2,
      category: "tool",
      source: { adapter: "agent-hooks-v1" },
      tool: { name: "Read", callId: "hook-copy" },
      message: "Read",
    },
    {
      sequence: 3,
      category: "tool",
      source: { adapter: "anthropic-stream-v1" },
      tool: { name: "Read", callId: "one" },
      message: "Read done",
      phase: "finish",
    },
  ];
  const items = nodeConversationItems(
    events,
    [{ id: "legacy", nodeId: "a", name: "result" }],
    { nodeId: "a", output: "Done" },
  );
  assert.deepEqual(
    items.map((x) => x.type),
    ["activity", "reply", "artifact"],
  );
  assert.equal(items[0].event.phase, "finish");
  assert.equal(items[0].event.request, "Read /tmp/report.md");
  assert.equal(items[0].event.message, "Read done");
});

test("internal resume prompts render as acknowledgements only with a matching saved receipt", async () => {
  const { confirmationCaption } = await import("../src/api.js");
  const message = {
    role: "user",
    content:
      "Confirmed and executed agents_save. Please verify the save receipt for this draft and continue completing the original request; do not repeat the previous write, submit a draft when the next item requires confirmation, and summarize the actual result once all items are done.",
  };
  const previous = {
    role: "assistant",
    content: JSON.stringify({
      message: "",
      drafts: [{ tool: "agents_save", saved: true }],
    }),
  };
  assert.equal(
    confirmationCaption(message, previous),
    "Confirmed “Save role”. Continuing.",
  );
  assert.equal(
    confirmationCaption(message, {
      ...previous,
      content: JSON.stringify({
        message: "",
        drafts: [{ tool: "agents_save", saved: false }],
      }),
    }),
    "",
  );
  assert.equal(confirmationCaption(message, null), "");
  assert.equal(
    confirmationCaption(
      { ...message, content: "Note: " + message.content },
      previous,
    ),
    "",
  );
});
test("answered LOOP proposals render as short acknowledgements", async () => {
  const { confirmationCaption, isProposalTimeout } = await import("../src/api.js");
  const reply = (draft) => ({
    role: "assistant",
    content: JSON.stringify({ message: "", drafts: [draft] }),
  });
  const dispatch = {
    tool: "issues_dispatch",
    path: { id: "i1" },
    proposal: { reason: "Run the whole requirement through a LOOP", timing: "start" },
  };
  const declined = { role: "user", content: "No LOOP. You finish this directly." };
  assert.equal(
    confirmationCaption(declined, reply({ ...dispatch, decision: "declined" })),
    "No LOOP. Let the AI assistant do it.",
  );
  assert.equal(confirmationCaption(declined, reply(dispatch)), "");
  const expired = {
    role: "user",
    trigger: "proposal_timeout",
    content: "The LOOP suggestion timed out without confirmation. You finish this directly.",
  };
  const timedOut = reply({ ...dispatch, decision: "expired" });
  assert.equal(confirmationCaption(expired, timedOut), "");
  assert.equal(isProposalTimeout(expired, timedOut), true);
  assert.equal(isProposalTimeout({ ...expired, trigger: "" }, timedOut), false);
  assert.equal(isProposalTimeout(expired, reply(dispatch)), false);
});
test("proposal receipts saved before the LOOP rename keep their short form", async () => {
  const { confirmationCaption, isProposalTimeout } = await import("../src/api.js");
  const reply = (draft) => ({
    role: "assistant",
    content: JSON.stringify({ message: "", drafts: [draft] }),
  });
  const dispatch = {
    tool: "issues_dispatch",
    path: { id: "i1" },
    proposal: { reason: "Run the whole requirement through an SOP", timing: "start" },
  };
  const declined = { role: "user", content: "No SOP. You finish this directly." };
  assert.equal(
    confirmationCaption(declined, reply({ ...dispatch, decision: "declined" })),
    "No LOOP. Let the AI assistant do it.",
  );
  assert.equal(confirmationCaption(declined, reply(dispatch)), "");
  const expired = {
    role: "user",
    trigger: "proposal_timeout",
    content: "The SOP suggestion timed out without confirmation. You finish this directly.",
  };
  const timedOut = reply({ ...dispatch, decision: "expired" });
  assert.equal(confirmationCaption(expired, timedOut), "");
  assert.equal(isProposalTimeout(expired, timedOut), true);
  assert.equal(isProposalTimeout(expired, reply(dispatch)), false);
  // Ordinary user text that only resembles a receipt stays visible.
  assert.equal(
    confirmationCaption({ role: "user", content: "Do not use an SOP; please complete this directly" }, reply({ ...dispatch, decision: "declined" })),
    "",
  );
});
test("a project created from another project's chat links to the new project", () => {
  const draft = {
    tool: "projects_save",
    body: { id: "okr-system", name: "OKR system" },
    saved: true,
    savedResult: { id: "okr-system", name: "OKR system" },
  };
  assert.deepEqual(projectEntryTarget(draft, "skillhub"), {
    href: "/?projectId=okr-system#/collaboration",
    label: "Open project “OKR system” to continue chatting",
  });
  assert.equal(projectEntryTarget({ ...draft, saved: false }, "skillhub"), null);
  assert.equal(projectEntryTarget(draft, "okr-system"), null);
  assert.equal(
    projectEntryTarget({ tool: "agents_save", body: { id: "a" }, saved: true }),
    null,
  );
  assert.equal(
    projectEntryTarget({ tool: "projects_save", body: { id: "a b" }, saved: true, savedResult: { data: { id: "a b" } } }).href,
    "/?projectId=a%20b#/collaboration",
  );
});
