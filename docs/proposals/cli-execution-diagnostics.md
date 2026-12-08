# CLI Execution Diagnostics and Troubleshooting (v2)

Date: 2026-11-13. Baseline: `43265cd`.

Previously, when the CLI hung or errored out, most errors were collapsed into "AI assistant generation failed", stderr and tool errors stayed only in server logs, and the next retry overwrote the generation record stored per session.

This proposal evolves in two steps toward a `version: 2` offline, self-explanatory diagnostics archive: it provides clear, safe error classification and recommendations in the UI, while letting users export a single JSON file containing **environment versions, process lifecycle, platform MCP gateway tool records, termination reasons, timeline, and evidence boundary assessment**, so that "having the exported file is sufficient to isolate and locate the problem." Per user request, no silence reminders such as "elapsed time / time since last progress" are added to the running UI, so long-running tasks are unaffected.

## User Experience

- **Specific error cards**: Failed replies display the reason, a stable error code, and remediation suggestions, along with "View details / Copy diagnostics / Download diagnostics". Even if the CLI fails with zero output, the failure card remains in the conversation.
- **Traceability for zero-output stops**: Running and succeeded replies offer an on-demand compact "Diagnostics" view; if the user clicks "Stop" after prolonged zero output, even when no blank chat message is written, the "Diagnostics" entry remains below the current turn to copy or download a snapshot.
- **Structured detail view**: Expanding details shows the automated diagnostic conclusion (`assessment`), observed evidence and unknown boundaries, termination reason (`termination`), running instance and versions (`environment`), per-attempt CLI version/endpoint/process state/signal/output line counts and last output timestamps, tool and gateway errors (`tools`), and a collapsible execution timeline (`timeline`) with leading/trailing stderr.
- **Preserved across retries**: Diagnostics for each turn are persisted independently by `generationId`, so historical failed turns can still be exported at any time after retrying or continuing the conversation.

## Diagnostics File Structure (Version 2)

```text
GET /api/assistant/sessions/:id/generations/:generationId/diagnostics
GET /api/assistant/sessions/:id/generations/:generationId/diagnostics?download=1
```

A single exported JSON file covers the following core dimensions:

1. **Environment and instance (`environment` + attempt-level configuration)**
   - Platform side: `platformVersion`, `revision`, `modified`, `goVersion`, `os`, `arch`, `instanceId`, `instanceStartedAt`. Critical server diagnostic logs consistently carry `diagnostic=<generationId> instance=<instanceId>`, enabling sub-second correlation with backend logs in multi-replica deployments.
   - Attempt side (`attempts[]`): `cliVersion`, `versionSource` (`managed_inventory` / `package_metadata` / `native_handshake` / `not_reported`), `binarySource` (`explicit_override` / `managed_inventory` / `discovered`), `endpoint` retaining only scheme and host (excluding path, credentials, and query parameters), `protocol`, `effort`, `nativeSessionId`, `nativeTurnId`.
2. **CLI process state (`attempts[].process`)**
   - Records `pid`, `state` (`not_started` / `running` / `start_failed` / `exited` / `unknown_after_interruption`), `startedAt`, `finishedAt`, `signal` (capturing OS signals like SIGKILL/SIGTERM), `userCpuMs`, `systemCpuMs`, `stdoutLines`, `stderrLines`, `firstStdoutAt`, `lastStdoutAt`, `firstStderrAt`, `lastStderrAt`.
   - Combined with timeline events `cli.initialized`, `model.turn_started`, `model.first_output_delta`, and `protocol.result_received`, it distinguishes without capturing message bodies between "stuck at process startup", "stuck at handshake/MCP tool listing", "stuck waiting for first model token", or "stream disconnected mid-flight".
3. **Tools and platform MCP gateway calls (`tools[]`)**
   - Covers both CLI protocol reports (`source: "cli"`) and requests actually received by the platform session MCP gateway (`source: "gateway"`), automatically correlated with the current `attemptId`.
   - Records `mcp.gateway_initialized`, `mcp.tools_listed` (with tool count and duration), and `mcp.upstream_catalog_failed` (failures fetching external TAPD/Gongfeng MCP tool catalogs are no longer silently swallowed).
   - Redacted error snippets, `statusCode`, `requestId`, and `traceId` are extracted only on tool failure; input arguments and response bodies are never retained for succeeded tools. Tools still in progress upon interruption are marked `unfinished`, directly pinpointing which external tool call hung.
4. **Anti-overwrite first-error retention (`firstError`, `firstStderr`, `dropped`)**
   - Retains the first 8 lines of `firstStderr` and the most recent 20 lines of `stderr` so subsequent retries do not overwrite the initial error.
   - Automatically parses structured `sampling_error` entries in stderr (such as upstream `401`/`429` and `request id` on the initial retry), filters harmless Codex streaming order logs (such as `without active item`), and promotes generic placeholder reconnection messages (`Reconnecting...`) to the first substantive error event stored in `firstError`.
   - All truncated items are counted by category in `dropped`.
5. **Termination attribution and offline self-explanatory assessment (`termination`, `lastCheckpointAt`, `assessment`, `coverage`)**
   - Clearly distinguishes `USER_CANCELLED` (user stopped manually; if `firstError` was already captured before stopping, it is proactively surfaced), `USER_STEER` (mid-turn steer), `WORKSPACE_LEASE_LOST` (workspace lease renewal failure), `CHECKPOINT_FAILED`, `GENERATION_SUPERSEDED`, `SERVER_PANIC`, and `CHECKPOINT_LOST` (no heartbeat from running instance for over 45 seconds, with `lastCheckpointAt`).
   - `domain.AnalyzeAssistantDiagnostics` runs purely deterministically offline, clearly separating **observed evidence (`evidence`)**, **causes that cannot be determined from this file alone due to boundary limits (`unknowns`)**, and **next troubleshooting steps (`nextSteps`)**, without ever fabricating root causes or forging distributed `traceId` values.

## Storage and Privacy Boundaries

- Adds manual migration script `migrations/029_assistant_diagnostics.sql` (following repository conventions: no seeding or data backfill in startup code).
- Permission checks match non-body session attachments: validates login state and project/session access scope; read-only links for public project sessions expose only fixed summary copy and never detailed diagnostic snippets.
- Redaction covers user- and platform-injected API Keys, Agent CLI Keys, Git Tokens, Refresh Tokens, Authorization headers, common password/secret key-value pairs, PEM private keys, URL query parameters/credential segments (including `/mcp/` session token paths), local absolute paths, and ANSI control sequences. Prompts, thinking bodies, tool arguments, succeeded tool outputs, environment variables, and full stdout are never collected.
