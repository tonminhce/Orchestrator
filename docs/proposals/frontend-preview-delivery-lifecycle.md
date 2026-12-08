# AgentFlow Frontend Preview and Deliverable Lifecycle Proposal

> Status: Pending review  
> Baseline: `master@4ee2db5` (2026-09-19)  
> Target audience: Development agents working on Engine, Runner, HTTP API, Studio, and infrastructure  
> Core principle: **Workspace is the production process; Preview is the delivered asset.**

## 1. Background

AgentFlow already supports browsing a run's workspace via embedded VS Code in Run Details, but cleans up the workspace immediately upon successful delivery. This behavior makes sense for backend tasks; for frontend tasks, however, if previewing depends on the workspace and dev server staying alive, the preview vanishes along with the workspace upon success. Conversely, keeping the workspace alive long-term just for previews would retain source code, `.git`, dependencies, caches, CLI Home, and Docker writable layers, leading to unbounded disk costs.

The right abstraction is not "skip workspace cleanup for frontend runs", but:

```text
Running Workspace
      ↓ Delivery finalization
Extract Preview Artifact
      ↓
Destroy Workspace / Sandbox
      ↓
Retain lightweight, controlled, TTL-bound Preview
```

## 2. Current Master Facts

### 2.1 Workspace and UI

- Run Details already has a "Workspace" tab embedding read-only VS Code via `/vscode.html?run=...`.
- VS Code reads directories, files, diffs, logs, and search results through `/api/runs/:id/workspace/*`.
- The workspace may reside on the control plane or on a Runner; Runner workspaces are read through the existing control channel.
- Once `workspaceCleanedAt` is set, both UI and API explicitly show that the workspace has been deleted.

Related code:

- `web/app.js`: `vscodeWorkbenchURL`, `workspacePaneHTML`.
- `web/vscode.js`: read-only VS Code workbench.
- `internal/httpapi/run_workspace.go`: workspace reading and Runner forwarding.

### 2.2 Cleanup After Success

- Once a Run enters `succeeded` or `cancelled`, `cleanupRunWorkspace` is called immediately.
- Cleanup first sets `workspace_cleaned_at` to the current time, making the workspace immediately inaccessible.
- For local execution, the Docker container, temporary image, and workspace are destroyed.
- For Runner execution, a persistent `cleanup_run` task is created to delete the container and `runs/<runId>` on the Runner.
- Failed Runs retain their workspace for in-place retry; old containers are reclaimed upon re-dispatch.

Related code:

- `internal/engine/engine.go`: `finish`, `cleanupWorkspace`.
- `internal/repo/runs.go`: `TerminalWorkspaceCleanupRuns`, `ClaimRunWorkspaceCleanup`.
- `internal/runtime/sandbox_manager.go`: `DestroyRun`.
- `internal/runner/daemon.go`: `executeRunCleanup`.

### 2.3 Existing Artifacts Cannot Carry Website Build Outputs

Current `run_artifacts` is designed for small immutable reports like Markdown/JSON:

- Content is stored in MySQL `LONGTEXT`.
- Runner completion endpoint allows at most 64 files.
- Runner single-file limit is 1MB.
- `ArtifactContract` describes only single-file paths.
- There is currently no blob/object storage abstraction, directory archive upload, or binary download channel.

Therefore `dist/` cannot simply be stuffed into `run_artifacts.content`.

## 3. Goals

1. Successful Runs still delete their workspace and dev sandbox promptly.
2. Purely static frontend deliverables can be previewed long-term or per TTL after delivery.
3. Preview content is isolated from the AgentFlow main site and cannot read platform cookies, LocalStorage, or call platform APIs.
4. Local execution and Runner execution share the same Preview metadata and storage protocol.
5. Preview generation failure does not alter the business delivery outcome by default, but must be visible; workflows can explicitly configure it as required.
6. Previews have size limits, file count limits, TTLs, idle stop, per-project quotas, and auditing.
7. Preserve an evolution path for SSR, service-based frontends, and complex full-stack environments without permanently retaining workspaces in MVP.

