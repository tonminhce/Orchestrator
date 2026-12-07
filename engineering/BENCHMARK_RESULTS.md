# Benchmark Results

Before/after comparisons under identical Docker `golang:1.26.11-bookworm` (`linux/amd64`, `Intel(R) Core(TM) i5-14600K`) environment with SQLite (`repo.OpenTest()`).

## Phase 1: LF-001, LF-003, LF-010, LF-011

### 1. SSE Subscription Hub & Zero-Subscriber Gate (`TestPhase1BaselineMeasurements`)
Scenario: 20 subscribers across 10 runs, 1.2s idle window, 1 external revision update on a 2-subscriber run, 1 local `updateRun` + 750ms window, and 0-subscriber `updateRun`.

| Metric | Baseline (Pre-Change) | Phase 1 (Post-Change) | Improvement |
| --- | --- | --- | --- |
| Goroutines spawned (20 subs / 10 runs) | `20` | `1` | **-95.0%** (`O(N)` -> `O(1)`) |
| Idle DB `runs` reads (1.2s) | `40` | `2` | **-95.0%** |
| External update child reads (2 subs) | `10` | `5` | **-50.0%** (1 `RunStreamView`) |
| Local `updateRun` + 750ms child reads | `18` | `8` | **-55.6%** (no stale poll refetch) |
| Zero-subscriber `updateRun` total DB reads | `11` (`3` runs, `8` child) | `5` (`2` runs, `3` child) | **-54.5%** |
| `BenchmarkUpdateRunZeroSubscribers-20` (ns/op) | `888,320 ns/op` | `619,607 ns/op` | **-30.2%** |
| `BenchmarkUpdateRunZeroSubscribers-20` (B/op) | `169,690 B/op` | `108,356 B/op` | **-36.1%** |
| `BenchmarkUpdateRunZeroSubscribers-20` (allocs/op) | `2,337 allocs/op` | `1,735 allocs/op` | **-25.8%** |

### 2. Per-Run State Locking (`LF-001`)
Scenario: `run-b` executes `updateRun` while `run-a` holds its lock inside `mutate` for `100ms`.

| Metric | Baseline (`stateMu`) | Phase 1 (`stateLocks`) |
| --- | --- | --- |
| `run-b` blocked by `run-a` | `true` (`102.378ms`) | `false` (`12.220ms`) |

### 3. Indexed Task Lookup (`LF-010`)
Scenario: `Engine.observationContext` with 500 historical tasks in `tasks` table.

| Metric | Baseline (`Tasks()`) | Phase 1 (`TaskByRunID`) | Improvement |
| --- | --- | --- | --- |
| `BenchmarkObservationContextWith500Tasks-20` (ns/op) | `3,089,318 ns/op` | `101,135 ns/op` | **30.5x faster (-96.7%)** |
| `BenchmarkObservationContextWith500Tasks-20` (B/op) | `1,463,992 B/op` | `21,332 B/op` | **68.6x less (-98.5%)** |
| `BenchmarkObservationContextWith500Tasks-20` (allocs/op) | `25,287 allocs/op` | `280 allocs/op` | **90.3x fewer (-98.9%)** |

---

## Phase 2: LF-005, LF-002, LF-004

### 1. Bounded Terminal Workspace Cleanup & Preview Recovery (`LF-005`)
Scenario: 500 already-cleaned historical `succeeded` runs + 1 uncleaned `succeeded` run.

| Metric | Baseline (Pre-Change) | Phase 2 (Post-Change) | Improvement |
| --- | --- | --- | --- |
| `TestPhase2LF005BaselineMeasurements` SELECT queries | `526` | `28` | **-94.7%** ($O(1)$ vs history size) |
| `BenchmarkReconcileTerminalWorkspaceCleanup500Cleaned-20` (ns/op) | `41,884,496 ns/op` | `34,021,729 ns/op` | **-18.8%** |
| `BenchmarkReconcileTerminalWorkspaceCleanup500Cleaned-20` (B/op) | `15,379,504 B/op` | `95,710 B/op` | **160.7x less (-99.4%)** |
| `BenchmarkReconcileTerminalWorkspaceCleanup500Cleaned-20` (allocs/op) | `155,056 allocs/op` | `879 allocs/op` | **176.4x fewer (-99.4%)** |

