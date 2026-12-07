# Canonical Finding Registry

Audited commit: `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81` (machine-readable index: [findings.json](./findings.json)).

## LF-001 — Global `Engine.stateMu` Contention
- **Priority / Severity**: P1 / High | **Status**: `RESOLVED` (Phase 1) | **Classification**: Confirmed implementation limitation
- **Locations**: [engine.go](../internal/engine/engine.go#L25), [run_state.go](../internal/engine/run_state.go#L41), [run_ops.go](../internal/engine/run_ops.go), [node_execute.go](../internal/engine/node_execute.go#L257), [node_outcome.go](../internal/engine/node_outcome.go#L390), [run_events.go](../internal/engine/run_events.go#L299), [workspace_cleanup.go](../internal/engine/workspace_cleanup.go#L668)
- **Root Cause**: A single process-wide `sync.Mutex` (`stateMu`) is held across DB reads (`RunProgress`/`RunState`), JSON decode/encode, DB writes (`PutRun`), `RunStreamView`, and container teardown (`discardIdleRunContainer`).
- **Expected**: Unrelated workflow runs synchronize independently via per-run keyed locks (`keyedLocks`), and SSE post-write publishing occurs after releasing the lock.

## LF-002 — Database Write Amplification in `RunsRepo.persistRun`
- **Priority / Severity**: P1 / High | **Status**: `RESOLVED` (Phase 2, commit `15ec2c83`) | **Classification**: Confirmed implementation limitation
- **Locations**: [runs.go](../internal/repo/runs.go#L1103-L1312)
- **Root Cause**: Every `PutRun` re-upserts all `run_nodes`, re-serializes `snapshot` and header columns, queries `MAX(seq)` on 3 tables, upserts telemetry/logs row-by-row, and plucks all `run_artifacts` IDs.

## LF-003 — Per-Subscriber SSE Polling & Redundant Refetches
- **Priority / Severity**: P0 / High | **Status**: `RESOLVED` (Phase 1) | **Classification**: Confirmed implementation limitation
- **Locations**: [run_state.go](../internal/engine/run_state.go#L93-L212), [stream.go](../internal/httpapi/stream.go#L43-L98), [runs.go](../internal/repo/runs.go#L506-L525)
- **Root Cause**: Each `Subscribe(runID)` spawns its own 500ms `pollRun` goroutine calling `RunRevision(runID)`. Multiple subscribers to the same run duplicate DB polls and trigger $N$ redundant `RunStreamView` calls and $N^2$ broadcasts on change; `pollRun` never updates its local `revision` on `publishRun`, causing another `RunStreamView` on the next tick after local writes. `RunsRepo.RunRevisions` already exists unused by `Subscribe`.

## LF-004 — SSE Streaming Serialization & Allocation Overhead
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 2) | **Classification**: Confirmed implementation limitation
- **Locations**: [stream.go](../internal/httpapi/stream.go#L43-L98), [runs.go](../internal/httpapi/runs.go#L602-L739)
- **Root Cause**: Each SSE subscriber independently runs `publicLiveRun`, `slimTelemetryEvent`, `slimLogRecord`, and `json.Marshal` per frame, plus `[]rune` conversions in `clipRunText`.

## LF-005 — Unbounded Full-History Scan in `TerminalWorkspaceCleanupRuns`
- **Priority / Severity**: P1 / High | **Status**: `RESOLVED` (Phase 2, commit `b8ab0bb3`) | **Classification**: Confirmed implementation limitation
- **Locations**: [workspace_cleanup.go](../internal/engine/workspace_cleanup.go#L103-L174), [runs.go](../internal/repo/runs.go#L612-L623)
- **Root Cause**: `TerminalWorkspaceCleanupRuns` queries `WHERE status IN ('succeeded', 'cancelled')` with no `workspace_cleaned_at IS NULL` or admission filter and no `LIMIT`, and is called twice every 20s in `sandboxSweep`.

## LF-006 — Orchestration / Sandbox Lifecycle Coupling
- **Priority / Severity**: P2 / Medium | **Status**: `RESOLVED` (Phase 4C) | **Classification**: Architectural improvement opportunity
- **Locations**: [engine.go](../internal/engine/engine.go), [run_environment.go](../internal/engine/run_environment.go), [workspace_preparation.go](../internal/engine/workspace_preparation.go), [integrate.go](../internal/engine/integrate.go), [workspace_cleanup.go](../internal/engine/workspace_cleanup.go)
- **Resolution**: Defined explicit `RunEnvironmentLifecycle` boundary and cohesive environment registry helpers (`getRunEnvironment`, `putRunEnvironment`, `hasRunEnvironment`, `takeRunEnvironment`, `activeRunEnvironmentIDs`) in `run_environment.go`. Replaced scattered raw `runEnvMu` map accesses across `workspace_preparation.go`, `integrate.go`, and `workspace_cleanup.go`, and switched `acquireConversationEnvironment` from holding global `runEnvMu` to per-run `lockRunEnv(run.ID)` during credential resolution and sandbox acquisition.

## LF-007 — Node Outcome & State Machine Coupling
- **Priority / Severity**: P2 / Medium | **Status**: `RESOLVED` (Phase 3B) | **Classification**: Architectural improvement opportunity
- **Locations**: [node_outcome.go](../internal/engine/node_outcome.go)

## LF-008 — Durable Event Delivery & SSE Replay
- **Priority / Severity**: P1 / High | **Status**: `RESOLVED` (Phase 3B) | **Classification**: Confirmed implementation limitation
- **Locations**: [stream.go](../internal/httpapi/stream.go#L43-L98), [run_state.go](../internal/engine/run_state.go#L93-L212)
- **Root Cause**: `streamRun` writes `id: <Revision>` but ignores `Last-Event-ID`; channel size 1 drops intermediate state transitions (e.g., approval waiting -> finished) on slow clients or burst updates.

## LF-009 — Global `Engine.runEnvMu` Contention During Container/Credential Setup
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 3A) | **Classification**: Confirmed implementation limitation
- **Locations**: [run_environment.go](../internal/engine/run_environment.go#L175-L225)
- **Root Cause**: `runEnvMu` is held while querying user/Git/MCP credentials, acquiring Docker containers (`AcquireRunIn`), updating DB workspace bindings, and reclaiming orphaned workloads.

## LF-010 — Full `tasks` Table Scan in `Engine.observationContext`
- **Priority / Severity**: P0 / High | **Status**: `RESOLVED` (Phase 1) | **Classification**: Confirmed implementation limitation
- **Locations**: [run_events.go](../internal/engine/run_events.go#L237-L247), [tasks.go](../internal/repo/tasks.go#L16-L20)
- **Root Cause**: On every telemetry observation (while holding `stateMu`!), `observationContext` calls `e.repo.Tasks()` which selects, JSON-unmarshals, and sorts every row in `tasks`, even though `tasks` has `idx_tasks_run` on `run_id`.

## LF-011 — Unconditional `RunStreamView` / `RunState` Hydration with Zero Subscribers
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 1) | **Classification**: Confirmed implementation limitation
- **Locations**: [run_state.go](../internal/engine/run_state.go#L55,L82-L84,L187-L193)
- **Root Cause**: `updateRunAfterCheck` and `publish` query `RunStreamView` / `RunState` (7-8 DB queries) even when `e.subs[id]` has zero subscribers.

## LF-012 — Synchronous `ReadRunStatus` on Every `Engine.observe`
- **Priority / Severity**: P2 / Low | **Status**: `RESOLVED` (Phase 3B) | **Classification**: Confirmed implementation limitation
- **Locations**: [run_events.go](../internal/engine/run_events.go#L22-L27), [engine_observe.go](../internal/engine/engine_observe.go#L108-L111)
- **Root Cause**: `observe` performs a synchronous DB query `ReadRunStatus` before enqueueing into `obsPending`, even though `applyObservation` already checks `domain.TerminalRunStatus(r.Status)` when flushing.

## LF-013 — Full-History N+1 `Runs()` Scan in `ResumeInterruptedRuns`
- **Priority / Severity**: P0 / High | **Status**: `RESOLVED` (Phase 3B) | **Classification**: Measured performance bottleneck
- **Locations**: [run_recovery.go](../internal/engine/run_recovery.go#L125), [runs.go](../internal/repo/runs.go#L123-L164)
- **Root Cause**: `StartClaimLoop` ticks every 2s and called `e.repo.Runs()`, which loaded every historical run plus N+1 `run_nodes` and `run_artifacts` rows (`602` queries for 300 runs). Fixed via `RunsRepo.RecoverableRuns()` filtering to `status IN ('running','waiting')` and batch-loading `run_nodes`.

## LF-014 — Full-History `Runs()` Calls in HTTP Handlers
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 4A) | **Classification**: Confirmed implementation limitation
- **Locations**: [runs.go](../internal/repo/runs.go), [issues.go](../internal/repo/issues.go), [assistant_approval.go](../internal/httpapi/assistant_approval.go), [catalog.go](../internal/httpapi/catalog.go), [schedule.go](../internal/httpapi/schedule.go)
- **Root Cause**: The final 4 non-test `repo.Runs()` call sites in `assistant_approval.go`, `catalog.go`, and `schedule.go` executed full N+1 `Runs()` scans (loading snapshots, `run_nodes`, and `run_artifacts`), and workflow delete checks also scanned all `Issues()`. Replaced with `RunsRepo.ActiveWorkflowRunCount`, `RunsRepo.ActiveWorkflowRunIDsForRepository`, and `IssuesRepo.OpenIssueIDsByWorkflow`. Zero non-test `.Runs()` callers remain in `internal/`.

## LF-015 — Flat Observation Queue (`O(R^2)` Scan) & Global Flush Head-of-Line Blocking
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 4B) | **Classification**: Confirmed implementation limitation
- **Locations**: [engine.go](../internal/engine/engine.go), [engine_observe.go](../internal/engine/engine_observe.go), [run_state.go](../internal/engine/run_state.go), [node_execute.go](../internal/engine/node_execute.go), [run_events.go](../internal/engine/run_events.go), [runner_dispatch.go](../internal/engine/runner_dispatch.go)
- **Root Cause**: `Engine.obsPending` used a single flat `[]pendingObservation` slice scanned linearly per `takePendingObservations(runID)` call (`O(R^2)` across `R` active runs) while single-run callers (`node_execute.go`, `IngestWorkerEnvelope`, `awaitRunnerTask`) called global `flushAllObservations()` sequentially across all runs. Replaced with per-run `map[string][]pendingObservation`, run-scoped `flushRunObservations(runID)`, and bounded 4-worker parallel `flushAllObservations()`.

## LF-016 — Full-Table `Tasks()` Scans for Single-Issue and Single-Run Lookups
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 5A, commit `b573d995`) | **Classification**: Confirmed implementation limitation
- **Locations**: [tasks.go](../internal/repo/tasks.go), [issues.go](../internal/repo/issues.go), [requirement.go](../internal/repo/requirement.go), [workspace_cleanup.go](../internal/engine/workspace_cleanup.go), [tasks.go](../internal/httpapi/tasks.go)
- **Root Cause**: `settleDeletedRunTasks`, `IssueHasTaskForWorkflow`, `RequirementSnapshot`, and `settleIssueTasks` called full-table `Tasks()` (decoding every historical task JSON payload) only to filter by a single `issue_id` or `run_id`, despite existing `idx_tasks_issue` and `idx_tasks_run` indexes. Replaced with `TasksRepo.TasksByIssueID` and `TasksRepo.TasksByRunID`.

## LF-017 — Full `Tasks()` and `Issues()` Payload Hydration in Periodic `syncTasks()`
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 5B, commit `021c52ba`) | **Classification**: Confirmed implementation limitation
- **Locations**: [tasks.go](../internal/repo/tasks.go), [issues.go](../internal/repo/issues.go), [tasks.go](../internal/httpapi/tasks.go)
- **Root Cause**: `syncTasks()` (triggered every 2s by Issues/Tasks list endpoints) called `h.repo.Tasks()` and `h.repo.Issues()`, unmarshaling full `Task` and `Issue` JSON payloads (including descriptions, clarification histories, and audit operations) even when zero statuses changed. Replaced with column-projected `TasksRepo.TaskSyncViews()` and `IssuesRepo.IssueSyncViewsByIDs()`, reloading full `Task` via `Task(id)` only for rows requiring `UpdateTaskStatus` so payload fields stay intact.

## LF-018 — Remaining Unfiltered `Issues()` Scans in HTTP Handlers and Project-Scoped Schedules
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 5C, commit `1b260541`) | **Classification**: Confirmed implementation limitation
- **Locations**: [issues.go](../internal/repo/issues.go), [runs.go](../internal/httpapi/runs.go), [tasks.go](../internal/httpapi/tasks.go), [assistant_workbench.go](../internal/httpapi/assistant_workbench.go), [bot_clarify.go](../internal/httpapi/bot_clarify.go), [clarify_jobs.go](../internal/httpapi/clarify_jobs.go), [catalog.go](../internal/httpapi/catalog.go), [issues.go](../internal/httpapi/issues.go), [service.go](../internal/schedule/service.go)
- **Root Cause**: HTTP handlers (`runs`, `tasks`, `workbenchReferences`, `bot_clarify`, `recoverClarifyJobs`, `workflowArchiveBlocker`, `issues`) and `schedule.Service.matchingIssues` called unfiltered `Issues()`, decoding all issues across all projects. Replaced with `IssueProjectIDs`, `IssueReferenceViews`, `IssuesByProject`, `IssueIDsByClarificationStatus`, `HasOpenIssueUsingWorkflow` (using `instr(CAST(payload AS TEXT), ...)` / `INSTR(CAST(payload AS CHAR), ...)` for `sopBindings`), and `ListIssues(IssueListFilter)` SQL pushdown. Zero `.Issues()` callers remain in `internal/httpapi/`.

## LF-019 — Cross-Instance 500ms SSE Polling Fallback
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 6A, commit `fa70d0bf`) | **Classification**: Architectural scaling enhancement
- **Locations**: [run_event_bus.go](../internal/engine/run_event_bus.go), [run_event_bus_redis.go](../internal/engine/run_event_bus_redis.go), [engine.go](../internal/engine/engine.go), [run_state.go](../internal/engine/run_state.go), [main.go](../cmd/agentflow/main.go)
- **Resolution**: Added `RunEventBus` interface, `MemoryRunEventBus`, and a zero-dependency stdlib RESP2 `RedisRunEventBus` (`AGENTFLOW_SSE_REDIS_URL` / `AGENTFLOW_REDIS_URL`). When healthy, `pollSubscriptions` skips periodic `RunRevisions` DB polling (`0` idle reads) and pushes cross-instance updates in `~19ms`, seamlessly falling back to 500ms polling on partition and triggering `pollSubscriptionsOnce` on reconnect.

## LF-020 — Multi-Worker MySQL Capacity Validation at 1,000+ Concurrent Runs
- **Priority / Severity**: P1 / Medium | **Status**: `RESOLVED` (Phase 6B, commit `c9b2d733`) | **Classification**: Load validation & capacity harness
- **Locations**: [mysql_capacity_benchmark_test.go](../internal/engine/mysql_capacity_benchmark_test.go), [Makefile](../Makefile)
- **Resolution**: Added `TestMySQLCapacity1000ConcurrentRunsMultiWorker`, `BenchmarkMySQLCapacity1000RunsConcurrentUpdate`, and `make bench-mysql` driving 4 workers + 1 API instance + 500 SSE subscribers against 1,000 concurrent runs on MySQL 8.0 (`230.5 runs/s` end-to-end with observation flush, `p50=126.9ms`, `p99=275.0ms`, `0` errors, `0` API polls).

## LF-021 — In-Process Worker Sandbox Coupling on Rolling Restarts
- **Priority / Severity**: P2 / Medium | **Status**: `RESOLVED` (Phase 6C, commit `8658a6e4`) | **Classification**: Architectural boundary extraction
- **Locations**: [sandbox_daemon.go](../internal/runtime/sandbox_daemon.go), [sandbox_daemon_client.go](../internal/runtime/sandbox_daemon_client.go), [sandbox_manager.go](../internal/runtime/sandbox_manager.go), [sandbox_dependency_cache.go](../internal/runtime/sandbox_dependency_cache.go), [sandbox_docker_orphans.go](../internal/runtime/sandbox_docker_orphans.go), [run_environment.go](../internal/engine/run_environment.go), [main.go](../cmd/agentflow-sandboxd/main.go), [main.go](../cmd/agentflow/main.go)
- **Resolution**: Extracted `agentflow-sandboxd` (`SandboxDaemon` + `SandboxDaemonClient` over Unix domain socket / HTTP+NDJSON streaming) behind `runtime.Manager` and `RunEnvironmentLifecycle` (`DetachAllEnvironments`, `UsingSandboxDaemon`), enabling rolling worker restarts to detach and reattach warm sandboxes without interrupting workspaces.

## LF-022 — Blocking Synchronous Redis Pub-Sub I/O on `PublishRunUpdate`
- **Priority / Severity**: P1 / High | **Status**: `RESOLVED` (Phase 7A, commit `e2af2664`) | **Classification**: Reliability & latency hardening
- **Locations**: [run_event_bus_redis.go](../internal/engine/run_event_bus_redis.go), [phase6_event_bus_test.go](../internal/engine/phase6_event_bus_test.go)
- **Root Cause**: Synchronous `PublishRunUpdate` network writes could stall `updateRun` hot paths against slow/stalled Redis brokers, and `rediss://` TLS connections used un-contexted `tls.Dial`.
- **Resolution**: Replaced synchronous publish writes with an asynchronous coalesced `pending` map (capacity `8192` runs), pipelined `publishLoop` / `flushPublishBatch`, and context-aware `tls.Dialer.DialContext`. Verified 20 updates against a stalled broker finish in `77.67ms`.

## LF-023 — Daemon TCP Authentication, Full-Duplex `Stdin`, and Runtime Helper Completeness
- **Priority / Severity**: P1 / High | **Status**: `RESOLVED` (Phase 7B, commit `86763cf8`) | **Classification**: Security & runtime completeness
- **Locations**: [sandbox_daemon.go](../internal/runtime/sandbox_daemon.go), [sandbox_daemon_client.go](../internal/runtime/sandbox_daemon_client.go), [main.go](../cmd/agentflow-sandboxd/main.go), [conversation_sandbox.go](../internal/runtime/conversation_sandbox.go), [workspace_preview_service.go](../internal/runtime/workspace_preview_service.go), [cli_version.go](../internal/runtime/cli_version.go), [browser.go](../internal/runtime/browser.go), [workspace_git.go](../internal/runtime/workspace_git.go), [workspace_terminal_sandbox.go](../internal/runtime/workspace_terminal_sandbox.go)
- **Resolution**: Enforced non-empty bearer tokens for non-Unix TCP listeners (`ValidateSandboxDaemonListen`), capped non-streaming HTTP bodies at `32MiB`, enabled HTTP/1.1 full-duplex `io.Pipe()` live `Stdin` streaming across `/v1/sessions/.../exec` and `git-exec`, delegated conversation/preview/CLI-version/browser/git runtime helpers to `*daemonSandbox`, and failed fast for `TerminalPool` PTY sessions.

## LF-024 — Uncovered `-race` Data Races & macOS Full-Suite Test Blockers
- **Priority / Severity**: P1 / High | **Status**: `RESOLVED` (Phase 7C, commit `1ec15d35`) | **Classification**: Concurrency defect & test-suite hygiene
- **Locations**: [browser_devserver.go](../internal/runtime/browser_devserver.go), [runtime_test.go](../internal/runtime/runtime_test.go), [mcp_call_test.go](../internal/runtime/mcp_call_test.go), [handover_test.go](../cmd/agentflow/handover_test.go), [clarify_jobs_test.go](../internal/httpapi/clarify_jobs_test.go)
- **Root Cause**: Full-package sequential `-race` runs exposed (1) a data race in `dialExecPort` reading `stderr.String()` concurrently with `exec.Cmd`'s stderr goroutine before `execConn.Close()`'s `cmd.Wait()` completed, (2) a concurrent `bytes.Buffer` race on unsynchronized `flushRecorder` across 3 `clarify_jobs_test.go` SSE attach tests, and (3) macOS blockers (`t.TempDir()` Unix socket path length, `/var` -> `/private/var` symlink in `git rev-parse`, and TTY git prompt hangs).
- **Resolution**: Added `syncBuffer` + `conn.done` synchronization in `browser_devserver.go`, mutex-guarded `flushRecorder` + `WaitGroup`/cancel cleanup in `clarify_jobs_test.go`, `filepath.EvalSymlinks` in `runtime_test.go`, `os.MkdirTemp("/tmp", ...)` in `handover_test.go`, and `GIT_TERMINAL_PROMPT=0` in `mcp_call_test.go`; all full-package `-race` suites pass.

## LF-025 — Operator Docs (`docs/deployment.md`) & Audit-Accurate Engineering Records
- **Priority / Severity**: P2 / Low | **Status**: `RESOLVED` (Phase 7D) | **Classification**: Documentation & verification accuracy
- **Locations**: [deployment.md](../docs/deployment.md), [FINDINGS.md](./FINDINGS.md), [findings.json](./findings.json), [ARCHITECTURE.md](./ARCHITECTURE.md), [BENCHMARK_RESULTS.md](./BENCHMARK_RESULTS.md), [REVIEW_LOG.md](./REVIEW_LOG.md), [PROGRESS.md](./PROGRESS.md), [PROJECT_STATE.md](./PROJECT_STATE.md), [ROADMAP.md](./ROADMAP.md), [BACKLOG.md](./BACKLOG.md), [NEXT_ACTION.md](./NEXT_ACTION.md)
- **Resolution**: Documented `AGENTFLOW_SSE_REDIS_URL` and `agentflow-sandboxd` configuration in [deployment.md](../docs/deployment.md), added explicit automated-review disclosure to [REVIEW_LOG.md](./REVIEW_LOG.md) and [PROJECT_STATE.md](./PROJECT_STATE.md), and recorded exact Phase 7 full-package `-race` durations and scopes.


