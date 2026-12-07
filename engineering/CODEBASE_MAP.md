# Codebase Map

## Entry Points (`cmd/`)
- `cmd/agentflow`: API, worker, or combined platform server
- `cmd/agentflow-runner`: Personal and pool remote execution machine daemon
- `cmd/agentflow-mcp`: Public MCP server
- `cmd/agentflow-gate-mcp`: Structured gate submission MCP server
- `cmd/loopforge-account`: Account management CLI

## Core `internal/` Packages
- `internal/domain`: Core domain structs (`Run`, `NodeRun`, `WorkflowDefinition`, `Task`, `TelemetryEvent`, `LogRecord`, `RunEvent`, `Artifact`)
- `internal/engine`: Workflow scheduler, DAG routing, lease fencing, state synchronization, sandbox/workspace lifecycle, observation batching, SSE subscription pub-sub
- `internal/repo`: GORM persistence (MySQL in production, SQLite in `opentest.go`), strictly organized into one Repo per domain (`RunsRepo`, `TasksRepo`, `CatalogRepo`, `ProjectsRepo`, `IssuesRepo`, `UsersRepo`, `TokensRepo`, `AssistantRepo`, `RunnersRepo`, `DeliveryRepo`, `AnalyticsRepo`, `PreviewsRepo`, `EngineInstancesRepo`, `EvolutionRepo`)
- `internal/httpapi`: Gin HTTP/SSE/WebSocket/MCP handlers, one handler struct per domain (`streamHandlers`, `runsHandlers`, `issuesHandlers`, `tasksHandlers`, `runnersHandlers`, etc.)
- `internal/runtime`: Executor protocols, Docker/native sandbox management, checkpoints, credentials, MCP materialization
- `internal/runner`: Remote execution machine daemon, task leases, workspace checkout/cleanup
- `internal/preview`: Static preview build/archive/serving service
- `internal/knowledge`, `internal/tracker`, `internal/schedule`, `internal/evolution`, `internal/notification`, `internal/observability`: Domain services and integrations

## Architectural Rules (`AGENTS.md`)
- **Repo layer**: No new domain methods on `Store`; add methods only to the owning domain Repo. No code-side migrations or seeds in `Open()`.
- **Handler layer**: One handler struct per domain; cross-domain calls via explicit pointer injection.

## Verification Command
```powershell
docker run --rm -v "${PWD}:/src" -v loopforge-gomod:/go/pkg/mod -v loopforge-gobuild:/root/.cache/go-build -w /src golang:1.26.11-bookworm go test -race -count=1 ./internal/engine ./internal/repo ./internal/httpapi
```
