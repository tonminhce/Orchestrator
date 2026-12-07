# Next Action

1. Add Phase 2 baseline tests/benchmarks (`internal/engine/phase2_baseline_test.go`, `internal/repo/phase2_baseline_test.go`, `internal/httpapi/phase2_baseline_test.go`) and record baselines in `engineering/BASELINE.md`.
2. Implement, verify, commit, and push Phase 2 findings incrementally:
   - **LF-005**: Bounded/indexed `TerminalWorkspaceCleanupRuns`, `SucceededRunsAwaitingPreviewFinalizer`, `CleanedRunsNeedingRunnerCleanupRetry`, `DependencyCacheRunIDs`.
   - **LF-002**: Minimal-diff `runs` updates, dirty-node diffing, conditional `MAX(seq)`, and batch `run_telemetry`/`run_logs` inserts in `RunsRepo.persistRun`.
   - **LF-004**: `clipRunText` fast-path, `liveRunCache` per `(runID, revision)`, typed `runStreamFramePayload`, and `sync.Pool` framing buffer in `httpapi/stream.go`.
3. Update `engineering/` docs after each milestone and proceed to Phase 3 (LF-008, LF-009, LF-012, LF-006, LF-007).
