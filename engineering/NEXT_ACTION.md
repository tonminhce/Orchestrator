# Next Action

1. Investigate and implement **LF-012** (remove synchronous `ReadRunStatus` DB read in `Engine.observe`, verify terminal-run guard via `applyObservation` + test).
2. Investigate and design **LF-008** (SSE `Last-Event-ID` replay + missing intermediate approval transitions on reconnect).
3. Evaluate **LF-006** / **LF-007** incremental decoupling and Direction 7.8 synthetic concurrency benchmarks.
