import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mergeEvents } from "../src/api.js";
import {
  groupNodeActivity,
  nodeActivityStep,
  nodeConversationItems,
} from "../src/node-conversation.js";
import {
  mergeActivity,
  savedActivity,
  activityFace,
  activityForReply,
  generationStored,
  activityTarget,
  thoughtLine,
  hasTextSegments,
  replyBlocks,
  trailingReply,
  finalReply,
  traceBlocks,
  activityGroupSummary,
  activityGroupKind,
  streamingAnswerOpen,
} from "../src/activity.js";
const event = (sequence, data) => ({ sequence, data });
test("ordered thoughts, tool updates and completion survive incremental batches without mutating prior state", () => {
  const first = mergeEvents({}, [
    event(1, { kind: "thinkingStart", at: "2026-10-27T10:00:00Z" }),
    event(2, { kind: "thinking", text: "Inspecting project" }),
    event(3, { kind: "tool", id: "one", tool: "Bash" }),
  ]);
  const second = mergeEvents(first, [
    event(4, {
      kind: "tool",
      id: "one",
      tool: "Bash",
      detail: "go test ./...",
    }),
    event(5, {
      kind: "toolDone",
      id: "one",
      failed: true,
      at: "2026-10-27T10:00:04Z",
    }),
    event(6, { kind: "thinkingStart" }),
    event(7, { kind: "thinking", text: "Fixing failure cause" }),
  ]);
  assert.deepEqual(
    second.activity.map((s) => s.kind),
    ["thinking", "tool", "thinking"],
  );
  assert.equal(second.activity[1].detail, "go test ./...");
  assert.equal(second.activity[1].failed, true);
  assert.equal(first.activity[1].detail, "");
  assert(!first.activity[1].finishedAt);
});
test("activity summaries replace internal tool names with readable subjects while retaining raw detail", () => {
  const tool = {
    kind: "tool",
    tool: "mcp__agentflow_session__agentflow__workflows_list",
    detail: "mcp__agentflow_session__agentflow__workflows_list",
  };
  assert.equal(activityFace(tool).kind, "workflow");
  assert.match(activityFace(tool).done, /LOOP/);
  assert.equal(activityTarget(tool), "");
  const schema = {
    kind: "tool",
    tool: "workbench_tool_schema",
    detail: "issues_save",
  };
  assert.equal(activityFace(schema).done, "Read tool documentation");
  assert.equal(activityTarget(schema), "");
  const open = {
    kind: "tool",
    tool: "mcp__agentflow_session__workbench_workspace_open",
    detail: '{"sandboxProfileId":"generic-docker"}',
  };
  assert.equal(activityFace(open).done, "Opened workspace");
  assert.equal(activityTarget(open), "generic-docker");
  const delivery = {
    kind: "tool",
    tool: "workbench_delivery_register",
    detail: '{"urls":["https://github.com/a/b/pull/1"],"title":"Fix login button copy"}',
  };
  assert.equal(activityFace(delivery).done, "Registered delivery");
  assert.equal(activityTarget(delivery), "Fix login button copy");
  const publish = {
    kind: "tool",
    tool: "mcp__agentflow_session__workbench_publish_artifact",
    detail: '{"path":"reports/demo.html"}',
  };
  assert.equal(activityFace(publish).done, "Published artifact");
  assert.equal(activityTarget(publish), "reports/demo.html");
  const read = {
    kind: "tool",
    tool: "Read",
    detail: '{"file_path":"/workspace/chatbot/src/App.jsx"}',
  };
  assert.equal(activityTarget(read), "App.jsx");
  assert.equal(read.detail, '{"file_path":"/workspace/chatbot/src/App.jsx"}');
  assert.equal(
    activityTarget({
      kind: "tool",
      tool: "Bash",
      detail: '{"command":"npm test"}',
    }),
    "npm test",
  );
});
test("saved activity replays distinct thinking blocks and preserves typed tool icons", () => {
  const message = {
    activity: [
      { kind: "thinking", id: "thought-1", text: "Read first" },
      { kind: "thinking", id: "thought-2", text: "Then analyze" },
      { kind: "tool", id: "read", tool: "Read", detail: "api.js" },
      { kind: "toolDone", id: "read" },
      { kind: "tool", id: "find", tool: "Grep", detail: "symbol" },
    ],
  };
  const steps = savedActivity(JSON.parse(JSON.stringify(message)));
  assert.deepEqual(steps.map((s) => s.text).slice(0, 2), ["Read first", "Then analyze"]);
  assert(steps[2].finishedAt);
  assert.equal(activityFace(steps[2]).kind, "read");
  assert.equal(activityFace(steps[3]).kind, "search");
  assert.equal(activityFace({ tool: "Edit" }).kind, "edit");
  assert.equal(
    activityFace({ tool: "workbench_workspace_command" }).kind,
    "command",
  );
});
test("last generation fallback cannot attach one reply execution to a different historical answer", () => {
  const message = {
    startedAt: "2026-10-27T10:00:00Z",
    content: '{"message":"ok"}',
  };
  const generation = {
    status: "completed",
    startedAt: "2026-10-27T10:00:00Z",
    reply: { message: "ok" },
  };
  const steps = [{ id: "read", kind: "tool" }];
  assert.deepEqual(activityForReply(message, generation, steps), steps);
  assert.deepEqual(
    activityForReply(
      { ...message, content: '{"message":"other"}' },
      generation,
      steps,
    ),
    [],
  );
  assert.deepEqual(
    activityForReply(
      { ...message, startedAt: "2026-10-26T10:00:00Z" },
      generation,
      steps,
    ),
    [],
  );
});
test("successful hidden terminal completions stay hidden and failed commands retain their state", () => {
  assert.deepEqual(
    mergeActivity([], [event(1, { kind: "toolDone", id: "hidden" })]),
    [],
  );
  const steps = mergeActivity(
    [],
    [
      event(1, { kind: "tool", id: "cmd", tool: "Bash", detail: "make test" }),
      event(2, { kind: "toolDone", id: "cmd", failed: true }),
    ],
  );
  assert.equal(steps.length, 1);
  assert.equal(steps[0].failed, true);
});

