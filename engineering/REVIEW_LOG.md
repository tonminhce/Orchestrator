# Review Log (Automated Agent Verification)

> [!NOTE]
> All entries in this log represent automated agent verification passes (code inspection, `go vet`, `-race` test runs, and benchmarks) rather than independent human peer sign-offs. Human peer review is recommended prior to production release.

## Review 1 — Phase 1 (LF-001, LF-003, LF-010, LF-011)
- **Date**: 2026-12-07
- **Commit Scope**: Working tree on `main` from `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81`
- **Verdict**: `APPROVED`
- **Scope Inspected**:
  - [engine.go](../internal/engine/engine.go), [run_state.go](../internal/engine/run_state.go), [run_ops.go](../internal/engine/run_ops.go), [node_execute.go](../internal/engine/node_execute.go), [node_outcome.go](../internal/engine/node_outcome.go), [run_events.go](../internal/engine/run_events.go), [workspace_cleanup.go](../internal/engine/workspace_cleanup.go), [tasks.go](../internal/repo/tasks.go)
- **Verification Evidence**:
  - `go vet ./internal/engine ./internal/repo ./internal/httpapi` passed (after building `web/native-chat`).
  - `go test -race -count=1 ./internal/repo -skip 'TestPublicCatalog|TestPublicCodeSOPs|TestPublicMRGate'` passed (`238.259s`). Skipped 3 tests fail solely on Windows CRLF checkout of `migrations/seed/001_public_catalog.sql`.
  - `go test -race -parallel=4 -count=1 -timeout=600s ./internal/engine -skip 'TestEnsureRunBrowserRestoresReclaimedWorkspaceWithStaleRun'` passed (`445.280s`, using `bubblewrap` inside `loopforge-test:go1.26.11`). Skipped test requires Chromium binary.
  - `go test -race -count=1 ./internal/httpapi -run 'TestRunStream|TestDeleteRunEndpoint|TestPublicLiveRun|TestRoom|TestStream'` passed (`31.125s`).
  - Targeted regression tests (`TestTaskByRunID`, `TestSubscriptionHub*`, `TestUpdateRunWithNoSubscribersSkipsRunStreamView`, `TestPerRunStateLocks*`, `TestObservationContextUsesIndexedTaskLookup`) all passed with `-race`.
- **Invariants & Findings**:
  - `subMu` remains a strict leaf lock (never held across `RunRevisions`/`RunStreamView`), initial `ch <- current` occurs before subscriber registration, `cancel()` is `sync.Once`-idempotent, and channel close/send both serialize under `subMu`.
  - `stateLocks` reuses ref-counted `keyedLocks` with `sync.Once`-idempotent `unlock()` released prior to `RunStreamView`/`publish`.
  - `TasksRepo.TaskByRunID` respects `AGENTS.md` domain boundaries (`TasksRepo` only) and uses `idx_tasks_run`.
- **Residual Notes**:
  - `Engine.publish(runID)` switched from `RunState` to `RunStreamView`, which matches `Subscribe` and `updateRunAfterCheck`; all engine/httpapi stream tests pass.

## Review 2 — Phase 2 (LF-005, LF-002, LF-004)
- **Date**: 2026-12-07
- **Commit Scope**: `b8ab0bb3` (LF-005), `15ec2c83` (LF-002), and working tree LF-004
- **Verdict**: `APPROVED`
- **Scope Inspected**:
  - LF-005: [models.go](../internal/repo/models.go), [runs.go](../internal/repo/runs.go), [sandbox_dependency_cache.go](../internal/runtime/sandbox_dependency_cache.go), [workspace_cleanup.go](../internal/engine/workspace_cleanup.go)
  - LF-002: [runs.go](../internal/repo/runs.go) (`persistRun`, `runHeaderDiffUpdates`, `timePtrEqual`)
  - LF-004: [runs.go](../internal/httpapi/runs.go) (`clipRunText`), [stream.go](../internal/httpapi/stream.go) (`marshalLiveRun`, `writeRunStreamFrame`, `streamRun`)
