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
