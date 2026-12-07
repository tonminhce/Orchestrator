# Project State

- **Repository Base Commit**: `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81`
- **Branch**: `main` (pushed continuously to `origin/main` per user request)
- **Completed Milestones (All `APPROVED` & Pushed)**:
  - M0: Codebase discovery & persistent engineering workspace (`engineering/`)
  - Phase 1 (`3a5ad4b6`): **LF-001** (per-run `stateLocks`), **LF-003** (shared SSE hub), **LF-010** (indexed `TaskByRunID`), **LF-011** (zero-subscriber gate)
  - Phase 2 (`b8ab0bb3`, `15ec2c83`, `7be78256`): **LF-005** (bounded cleanup/preview queries), **LF-002** (`PutRun` minimal diff/dirty nodes/batched telemetry+logs), **LF-004** (shared `liveRunCache`, `sync.Pool` framing, `clipRunText` fast path)
  - Phase 3A (`7068a9f9`): **LF-009** (per-run `lockRunEnv` in `acquireRunEnvironment`)
  - Phase 3B (`9e183027`, `961b1941`, `cd95ea13`, `f06a66ed`): **LF-013** (`RecoverableRuns`), **LF-012** (0 DB reads in `observe`), **LF-008** (`Last-Event-ID`/`?eventsAfter` SSE replay), **LF-007** (`decideNodeFailure` state machine + `FuzzDecideNodeFailure`)
  - Phase 4 (`9ba9d43d`, `ada83dd4`, `1b439717`, + 4D): **LF-014** (HTTP `ActiveWorkflowRunCount`/`ActiveWorkflowRunIDsForRepository`/`OpenIssueIDsByWorkflow`), **LF-015** (per-run `obsPending` map & `flushRunObservations`), **LF-006** (`RunEnvironmentLifecycle` + conversation `lockRunEnv`), Direction 7.8 capacity benchmarks (`capacity_benchmark_test.go`)
- **Finding Registry**: All 15 findings (**LF-001** through **LF-015**) marked `RESOLVED`.
- **Test & Benchmark Environment**:
  - Containerized Go toolchain: `loopforge-test:go1.26.11` (`golang:1.26.11-bookworm` + `bubblewrap`, `--privileged`) with cache volumes `loopforge-gomod`, `loopforge-gobuild`.
  - Frontend bundle `web/native-chat` built locally (gitignored) for `internal/httpapi` embedding.
- **Known Environment Constraints**:
  - 3 `public_catalog_test.go` tests fail only on Windows CRLF checkout of `migrations/seed/001_public_catalog.sql`.
  - `TestEnsureRunBrowserRestoresReclaimedWorkspaceWithStaleRun` requires a Chromium binary.
  - Under parallel `-race` load (`547.573s`), `TestDownstreamPromptRendersArtifactBody/inline` hit its `20s` subtest deadline (`20.53s`), passing standalone `-race` in `18.76s` (`28.154s` total).
- **Next Horizon**: Items in `NEXT_ACTION.md` involve infrastructure changes (multi-instance Redis/NATS SSE pub-sub, out-of-process sandbox daemon, or dedicated MySQL load harness) and require explicit user approval before implementation.
