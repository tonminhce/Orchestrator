# Next Action

1. Implement, verify (`-race`), commit, and push **LF-009** (`internal/engine/parallel_exec.go`, `run_environment.go`, `phase3_lf009_test.go`) to decouple `runEnvMu` from DB/container/reclaim I/O.
2. Implement, verify, commit, and push **LF-012** (remove synchronous `ReadRunStatus` in `Engine.observe` since `applyObservation` already filters terminal runs) and evaluate **LF-008** (SSE `Last-Event-ID` & durable event delivery).
3. Evaluate **LF-006** & **LF-007** incremental clean abstractions and run high-concurrency capacity benchmarks (Direction 7.8).
