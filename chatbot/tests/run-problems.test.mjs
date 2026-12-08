import { test } from "vitest";
import assert from "node:assert/strict";
import { runProblems } from "../src/runs.js";
import { CREDENTIAL_GUIDES, credentialHint } from "../src/credentials.js";

const run = (status, nodes) => ({
  id: "run-1",
  status,
  workflowSnapshot: {
    name: "Generic backend delivery LOOP",
    nodes: [
      { id: "design", name: "Design the approach", type: "agent" },
      { id: "mr", name: "Submit MR", type: "agent" },
      { id: "approve", name: "Release approval", type: "approval" },
    ],
  },
  nodes,
});

test("failed and waiting nodes surface with the reason in workflow order", () => {
  const problems = runProblems(
    run("failed", {
      approve: { status: "waiting_approval", attempt: 1 },
      mr: {
        status: "waiting_approval",
        attempt: 1,
        error: "agent requested human confirmation: Push rejected",
        gateResult: {
          reason: "Run account lacks write permission",
          actionRequired: "Add as Developer",
        },
      },
      design: {
        status: "failed",
        attempt: 2,
        reworkCount: 0,
        error:
          "repository checkout: git clone https://git.example.com/a/b.git: exit status 128 (fatal: could not read Username for 'https://git.example.com': terminal prompts disabled)",
      },
    }),
  );
  assert.deepEqual(
    problems.map((p) => [p.nodeName, p.kind]),
    [
      ["Design the approach", "failed"],
      ["Submit MR", "waiting_approval"],
      ["Release approval", "waiting_approval"],
    ],
  );
  assert.deepEqual(
    problems.map((p) => p.gate),
    [undefined, "agent", "approval"],
  );
  assert.equal(
    problems[1].reason,
    "Run account lacks write permission; Action required: Add as Developer",
  );
  assert.equal(
    problems[2].reason,
    "The LOOP “Generic backend delivery LOOP” is waiting for approval at this step. Approving completes the run.",
  );
  assert.deepEqual(problems[0].expected, {
    status: "failed",
    attempt: 2,
    reworkCount: 0,
  });
  const hint = credentialHint(problems[0].reason);
  assert.equal(hint?.field, "gitToken");
  assert.match(
    CREDENTIAL_GUIDES.gitToken.steps.join(""),
    /Contents and Pull requests/,
  );
});

test("finished runs and healthy nodes raise nothing", () => {
  assert.deepEqual(
    runProblems(run("canceled", { design: { status: "failed" } })),
    [],
  );
  assert.deepEqual(
    runProblems(run("running", { design: { status: "running" } })),
    [],
  );
  assert.deepEqual(runProblems(null), []);
});

test("engine credential messages map to the owner's setting", () => {
  for (const [text, field] of [
    [
      "The run owner has not configured a Git Token and cannot clone the repository. Ask the owner to configure it under Personal settings -> GitHub Git Token.",
      "gitToken",
    ],
    [
      "The current assignee has not configured a CodeBuddy API Key: configure it in Personal settings first.",
      "codeBuddyApiKey",
    ],
  ]) {
    const hint = credentialHint(text);
    assert.equal(hint?.field, field, text);
    assert.equal(hint.owner, true, text);
    assert.ok(CREDENTIAL_GUIDES[field].url, field);
  }
});

test("approval reason names completed upstream, downstream, rework and instructions", async () => {
  const { approvalWaitReason } = await import("../src/runs.js");
  const run = {
    workflowSnapshot: {
      name: "Generic backend delivery LOOP",
      nodes: [
        { id: "impl", name: "Implement" },
        { id: "test", name: "Testing" },
        {
          id: "gate",
          name: "Release approval",
          type: "approval",
          rejectTo: "impl",
          taskPrompt: "Check the test report and MR change scope",
        },
        { id: "release", name: "Publish" },
      ],
      edges: [
        { source: "impl", target: "gate" },
        { source: "test", target: "gate" },
        { source: "gate", target: "release" },
      ],
    },
    nodes: { impl: { status: "succeeded" }, test: { status: "succeeded" } },
  };
  // Same expectation as TestApprovalWaitReason in internal/domain.
  const reason =
    "The LOOP “Generic backend delivery LOOP” is waiting for approval at this step. Review the results from “Implement”, “Testing”. Approving continues to “Publish”. Send the work back to “Implement” if it needs changes. Approval requirements: Check the test report and MR change scope";
  assert.equal(approvalWaitReason(run, "gate"), reason);
  run.nodes.impl.status = "skipped";
  assert.equal(
    approvalWaitReason(run, "gate"),
    reason.replace("“Implement”, ", ""),
  );
});
