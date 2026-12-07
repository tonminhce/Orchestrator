# Project State

- **Repository Base Commit**: `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81`
- **Branch**: `main` (pushed continuously per user request)
- **Active Milestone**: Phase 4 — LF-014 (HTTP `Runs()` N+1 callers), LF-006 (sandbox lifecycle decoupling), Direction 7.8 (high-concurrency synthetic capacity benchmark)
- **Completed Milestones**:
  - M0: Codebase discovery & persistent engineering workspace (`engineering/`)
  - Phase 1 (`3a5ad4b6`): LF-001, LF-003, LF-010, LF-011 (`RESOLVED`, `APPROVED`)
  - Phase 2 (`b8ab0bb3`, `15ec2c83`, `7be78256`): LF-005, LF-002, LF-004 (`RESOLVED`, `APPROVED`)
  - Phase 3A (`7068a9f9`): LF-009 (`RESOLVED`, `APPROVED`)
  - Phase 3B (`9e183027`, `961b1941`, `cd95ea13`, + LF-007): LF-013, LF-012, LF-008, LF-007 (`RESOLVED`, `APPROVED`)
- **Test & Benchmark Environment**:
  - Containerized Go toolchain: `loopforge-test:go1.26.11` (`golang:1.26.11-bookworm` + `bubblewrap`, `--privileged`) with cache volumes `loopforge-gomod`, `loopforge-gobuild`.
  - Frontend bundle `web/native-chat` built locally (gitignored) for `internal/httpapi` embedding.
- **Known Blockers**: None (3 `public_catalog_test.go` tests fail on Windows CRLF checkout of `001_public_catalog.sql`; 1 engine test requires Chromium binary).
- **Outstanding Correctness Risks**: None for Phases 1-3B.
- **Test Status**: Phases 1-3B `-race` suites, `FuzzDecideNodeFailure` (`32,092` execs), and `go vet` green.
- **Benchmark Status**: Phases 1-3B before/after results recorded in `BASELINE.md` and `BENCHMARK_RESULTS.md`.
- **Next Highest-Priority Task**: Eliminate remaining HTTP `Runs()` full-history N+1 callers (LF-014), evaluate LF-006 incremental decoupling, and run Direction 7.8 high-concurrency synthetic capacity validation + final regression pass.
