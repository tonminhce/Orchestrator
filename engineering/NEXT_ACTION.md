# Next Action

1. Resolve **LF-014** (replace `Runs()` in `internal/httpapi/assistant_approval.go`, `catalog.go`, `schedule.go` with targeted/summary queries).
2. Evaluate **LF-006** (`runEnvironment` / sandbox lifecycle boundary in `internal/engine`) and add a clean interface/manager seam where justified.
3. Run Direction 7.8 synthetic high-concurrency orchestration benchmarks (100 -> 1,000+ concurrent simulated runs/subscribers) and record capacity findings in `BENCHMARK_RESULTS.md` and `ARCHITECTURE.md`.
4. Run final milestone regression suite across all packages.
