# Orchestration, Runs & Scheduling API

See [README](README.md) for authentication and common status codes.

## LOOP (Workflow)

Main `WorkflowDefinition` fields:

```json
{
  "id":"wf-dev",
  "name":"R&D LOOP",
  "version":1,
  "revision":0,
  "status":"draft",
  "owner":"platform",
  "tags":["R&D"],
  "description":"...",
  "sandboxProfileId":"sandbox-go",
  "nodes":[{"id":"implement","name":"Implement","type":"agent","agentId":"agent-dev","maxAttempts":2,"maxReworks":1,"position":{"x":0,"y":0}}],
  "edges":[{"id":"e1","source":"implement","target":"review","when":"success"}]
}
```

Node types are `agent|script|approval`. Script nodes are configured via `scriptLanguage` (`shell|python`) and `script`. Agent nodes reference only a Role definition, with task instructions written in the Role's `prompt` (free-form text); the runtime engine wraps it into a node task brief along with the Role name, artifact contract, gates, and retry policy. Nodes can configure artifact contracts, failure/retry policies, and canvas positions. A Role's CLI matches the built-in catalog from `GET /api/executors`. Legacy `command` nodes are migrated to shell script nodes on save.

### `GET /api/workflows`

Returns all `WorkflowDefinition[]`, `200`, without pagination.

The response includes two kinds of LOOPs: LOOPs stored per project, and **generic templates** from the `generic_templates` table (payload includes `generic: true` and empty `projectId`). Generic templates are project-independent and visible to all projects; regular users have read-only access and must clone them into a project before editing. At runtime, nodes and Roles are resolved through the same flow as custom LOOPs. Generic templates declare runtime dependencies via `requirements` (e.g., `gongfeng-git-token`, `gongfeng-mcp`, `tapd-mcp`), and Studio runs a dependency preflight check before cloning. Human sign-off gates can be added via approval nodes after cloning.

### `PUT /api/workflows`

Saves by `id`. Specify `sandboxProfileId` for a fixed environment. Set `autoSelectSandbox: true` to let the Agent choose; the sandbox is determined at the start of each run and its actual ID is recorded in `workflowSnapshot.sandboxProfileId`. `version=0` is normalized to `1`. Returns `200` with the saved LOOP on success; revision conflicts return `409`, and other validation/storage errors return `400`. Matching a generic template's `id` returns `409` (generic templates are read-only).

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"wf-dev","name":"R&D LOOP","version":1,"status":"draft","sandboxProfileId":"sandbox-go","nodes":[],"edges":[]}' \
  "$AGENTFLOW_URL/api/workflows"