- **Verification Evidence**:
  - LF-005: `go vet ./internal/engine ./internal/repo ./internal/runtime` + all cleanup/preview/SOP reclaim tests (`29.971s`, `-race`) passed; queries dropped `526 -> 28` (`-94.7%`).
  - LF-002: `internal/repo -race` full suite (excluding 3 Windows CRLF catalog tests) passed (`224.396s`), `TestNodeArtifactCommit*` passed (`24.918s`, `-race`), `TestPutRunSkipsUnchangedNodesAndBatchesTelemetryAndLogs` passed; `PutRun` statements `37 -> 7` (`-81.1%`), `5.5x` faster (`916,519 ns/op`).
  - LF-004: `go vet ./internal/httpapi` + stream/room/clip tests (`30.118s`, `-race`) passed; 20-subscriber frame encoding allocs `2,637 -> 264` (`-90.0%`), `clipRunText` short-string `421.6 -> 10.42 ns/op` (`0 B/op`).
- **Invariants & Findings**:
  - `persistRun` preserves `tx.Statement.Dest.(map[string]any)` on `run_nodes` so GORM test hooks and MySQL error wrapping remain intact; exporting `Logs`/`Telemetry`/`Events` in `cur` fixed silent zero-scan behavior in GORM.
  - `writeRunStreamFrame` writes pooled `bytes.Buffer` synchronously before returning it to `sseFrameBufPool`, preserves exact `json.Marshal` HTML escaping and `[]` non-null empty arrays, and keeps `liveRunCache` bounded at 512 entries.

## Review 3 — Phase 3A (LF-009)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [parallel_exec.go](../internal/engine/parallel_exec.go) (`lockRunEnv`), [run_environment.go](../internal/engine/run_environment.go) (`acquireRunEnvironment`)
- **Verification Evidence**: `go vet ./internal/engine` and `go test -race -v -count=1 ./internal/engine -run 'TestRunEnvMuNotHeld|TestAcquireRunEnvironment|TestParallel'` passed (`21.978s`).
- **Invariants & Findings**: `acquireRunEnvironment` now serializes per `runID` via `lockRunEnv(run.ID)` while acquiring `runEnvMu` strictly for brief in-memory map reads/inserts after credential resolution, sandbox creation, workspace binding, and orphan workload reclamation succeed. `lockRunEnv` is released before the `defer` run-event log so `lockRunState` is never taken under `lockRunEnv`.

## Review 4 — Phase 3B (LF-013, LF-012, LF-008, LF-007)
- **Date**: 2026-12-07
- **Commit Scope**: `9e183027` (LF-013), `961b1941` (LF-012), `cd95ea13` (LF-008), and working tree LF-007
- **Verdict**: `APPROVED`
- **Scope Inspected**:
  - LF-013: [runs.go](../internal/repo/runs.go) (`RecoverableRuns`), [run_recovery.go](../internal/engine/run_recovery.go) (`ResumeInterruptedRuns`)
  - LF-012: [run_events.go](../internal/engine/run_events.go) (`observe`)
  - LF-008: [runs.go](../internal/repo/runs.go) (`RunEventSequence`, `QueryRunEvents`), [stream.go](../internal/httpapi/stream.go) (`streamRun`, `writeRunStreamFrameWithEvents`)
  - LF-007: [node_outcome.go](../internal/engine/node_outcome.go) (`decideNodeFailure`, `nodeFailedAt`)
- **Verification Evidence**:
  - LF-013: Recovery `-race` suite (`4.557s`) and benchmark (`602 -> 2` SQL queries, `99.4x` faster, `-99.8%` allocs on 300 historical runs).
  - LF-012: Observation & lifecycle `-race` suite (`2.773s`); `0` DB queries in `observe()`.
  - LF-008: SSE stream `-race` suite (`21.571s`) + `internal/repo` targeted `-race` (`4.300s`); verified `Last-Event-ID`, `?eventsAfter`, and live coalesced `eventDelta`.
  - LF-007: `go vet ./internal/engine`, `-race` node outcome & artifact commit suite, and `FuzzDecideNodeFailure` (`32,092` execs in `5.203s`, 0 failures).