test("paragraphs stay between the tool calls that separate them", () => {
  const steps = mergeActivity(
    [],
    [
      event(1, { kind: "answer", text: "Paragraph 1" }),
      event(2, { kind: "tool", id: "a", tool: "issues_list" }),
      event(3, { kind: "toolDone", id: "a" }),
      event(4, { kind: "answer", text: "Paragraph 2" }),
    ],
  );
  assert.deepEqual(
    steps.map((step) => step.kind),
    ["text", "tool", "text"],
  );
  assert.equal(hasTextSegments(steps), true);
  assert.deepEqual(
    replyBlocks(steps).map((block) => block.type),
    ["text", "activity", "text"],
  );
  assert.equal(replyBlocks(steps)[0].text, "Paragraph 1");
  assert.equal(replyBlocks(steps)[2].text, "Paragraph 2");
  const replayed = mergeActivity(steps, [
    event(7, { kind: "answer", text: "Paragraph 1", full: true }),
  ]);
  assert.equal(replayed.filter((step) => step.kind === "text").length, 2);
  assert.equal(trailingReply("Paragraph 1\n\nParagraph 2", steps), "");
  assert.equal(trailingReply("Paragraph 1\n\nParagraph 2\n\nExtra", steps), "Extra");
  assert.equal(finalReply("Paragraph 1\n\nParagraph 2\n\nExtra", steps), "Paragraph 2\n\nExtra");
  assert.equal(finalReply("Paragraph 1Paragraph 2", steps), "Paragraph 2");
  assert.equal(finalReply("Paragraph 2\n\nParagraph 2", steps), "Paragraph 2");
  const repeated = [{ kind: "text", id: "a", text: "Got it, this is a new test conversation." }];
  assert.equal(
    finalReply("Got it, this is a new test conversation.\n\nGot it, this is a new test conversation.", repeated),
    "Got it, this is a new test conversation.",
  );
  assert.equal(
    finalReply("## Merge result\n| Item | Value |\n|---|---|", [
      { kind: "text", id: "a", text: "##Merge result|Item |Value |\n|---|---|" },
    ]),
    "## Merge result\n| Item | Value |\n|---|---|",
  );
  assert.equal(
    finalReply("First paragraph.\n\n## Merge result\n| Item |", [
      { kind: "text", id: "a", text: "First paragraph." },
      { kind: "tool", id: "t", tool: "Bash" },
      { kind: "text", id: "b", text: "##Merge result|Item |" },
    ]),
    "## Merge result\n| Item |",
  );
  assert.deepEqual(
    traceBlocks([
      { kind: "text", id: "a", text: "Got it, this is a new test conversation." },
      { kind: "tool", id: "t", tool: "Bash" },
      { kind: "text", id: "b", text: "Got it, this is a new test conversation." },
    ]).map((block) => block.type),
    ["activity"],
  );
  assert.deepEqual(
    traceBlocks(steps).map((block) => block.type),
    ["text", "activity"],
  );
  assert.equal(traceBlocks(steps)[0].text, "Paragraph 1");
  assert.equal(traceBlocks(steps)[1].steps[0].kind, "tool");
  const reset = mergeActivity(steps, [
    event(5, { kind: "answerReset" }),
    event(6, { kind: "answer", text: "Rewritten" }),
  ]);
  assert.deepEqual(
    reset.filter((step) => step.kind === "text").map((step) => step.text),
    ["Rewritten"],
  );
  assert.equal(reset.filter((step) => step.kind === "tool").length, 1);
});

