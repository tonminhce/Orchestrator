# Orqestra HTTP API

This documentation reflects the current implementation in `internal/httpapi/server.go`, `dispatch.go`, and `schedule.go`. Endpoints are organized by domain:

- [Collaboration & Requirements](collaboration.md): Projects, repositories, issues, comments, clarification, and tasks
- [Capability Registry](registry.md): Agents, rules, skills, MCP servers, executors, environments, and sandbox profiles
- [Asset Evolution](evolution.md): Issue diagnosis, candidate replay, per-project canary, versions, and rollback
- [Orchestration & Runs](orchestration.md): LOOPs, runs, approvals, logs, artifacts, analytics, and scheduled jobs
- [Shared AI Schedules & Subscriptions](shared-schedules.md): Published versions, business parameters, standalone execution, and manual upgrades
- [External Sync](sync.md): Gongfeng / TAPD sync

## General Conventions

- Example base URL: `http://127.0.0.1:8090`.
- Except for downloads and SSE, requests and responses are UTF-8 JSON. Write requests use `Content-Type: application/json`.
- The JSON request body limit is 2 MiB.
- Timestamps use RFC 3339, e.g., `2026-09-02T12:00:00Z`.
- The server may enable gzip for regular responses; clients can send `Accept-Encoding: gzip`. Responses for SSE, OTLP, and explicit `text/event-stream` requests are not compressed.
- Except for run logs and telemetry, list endpoints return full arrays without general pagination.
- Cross-origin browser requests are only allowed from the same host as the API; cross-origin requests return `403`. Preflight `OPTIONS` requests return `204`.

### Authentication

When `AGENTFLOW_AUTH_REQUIRED=true` is set in production:

- Studio uses an HttpOnly cookie issued after password sign-in at `/login.html`; `POST /api/auth/password` requires a same-origin `Origin` header and JSON `{login,password}`.
- Signed-in users can request personal tokens under "Access Methods -> My Tokens"; REST API and MCP requests use
  `Authorization: Bearer afp_<token>`.
- Plaintext tokens are displayed only once and support expiration, last-used timestamps, and immediate revocation.
- `GET/POST /api/auth/tokens` and `DELETE /api/auth/tokens/{id}` accept only a sign-in cookie;
  Bearer tokens are not allowed to create additional tokens.
- Missing, expired, or revoked credentials return `401` with
  `WWW-Authenticate: Bearer realm="AgentFlow"`.
- `-basic-user` / `-basic-pass` provide legacy perimeter Basic Auth for backward compatibility.
- Examples in this documentation use environment variables to avoid writing credentials into shell history:

```bash
export AGENTFLOW_URL=http://127.0.0.1:8090
export AGENTFLOW_TOKEN='afp_xxx'
curl -H "Authorization: Bearer $AGENTFLOW_TOKEN" "$AGENTFLOW_URL/api/health"
```

### Common Responses & Status Codes

Errors are typically formatted as:

```json
{"error":"error description"}
```

- `200 OK`: Read, update, or action succeeded; some write endpoints return `{"ok":true}`.
- `201 Created`: Run created, task dispatched, or LOOP cloned successfully.
- `204 No Content`: LOOP deleted or CORS preflight succeeded.
- `400 Bad Request`: Invalid JSON, missing fields, invalid references, or invalid business parameters.
- `401 Unauthorized`: Basic Auth or credential verification failed.
- `403 Forbidden`: Cross-origin request rejected or execution disabled on this instance.
- `404 Not Found`: Resource or subpath does not exist.
- `405 Method Not Allowed`: Path exists, but HTTP method is not supported.
- `409 Conflict`: Version conflict, disallowed state, duplicate dispatch, active run blocking deletion, or scheduler disabled.
- `500 Internal Server Error`: Streaming unsupported or clarification executor failed.
- `504 Gateway Timeout`: AI clarification exceeded 10 minutes.

Note: Most underlying storage/engine errors currently map to `400` rather than `500`. Some `PUT` registration endpoints require `id`; when omitted, the current implementation may return an empty `200`, so callers should still treat `id` as required.

## API Index

### General

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Health check, returns `{"status":"ok","role":"api"}` |
| `GET` | `/api/capabilities` | Lists public HTTP/MCP operations |
| `GET` | `/api/bootstrap` | Fetches Studio initialization catalogs and storage info in one call |
| `POST`, `DELETE` | `/mcp` | Stateless MCP Streamable HTTP entrypoint |

### Collaboration & Requirements

| Method | Path |
|---|---|
| `GET`, `POST`, `PUT` | `/api/projects` |
| `GET` | `/api/projects/{id}` |
| `GET`, `POST`, `PUT`, `DELETE` | `/api/repositories` |
| `GET` | `/api/repositories/{id}` |
| `GET`, `POST`, `PUT` | `/api/issues` |
| `GET` | `/api/issues/{issueId}` |
| `POST` | `/api/issues/{issueId}/comments` |
| `GET` | `/api/issues/{issueId}/runs` |
| `POST` | `/api/issues/{issueId}/chat-clarify` |
| `POST` | `/api/issues/{issueId}/reopen` |
| `POST` | `/api/issues/{issueId}/dispatch` |
| `POST` | `/api/chat-clarify` |
| `POST` | `/api/chat-clarify/cancel` |
| `GET` | `/api/tasks` |
| `GET` | `/api/tasks/{id}` |

### Capability Registry