### 2. Reduced `PutRun` DB Write Amplification (`LF-002`)
Scenario: Run with 10 nodes (4KB output each), ~18KB workflow snapshot, 1 artifact; observation flush updating 1 node + appending 16 telemetry events + 8 log records.

| Metric | Baseline (Pre-Change) | Phase 2 (Post-Change) | Improvement |
| --- | --- | --- | --- |
| SQL statements per `PutRun` | `37` (`35` creates) | `7` (`3` creates, `1` update) | **-81.1%** |
| `BenchmarkPutRunObservationFlush-20` (ns/op) | `5,060,809 ns/op` | `916,519 ns/op` | **5.5x faster (-81.9%)** |
| `BenchmarkPutRunObservationFlush-20` (B/op) | `1,241,696 B/op` | `376,105 B/op` | **3.3x less (-69.7%)** |
| `BenchmarkPutRunObservationFlush-20` (allocs/op) | `73,109 allocs/op` | `5,470 allocs/op` | **13.4x fewer (-92.5%)** |

### 3. SSE Streaming Serialization & `clipRunText` (`LF-004`)
Scenario: Encoding 1 SSE frame across 20 subscribers (8 nodes, 20 telemetry events, 20 log records) and short-string `clipRunText`.

| Metric | Baseline (Pre-Change) | Phase 2 (Post-Change) | Improvement |
| --- | --- | --- | --- |
| `BenchmarkStreamRunFrameEncoding20Subscribers-20` (ns/op) | `1,954,240 ns/op` | `1,213,558 ns/op` | **-37.9%** |
| `BenchmarkStreamRunFrameEncoding20Subscribers-20` (B/op) | `1,530,885 B/op` | `726,976 B/op` | **-52.5%** |
| `BenchmarkStreamRunFrameEncoding20Subscribers-20` (allocs/op) | `2,637 allocs/op` | `264 allocs/op` | **10.0x fewer (-90.0%)** |
| `BenchmarkClipRunTextShortStrings-20` (ns/op) | `421.6 ns/op` | `10.42 ns/op` | **40.5x faster (-97.5%)** |
| `BenchmarkClipRunTextShortStrings-20` (B/op / allocs) | `192 B/op` / `1 alloc` | `0 B/op` / `0 allocs` | **100% eliminated** |

---

## Phase 3: LF-013

### 1. Eliminated N+1 Full-History Scan in `ResumeInterruptedRuns` (`LF-013`)
Scenario: `ResumeInterruptedRuns()` with 300 settled historical runs (each with 2 nodes + 1 artifact) and 0 live runs.

| Metric | Baseline (`Runs()`) | Phase 3 (`RecoverableRuns()`) | Improvement |
| --- | --- | --- | --- |
| `TestLF013ResumeInterruptedRunsQueryCount` SQL queries | `602` (`2N + 2`) | `2` | **301x fewer (-99.7%)** |
| `BenchmarkResumeInterruptedRuns300Historical-20` (ns/op) | `17,674,905 ns/op` | `177,732 ns/op` | **99.4x faster (-99.0%)** |
| `BenchmarkResumeInterruptedRuns300Historical-20` (B/op) | `8,876,745 B/op` | `22,212 B/op` | **399.6x less (-99.7%)** |
| `BenchmarkResumeInterruptedRuns300Historical-20` (allocs/op) | `92,636 allocs/op` | `164 allocs/op` | **564.9x fewer (-99.8%)** |

---

## Phase 4: LF-015 & Synthetic Capacity

### 1. Per-Run Observation Queue (`LF-015`)
Scenario: 200 active runs x 20 observations/run (4,000 events total) enqueued and drained via `takePendingObservations`.

