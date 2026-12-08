import { uiText } from "./display-copy.js";

export const isWorkflowDocument = (name) => /\.(?:md|markdown|txt|ya?ml|json)$/i.test(name || "");

export const actionNames = {
  runs_start: "Start LOOP",
  runs_approve: "Approve step",
  runs_reject: "Send back step",
  runs_retry: "Retry step",
  runs_cancel: "Cancel run",
  runs_pause: "Pause run",
  runs_resume: "Resume run",
  issues_dispatch: "Dispatch LOOP",
  issues_save: "Save requirement",
  issues_import_tapd: "Import TAPD requirement",
  issues_chat_clarify: "Start AI requirement clarification",
  issues_clarification_save: "Save and write back the clarification",
  issues_delete: "Delete requirement",
  issues_comments_add: "Add requirement comment",
  issues_reopen: "Reopen requirement",
  workflows_save: "Save LOOP",
  workflows_clone: "Copy LOOP",
  workflows_publish: "Publish LOOP",
  agents_save: "Save role",
  assistant_tasks_save: "Save job",
};
const entities = {
  agents: "Roles",
  workflows: "LOOP",
  projects: "Projects",
  repositories: "Repository",
  rules: "Rules",
  skills: "Skills",
  mcp_servers: "MCP service",
  schedule_jobs: "Platform scheduled job",
  assistant_tasks: "Assistant scheduled job",
  runs: "Runs",
  issues: "Requirements",
  sandboxes: "Sandboxes",
  executors: "Executor",
};
const verbs = {
  save: "Save",
  delete: "Delete",
  publish: "Publish",
  clone: "Copy",
  start: "Start",
  cancel: "Cancel",
  retry: "Retry",
  pause: "Pause",
  resume: "for",
  run: "Run",
  import: "Import",
  restore: "Resume",
};
export const actionName = (tool) => {
  if (actionNames[tool]) return actionNames[tool];
  const match = tool?.match(/^(.*)_([^_]+)$/);
  return match && entities[match[1]] && verbs[match[2]]
    ? verbs[match[2]] + entities[match[1]]
    : tool
      ? `Run ${tool}`
      : "No action specified";
};
// The name a draft saves. A requirement's name is its title: an issue has no
// name field, so a "name" a model adds to an issues_* body is never stored.
export const draftName = (draft) => {
  const body = draft?.body || {};
  return draft?.tool?.startsWith("issues_") ? body.title : body.name || body.title;
};
export const visibleSidebarArtifact = (a) =>
  !a.draft ||
  !!definitionTarget(a) ||
  (!a.draft.saved &&
    !a.draft.resolved &&
    !a.draft.inherited &&
    a.draft.decision !== "rejected");

export function definitionTarget(artifact, projectId = "") {
  if (!["sop", "role"].includes(artifact?.kind)) return null;
  if (artifact.draft && !artifact.draft.saved) return null;
  const saved =
    artifact.draft?.savedResult?.data || artifact.draft?.savedResult;
  const asset = artifact.asset || saved;
  if (!asset?.id) return null;
  const project =
    asset.projectId || artifact.draft?.body?.projectId || projectId;
  return {
    id: asset.id,
    href: `/${project ? `?projectId=${encodeURIComponent(project)}` : ""}#/${artifact.kind === "sop" ? "flow" : "agents"}/${encodeURIComponent(asset.id)}`,
    label: artifact.kind === "sop" ? uiText("Open in the LOOP editor", "Open the LOOP designer") : uiText("Open the role definition", "Open the role definition"),
  };
}

// After a new project is created from a chat the user wants to keep working in
// it, but the chat stays bound to its own project and the assistant cannot
// switch it. Link to the Studio with the new project selected.
export function projectEntryTarget(draft, currentProjectId = "") {
  if (draft?.tool !== "projects_save" || !draft.saved) return null;
  const saved = draft.savedResult?.data || draft.savedResult || {};
  const id = saved.id || draft.body?.id;
  if (!id || id === currentProjectId) return null;
  return {
    href: `/?projectId=${encodeURIComponent(id)}#/collaboration`,
    label: uiText(`Open project “${saved.name || draft.body?.name || id}” to continue chatting`, `Open project “${saved.name || draft.body?.name || id}” to continue chatting`),
  };
}

// A historical approval draft may already have been approved in a later turn.
// Derive its current display state without rewriting its execution receipt.
export function reconcileOperation(artifact, runs) {
  const draft = artifact.draft;
  if (!draft || draft.saved || draft.inherited || draft.tool !== "runs_approve")
    return artifact;
  const run = runs.find((r) => r.id === draft.path?.id);
  const node = run?.nodes?.[draft.body?.nodeId];
  if (!["succeeded", "skipped"].includes(node?.status)) return artifact;
  return { ...artifact, source: "done", draft: { ...draft, resolved: true } };
}
