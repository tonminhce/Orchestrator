# WeKnora Knowledge Base Connector Guide

This guide explains how to connect an existing WeKnora knowledge base service in Orqestra **"My knowledge"** for read-only document retrieval and citation in AI chats and LOOP workflows.

---

## 1. Prepare the Knowledge Base and API Key in WeKnora

1. Sign in to your WeKnora console, create a knowledge base, bind an Embedding model, and upload documents (ensure document status is **Parsed**).
2. Create or obtain the **`API Key`** required for access in the WeKnora console (used for `X-API-Key` request header authentication).

---

## 2. Add the WeKnora Connector in Orqestra

1. Sign in to the Orqestra console and open **"My knowledge"** in the left sidebar.
2. Click **"New connector"** and select **`WeKnora`** from the type dropdown.
3. Fill in the connection configuration:
   - **Name**: e.g., `R&D Team WeKnora`
   - **Endpoint**: Enter a WeKnora service address reachable from the Orqestra server (e.g., `https://weknora.example.com` or an internal network address)
   - **API Key**: Paste the WeKnora `X-API-Key`
4. Click **"Test connection"**. After confirming the probe succeeds and lists visible knowledge bases, you can optionally restrict the allowed knowledge base whitelist (`sourceScope`) and read-only tool list (`list_knowledge_bases`, `search_knowledge`, `list_documents`, `read_document`).
5. Click **"Save"** to finish adding the connector.

---

## 3. Bind and Use in Chats and LOOPs

1. **AI Workspace Chat**: Click the **"Knowledge base"** button below the chat input box, check the newly created WeKnora connector (you can select all knowledge bases or only specific ones), and send a question. The model will automatically retrieve relevant documents and generate answers with `[1]` citation markers.
2. **LOOP Workflow Nodes**: Select the target **Agent node** in the workflow designer and click **"Linked knowledge"** to bind the WeKnora connector. When the LOOP runs, the node securely queries WeKnora documents through the platform's read-only MCP proxy and records citation statistics.