## Review 5 — Phase 4A (LF-014)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [runs.go](../internal/repo/runs.go) (`ActiveWorkflowRunCount`, `ActiveWorkflowRunIDsForRepository`), [issues.go](../internal/repo/issues.go) (`OpenIssueIDsByWorkflow`), [assistant_approval.go](../internal/httpapi/assistant_approval.go), [catalog.go](../internal/httpapi/catalog.go), [schedule.go](../internal/httpapi/schedule.go), [phase4_lf014_test.go](../internal/httpapi/phase4_lf014_test.go)
- **Verification Evidence**:
  - `go vet ./internal/repo ./internal/httpapi` passed.
  - Zero remaining non-test `.Runs()` callers in `internal/`.
  - `TestWorkflowDeleteWarnings*`, `TestPhase4LF014EliminatesFullHistoryRunsAndIssuesScans` (`4.488s`, `-race`), and `TestActiveWorkflowRun|TestCatalogAssetLifecycle|TestSchedule` across `./internal/httpapi` (`45.755s`, `-race`) and `./internal/repo` (`8.094s`, `-race`) passed. With 200+ historical runs and 100+ issues seeded, `workflowDeleteWarnings` runs `<= 5` SELECTs and `activeAlignRunID` runs `1` SELECT.
- **Invariants & Findings**:
  - Domain methods strictly placed on `RunsRepo` and `IssuesRepo` per `AGENTS.md`. Ordering (`created_at DESC` for runs, `project_id ASC, number DESC` for issues) and `running`/`waiting` semantics match prior loops.

## Review 6 — Phase 4B (LF-015)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [engine.go](../internal/engine/engine.go), [engine_observe.go](../internal/engine/engine_observe.go), [run_state.go](../internal/engine/run_state.go), [node_execute.go](../internal/engine/node_execute.go), [run_events.go](../internal/engine/run_events.go), [runner_dispatch.go](../internal/engine/runner_dispatch.go), [phase4_lf015_test.go](../internal/engine/phase4_lf015_test.go)
- **Verification Evidence**:
  - `go vet ./internal/engine` passed.
  - `TestObservationQueuesRunStateAndFlushLoopBranches` and `TestPhase4LF015*` passed (`3.380s`, `-race`).
  - `BenchmarkTakePendingObservations200Runs-20`: `2,622,180 ns/op`, `1,201 allocs/op` (`1.524s`).
- **Invariants & Findings**:
  - `obsMu` remains a strict leaf lock (never calls `lockRunState` or DB). `restorePendingObservations` prepends rolled-back events ahead of newer events for the same `runID` on MySQL retry, keeping `obsPendingTotal` exact. Single-run execution paths (`node_execute.go`, `IngestWorkerEnvelope`, `awaitRunnerTask`) use `flushRunObservations(runID)` without blocking behind unrelated active runs.

## Review 7 — Phase 4C (LF-006)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [run_environment.go](../internal/engine/run_environment.go), [workspace_preparation.go](../internal/engine/workspace_preparation.go), [integrate.go](../internal/engine/integrate.go), [workspace_cleanup.go](../internal/engine/workspace_cleanup.go), [phase4_lf006_test.go](../internal/engine/phase4_lf006_test.go)
- **Verification Evidence**:
  - `go vet ./internal/engine` passed.
  - `TestPhase4LF006*`, `TestRunEnvMuNotHeld*`, `TestAcquireConversationEnvironment*` passed (`2.240s`, `-race`).
  - `TestWorkspacePreparation|TestConversationWorkspace|TestIntegrate|TestDeleteRun|TestCloudPool` passed (`24.349s`, `-race`).
- **Invariants & Findings**:
  - `acquireConversationEnvironment` now acquires per-run `lockRunEnv(run.ID)` without holding global `runEnvMu` across profile/requirements resolution, user/Git credential lookups, or `AcquireRunIn`. `runEnvMu` remains a strict leaf lock protecting `runEnvs` and `workspaceFacts`, preserving exact `takeRunEnvironment` detach vs destroy semantics.

