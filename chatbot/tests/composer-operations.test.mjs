import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mentionAt, insertMention } from "../src/mentions.js";
import {
  operationValidation,
  reviewedOperation,
  operationSummary,
  operationError,
  repositoryIds,
  operationReferenceLookups,
  operationReferenceProject,
} from "../src/operations.js";
import { actionName } from "../src/platform.js";
import { collectArtifacts } from "../src/api.js";

test("mentions replace only the active token and retain the surrounding user text", () => {
  const text = "Check @Layout(next)";
  const range = mentionAt(text, 13);
  assert.deepEqual(range, { start: 6, end: 13, query: "Layout" });
  assert.deepEqual(insertMention(text, range, { name: "Layout LOOP" }), {
    text: "Check @Layout LOOP (next)",
    caret: 19,
  });
  assert.equal(mentionAt("mail@example.com", 16), null);
  assert.equal(mentionAt("@Layout LOOP next", 14, [{ name: "Layout LOOP" }]), null);
  assert.deepEqual(
    mentionAt("@Layout LOOP next @Ro", 21, [{ name: "Layout LOOP" }]),
    { start: 18, end: 21, query: "Ro" },
  );
});
const draft = {
  tool: "issues_import_tapd",
  body: {
    projectId: "p",
    url: "https://tapd.example/story/1",
    repositoryIds: [],
  },
};
test("TAPD import requires the target project, link and an explicit repository", () => {
  assert.match(operationValidation(draft), /code repository/);
  assert.match(
    operationValidation({ ...draft, body: { ...draft.body, url: 123 } }),
    /link/,
  );
  assert.match(
    operationValidation({ ...draft, body: { url: "url" } }),
    /project/,
  );
  assert.equal(
    operationValidation({
      ...draft,
      body: { ...draft.body, repositoryId: "r" },
    }),
    "",
  );
  assert.deepEqual(
    repositoryIds({ repositoryId: " r ", repositoryIds: ["r", "", null] }),
    ["r"],
  );
});
test("confirmation applies only the reviewed repository change, leaving the original draft untouched", () => {
  const reviewed = reviewedOperation(draft, {
    expected: {
      body: { url: draft.body.url, repositoryIds: [], projectId: "p" },
      tool: draft.tool,
    },
    bodyPatch: { repositoryIds: ["r"], projectId: "another" },
  });
  assert.equal(reviewed.body.projectId, "p");
  assert.deepEqual(reviewed.body.repositoryIds, ["r"]);
  assert.deepEqual(draft.body.repositoryIds, []);
  assert.throws(() => reviewedOperation(draft), /code repository/);
  assert.throws(
    () =>
      reviewedOperation(
        { ...draft, body: { ...draft.body, projectId: "changed" } },
        { expected: draft, bodyPatch: { repositoryIds: ["r"] } },
      ),
    /changed/,
  );
});
test("operation summaries identify the action, real project and target instead of a generic platform operation", () => {
  const summary = operationSummary(
    { ...draft, body: { ...draft.body, repositoryIds: ["r"] } },
    {
      projects: [{ id: "p", name: "Payments" }],
      references: [{ type: "repository", id: "r", name: "Backend repo" }],
    },
  );
  assert.equal(summary.title, "Import TAPD requirement");
  assert.deepEqual(summary.fields.slice(0, 3), [
    ["Projects", "Payments"],
    ["TAPD link", draft.body.url],
    ["Repos", "Backend repo"],
  ]);
  assert.equal(actionName("mcp_servers_save"), "SaveMCP service");
  assert.equal(actionName("unknown_tool"), "Run unknown_tool");
  assert.equal(
    operationError('{"error":"Select at least one repository"}'),
    "Select at least one repository",
  );
  assert.equal(operationError("Connection failed"), "Connection failed");
});
test("a new project drafted inside another project's chat is not shown as belonging to it", () => {
  const projects = [{ id: "skillhub", name: "SkillHub" }];
  // Drafts stored before the fix still carry the session project in the body.
  for (const body of [
    { id: "okr", name: "OKR system" },
    { id: "okr", name: "OKR system", projectId: "skillhub" },
  ]) {
    const summary = operationSummary(
      { tool: "projects_save", body },
      { projects, projectId: "skillhub" },
    );
    assert.equal(
      summary.fields.find(([label]) => label === "Projects"),
      undefined,
    );
    assert.deepEqual(summary.fields.slice(0, 2), [
      ["Name", "OKR system"],
      ["Target", "okr"],
    ]);
    assert.match(summary.effect, /Creates a standalone project/);
  }
  assert.match(
    operationSummary(
      { tool: "projects_save", body: { id: "skillhub", name: "SkillHub" } },
      { projects, projectId: "skillhub" },
    ).effect,
    /Changes this project's settings/,
  );
  // A new project is bound to the generic backend LOOP unless one is chosen;
  // the card says so, so the reply cannot claim "not bound".
  const sopOf = (body, references = []) =>
    operationSummary({ tool: "projects_save", body }, { projects, references, projectId: "skillhub" })
      .fields.find(([label]) => label === "LOOP")?.[1];
  assert.equal(sopOf({ id: "okr", name: "OKR system" }), "Generic backend delivery LOOP (default)");
  assert.equal(
    sopOf({ id: "okr", name: "OKR system" }, [{ type: "sop", id: "generic-backend-delivery", name: "Generic backend delivery LOOP (Orqestra)" }]),
    "Generic backend delivery LOOP (Orqestra) (default)",
  );
  assert.equal(
    sopOf({ id: "okr", name: "OKR system", workflowId: "generic-frontend-delivery" }, [{ type: "sop", id: "generic-frontend-delivery", name: "Generic frontend delivery LOOP" }]),
    "Generic frontend delivery LOOP",
  );
  assert.equal(sopOf({ id: "skillhub", name: "SkillHub" }), undefined);
  // Project-scoped resources still show the session project.
  assert.deepEqual(
    operationSummary(
      { tool: "agents_save", body: { id: "a", name: "A" } },
      { projects, projectId: "skillhub" },
    ).fields[0],
    ["Projects", "SkillHub"],
  );
});
test("every write tool's card shows the chat's project only for project resources", () => {
  // The scope table lives with the backend guard test, so a tool classified
  // there (and a new global tool) cannot drift from what the card shows.
  const goTest = readFileSync(
    resolve(process.cwd(), "../internal/httpapi/assistant_draft_scope_test.go"),
    "utf8",
  );
  const scopes = [...goTest.matchAll(/^\s*"([a-z_]+)":\s*"(global|project|none)",$/gm)];
  assert.ok(scopes.length > 10, "scope table not found");
  const projects = [{ id: "skillhub", name: "SkillHub" }];
  for (const [, tool, scope] of scopes) {
    if (scope === "none") continue;
    for (const body of [
      { id: "x", name: "X" },
      { id: "x", name: "X", projectId: "skillhub" },
    ]) {
      const row = operationSummary(
        { tool, body },
        { projects, projectId: "skillhub" },
      ).fields.find(([label]) => label === "Projects");
      if (scope === "global") assert.equal(row, undefined, tool);
      else assert.deepEqual(row, ["Projects", "SkillHub"], tool);
    }
  }
});
test("a requirement saved without a LOOP says so instead of naming the LOOP it drops", () => {
  const references = [{ type: "sop", id: "wf", name: "Backend delivery LOOP" }];
  const sopOf = (body) =>
    operationSummary(
      {
        tool: "issues_save",
        body: { projectId: "p", title: "Export CSV", ...body },
      },
      { references },
    ).fields.find(([label]) => label === "LOOP")?.[1];
  assert.equal(sopOf({ sopMode: "none", workflowId: "wf" }), "No LOOP");
  assert.equal(sopOf({ workflowId: "wf" }), "Backend delivery LOOP");
  assert.equal(sopOf({}), undefined);
});

