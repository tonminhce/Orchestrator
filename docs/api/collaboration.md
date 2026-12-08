# Collaboration & Requirements API

See [README](README.md) for authentication, common status codes, and base URLs. Array endpoints on this page are not paginated unless noted.

## Projects

### `GET /api/projects`

Returns `Project[]`, `200`. A project contains `id`, `key`, `name`, `description`, `color`, `workflowId`, `defaultRepositoryId`, `members`, `clarification`, TAPD configuration, and timestamps. Git credentials are stored per user and host in Personal settings, not on the project.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" "$AGENTFLOW_URL/api/projects"
```

### `GET /api/projects/{id}`

Returns a sanitized `Project`; returns `404 {"error":"project not found"}` if not found.

### `POST|PUT /api/projects`

Both methods have identical semantics, creating or fully updating by `id` by default. Submitting `createOnly: true` enforces creation only; if the ID already exists, returns `409` with `code: "project_id_conflict"` and preserves the existing project. The request body is a `Project` with optional clear flags.

```json
{
  "id":"platform",
  "name":"Platform R&D",
  "key":"PLATFORM",
  "defaultRepositoryId":"repo-platform",
  "workflowId":"wf-dev",
  "codeBuddyApiKey":"",
  "codeBuddyApiKeyClear":false,
  "codeBuddyInternetEnvironmentClear":false,
  "tapdClear":false
}
```

`id` and `name` are required; when `key` is empty, it defaults to uppercase `id`. On update, leaving sensitive values blank preserves existing values; only setting the corresponding `*Clear=true` flag clears them. `defaultRepositoryId` must belong to this project. Returns `200` with the sanitized project on success, or `400` on invalid parameters.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"platform","name":"Platform R&D"}' \
  "$AGENTFLOW_URL/api/projects"
```

## Repositories

Main `Repository` fields are `id`, `projectId`, `provider`, `name`, `gongfengProjectId`, `webUrl`, `cloneUrl`, `defaultBranch`, `localPath`, pipeline configuration, and `integrateBranch`.

### `GET /api/repositories`

Returns `Repository[]`, `200`. Repositories do not store Git credentials.

### `GET /api/repositories/{id}`

Returns a sanitized `Repository`; returns `404 {"error":"repository not found"}` if not found.

### `POST|PUT /api/repositories`

Creates or updates by `id`. `projectId` is required, and `repoUrl` may be used to paste a repository URL. The platform recognizes GitHub and deployment adapters; other HTTPS URLs use `https` and explicit SSH URLs use `ssh` without converting the transport protocol. `name` can be inferred from the URL, `defaultBranch` defaults to `main`, and `id` is server-generated if omitted. Credentials are managed via `/api/users/{id}/git-http-credentials` or `/api/users/{id}/git-ssh-keys`. HTTPS uses a standard Git credential helper; SSH keys support clone and push, while creating PRs/MRs still requires a hosting-platform access token handled by the Agent node. Returns `200` with the repository on success, or `400` on validation failure.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"projectId":"platform","name":"agentflow","gongfengProjectId":"10001","cloneUrl":"https://example/repo.git","defaultBranch":"main"}' \
  "$AGENTFLOW_URL/api/repositories"
