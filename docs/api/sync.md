# Gongfeng & TAPD Sync API

See [README](README.md) for authentication and common status codes. The sync service accesses external systems using MCP Servers from the registry and project/repository configurations.

When a work item is first imported, its platform requirement status is initialized from its Gongfeng / TAPD status. On subsequent syncs of an existing requirement (automatic, manual, scheduled pull, or single-item re-sync), the platform status, close source, and automation execution state are preserved; only the external content and the raw status and sync timestamp inside `externalRef` are refreshed. External closure still blocks execution via the raw status without overwriting the existing requirement's platform status, and reopening externally does not automatically reopen the platform requirement.

For TAPD requirements and tasks, `owner` is mapped as the platform assignee; for bugs, `current_owner` is used. For multi-user fields, only the first non-empty person is taken and matched by platform login name or Chinese name. If no match is found, manual imports fall back to the current operator, while automatic sync falls back to the project Owner. Existing work items keep their platform assignee and are filled in using the rules above only when unassigned.

## Sync Configuration

`SyncConfig` fields:

```json
{
  "playbookSeedRev":1,
  "gongfengProjectId":"10001",
  "gongfengMcpUrl":"https://...",
  "tapdWorkspaceId":"123",
  "tapdIterationId":"456",
  "tapdMcpUrl":"https://...",
  "autoSyncEnabled":true,
  "autoSyncIntervalSec":300,
  "lastSyncAt":"2026-09-02T12:00:00Z",
  "lastSyncStatus":"success",
  "lastSyncError":""
}
```

### `GET /api/sync/config`

Returns the current configuration, `200`.

### `POST|PUT /api/sync/config`

Both methods have identical semantics. Saves the configuration, reconfigures the sync service, and starts/refreshes automatic sync. If `autoSyncIntervalSec <= 0`, it defaults to `300`. Client-submitted `lastSyncAt`, `lastSyncStatus`, and `lastSyncError` are ignored so the server's current values are preserved.

Returns `200` with the saved `SyncConfig` on success, or `400` on JSON/storage error.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"gongfengProjectId":"10001","tapdWorkspaceId":"123","tapdIterationId":"456","autoSyncEnabled":true,"autoSyncIntervalSec":300}' \
  "$AGENTFLOW_URL/api/sync/config"
```

## Manual Pull

### `POST /api/sync/now`

No request body. Reloads MCP auth configuration, starts a full pull in the background, and returns immediately:

```json
{"status":"started","syncing":true}
```

Normal status code is `200`. This is an async long-task starter endpoint: `200` means only that the goroutine has started, not that the sync succeeded, and no task ID is returned. Poll `/api/sync/status` for `syncing` and the latest result in `config`, or inspect `/api/sync/logs`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  "$AGENTFLOW_URL/api/sync/now"

curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/sync/status"
```

The current implementation does not change the HTTP response if another sync is already running; concurrency mutexes are handled internally by the sync service.

## Status & Logs

### `GET /api/sync/status`

Returns `200`:

```json
{
  "syncing":false,
  "config":{"lastSyncStatus":"success","lastSyncAt":"..."},
  "logs":[]
}
```

`logs` contains recent sync records in the format below.

### `GET /api/sync/logs`

Returns up to the 100 most recent `SyncLog[]` entries, newest first, without cursor pagination:

```json
[
  {
    "id":"sync-...",
    "direction":"pull",
    "source":"gongfeng",
    "action":"sync_issues",
    "status":"success",
    "count":12,
    "message":"...",
    "startedAt":"...",
    "finishedAt":"..."
  }
]
```

Normal status code is `200`. Up to 200 entries are retained internally, while the API exposes only the most recent 100.

## Pushing Existing Issues to External Systems

### `POST /api/sync/create`

Request:

```json
{"issueId":"issue-1","target":"gongfeng"}
```

- `issueId` and `target` are required.
- `target` must be `gongfeng|tapd`.
- When pushing to Gongfeng, an Issue without a bound repository tries to inherit the project's default repository; a valid Gongfeng repository configuration is still required.
- Reloads MCP auth configuration before calling.

Returns `200` with the saved Issue including `source` and `externalRef`; field errors or external creation failures typically return `400`; missing Issue returns `404`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"issueId":"issue-1","target":"tapd"}' \
  "$AGENTFLOW_URL/api/sync/create"
```

When creating a new local Issue, you can also pass `syncTarget` directly in `POST /api/issues`; see [Collaboration & Requirements API](collaboration.md).

## Relationship to Scheduled Jobs

Auto-sync configuration controls periodic pulls; `/api/schedule-jobs` pulls candidates by Gongfeng/TAPD source and dispatches a designated LOOP—they are not the same task model. See [Orchestration & Runs API](orchestration.md) for scheduled job endpoints.

The sync API has no SSE, file download, or pagination endpoints. External MCP authentication, internal Worker signals, OTLP, instance leases, and sandbox reclamation are not part of the public API on this page.