test("a requirement card shows the title it saves, not a name the model added", () => {
  // Issues have no name field: PUT /api/issues stores the title and drops "name".
  const draft = {
    tool: "issues_save",
    body: { id: "sw-currency-round", name: "sw-currency-round", projectId: "p", title: "Round currency amounts by currency precision" },
  };
  const fields = Object.fromEntries(operationSummary(draft, { projects: [] }).fields);
  assert.equal(fields["Name"], "Round currency amounts by currency precision");
  const [card] = collectArtifacts({ messages: [{ role: "assistant", content: JSON.stringify({ message: "", drafts: [draft] }) }] })
    .filter((a) => a.kind === "operation");
  assert.equal(card.name, "Round currency amounts by currency precision");
  // Other resources are still named by their name field.
  const loop = { tool: "workflows_save", body: { id: "wf", name: "Backend delivery", title: "ignored" } };
  assert.equal(Object.fromEntries(operationSummary(loop, { projects: [] }).fields)["Name"], "Backend delivery");
});

test("confirmation cards name the LOOP, repositories and target instead of internal IDs", () => {
  const projects = [{ id: "unitkit", name: "unitkit audit" }];
  const references = [
    { type: "sop", id: "sop-mx2wdu0t-00nl", name: "Backend delivery LOOP" },
    { type: "repository", id: "repo-1796", name: "orqestra-sweep" },
    { type: "issue", id: "gh-repo-1796-3", name: "wrap_words should force line breaks for extra-long words" },
    { type: "run", id: "run-1", name: "Bugfix LOOP · run-1" },
  ];
  const fields = (draft) =>
    Object.fromEntries(
      operationSummary(draft, { projects, references, projectId: "unitkit" }).fields,
    );
  // Editing a synced requirement: the LOOP and repository are names, and the
  // target that only repeats the title is dropped.
  const edit = fields({
    tool: "issues_save",
    body: {
      id: "gh-repo-1796-3",
      projectId: "unitkit",
      title: "wrap_words should force line breaks for extra-long words",
      repositoryId: "repo-1796",
      workflowId: "sop-mx2wdu0t-00nl",
    },
  });
  assert.equal(edit["LOOP"], "Backend delivery LOOP");
  assert.equal(edit["Repos"], "orqestra-sweep");
  assert.equal(edit["Target"], undefined);
  // Dispatching a requirement names it.
  assert.equal(
    fields({ tool: "issues_dispatch", path: { id: "gh-repo-1796-3" }, body: { projectId: "unitkit" } })["Target"],
    "wrap_words should force line breaks for extra-long words",
  );
  assert.equal(
    fields({ tool: "runs_approve", path: { id: "run-1" }, body: { nodeId: "accept" } })["Target"],
    "Bugfix LOOP · run-1",
  );
  // Unknown IDs still show, so nothing disappears from the card.
  assert.equal(
    fields({ tool: "issues_dispatch", path: { id: "issue-9" }, body: { workflowId: "sop-x" } })["Target"],
    "issue-9",
  );
  assert.equal(
    fields({ tool: "issues_dispatch", path: { id: "issue-9" }, body: { workflowId: "sop-x" } })["LOOP"],
    "sop-x",
  );
  // The clarification a dispatch hands to the LOOP is shown before confirming.
  assert.equal(
    fields({ tool: "issues_dispatch", path: { id: "issue-9" }, body: { clarification: "Q: By user or IP?\nA: By user" } })["Clarification result"],
    "Q: By user or IP?\nA: By user",
  );
  assert.equal(
    fields({ tool: "issues_save", body: { title: "x", clarification: "ignored" } })["Clarification result"],
    undefined,
  );
  // An existing project's target is its name.
  assert.equal(
    fields({ tool: "projects_save", path: { id: "unitkit" }, body: { description: "x" } })["Target"],
    "unitkit audit",
  );
});