```

### `GET /api/workflows/{id}`

Returns `200` with the full LOOP (including generic templates); `404` if not found.

### `DELETE /api/workflows/{id}`

Returns `204` with an empty body on success. Returns `409` if there are `running|waiting` runs or if still bound by an unclosed Issue; `404` if not found; `400` for other deletion errors. Generic templates return `409` (read-only).

### Revisions

- `GET /api/workflows/{id}/revisions`: `200 DefinitionRevision[]`.
- `GET /api/workflows/{id}/revisions/{revisionId}`: `200 DefinitionRevision`; returns `404` if the revision does not exist or does not belong to this LOOP.
- `POST /api/workflows/{id}/revisions/{revisionId}/restore`: Restores and returns `200` with the LOOP; failures typically return `400`.

All endpoints above return `404` first if the LOOP itself does not exist.

### `POST /api/workflows/{id}/publish`

No request body. Sets `status=published`, increments `version`, and returns `200` with the LOOP; `404` if not found; `400` on save failure.

### `POST /api/workflows/{id}/clone`

Request:

```json
{"id":"wf-dev-copy","name":"R&D LOOP Copy","owner":"u-1","projectId":"alpha"}
```

`id` and `name` are required. The clone is created with `draft`, `version=1`, and `revision=0`, returning `201`; field/storage errors return `400`, and a missing source LOOP returns `404`.

You can specify a fixed sandbox for the clone via `sandboxProfileId`, or set `autoSelectSandbox: true` to let the Agent choose. Omitting both inherits the source LOOP's setting.

When the source LOOP is a generic template, cloning also creates the template's referenced Roles in the project specified by `projectId` (reusing any existing Roles with the same name) and rewrites `agentId` on the nodes to point to the project Roles, making the cloned LOOP immediately runnable; in this case `projectId` is required and omitting it returns `400`. `requirements` declared on the template are preserved on the clone so Studio continues prompting for dependencies (e.g., an MR creation node requires a Gongfeng Git Token / Gongfeng MCP).

## Runs

Conversation workspaces use `kind=workspace` solely to track sandbox and file lifecycles; they do not execute LOOP nodes and do not count against LOOP quotas. The environment comes from the user's Advanced Settings choice, or is chosen by Main Bot when opening the workspace (default `generic-docker`) and frozen after creation; see [Conversation Workspaces](../conversation-workspaces.md). Legacy role-collaboration write entrypoints have been removed, while historical records remain viewable.

Run statuses are typically `running|waiting|succeeded|failed|cancelled`. `nodes` in the response is a map from node ID to `NodeRun`; responses also include usage, toolCalls, artifact metadata, timestamps, and revision.

`ownerInstanceId`, `leaseUntil`, `executionGeneration`, `workspaceHost`, `workspaceRoot`, and `sandboxId` are internal lease/execution placement fields. Clients can ignore them and must not use them to implement instance takeover or sandbox lifecycle operations.

### `GET /api/runs`

Returns an array of all run summaries, `200`, without pagination. Summaries omit artifact contents, telemetry, logs, events, and workflow snapshots, truncate inputs/errors, and omit large outputs from completed nodes.

Pass `projectId` to filter by project, and `responsible=me` to return only tasks where the current signed-in user is the execution assignee or the associated requirement's assignee; `responsible=me` returns `401` when unauthenticated. Both filters can be combined.

### `POST /api/runs`

Directly starts a LOOP:

```json
{"workflowId":"wf-dev","input":"Implement audit logging","projectId":"platform"}
```

`projectId` is optional, but must exist if provided. Returns `201` with the new run on success; `403` if execution is disabled; typically `400` for workflow/parameter/engine errors.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"workflowId":"wf-dev","input":"Implement audit logging","projectId":"platform"}' \
  "$AGENTFLOW_URL/api/runs"
```

This endpoint starts a long-running task without waiting for completion. Work saved as an Issue should prefer Issue dispatch so the task/issue association is established.

### `GET /api/runs/{runId}`

Returns `200` with run details; `404` if not found. Details:

- Artifacts return metadata only, without `content`.
- Telemetry/logs are not embedded; use their dedicated endpoints.
- The workflow snapshot strips node `script` (and the legacy `command` field).
- `events` returns at most the latest 80 entries; some output text is truncated.

### `DELETE /api/runs/{runId}`

Returns `200 {"status":"deleted"}` on success; typically `400` if not found or unable to delete. The handler itself does not perform extra run-state checks; constraints are enforced by the storage layer.

### `GET /api/runs/{runId}/preview/download`

Downloads the archived complete static site, returning `200 application/zip` with filename `preview-{runId}.zip`. The ZIP root contains the build output directory contents, preserving HTML, JS, CSS, images, and relative paths without the session script or backend URL injected for online previews. It remains downloadable after workspace cleanup without rebuilding.

Uses the same authentication as the runs API and does not require a preview session. Returns `404` if the run, preview, or static bundle does not exist, `409` if not yet ready, and `410` if expired or deleted. Downloading does not extend preview retention and supports HTTP Range requests.

## Real-Time Run SSE

### `GET /api/runs/{runId}/stream?after={seq}&logsAfter={seq}`

Returns `200 text/event-stream` on success. `after` is the last consumed telemetry sequence, and `logsAfter` is the log sequence; invalid or omitted values default to `0`. Each update event:

```text
id: 12
event: run
data: {"run":{...},"telemetryDelta":[...],"logDelta":[...]}
```

- `id` is the run revision.
- `run` contains live details, excluding events and full telemetry/log bodies; input and node text are truncated.
- Each `telemetryDelta` and `logDelta` retains at most the latest 80 items.
- Sends a comment heartbeat `: heartbeat` every 15 seconds while idle.
- Returns `404` if the run does not exist or subscription fails; `500` if the server does not support flush.
- Client disconnect unsubscribes; the stream ends when the server closes the update channel. `Last-Event-ID` is not currently parsed, so reconnects must pass sequence numbers explicitly.

```bash
curl -N -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/runs/run-1/stream?after=0&logsAfter=0"
```

## Logs, Telemetry & Downloads

### Cursor Pagination

`GET /api/runs/{runId}/logs` and `/telemetry` share sequence cursors:

