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