## 4. Non-Goals

- MVP does not auto-guess build commands for arbitrary projects.
- MVP does not scan listening ports and pick "the largest port".
- MVP does not archive the entire workspace as a preview.
- MVP does not expose container IPs directly to the browser.
- MVP does not execute untrusted HTML under the same-origin path of the AgentFlow main site.
- MVP does not support permanently running preview containers.
- MVP does not treat local Docker images as long-term cross-machine deliverables.

## 5. Tiered Lifecycle

```text
Hot: Run is executing
- Full workspace
- Sandbox / Docker container
- VS Code
- Optional dev server
- Lifecycle tied to Run

Warm: Run delivered, interactive preview available
- Workspace deleted
- Static bundle or OCI image
- Screenshot
- Preview metadata
- TTL / quota / idle stop

Cold: Preview expired
- Git commit / MR / patch
- Run logs / telemetry
- Standard immutable artifacts
- Screenshot (optionally retained long-term)
- Preview bundle/image deleted
```

Recommended default policies:

| Type | Warm Asset | Default TTL | Runtime Resources |
|---|---|---:|---|
| Backend task | None | 0 | Cleaned up immediately on success |
| Static SPA | Compressed static bundle + screenshot | 30 days (hard cap) | No resident container |
| SSR/Node service | OCI image + screenshot | 3 days | Started on demand, stopped after 10m idle |
| Complex full-stack | Preview Environment bundle | 24 hours | Explicit start, strict quota |
| Pinned | Retained per project policy | Max 30 days or admin policy | Still subject to capacity cap |

All defaults must be configurable and must not be hardcoded in the frontend.

## 6. Overall Architecture

```text
WorkflowSnapshot.preview
        |
        v
Run finishes node execution
        |
        v
Preview Finalizer
  |-- Validate PreviewContract
  |-- Archive locally or on Runner
  |-- Upload to PreviewStore
  |-- Optional screenshot
  |-- Write run_previews
        |
        v
Preview status becomes ready / failed
        |
        v
Release cleanup hold
        |
        v
Existing workspace/sandbox cleanup
        |
        v
Studio obtains short-lived Preview Session
        |
        v
Separate preview origin serves static content or reverse-proxies
```

Core new components:

1. `PreviewContract`: delivery contract frozen with `WorkflowSnapshot`.
2. `PreviewFinalizer`: finalization stage between Run success and workspace cleanup.
3. `PreviewStore`: binary/directory deliverable storage interface.
4. `run_previews`: preview metadata and state.
5. `Preview Gateway`: access entry point on a separate origin.
6. `Preview GC`: cleanup for TTL, capacity, and orphaned resources.
7. Runner built-in action for preview archive/upload.

## 7. PreviewContract

Recommend adding a Run-level preview contract to `domain.WorkflowDefinition`, frozen with `WorkflowSnapshot`:

```go
type PreviewContract struct {
    Enabled      bool   `json:"enabled"`
    Kind         string `json:"kind"`          // static; later service/environment
    SourcePath   string `json:"sourcePath"`    // relative path in run workspace
    IndexFile    string `json:"indexFile"`     // defaults to index.html
    SPAFallback  bool   `json:"spaFallback"`
    Required     bool   `json:"required"`
    CaptureShot  bool   `json:"captureScreenshot"`
    RetentionSec int64  `json:"retentionSec,omitempty"`
}
```

MVP accepts only `kind=static`.

### 7.1 Why Not Run `npm build` Automatically in Finalizer

Building is workflow behavior and should be performed by an observable, retryable script/agent node. Preview Finalizer only validates and archives the declared directory and does not execute arbitrary model-generated commands.

Recommended LOOP:

```text
Implementation node
  ↓
Test node
  ↓
Frontend build node: npm ci && npm run build
  ↓
Preview Finalizer: archive repo/dist
  ↓
Workspace cleanup
```