- `limit`: Default 100, max 200; values `<= 0` also use 100.
- `after=N`: Reads forward (`sequence > N`).
- `before=N`: Reads backward (`sequence < N`); omitting both `after` and `before` returns the latest page.
- When both are passed, `after` takes precedence.
- Results are always returned in ascending `sequence` order.
- `nextAfter` is the last sequence on this page (for incremental refresh), `nextBefore` is the first (for paging backward), `hasMore` indicates whether more data exists in the requested direction, and `sequence` is the run's current total sequence.

### `GET /api/runs/{runId}/logs`

Parameters: `nodeId`, `after`, `before`, `limit`. Returns `200`:

```json
{"runId":"run-1","sequence":321,"logs":[{"id":"log-1","sequence":201,"timestamp":"...","level":"info","stream":"stdout","body":"...","source":{},"context":{}}],"nextAfter":201,"nextBefore":201,"hasMore":false}
```

Log body in the response is capped at 2,000 bytes; returns `404` if not found, and typically `400` on query errors.

### `GET /api/runs/{runId}/telemetry`

Parameters: `nodeId`, `adapter`, `after`, `before`, `limit`. `adapter` may be `all`/empty, `hooks`, `otel`, `live`, or a specific adapter name. Returns `200`:

```json
{"runId":"run-1","sequence":120,"events":[{"id":"ev-1","sequence":101,"category":"tool","name":"tool.call","message":"...","source":{"adapter":"live","protocol":"..."}}],"nextAfter":101,"nextBefore":101,"hasMore":false}
```

Public responses trim `message`, strip `attributes`, `metrics`, and `tool/modelOperation` details, and slim down `source/context`. Returns `404` if not found, and typically `400` on query errors.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/runs/run-1/logs?nodeId=implement&before=500&limit=100"
```

### `GET /api/runs/{runId}/logs.txt?nodeId={nodeId}`

Downloads worker logs as `200 text/plain; charset=utf-8` with response header:

```text
Content-Disposition: attachment; filename="run-1-worker-logs.txt"
```

Omitting `nodeId` downloads logs for all nodes. Exports up to 20,000 entries formatted with header comments followed by timestamp, node, stream, and body. Returns `404` if the run does not exist, and typically `400` on export errors.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -OJ \
  "$AGENTFLOW_URL/api/runs/run-1/logs.txt"
```

### `GET /api/runs/{runId}/artifacts/{artifactId}`

Returns raw text content of the artifact, `200`. `Content-Type` is the recorded media type plus `charset=utf-8`, `Content-Disposition: inline`, and `ETag` is set from SHA-256. `text/markdown` and `application/json` use `.md` and `.json` extensions respectively; other types use `.txt`. Returns `404` if the artifact does not exist.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -OJ \
  "$AGENTFLOW_URL/api/runs/run-1/artifacts/artifact-1"
```

## Human Actions

All endpoints below return `200 {"ok":true}` on success and typically `400` for run/node/state errors. Runs linked to an Issue whose execution is closed or delivery-locked return `409` on approve, pass, reject, and retry.

### `POST /api/runs/{runId}/approve`

```json
{"nodeId":"approval"}
```

Approves a waiting node.

### `POST /api/runs/{runId}/pass`

```json
{"nodeId":"phpunit-full"}
```

Marks a failed **script** node as passed and continues downstream without re-executing it. Useful after stopping on `onFailure=fail` or reaching max reworks so a strict script does not block indefinitely. Agent / AI nodes cannot be manually passed and should use `/retry` with supplemental context.

### `POST /api/runs/{runId}/reject`

```json
{"nodeId":"approval","targetId":"implement","reason":"Missing regression tests"}
```

Rejects and rolls back according to `targetId` / workflow policy.

### `POST /api/runs/{runId}/retry`

```json
{"nodeId":"implement","reason":"Fix failing tests"}
```

Retries a node. Web callers pass `Prefer: respond-async` to decouple workspace restoration from node rerun:

- When the workspace needs restoration, returns `202 {"workspaceRestore":{"status":"restoring","startedAt":"..."},"retryAfterMs":1000}`. Restoration continues in the background, and disconnecting the page does not release the restore task's lease; other requests for the same run reuse that restore task.
- Poll `GET /api/runs/{runId}/workspace/restore`, which returns `idle|restoring|ready|failed` (including `error` on failure). Only project members have read access to this endpoint.
- Once `ready`, resubmit the original retry request; only `200 {"ok":true}` means the rerun has started. You can include `expected:{"status":"succeeded","attempt":11,"reworkCount":0}` to avoid rerunning a stale attempt if the node changed during restoration.

Closing the page only continues an already-accepted workspace restoration; reopening the page lets the user check restoration status and explicitly trigger the node rerun. `POST /api/runs/{runId}/resume` and `POST /api/runs/{runId}/workspace/restore` also support `Prefer: respond-async`. Calls without this header preserve synchronous semantics.

### `POST /api/runs/{runId}/decline-retry`

```json
{"nodeId":"implement"}
```

Declines an engine-suggested retry.

### `POST /api/runs/{runId}/cancel`

No fields required; empty JSON `{}` may be sent. Cancels the run.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' -d '{"nodeId":"approval"}' \
  "$AGENTFLOW_URL/api/runs/run-1/approve"
```

