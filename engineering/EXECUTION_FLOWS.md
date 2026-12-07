# Critical Execution Flows

## 1. Workflow State Update (`internal/engine/run_state.go`)
1. `updateRun` / `updateRunErr` / `updateRunSettling` -> `updateRunAtErr` -> `updateRunAfterCheck(id, allowExpiredLease, check, mutate)`.
2. Acquires run-state lock (`stateMu` pre-LF-001 -> `lockRunState(id)` post-LF-001).
3. Reads `e.repo.RunProgress(id)` (header + `run_nodes` + `run_events` + `run_artifacts` metadata).
4. Checks live lease ownership (`ownsRun`).
5. Optional `check(r)` fast-path (e.g. `pauseAt` settling via `SettleRunPauseAtGate`); publishes if updated.
6. Drains buffered observations via `e.takePendingObservations(id)` and applies them via `applyObservation`.
7. Runs `mutate(&r)`, persists via `e.repo.PutRun(r)` (increments `Revision`, opens DB transaction, `SELECT ... FOR UPDATE`, `SELECT MAX(seq)`, upserts `runs` + all `run_nodes` + new `run_events`/`run_telemetry`/`run_logs`/`run_artifacts`).
8. Reads `RunStreamView(id)` and calls `publishRun(current)` to fan out to subscribers.

## 2. SSE Subscription & Streaming (`internal/httpapi/stream.go`, `internal/engine/run_state.go`)
1. Client connects to `GET /api/runs/:id/stream` -> `streamHandlers.streamRun`.
2. Calls `h.engine.Subscribe(runID)` -> loads `RunStreamView(runID)` (header + truncated `run_nodes` + artifact meta + timing events + latest 80 `run_logs` + latest 80 `run_telemetry`).
3. Pre-LF-003: Each `Subscribe` spawns an independent `pollRun` goroutine ticking every 500ms (`RunRevision(runID)` -> `RunStreamView(runID)` -> `publishRun`).
   Post-LF-003: Shared `runSubscription` hub with a single `pollSubscriptions` goroutine batching all watched IDs via `RunRevisions(ids)` and tracking `lastRevision`.
4. `streamRun` loops over `updates` channel: computes `telemetryDelta` / `logDelta`, calls `publicLiveRun(run)`, `json.Marshal`, writes SSE frame `id: <Revision>\nevent: run\ndata: <json>\n\n`, flushes.

## 3. Observation Ingestion (`internal/engine/run_events.go`, `internal/engine/engine_observe.go`)
1. Executor/OTLP/Envelope calls `observe(runID, nodeID, event)`.
2. Pre-LF-012: Calls `e.repo.ReadRunStatus` synchronously, then `enqueueObservation` under `obsMu`.
3. `observationFlushLoop` wakes every 50ms or at 32 queued items (`observationFlushKickSize`), calls `flushAllObservations()` -> `updateRun(runID, nil)`.
4. `applyObservation` calls `observationContext`, which pre-LF-010 called `e.repo.Tasks()` (full table scan + sort) to find `task.RunID == run.ID`.

## 4. Maintenance Sweep (`internal/engine/workspace_cleanup.go`)
1. `sandboxSweep` ticks every 20s: sweeps `checkpointTransfers`, recovers built previews (`recoverBuiltPreviewArchives`), recovers missing preview finalizers (`recoverMissingPreviewFinalizers`), calls `preview.Reconcile()`, calls `reconcileTerminalWorkspaceCleanup()`, calls `reclaimSandboxes()`.
2. Pre-LF-005: `TerminalWorkspaceCleanupRuns()` queries all `succeeded`/`cancelled` runs without filtering `workspace_cleaned_at IS NULL` or bounding batch size, and is invoked twice per tick.

## 5. Engine Lock Hierarchy
- `lockRunState(runID)` (formerly `stateMu`) -> `runEnvMu` (held in `discardIdleRunContainer`)
- `lockRunState(runID)` -> `obsMu` (held in `updateRunAfterCheck`)
- `subMu`: Leaf lock only (never acquire DB/runState/runEnv locks while holding `subMu`).
- `execLocks`: Per-key locks (`node\x00...`, `agent\x00...`, `pool\x00...`).
