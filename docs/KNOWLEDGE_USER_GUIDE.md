# Orqestra Knowledge Base User & Operations Guide

> This guide is written based on Orqestra's "My Knowledge Bases" connector architecture, covering integration, binding, and troubleshooting for the four native knowledge bases (Obsidian, Notion, SiYuan Notes, Feishu Knowledge Base), WeKnora, and generic MCP connectors.

---

## 1. Opening "My Knowledge Bases" & Adding Connectors

1. Sign in to the Orqestra console and click **"My Knowledge Bases"** (`data-view="knowledge"`) in the left sidebar.
2. The page provides quick cards for the four primary native connectors as well as extended connector options:
   - **Obsidian**: Connects to the local Obsidian Local REST API (default `https://127.0.0.1:27124`). Enter your API Key to search and read notes in read-only mode (hidden config directories such as `.obsidian` and `.git` are automatically excluded).
   - **Notion**: Uses a Notion Internal Integration Token to connect to authorized Databases and Pages (automatically converting Notion Blocks to Markdown).
   - **SiYuan Notes (SiYuan)**: Connects to the SiYuan local kernel (default `http://127.0.0.1:6806`), authenticated via SiYuan `api.token`.
   - **Feishu Knowledge Base (Feishu)**: Uses a Feishu custom enterprise app's `App ID` and `App Secret` to connect to Wiki knowledge spaces and cloud docs authorized for the app.
   - **WeKnora / Generic MCP**: In the new connector dropdown, select `WeKnora` (enter service URL and `X-API-Key`) or `Custom MCP` (supports Bearer Token, custom Headers, and OAuth 2.0 authorization).
3. After filling in the parameters, click **"Test Connection"** to probe connectivity and list visible knowledge bases/tools, then click **"Save"** once verified.

---

## 2. Using Knowledge Bases in AI Workbench & LOOP Workflows

1. **AI Workbench (Chat)**:
   - Click the **"Knowledge Base"** selector in the input toolbar and check the connectors and knowledge source scopes (all readable sources `all`, or a specific `allowlist`) to enable for the current session.
   - You can also mention `@Role`, `@LOOP`, or `@Requirement` in your prompt to automatically merge personal connectors bound to roles or LOOP nodes that have knowledge base access enabled.
   - Once the model searches and cites knowledge, citation badges such as `[1]` and `[2]` appear in the reply. Click a badge to expand the **"Sources"** card at the bottom and jump to the matching evidence summary and original document link.
2. **LOOP Workflow Design**:
   - Select an **Agent node** on the LOOP canvas and click **"Link Knowledge Base"** in the right panel to choose bound connectors and source allowlists; or enable the **"Enable Knowledge Base"** toggle in **Role Definitions**.
   - Run details and the artifacts panel display each knowledge base call trace, matched documents, and the evidence ultimately cited in artifacts in real time.
3. **Usage Statistics & Auditing**:
   - At the bottom of the **"My Knowledge Bases"** page, view invocation counts, hit counts, citation counts (`citedCount`), and recent call logs for each connector and top documents.

---

## 3. Core Environment Variables & Verification Commands

| Environment Variable | Description |
|---|---|
| `ORQESTRA_KNOWLEDGE_SECRET` / `AGENTFLOW_SESSION_SECRET` | Secret key for AES-GCM encryption of connector credentials, OAuth State signing, and `afkb1.` proxy token issuance (required in production) |
| `ORQESTRA_PUBLIC_BASE_URL` | Public base URL of the platform (used to generate a fixed, trusted OAuth callback `redirect_uri`) |
| `AGENTFLOW_PLATFORM_MCP_URL` | Internal/external base URL of the platform for remote or containerized Runners to reach `/runners/knowledge/mcp` |

### Local Development & Test Commands

```bash
# Build and restart local development containers
./start.sh dev

# View recent logs from the platform container
docker compose logs --tail 80 platform
```
