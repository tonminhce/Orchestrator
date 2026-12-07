# Engineering Roadmap

- **M0 (In Progress)**: Repository discovery, baseline capture, persistent engineering workspace (`engineering/`).
- **Phase 1 (M1 + LF-001 + LF-010 + LF-011)**:
  - Shared SSE subscription hub (`pollSubscriptions` + `RunRevisions`), zero-subscriber skip (`hasSubscribers`)
  - Per-run state locking (`stateLocks` via `keyedLocks`)
  - Indexed `TasksRepo.TaskByRunID` in `observationContext`
- **Phase 2 (M2 + M3 + M5)**:
  - LF-005: Bounded/indexed terminal workspace cleanup & preview recovery
  - LF-002: Dirty-node & minimal-diff persistence in `RunsRepo.persistRun`
  - LF-004: Shared encoded SSE snapshots & reduced allocations in `httpapi/stream.go`
  - LF-009 & LF-012: Narrow `runEnvMu` I/O scope, remove redundant `observe` DB read
- **Phase 3 (M6 + M7 + M8)**:
  - LF-008: `Last-Event-ID` & durable event replay
  - LF-006 & LF-007: Execution environment boundary & pure node outcome state machine
- **Phase 4+ (M9–M14)**:
  - Worker pools, backpressure, distributed scheduling, warm sandbox pools, 1k–10k synthetic concurrency validation, additional discoveries.