## Run Evaluation

Evaluates only terminal runs (`succeeded|failed|cancelled`). Manually triggered using the requester's executor credentials.

### `POST /api/runs/{runId}/eval`

Optional `model` in request body, e.g., `{ "model": "codex:<model>" }`. When omitted or set to `default`, selects the default executor and model from the requester's Personal settings. Returns `202` with the evaluation record (`status=running`) on success. Returns `409` for in-progress runs, `401` if unauthenticated, and `400` if credentials for the selected executor are missing.

### `GET /api/runs/{runId}/eval`

Latest evaluation. Returns `200` with an empty `status` when none exist yet.

### `GET /api/runs/{runId}/evals`

Up to the 10 most recent evaluations.

### `GET /api/runs/{runId}/eval/stream`

SSE `thought` events report platform stages with `stage` progressing through `queued`, `collecting`, `evaluating`, and `validating`, and `text` describing the stage. Sends `done` on completion or `error` on failure.

### `POST /api/runs/{runId}/eval/apply`

Request `{ "evalId":"eval-1", "recommendationIds":["rec-1"] }`. Merges user-confirmed recommendations into the **current** LOOP or Role without altering this run's frozen snapshot. Read-only generic templates are cloned into the project before modification.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' -d '{"model":"default"}' \
  "$AGENTFLOW_URL/api/runs/run-1/eval"
```

## Metrics & Analytics

### `GET /api/workflow-metrics`

Returns all `WorkflowMetrics[]`, `200`. Each item includes run counts, per-status counts, closed-loop/success/rework rates, average duration, token/tool/artifact totals, recent runs, and node metrics.

### `GET /api/analytics`

Query parameters:

- `projectId`, `workflowId`: Optional filters.
- `userId`, `issueSource`: Filter by assignee or requirement source (`local`, `gongfeng`, `tapd`).
- `scope=overview`: Returns lightweight aggregates needed by the usage page and skips delivery scanning.
- `grain`: Trend granularity, one of `day`, `week`, `month`, or `all` (aggregates entire history by month).
- `from`, `to`: Optional RFC 3339 timestamps; invalid values return `400`.

Returns `200` with `AnalyticsSnapshot`: `filter`, `summary`, `trend`, breakdowns by workflow/agent/executor/model/node, `failures`, `coverage`, `deliveries`, and `delivery`. `demo` provides average tokens, tool success rate, average human interventions, and auto-completion rate; `runTraces` provides a drill-down index `TAPD/Issue -> workflow_task_id -> run_id -> trace_id`, while raw events continue to be read via the paginated Run telemetry endpoint.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/analytics?projectId=platform&from=2026-09-01T00%3A00%3A00Z"
```

### `GET /api/observability/spec`

Returns the public observability spec supported by the runtime (`200`). This is a capability descriptor, not an ingestion endpoint; the internal `/api/otel/v1/traces` endpoint is not part of the public API.

## Scheduled Jobs

`ScheduleJob` has two kinds distinguished by `skipDispatch`, which cannot be combined in a single job.

Trigger jobs (`skipDispatch=false`) include `id`, `name`, `enabled`, `projectId`, `workflowId` / `useIssueWorkflow`, `intervalSec` or `cron`, recent execution result, and timestamps. When triggered, they scan unrun requirements in the project, run baseline gating, and dispatch LOOPs. Integration branch conflicts on a repository mark the job `waiting` with `blockers` and pause automatic dispatch; an alignment Agent automatically resolves conflicts and merges into the baseline.

