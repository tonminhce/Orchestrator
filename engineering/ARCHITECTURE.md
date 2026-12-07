# Architecture Notes

- **Module**: `agentflow` (Go 1.26.11)
- **Persistence**: GORM (`MySQL` in prod, `SQLite` via `repo.OpenTest()` in tests). Strict domain Repo ownership under `internal/repo`.
- **Execution Engine**: `Engine` (`internal/engine`) manages run scheduling (`executeRun`), lease ownership (`TryAcquireRunLease` / `RenewRunLease` with `Generation` fencing), observation buffering (`obsPending`), SSE subscription fan-out (`subs`), and local/remote sandbox lifecycle (`runEnvs`, `sandboxes`, `checkpointTransfers`).
- **Key Invariants to Preserve**:
  - Generation fencing & lease ownership checks before mutating run/node state.
  - Lock ordering: `lockRunState(runID)` -> `runEnvMu` / `obsMu`; `subMu` is always a leaf lock.
  - `AGENTS.md` domain boundaries in `internal/repo` and `internal/httpapi`.