```

Use `workBranchNaming` to configure how LOOPs automatically name newly created working branches. Omitting this field on update preserves the saved configuration; new repositories default to `feature/`.

- `{"mode":"prefix","prefix":"feat/"}` prepends the specified prefix to the base branch name body. Leaving `prefix` empty uses the branch name body directly.
- `{"mode":"ai","executorId":"codebuddy","model":"hy4std","prompt":"Summarize changes in lowercase English with the requirement ID"}` uses the specified CLI and model to generate the full branch name. `executorId` and `model` are required; `prompt` may be left empty. The call uses the LOOP assignee's credentials or an authorized Runner's login. When the platform can access the remote repository, it regenerates a branch name using the same naming rule if a branch with the same name already exists. Node retries reuse the saved branch name.

### `DELETE /api/repositories?id={id}`

`id` is required. Deletes the repository and clears any project default repository setting referencing it, returning `200 {"status":"deleted"}`; missing `id` or storage error returns `400`.

## Issues

Common `Issue` fields:

- `id`, `projectId`, `number`, `title`, `description`
- `status`: `backlog|todo|in_progress|in_review|done|blocked|cancelled`
- `priority`, `kind` (`requirement|issue`), `assigneeType`, `assigneeId`
- `workflowId`, `repositoryId`, `repositoryIds`, `baseBranch`, `repositoryBranches`, `latestTaskId`
- `source` (`local|gongfeng|tapd`), `externalRef`
- `clarification`: `summary`, `status` (`analyzing|in_progress|ready`; legacy data may contain `needs_user`), `history`, `questions`, writeback fields. Clarification is optional; it does not score, auto-start, or block dispatching a LOOP.
- Delivery fields: `deliveryState`, `deliveryMrUrl`, `deliveryMrState`, `deliveryMrs`, `deliveryUpdatedAt`. `deliveryMrs` has one entry per repository (`repositoryId`, `repository`, `project`, `iid`, `url`, `state`, `targetBranch`), populated when a LOOP succeeds by querying Gongfeng for MRs matching the repository's working branch (falling back to MR artifacts for the same project if not found); `deliveryMrUrl` is the first entry, and `deliveryMrState` is the aggregated state (`merged` only when all are merged into the default branch).

### `GET /api/issues`

Refreshes task/issue statuses from associated runs first, then returns matching requirements.

Optional query parameters: `projectId`, `status` (comma-separated, OR), `source` (comma-separated, OR), `q` (fuzzy matching on title ignoring case, whitespace, punctuation, and multi-keyword order, as well as matching id / number / external ID), `limit`, `offset`.

- Without `limit`: returns `Issue[]` (used by the Studio board).
- With `limit`: returns `{items,total,offset,limit,hasMore}`. `limit` defaults to 50 and is capped at 200; `offset` defaults to 0. Invalid `limit`/`offset` returns `400`.

Returns `200`.

### `POST|PUT /api/issues`

Both methods have identical semantics. Request:

```json
{
  "id":"issue-local-1",
  "projectId":"platform",
  "title":"Add audit logging",
  "description":"Record configuration changes",
  "kind":"requirement",
  "repositoryId":"repo-platform",
  "workflowId":"wf-dev",
  "syncTarget":"gongfeng"
}
```

`projectId` and `title` are required, and the project must exist. `status` defaults to `backlog`, `priority` defaults to `medium`. When no repository is specified, the project's default repository is inherited; any specified repository must belong to the project. For single-repository issues, `baseBranch` can be used to continue an existing feature branch; leaving it blank creates a new working branch from the configured main branch.

For multi-repository issues, use `repositoryBranches` to specify existing feature branches per repository ID, e.g., `{"repositoryIds":["api","web"],"repositoryBranches":{"api":"feature/api","web":"feature/web"}}`. This mapping takes precedence over `baseBranch`; unspecified or blank repositories create new working branches from their respective configured main branches. When continuing an existing branch, the MR still targets that repository's configured main branch. Repositories in the mapping must already be bound, and development cannot happen directly on the main branch or integration branch. Omitting the mapping during an update or TAPD re-import preserves branches for still-bound repositories, while `{}` explicitly clears all selections; modifying any repository's branch resets the code clarification session while preserving business answers.

A new Issue must be bound to an external tracker: if the request does not include a valid `source/externalRef`, `syncTarget` must be `gongfeng` or `tapd`, and the service creates the external issue synchronously before saving; Gongfeng also requires a repository. On update, several empty fields inherit their existing values. Returns `200` with the Issue on success; validation/sync errors typically return `400`.

### `GET /api/issues/{issueId}`

Returns `200` on success:

```json
{"issue":{"id":"issue-1","title":"..."},"comments":[{"id":"comment-1","body":"..."}]}
```

Returns `404` if the Issue does not exist.

### `POST /api/issues/{issueId}/comments`

Request body is `IssueComment`; the server overrides `id` and `issueId`, and `authorType` defaults to `member`. `body` must be non-empty. Returns `200 {"ok":true}` on success, `404` if the Issue does not exist, or `400` on storage error.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"authorId":"u-1","body":"Acceptance scope confirmed"}' \
  "$AGENTFLOW_URL/api/issues/issue-1/comments"
```

### `GET /api/issues/{issueId}/runs`

Returns an array of run summaries for this Issue in reverse chronological order (`200`), or `404` if the Issue does not exist. Summaries omit artifact contents, telemetry, logs, events, and workflow snapshots, and truncate long text fields.

## Multi-Turn AI Clarification

### `POST /api/chat-clarify`

Clarifies an unsaved requirement. `projectId` is required and must exist; request fields:

```json
{
  "projectId":"platform",
  "repositoryId":"repo-platform",
  "title":"Add audit logging",
  "description":"Record configuration changes",
  "message":"Must cover project configuration",
  "history":[{"role":"user","content":"..."},{"role":"assistant","content":"..."}]
}
```

### `POST /api/issues/{issueId}/chat-clarify`

Same request structure, using the saved Issue as context; returns `404` if the Issue does not exist.

