# Capability Registry API

See [README](README.md) for authentication and common status codes. All `GET` list endpoints on this page return full JSON arrays without pagination; all `PUT` endpoints save/overwrite by `id`.

## Initialization Snapshot

### `GET /api/bootstrap`

Returns the aggregated object required to initialize Studio, `200`:

```json
{
  "projects":[],
  "repositories":[],
  "agents":[],
  "rules":[],
  "skills":[],
  "mcpServers":[],
  "executors":[],
  "sandboxes":[],
  "workflows":[],
  "syncConfig":{},
  "scheduleJobs":[],
  "schedulerEnabled":true,
  "storage":{"driver":"mysql","database":true,"note":"..."}
}
```

Sensitive project and repository tokens are redacted. Agents here are catalog summaries: large fields such as `prompt`, `interventions`, `artifactOutputs`, and `verification` are omitted, keeping only IDs, description summaries, executor/model, Rule/Skill/MCP references, and a simplified `loop`; call the Agent detail endpoint for the full definition.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" "$AGENTFLOW_URL/api/bootstrap"
```

## Agents

Core `AgentDefinition` fields include:

```json
{
  "id":"agent-dev",
  "name":"R&D Agent",
  "version":1,
  "description":"Implement R&D tasks",
  "prompt":"Read task input {{input}} and relevant source files, making minimal and complete edits...",
  "rules":["rule-secure"],
  "skills":["skill-go"],
  "mcpServers":["gongfeng"],
  "executorId":"codebuddy",
  "model":"model-name",
  "loop":{"enabled":true,"maxIterations":3,"exitCondition":"all_gates_pass","onExhausted":"human"},
  "interventions":[],
  "artifactOutputs":[],
  "verification":[]
}
```

### `GET /api/agents`

Returns full `AgentDefinition[]`, `200`. Passing `projectId` returns only Roles belonging to that project plus Roles explicitly shared by other projects; legacy unowned Roles are not returned as global Roles.

### `PUT /api/agents`

`id`, `name`, and `projectId` are required (updating an existing Role may reuse its current `projectId`); `version` `0` is normalized to `1`. Returns `200` with the saved Agent on success, or `400` on storage/version error.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"agent-dev","name":"R&D Agent","projectId":"platform","version":1,"rules":[],"skills":[],"mcpServers":[],"loop":{"enabled":false},"verification":[]}' \
  "$AGENTFLOW_URL/api/agents"
```

### `GET /api/agents/{id}`

Returns the full Agent, `200`; `404` if not found.

### `GET /api/agents/{id}/revisions`

Returns `DefinitionRevision[]` for the Agent, `200`; `404` if the Agent does not exist. Revisions contain `id`, `kind`, `entityId`, `version`, `revision`, `name`, `summary`, `payload`, and `createdAt`.

### `GET /api/agents/{id}/revisions/{revisionId}`

Returns a historical revision belonging to the Agent; returns `404` if not found or if the revision does not belong to this Agent.

### `POST /api/agents/{id}/revisions/{revisionId}/restore`

No request body. Returns `200` with the restored Agent on success; `404` if the Agent does not exist; typically `400` if the revision is invalid or restore fails.

### `DELETE /api/agents/{id}`

Deletes a Role definition. Preconditions: the Role must not be referenced by any workflow and must not be shared; otherwise returns `409` explaining why. Returns `204` on success, or `404` if the Role does not exist.

## Rules & Skills

### `GET /api/rules`

Returns `RuleDefinition[]` with fields `id`, `name`, `projectId`, `shared`, `description`, `content`, `priority`, and `updatedAt`, `200`. Use the `projectId` query parameter to return only assets for a specific project.

### `PUT /api/rules`

`id`, `name`, and `projectId` are required. Setting `shared=true` makes it read-only accessible to other projects; sharing cannot be revoked while still referenced by shared Roles. Returns `200 {"ok":true}` on success, or `400/404/409` on failure.

### `DELETE /api/rules?id={id}`

Deletes a rule. Preconditions: not shared and not referenced by any Role, otherwise `409`; returns `204` on success, `400` if `id` is missing, and `404` if not found.

### `GET /api/skills`

Returns `SkillDefinition[]`, `200`. Use the `projectId` query parameter to return only assets for a specific project. The file manifest is provided by `fileRefs`, and file contents are downloaded via `GET /api/skills/:id/files/SKILL.md`.

### `PUT /api/skills`

`id`, `name`, and `projectId` are required. On creation, legacy clients submitting `content` are supported by saving it as `SKILL.md` (10 MiB max per file). When updating an existing skill, only metadata is saved; the `files` map is ignored—use `POST /api/skills/:id/files` to upload files.

Setting `shared=true` makes it read-only accessible to other projects; sharing cannot be revoked while still referenced by shared Roles. Returns `200 {"ok":true}` on success, or `400/404/409` on failure.

### `DELETE /api/skills?id={id}`

Deletes a skill and its `skill_files` binary files. Preconditions: not shared and not referenced by any Role, otherwise `409`; returns `204` on success, `400` if `id` is missing, and `404` if not found.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"rule-secure","name":"Security Guidelines","content":"Never commit secrets","priority":100}' \
  "$AGENTFLOW_URL/api/rules"