This keeps build logs and failure causes in the normal Run trace, allows build failures to use existing retry/onFailure mechanisms, and avoids re-injecting Git, npm, or business credentials into Finalizer.

### 7.2 Path Rules

- `SourcePath` must be a relative path within the run workspace.
- Multi-repository tasks must explicitly include the directory, e.g., `frontend/dist`.
- Reject absolute paths, `..`, empty paths, and symlinks escaping boundaries.
- Reject symlinks, hardlinks, devices, sockets, and FIFOs when archiving.
- `IndexFile` must exist.
- Defaults: max 20,000 files, 100MB compressed archive, 500MB expanded; configurable within platform hard caps.

## 8. Data Model

Add a dedicated table rather than reusing `run_artifacts.content`:

```sql
CREATE TABLE run_previews (
  id VARCHAR(64) PRIMARY KEY,
  run_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL DEFAULT '',
  kind VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  source_path VARCHAR(1024) NOT NULL DEFAULT '',
  storage_key VARCHAR(1024) NOT NULL DEFAULT '',
  content_sha256 CHAR(64) NOT NULL DEFAULT '',
  compressed_size BIGINT NOT NULL DEFAULT 0,
  expanded_size BIGINT NOT NULL DEFAULT 0,
  file_count INT NOT NULL DEFAULT 0,
  entry_file VARCHAR(512) NOT NULL DEFAULT 'index.html',
  spa_fallback TINYINT(1) NOT NULL DEFAULT 0,
  owner_runner_id VARCHAR(64) NOT NULL DEFAULT '',
  screenshot_key VARCHAR(1024) NOT NULL DEFAULT '',
  error_text TEXT,
  last_accessed_at DATETIME(3) NULL,
  expires_at DATETIME(3) NULL,
  created_at DATETIME(3) NULL,
  updated_at DATETIME(3) NULL,
  UNIQUE KEY uq_run_previews_run (run_id),
  KEY idx_run_previews_status_expiry (status, expires_at),
  KEY idx_run_previews_project (project_id, created_at)
);
```

Recommended states:

```text
pending -> archiving -> ready -> expired -> deleting -> deleted
pending/archiving -> failed
pending -> skipped   # No frontend project in workspace; do not fail main flow
```

Later service-based previews add `starting -> running -> stopped`. Do not treat container IDs or dynamic ports as long-term truth; they belong to short-lived Preview Sessions.

## 9. PreviewStore

Define a standalone interface:

```go
type PreviewStore interface {
    Put(ctx context.Context, key string, src io.Reader, size int64, sha256 string) error
    Open(ctx context.Context, key string) (io.ReadSeekCloser, PreviewObject, error)
    Delete(ctx context.Context, key string) error
}
```

Implementation order:

1. `DBPreviewStore`
   - Store `tar.zst` in MySQL `preview_blobs`, deduplicated by SHA-256.
   - Any API instance extracts members on demand from the DB without depending on local directories or `AGENTFLOW_PREVIEW_ROOT`.
2. COS/S3 PreviewStore
   - Optional for later production use.
   - Supports multipart upload, server-side encryption, and lifecycle rules.
   - DB stores metadata without large object bodies.

Identical content can be deduplicated by SHA-256, but deletion requires reference counting or verifying during GC that no other `ready` preview references it.

## 10. Success Finalization and Workspace Cleanup Hold

Currently `finish(succeeded)` calls cleanup immediately. Preview Finalizer must be introduced at that point to prevent a race between archiving and deletion.

### 10.1 Without PreviewContract

Preserve current behavior: `succeeded -> immediate cleanup`.

### 10.2 With Static PreviewContract

```text
Run marked succeeded
  -> Create run_preview(status=pending)
  -> Establish preview cleanup hold
  -> Async/task-based archiving
  -> ready or failed
  -> Release hold
  -> Invoke existing cleanupRunWorkspace
```

Do not introduce a new long-lived Run business status; the Run can already be `succeeded` while preview separately shows "Generating". However, workspace cleanup queries must respect the hold.

