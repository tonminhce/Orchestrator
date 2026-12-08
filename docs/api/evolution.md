# Asset Evolution API

Evolution Center inspects run issues per project, generates candidates for Role prompts and rule bodies, and iterates assets through historical replay, human-confirmed canary rollouts, and post-release observation. The default autonomy level is L2.

## Initial Scope & Permissions

- Project members have read access; diagnosing, generating, queue management, and releasing require project write permission.
- Generation, trial, and release are allowed only for private roles and rules belonging to the current project. Shared/platform assets can be diagnosed; to modify them, copy them into project-private assets first. Existing proposals for shared assets can still be cancelled, and historical versions can still be manually rolled back under original permissions.
- Replay accepts only workflows without bound repositories that consist solely of Role and approval nodes. Scripts, commands, sub-LOOPs, role lifecycle scripts, MR verification, and per-node external credential mappings are rejected. **Command acceptance gates (`mode: "command"`) are permitted in replay only inside unprivileged cloud Docker sandboxes (such as `generic-docker`)**; during replay, executing that gate automatically launches an ephemeral **`--network none`** air-gapped container (`--cap-drop=ALL`, `--security-opt no-new-privileges`, mounting only the replay workspace, with no business credentials injected). This keeps the gate command completely isolated from the network without affecting Agent nodes calling LLM APIs. `native`, privileged Docker, and remote Runners are always rejected. The current workflow definition is checked and cannot be bypassed with an old snapshot.
- Unsupported samples fail the proposal before invoking the improver rather than being silently dropped while claiming validation passed. Asset changes during candidate generation still follow existing CAS/baseline checks.
- Replay resolves only model credentials and strips Git, deployment extension credentials, all MCP servers, and their config files; automatic browser MCP is disabled. Runners must use personal model keys and cannot use local login credentials. Production runs and real canary rollouts retain full capabilities.
- Automated background evolution tasks (periodic batch triggers, automatic trajectory detection, automatic reflection fixes) **do not use the platform-shared CodeBuddy Key by default** (allowed only when `AGENTFLOW_EVOLUTION_AUTO_ALLOW_SHARED_KEY=true` is explicitly configured), preventing unattended tasks from consuming shared quota. Daily and monthly RSI token budgets can be configured per project (`PUT /api/evolution/budget`) and are pre-checked before automatic triggers.
- After 3 consecutive optimizations on a single LOOP produce no effective gain, it automatically enters `sleeping` status, with sleep intervals backing off progressively from **1 day -> 3 days -> 7 days -> up to 14 days**; users can manually wake it and reset the backoff counter at any time via `POST /api/evolution/sops/{workflowId}/wake` or by toggling the switch back on.
- These restrictions close known external write channels on the platform; without network-isolated sandboxes enabled, arbitrary CLI command outbound network isolation is not available, and tasks requiring Git/MR replay remain out of initial scope.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/evolution/overview?projectId=…&days=14` | Overview, budget usage, asset health, LOOP list, and in-progress modifications |
| PUT | `/api/evolution/budget?projectId=…` | Configure project daily/monthly RSI token budget `{dailyTokenLimit, monthlyTokenLimit}` |
| POST | `/api/evolution/sops/{workflowId}/wake` | Manually wake a sleeping LOOP and reset its consecutive no-gain backoff counter |
| POST | `/api/evolution/diagnose` | Inspect recent runs; body `{projectId, days}` |
| GET | `/api/evolution/findings?projectId=…` | Finding records |
| GET | `/api/evolution/findings/{id}/runs?cluster=…` | Raw run evidence for a finding cluster |
| POST | `/api/evolution/findings/{id}/dismiss` | Dismiss a finding; body `{reason}` |
| POST | `/api/evolution/findings/{id}/snooze` | Snooze a finding; body `{days}` |
| GET | `/api/evolution/proposals?projectId=…` | List proposals |
| POST | `/api/evolution/proposals` | Generate candidate from `{findingId, model?}` or `{projectId, assetKind, assetId, model?}` |
| GET | `/api/evolution/proposals/{id}` | Candidate body, replay, and observation results |
| GET | `/api/evolution/proposals/{id}/replays/{rid}/compare` | Node-level comparison between original run and replay |
| POST | `/api/evolution/proposals/{id}/approve` | `{mode:"canary",percent,minRuns,note?}` to start canary; `{mode:"release",note?}` to release |
| POST | `/api/evolution/proposals/{id}/canary/traffic` | `{percent}` to adjust canary traffic share for new runs (1-99) |
| POST | `/api/evolution/proposals/{id}/reject` | `{note?}` to reject a proposal or stop canary |
| POST | `/api/evolution/queue/{id}/start` | Read latest body after re-authorization, generate, and validate the next item |
| POST | `/api/evolution/queue/{id}/reject` | Cancel queued item |
| GET | `/api/evolution/policies?projectId=…` | Autonomy policies |
| PUT | `/api/evolution/policies/{kind}/{id}` | `{level}` to set L0-L3 |
| GET | `/api/evolution/assets/{kind}/{id}/versions` | Body versions, current hash, and drift status |
| POST | `/api/evolution/assets/{kind}/{id}/rollback` | `{version,note?}` for manual rollback |
| GET | `/api/evolution/samples?projectId=…` | Pinned regression samples |
| POST | `/api/runs/{id}/feedback` | `{detail,nodeId?}` to submit human feedback |
| POST / DELETE | `/api/runs/{id}/pin-sample` | `{note?}` to pin/unpin a regression sample |
| GET | `/api/runs/{id}/asset-pins` | Asset hashes and version records at run startup |

`assetKind`/`kind` supports only `agent` and `rule`. The generate endpoint returns `202` for a new proposal, `200` when the same finding already has an active proposal, or `202` with `{status:"queued",queueId,queue}` when the asset is occupied by another improvement. Generation, validation, canary, and post-release observation for a given asset are serialized; the next queued item will not start automatically.

The overview includes `autoEnabled` indicating whether automatic evolution is enabled for the deployment, and health includes `readOnlyReason` indicating assets that are diagnose-only. The frontend should disable inapplicable actions based on these two fields, while the server enforces them as well.

Unauthorized requests return `401/403`, missing resources return `404`, and unsupported asset scopes, disabled auto-evolution, stale baselines, or concurrency conflicts return `409`. When replay scope validation occurs inside an async candidate task, the error is recorded in the proposal's `error` field with status `failed`.

## L3 & Deployment

`AGENTFLOW_EVOLUTION_AUTO_ENABLED` is off by default. When off, the API rejects newly setting L3, and existing L3 policies will not automatically start canary rollouts, releases, or rollbacks; manual operations remain available. Enabling it requires setting `true` consistently across all API and execution instances.

1. First stop generation and canary operations, wait for production runs to finish, and stop old execution instances. Do not let old versions execute replays or canary runs from the new version.
2. If legacy evolution was previously tried, manually inspect and cancel active proposals/canaries for shared assets and complete their replay cleanup; preserve historical data.
3. On fresh installs, incremental DDL creates missing tables; when creating tables manually, run `043_asset_evolution.sql` and then `045_evolution_asset_queue.sql`. The latter outputs any historical concurrency conflicts first—resolve any reported records before proceeding with schema upgrades. Existing deployments with matching migrations do not need to re-edit data.
4. `044_product_delivery_review_rework.sql` is a standalone, manually executed data migration: when generic product delivery review fails, it routes back to solution design for up to two reworks. It does not run automatically and does not modify already-adopted project LOOP copies.
5. After all platform and Runner instances are upgraded together, keep L2 initially and validate using project-private assets and repository-free document workflows. Explicitly enable L3 separately if needed.

Migrations are identified by their full filenames; `039-041` supersede the earlier `027`/`029`/`033` evolution script numbers from development branches. Rolling back the binary does not drop newly added tables or revert published asset contents; to revert an asset body, manually roll it back in Evolution Center first.