## Review 8 — Phase 4D (Direction 7.8 Capacity Benchmarks & Milestone Regression Pass)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [capacity_benchmark_test.go](../internal/engine/capacity_benchmark_test.go), [ARCHITECTURE.md](./ARCHITECTURE.md), [BENCHMARK_RESULTS.md](./BENCHMARK_RESULTS.md)
- **Verification Evidence**:
  - `TestCapacitySharedSSEHub500Subscribers` (`-race`, `4.89s`, pkg `6.490s`) and `BenchmarkCapacity*` (`6.229s`) passed.
  - `go vet ./internal/repo ./internal/engine ./internal/httpapi` passed.
  - `go test -race -run 'TestStream|TestRoom|TestPhase2|TestPhase3|TestPhase4|TestWorkflowDeleteWarnings|TestCatalogAssetLifecycle|TestSchedule' ./internal/httpapi` passed (`76.924s`).
  - `go test -race -skip 'TestPublicCatalog|TestPublicCodeSOPs|TestPublicMRGate' ./internal/repo` passed (`217.712s`). (3 skipped tests fail only on Windows CRLF checkout of `migrations/seed/001_public_catalog.sql`.)
  - `go test -race -parallel=2 -count=1 -timeout=900s -skip 'TestEnsureRunBrowserRestoresReclaimedWorkspaceWithStaleRun' ./internal/engine` (`547.573s`): every test passed except `TestDownstreamPromptRendersArtifactBody/inline` hitting its hardcoded `20s` per-subtest deadline at `20.53s` under parallel `-race` load; immediate standalone rerun `go test -race -v -run 'TestDownstreamPromptRendersArtifactBody' ./internal/engine` passed cleanly in `28.154s` (`inline`: `18.76s`, `chunked`: `7.78s`). (1 skipped test requires Chromium.)

## Review 9 — Phase 5 (LF-016, LF-017, LF-018, Engineering Docs Sync)
- **Date**: 2026-12-07
- **Commit Scope**: `b573d995` (LF-016), `021c52ba` (LF-017), `1b260541` (LF-018), and working tree Phase 5D docs
- **Verdict**: `APPROVED`
- **Scope Inspected**:
  - LF-016: [tasks.go](../internal/repo/tasks.go) (`TasksByIssueID`, `TasksByRunID`), [issues.go](../internal/repo/issues.go), [requirement.go](../internal/repo/requirement.go), [workspace_cleanup.go](../internal/engine/workspace_cleanup.go), [tasks.go](../internal/httpapi/tasks.go), [phase5_lf016_test.go](../internal/repo/phase5_lf016_test.go), [phase5_lf016_test.go](../internal/engine/phase5_lf016_test.go)
  - LF-017: [tasks.go](../internal/repo/tasks.go) (`TaskSyncViews`), [issues.go](../internal/repo/issues.go) (`IssueSyncViewsByIDs`), [tasks.go](../internal/httpapi/tasks.go) (`syncTasks`, `syncIssuesToLatestTask`), [phase5_lf017_test.go](../internal/httpapi/phase5_lf017_test.go)
  - LF-018: [issues.go](../internal/repo/issues.go) (`ListIssues`, `IssuesByProject`, `IssueProjectIDs`, `IssueReferenceViews`, `IssueIDsByClarificationStatus`, `HasOpenIssueUsingWorkflow`), [runs.go](../internal/httpapi/runs.go), [tasks.go](../internal/httpapi/tasks.go), [assistant_workbench.go](../internal/httpapi/assistant_workbench.go), [bot_clarify.go](../internal/httpapi/bot_clarify.go), [clarify_jobs.go](../internal/httpapi/clarify_jobs.go), [catalog.go](../internal/httpapi/catalog.go), [issues.go](../internal/httpapi/issues.go), [service.go](../internal/schedule/service.go), [phase5_lf018_test.go](../internal/httpapi/phase5_lf018_test.go)
- **Verification Evidence (macOS `darwin/arm64`, Go `1.26.11`, Apple M4)**:
  - `go vet ./internal/repo ./internal/engine ./internal/httpapi ./internal/schedule` passed.
  - `go test -race -count=1 ./internal/repo ./internal/schedule` passed in full (`internal/repo`: `206.688s` including all `TestPublicCatalog*` tests; `internal/schedule`: `23.873s`).
  - `go test -race -count=1 ./internal/engine -run 'TestPhase|TestCapacity|TestDeleteRun|TestObservation'` passed (`17.627s`).
  - `go test -race -count=1 ./internal/httpapi -run 'TestPhase|TestSyncTasks|TestSyncIssues|TestWorkflowDeleteWarnings|TestStream'` passed (`32.020s`).
  - `BenchmarkSyncTasks300Issues600Tasks-10`: `18,589,269 ns/op`, `2,414,386 B/op`, `29,735 allocs/op` (`0` full-payload `tasks`/`issues` reads in steady state).