test("the card looks up only the IDs it shows, in the draft's project", () => {
  assert.deepEqual(
    operationReferenceLookups({
      tool: "issues_save",
      body: {
        id: "i1",
        workflowId: " sop-1 ",
        repositoryIds: ["r1", "r2"],
        repositoryId: "r1",
      },
    }),
    [
      { type: "sop", id: "sop-1" },
      { type: "repository", id: "r1" },
      { type: "repository", id: "r2" },
      { type: "issue", id: "i1" },
    ],
  );
  // TAPD import loads its own repository choices.
  assert.deepEqual(
    operationReferenceLookups({ tool: "issues_import_tapd", body: { repositoryIds: ["r1"] } }),
    [],
  );
  assert.deepEqual(operationReferenceLookups({ tool: "runs_reject", path: { id: "run-1" } }), [
    { type: "run", id: "run-1" },
  ]);
  assert.deepEqual(operationReferenceLookups(null), []);
  assert.equal(operationReferenceProject({ tool: "issues_save", body: { projectId: "p2" } }, "p1"), "p2");
  assert.equal(operationReferenceProject({ tool: "issues_dispatch", path: { id: "i" } }, "p1"), "p1");
  // A project save is not inside a project; its LOOP is named from the chat's.
  assert.equal(operationReferenceProject({ tool: "projects_save", body: { projectId: "p2" } }, "p1"), "p1");
});

test("a run card names the LOOP and the node from the conversation's loaded run", () => {
  const runs = [
    {
      id: "run-17960233",
      workflowSnapshot: {
        name: "Backend delivery LOOP",
        nodes: [
          { id: "test", name: "Test" },
          { id: "accept", name: "Manual acceptance" },
        ],
      },
    },
  ];
  const fields = (draft) =>
    Object.fromEntries(operationSummary(draft, { projectId: "unitkit", runs }).fields);
  assert.deepEqual(
    fields({ tool: "runs_approve", path: { id: "run-17960233" }, body: { nodeId: "accept" } }),
    { Projects: "unitkit", Target: "Backend delivery LOOP · run-17960233", Step: "Manual acceptance" },
  );
  // A run outside the conversation keeps its IDs (or a looked-up name).
  assert.deepEqual(
    fields({ tool: "runs_reject", path: { id: "run-other" }, body: { nodeId: "accept" } }),
    { Projects: "unitkit", Target: "run-other", Step: "accept" },
  );
});