Recommend adding a general field `runs.workspace_cleanup_not_before`, and having `cleanupWorkspace` check before claiming:

- Whether there is a `pending/archiving` preview.
- Whether the maximum preview finalization timeout has elapsed.
- Whether a cleanup task is already running.

Recommended default finalization timeout is 15 minutes. On timeout:

- `Required=false`: mark preview `failed`, proceed with cleanup, Run remains `succeeded`.
- `Required=true`: should fail before Run succeeds via an explicit build/verification node; reversing status after `succeeded` is not recommended.

To prevent leaks after service restarts, startup/sweep must recover pending previews, expired holds, and missed workspace cleanups after `ready/failed`.

## 11. Local Execution Archiving

Control plane local sandbox:

1. Locate workspace from `Manager.RunWorkspace(runID)`.
2. Read `SourcePath` in a confined walker.
3. Validate file count, file types, and expanded size.
4. Package in deterministic order as `tar.zst` with normalized mtime/uid/gid so identical content produces a stable hash.
5. Stream into `PreviewStore` without buffering the whole bundle in memory.
6. Update preview metadata to `ready`.
7. Clean up workspace/container.

Archiving code must never invoke shell `tar` on untrusted paths; prefer Go `archive/tar` and a controlled compression library.

## 12. Runner Execution Archiving

The existing Runner artifact completion endpoint supports only JSON strings and 1MB single files and cannot be reused.

Add a built-in Runner action: `archive_preview`.

Task payload:

```go
type RunnerPreviewArchiveSpec struct {
    PreviewID   string
    RunID       string
    SourcePath  string
    IndexFile   string
    MaxFiles    int
    MaxBytes    int64
    UploadURL   string
    UploadToken string
}
```

Flow:

1. After the run succeeds, Engine creates an `archive_preview` task for the original Runner.
2. Runner safely resolves `SourcePath` under `runs/<runId>`.
3. Runner streams a normalized `tar.zst`.
4. Runner uploads to a dedicated control-plane endpoint using a one-time upload token.
5. Control plane hashes while receiving, enforces compressed size limits, and writes to `PreviewStore`.
6. On completion, preview becomes `ready`, and Engine queues the existing `cleanup_run`.
7. Failures are retryable; task IDs must be deterministic and idempotent.

Suggested endpoints:

```text
PUT  /runners/previews/:previewId/content
POST /runners/previews/:previewId/complete
```

Requirements:

- Enforce both Runner session and preview upload token.
- Token binds `previewId`, `runId`, `runnerId`, max bytes, and expiration time.
- Do not put large files in `runner_tasks` JSON payloads.
- Interrupted uploads must not leave a visible `ready` object.
- Atomically commit `PreviewStore` before updating the database.

When Runner is offline, preview shows "Waiting for Runner to come online". Once finalization timeout expires, handle as non-required failure and release the cleanup hold; never retain a Runner workspace indefinitely for preview.

## 13. Preview Gateway and Security Boundaries

### 13.1 Path-Based Hosting Without Separate Origin

Deployments without wildcard DNS cannot use `https://<token>.preview.example.com/`. Current MVP uses a same-host path:

```text
https://orqestra.example.com/preview/<session-token>/
```

Do not reintroduce `AGENTFLOW_PREVIEW_ENABLED`, `AGENTFLOW_PREVIEW_ROOT`, or `AGENTFLOW_PREVIEW_BASE_DOMAIN`. Preview is enabled by default; static bundles go into MySQL; `AGENTFLOW_PREVIEW_PUBLIC_URL` overrides only the external origin (for example `https://orqestra.example.com` behind a reverse proxy).

Preview HTML remains untrusted content. Use short-lived tokens, CSP `sandbox` + `connect-src`, and runtime fetch/XHR interception to constrain which backends it can reach. Main-site APIs are not under the preview token path.

### 13.2 Access Sessions