Trigger jobs support optional `maxDispatch`, configuring the maximum number of requirements successfully triggered per execution (1-10; defaults to 10 when unset or `0`, including for existing jobs). Automatic runs and "Run Now" share this cap; requirements skipped due to existing tasks, baseline blockers, or dispatch checks do not count against the cap, and remaining requirements wait for subsequent executions. `lastPulled` still records all matching candidates, while `lastDispatched` records the actual number successfully triggered in this run. AI scheduled tasks do not use this setting.

AI scheduled tasks (`skipDispatch=true`) include `id`, `name`, `enabled`, `projectId`, `assistantPrompt`, `assistantModel`, `ownerUserId`, and `intervalSec` or `cron`. When triggered, they start a full-permission conversation turn as the saving user using the job's prompt. The model catalog is fetched via `GET /api/assistant/models?schedule=1`.

AI scheduled tasks always use automatic execution mode, unaffected by Studio chat approval settings, so platform writes do not require per-action human confirmation.

AI scheduled tasks have no separate duration cap: like regular chats, a turn ends when the CLI exits or someone stops it from the sessions page, and the tool gateway closes with the turn. If a scheduled job is already running on this instance when a cron trigger fires, the cron run is skipped without queuing or catching up after the current job finishes—it waits for the next cron slot. Manual runs still return `409`.

### `GET /api/schedule-jobs`

Returns all `ScheduleJob[]`, `200`, without pagination.

### `POST|PUT /api/schedule-jobs`

Creates or updates by `id` with identical semantics. `name` is required. Schedule is `intervalSec` (standard interval) or 5-field `cron` (UTC+8). AI scheduled tasks require `assistantPrompt` or a shared task version. Trigger jobs require `workflowId` and optionally `useIssueWorkflow`. On update, omitting `blockers` preserves the trigger job's baseline pause state.

The server binds `runAsUserId` to the signed-in user saving the job. Codex and Claude Code prefer "Account Sign-In" on that user's default personal Runner (requires Runner 0.10.2+ and an enabled CLI). When the default machine is offline or account sign-in is not enabled, the task runs the specified CLI and model in the cloud using that user's personal API Key; missing keys or execution failures record the specific reason on the job. When CodeBuddy lacks a personal key, it falls back to the platform shared key and can select only administrator-allowed models (empty or `default` selects the shared key's default model). Legacy jobs without an execution identity try the project Owner's, standalone task record Owner's personal credentials, and finally the platform shared key.

Saving without valid credentials returns `400`. Project members without credentials can still disable a job whose execution config is unchanged: the server re-verifies the project and execution config under a row lock and updates only `enabled` to `false`. If a concurrent modification breaks verification, it returns `409`.

For AI scheduled tasks, an empty `sessionMode` opens a new session on each run, while `fixed` always continues in the same session. When opening a new session each time, `sessionKeep` sets how many recent sessions to retain (`10` / `50` / `100`, `-1` for unlimited, default `50` if omitted; other values return `400`), deleting older sessions after each execution completes without affecting execution records.

Generates `id` if empty; `projectId` defaults to `platform`; `intervalSec < 30` is reset to `300`. Omitting `lastRunAt` on update preserves existing last-run fields. Returns `200` with the job on success, or `400` on validation/storage error.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"name":"Auto-fix production issues","enabled":true,"projectId":"platform","workflowId":"wf-dev","useIssueWorkflow":true,"intervalSec":3600}' \
  "$AGENTFLOW_URL/api/schedule-jobs"
```

### `DELETE /api/schedule-jobs/{id}`

Returns `200 {"ok":true}` on success; typically `400` if not found or deletion fails.

### `POST /api/schedule-jobs/{id}/run`

Starts the job on the server and returns `202` with `ScheduleJob` (`lastStatus=running`). This HTTP call does not wait for scanning, AI prompts, or dispatching to complete; closing the browser or disconnecting the MCP client will not cancel it. Poll `GET /api/schedule-jobs` until `lastStatus` becomes `success` / `failed` / `waiting`. Dispatched LOOPs continue running as independent long-running tasks.

- Returns `409` when `AGENTFLOW_SCHEDULER_ENABLED=false` on the current instance.
- Returns `409` when another scheduled job is already running on this instance.
- Typically returns `400` when the job does not exist.
- Failures after startup are recorded in `lastStatus` / `lastError` on the job rather than returned as the HTTP status of this `POST`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  "$AGENTFLOW_URL/api/schedule-jobs/job-1/run"
```

### `POST /api/schedule-jobs/{id}/enabled`

