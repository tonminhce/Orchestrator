# Project State

- **Repository Base Commit**: `ae9f225fb6bd1a1e60010cb2507c75c0165e1f81`
- **Branch**: `main` (pushed continuously per user request)
- **Active Milestone**: Phase 3B — LF-012 (`observe` sync DB read), LF-008 (SSE `Last-Event-ID` & durable replay), LF-006/LF-007 (architecture decoupling), Direction 7.8 (capacity validation)
- **Completed Milestones**:
  - M0: Codebase discovery & persistent engineering workspace (`engineering/`)
  - Phase 1 (`3a5ad4b6`): LF-001, LF-003, LF-010, LF-011 (`RESOLVED`, `APPROVED`)
  - Phase 2 (`b8ab0bb3`, `15ec2c83`, `7be78256`): LF-005, LF-002, LF-004 (`RESOLVED`, `APPROVED`)
  - Phase 3A: LF-009 (`RESOLVED`, `APPROVED`)
- **Test & Benchmark Environment**:
  - Containerized Go toolchain: `loopforge-test:go1.26.11` (`golang:1.26.11-bookworm` + `bubblewrap`, `--privileged`) with cache volumes `loopforge-gomod`, `loopforge-gobuild`.
  - Frontend bundle `web/native-chat` built locally (gitignored) for `internal/httpapi` embedding.
- **Known Blockers**: None (3 `public_catalog_test.go` tests fail on Windows CRLF checkout of `001_public_catalog.sql`; 1 engine test requires Chromium binary).
- **Outstanding Correctness Risks**: None for Phases 1-3A.
- **Test Status**: Phases 1-3A `-race` suites and `go vet` green.
- **Benchmark Status**: Phases 1 & 2 before/after results recorded in `BASELINE.md` and `BENCHMARK_RESULTS.md`.
- **Next Highest-Priority Task**: Investigate and resolve LF-012 (`Engine.observe`) and LF-008 (`Last-Event-ID` & durable event delivery).
