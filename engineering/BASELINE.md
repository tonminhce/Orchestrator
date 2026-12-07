# Baseline Measurements

Environment:
- Host OS: Windows; Container: `golang:1.26.11-bookworm` (`go version go1.26.11 linux/amd64`, CPU: `Intel(R) Core(TM) i5-14600K`)
- Commit: `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81` (`main`)
- Database: SQLite via `repo.OpenTest()`
- Command:
  ```powershell
  docker run --rm -v "${PWD}:/src" -v loopforge-gomod:/go/pkg/mod -v loopforge-gobuild:/root/.cache/go-build -w /src golang:1.26.11-bookworm go test -v -count=1 ./internal/engine -run "TestPhase1BaselineMeasurements" -bench "BenchmarkObservationContextWith500Tasks|BenchmarkUpdateRunZeroSubscribers" -benchtime=20x
  ```

## Observed Pre-Change Results (2026-12-07)

### LF-003: SSE Polling & Fan-out (20 subscribers across 10 runs)
- `peakGoroutineDelta`: `20` (1 `pollRun` goroutine per subscriber)
- `idleRunsReads` (over 1200ms): `40`
- `idleTotalReads` (over 1200ms): `40`
- `extUpdateChildReads` (1 external update on `sub-run-0` with 2 subscribers): `10`
- `localUpdate+750msChildReads` (1 `updateRun` on `sub-run-1` with 2 subscribers + 750ms window): `18`

### LF-011: Zero-Subscriber `updateRun`
- `totalReads`: `11` (`runsReads = 3`, `childReads = 8`)
- `BenchmarkUpdateRunZeroSubscribers-20`: `888,320 ns/op`, `169,690 B/op`, `2,337 allocs/op`

### LF-001: Cross-Run `stateMu` Serialization
- `run-b` `updateRun` while `run-a` pauses 100ms in `mutate`: `blocked = true`, `elapsedB = 102.377636ms`

### LF-010: `observationContext` with 500 Tasks in DB
- `BenchmarkObservationContextWith500Tasks-20`: `3,089,318 ns/op`, `1,463,992 B/op`, `25,287 allocs/op`

## Phase 2 Pre-Change Baseline (2026-12-07)

### LF-005: Terminal Workspace Cleanup & Preview Finalizer Sweep (500 cleaned + 1 uncleaned runs)
- `TestPhase2LF005BaselineMeasurements`: `totalSelectQueries = 526`, `elapsed = 48.190271ms`
- `BenchmarkReconcileTerminalWorkspaceCleanup500Cleaned-20`: `41,884,496 ns/op`, `15,379,504 B/op`, `155,056 allocs/op`

### LF-002: `PutRun` Write Amplification (10 nodes x 4KB output, 1 dirty node + 16 telemetry + 8 logs)
- `TestPhase2LF002BaselineMeasurements`: `totalStmts = 37` (`queries = 2`, `creates = 35`, `updates = 0`, `raws = 0`)
- `BenchmarkPutRunObservationFlush-20`: `5,060,809 ns/op`, `1,241,696 B/op`, `73,109 allocs/op`

### LF-004: SSE Frame Serialization & `clipRunText` (20 subscribers)
- `BenchmarkStreamRunFrameEncoding20Subscribers-20`: `1,954,240 ns/op`, `1,530,885 B/op`, `2,637 allocs/op`
- `BenchmarkClipRunTextShortStrings-20`: `421.6 ns/op`, `192 B/op`, `1 allocs/op`

## Phase 3 Pre-Change Baseline (2026-12-07)

### LF-013: `ResumeInterruptedRuns` Full-History N+1 Scan (300 historical runs, 0 live)
- `TestLF013ResumeInterruptedRunsQueryCount`: `totalSelectQueries = 602` (`2N + 2`)
- `BenchmarkResumeInterruptedRuns300Historical-20`: `17,674,905 ns/op`, `8,876,745 B/op`, `92,636 allocs/op`