- **Invariants & Findings**:
  - `AGENTS.md` domain boundaries respected (`TasksRepo` owns task queries; `IssuesRepo` owns issue queries; no domain methods on `Store`).
  - `syncTasks()` reloads full `Task` via `Task(id)` before calling `UpdateTaskStatus` so lightweight `TaskSyncViews()` never truncates stored `Task` payload fields.
  - `HasOpenIssueUsingWorkflow` uses `instr(CAST(payload AS TEXT), ...)` / `INSTR(CAST(payload AS CHAR), ...)` for `sopBindings` matching across SQLite JSON blobs and MySQL.
  - Zero remaining `.Issues()` callers in `internal/httpapi/` and zero hardcoded Windows paths in `engineering/`.

## Review 10 — Phase 6 (LF-019, LF-020, LF-021, Final Architecture & Benchmark Docs)
- **Date**: 2026-12-07
- **Commit Scope**: `fa70d0bf` (LF-019), `c9b2d733` (LF-020), `8658a6e4` (LF-021), and working tree Phase 6D docs
- **Verdict**: `APPROVED`
- **Scope Inspected**:
  - LF-019: [run_event_bus.go](../internal/engine/run_event_bus.go), [run_event_bus_redis.go](../internal/engine/run_event_bus_redis.go), [engine.go](../internal/engine/engine.go), [run_state.go](../internal/engine/run_state.go), [main.go](../cmd/agentflow/main.go), [phase6_event_bus_test.go](../internal/engine/phase6_event_bus_test.go)
  - LF-020: [mysql_capacity_benchmark_test.go](../internal/engine/mysql_capacity_benchmark_test.go), [Makefile](../Makefile)
  - LF-021: [sandbox_daemon.go](../internal/runtime/sandbox_daemon.go), [sandbox_daemon_client.go](../internal/runtime/sandbox_daemon_client.go), [sandbox_manager.go](../internal/runtime/sandbox_manager.go), [sandbox_dependency_cache.go](../internal/runtime/sandbox_dependency_cache.go), [sandbox_docker_orphans.go](../internal/runtime/sandbox_docker_orphans.go), [run_environment.go](../internal/engine/run_environment.go), [main.go](../cmd/agentflow-sandboxd/main.go), [main.go](../cmd/agentflow/main.go), [sandbox_daemon_test.go](../internal/runtime/sandbox_daemon_test.go), [phase6_sandbox_daemon_test.go](../internal/engine/phase6_sandbox_daemon_test.go)
- **Verification Evidence (macOS `darwin/arm64`, Go `1.26.11`, Apple M4)**:
  - `go vet ./cmd/... ./internal/repo ./internal/runtime ./internal/engine ./internal/httpapi ./internal/schedule` passed.
  - `go test -race -count=1 ./internal/runtime -run 'TestSandboxDaemon|TestManager'` passed (`1.350s`).
  - `go test -race -count=1 ./internal/engine -run 'TestPhase|TestCapacity|TestMySQLCapacity'` passed (`18.459s`, including LF-019 `19.67ms` memory / `19.33ms` TCP RESP2 push, LF-021 rolling restart reattach, and clean `SKIP` on MySQL test when DSN unset).
  - Live Docker `mysql:8.0` run (`agentflow-test-mysql`, removed cleanly): `TestMySQLCapacity1000ConcurrentRunsMultiWorker` passed (`67.96s` pkg / `4.338s` for 1,000 runs = `230.5 runs/s`, `p50=126.9ms`, `p95=217.5ms`, `p99=275.0ms`, `0` API polls) and `BenchmarkMySQLCapacity1000RunsConcurrentUpdate-10` achieved `220.6 runs/s`.
  - `go test -race -count=1 ./internal/httpapi -run 'TestPhase|TestStream'` passed (`28.344s`).
  - `go build` of `./cmd/agentflow-sandboxd` succeeded.
