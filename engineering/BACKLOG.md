# Engineering Backlog

Canonical details live in [FINDINGS.md](./FINDINGS.md) and [findings.json](./findings.json). All 25 findings (**LF-001** through **LF-025**) are `RESOLVED`.

## Completed (Phase 1)
1. **LF-003 + LF-011** (P0/P1, `RESOLVED`): Replaced per-subscriber `pollRun` goroutines with a shared `runSubscription` hub + batched `RunRevisions` poller; gated `RunStreamView`/`RunState` on `hasSubscribers(id)`.
2. **LF-001** (P1, `RESOLVED`): Replaced global `Engine.stateMu` with per-run `keyedLocks` (`lockRunState`), releasing before SSE publishing.
3. **LF-010** (P0, `RESOLVED`): Replaced full `e.repo.Tasks()` scan in `observationContext` with indexed `TasksRepo.TaskByRunID`.

## Completed (Phase 2)
4. **LF-005** (P1, `RESOLVED`): Bounded `TerminalWorkspaceCleanupRuns` with `workspace_cleaned_at IS NULL` / admission filters and keyset/limit batching; removed duplicate calls in `sandboxSweep`.
5. **LF-002** (P1, `RESOLVED`): Reduced `PutRun`/`persistRun` DB write amplification (dirty-node tracking, batch inserts, skipped unchanged snapshot/node rewrites).
6. **LF-004** (P1, `RESOLVED`): Shared serialized SSE payload snapshots per run revision across subscribers; optimized `clipRunText` (zero-alloc ASCII fast path).

## Completed (Phase 3)
7. **LF-009** (P1, `RESOLVED`) & **LF-012** (P2, `RESOLVED`): Narrowed `runEnvMu` scope off I/O via per-run `lockRunEnv`; dropped synchronous `ReadRunStatus` in `observe`.
8. **LF-013** (P0, `RESOLVED`): Replaced full-history `Runs()` N+1 scan in `ResumeInterruptedRuns` with `RecoverableRuns`.
9. **LF-008** (P1, `RESOLVED`): Added `Last-Event-ID` / `?eventsAfter` replay and durable coalesced event delivery across SSE disconnects.
10. **LF-007** (P2, `RESOLVED`): Separated pure deterministic node outcome transition logic (`decideNodeFailure`) from persistence/side-effects with table & fuzz tests.

## Completed (Phase 4)
11. **LF-014** (P1, `RESOLVED`): Eliminated all remaining non-test `.Runs()` callers and workflow-bound `.Issues()` scans in HTTP handlers.
12. **LF-015** (P1, `RESOLVED`): Replaced flat `obsPending` slice with per-run map, run-scoped flushes (`flushRunObservations`), and bounded parallel `flushAllObservations`.
13. **LF-006** (P2, `RESOLVED`): Extracted `RunEnvironmentLifecycle` boundary from `Engine` and removed global `runEnvMu` from `acquireConversationEnvironment`.

## Completed (Phase 5)
14. **LF-016** (P1, `RESOLVED`): Replaced single-issue/single-run `Tasks()` scans in `settleDeletedRunTasks`, `IssueHasTaskForWorkflow`, `RequirementSnapshot`, and `settleIssueTasks` with indexed `TasksByIssueID` & `TasksByRunID`.
15. **LF-017** (P1, `RESOLVED`): Replaced full-payload `Tasks()`/`Issues()` hydration in `syncTasks()` & `syncIssuesToLatestTask` with column-projected `TaskSyncViews` & `IssueSyncViewsByIDs`.
16. **LF-018** (P1, `RESOLVED`): Replaced remaining HTTP & project-scoped schedule `Issues()` scans with indexed `IssueProjectIDs`, `IssueReferenceViews`, `IssuesByProject`, `IssueIDsByClarificationStatus`, `HasOpenIssueUsingWorkflow`, and `ListIssues`.

## Completed (Phase 6)
17. **LF-019** (P1, `RESOLVED`): Added cross-instance `RunEventBus` (`MemoryRunEventBus` & stdlib RESP2 `RedisRunEventBus`) for zero-poll SSE push with automatic 500ms fallback and reconnect catch-up.
18. **LF-020** (P1, `RESOLVED`): Built & executed 1,000-run multi-worker MySQL 8.0 capacity test & benchmark (`make bench-mysql`).
19. **LF-021** (P2, `RESOLVED`): Extracted out-of-process `agentflow-sandboxd` daemon behind `runtime.Manager` and `RunEnvironmentLifecycle` for rolling worker restarts.

## Completed (Phase 7)
20. **LF-022** (P1, `RESOLVED`): Replaced synchronous `PublishRunUpdate` network I/O with an asynchronous bounded (`8192`) coalesced queue and context-aware `tls.Dialer.DialContext`.
21. **LF-023** (P1, `RESOLVED`): Enforced TCP bearer authentication on `agentflow-sandboxd`, added `32MiB` request caps and full-duplex `Stdin` streaming, delegated conversation/preview/CLI-version/browser/git helpers to `*daemonSandbox`, and failed fast in `TerminalPool`.
22. **LF-024** (P1, `RESOLVED`): Fixed `dialExecPort` stderr race, `clarify_jobs_test` `flushRecorder` race, and macOS `/tmp` socket / `/private/var` symlink / `GIT_TERMINAL_PROMPT=0` blockers; verified full-package `-race` suites.
23. **LF-025** (P2, `RESOLVED`): Documented `AGENTFLOW_SSE_REDIS_URL` and `agentflow-sandboxd` in [docs/deployment.md](../docs/deployment.md) and synchronized audit-accurate Phase 7 engineering records.