| Method | Path |
|---|---|
| `GET`, `PUT` | `/api/agents` |
| `GET` | `/api/agents/{id}` |
| `DELETE` | `/api/agents/{id}` |
| `GET` | `/api/agents/{id}/revisions` |
| `GET` | `/api/agents/{id}/revisions/{revisionId}` |
| `POST` | `/api/agents/{id}/revisions/{revisionId}/restore` |
| `GET`, `PUT`, `DELETE` | `/api/rules` |
| `GET`, `PUT`, `DELETE` | `/api/skills` |
| `GET`, `PUT` | `/api/mcp-servers` |
| `POST` | `/api/mcp-servers/import` |
| `GET` | `/api/executors` |
| `GET`, `PUT`, `DELETE` | `/api/sandboxes` |

### Orchestration, Runs & Observability

| Method | Path |
|---|---|
| `GET`, `PUT` | `/api/workflows` |
| `GET`, `DELETE` | `/api/workflows/{id}` |
| `GET` | `/api/workflows/{id}/revisions` |
| `GET` | `/api/workflows/{id}/revisions/{revisionId}` |
| `POST` | `/api/workflows/{id}/revisions/{revisionId}/restore` |
| `POST` | `/api/workflows/{id}/publish` |
| `POST` | `/api/workflows/{id}/clone` |
| `GET` | `/api/workflow-metrics` |
| `GET` | `/api/analytics` |
| `GET` | `/api/observability/spec` |
| `GET`, `POST` | `/api/runs` |
| `GET`, `DELETE` | `/api/runs/{runId}` |
| `GET` | `/api/runs/{runId}/stream` |
| `GET` | `/api/runs/{runId}/wait` |
| `GET` | `/api/runs/{runId}/logs` |
| `GET` | `/api/runs/{runId}/logs.txt` |
| `GET` | `/api/runs/{runId}/telemetry` |
| `GET` | `/api/runs/{runId}/artifacts/{artifactId}` |
| `POST` | `/api/runs/{runId}/approve` |
| `POST` | `/api/runs/{runId}/pass` |
| `POST` | `/api/runs/{runId}/reject` |
| `POST` | `/api/runs/{runId}/retry` |
| `GET`, `POST` | `/api/runs/{runId}/workspace/restore` |
| `POST` | `/api/runs/{runId}/decline-retry` |
| `POST` | `/api/runs/{runId}/cancel` |
| `GET`, `POST`, `PUT` | `/api/schedule-jobs` |
| `DELETE` | `/api/schedule-jobs/{id}` |
| `POST` | `/api/schedule-jobs/{id}/run` |
| `POST` | `/api/schedule-jobs/{id}/enabled` |
| `GET` | `/api/schedule-job-executions` |

### Sync

| Method | Path |
|---|---|
| `GET`, `POST`, `PUT` | `/api/sync/config` |
| `POST` | `/api/sync/now` |
| `GET` | `/api/sync/logs` |
| `GET` | `/api/sync/status` |
| `POST` | `/api/sync/create` |

## Public Capability Discovery & MCP

### `GET /api/capabilities`

Returns `200`:

```json
{
  "operations":[
    {"name":"projects_list","description":"List projects with secrets redacted","method":"GET","path":"/api/projects","readOnly":true}
  ],
  "mcp":{"streamableHttp":"/mcp","stdioCommand":"agentflow-mcp"}
}
```

`operations` is the capability manifest shared by both HTTP and MCP. It explicitly excludes signals, OTLP, leases, and sandbox maintenance.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/capabilities"
```

### `POST /mcp`

Stateless JSON-RPC 2.0 MCP entrypoint with a 4 MiB max request body. Supports protocol versions `2024-11-05`, `2025-03-26`, and `2025-06-18` (other versions fall back to `2025-06-18`). Supports:

- `initialize`, `ping`
- `tools/list`, `tools/call`
- `resources/list`, `resources/templates/list`, `resources/read`
- `notifications/*` (returns HTTP `202` with no JSON-RPC response)

`tools/list` is generated from the operation manifest in `/api/capabilities`. The `tools/call` argument format is:

```json
{"name":"issues_dispatch","arguments":{"path":{"id":"issue-1"},"query":{},"body":{"rerun":true}}}
```

Underlying HTTP 2xx / non-2xx responses map to tool result `isError:false` / `true`, respectively; JSON responses are also placed in `structuredContent.data`, with the original HTTP status in `structuredContent.status`. Artifacts and logs can also be read through the `agentflow://runs/{runId}/artifacts/{artifactId}` and `agentflow://runs/{runId}/logs` resource templates.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  "$AGENTFLOW_URL/mcp"
```

HTTP is `200` when a JSON-RPC response is returned, `400` on JSON parse failure, and `405` for `GET /mcp` and other unsupported methods. `DELETE /mcp` returns `204`; because the service is stateless, this is solely for protocol compatibility and does not destroy a session. MCP uses the same deployment-level Basic Auth as the public API.

## Endpoints Explicitly Outside the Public API

The following implementation details must not be treated as stable capabilities by external clients:

- `POST /api/runs/{runId}/signals`: Internal entrypoint for Workers to report envelopes to the control plane.
- `POST /api/otel/v1/traces`: Loopback-only internal OTLP ingestion entrypoint; local calls bypass Basic Auth even when Basic Auth is enabled.
- `ownerInstanceId`, `leaseUntil`, `executionGeneration`, `workspaceHost`, `workspaceRoot` on runs, and `sandboxId` on nodes/runs: Instance lease and execution placement metadata, opaque diagnostic fields only.
- Sandbox reclamation, cleanup, and lifecycle operations: Currently have no public HTTP endpoints. `/api/sandboxes` manages sandbox profile templates only and does not perform reclamation.

Accordingly, this documentation set does not provide invocation examples for Worker signals, OTLP, lease management, or sandbox reclamation.
