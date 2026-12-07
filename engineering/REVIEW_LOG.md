# Independent Review Log

## Review 1 — Phase 1 (LF-001, LF-003, LF-010, LF-011)
- **Date**: 2026-12-07
- **Commit Scope**: Working tree on `main` from `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81`
- **Verdict**: `APPROVED`
- **Scope Inspected**:
  - [engine.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/engine.go), [run_state.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_state.go), [run_ops.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_ops.go), [node_execute.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/node_execute.go), [node_outcome.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/node_outcome.go), [run_events.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_events.go), [workspace_cleanup.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/workspace_cleanup.go), [tasks.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/tasks.go)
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
  - LF-005: [models.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/models.go), [runs.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/runs.go), [sandbox_dependency_cache.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/runtime/sandbox_dependency_cache.go), [workspace_cleanup.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/workspace_cleanup.go)
  - LF-002: [runs.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/runs.go) (`persistRun`, `runHeaderDiffUpdates`, `timePtrEqual`)
  - LF-004: [runs.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/httpapi/runs.go) (`clipRunText`), [stream.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/httpapi/stream.go) (`marshalLiveRun`, `writeRunStreamFrame`, `streamRun`)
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
- **Scope Inspected**: [parallel_exec.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/parallel_exec.go) (`lockRunEnv`), [run_environment.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_environment.go) (`acquireRunEnvironment`)
- **Verification Evidence**: `go vet ./internal/engine` and `go test -race -v -count=1 ./internal/engine -run 'TestRunEnvMuNotHeld|TestAcquireRunEnvironment|TestParallel'` passed (`21.978s`).
- **Invariants & Findings**: `acquireRunEnvironment` now serializes per `runID` via `lockRunEnv(run.ID)` while acquiring `runEnvMu` strictly for brief in-memory map reads/inserts after credential resolution, sandbox creation, workspace binding, and orphan workload reclamation succeed. `lockRunEnv` is released before the `defer` run-event log so `lockRunState` is never taken under `lockRunEnv`.

## Review 4 — Phase 3B (LF-013, LF-012, LF-008, LF-007)
- **Date**: 2026-12-07
- **Commit Scope**: `9e183027` (LF-013), `961b1941` (LF-012), `cd95ea13` (LF-008), and working tree LF-007
- **Verdict**: `APPROVED`
- **Scope Inspected**:
  - LF-013: [runs.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/runs.go) (`RecoverableRuns`), [run_recovery.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_recovery.go) (`ResumeInterruptedRuns`)
  - LF-012: [run_events.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_events.go) (`observe`)
  - LF-008: [runs.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/runs.go) (`RunEventSequence`, `QueryRunEvents`), [stream.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/httpapi/stream.go) (`streamRun`, `writeRunStreamFrameWithEvents`)
  - LF-007: [node_outcome.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/node_outcome.go) (`decideNodeFailure`, `nodeFailedAt`)
- **Verification Evidence**:
  - LF-013: Recovery `-race` suite (`4.557s`) and benchmark (`602 -> 2` SQL queries, `99.4x` faster, `-99.8%` allocs on 300 historical runs).
  - LF-012: Observation & lifecycle `-race` suite (`2.773s`); `0` DB queries in `observe()`.
  - LF-008: SSE stream `-race` suite (`21.571s`) + `internal/repo` targeted `-race` (`4.300s`); verified `Last-Event-ID`, `?eventsAfter`, and live coalesced `eventDelta`.
  - LF-007: `go vet ./internal/engine`, `-race` node outcome & artifact commit suite, and `FuzzDecideNodeFailure` (`32,092` execs in `5.203s`, 0 failures).

## Review 5 — Phase 4A (LF-014)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [runs.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/runs.go) (`ActiveWorkflowRunCount`, `ActiveWorkflowRunIDsForRepository`), [issues.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/repo/issues.go) (`OpenIssueIDsByWorkflow`), [assistant_approval.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/httpapi/assistant_approval.go), [catalog.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/httpapi/catalog.go), [schedule.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/httpapi/schedule.go), [phase4_lf014_test.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/httpapi/phase4_lf014_test.go)
- **Verification Evidence**:
  - `go vet ./internal/repo ./internal/httpapi` passed.
  - Zero remaining non-test `.Runs()` callers in `internal/`.
  - `TestWorkflowDeleteWarnings*`, `TestPhase4LF014EliminatesFullHistoryRunsAndIssuesScans` (`4.488s`, `-race`), and `TestActiveWorkflowRun|TestCatalogAssetLifecycle|TestSchedule` across `./internal/httpapi` (`45.755s`, `-race`) and `./internal/repo` (`8.094s`, `-race`) passed. With 200+ historical runs and 100+ issues seeded, `workflowDeleteWarnings` runs `<= 5` SELECTs and `activeAlignRunID` runs `1` SELECT.
