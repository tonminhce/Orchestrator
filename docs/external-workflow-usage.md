# External Workflow Usage Integration

External systems execute workflows on their own and report a single complete summary after succeeding, failing, or being cancelled. Data is stored separately in `insight_sources` and `insight_executions`, without creating platform Runs or triggering execution, resumption, or delivery. Usage analytics displays combined tokens, costs, execution counts, success rates, projects, assignees, models, and trends.

## 1. Create a Data Source

After signing in, select a project and open **"Usage Analytics → External data sources"**. Project owners, maintainers, or platform admins can create, view, and revoke data sources. When creating one, configure a name, validity period (default 90 days, maximum 365 days), and optional assignee mappings.

- External accounts must be explicitly mapped to a project member or owner; they are not inferred by matching usernames.
- The token is returned only upon creation; the database stores only its SHA-256 digest and display prefix.
- One token is bound to one project and source, can only be used for the ingest endpoint, and cannot read or manage platform resources.
- Revoking blocks subsequent writes while preserving existing statistics. Create a new data source upon expiration or rotation; retries of an old execution still belong to the original source, and the same historical execution cannot be re-reported under a new source.
- Omit `externalUserId` when no assignee is configured so statistics are attributed to "Unassigned"; unknown external accounts are rejected.

Management APIs (authenticated via signed-in session or personal API Token):

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/insights/v1/sources` | Create; returns `{source, token}` |
| GET | `/api/insights/v1/sources?projectId=...` | List; does not return credentials |
| DELETE | `/api/insights/v1/sources/{id}` | Revoke; preserves history |

Example creation request:

```json
{"projectId":"your-project","name":"Team review pipeline","expiresInDays":90,"userMappings":{"zhangsan":123}}
```

Replace `123` with the platform user ID of a member in the project. Omit `userMappings` if only project-level statistics are needed.

## 2. Save Execution Summary

Save the following content as `usage.json`, replacing the example values with the real execution ID, timestamps, and model metering:

```json
{
  "id": "build-123:completed",
  "type": "workflow_execution",
  "externalExecutionId": "build-123",
  "workflow": {"id": "code-review", "name": "Code review"},
  "externalUserId": "zhangsan",
  "url": "https://ci.example.com/build/123",
  "startedAt": "2026-10-09T02:00:00Z",
  "finishedAt": "2026-10-09T02:03:00Z",
  "executionDurationMs": 150000,
  "status": "succeeded",
  "usage": [{
    "provider": "example-provider",
    "model": "example-model",
    "inputTokens": 12000,
    "outputTokens": 3000,
    "cacheReadTokens": 2000,
    "cacheWriteTokens": 0,
    "reasoningTokens": 1000,
    "costUsd": null,
    "costStatus": "unknown"
  }]
}
```

Metering contract:

- Each record is a **complete execution summary** for one run, not an incremental update or session snapshot. Only `succeeded/failed/cancelled` are accepted; workflow reruns must use a new execution ID.
- `usage` contains 1–64 items, one per provider/model; multiple invocations of the same model must be summed first. Per-model execution status or success rate cannot be inferred from the workflow outcome.
- Input includes cache read/write tokens, and output includes reasoning tokens. Total tokens = input + output; do not add cache/reasoning sub-items again. Adapters must convert provider-specific raw definitions first.
- Each token count must be a non-negative integer not exceeding 10^12; cache read + write must not exceed input, and reasoning must not exceed output.
- Raw reported costs are always denominated in USD. `reported/estimated` requires a non-negative amount (`0` is a known zero cost), and `unknown` requires `costUsd: null`. When only some models are unknown, preserve known amounts and mark partial unrecognized.
- `executionDurationMs` is optional and represents the sum of active node durations, excluding human approvals and queuing; when omitted, it is excluded from overview duration percentiles/averages. Wall-clock duration is computed from start and finish timestamps.
- Timestamps use RFC3339 and are normalized server-side to UTC millisecond precision; `finishedAt` determines daily/weekly/monthly trends and time filtering. Historical backfills are allowed and real-time reads do not depend on import time; finish time cannot be more than 5 minutes in the future.
- `url` is optional and accepts only HTTP(S) URLs without embedded credentials for linking back to the execution in the source system.
- Client-supplied `projectId/sourceId/responsibleUserId` are rejected; ownership comes from the credential and admin configuration. Unknown fields are rejected, and a single request is limited to 1 MiB.

## 3. Integrate Workflows via Skill

A portable Skill is located at `skills/report-workflow-usage/`, including `SKILL.md`, a standalone Python reporting script, protocol specification, and workflow integration instructions. External Agent workflows can reference this Skill directly; in AgentFlow, you can upload the folder/ZIP under **"Skills"** and bind it to the role used by the wrap-up node.

The host injects the final summary file path into `AGENTFLOW_USAGE_FILE`, and injects the URL and secret into `AGENTFLOW_URL` and `AGENTFLOW_INSIGHT_TOKEN` respectively; the wrap-up node invokes `$report-workflow-usage`. The Skill supports offline `--check` and rejects reporting if real input/output token counts are missing.

The Skill does not automatically obtain executor statistics or inherit process environments; the host must supply the final file and environment variables. To include the last Agent's own full consumption, the host should run the script inside the Skill after that Agent exits. Platform-native Runs are not reported twice.

See [Workflow Integration](../skills/report-workflow-usage/references/workflow-integration.md) for detailed integration steps. Build an uploadable archive:

```sh
python3 -m zipfile -c /tmp/report-workflow-usage.zip skills/report-workflow-usage
```

## 4. Report Directly Using the Script

Set `AGENTFLOW_INSIGHT_TOKEN` in your CI secrets configuration, then run:

```sh
export AGENTFLOW_URL='https://your-agentflow.example.com'
python3 scripts/report-workflow-usage.py usage.json
```

The repository entry point delegates to the same script inside the Skill to avoid drift between two implementations. The script reads `AGENTFLOW_INSIGHT_TOKEN`, performs bounded retries on network errors, 429, and 5xx, and refuses redirects; it does not delete the JSON file. Credentials are sent only in the `Authorization` header. Production deployments should use HTTPS, and gateways must allow this path through to the service itself, which authenticates via the data source credential.

You can also call `POST /api/insights/v1/ingest` directly with `Authorization: Bearer <data-source-token>`:

- `201 {"status":"accepted",...}`: Persisted in a transaction and immediately available for analytics.
- `200 {"status":"duplicate",...}`: Safe retry with the same source, same record ID, and identical content.
- `409`: Record ID content changed, or the execution ID is already occupied by another record under the same source; old facts are never overwritten.
- `400/413`: Field or payload size error; fix and resubmit.
- `401/403`: Invalid, expired, or revoked credential, or the source project has been deleted.

Both `(sourceId, id)` and `(sourceId, externalExecutionId)` are unique within a source, and database constraints plus transactions guarantee multi-instance idempotency. v1 does not support overwrite corrections, live snapshots, call-level details, or automatic cross-source deduplication; each execution should designate a single authoritative source to avoid duplicate reporting from both the workflow and a model gateway.

## 5. Dashboard and Analytics Boundaries

**"Execution source"** can be set to All, Platform, or External workflows; the API corresponds to `/api/analytics?origin=all|internal|external`. Project, assignee, time, and domain permission scopes apply simultaneously. External workflows isolate names/IDs by source and return workflow keys formatted as `external:{sourceId}:{workflowId}`.

External data lacks platform requirement links and therefore does not count toward requirement counts, MR deliveries, requirement sources, or requirement categories. Selecting a requirement source filter excludes external records. Human intervention, auto-completion rate, and first-pass rate use only platform execution events; external summaries do not infer these quality metrics. External trace rows link back to the source system instead of a nonexistent platform Run.

New domain writes belong to `InsightsRepo` / `insightsHandlers`, and analytics reads belong to `AnalyticsRepo`. The SQL baseline is `migrations/003_external_workflow_usage.sql`, run manually by operators; production incremental DDL creates missing tables/indexes without automatic data migration or seeding.

Display uses CNY: Hy preserves reported amounts, while other models are recalculated from public standard rates and input/output/cache breakdowns without modifying raw reported facts. See [Token Cost Statistics](token-pricing.md) for detailed rules.