- **Invariants & Findings**:
  - Zero new external dependencies in `go.mod` (`RedisRunEventBus` and `SandboxDaemon` use pure Go stdlib).
  - `Engine.pollSubscriptions` cleanly resumes 500ms `RunRevisions` polling whenever `RunEventBus.Healthy()` is false and executes immediate `pollSubscriptionsOnce` catch-up on reconnect.
  - `cmd/agentflow` preserves active daemon-hosted sandboxes on shutdown via `DetachAllEnvironments()` when `UsingSandboxDaemon()` is true.

## Review 11 — Phase 7 (LF-022..LF-025, Hardening, Full-Suite `-race`, & Docs)
- **Date**: 2026-12-07
- **Commit Scope**: `e2af2664` (LF-022), `86763cf8` (LF-023), `1ec15d35` (LF-024), and working tree Phase 7D docs (LF-025)
- **Verdict**: `APPROVED` (automated agent verification; human peer review recommended before release)
- **Scope Inspected**:
  - LF-022: [run_event_bus_redis.go](../internal/engine/run_event_bus_redis.go), [phase6_event_bus_test.go](../internal/engine/phase6_event_bus_test.go)
  - LF-023: [sandbox_daemon.go](../internal/runtime/sandbox_daemon.go), [sandbox_daemon_client.go](../internal/runtime/sandbox_daemon_client.go), [main.go](../cmd/agentflow-sandboxd/main.go), [conversation_sandbox.go](../internal/runtime/conversation_sandbox.go), [workspace_preview_service.go](../internal/runtime/workspace_preview_service.go), [cli_version.go](../internal/runtime/cli_version.go), [browser.go](../internal/runtime/browser.go), [workspace_git.go](../internal/runtime/workspace_git.go), [workspace_terminal_sandbox.go](../internal/runtime/workspace_terminal_sandbox.go), [sandbox_daemon_test.go](../internal/runtime/sandbox_daemon_test.go)
  - LF-024: [browser_devserver.go](../internal/runtime/browser_devserver.go), [runtime_test.go](../internal/runtime/runtime_test.go), [mcp_call_test.go](../internal/runtime/mcp_call_test.go), [handover_test.go](../cmd/agentflow/handover_test.go), [clarify_jobs_test.go](../internal/httpapi/clarify_jobs_test.go)
  - LF-025: [deployment.md](../docs/deployment.md) and `engineering/*` records
- **Verification Evidence (macOS `darwin/arm64`, Go `1.26.11`, Apple M4, `GOCACHE=/tmp/agentflow-gocache`)**:
  - `go vet ./cmd/... ./internal/...` passed.
  - `go test -race -v -count=1 ./internal/engine -run 'TestPhase6LF019|TestPhase7LF022'` passed (`20_updates_against_stalled_redis_elapsed=77.673125ms`).
  - `go test -race -v -count=1 ./internal/runtime -run 'TestSandboxDaemon'` passed (`1.452s`).
  - Full-package `-race` `./cmd/...` passed (`cmd/agentflow` `11.526s`, `cmd/agentflow-runner` `1.025s`, `cmd/loopforge-account` `3.684s`; 0 skips).
  - Full-package `-race` `./internal/runtime` passed (`105.144s`; 0 skips).
  - Full-package `-race` `./internal/httpapi -skip 'TestBrowserStreamPushesFramesAndRunsCommands'` passed (`824.765s`).
  - Standalone `-race` `./internal/httpapi -run '^TestBrowserStreamPushesFramesAndRunsCommands$'` passed (`56.57s`, pkg `58.248s`).
- **Invariants & Findings**:
  - `RedisRunEventBus.PublishRunUpdate` never blocks caller goroutines on slow Redis links (`pending` map cap `8192`).
  - `ValidateSandboxDaemonListen` rejects non-Unix TCP listeners without a non-empty bearer token; streaming `/exec` and `/git-exec` use HTTP/1.1 full-duplex `io.Pipe()`; `TerminalPool` fails fast when daemon mode is active.
  - `dialExecPort` synchronizes child stderr via `syncBuffer` + `execConn.done`, and `clarify_jobs_test` synchronizes `flushRecorder` + background request cancellation/WaitGroup cleanup prior to `s.Close()`.