| Benchmark | ns/op | B/op | allocs/op | Complexity |
| --- | --- | --- | --- | --- |
| `BenchmarkTakePendingObservations200Runs-20` | `2,622,180 ns/op` | `12,902,561 B/op` | `1,201 allocs/op` | `O(1)` per run drain (replaced `O(R^2)` slice compact) |

### 2. Direction 7.8 Synthetic Capacity Suite (`internal/engine/capacity_benchmark_test.go`)
Scenario: 100 active runs and 500 concurrent SSE subscribers (5 subscribers/run) on single-connection in-memory SQLite (`repo.OpenTest()`).

| Measurement | Observed Value | Notes |
| --- | --- | --- |
| `TestCapacitySharedSSEHub500Subscribers` goroutine delta | `1` goroutine | Constant `O(1)` vs `500` goroutines pre-Phase 1 |
| `TestCapacitySharedSSEHub500Subscribers` idle `1.1s` DB reads | `2` `runs` reads, `0` child reads | Batched `RunRevisions` across 100 runs / 500 subscribers |
| `TestCapacitySharedSSEHub500Subscribers` 5-sub broadcast | `9.78ms` | End-to-end SQLite commit + delivery to 5 subscribers |
| `BenchmarkCapacityConcurrentRuns100-20` | `32,710,779 ns/op` | `8,132,859 B/op`, `85,129 allocs/op` (~`327us` per `updateRun` on serialized SQLite) |
| `BenchmarkCapacityObservationPipeline100Runs-20` | `65,982,449 ns/op` | `16,261,973 B/op`, `171,864 allocs/op` (100 runs x 5 observations flushed via `flushAllObservations`) |
| `BenchmarkCapacitySharedSSEHub500Subscribers-20` | `51,544 ns/op` | `20 B/op`, `0 allocs/op` (100 runs x 500 subscriber channel fan-out) |

---

## Phase 5: LF-016, LF-017, LF-018

Environment for Phase 5 benchmarks: macOS (`darwin/arm64`, `Apple M4`, Go `1.26.11`) with SQLite (`repo.OpenTest()`).

### 1. Column-Projected `syncTasks()` & `syncIssuesToLatestTask()` (`LF-017`)
Scenario: 300 issues (each with ~16KB description, clarification history, and audit operation payload) and 600 settled tasks across 600 runs.

| Measurement | Observed Value | Notes |
| --- | --- | --- |
| `BenchmarkSyncTasks300Issues600Tasks-10` | `18,589,269 ns/op` | `2,414,386 B/op`, `29,735 allocs/op` |
| Steady-state full-payload `SELECT`s (`tasks`/`issues`) | `0` | Verified via GORM query callback (`TaskSyncViews` + `IssueSyncViewsByIDs`) |
| Steady-state `issues` `UPDATE`s | `0` | Unchanged issues skipped without `PatchIssue` |

### 2. Indexed Task & Issue Query Pushdown (`LF-016`, `LF-018`)
- `TestPhase5LF016TasksByIssueAndRunID` & `TestPhase5LF016SettleDeletedRunTasksUsesIndexedLookup`: `0` unfiltered `tasks` table scans across 300 seeded tasks.
- `TestPhase5LF018RestrictedRunsAndTasksUseIssueProjectIDs`, `TestPhase5LF018WorkbenchIssueReferences`, & `TestPhase5LF018ListIssuesSQLPushdownAndVisibility`: `0` unfiltered `issues` scans and `0` full-payload reads on restricted runs/tasks/references paths.

---

## Phase 6: LF-019, LF-020, LF-021

Environment: macOS (`darwin/arm64`, `Apple M4`, Go `1.26.11`), Docker `mysql:8.0` (`--max-connections=500 --innodb-flush-log-at-trx-commit=2`) for MySQL benchmarks.

### 1. Cross-Instance Zero-Poll SSE Push (`LF-019`)
| Measurement | Observed Value | Notes |
| --- | --- | --- |
| `TestPhase6LF019MemoryEventBusZeroPollCrossInstancePush` | `19.67ms` push latency | `0` idle DB `runs` poll reads over 1.2s; seamless 500ms fallback + `onReconnect` catch-up |
| `TestPhase6LF019RedisRESP2EventBusAndReconnect` | `19.33ms` push latency | Stdlib RESP2 TCP pub-sub (`AUTH` + `SUBSCRIBE` + `PUBLISH`), `0` idle DB polls, auto-reconnect verified |