test("thinking rows show a one-line headline like Codex", () => {
  assert.equal(thoughtLine("**Inspecting LOOP**\nDetails", true), "Inspecting LOOP");
  assert.equal(thoughtLine("Read LOOP list first\nThen confirm nodes", false), "Read LOOP list first");
  assert.equal(thoughtLine("Read LOOP list first\nThen confirm nodes", true), "Then confirm nodes");
  assert.equal(
    activityTarget({ kind: "thinking", text: "The user just said hello.\nReply directly.", finishedAt: "x" }),
    "The user just said hello.",
  );
  assert.equal(activityTarget({ kind: "thinking", text: "" }), "");
});

test("LOOP node events fold into one Codex-style trace per turn", () => {
  const events = [
    { sequence: 1, category: "tool", message: "Read /workspace/a/SKILL.md", timestamp: "2026-10-29T11:43:20Z", tool: { name: "Read", operation: "tool.use", callId: "r" } },
    { sequence: 2, category: "tool", message: "Read done", timestamp: "2026-10-29T11:43:21Z", tool: { name: "Read", operation: "tool.result", callId: "r", success: true } },
    { sequence: 3, category: "tool", message: "Bash pwd && ls -la", timestamp: "2026-10-29T11:43:22Z", tool: { name: "Bash", operation: "tool.use", callId: "b" } },
    { sequence: 4, category: "tool", message: "Bash exit 1", timestamp: "2026-10-29T11:43:23Z", level: "error", tool: { name: "Bash", operation: "tool.result", callId: "b", success: false } },
    { sequence: 5, category: "reasoning", message: "Let me look at the repo.\nThen test.", timestamp: "2026-10-29T11:43:25Z" },
    { sequence: 6, category: "output", message: "I'll start.", timestamp: "2026-10-29T11:43:30Z" },
    { sequence: 7, category: "tool", message: "TodoWrite {}", timestamp: "2026-10-29T11:43:31Z", tool: { name: "TodoWrite", operation: "tool.use", callId: "t" } },
  ];
  const view = groupNodeActivity(
    nodeConversationItems(events, [], { nodeId: "n" }),
    { live: true },
  );
  assert.deepEqual(view.map((item) => item.type), ["trace", "reply", "trace"]);
  const [first, , last] = view;
  assert.equal(first.live, false);
  assert.equal(first.finishedAt, "2026-10-29T11:43:30Z");
  assert.deepEqual(
    first.steps.map((s) => `${activityFace(s).done} ${activityTarget(s)}`),
    ["Read SKILL.md", "Ran pwd && ls -la", "Thought Let me look at the repo."],
  );
  assert.equal(first.steps[0].output, "");
  assert.equal(first.steps[1].failed, true);
  assert.equal(first.steps[1].output, "Bash exit 1");
  assert.equal(last.live, true);
  assert.equal(last.steps[0].finishedAt, null);
  assert.equal(activityFace(last.steps[0]).busy, "Updating plan");
});

