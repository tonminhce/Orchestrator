# Orqestra Knowledge Connector & MCP Architecture

> This document is written strictly based on the actual source code in this repository (Go backend, SQL migrations, native console, and Chatbot frontend) as the single source of truth.

---

## 1. Architecture Overview

Orqestra adopts a **user-level Knowledge Connector** architecture that uniformly supports 6 built-in connector types:
- **Four Native Read-Only REST Connectors** (`domain.IsNativeRESTConnectorType`, uniformly exposing 4 read-only tools: `list_knowledge_bases`, `search_knowledge`, `list_documents`, `read_document`):
  - `obsidian`: Connects to the Obsidian Local REST API
  - `notion`: Connects to the Notion API (`2026-03-11`, converting Blocks to Markdown)
  - `siyuan`: Connects to the SiYuan Notes local kernel (`:6806`)
  - `feishu`: Connects to a Feishu custom enterprise app (Wiki knowledge spaces and cloud docs, supporting automatic `tenant_access_token` caching and renewal)
- **`weknora` Connector**: Connects to an external or locally deployed WeKnora instance (`/api/v1/*`, authenticated via `X-API-Key`, also mapped to the 4 standard read-only tools above)
- **`mcp` Generic Connector**: Connects to any knowledge base service following the Streamable HTTP MCP protocol (supporting `none` / `bearer` / `headers` / `oauth` authentication)

---

## 2. Module Topology & Core Source Paths

| Layer | Source Path | Core Responsibilities |
|---|---|---|
| **Domain** | `internal/domain/knowledge.go`, `internal/domain/knowledge_ref.go` | Defines connector type enums (`obsidian`/`notion`/`siyuan`/`feishu`/`weknora`/`mcp`), `KnowledgeConnector`, `KnowledgeRef` (`connectorId` / `mode` / `sources`), 5-state `KnowledgeRead`, and citation marker `[[knowledge:<id>]]` parsing. |
| **Knowledge Core** | `internal/knowledge/service.go`, `service_oauth.go`, `crypto.go` | User-level connector CRUD, connectivity probing (`CheckConnector`), AES-GCM credential encryption, OAuth 2.0 (PKCE / DCR / State validation / auto-refresh), and usage statistics. |
| **Native & MCP Connectors** | `internal/knowledge/connector_{common,obsidian,notion,siyuan,feishu,weknora,mcp}.go` | Unified SSRF-protected dialer, 4-tool standard contract adapters, MCP Streamable HTTP client pool (isolated by `OwnerUserID + ConnectorID`), write-tool detection, and rate-limit retries. |
| **Executor & Evidence Backfill** | `internal/knowledge/executor.go`, `tool_adapter.go`, `evidence.go` | `ExecuteReferenceToolWithHistory`, `BuildCatalogXML` (`<bound_knowledge_bases>` L0 catalog), and 4-level evidence backfill chain `enrichReadEvidences`. |
| **Engine & Runtime** | `internal/engine/assets.go`, `node_execute.go`, `internal/runtime/platform_mcp.go` | Role-level `KnowledgeBase` toggle and SOP node-level `KnowledgeRefs` resolution, issuing short-lived read-only proxy tokens (`afkb1.`), and persisting `MarkKnowledgeReadCited` and `UsageCounter.MarkCited` after node completion. |
| **HTTP API** | `internal/httpapi/knowledge.go`, `knowledge_oauth.go`, `knowledge_proxy.go`, `agent_tool_mcp.go` | `/api/knowledge/*` connector and usage endpoints, OAuth authorization and callback (with `knowledge_oauth_state` cookie CSRF protection), strictly read-only `/runners/knowledge/mcp` proxy, and manual approval gate for write tools in the AI workbench chat. |
| **Repo & Migrations** | `internal/repo/knowledge.go`, `internal/repo/knowledge_usage.go`, `migrations/047~049_*.sql` | Persistence for `knowledge_connectors`, `knowledge_connector_usage_counts`, `knowledge_document_usage_counts`, and `knowledge_usage_events`. |
| **Web & Chatbot** | `web/app/knowledge.js`, `web/app/knowledge-refs.js`, `chatbot/src/KnowledgeSources.jsx` | Native console "My Knowledge Bases" management page, knowledge scope selector modal, inline citation badges `[N]` in chat, and collapsible source panel. |

