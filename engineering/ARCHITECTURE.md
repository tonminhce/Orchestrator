# Architecture Notes

- **Module**: `agentflow` (Go 1.26.11)
- **Persistence**: GORM (`MySQL` in prod, `SQLite` via `repo.OpenTest()` in tests). Strict domain Repo ownership under `internal/repo` (`RunsRepo`, `IssuesRepo`, `TasksRepo`, `CatalogRepo`, etc.) per `AGENTS.md`.
- **Execution Engine**: `Engine` (`internal/engine`) manages run scheduling (`executeRun`), lease ownership (`TryAcquireRunLease` / `RenewRunLease` with `Generation` fencing), per-run observation buffering (`obsPending` map), shared SSE subscription fan-out (`runSubscription` hub), and environment lifecycle (`RunEnvironmentLifecycle`).

## Concurrency & Lock Hierarchy

- Zero global `stateMu` on workflow state mutations: `Engine.stateLocks` (`keyedLocks`) serializes per `runID` across `updateRunAfterCheck`, `Approve`, `Reject`, `retryContext`, `resumePaused`, `RecordKnowledgeRead`, and `discardIdleRunContainer`.
- `lockRunState(runID)` is released before `RunStreamView` hydration and SSE `publishRun`.
- `Engine.execLocks` (`keyedLocks`) serializes per-run environment acquisition (`lockRunEnv(runID)`) across credential lookup, sandbox creation, workspace binding, and orphan workload reclamation — both in `acquireRunEnvironment` and `acquireConversationEnvironment`.
- Strict lock ordering invariant:
  1. `lockRunState(runID)` -> may acquire `lockRunEnv(runID)`, `runEnvMu`, or `obsMu`; never the reverse.
  2. `lockRunEnv(runID)` -> may acquire `runEnvMu`; must NEVER acquire `lockRunState`.
  3. Leaf locks (`runEnvMu`, `obsMu`, `subMu`, `mu`) -> never perform DB I/O, sandbox I/O, or network calls.

## Boundaries & State Machine

- **Orchestration vs Sandbox/Workspace Lifecycle (`LF-006`)**: `RunEnvironmentLifecycle` ([run_environment.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/run_environment.go)) encapsulates environment registry access (`getRunEnvironment`, `putRunEnvironment`, `hasRunEnvironment`, `takeRunEnvironment`, `activeRunEnvironmentIDs`) and execution-machine workspace facts, keeping `runEnvMu` strictly a leaf map guard.
- **Deterministic Node Outcome Transitions (`LF-007`)**: `decideNodeFailure` ([node_outcome.go](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/internal/engine/node_outcome.go)) isolates retry/recovery/escalation/failure classification from persistence and side effects, verified with table tests and `FuzzDecideNodeFailure`.

## Evaluation of Architectural Directions (7.1–7.8)

| Direction | Status After Phase 4 | Evidence & Remaining Scale Boundary |
| --- | --- | --- |
| **7.1 Event-Driven State & Observation** | Implemented in-process | `observe()` has 0 DB reads (`LF-012`); `obsPending` is $O(1)$ per run (`LF-015`) with run-scoped flushes and 4-worker parallel `flushAllObservations()`. Remaining multi-instance gap: cross-process poll fallback (500ms batched `RunRevisions`) still polls DB once per tick. |
| **7.2 Write Amplification & Indexed Persistence** | Implemented | `PutRun` uses minimal header diffing, dirty-node diffing, conditional `MAX(seq)` subqueries, and batched `run_telemetry`/`run_logs` (`LF-002`: `-81.1%` SQL stmts, `5.5x` faster). All production `Runs()` and `Tasks()` N+1 paths eliminated (`LF-010`, `LF-013`, `LF-014`). |
| **7.3 Shared SSE Fan-Out & Durable Replay** | Implemented | `runSubscription` hub serves 500 subscribers / 100 runs with `1` hub goroutine (`-99.8%` vs 1:1 polling), `2` batched `RunRevisions` queries per 1.1s, `0` child reads (`LF-003`, `LF-011`). `Last-Event-ID` & `?eventsAfter` replay missed run events deterministically (`LF-008`). |
| **7.4 Low-Allocation Frame Encoding** | Implemented | `clipRunText` zero-alloc fast path (`40.5x`), `liveRunCache` (bounded 512 entries), and `sseFrameBufPool` cut 20-subscriber allocations by `-90.0%` (`LF-004`). |
| **7.5 Bounded Background Sweeps** | Implemented | `TerminalWorkspaceCleanupRuns` uses composite index `idx_runs_status_cleaned` + `LIMIT` (`LF-005`: `526 -> 28` queries). |
| **7.6 Sandbox Decoupling** | Incremental seam added | `RunEnvironmentLifecycle` + `lockRunEnv` decouple acquisition and registry bookkeeping (`LF-006`, `LF-009`). Full out-of-process sandbox daemon extraction remains optional future work requiring deployment changes. |
| **7.7 Testability & State Machine Determinism** | Implemented | Pure `decideNodeFailure` + property/fuzz testing (`32,092` execs) + `-race` suites (`LF-007`). |
| **7.8 Thousands-Scale Capacity Envelope** | Benchmarked (100 runs / 500 subs) | On single-connection SQLite: 100 concurrent runs `updateRun` in `32.7ms`; 100-run observation pipeline in `66.0ms`; 500-subscriber hub fan-out in `51.5us` (`0 allocs/op`). |

## Scaling Envelope & Next Saturation Points (requires approval before infra changes)

1. **Multi-Instance Cross-Node SSE Push**: `runSubscription` hub reduces per-instance polling to 1 batched `RunRevisions` query every 500ms regardless of client count, but cross-instance writes still wait up to 500ms unless backed by Redis Pub/Sub or NATS.
2. **MySQL Connection Pool & Write Throughput**: Eliminating global locks (`LF-001`, `LF-009`) and `PutRun` amplification (`LF-002`) shifts the bottleneck to MySQL `UPDATE runs` / `INSERT run_telemetry` IOPS when scaling past ~500 concurrent active nodes per MySQL primary (horizontal DB sharding or append-only async telemetry writer is the next lever).
3. **Out-of-Process Sandbox Daemon**: Currently `runEnvs` and `bwrap`/Docker handles live in the worker OS process (`LF-006` clean seam prepared); extracting a separate sandbox daemon allows zero-downtime worker restarts without terminating running local sandboxes.