```

## MCP Servers

`MCPServerDefinition` fields are `id`, `name`, `description`, `transport`, `command`, `args`, `workingDirectory`, `installScript`, `fileRefs`, `url`, `environment`, `headers`, `authType`, `timeoutSec`, and `updatedAt`. `authType=github-token` injects the requirement assignee's GitHub Token for the official GitHub MCP at runtime; the asset itself must never store personal tokens. Uploaded files for stdio MCPs are stored in `mcp_files`, while the payload stores only the `fileRefs` manifest.

### `GET /api/mcp-servers`

Returns `MCPServerDefinition[]`, `200`.

### `PUT /api/mcp-servers`

`id` is required. `transport=http` requires an `http://` or `https://` URL; `transport=stdio` or empty requires `command`; `timeoutSec` range is 0-600. Returns `200 {"ok":true}` on success and reloads the sync config; `400` on validation failure.

### `POST /api/mcp-servers/:id/files`

Uploads a stdio MCP folder or ZIP via multipart file field `files`, passing relative folder paths in parallel `paths` fields. Each upload batch replaces the entire file tree for that MCP, stored in MySQL; limits are 1 MB per file, 64 MB total, and up to 500 files. ZIP path traversal, absolute paths, and symlinks are rejected.

### `GET|DELETE /api/mcp-servers/:id/files/:path`

Downloads or deletes an uploaded file. Deletion refreshes `fileRefs` on the MCP payload.

### `POST /api/mcp-servers/import`

Batch import. Request body may be:

- A single MCP object;
- An array of MCP objects;
- `{"mcpServers": ...}` or `{"servers": ...}`;
- An object map keyed by server ID.

Every entry is validated and saved; returns `200` on success:

```json
{"imported":2,"servers":[{"id":"gongfeng","name":"Gongfeng","transport":"http","url":"https://..."}]}
```

Invalid JSON, an empty list, or entry validation failure returns `400`. Duplicate `id` values within the same import (trimmed, case-insensitive) also return `400`, and the entire batch is rejected.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '[{"id":"docs","name":"Docs MCP","transport":"http","url":"https://mcp.example.com","timeoutSec":30}]' \
  "$AGENTFLOW_URL/api/mcp-servers/import"
```

## Executors

### `GET /api/executors`

Returns the read-only built-in CLI catalog (CodeBuddy, Codex, Claude Code, as well as OpenCode, Cursor CLI, Antigravity, Kimi Code, Pi, DeepSeek Harness, and ZCode). CLIs cannot be added or modified via API; models are configured per Agent, and API Key / Base URL come from the requirement assignee's Personal settings (or the project Owner's if unassigned).

## Sandbox Profiles

For `docker` sandboxes, the Dockerfile is stored inline on the sandbox and shared along with it—there is no separate Dockerfile asset. `native` sandboxes hold only environment variables and use tools already installed on whichever machine actually executes them (the user's Runner, a cloud Runner, or the platform host), cloning repositories from that machine's shared repo cache. Legacy `/api/dockerfiles`, `/api/environments`, environment install scripts, and the `local` driver type have been removed; existing deployments must complete [Sandbox Migration 041](../deployment.md#migrating-existing-sandboxes-to-inline-assets) before starting the new version.

### `GET /api/sandboxes`

Returns `SandboxProfile[]`, `200`. Fields are `id`, `name`, `driver` (`native|docker`; saving `seatbelt` or `bwrap` normalizes to `native`, which resolves at runtime to seatbelt on macOS and bwrap on Linux; unmigrated `local` rows also read as `native`), `dockerfile`, `readOnlyRootFS`, `environment`, and optional `toolchain`, `cpuMillicores`, `memoryMiB`, `storageMiB`. `toolchain` records installed tools and versions inside the sandbox so Agents can select a sandbox. `dockerfile` is `{content, files}`, where `files` maps build context relative paths to contents.

### `PUT /api/sandboxes`

`id` is required; returns `200 {"ok":true}` on success, or `400` on validation/storage error. `docker` requires non-empty `dockerfile.content`; `dockerfile` and `readOnlyRootFS` apply only to `docker` and are discarded on save if switched to `native`. Keys in `files` must be safe relative paths, and env var names must not contain `=` or NUL. Passing `driver` as `local` returns `400`.

Docker sandboxes accept integer `cpuMillicores`, `memoryMiB`, and `storageMiB`. `1000` millicores equals 1 core.
When enabled, minimum values are `10` millicores for CPU, `6` MiB for memory, and `1` MiB for storage.
Omitting or passing `0` uses the Runner's configured limit; when both are set, the smaller value is used.
`storageMiB` limits the container writable layer and is skipped automatically if the Runner's Docker storage driver does not support quotas.
For `native` sandboxes, these three fields may be omitted or set to `0`.

### `DELETE /api/sandboxes?id={id}`

Deletes a sandbox profile. Preconditions: must not be the built-in `generic-docker`, must not be shared, and must not be referenced by any LOOP, otherwise `409`; returns `204` on success.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"sandbox-go","name":"Go Isolated Sandbox","projectId":"my-project","driver":"docker","cpuMillicores":1500,"memoryMiB":2048,"storageMiB":8192,"dockerfile":{"content":"FROM golang:1.23\nWORKDIR /workspace\n"},"readOnlyRootFS":false}' \
  "$AGENTFLOW_URL/api/sandboxes"
```

`/api/sandboxes` manages only profile configurations referenced by LOOPs; it does not create, query, or reclaim runtime sandboxes, and sandbox reclamation is not a public API.