Clarification for a saved Issue executes in a **server-side background task**: disconnecting the browser, closing the tab, or clicking outside the drawer will not cancel it. The frontend can still stream the thinking process via SSE; `GET` on the same path (`Accept: text/event-stream`) reattaches to an active task. `POST /api/issues/{issueId}/chat-clarify/cancel` cancels only this single ticket. Clarification is initiated only by the user—importing, creating, or syncing never starts it automatically; on server restart, only rounds that were actively analyzing before the restart are resumed.

Clarification stays strictly scoped to the work item itself: the title and description define the scope boundary. Adjacent features seen in code or new requests introduced in user answers are not followed up with further questions, and are only listed briefly under "Out of Scope" in the summary. When remaining details can be assumed from existing code conventions, it outputs the conclusion directly (`ready=true`), actively converging after multiple consecutive turns.

Timeout is 10 minutes. Response modes:

1. Standard JSON (without SSE `Accept` header): Returns `200` on success (if the client disconnects early, the task continues and the response may be truncated):

   ```json
   {"result":"raw model output","parsed":{"summary":"...","questions":[],"ready":true},"repository":{"id":"repo-platform","analyzed":true},"issue":{}}
   ```

2. SSE (`Accept: text/event-stream`): Responds with `200 text/event-stream`. Events may include:
   - `open`: `{"repository":{...}}`
   - `thought`: `{"kind":"thinking","text":"..."}` or `{"kind":"tool","tool":"Read","detail":"file.go"}`
   - `done`: Contains `result`, `parsed`, `repository`, and the persisted `issue`
   - `error`: `{"error":"..."}`. Note that response headers are already `200`, so in-stream errors do not change to HTTP 5xx.

In standard mode, field/project errors return `400`, execution failures return `500`, and timeouts return `504`. Repository fetch failures degrade gracefully with details in `repository.reason` and do not necessarily fail the request.

```bash
curl -N -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  -H 'Accept: text/event-stream' -H 'Content-Type: application/json' \
  -d '{"projectId":"platform","title":"Add audit logging","description":"Record configuration changes"}' \
  "$AGENTFLOW_URL/api/chat-clarify"
```

### `POST /api/chat-clarify/cancel`

No request body. Cancels all active clarification requests on the current instance and returns `200 {"cancelled":true}`. It does not target a specific user or clarification ID.

## Dispatch, Reopen & Tasks

### `POST /api/issues/{issueId}/dispatch`

Starts the bound LOOP. Request body is optional; optional fields:

```json
{"rerun":false,"workflowId":"generic-backend-delivery","clarification":"Q: Rate limit by user or IP?\nA: By user, 10 requests per minute"}
```

`clarification` holds the clarification conclusions and turn-by-turn replies confirmed with the user in chat (up to 16,384 bytes; exceeding this returns `400`). Requirements store only the clarification summary, not chat replies, so only content passed here is frozen into the run input, placed after the saved clarification summary. When provided, `executionContext.clarificationInput` on the run is `{"status":"included","source":"conversation"}`.

Returns `201` with a `Task` containing `id`, `issueId`, `workflowId`, `runId`, `status`, `dispatchMode`, `triggerOrigin`, and the frozen `repository`.

- The first manual dispatch creates a deterministic primary task.
- When already executed, `rerun:true` must be explicitly passed to create a new task; passing `rerun:true` before any execution returns `400`.
- The workflow is resolved in order from Issue, source/kind defaults, and project defaults; returns `400` if still empty.
- Returns `409` if already running, if clarification has not passed for a manually imported/created requirement, if delivery is locked, or if the external Gongfeng issue is closed. Externally synced requirements bypass the clarification gate and can be dispatched directly.
- Returns `404` if the Issue does not exist, `403` if execution is disabled on the instance, and typically `400` for other engine errors.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' -d '{"rerun":true}' \
  "$AGENTFLOW_URL/api/issues/issue-1/dispatch"
```

This is a "start" endpoint for a long-running task; it waits only for run creation, not LOOP completion. Use `/api/runs/{runId}/stream` or poll the run afterward.

### `POST /api/issues/{issueId}/reopen`

Explicitly reopens a delivered Issue, returning `200` with the updated Issue on success. Returns `409` if it cannot be reopened, or `404` if the Issue does not exist.

### `GET /api/tasks`

Refreshes and returns all `Task[]`, `200`, without pagination. Task status is mapped from its run to `running|completed|failed|cancelled`; the associated Issue's stage is also updated synchronously.

### `GET /api/tasks/{id}`

Refreshes status and returns a single `Task`; returns `404 {"error":"task not found"}` if not found.