---

## 3. Core Security Boundaries

1. **Zero Credential Exposure & Encrypted Storage**: Connector `secret_ciphertext` and `oauth_token_ciphertext` are encrypted with AES-GCM before storage; HTTP responses only ever return boolean flags (`secretConfigured` / `oauthConnected`). Changing the `endpoint` host/scheme/port forcefully clears any previously stored credentials.
2. **Strict Multi-Tenant Isolation**: All connectors, MCP client caches, tool caches, concurrency semaphores, and usage statistics are isolated by `owner_user_id`. Conversations bound to personal knowledge bases do not share personal connector context with other project members or non-members.
3. **SSRF & Redirect Protection**: All connectors and `mcpclient` validate resolved target IPs via a unified SSRF-protected dialer (blocking link-local/cloud metadata `169.254.0.0/16`, Alibaba Cloud metadata/CGNAT `100.64.0.0/10`, etc.) and restrict cross-origin redirects to prevent credential leakage.
4. **Strictly Read-Only SOP Proxy**: `POST /runners/knowledge/mcp` exposes only read-only tools and validates an active `RunID + NodeID + Attempt`; in AI workbench conversations, MCP write tools are intercepted by default and trigger manual approval.

---

## 4. Legacy Platform Knowledge Base Compatibility Layer (Deprecated / TODO)

> **TODO(`knowledge-legacy-compat`)**: To avoid breaking existing callers and the upstream E2E suite, this repository retains the legacy platform-wide single knowledge base (lightcloud kb) and submission review queue endpoints in an isolated compatibility layer. All new integrations and features must be built on the **user-level Knowledge Connector** architecture (Sections 1-3); adding new features to the compatibility layer is prohibited.

- **Retained Compatibility Routes (14 endpoints)**:
  - `GET/PUT /api/knowledge/settings`, `POST /api/knowledge/check`
  - `GET /api/knowledge/sources`, `POST /api/knowledge/search`, `GET /api/knowledge/document`
  - `GET /api/knowledge/candidates`
  - `GET/POST /api/knowledge/submissions`, `GET/PUT/DELETE /api/knowledge/submissions/:id`, `POST /api/knowledge/submissions/:id/{publish,reject}`
- **Isolated Source Code & Tables**:
  - Source code: `internal/domain/knowledge_legacy.go`, `internal/repo/knowledge_legacy.go`, `internal/repo/run_knowledge.go`, `internal/knowledge/legacy_compat.go`, `internal/httpapi/knowledge_legacy.go` (all marked with `TODO(knowledge-legacy-compat)`), plus compatibility route registration and write-access guards in `internal/httpapi/server.go` / `project_write_access.go`.
  - Database tables: `knowledge_settings` and `knowledge_submissions` in `migrations/002_knowledge_base.sql` (explicitly retained and not dropped by `migrations/047_knowledge_connectors.sql`).
- **Deprecation Cleanup TODO Checklist**:
  - [ ] Migrate `tokenOwner()` in `e2e/lib/api.mjs` and the token probe in `e2e/api/64-auth-permissions.test.mjs` to dedicated auth/connector endpoints instead of piggybacking on `POST /api/knowledge/submissions`.
  - [ ] Confirm no production callers or historical submission review queue dependencies remain, and migrate/retire legacy route assertions in `internal/httpapi/assistant_personal_workspace_test.go` and `e2e/api/{00-smoke,50-platform,90-route-sweep}.test.mjs`.
  - [ ] Remove the legacy `/knowledge.js` script import from `web/index.html` and the old `web/knowledge.js`.
  - [ ] Remove the `*_legacy*.go` / `run_knowledge.go` compatibility code and corresponding route registrations, and plan archival of the legacy tables as needed.