Enables or disables scheduling for a job. Request body `{"enabled": true|false}`, returning `200` with the updated `ScheduleJob`. Only `enabled` is modified: the prompt, execution identity (`runAsUserId`), and session mode remain unchanged, and any currently running execution is not interrupted. Requires project write permission (`403` for read-only members), returns `404` if the job does not exist, and `400` if `enabled` is missing.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST -H 'Content-Type: application/json' \
  -d '{"enabled":false}' "$AGENTFLOW_URL/api/schedule-jobs/job-1/enabled"
```

### `GET /api/schedule-job-executions`

Returns execution records `ScheduleJobExecution[]` in reverse start-time order. Each run (scheduled trigger or manual run) corresponds to one record containing `status` (`running` / `success` / `failed` / `waiting`), `error`, `durationMs`, candidate and dispatch counts, AI reply summary, and dispatched `runs[]` (`issueId`, `runId`). Up to 200 recent records are retained per job and deleted when the job is deleted. AI executions include `sessionId`. Execution records outlive sessions (sessions are pruned by `sessionKeep` and retention windows, or may be deleted manually), so the list checks on every read whether the session still exists and sets `sessionGone: true` if missing. This field is computed on read only and never persisted; in-progress executions are not flagged.

When each execution is claimed, a 32-character hex `traceId` is generated and written to both `lastTraceId` on the job and all scheduler logs for this execution (`schedule job <id> trace=<traceId>: ...`), allowing failure lookup in server logs. The platform tool `schedule_job_executions_list` (available in both `/mcp` and Studio assistant) maps to this endpoint; pasting a copied Trace ID to the assistant queries the execution by `query.traceId`. On server restart, executions that were still `running` before restart are marked `failed` ("Previous run interrupted (server restart)").

Query parameters: `projectId`, `jobId`, `status`, `traceId`, `limit` (default 100, max 500). Returns only records for jobs readable by the caller; if `jobId` points to an unauthorized job, returns `403`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/schedule-job-executions?projectId=platform&status=failed"
```

### `GET /api/schedule-job-executions/dashboard`

Returns one page of the execution dashboard with server-side filtering, counting, and pagination. Parameters: `projectId` (required), `jobId`, `status`, `since` (RFC 3339, executions started at or after this time), `q` (case-insensitive match across job name, job ID, Trace ID, error, AI reply, and dispatched runs), `offset`, `limit` (default 20, max 100). Returns:

- `items`: Execution records for the current page in reverse start-time order, with the same fields as above (including `sessionGone`).
- `total`: Number of matching records.
- `overview.current` / `overview.previous`: `total`, `finished`, `success`, `failed`, `running`, and `avgMs` for the last 7x24 hours (including the current hour) and the preceding 7x24 hours, varying only with `jobId`. Finished executions come from the hourly rollup table `schedule_job_execution_stats` (retained 30 days, deleted with the job), unaffected by the 200-record per-job retention cap; running executions are counted from the records table.
- `records`: Total retained records for the project; `recentFailed`: Failures in the last 7 days for the project (used for tab badge counts).

Missing `projectId` or invalid `since` format returns `400`; a `jobId` belonging to an unauthorized project returns `403`. The stats table accumulates starting from deployment. During upgrades, after backing up and stopping the platform, you may manually run `migrations/039_schedule_execution_legacy_stats.sql` to backfill missing hourly buckets from still-retained legacy executions; the script does not overwrite existing buckets, refuses to backfill if partial overlap is detected, does not reconstruct pruned records, and does not estimate historical tokens.

Optional `model`, `usage`, and `costCny` on AI execution records store token consumption and cost estimates for this generation, including retries and calls reported before failure, excluding prior runs in the same fixed session or downstream LOOPs. Missing `usage` indicates none was reported. `overview.current` / `overview.previous` additionally return `metered`, `tokens` (`total`, `input`, `output`, `cacheRead`, `cacheWrite`), `avgTokens`, `priced`, and `costCny`. `tokens.total` prefers the model-reported total, falling back to input + output without adding cache breakdowns. `avgTokens` averages only over metered executions, and `priced` counts only executions with computable pricing.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/schedule-job-executions/dashboard?projectId=platform&status=failed&offset=0&limit=20"
```

Scheduled dispatch freezes the integration branch context and avoids duplicate execution of the same requirement. Whether a requirement has been clarified does not block dispatch. Worker signals, instance leases, and sandbox reclamation are internal mechanisms and not part of the public scheduling API.
