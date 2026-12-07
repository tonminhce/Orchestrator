# Architecture Notes

- **Module**: `agentflow` (Go 1.26.11)
- **Persistence**: GORM (`MySQL` in prod, `SQLite` via `repo.OpenTest()` in tests). Strict domain Repo ownership under `internal/repo` (`RunsRepo`, `IssuesRepo`, `TasksRepo`, `CatalogRepo`, etc.) per `AGENTS.md`.
- **Execution Engine**: `Engine` (`internal/engine`) manages run scheduling (`executeRun`), lease ownership (`TryAcquireRunLease` / `RenewRunLease` with `Generation` fencing), per-run observation buffering (`obsPending` map), shared SSE subscription fan-out (`runSubscription` hub + optional cross-instance `RunEventBus` / `RedisRunEventBus`), and environment lifecycle (`RunEnvironmentLifecycle` + optional out-of-process `agentflow-sandboxd` daemon).

## Concurrency & Lock Hierarchy

- Zero global `stateMu` on workflow state mutations: `Engine.stateLocks` (`keyedLocks`) serializes per `runID` across `updateRunAfterCheck`, `Approve`, `Reject`, `retryContext`, `resumePaused`, `RecordKnowledgeRead`, and `discardIdleRunContainer`.
- `lockRunState(runID)` is released before `RunStreamView` hydration and SSE `publishRun`.
- `Engine.execLocks` (`keyedLocks`) serializes per-run environment acquisition (`lockRunEnv(runID)`) across credential lookup, sandbox creation, workspace binding, and orphan workload reclamation — both in `acquireRunEnvironment` and `acquireConversationEnvironment`.
- Strict lock ordering invariant:
  1. `lockRunState(runID)` -> may acquire `lockRunEnv(runID)`, `runEnvMu`, or `obsMu`; never the reverse.
  2. `lockRunEnv(runID)` -> may acquire `runEnvMu`; must NEVER acquire `lockRunState`.
  3. Leaf locks (`runEnvMu`, `obsMu`, `subMu`, `mu`) -> never perform DB I/O, sandbox I/O, or network calls.

## Boundaries & State Machine

- **Orchestration vs Sandbox/Workspace Lifecycle (`LF-006`, `LF-021`)**: `RunEnvironmentLifecycle` ([run_environment.go](../internal/engine/run_environment.go)) encapsulates environment registry access (`getRunEnvironment`, `putRunEnvironment`, `hasRunEnvironment`, `takeRunEnvironment`, `activeRunEnvironmentIDs`), rolling-restart detachment (`DetachAllEnvironments`, `UsingSandboxDaemon`), and execution-machine workspace facts, keeping `runEnvMu` strictly a leaf map guard. When `AGENTFLOW_SANDBOX_DAEMON_ADDR` is configured, [sandbox_daemon_client.go](../internal/runtime/sandbox_daemon_client.go) delegates sandbox creation, NDJSON-streamed `Exec`, and reclamation to [agentflow-sandboxd](../cmd/agentflow-sandboxd/main.go) ([sandbox_daemon.go](../internal/runtime/sandbox_daemon.go)).
- **Deterministic Node Outcome Transitions (`LF-007`)**: `decideNodeFailure` ([node_outcome.go](../internal/engine/node_outcome.go)) isolates retry/recovery/escalation/failure classification from persistence and side effects, verified with table tests and `FuzzDecideNodeFailure`.

## Evaluation of Architectural Directions (7.1–7.8)

