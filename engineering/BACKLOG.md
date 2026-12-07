# Engineering Backlog

Canonical details live in [FINDINGS.md](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/engineering/FINDINGS.md) and [findings.json](file:///c:/Users/tonminh123/Documents/GitHub/Orchestrator/engineering/findings.json).

## Active (Phase 1)
1. **LF-003 + LF-011** (P0/P1): Replace per-subscriber `pollRun` goroutines with a shared `runSubscription` hub + batched `RunRevisions` poller; gate `RunStreamView`/`RunState` on `hasSubscribers(id)`.
2. **LF-001** (P1): Replace global `Engine.stateMu` with per-run `keyedLocks` (`lockRunState`), releasing before SSE publishing.
3. **LF-010** (P0): Replace full `e.repo.Tasks()` scan in `observationContext` with indexed `TasksRepo.TaskByRunID`.

## Next Up (Phase 2)
4. **LF-005** (P1): Bound `TerminalWorkspaceCleanupRuns` with `workspace_cleaned_at IS NULL` / admission filters and keyset/limit batching; avoid duplicate calls in `sandboxSweep`.
5. **LF-002** (P1): Reduce `PutRun`/`persistRun` DB write amplification (dirty-node tracking, batch inserts, skip unchanged snapshot/node rewrites).
6. **LF-004** (P1): Share serialized SSE payload snapshots per run revision across subscribers; optimize `clipRunText` (avoid unconditional `[]rune` allocation).
7. **LF-009** (P1) & **LF-012** (P2): Narrow `runEnvMu` scope off I/O; drop synchronous `ReadRunStatus` in `observe`.

## Planned (Phase 3+)
8. **LF-008** (P1): Support `Last-Event-ID` replay and durable event delivery across SSE disconnects.
9. **LF-006** (P2) & **LF-007** (P2): Extract sandbox lifecycle interface from `Engine`; separate pure node outcome transition logic from persistence/side-effects.
