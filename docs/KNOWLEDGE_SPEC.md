# Orqestra Knowledge Connector & MCP Engineering Specification (Spec)

> **Document Scope**: This specification defines the engineering contracts for Orqestra personal and team Knowledge Connectors, the runtime read-only MCP proxy, and the closed-loop evidence citation pipeline.

---

## 1. Core Design Goals & Architectural Red Lines

1. **Unified Connector Model**: All knowledge sources are abstracted as user-level `KnowledgeConnector` entities (owned by `owner_user_id`), supporting six built-in connector types: `obsidian`, `notion`, `siyuan`, `feishu`, `weknora`, and `mcp`.
2. **Zero Credential Exposure**: Upstream API Keys, Bearer Tokens, and OAuth tokens are encrypted at rest on the server and never sent to the frontend or Agent runtime containers. SOP Agent runtimes hold only a short-lived HMAC token `afkb1.` bound to `RunID + NodeID + Attempt`.
3. **Read-Only Proxy & Write-Tool Approval**:
   - The SOP runtime proxy endpoint `POST /runners/knowledge/mcp` is strictly read-only; any write tool that may mutate external state is rejected with a read-only tool restriction error.
   - When an AI workbench conversation (`AgentToolAssistant`) invokes an MCP write tool, it must go through `approveKnowledgeWrite` native manual approval; in non-conversational modes, write tools fail closed and are rejected.
4. **Domain Isolation**: Persistence logic belongs in `internal/repo/knowledge.go` and `internal/repo/knowledge_usage.go`; adding knowledge base domain methods to `repo.Store` is prohibited. HTTP routes belong in `internal/httpapi/knowledge*.go`.

---

## 2. Data Contracts

### 2.1 Database Tables (`migrations/047~049`)
- **`knowledge_connectors`**: Stores user connector definitions, encrypted credentials (`secret_ciphertext`), OAuth state (`oauth_token_ciphertext`), source scope (`source_scope_json`), and allowed tools list (`allowed_tools_json`).
- **`knowledge_connector_usage_counts` / `knowledge_document_usage_counts`**: Aggregates search invocation counts, hit counts, and final answer/artifact citation counts (`cited_count`) by `(owner_user_id, connector_id[, document_id])`.
- **`knowledge_usage_events`**: Records recent search and read audit details (including scenario `chat`/`sop`, tool name, query, matched documents, and citation status).

### 2.2 Reference Binding Contract (`internal/domain/knowledge_ref.go`)
```go
type KnowledgeRef struct {
    ConnectorID string   `json:"connectorId"`
    Mode        string   `json:"mode"`              // "all" | "allowlist"
    Sources     []string `json:"sources,omitempty"` // Empty when mode=="all"; at least 1 item when "allowlist"
}
```

---

## 3. Error Code Mapping Contract (`internal/apperr` -> HTTP)

- `apperr.Invalid` -> `400 Bad Request`
- `apperr.Forbidden` -> `403 Forbidden`
- `apperr.NotFound` -> `404 Not Found`
- `apperr.Conflict` -> `409 Conflict`
- `apperr.Unavailable` -> `503 Service Unavailable`
- `apperr.Upstream` -> `502 Bad Gateway`

---

## 4. Legacy Platform Knowledge Base Compatibility Contract & Deprecation TODO

> **TODO(`knowledge-legacy-compat`)**: The following legacy platform-wide knowledge base and submission review queue endpoints are **Deprecated (maintained solely for backward compatibility)**. Adding new dependencies is prohibited; they will be retired per the checklist once migration completes.

- **Compatibility Endpoint Scope**: `/api/knowledge/{settings,check,sources,search,document,candidates,submissions}` (implementation isolated in `internal/{domain,repo,knowledge,httpapi}/*legacy*.go` and `internal/repo/run_knowledge.go`).
- **Compatibility Behavior Boundaries**:
  - When no legacy platform knowledge base is configured, `GET /api/knowledge/sources` and `POST /api/knowledge/submissions/:id/publish` return `503 Service Unavailable` with an error message indicating the knowledge base is unavailable; `POST /api/knowledge/check` returns `200` (`ok: false`).
  - Personal workspace run artifacts are strictly prohibited from entering `GET /api/knowledge/candidates`, and `POST /api/knowledge/submissions` returns `403 Forbidden` when submitting personal workspace artifacts.
  - `GET /api/knowledge/usage` is now unified under the new personal connector usage endpoint; the legacy per-role stats compatibility implementation is no longer maintained.
- **Deprecation TODO**:
  - [ ] Provide a dedicated identity probe for API tokens or migrate upstream `e2e/lib/api.mjs` off `POST /api/knowledge/submissions`.
  - [ ] Confirm no active callers remain, then remove all `TODO(knowledge-legacy-compat)` tagged files, routes, and `web/knowledge.js` dead code.

---

## 5. Acceptance Test Commands

```bash
go vet ./internal/mcpclient ./internal/knowledge ./internal/httpapi ./internal/engine ./internal/repo ./web
go test -count=1 ./internal/mcpclient ./internal/knowledge ./internal/httpapi ./internal/engine ./internal/repo ./docs/api ./internal/mcpserver ./web
npm --prefix chatbot test -- --run
npm --prefix webtest test
```