Studio calls `POST /api/runs/:id/preview/session`. After verifying the user's read permission on the Run, the server creates a short-lived random session and returns the full preview URL.

Recommendations:

- Token has at least 128 bits of randomness; store only its hash in the database.
- Default 30-minute expiration, renewable while iframe is active.
- Token binds `previewId` and carries no user information.
- Set `Referrer-Policy: same-origin`: the token-bearing preview URL is only sent as `Referer` to this site, never to third parties or `backendUrl`. Using this, the gateway 303-redirects full-page navigations sent from preview pages to root paths that the history shim did not intercept (links opened in new tabs, POST forms, `location.href` in browsers without Navigation API) back under `/preview/<token>/`; any `<meta name="referrer">` in the page itself is rewritten to `same-origin`.
- Access logs record only the token hash prefix, never the full URL.
- Sessions may carry `backendUrl`; gateway injects interception to redirect cross-origin/`/api` requests to that origin.

### 13.3 iframe

```html
<iframe
  src="/preview/<token>/"
  sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-same-origin"
  referrerpolicy="no-referrer"
></iframe>
```

`allow-same-origin` is required under path-based hosting, otherwise Vite ESM cannot load. Do not add `allow-top-navigation`. Clipboard, camera, microphone, and geolocation are denied by default.

The trade-off is that preview shares the platform's origin: preview scripts could manipulate the outer Studio page (reading/writing DOM or calling platform endpoints via `parent.fetch` as the logged-in user), and CSP `connect-src` constrains only the preview document itself.

### 13.4 Static Responses

- Disable directory listings.
- Accurate MIME types and `X-Content-Type-Options: nosniff`.
- HTML allows `frame-ancestors` only for the configured AgentFlow main site.
- Static hashed assets can use immutable cache; HTML uses `no-cache`.
- When `SPAFallback=true`, fall back to index only on missing files when `Accept` includes HTML.
- Inject a history shim before `</head>`: routes written at `/` by an SPA are kept under `/preview/<token>/`. The gateway scans the preview bundle and only for bundles using `pushState`/`replaceState` temporarily strips the prefix on startup until the router first writes history or registers a `popstate` listener (fallback 10s after load); during back/forward navigation, the prefix is stripped only during event dispatch. Bundles without routing always keep the prefix in the address bar.
- The shim rewrites full-page navigations targeting same-origin paths outside the prefix back under the prefix: left-click links (all browsers), plus `location.href`/`replace`/`reload()` and GET forms (Navigation API). Before leaving, it restores the current history entry to the prefixed path so back navigation does not return to the platform.
- Reject encoded traversal, double encoding, NUL bytes, and symlinks.
- Disallow preview content from setting cookies via response headers.
- Screenshot/preview fetches carry no platform credentials.

Under path-based hosting, `location.pathname` holds a single value: the app expects `/about`, while the address bar, refresh, and Referer expect `/preview/<token>/about`. The shim can only choose one during any window; known limitations:

- Business code reading `location.pathname` directly after startup reads the prefixed path.
- In bundles with routing, before the router initializes, the standalone window address bar shows the unprefixed path, so refreshing or copying the URL then lands on the platform; routers that have not started 10s after load will read the prefixed path.
- Opening links in new tabs, submitting POST forms, and script redirects in browsers without Navigation API during startup will still land on the platform.

A separate preview host naturally resolves absolute `/assets/*`, frontend routing, and service worker base paths with higher compatibility than a path-based proxy.

## 14. Studio Interaction

Run Details tabs:

```text
[Overview] [Live Trace] [Worker Logs] [Workspace] [Frontend Preview] [Smart Eval]
```

States:

- Unconfigured: hide tab, or show "This LOOP does not declare a frontend preview".
- `pending/archiving`: show generation progress and source path.
- `ready`: show iframe, open in standalone window, refresh, and copy preview URL.
- `failed`: show redacted error without affecting access to regular deliverables.
- `expired`: show screenshot, expiration time, and "Rebuild" entry (future capability).
- Runner offline: show unavailability reason and final timeout timestamp.

