# Orqestra platform

Preserve the platform architecture; keep deployment-specific adapters isolated. Detailed source synchronization records are maintained locally and are not required for community changes. Never copy private deployment files, credentials, staff data, or internal infrastructure into this repository.

# AGENTS.md

This file defines repository and handler layer conventions for all AI agents and human contributors working in this repository. New code must follow these rules; when legacy deviations are found, align them before continuing.

## Repo Layer (`internal/repo`)

One Repo per domain, with files and methods mapped 1-to-1:

| Domain Repo | Owns |
|---|---|
| `CatalogRepo` | agents/rules/skills/MCP servers/executors/sandboxes (Docker embeds Dockerfile, native holds env vars only)/workflows/repositories/sync config/schedule jobs/definition revisions/generic templates |
| `ProjectsRepo` | projects, project members |
| `IssuesRepo` | issues, issue comments |
| `TasksRepo` | tasks (cross-instance idempotency records) |
| `UsersRepo` | users, credentials (including shared platform CodeBuddy Key), platform admins |
| `TokensRepo` | API tokens |
| `AssistantRepo` | Studio assistant sessions, scheduled prompts |
| `RunsRepo` | runs and sub-resources, run leases, workflow metrics, run evals |
| `RunnersRepo` | CLI runner registry, runner tasks/events |
| `DeliveryRepo` | MR delivery state and locks |
| `AnalyticsRepo` | read-only operations analytics views |
| `PreviewsRepo` | run previews |
| `EngineInstancesRepo` | engine instances |
| `EvolutionRepo` | asset evolution: evo policies/findings/proposals/replays/signals/samples, asset versions, run asset pins |

Rules:

1. **Do not add domain methods to `Store`.** `Store` (`repo.go`) does only two things:
   - Embed each domain Repo (anonymously) and manage connection lifecycle (`Open`/`Close`).
   - Views that must merge across domains (already pushed down into domain Repos, e.g. `CatalogRepo.Workflow`/`Workflows` merging `generic_templates`).
   - Merge-view contract: `CatalogRepo.Workflows` sorts `workflows` table rows by `UpdatedAt` first, then appends `generic` templates at the end (never mixed into sorting); `Workflow(id)` prioritizes `generic` templates over physical rows with the same ID; write paths (`PutWorkflow`/`DeleteWorkflow`) go through `storedWorkflow` and touch only the physical table.
2. Put new entities in their owning domain Repo; if none fits, create a new `XxxRepo` and wire it in `newStore`. Cross-domain collaboration uses explicit pointer injection inside `newStore` (e.g. `RunsRepo` holds `issues`/`catalog`); circular dependencies are forbidden.
3. The only shared dependency across domain Repos is the gorm handle (`deps`); do not add anything else to `deps`.
4. Attaching methods from multiple domains to a single file is a smell; methods of the same domain may span multiple files (e.g. `runs.go`/`run_evals.go` both belong to `RunsRepo`), but a file must not define methods for another domain.

## Migrations & Seeds (`migrations/`)

1. **No data migrations or seeding in application code.** `repo.Open()` handles only connection setup and incremental DDL via gorm `AutoMigrate` (adding missing tables/columns/indexes). Baseline schemas, data migrations (modifying/deleting rows or columns), and seed data must be written as SQL scripts under `migrations/`. Official Compose installations and upgrades run the specified SQL per deployment docs. Migration 041 is run by `./start.sh pull` after confirming target image compatibility when legacy asset tables still exist. Other manual migrations follow the release notes.
2. Each branch carries its own migration script without code-generated seeders. Scripts are named `NNN_description.sql` in ascending numeric order.
3. Do not add startup self-healing logic such as `ensureXxx`/`migrateXxx`/`seedXxx` to production paths. Test-only default data lives solely in `internal/repo/opentest.go` (`OpenTest`, called only in tests, never from production code).

## Handler Layer (`internal/httpapi`)

1. One handler struct per domain (`authHandlers`, `usersHandlers`, `catalogHandlers`, `issuesHandlers`, `tasksHandlers`, `runsHandlers`, `previewsHandlers`, `streamHandlers`, `runnersHandlers`, `scheduleHandlers`, `tokenHandlers`, `syncHandlers`, `assistantHandlers`, `mcpHandlers`, `marketHandlers`, `evolutionHandlers`, etc.), wired by pointer on `Server` in `server.go`.
2. **New domains must define their own handler struct** rather than attaching methods to existing handlers or `Server`.
3. Multiple files for the same domain are allowed (`run_eval.go`/`run_workspace.go` belong to `runsHandlers`), but one file must not define methods for another domain handler. Pure package-level shared helpers (without a receiver) may live in standalone helper files.
4. `Server` keeps only service-level endpoints and entry wiring (`health`, `capabilities`, `openAPI`, `bootstrap`, `observabilitySpec`, `otel`, etc.).
5. Cross-domain collaboration uses explicit injection (e.g. `issuesHandlers` holds `tasks`/`stream`), matching the repo layer.

## Frontend Design Reference (`chatbot/`, `web/`)

1. Read `design.md` at the repository root before making frontend changes, following its layout, icon, motion, and delivery conventions.
2. Visual structure and layout follow Grasp (MIT, license at `chatbot/src/assets/provider-logos/LICENSE.grasp`).
3. Icons, motion, and component design language follow Harness UI (MIT, license at `web/app/harness-ui-LICENSE.txt`).
4. Preserve MIT licenses and attribution notices when introducing upstream assets or code; see the Design References section of `design.md`.

## Historical Refactor Log

- 2026-09: Merged `platform_admin.go` into `UsersRepo`; merged `generic_store.go` template CRUD into `CatalogRepo`; split `previewsHandlers` out of `run_preview.go` (returning runner-side upload endpoints to `runners.go`); moved domain methods from `agent_tool_native.go` back to `assistant.go`/`clarify_mcp.go`, leaving only package-level helpers; pushed `Workflow`/`Workflows` merge view into `CatalogRepo` (writes go through `storedWorkflow` to physical table only); removed all in-code seed/data migrations (`seed`/`ensureGenericDockerDefaults`/`ensurePlatformAdmins`/`migrateLegacyProjectTapd`), leaving only connection + gorm AutoMigrate in `Open`, converted `migrations/` to manual SQL scripts, and moved test default data into `internal/repo/opentest.go`.
