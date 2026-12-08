# AI Scheduled Task Execution Permissions

This branch is based on master `1909b172` (2026-11-04). The AI scheduled task entry point has been split out from the Requirements page; `/api/schedule-jobs` still uses `skipDispatch` to distinguish prompt tasks from trigger configurations, so existing records require no migration.

Per subsequent requirements, AI scheduled tasks now reuse the home AI chat's "Full access" policy and no longer impose scheduled-task-specific LOOP restrictions.

| Capability | Current behavior |
| --- | --- |
| Platform read/write | Shares `assistantExecModeForApproval(AssistantApprovalAuto)` with home Full access; writes take effect directly without item-by-item confirmation. |
| LOOP | Can start or retry LOOPs per the prompt, publish workflows, and manage and run trigger configurations; `DeferSOP` is no longer set. Existing project access checks, run status checks, and concurrency rules continue to be enforced by the same platform API. |
| Workspace and browser | Shares the home `AgentToolAssistant` gateway, providing workspace open, read/write, command, MR submission, and browser tools. Creates a schedule-sourced session before execution with persistable workspace bindings; maintains a lease during execution, then saves and releases it upon completion. |
| MCP | Uses HTTP / SSE MCP servers installed in the current project and personal settings for the execution account, with the same tool discovery and invocation policy as home chat; stdio MCP is not connected. |
| Skill | Consistent with existing home capabilities; built-in Skill tools are not additionally disabled. After starting a LOOP, nodes load Role-bound Skills using existing logic. Neither home chat nor scheduled chats independently provide platform Skill binding and auto-loading, and this change does not introduce that mechanism. |
| Results and artifacts | Supports natural language results and the same draft submission fallback as home chat; after terminating the CLI, results are still persisted under Full access and submitted results are preserved. Workspace attachments and browser screenshots are written to the scheduled session. |

The execution identity is determined by the person who last saved the task. Legacy tasks without a bound identity look up personal credentials in the order of project Owner, then standalone task record Owner. Codex and Claude Code prefer "Account login" on the execution account's default personal execution machine, which requires Runner 0.10.2 or later with the corresponding CLI enabled. When the default machine is offline or account login is not enabled, the task falls back to running in the cloud using the selected CLI and model with the API Key configured in the execution account's Personal settings. Specific reasons are recorded when a key is missing or execution fails. CodeBuddy can use the platform shared Key when a personal Key is missing, limited to models allowed by administrators. Available credentials are validated on save.

Tool access scope is determined by the execution account and project. AI scheduled tasks can configure a per-turn execution limit `timeoutMinutes` (1–240 minutes, default 30 minutes; legacy tasks automatically use the default). After closing the page, the task continues running until the CLI exits, the time limit is reached, or the user stops it on the session page. On timeout, the CLI and in-flight MCP calls for the turn are stopped, and the failure reason is displayed in the execution record. Already-dispatched LOOPs run according to their own lifecycle.

Scheduled prompts directly call `runs_start` or `issues_dispatch` to obtain a run ID, and reuse the original run ID when retrying via `runs_retry`. If the model puts these operations into an end-of-session draft, the platform keeps the turn running and instructs it to call the corresponding tool directly. When the prompt asks to wait for a LOOP result, call `runs_wait` with that ID. The server waits up to 25 seconds per call and returns as soon as it sees succeeded, failed, cancelled, waiting for human action, or paused. If the run is still active when the window expires, it returns `timedOut: true`, and the caller can keep waiting on the same run.

Because tasks execute with the saver's (or project Owner's) identity and Full access, creating, modifying, immediately running, and deleting `/api/schedule-jobs` entries all require project write permission (Owner, platform admin, or non-viewer member), and the list only returns tasks in projects the caller belongs to; saving by ID validates both the source project and the target project. Execution identity is determined solely by the server; `ownerUserId` and `runAsUserId` in requests have no effect. Tasks whose project record no longer exists can only be managed by platform admins or the task's original Owner.

## Implementation and Verification

- `internal/httpapi/assistant_schedule.go`: Selects the execution account based on the selected model's CLI and passes the per-turn timeout to conversation execution.
- `internal/httpapi/assistant_tasks.go`: Scheduled tasks open a regular conversation turn (`executeGeneration` -> `POST /api/assistant/chat`), so system prompts, skills, streaming, and stop handling all follow the home path; once finished, results are written back to the task.
- `internal/httpapi/agent_tool_session.go`: The tool gateway terminates with the current turn, and in-flight calls are cancelled with the execution.
- `TestScheduledAssistantCanDispatchSOP`: Invokes the real platform dispatch endpoint through the scheduled execution path, using in-memory test data and a LOOP containing only an approval node.
- `TestScheduledAssistantNativeGatewayKeepsWorkspaceAndTerminalReply`: Simulates a CLI submitting a final reply through the local loopback gateway, verifying pre-execution session creation, lease controller initialization, binding, and attachment retention.

Trigger configurations can still be used to scan requirements by status and automatically dispatch LOOPs after baseline gate checks; AI scheduled tasks can also actively invoke LOOPs per their prompts. Adjusting execution permissions does not depend on database migrations or live environment changes.