test("saved Codex commands containing a whole HTML document open as shell steps", () => {
  const html = readFileSync(resolve(__dirname, "../../web/index.html"), "utf8");
  const command = "cat > prototype.html <<'EOF'\n" + html + "\nEOF";
  const common = { category: "tool", timestamp: "2026-10-29T11:43:20Z" };
  const events = [
    {
      ...common, sequence: 1, phase: "start", message: "cat > prototype.html …",
      tool: { name: "cat > prototype.html …", callId: "c", operation: "tool.call" },
    },
    {
      ...common, sequence: 2, phase: "finish", message: command + " Done",
      tool: { name: command, callId: "c", operation: "command_execution", success: true },
    },
  ];
  const [trace] = groupNodeActivity(nodeConversationItems(events, [], { nodeId: "n" }));
  const [step] = trace.steps;
  assert.equal(trace.steps.length, 1);
  assert.equal(step.tool, "Shell");
  assert.equal(step.detail, command);
  assert.equal(activityTarget(step), "cat > prototype.html <<'EOF'");
  assert.equal(step.output, "");
  assert.equal(step.finishedAt, common.timestamp);
  const clipped = nodeActivityStep({ ...events[1], message: command.slice(0, 100) + "…" });
  assert.equal(clipped.output, "");
  assert.equal(clipped.detail, command);

  const failure = nodeActivityStep({
    ...events[1], message: "Shell failed: disk full",
    tool: { name: "Shell", command, operation: "command_execution", success: false },
  });
  assert.equal(failure.detail, command);
  assert.equal(failure.output, "Shell failed: disk full");
  assert.equal(failure.failed, true);
});

test("only a literal tool name and its optional completion marker are hidden", () => {
  const tool = { name: "read.[file]+", operation: "tool.result" };
  const output = (message) =>
    nodeActivityStep({ category: "tool", tool, message, request: "read file" }).output;
  for (const message of ["READ.[FILE]+", "read.[file]+ done", "Read.[File]+\tDoNe"]) {
    assert.equal(output(message), "");
  }
  for (const message of ["readXfile done", "read.[file]+ done: notes.txt", "read.[file]+ failed"]) {
    assert.equal(output(message), message);
  }
});

test("tool rounds fold into one summary and only the trailing round stays active", () => {
  const steps = [
    { id: "t1", kind: "text", text: "Check frontend code first" },
    { id: "th", kind: "thinking", text: "Inspect components", finishedAt: "done" },
    { id: "a", kind: "tool", tool: "Bash", detail: "grep -rn x", finishedAt: "done" },
    { id: "b", kind: "tool", tool: "Bash", detail: "sed -n 1,9p a.js", finishedAt: "done" },
    { id: "c", kind: "tool", tool: "Read", detail: "src/a.js", finishedAt: "done" },
  ];
  const running = traceBlocks(steps, { live: true });
  assert.deepEqual(running.map((block) => block.type), ["text", "activity"]);
  assert.equal(streamingAnswerOpen(steps), false);
  assert.equal(running[1].active, true);
  assert.equal(running[1].steps.length, 4);
  assert.equal(activityGroupSummary(running[1].steps), "Ran commands, Read files");
  assert.equal(
    activityGroupSummary(running[1].steps, { active: true }),
    "Running commands, Reading files",
  );
  assert.equal(activityGroupKind(running[1].steps), "command");
  // A new paragraph after the round closes it.
  const moved = traceBlocks([...steps, { id: "t2", kind: "text", text: "Found it" }], {
    live: true,
  });
  assert.equal(moved[1].active, false);
  assert.equal(traceBlocks(steps)[0].active, false);
  assert.equal(activityGroupSummary([steps[1]]), "Thought");
  const many = ["Bash", "Read", "Grep", "Edit", "WebFetch"].map((tool, i) => ({
    id: `m${i}`,
    kind: "tool",
    tool,
  }));
  assert.equal(
    activityGroupSummary(many),
    "Ran commands, Read files, Searched and more",
  );
});

test("quick retries with matching timestamps keep generation identities separate", () => {
  const message = {
    role: "assistant", generationId: "failed-turn",
    startedAt: "2026-11-13T10:00:00Z", content: '{"message":"ok"}',
  };
  const generation = {
    id: "retry-turn", status: "completed",
    startedAt: message.startedAt, reply: { message: "ok" },
  };
  assert.equal(generationStored([message], generation), false);
  assert.deepEqual(activityForReply(message, generation, [{ kind: "tool", id: "new-tool" }]), []);
  assert.equal(generationStored([{ ...message, generationId: generation.id }], generation), true);
});
