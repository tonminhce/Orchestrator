# Next Action

All 18 backlog and discovered findings (**LF-001** through **LF-018**) are resolved, benchmarked, reviewed (`APPROVED`), and pushed to `origin/main`.

Recommended next-horizon architectural initiatives (require explicit user approval because they introduce new infrastructure or deployment topology changes):

1. **Cross-Instance Event Bus for Zero-Poll SSE Push**: Replace the 500ms cross-instance `RunRevisions` fallback poll with an optional Redis/NATS pub-sub adapter triggered after `PutRun` commits (`ARCHITECTURE.md` Direction 7.1/7.3).
2. **MySQL Multi-Worker Load Benchmark (`AGENTFLOW_TEST_MYSQL_DSN`)**: Run `capacity_benchmark_test.go` against a multi-connection MySQL container (since SQLite `OpenTest()` serializes writes on 1 connection) to measure multi-core scaling at 1,000+ active concurrent runs.
3. **Out-of-Process Sandbox Daemon Extraction**: Extract `runEnvironment` / `bwrap` / Docker execution behind an external gRPC/RPC implementation of `RunEnvironmentLifecycle` so worker rolling restarts never disrupt active local sandboxes.