Workspace and Preview must be clearly distinguished:

- "Workspace": execution process, read-only code, follows workspace lifecycle.
- "Frontend Preview": deliverable result, standalone asset, follows Preview TTL.

The frontend must not guess whether a preview exists from Run status; always read `GET /api/runs/:id/preview`.

## 15. Screenshot

Screenshots serve as a degraded display for previews and should not depend on long-term workspace retention. Once preview is `ready`, a separate screenshot worker should:

1. Open the Preview Gateway URL using Playwright.
2. Wait for network idle or up to 15 seconds.
3. Use a fixed viewport (e.g., 1440x900).
4. Save PNG/WebP to `PreviewStore`.
5. Write `screenshot_key`.

Screenshot failure does not affect preview `ready` status. Screenshots can be retained longer alongside the Run even after the bundle expires. Do not install browsers inside the Agent execution container for screenshots, as that bloats sandbox images and writable layers.

## 16. Service-Based Previews: Phase 2

Support Next.js SSR, Nuxt SSR, and Node services after static previews are stable.

### 16.1 Deliverables

Do not retain the original sandbox container. Build and push an OCI image:

```text
workspace
  -> docker/buildkit build
  -> push preview registry
  -> record immutable image digest
  -> delete workspace and build container
```

A dedicated registry must be configured rather than keeping only local images on Runners; otherwise previews become unrecoverable if a Runner is uninstalled, replaced, or pruned.

Optional extension:

```go
type ServicePreviewContract struct {
    DockerfilePath string
    BuildContext   string
    ContainerPort  int
    HealthPath     string
    StartupTimeout int
    IdleTimeout    int
}
```

### 16.2 On-Demand Startup

When a user opens a preview:

1. Create `PreviewRuntimeSession`.
2. Select the original Runner or a dedicated preview runner.
3. Pull pinned digest.
4. Start a credential-free, read-only-rootfs, resource-limited container.
5. Wait for health check.
6. Preview Gateway proxies HTTP/WebSocket.
7. Stop container after 10 minutes of inactivity.

### 16.3 Runner Tunnel

Container IPs on remote Runners are unreachable from browsers. Extend the existing Runner WebSocket control channel with a multiplexed preview tunnel:

```text
Browser
 -> Preview Gateway
 -> runner control websocket
 -> Runner local reverse proxy
 -> preview container:port
```

The protocol requires request/session IDs, HTTP headers/body streams, WebSocket binary streams, backpressure, cancellation, and rate limiting. Do not stuff entire HTTP bodies into single JSON control messages.

Local control-plane execution can use `httputil.ReverseProxy`; both paths should share the same authorization and header-sanitization policies.

### 16.4 Proxy Requirements

- Support WebSocket Upgrade.
- Strip hop-by-hop headers, `Set-Cookie`, `Location`, and external redirects.
- Enforce request/response body limits, connection limits, bandwidth limits, and max connection duration.
- Disable outbound network by default or apply a preview-specific egress policy.
- Never inject Run Git, CodeBuddy, or MCP credentials.
- Containers use isolated networks, non-root user, dropped capabilities, and `no-new-privileges`.

## 17. Full-Stack Preview Environment: Phase 3

Frontend + backend + MySQL/Redis is an ephemeral deployment rather than a standard frontend preview and must be explicit opt-in:

- Dedicated Preview Environment definition.
- Use synthetic test data or declarative seeds; copying production databases is prohibited.
- Default TTL of 24 hours.
- Project-level concurrency and total capacity limits.
- Force-destroy compute, volumes, DBs, and caches upon expiration.
- Retain only screenshots, metadata, logs, and build summaries.

Recommend Kubernetes/OpenSandbox scheduling at this stage rather than extending single-host Docker special cases.

## 18. Proposed API

