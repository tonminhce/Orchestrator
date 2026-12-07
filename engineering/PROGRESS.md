# Progress Log

- **2026-12-07**:
  - Recorded baseline commit `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81` on `main`.
  - Verified Docker `golang:1.26.11-bookworm` + built `loopforge-test:go1.26.11` (with `bubblewrap`) and built `web/native-chat`.
  - Initialized `engineering/` workspace (M0).
  - Captured Phase 1 baselines (`BASELINE.md`).
  - Implemented & verified Phase 1:
    - **LF-003 + LF-011**: Shared `runSubscription` hub (`pollSubscriptions` + batched `RunRevisions`), zero-subscriber skip (`hasSubscribers`).
    - **LF-001**: Per-run `stateLocks` (`keyedLocks`) replacing global `Engine.stateMu`.
    - **LF-010**: Indexed `TasksRepo.TaskByRunID` replacing full `Tasks()` scan in `observationContext`.
  - Passed `go vet`, `internal/repo -race` (`238.259s`), `internal/engine -race` (`445.280s`), and `internal/httpapi -race` stream/room suite (`31.125s`).
  - Recorded Phase 1 benchmark results and `APPROVED` independent review in `BENCHMARK_RESULTS.md` and `REVIEW_LOG.md`.
  - Committed & pushed Phase 1 (`3a5ad4b6`).
  - Captured Phase 2 baselines (`BASELINE.md`), implemented, tested (`-race`), benchmarked, reviewed, committed, and pushed Phase 2:
    - **LF-005** (`b8ab0bb3`): Bounded/indexed cleanup & preview recovery (`526 -> 28` queries, `-99.4%` allocs).
    - **LF-002** (`15ec2c83`): Minimal-diff `runs` UPDATE, dirty-node diffing, conditional `MAX(seq)` with exported scan fields, batch `run_telemetry`/`run_logs` inserts (`37 -> 7` SQL stmts, `5.5x` faster, `-92.5%` allocs).
    - **LF-004** (`7be78256`): `clipRunText` zero-alloc fast path (`40.5x` faster), shared `liveRunCache`, typed `runStreamFramePayload`, and `sync.Pool` framing buffer (`-90.0%` allocs across 20 subscribers).
  - Implemented, verified (`-race`, `21.978s`), reviewed (`APPROVED`), committed, and pushed Phase 3A:
    - **LF-009** (`7068a9f9`): Per-run `lockRunEnv` in `acquireRunEnvironment`, moving credential resolution, sandbox acquire, workspace binding, and orphan reclamation outside global `runEnvMu`.
  - Implemented, verified (`-race` + fuzz), reviewed (`APPROVED`), committed, and pushed Phase 3B:
    - **LF-013** (`9e183027`): Replaced `Runs()` N+1 scan in `ResumeInterruptedRuns` with `RecoverableRuns` (`602 -> 2` queries, `99.4x` faster, `-99.8%` allocs).
    - **LF-012** (`961b1941`): Removed synchronous `ReadRunStatus` DB read from `Engine.observe` (`0` DB reads on enqueue).
    - **LF-008** (`cd95ea13`): Added `RunEventSequence` / `QueryRunEvents` and SSE `Last-Event-ID` / `?eventsAfter` replay + live `eventDelta` delivery.
    - **LF-007** (`f06a66ed`): Extracted pure deterministic `decideNodeFailure` state machine in `node_outcome.go`, verified with table-driven tests (`-race`) and `FuzzDecideNodeFailure` (`32,092` execs).
  - Implemented, verified (`-race`), reviewed (`APPROVED`), committed, and pushed Phase 4A:
    - **LF-014** (`9ba9d43d`): Replaced all 4 remaining non-test `repo.Runs()` callers (and workflow-bound `repo.Issues()` scans) in `assistant_approval.go`, `catalog.go`, and `schedule.go` with targeted indexed queries (`RunsRepo.ActiveWorkflowRunCount`, `RunsRepo.ActiveWorkflowRunIDsForRepository`, `IssuesRepo.OpenIssueIDsByWorkflow`).
  - Implemented, verified (`-race` + benchmark), reviewed (`APPROVED`), committed, and pushed Phase 4B:
    - **LF-015** (`ada83dd4`): Replaced flat `obsPending` slice with per-run `map[string][]pendingObservation`, switched single-run flush callers to `flushRunObservations(runID)`, and added bounded 4-worker parallel flushing in `flushAllObservations()`.
  - Implemented, verified (`-race`), reviewed (`APPROVED`), committed, and pushed Phase 4C:
    - **LF-006** (`1b439717`): Encapsulated environment registry lifecycle (`RunEnvironmentLifecycle`, `getRunEnvironment`/`putRunEnvironment`/`hasRunEnvironment`/`takeRunEnvironment`/`activeRunEnvironmentIDs`) and removed global `runEnvMu` hold from `acquireConversationEnvironment`.
  - Implemented, verified (`-race` + benchmarks), reviewed (`APPROVED`), and finalized Phase 4D:
    - Added Direction 7.8 synthetic capacity test & benchmarks (`internal/engine/capacity_benchmark_test.go`): 500 subscribers / 100 runs -> `1` hub goroutine delta, `2` idle polls/1.1s, `0` child reads, `51.5us` fan-out (`0` allocs).
    - Ran full Phase 4 regression verification across `go vet`, `internal/httpapi` (`76.924s`), `internal/repo` (`217.712s`), and `internal/engine` `-race` suites and finalized `ARCHITECTURE.md`, `BENCHMARK_RESULTS.md`, `PROJECT_STATE.md`, `REVIEW_LOG.md`, and `NEXT_ACTION.md`.