| Direction | Status After Phase 7 | Evidence & Remaining Scale Boundary |
| --- | --- | --- |
| **7.1 Event-Driven State & Observation** | Implemented (in-process + non-blocking cross-instance) | `observe()` has 0 DB reads (`LF-012`); `obsPending` is $O(1)$ per run (`LF-015`) with run-scoped flushes and 4-worker parallel `flushAllObservations()`. Cross-instance `RunEventBus` / stdlib RESP2 `RedisRunEventBus` (`LF-019`, `LF-022`) coalesces updates asynchronously (cap `8192` runs) so stalled Redis never blocks `updateRun`, pushes in `~19ms` when healthy (`0` idle DB reads), and falls back to 500ms polling on disconnect. |
| **7.2 Write Amplification & Indexed Persistence** | Implemented | `PutRun` uses minimal header diffing, dirty-node diffing, conditional `MAX(seq)` subqueries, and batched `run_telemetry`/`run_logs` (`LF-002`: `-81.1%` SQL stmts, `5.5x` faster). All production `Runs()`, `Issues()` (in `httpapi`), and single-entity `Tasks()` N+1 paths eliminated (`LF-010`, `LF-013`, `LF-014`, `LF-016`–`LF-018`). |
| **7.3 Shared SSE Fan-Out & Durable Replay** | Implemented | `runSubscription` hub serves 500 subscribers / 100 runs with `1` hub goroutine (`-99.8%` vs 1:1 polling), `0` idle DB polls when `RunEventBus` is healthy (`LF-019`), and `2` batched `RunRevisions` queries per 1.1s in fallback mode (`LF-003`, `LF-011`). `Last-Event-ID` & `?eventsAfter` replay missed run events deterministically (`LF-008`). |
| **7.4 Low-Allocation Frame Encoding** | Implemented | `clipRunText` zero-alloc fast path (`40.5x`), `liveRunCache` (bounded 512 entries), and `sseFrameBufPool` cut 20-subscriber allocations by `-90.0%` (`LF-004`). |
| **7.5 Bounded Background Sweeps** | Implemented | `TerminalWorkspaceCleanupRuns` uses composite index `idx_runs_status_cleaned` + `LIMIT` (`LF-005`: `526 -> 28` queries). |
| **7.6 Sandbox Decoupling** | Hardened (`agentflow-sandboxd`) | `RunEnvironmentLifecycle` + `lockRunEnv` (`LF-006`, `LF-009`) plus hardened `SandboxDaemon` / `agentflow-sandboxd` (`LF-021`, `LF-023`: mandatory TCP bearer token, `32MiB` request cap, live `Stdin` streaming, delegated conversation/preview/CLI-version/browser/git helpers) keep sandboxes alive across rolling worker restarts. Interactive PTY `TerminalPool` sessions require local sandboxes and fail fast in daemon mode. |
| **7.7 Testability & State Machine Determinism** | Implemented | Pure `decideNodeFailure` + property/fuzz testing (`32,092` execs) + full-package sequential `-race` suites (`./cmd/...`, `./internal/runtime`, `./internal/httpapi`, `./internal/repo`, `./internal/schedule`) (`LF-007`, `LF-024`). |
| **7.8 Thousands-Scale Capacity Envelope** | Verified at 1,000 runs on MySQL 8.0 | MySQL 8.0 multi-worker (`4` workers, `32` goroutines, `500` API subs): `1,000` concurrent runs updated in `4.338s` (`230.5 runs/s`, `p50=126.9ms`, `p95=217.5ms`, `p99=275.0ms`, `0` errors, `0` API polls) (`LF-020`). SQLite baseline: 100 runs `updateRun` in `32.7ms`; 500-subscriber hub fan-out in `51.5us` (`0 allocs/op`). |

## Scaling Envelope & Next Saturation Points

1. **MySQL Primary Write IOPS Past ~500 Concurrent Hot Nodes**: On single-primary MySQL 8.0 (`--innodb-flush-log-at-trx-commit=2`), 4 workers sustain ~`220–230 runs/s` across 1,000 concurrent runs (`p99=275.0ms`). Scaling to 5,000+ simultaneous active runs on a single primary will saturate MySQL `runs`/`run_telemetry` row locks and transaction log IOPS (next lever: horizontal DB sharding or async batched telemetry ingestion).
2. **Optional External Redis High Availability**: `RedisRunEventBus` defaults to safe 500ms `RunRevisions` polling whenever Redis is unconfigured or unreachable, so Redis Sentinel/Cluster is an operational HA choice rather than a correctness dependency.
