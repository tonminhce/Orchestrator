# Main Bot Workflow Handoff and Delivery Acceptance

> Historical design note: Legacy role-group collaboration, group checklists, automatic follow-up, and write entry points for switching back to LOOP have been removed and are no longer started or operated as described here. See [Conversation Workspaces](conversation-workspaces.md) for the current implementation and environment selection.

In free-form collaboration, `waiting` indicates waiting for subsequent instructions and does not represent a human approval gate. Node execution completion, verification results, and user acceptance are three separate facts.

- `runs_control_get` returns the current mode, waiting reason, available actions, resumable nodes of the original LOOP, and acceptance evidence.
- `runs_group_sop` accepts `{nodeId}`, archives the latest group chat handoff, and resumes from the specified original LOOP node; existing files are not rolled back.
- `runs_group_complete` accepts `{reason}` and accepts collaborative delivery based on explicit user acceptance without re-running the LOOP. It preserves actual node executions, unrun/failed tests, and group member execution history, and completes the run, task, requirement, and operation job within the same transaction.
- `runs_group_sop_status` queries background operations; `runs_group_sop_retry` retries failed operations.

Returning a job from an operation only means the request was accepted. The Bot should submit a brief reply and finish the current turn; background execution runs after the reply and workspace save complete. Do not wait for that job to finish within the same turn. The current user message, initiator, and generation are bound by the session gateway and cannot be forged via parameters by the model. Cancelled, replaced, or incomplete replies cannot advance the workflow; an explicit retry binds to a new user message. Unattended scheduled tasks cannot invoke these three write control tools.

Acceptance evidence is stored in the run's `workflowSnapshot.groupCompletion`, including the initiator, justification, source session/generation/message sequence, and timestamp; the requirement operation history also records the initiator and justification. Acceptance does not mark unrun tests as passed, nor does it mean an MR has been merged.

Before deployment, you may manually run `migrations/017_bot_sop_controls.sql` to add operation type and message source columns to the original handoff job table. The script does not create jobs or modify historical data; environments where AutoMigrate has already added these columns do not need to run it again.

Regression tests use an in-memory test database by default; setting `AGENTFLOW_BOT_SOP_TEST_MYSQL_DSN` verifies full tool invocation, transaction closure, duplicate requests, explicit retries after cancellation, and handoff timing against a dedicated local Docker MySQL instance. This test only accepts `127.0.0.1` and temporary databases prefixed with `agentflow_handoff_jobs_test_`, and requires no production credentials or model calls.