### 2. MySQL 8.0 Multi-Worker 1,000 Concurrent Runs (`LF-020`)
Scenario: 4 worker `Engine` instances (32 concurrent goroutines, 24 max open conns/store) + 1 API `Engine` (`executeRuns=false`, 500 SSE subscribers across 100 runs via `RunEventBus`), driving **1,000 active runs** simultaneously.

| Measurement | Observed Value | Notes |
| --- | --- | --- |
| `TestMySQLCapacity1000ConcurrentRunsMultiWorker` (`-race`) | `4.338s` (`230.5 runs/s`) | 1,000 runs x (3 telemetry observations + `updateRun`), `0` errors, `0` API `RunRevisions` polls |
| Commit latency percentiles (`updateRunAtErr`) | `p50=126.9ms`, `p95=217.5ms`, `p99=275.0ms` | Under `-race` with 500 live SSE subscribers |
| `BenchmarkMySQLCapacity1000RunsConcurrentUpdate-10` | `4,532,803,319 ns/op` (`220.6 runs/s`) | `126,924,885 B/op`, `2,179,918 allocs/op` across 1,000 concurrent runs/iter (`3x`) |

### 3. Out-of-Process Sandbox Daemon (`LF-021`)
- `TestSandboxDaemonUnixSocketExecStreamingAuthAndCancel`: `0.25s` (`-race`), bearer auth enforcement, `Stdin` + live NDJSON telemetry/output streaming, prompt `ctx` cancellation, and `DestroyRun` cleanup.
- `TestPhase6LF021WorkerRollingRestartReattachesActiveSandboxDaemon`: `0.65s` (`-race`), worker 1 detaches without destroying workspace, worker 2 reattaches warm daemon session with refreshed credentials and preserved files.

---

## Phase 7: LF-022, LF-023, LF-024, LF-025

Environment: macOS (`darwin/arm64`, `Apple M4`, Go `1.26.11`, `GOCACHE=/tmp/agentflow-gocache`).

### 1. Non-Blocking Coalesced Redis Event Bus (`LF-022`)
- `TestPhase7LF022RedisPublishNeverBlocksUpdateRunOnStalledBroker` (`-race`): 20 `PublishRunUpdate` calls against a stalled TCP broker reading zero bytes completed in `77.673125ms`, confirming `updateRun` never blocks behind Redis backpressure.

### 2. Sandbox Daemon Hardening & Streaming (`LF-023`)
- `TestSandboxDaemon*` (`-race`): `1.452s` total, covering `ValidateSandboxDaemonListen` mandatory TCP bearer token enforcement vs Unix socket allowlist, live bidirectional `io.Pipe()` `Stdin` streaming, and `*daemonSandbox` delegation for conversation, preview, CLI-version, browser, and Git helpers plus fail-fast `TerminalPool`.

### 3. Full-Package Sequential `-race` Verification (`LF-024`)
- `./cmd/...`: PASS (`cmd/agentflow` `11.526s`, `cmd/agentflow-runner` `1.025s`, `cmd/loopforge-account` `3.684s`; 0 skips).
- `./internal/runtime`: PASS (`105.144s`; 0 skips) after fixing `dialExecPort` stderr race (`browser_devserver.go`), macOS `/private/var` symlink check (`runtime_test.go`), and `GIT_TERMINAL_PROMPT=0` (`mcp_call_test.go`).
- `./internal/httpapi` (excluding `TestBrowserStreamPushesFramesAndRunsCommands`): PASS (`824.765s`) after fixing concurrent `flushRecorder` race (`clarify_jobs_test.go`).
- `TestBrowserStreamPushesFramesAndRunsCommands` (`./internal/httpapi`, standalone `-race` with local Chromium): PASS (`56.57s`, pkg `58.248s`).



