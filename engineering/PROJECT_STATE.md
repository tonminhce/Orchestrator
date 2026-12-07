# Project State

- **Repository Base Commit**: `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81`
- **Branch**: `main` (pushed continuously per user request)
- **Active Milestone**: Phase 2 — LF-005 (Bounded Workspace Cleanup), LF-002 (DB Write Amplification), LF-004 (SSE Streaming Serialization)
- **Completed Milestones**:
  - M0: Codebase discovery & persistent engineering workspace (`engineering/`)
  - Phase 1: LF-001, LF-003, LF-010, LF-011 (`RESOLVED`, `APPROVED`)
- **Test & Benchmark Environment**:
  - Containerized Go toolchain: `loopforge-test:go1.26.11` (`golang:1.26.11-bookworm` + `bubblewrap`) with `--privileged` for Linux `bwrap` userns tests and cache volumes `loopforge-gomod`, `loopforge-gobuild`.
  - Frontend bundle `web/native-chat` built locally (gitignored) for `internal/httpapi` embedding.
- **Known Blockers**: None (3 `public_catalog_test.go` tests fail on Windows CRLF checkout of `001_public_catalog.sql`; 1 engine test requires Chromium binary).
- **Outstanding Correctness Risks**: None for Phase 1; Phase 2 will preserve all `PutRun` error-wrapping contracts and SSE wire format.
- **Test Status**: Phase 1 `-race` suites green (`internal/repo` 238.259s, `internal/engine` 445.280s, `internal/httpapi` stream/room 31.125s).
- **Benchmark Status**: Phase 1 baselines & post-change results recorded in `BASELINE.md` and `BENCHMARK_RESULTS.md`.
- **Next Highest-Priority Task**: Capture Phase 2 baselines (`LF-005`, `LF-002`, `LF-004`), then implement, test, benchmark, commit, and push each fix incrementally.