- **Invariants & Findings**:
  - Domain methods strictly placed on `RunsRepo` and `IssuesRepo` per `AGENTS.md`. Ordering (`created_at DESC` for runs, `project_id ASC, number DESC` for issues) and `running`/`waiting` semantics match prior loops.

## Review 6 — Phase 4B (LF-015)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [engine.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/engine.go), [engine_observe.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/engine_observe.go), [run_state.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_state.go), [node_execute.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/node_execute.go), [run_events.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_events.go), [runner_dispatch.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/runner_dispatch.go), [phase4_lf015_test.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/phase4_lf015_test.go)
- **Verification Evidence**:
  - `go vet ./internal/engine` passed.
  - `TestObservationQueuesRunStateAndFlushLoopBranches` and `TestPhase4LF015*` passed (`3.380s`, `-race`).
  - `BenchmarkTakePendingObservations200Runs-20`: `2,622,180 ns/op`, `1,201 allocs/op` (`1.524s`).
- **Invariants & Findings**:
  - `obsMu` remains a strict leaf lock (never calls `lockRunState` or DB). `restorePendingObservations` prepends rolled-back events ahead of newer events for the same `runID` on MySQL retry, keeping `obsPendingTotal` exact. Single-run execution paths (`node_execute.go`, `IngestWorkerEnvelope`, `awaitRunnerTask`) use `flushRunObservations(runID)` without blocking behind unrelated active runs.

## Review 7 — Phase 4C (LF-006)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [run_environment.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_environment.go), [workspace_preparation.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/workspace_preparation.go), [integrate.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/integrate.go), [workspace_cleanup.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/workspace_cleanup.go), [phase4_lf006_test.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/phase4_lf006_test.go)
- **Verification Evidence**:
  - `go vet ./internal/engine` passed.
  - `TestPhase4LF006*`, `TestRunEnvMuNotHeld*`, `TestAcquireConversationEnvironment*` passed (`2.240s`, `-race`).
  - `TestWorkspacePreparation|TestConversationWorkspace|TestIntegrate|TestDeleteRun|TestCloudPool` passed (`24.349s`, `-race`).
- **Invariants & Findings**:
  - `acquireConversationEnvironment` now acquires per-run `lockRunEnv(run.ID)` without holding global `runEnvMu` across profile/requirements resolution, user/Git credential lookups, or `AcquireRunIn`. `runEnvMu` remains a strict leaf lock protecting `runEnvs` and `workspaceFacts`, preserving exact `takeRunEnvironment` detach vs destroy semantics.

## Review 8 — Phase 4D (Direction 7.8 Capacity Benchmarks & Milestone Regression Pass)
- **Date**: 2026-12-07
- **Verdict**: `APPROVED`
- **Scope Inspected**: [capacity_benchmark_test.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/capacity_benchmark_test.go), [ARCHITECTURE.md](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/engineering/ARCHITECTURE.md), [BENCHMARK_RESULTS.md](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/engineering/BENCHMARK_RESULTS.md)
- **Verification Evidence**:
  - `TestCapacitySharedSSEHub500Subscribers` (`-race`, `4.89s`, pkg `6.490s`) and `BenchmarkCapacity*` (`6.229s`) passed.
  - `go vet ./internal/repo ./internal/engine ./internal/httpapi` passed.
  - `go test -race -run 'TestStream|TestRoom|TestPhase2|TestPhase3|TestPhase4|TestWorkflowDeleteWarnings|TestCatalogAssetLifecycle|TestSchedule' ./internal/httpapi` passed (`76.924s`).
  - `go test -race -skip 'TestPublicCatalog|TestPublicCodeSOPs|TestPublicMRGate' ./internal/repo` passed (`217.712s`). (3 skipped tests fail only on Windows CRLF checkout of `migrations/seed/001_public_catalog.sql`.)
  - `go test -race -parallel=2 -count=1 -timeout=900s -skip 'TestEnsureRunBrowserRestoresReclaimedWorkspaceWithStaleRun' ./internal/engine` (`547.573s`): every test passed except `TestDownstreamPromptRendersArtifactBody/inline` hitting its hardcoded `20s` per-subtest deadline at `20.53s` under parallel `-race` load; immediate standalone rerun `go test -race -v -run 'TestDownstreamPromptRendersArtifactBody' ./internal/engine` passed cleanly in `28.154s` (`inline`: `18.76s`, `chunked`: `7.78s`). (1 skipped test requires Chromium.)


