import { actionName, draftName } from "./platform.js";
import { displayCopy, uiText } from "./display-copy.js";

const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .filter((key) => value[key] !== undefined)
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
export function reviewedOperation(draft, review = {}) {
  const actual = {
    tool: draft.tool,
    path: draft.path,
    query: draft.query,
    body: draft.body,
  };
  if (
    review.expected &&
    JSON.stringify(canonical(actual)) !==
      JSON.stringify(canonical(review.expected))
  )
    throw Object.assign(Error("The action changed. Review it again before confirming."), {
      draftChanged: true,
    });
  const result =
    review.bodyPatch && draft.tool === "issues_import_tapd"
      ? {
          ...draft,
          body: {
            ...draft.body,
            repositoryIds: review.bodyPatch.repositoryIds,
            repositoryId: "",
          },
        }
      : draft;
  const invalid = operationValidation(result);
  if (invalid) throw Error(invalid);
  return result;
}

export function operationValidation(draft) {
  if (!draft?.tool) return "The action has no name, so it cannot run.";
  if (draft.tool === "issues_import_tapd") {
    if (
      typeof draft.body?.projectId !== "string" ||
      !draft.body.projectId.trim()
    )
      return "Choose the project to import into first.";
    if (typeof draft.body?.url !== "string" || !draft.body.url.trim())
      return "The TAPD requirement link is missing.";
    if (!repositoryIds(draft.body).length)
      return "Select at least one code repository before confirming the import.";
  }
  return "";
}
export function repositoryIds(body) {
  return [
    ...new Set(
      [
        ...(Array.isArray(body?.repositoryIds) ? body.repositoryIds : []),
        body?.repositoryId,
      ]
        .filter((id) => typeof id === "string" && id.trim())
        .map((id) => id.trim()),
    ),
  ];
}
// Platform-level resources belong to no project; the session's project must not
// be shown as theirs (a new project would read "Projects: <current project>").
const GLOBAL_SAVE_TOOLS = new Set([
  "projects_save",
  "business_domains_save",
  "sync_config_save",
]);
// repo.GenericBackendDeliveryWorkflowID, bound to new projects by default.
const DEFAULT_PROJECT_WORKFLOW = "generic-backend-delivery";
export function operationSummary(
  draft,
  { projects = [], references = [], projectId = "", runs = [] } = {},
) {
  const body = draft.body || {};
  const project = GLOBAL_SAVE_TOOLS.has(draft.tool)
    ? ""
    : body.projectId || projectId;
  const named = (type, id) =>
    references.find((r) => r.type === type && r.id === id)?.name || id;
  const target = draft.path?.id || body.id;
  const name = draftName(draft);
  const existingProject =
    draft.tool === "projects_save" && projects.some((p) => p.id === target);
  // Mirrors saveProject: a new project without a workflowId is bound to the
  // generic backend LOOP, so the card says so instead of showing nothing.
  // A requirement that opts out of LOOP drops its workflowId on save.
  const withoutSOP =
    draft.tool === "issues_save" &&
    String(body.sopMode ?? "")
      .trim()
      .toLowerCase() === "none";
  const sop = withoutSOP
    ? "No LOOP"
    : body.workflowId
      ? named("sop", body.workflowId)
      : draft.tool === "projects_save" && !existingProject
        ? `${references.find((r) => r.type === "sop" && r.id === DEFAULT_PROJECT_WORKFLOW)?.name || "Generic backend delivery LOOP"} (default)`
        : "";
  const targetType = targetReferenceType(draft.tool);
  // A run of this conversation is already loaded with its LOOP snapshot.
  const run =
    targetType === "run" ? runs.find((r) => r?.id === target) : undefined;
  const runLoop = run?.workflowSnapshot?.name;
  const targetName = !target
    ? ""
    : draft.tool?.startsWith("projects_")
      ? projects.find((p) => p.id === target)?.name || target
      : runLoop
        ? `${runLoop} · ${target}`
        : targetType
          ? named(targetType, target)
          : target;
  const nodeName =
    body.nodeId &&
    (run?.workflowSnapshot?.nodes?.find((n) => n.id === body.nodeId)?.name ||
      body.nodeId);
  const fields = [
    [
      "Projects",
      project ? projects.find((p) => p.id === project)?.name || project : "",
    ],
    ["Name", name],
    // A resolved target that repeats the name says nothing new.
    [
      uiText("Target", "Target"),
      targetName === name && targetName !== target
        ? ""
        : targetName,
    ],
    ["TAPD link", body.url],
    [
      "Repos",
      repositoryIds(body)
        .map((id) => named("repository", id))
        .join(", "),
    ],
    ["LOOP", sop],
    ["Step", nodeName],
    ["Description", body.description || body.reason],
    ["Clarification result", draft.tool === "issues_dispatch" ? body.clarification : ""],
  ].filter(
    ([, value]) => value !== undefined && value !== null && value !== "",
  );
  const title = actionName(draft.tool);
  const effect =
    {
      issues_import_tapd:
        "Imports requirements from TAPD and links the selected repositories, then continues this conversation.",
      issues_dispatch: "Dispatches a LOOP for this requirement and creates a new run.",
      runs_start: "Starts a new LOOP run.",
      runs_approve: "Approves this step; the flow continues with the following steps.",
      runs_reject: "Sends this step back; the flow continues along the LOOP's rework path.",
      issues_clarification_save: "Saves the clarification and writes it back to the requirement's external source.",
      projects_save: existingProject
        ? "Changes this project's settings."
        : "Creates a standalone project that doesn't belong to the conversation's project.",
    }[draft.tool] || uiText(
      `${displayCopy(title)} using the target and parameters below.`,
      `${displayCopy(title)} using the target and parameters below.`,
    );
  return { title, fields, effect };
}
// The object an operation acts on, as the reference type the workbench
// reference API returns. Projects come from the project list instead.
const TARGET_REFERENCE_TYPES = [
  ["issues_", "issue"],
  ["runs_", "run"],
  ["workflows_", "sop"],
  ["agents_", "agent"],
  ["skills_", "skill"],
];
function targetReferenceType(tool) {
  return (
    TARGET_REFERENCE_TYPES.find(([prefix]) => tool?.startsWith(prefix))?.[1] ||
    ""
  );
}
// For an existing project edit, resolve its private references in that project.
// A new project has no reference catalog yet, so use the chat's project.
export function operationReferenceProject(draft, projectId = "", projects = []) {
  if (draft?.tool === "projects_save") {
    const target = draft.path?.id || draft.body?.id;
    if (target && projects.some((item) => item.id === target)) return target;
  }
  return GLOBAL_SAVE_TOOLS.has(draft?.tool)
    ? projectId
    : draft?.body?.projectId || projectId;
}
// IDs on the confirmation card that need a display name: the bound LOOP, the
// repositories and the object the operation acts on. TAPD import loads its
// repository choices separately.
export function operationReferenceLookups(draft) {
  if (!draft?.tool) return [];
  const body = draft.body || {};
  const out = [];
  const add = (type, id) => {
    const value = typeof id === "string" ? id.trim() : "";
    if (value && !out.some((r) => r.type === type && r.id === value))
      out.push({ type, id: value });
  };
  add("sop", body.workflowId);
  if (draft.tool !== "issues_import_tapd")
    for (const id of repositoryIds(body)) add("repository", id);
  const target = operationTargetReference(draft);
  if (target) add(target.type, target.id);
  return out;
}
// The object an operation writes or acts on, as a reference lookup; null when
// the draft names none (a new object whose ID the platform will assign).
export function operationTargetReference(draft) {
  const type = targetReferenceType(draft?.tool);
  const raw = draft?.path?.id || draft?.body?.id;
  const id = typeof raw === "string" ? raw.trim() : "";
  return type && id ? { type, id } : null;
}
export function operationError(value) {
  const text =
    value instanceof Error ? value.message : String(value || "Operation failed");
  try {
    const data = JSON.parse(text);
    if (typeof data.error === "string") return data.error;
    if (typeof data.error?.message === "string") return data.error.message;
  } catch {
    /* Plain text errors need no conversion. */
  }
  return text;
}
