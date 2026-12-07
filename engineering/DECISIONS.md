# Engineering Decisions

- **D-001 (2026-12-07)**: Use Docker `golang:1.26.11-bookworm` with named cache volumes (`loopforge-gomod`, `loopforge-gobuild`) for all Go builds, `go vet`, `go test -race`, and `go test -bench`, because Go is not installed natively on the Windows host.
- **D-002 (2026-12-07)**: Reuse `keyedLocks` (already proven in `internal/engine/parallel_exec.go` with ref-counted cleanup) for `Engine.stateLocks` (LF-001) instead of adding a new map/sharded-mutex abstraction.
- **D-003 (2026-12-07)**: Consolidate `Engine.Subscribe` onto a single `pollSubscriptions` goroutine using the existing `RunsRepo.RunRevisions` batch query and per-run `lastRevision` tracking (LF-003), and gate post-write `RunStreamView`/`RunState` on `hasSubscribers` (LF-011).
- **D-004 (2026-12-07)**: Place `TaskByRunID` strictly on `TasksRepo` (`internal/repo/tasks.go`) per `AGENTS.md` (LF-010).