```text
GET    /api/runs/:id/preview
POST   /api/runs/:id/preview/session
POST   /api/runs/:id/preview/rebuild       # future
DELETE /api/runs/:id/preview/session/:sid
DELETE /api/runs/:id/preview               # admin/owner
```

Example response:

```json
{
  "id": "preview-run-123",
  "runId": "run-123",
  "kind": "static",
  "status": "ready",
  "entryFile": "index.html",
  "fileCount": 142,
  "compressedSize": 5242880,
  "expandedSize": 18350080,
  "screenshotUrl": "/api/runs/run-123/preview/screenshot",
  "expiresAt": "2026-09-26T10:00:00Z",
  "lastAccessedAt": "2026-09-19T10:00:00Z"
}
```

Preview content does not go through `/api`; it is resolved by the dedicated preview host via session token.

## 19. GC, Quotas, and Idempotency

Periodic background jobs handle:

- `ready`/`failed` previews with `expires_at <= now`.
- `PreviewStore` objects unreferenced in the database.
- Temporary uploading files.
- Stopped but undeleted runtime containers.
- Unreferenced preview images in the registry.
- Expired workspace cleanup holds.

Deletion order: `mark deleting -> stop runtime -> delete blob/image/screenshot -> mark deleted`. Every step must be idempotent and resumable after process restarts.

Provide at minimum:

- Per-preview compressed/expanded size limits.
- Per-project total preview bytes.
- Per-user concurrent archives.
- Per-project running service previews.
- Runner upload rate limits.
- Preview Gateway concurrent connections and bandwidth.
- Maximum TTL and Pin permissions.

Exceeding quotas fails the preview, but does not roll back an already-succeeded business Run by default.

## 20. Observability

Run timeline events:

```text
preview.archive.queued
preview.archive.started
preview.archive.uploading
preview.archive.ready
preview.archive.failed
preview.session.started
preview.session.stopped
preview.expired
preview.deleted
```

Metrics:

- Preview generation success rate and P50/P95 latency.
- Bundle compressed/expanded sizes.
- Per-project storage usage.
- Session startup latency, active sessions, idle stops.
- Gateway HTTP 5xx / WebSocket disconnects.
- Duration workspace cleanup was delayed by preview holds.

Logs must never contain full access tokens, sensitive headers, or preview page bodies.

## 21. Phased Implementation

### Phase 0: Contract and Storage Foundation

- Add `PreviewContract`, `run_previews`, `preview_blobs`, and Repo CRUD.
- Implement MySQL `PreviewStore` with no local directory toggle.
- Preview enabled by default; do not add `AGENTFLOW_PREVIEW_ENABLED`.
- Do not change current cleanup behavior when no contract is present.

### Phase 1: Static Preview MVP

- Support `kind=static` only.
- Implement local Preview Finalizer.
- Implement Runner `archive_preview` and streaming upload.
- Add cleanup hold, timeout, and startup recovery.
- Implement path-based `/preview/{token}/` static serving without a separate origin.
- Add "Frontend Preview" tab in Studio.
- No screenshots or runtime containers yet.

### Phase 1.5: Screenshots and GC

- Screenshot worker.
- TTL and quota GC.
- Show screenshot in Run Overview.
- Keep showing screenshot after preview expires.

### Phase 2: Service-Based Previews

- OCI registry delivery.
- Preview runtime session.
- HTTP/WebSocket proxy.
- Runner multiplex tunnel.
- Idle stop and resource limits.

### Phase 3: Complex Environments

- Declarative dependent services and seeds.
- Kubernetes/OpenSandbox scheduling.
- Volume/DB lifecycle and cost governance.

## 22. Suggested Code Breakdown

New files:

```text
internal/domain/preview.go
internal/repo/previews.go
internal/preview/store.go
internal/preview/store_local.go
internal/preview/archive.go
internal/preview/service.go
internal/httpapi/run_preview.go
internal/httpapi/preview_gateway.go
internal/runner/preview_archive.go
```

Modifications:

- `internal/domain/workflow.go`: add `PreviewContract`.
- `internal/domain/run.go`: optionally add lightweight preview summary.
- `migrations/schema.sql`, `internal/repo/models.go`, `internal/repo/automigrate.go`: table schemas.
- `internal/engine/engine.go`: on success finalization, create preview finalization first, then clean up respecting hold.
- `internal/repo/runs.go`: cleanup eligibility/hold queries.
- `internal/engine/runner_dispatch.go`: create preview archive task.
- `internal/domain/runner.go`: add action/spec without reusing text artifact map.
- `internal/runner/daemon.go`: perform safe directory archiving and streaming upload.
- `internal/httpapi/server.go`: management APIs, Runner upload, preview host routing.
- `web/app.js`, `web/platform.css`: Preview tab and status UI.
- `docs/architecture.md`, `README.md`: lifecycle and deployment requirements.

## 23. Test Matrix

### 23.1 Archive Security

- Normal Vite/React `dist/`.
- SPA history fallback.
- Empty directory, missing index, oversized file, excessive file count.
- Symlink/hardlink/pipe/device.
- `../`, absolute path, URL-encoded traversal, double encoding.
- Workspace modified or deleted during archiving.
- Identical content produces identical hash.
- Archive excludes `.git`, out-of-directory files, and credentials.

### 23.2 Lifecycle

- Successful Run without preview retains immediate cleanup.
- Workspace cleaned up only after preview becomes `ready`.
- Hold released after preview `failed`/timeout.
- Cancelled Run generates no preview and cleans up immediately.
- Failed Run retains existing retry workspace.
- Service restart recovers pending archives and cleanup.
- Duplicate finalizer, Runner completion, and GC are all idempotent.

### 23.3 Runner

- Archive task can access only `runs/<runId>`.
- Reject mismatched Runner/Run/Preview/token.
- Upload interruption and retry.
- Server aborts read on exceeding size limit.
- Release workspace after timeout when Runner is offline.
- Dispatch `cleanup_run` only after preview succeeds.

### 23.4 Gateway Security

- Preview has distinct origin from main site.
- Preview scripts cannot call AgentFlow APIs.
- Expired, revoked, and guessed session tokens fail.
- No directory listings, no symlink escape.
- MIME, nosniff, CSP, frame-ancestors, Referrer-Policy.
- Main-site cookies not sent to preview host.
- Cross-project users cannot create access sessions.

### 23.5 UI

- building/ready/failed/expired states.
- iframe and standalone window.
- Preview remains available after workspace cleanup.
- Screenshot remains visible after preview expires.
- Destroy old iframe/session when switching Runs.

## 24. Acceptance Criteria

Must be satisfied before enabling static MVP by default:

1. Successful frontend Runs still delete their workspace and Docker sandbox per existing policy.
2. `dist/` remains previewable after workspace deletion.
3. Both local and Runner Runs generate the same type of preview.
4. Preview pages are strictly cross-origin from the main site and cannot read or use main-site identity.
5. Absolute `/assets/*`, SPA routing, and common static frameworks work properly.
6. Archiving failures never block workspace cleanup indefinitely.
7. Oversized files, path traversal, symlinks, and compression bombs are rejected.
8. Blobs are reclaimed upon TTL expiration with auditable DB state.
9. Disabling the feature flag completely restores current behavior.
10. Preview binaries are never written into MySQL `run_artifacts.content`.

## 25. Execution Order for Implementation Agents

1. Implement `PreviewContract`, `run_previews`, and `PreviewStore` first; do not build the iframe first.
2. Write a failing test for current `finish -> cleanup`: workspace must not be deleted while a preview is pending.
3. Complete local static archiving and verify `ready` triggers existing cleanup.
4. Implement separate preview origin and security tests before wiring the Studio tab.
5. Implement Runner streaming archive/upload; do not use existing 1MB artifact JSON.
6. Add GC, quotas, and restart recovery.
7. Design service preview tunnel only after static pipeline is stable; do not mix dynamic port scanning and Docker runtime proxying into MVP.
