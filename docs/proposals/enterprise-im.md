# LoopForge Enterprise IM Integration Plan (Single-Branch Development)

Version 3, dated 2026-11-18. Status: In progress. Code and automated tests for Stages A-E (R1 Feishu private chat end-to-end) are complete, and R1 passed acceptance on 2026-11-18 (R1-01/02/05 passed in live environment, remaining items waived by the acceptance lead). Stage F (R2 DingTalk private chat end-to-end) passed acceptance on 2026-11-19; see `docs/testing/im-r2-acceptance.md`. Stage G passed acceptance on 2026-11-20; see `docs/testing/im-stage-g-acceptance.md` (implementation differences from this doc are noted in §9.3). Stage H (data retention, installation config, migration and rollback guide) is complete, with final test records in `docs/testing/im-final-test-record.md` (implementation differences are noted in §10.1). Acceptance commits, staging drills, fault tests, and itemized results are in `docs/testing/im-r1-acceptance.md`. Version 3 fills in implementation conventions for database time, physical config columns, lock ordering, retry terminal states, disable semantics, status enums, enterprise confirmation, and maintenance windows, and re-verifies source code and migration numbers against `origin/main@e89cda9`. This document serves as the execution checklist for the `feature/enterprise-im` branch.

The goal is to expand LoopForge's existing WeCom Bot, account binding, interaction queue, and notification service to support Feishu and DingTalk. The first milestone completes account binding, private chat queries, and reliable replies across all three channels, followed by project assistant integration and proactive LOOP notifications.

**Baseline.** Development branch `feature/enterprise-im` was created on 2026-11-18 from `origin/main@e89cda9804643d3631e77652d1bca47a079adb69`. Version 2 was based on `69e4bf0`, 20 commits earlier; none of the Bot, notification, identity, or assistant entry files listed in §2.1 changed in between. The highest migration number in `migrations/` moved from 033 to 035, so this proposal's new migration scripts use 036 and 037.

## 1. Delivery Scope and Default Behavior

| Scope | Delivered in This Branch |
| --- | --- |
| WeCom compatibility | Existing Bots, bindings, sessions, notifications, and cards remain functional; adds send outcomes and connection failover handling |
| Feishu | Enterprise self-built app using official Go SDK long connection; supports private chat text, account binding, read-only project queries, replying to original message |
| DingTalk | Enterprise internal app via Stream protocol (see §8.3 for SDK usage scope); supports private chat text, account binding, read-only project queries, replying via session Webhook |
| Assistant | Uses the bound user's personal model credentials and project permissions; new channels execute read-only tasks only in the first round |
| Proactive notifications | Sends `succeeded`, `failed`, and `waiting` text notifications to verified targets, reusing existing LOOP notification jobs |
| Admin & operations | Bot configuration, credential rotation, connection status, interaction & delivery records, manual verification or resend, data retention |
| Future extensions | Group chat, interactive cards, attachments, and write operations for Feishu and DingTalk, opened per channel after separate acceptance |

First-round product behavior adopts the following defaults. These are design choices for this proposal and can be adjusted during implementation review.

- **Write operations default to read-only.** Newly created Bots (**including new WeCom Bots**) default to `writeApproval=readonly`. Legacy WeCom records missing this field continue mapping to the existing auto-execute policy. When a new channel receives a write request, it directs the user to operate on the project page. Changing new WeCom Bots from "auto-execute" to "read-only" is a user-visible change for admins and is documented in release notes and `CHANGELOG.md` (see §12).
- **Config ownership and execution permissions.** One Bot configuration is pinned to one project. A bound user's execution permissions come from their platform account and current project. Even if a Bot is created by a platform admin, messages from a regular member still execute with that member's permissions.
- **Chat scope.** Feishu and DingTalk handle private chat text only in the first round; group messages are counted and then dropped. Existing WeCom group chats and cards continue working per existing protocol.
- **Unique receive config.** Within the same LoopForge deployment, an enterprise app may have only one enabled receive configuration. Different environments require separate bot apps. Leases are coordinated within the same deployment's database scope.
- **Unbound users.** Unbound users first receive a web binding link, confirm their existing LoopForge account in the browser, and then submit `/bind <code>` from the original IM sender. After binding succeeds, the user must resend their business request.
- **Reply format.** WeCom keeps existing streaming progress. Feishu and DingTalk return only final text in the first round; when processing takes longer, a separate receipt notice is sent with its own record and delivery key.
- **Web sign-in.** Web binding uses LoopForge's existing sign-in capability. Enterprise SSO can be used as an existing sign-in entry point.

This branch is accepted against IM-01 through IM-12 in §11. Live integration evidence is recorded separately for all three channels.

## 2. Existing Code and Change Locations

### 2.1 Verified Implementation

| Existing Location | Current Behavior | Change in This Effort |
| --- | --- | --- |
| `internal/domain/notification.go` | `NotificationBot` stores external Bot ID, project, enabled flag, model, and notification target | Add channel, enterprise scope, config version, and write policy |
| `internal/botinteraction/service.go` | Directly manages WeCom connection, enqueueing, model handling, and replies | Stage A refactored to orchestrate via channel interface; Stage C adds lease epochs and send recovery |
| `internal/botinteraction/socket.go` | WeCom send and ack waiting; errors previously returned as strings | Stage A changed to track whether write started and ack state, mapped to explicit send outcomes |
| `internal/botinteraction/progress.go`, `cards.go` | WeCom streaming progress and interactive cards | Stage A wrapped as optional capabilities of WeCom adapter |
| `internal/notification/service.go`, `provider.go` | Uses official `wecom-cli` to query chats and send notifications, reusing notification queue | Dispatch by channel; add proactive sending independent of receive connection for Feishu and DingTalk |
| `internal/repo/notifications.go` | `NotificationsRepo` stores config as JSON payload and scans rows on save to prevent duplicate enablement; deliveries already have `lease_token` | Add physical columns, config version, delivery key, and lifecycle transactions |
| `internal/repo/bot_credentials.go` | `UsersRepo` writes incoming secret verbatim by **config ID** into column named `ciphertext` | Introduce versioned credential encryption and key rotation |
| `internal/repo/bot_identities.go` | Two-phase binding, nonce digest, 15-minute TTL, unbind | Add config ownership, channel display, atomic rate limiting, and revocation linkage |
| `internal/repo/bot_interactions.go` | Queue, sessions, 45s connection lease, 10s renewal, reply persistence | Add epoch, conditional updates, sending stage, and stale-owner fencing |
| `internal/httpapi/bot_interactions.go` | `botExecutionUser` checks binding and project permissions; `generateBotReply` invokes assistant | Scope identity by channel, re-verify config before execution, pass read-only policy |
| `internal/httpapi/bot_identities.go` | Logged-in web confirmation; original sender submits confirmation code | Extend metadata, validate per config, multi-channel copy |
| `web/app/bots.js`, `web/bot-bind.js` | Bot management, delivery logs, binding confirmation page | Reuse existing pages; add channel, status, confirmation info, and resend actions |
| `docs/api/openapi.yaml` | Existing Bot, interaction, and binding APIs | Sync endpoint fields, error codes, and new operations |

The following facts have been verified line-by-line against `origin/main@e89cda9`. [Interactions Repo](../../internal/repo/bot_interactions.go) · [Credentials Repo](../../internal/repo/bot_credentials.go) · [Bot Chat Handler](../../internal/httpapi/bot_interactions.go)

| Item | Source Evidence & Revision Point |
| --- | --- |
| Reply writeback | `SaveBotReply` updates solely by interaction ID and `running` status without checking `RowsAffected`. Stage C adds ownership conditions and handles 0-row conflicts |
| Send completion | `MarkBotReplySent` directly transitions `ready` to `replied`. Stage C adds `sending` state and explicit outcome transitions |
| Credential storage | `putBotCredential` writes incoming secret verbatim and `BotCredential` returns it verbatim; row primary key is config ID. Stage B adds encryption envelope |
| WeCom fallback send | `service.process` calls `ws.send` directly after `ws.stream` fails. Stage A preserves this; Stage C classifies by delivery evidence, with user-visible changes accepted separately under IM-08 |
| CLI native session | `generateBotReply` generates `cliSessionID` per turn and discards the session ID returned by `runAssistantCLI`. Stage B creates the table and wires write points |
| Notification card ID | User-message interaction IDs derive from `BotMessageID(bot.BotID, msgid)` (external ID), whereas notification cards and detail interactions derive from `BotMessageID(bot.ID, "notification:"...)` (config ID). Both remain unchanged; `IdentityScope()` is used only for platform message deduplication |
| Duplicate enable guard | `SaveNotificationBot` first locks by external BotID in `bot_connections` via `lockBotDefinition`, then scans all config payloads. Stage B switches to unique `receive_slot` column; WeCom connection row key stays unchanged |
| Notification status | Existing `notification_deliveries.status` values: `pending`, `sending`, `sent`, `failed`, `cancelled`, `expired`, `awaiting_authorization`, `target_unavailable`. WeCom `waiting`/`failed` card notifications are marked `sent` once queued into interactions, with actual delivery status in the interaction record |
| Disable handling | Notification worker marks jobs `cancelled` if Bot is disabled on claim. Chat worker stops connection via `reconcile`, leaving interaction statuses unchanged |
| Migration numbers | `origin/main@e89cda9` already has `034_schedule_job_executions.sql` and `035_codebuddy_model_catalog.sql`. This plan uses 036 and 037; if target branch adds migrations before merge, shift accordingly and note in PR |

### 2.2 Structural Conventions

Follow the conventions in root `AGENTS.md`:

- **Repo ownership.** Notifications belong to `NotificationsRepo`, credentials and bindings to `UsersRepo`, interactions and connections to `BotInteractionsRepo`, and drafts and native session mappings to `AssistantRepo`.
- **Methods & collaboration.** New domain methods live on their owning Repo, with cross-domain collaboration via existing explicit injection. Shared `deps` holds only the gorm handle.
- **Handlers.** Grouped by domain ownership.
- **Frontend.** Follow layout, status badges, and design tokens for Bot management in `design.md`.

[Repository Conventions](../../AGENTS.md) · [Frontend Conventions](../../design.md)

Files added or modified are listed below. "(added in Stage A)" indicates already committed in Stage A.

```text
internal/botinteraction/
  channel.go                 Channel interface and event/reply/send-result types (added in Stage A)
  channel_wecom.go           Wraps existing socket / progress / cards (added in Stage A)
  channel_feishu.go          Feishu adapter (added in Stage E)
  channel_dingtalk.go        DingTalk adapter (Stage F)
  inbound.go                 Shared inbound validation, classification, persistence (added in Stage A)
  delivery.go                Reply state machine and recovery (added in Stage C)
  retention.go               Data retention (Stage H)
  service.go                 Orchestrates connections, claiming, and processing
internal/credcrypt/
  keyring.go                 AES-GCM credential encryption/decryption (added in Stage B)
internal/repo/
  dbtime.go                  Database time dialect functions (added in Stage B)
  notifications.go           Bot configs and notification deliveries
  bot_credentials.go         Credential storage
  bot_identities.go          Identity bindings
  bot_interactions.go        Connections, interactions, and conversations
  bot_native_sessions.go     Bot-to-native CLI session mapping, owned by AssistantRepo (added in Stage B)
internal/httpapi/
  notifications.go           Bot management
  bot_identities.go          Binding confirmation
  bot_interactions.go        Assistant entry point
  bot_interaction_records.go Conversation records and manual actions
web/app/bots.js
web/bot-bind.js
migrations/
  036_enterprise_im_channels.sql
  037_bot_binding_ownership.sql
scripts/im-sdk-probe/        Pinned SDK probe, standalone Go module (added in Stage A)
docs/
  im-channels.md             Configuration and integration guide
  api/im.md                  IM admin and usage APIs
  api/openapi.yaml
```

## 3. Single-Branch Development Workflow

All stages are completed on `feature/enterprise-im` and merged as a single PR. Each stage keeps 1-3 independently reviewable commits. Development uses an isolated worktree.

```bash
git fetch origin main
git worktree add -b feature/enterprise-im ../LoopForge-im origin/main
cd ../LoopForge-im
git rev-parse HEAD   # e89cda9804643d3631e77652d1bca47a079adb69
```

`AGENTFLOW_*` environment variables and `cmd/agentflow` naming follow existing repository conventions.

| Stage | Primary Commit Subject | Verifiable Outcome After Stage |
| --- | --- | --- |
| A | `refactor(im): define channel contracts and wrap wecom` | WeCom works via channel interface, existing regressions pass; mock channel covers receive, ack, and disconnect; pinned SDK probe verified |
| B | `feat(im): scope bot configs and encrypt credentials` | Channel config, physical columns, DB time functions, identity scoping, encryption, CLI session mapping writes, and manual migrations work |
| C | `fix(im): fence workers and persist delivery outcomes` | Failover fencing, send recovery, disable/delete semantics, manual resend, and records page work |
| D | `feat(im): bind channel identities and enforce read-only policy` | Two-phase binding and read-only business flow work |
| E | `feat(im): connect feishu private chats` | Real Feishu private chats complete enterprise confirmation, binding, queries, and replies |
| F | `feat(im): connect dingtalk stream chats` | Real DingTalk private chats pass the same acceptance plus reply expiration verification |
| G | `feat(im): deliver sop notifications across channels` | Proactive notifications sent across all 3 channels; optional WeCom web confirmation for writes; DingTalk expired replies resendable via proactive private chat |
| H | `docs(im): record rollout and acceptance evidence` | Retention policy, deployment guide, live acceptance, and final PR complete |

Stage checks use only already-implemented capabilities. Unintegrated channels display as in-development in the UI, and APIs return an explicit `channel_not_ready`. Feishu and DingTalk business messages share the same entry point, so Stage D read-only enforcement must be completed before Stage E.

## 4. Channel Contracts and Runtime Rules

### 4.1 Receive, Reply, and Proactive Send

Channel adapters live in package `internal/botinteraction` so the WeCom adapter can directly wrap existing unexported socket methods. Shared orchestration handles only domain events and send outcomes. The signatures below landed in Stage A (`channel.go`).

```go
type Channel interface {
    Kind() string
    Verify(context.Context, domain.NotificationBot, Credential) (Verification, error)
    Connect(context.Context, domain.NotificationBot, Credential, InboundSink) (Conn, error)
}

type Conn interface {
    Done() <-chan struct{}
    Reply(context.Context, OutboundMessage) SendResult
    Close() error
}

// Accepted=true indicates this event created a new interaction; duplicate events return Accepted=false with err == nil.
// Returning err instructs the adapter to send a failure ack per platform protocol so the platform redelivers.
type InboundSink func(context.Context, InboundEvent) (InboundAck, error)

// Proactive notifications are sent via app APIs; an instance only needs the notification delivery lease.
type PushSender interface {
    Push(context.Context, domain.NotificationBot, Credential, OutboundMessage) SendResult
}

type SendOutcome string

const (
    Delivered    SendOutcome = "delivered"
    NotDelivered SendOutcome = "not_delivered"
    Rejected     SendOutcome = "rejected"
    Unknown      SendOutcome = "unknown"
)

type SendResult struct {
    Outcome           SendOutcome
    Code              string
    Retryable         bool
    PlatformMessageID string
    SafeDetail        string
}
```

Version 2 had `InboundSink` returning only `error`; Version 3 added `InboundAck`. The reason is that WeCom must send the streaming receipt "Received, processing..." only after a new interaction is created, and never repeat it for duplicate events.

`InboundEvent` contains:

- **Message fields**: business message ID, platform event ID, sender, conversation, chat type, message type, text body, and quote reference;
- **Trusted event fields**: app identifier, enterprise scope, and reply route read by the adapter from trusted events;
- **WeCom-specific fields**: card action, delivery ID, card task ID, and request ID.

The server determines project, model, and permissions from the Bot config bound to the current connection and never trusts project info carried in events.

`OutboundMessage` contains:

- Internal interaction or delivery ID;
- Frozen target;
- Body text;
- Whether it is a final reply;
- Persisted `send_key`;
- Reply route.

Logs and public DTOs use only redacted information.

WeCom streaming progress and cards are provided via optional interfaces (`progressConn`, `cardConn`); Feishu and DingTalk use plain-text replies only in the first round.

`PushSender` is implemented by the channel object independently of `Conn`. In Stage A, WeCom's `Push` wraps the injected `wecom-cli` send function; the notification service continues calling `Provider` directly along the original path until Stage G switches to `PushSender`.

WeCom credential verification reuses `CLIProvider` signature authentication: Stage A adds `CLIProvider.Verify`, explicitly injected into the WeCom channel by `notification.New`. Verification calls only the auth endpoint without opening a transient receive connection, so it never kicks off an active receive connection.

### 4.2 Identity and Connection Scope

`botId` in JSON remains the external app identifier. A new field `channel` is added with values `wecom`, `feishu`, and `dingtalk`.

| Identifier | Legacy WeCom | Feishu & DingTalk |
| --- | --- | --- |
| Config ID | `NotificationBot.ID` | `NotificationBot.ID` |
| External ID | Original `BotID` | App ID / Client ID |
| Identity scope `IdentityScope()` | Original external Bot ID | Internal config ID |
| Platform message dedup | `BotMessageID(bot.IdentityScope(), messageID)` | `BotMessageID(bot.IdentityScope(), messageID)` |
| Internal card interaction ID | Keep `BotMessageID(bot.ID, "notification:"...)` | No cards in first round |
| Conversation ID | Keep existing derivation (internal config ID, chat type, Chat ID) | Same derivation function |
| Receive slot `ReceiveSlot()` | Stable hash of channel + external ID | Stable hash of channel + external ID |
| Connection lease `LeaseKey()` | Original external Bot ID | Receive slot value |

`ReceiveSlot` uses `channel + ":" + hex(sha256(externalID))`, well under the 191-char column limit. This unique column is populated only when `enabled && interactionEnabled`, and SQL `NULL` otherwise.

**Immutable fields after creation**: config ID, channel, external app ID, and project. Enterprise scope is confirmed first per §8.2 and §8.3 and becomes immutable once `locked`.

- Use the update endpoint to change name, model, enabled flags, or rotate the Secret for the same app.
- Switching projects or apps requires creating a new configuration and rebinding.
- Submissions from old clients omitting `channel` are treated as WeCom; new clients must submit `channel` explicitly.

Reading bindings, creating challenges, confirming, unbinding, deduplicating platform messages, and assistant execution all call `IdentityScope()`. Legacy WeCom bindings remain accessible under the original key.

`bot_connections.bot_id` stores `LeaseKey()`:

- WeCom rows store the original external Bot ID;
- Feishu and DingTalk rows store `ReceiveSlot()`, i.e., `channel:hex(sha256(externalID))` (for DingTalk, `dingtalk:<lowercase SHA-256 hex of Client ID>`).

Acquiring, renewing, releasing, querying connection status, and locking by connection row in §7.1 all pass `bot.LeaseKey()`. Meanwhile `bot_interactions.bot_id` continues storing the internal config ID. These two columns represent connection lease and config ownership respectively and must not be mixed.

### 4.3 Configuration, Credentials, and Reconnection

**Save flow.** Secret verification runs outside the database transaction. Save requests carry an expected `configVersion`; inside the transaction, lock the config row first per §7.1 lock order, compare versions, and atomically update config and ciphertext; version mismatch returns `409 config_changed`.

**Two version numbers.** Both are physical columns on `notification_bots` and mirrored in payload for display:

| Version | Incremented When | Not Incremented When |
| --- | --- | --- |
| `config_version` | Every successful config write: name, model, enabled flags, write policy, enterprise lock, target change | Recording candidate fields like `tenantCandidate` |
| `credential_version` | Secret changes only | — |

**Reconnect checks connection-relevant fields only.** The receiver service compares a fingerprint of: channel, external app ID, `credential_version`, `enabled`, and `interaction_enabled`. Only when this fingerprint changes is the old connection closed and reconnected. Existing `reconcile` used `UpdatedAt`; Stage B switches to comparing this fingerprint.

Consequently, enterprise locking and changing name or model only increment `config_version` without triggering a reconnect; subsequent events or turns validate against the new values. Outbound sends re-read the config and current credentials each time.

Disable and delete state handling are detailed in §7.2. Deleting a Bot also revokes that config's challenges and bindings inside the transaction. For legacy WeCom bindings linked by external ID, check first whether any other retained config shares the same identity scope. Secrets and session Webhooks in historical records are removed during cancellation or terminal cleanup.

## 5. Data Model, Credentials, and Migrations

### 5.1 Incremental Columns

| Entity or Table | Proposed New Columns & Constraints |
| --- | --- |
| `notification_bots` | Physical columns: `channel`, `external_app_id`, `tenant_key`, nullable unique `receive_slot`, `enabled`, `interaction_enabled`, `config_version BIGINT NOT NULL DEFAULT 0`, `credential_version BIGINT NOT NULL DEFAULT 0`. Payload mirrors channel, enterprise name, `tenantState`, `tenantCandidate` (candidate event ID, received time, credential version at the time), confirmer & confirmation time, `writeApproval`. Physical columns and payload are written in the same transaction; ownership checks read physical columns only |
| `user_bot_credentials` | Keep existing columns; switch ciphertext to versioned envelope format |
| `bot_connections` | `epoch BIGINT`, `lease_until_us BIGINT`, failover count, last event time, auth failure count, ignored group message count; keep legacy owner and `lease_until` columns for display only |
| `bot_interactions` | `project_id` (records-page authorization snapshot), `lease_owner`, `lease_epoch`, `config_version`, `platform_event_id`, `platform_message_id`, `msg_type`, `content_length`, encrypted `reply_route`, `route_expires_at_us`, `send_key`, `delivery_generation`, `send_started_at_us`, `send_attempts`, `undelivered_retries`, `next_send_at_us`, `send_lease_until_us`, `resent_by`, `confirmed_by`, `confirmed_at`, `receipt_source`, `terminal_reason` |
| `bot_conversations` | Target metadata needed by current channel, `target_verified_at`, prompt rate-limit window and count. Authorized URLs stored encrypted separately |
| `bot_user_bindings` | `config_id`, keeping original identity primary key. Required for new channels; backfilled via verification for legacy WeCom |
| `bot_binding_challenges` | `config_id`, `channel`, `sender_mask`; keep existing nonce/code hashes and TTL |
| `notification_deliveries` | `send_key`, `delivery_generation`, `send_started_at_us`, `send_lease_until_us`, `platform_message_id`, send outcome classification, `confirmed_by`, `confirmed_at`, `receipt_source`; continue using `lease_token` |
| `bot_pending_drafts` | Stage G WeCom web confirmation drafts: user, config, project, action summary, frozen params, TTL, status, execution key. Methods owned by `AssistantRepo` |
| `bot_native_sessions` | Created and written in Stage B: config, project, platform user, conversation, interaction, engine, requested session ID, native session ID, server storage scope, relative log path, lifecycle and cleanup status. Methods owned by `AssistantRepo` |

Indexes:

- `idx_bot_queue` covers config, status, and `next_send_at_us`; dedicated indexes for pending-status queries and records page.
- Message bodies use utf8mb4.
- Identifier equality uses stable derived keys or binary comparison to avoid case folding.

#### Interaction Status Enum (`bot_interactions.status`)

| Status | Meaning | Terminal |
| --- | --- | --- |
| `queued` | Enqueued, waiting for execution | No |
| `running` | Model or card action currently executing on lease-holding worker | No |
| `ready` | Reply body saved, waiting to send (including replies staged while Bot is disabled) | No |
| `sending` | Claimed for sending; network call may be in flight | No |
| `replied` | Platform confirmed delivery, or admin manually confirmed receipt (`receipt_source=manual`) | Yes |
| `reply_failed` | Platform explicitly rejected, explicitly not delivered after exhausting retries, or reply route expired | Yes, can manually resend |
| `reply_unknown` | Delivery outcome cannot be confirmed, awaiting manual verification | Yes, can manually confirm or resend |
| `cancelled` | Cancelled before execution, or cancelled mid-execution due to disable/delete | Yes |

Existing `ExpireBotCard` marks expired cards as `replied` with a reason; that behavior remains unchanged.

#### Notification Status Enum (`notification_deliveries.status`)

| Status | Meaning | Terminal |
| --- | --- | --- |
| `pending` | Waiting to send or retry | No |
| `sending` | Claimed for sending | No |
| `sent` | Platform confirmed delivery, manually confirmed received, or WeCom card handed to interaction queue | Yes |
| `failed` | Platform explicitly rejected, or retries exhausted | Yes, retryable |
| `send_unknown` | Delivery outcome cannot be confirmed, awaiting manual verification (new) | Yes, can manually confirm or resend |
| `awaiting_authorization` | Channel authorization expired | No, retries after authorization recovers |
| `target_unavailable` | Target unavailable | Yes, retryable |
| `cancelled` | Bot disabled or deleted, source deleted, or project mismatch | Yes |
| `expired` | Older than 24 hours, or waiting node already advanced | Yes |

Notifications do not use interaction `reply_*` status names. Frontend badges and queries follow each table's respective enum.

### 5.2 Database Time

All leases, send windows, retry times, and route expirations **use database time for both writes and comparisons**; the Go process wall clock is used only to decide when to cancel early locally.

- **Storage format.** These fields are stored as epoch microseconds in `BIGINT` columns suffixed with `_us`, avoiding formatting and timezone comparison discrepancies between MySQL `DATETIME` and SQLite text timestamps.
- **Dialect function.** `internal/repo/dbtime.go` provides `dbNowUS(db)`, returning the SQL expression for the current dialect:
  - MySQL: `CAST(UNIX_TIMESTAMP(NOW(6)) * 1000000 AS SIGNED)`, independent of session timezone;
  - SQLite: `CAST(ROUND((julianday('now') - 2440587.5) * 86400000000.0) AS INTEGER)`.
- **Both writes and checks stay in SQL.** Write using `SET lease_until_us = <dbNowUS> + 45000000`, and check using `lease_until_us > <dbNowUS>`. Go never passes current timestamps as parameters.
- **Tests.** Stage B includes dedicated tests for this function covering SQLite writes, comparisons, sub-second boundaries, and `OpenTest` time injection; MySQL tests cover the same assertions. Controllable clock tests swap the `dbNowUS` expression for a fixed value.
- **Display columns.** Existing `DATETIME` columns (such as `lease_until`) are kept and written in the same statement strictly for display and compatibility, never for comparisons.

### 5.3 Credential Encryption

`internal/credcrypt` uses standard library AES-256-GCM with a random nonce generated per encryption.

**Key configuration.** Injected via `AGENTFLOW_CREDENTIAL_KEYS` in the format `kid:base64(32-byte-key)[,kid:base64(32-byte-key)]`; the first key is the active write key.

**Ciphertext format.** Encoded as `lf1:<kid>:<base64(nonce || ciphertext)>`. Credential content is serialized as `{"secret":"..."}`, with AAD encoding config ID and channel. Session Webhook AAD encodes config, interaction ID, and field purpose.

**Read/write rules:**

- Legacy plaintext remains readable and is marked "Pending migration" on the admin page.
- Values prefixed with `lf1:` must parse as ciphertext; decryption failure returns an error directly.
- New writes require a valid key; missing key returns `503 credential_key_missing`.

**Migration command.** Add ops subcommand `-credential-action status|reencrypt` to migrate legacy plaintext or old-`kid` ciphertexts item by item via explicit command, logging succeeded, skipped, and failed counts. The command is idempotent. Key parsing and Repo injection use existing wiring entry points; logs record only `kid` and counts.

### 5.4 Manual Migration Order

Follow `AGENTS.md` conventions for incremental DDL and manual data migrations. Production MySQL is the acceptance database; SQLite `OpenTest` is used for service tests.

1. **Backup and read-only inspection.** Back up database and old binary. Run read-only checks first to list duplicate enabled WeCom configs, orphaned bindings, and bindings with indeterminate ownership.
2. **Stop old replicas, start new version in maintenance mode.** Stop **all** old-version replicas first. `AGENTFLOW_BOT_WORKERS_ENABLED` is newly added in Stage B and unknown to old binaries, so old binaries cannot be paused via this flag. Then start one new-version instance with `AGENTFLOW_BOT_WORKERS_ENABLED=false`. While disabled:
   - Neither chat nor notification background workers start;
   - Bot config write APIs return `503 bot_maintenance`;
   - Startup incremental DDL adds missing tables, columns, and indexes, with `receive_slot` initially `NULL`.
3. **Run `036` backfill.** Populate channel, external app ID, receive slot, physical enabled columns, and version columns. Legacy rows without a channel default to WeCom. Resolve duplicate slots before backfilling; script rolls back on failure.
4. **Run `037` ownership queries.** Unambiguously matched rows backfill `config_id` on bindings and challenges. Records sharing a legacy WeCom identity across multiple configs are listed for manual confirmation against the actually enabled config.
5. **Re-encrypt credentials.** Configure identical Keyrings on all replicas, run explicit `reencrypt`, and verify counts.
6. **Resume service.** Restart all new-version replicas with `AGENTFLOW_BOT_WORKERS_ENABLED=true`. Verify WeCom first, then enable Feishu and DingTalk in order.

**Additional script notes:**

- `036` also completes baseline DDL for `bot_native_sessions` and project ownership snapshots on interactions.
- `037` outputs separate "verifiable mapping" and "pending review" lists for historical native sessions; records lacking sufficient mapping evidence are marked pending review.
- Scripts check column existence before referencing columns; DDL and backfill execute in stages and abort on error.
- MySQL version compatibility is verified against target test images, generating explicit manual DDL from schema checks.
- Record table row counts, binding ownership counts, and conflict counts before and after migration.

**Upgrade and rollback.** Once upgraded, all running replicas use the new lease protocol. After credentials are encrypted, any rollback binary must possess the same decryption capability; to roll back to an even older version, restore the pre-upgrade backup and reconcile new business data created after the maintenance window.

## 6. Inbound, Binding, and Business Permissions

### 6.1 Shared Inbound Pipeline

Processing pipeline: `SDK event -> validate current config & app/enterprise -> classify -> transactional enqueue -> platform ack -> worker execution`. Stage A already extracted "interaction creation and enqueueing from events" into `Service.accept` in `inbound.go`; WeCom, mock channel, and later Feishu and DingTalk adapters all pass through this entry point.

**Ack deadline.** The Feishu handler performs only validation and a bounded DB transaction so it stays well within the ~3-second official ack window, using a short timeout for enqueueing.

**Ack outcome.** Successful inserts and duplicate events both ack normally. If DB write fails, the handler returns an error; the pinned Feishu SDK responds 500 accordingly, prompting platform redelivery (see §8.2). [Feishu Long Connection](https://open.feishu.cn/document/ukTMukTMukTM/uYDNxYjL2QTM24iN0EjN/event-subscription-configure-) · [Feishu Event Redelivery](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/event-subscription-guide/event-subscriptions)

**Deduplication.** Business deduplication key is `IdentityScope + platform business message ID`; platform event ID is stored separately for troubleshooting. Even if platform redelivers with a different event ID, the same business message runs only once. Receipt notices are also sent via persistent records using a distinct key from the final reply.

**Input limits:**

- Text limit for new channels is tentatively 8,000 Unicode characters.
- Non-text and oversized inputs record only type and length and reply with rate-limited prompts; classification happens before entering the assistant.
- WeCom keeps existing input and history limits.
- Conversations for the same Bot are processed serially per conversation.

### 6.2 Two-Phase Binding

1. Unbound private-chat sender receives `/bot-bind.html#request=<nonce>`. The server stores only the hash of the nonce, valid for 15 minutes.
2. The web page authenticates via existing `/api/auth/current` and displays channel, Bot name, project, masked sender, and the target account to bind.
3. After user confirmation, the page issues a same-origin POST to `/api/bot-bindings/claim`. The server stores a short-lived confirmation code digest and displays `/bind <code>`.
4. User sends the confirmation code in the original IM. The adapter reads the sender from a trusted event on that Bot; shared logic checks config scope, original sender, TTL, and code digest, then writes the binding and consumes the challenge in one transaction.
5. Upon binding success, the user is prompted to resend their business request. Challenges, confirmation codes, and binding commands are stripped before entering the model or conversation history.

**Unbinding and re-checks.** Keeps existing `/unbind` command and unbind controls in Personal settings. Both status and claim APIs re-verify: config exists, Bot is enabled, current account is valid, and project access is held. The binding page accepts only same-origin write requests, authorized via web login session.

**Rate limits:**

- Prompt messages default to max 3 per 10 minutes; user-initiated new link requests max 1 per minute; counters use atomic updates.
- When an active challenge exists, prompt the user to check the previous link.
- Because only the hash of old links is stored, they cannot be regenerated; requesting a new link invalidates the old challenge and creates a new one.

### 6.3 Business Execution and Read-Only Enforcement

`botExecutionUser` reads the current config and binding on every turn, checking: user existence, Bot state, project membership permissions, and config version. Every tool invocation still goes through the platform's existing permission checks. Binding validity and tool authorization are re-validated at the execution boundary to cover unbinding or permission revocation mid-execution.

Stage D adds an explicit read-only flag to `assistantExecMode`, threaded through tool catalog, tool gateway, and terminal draft handling:

- **Platform tools.** Read-only tools stay open per project permissions; write tools are rejected consistently in both tool catalog and execution gateway.
- **External MCP and native tools.** Classified by actual capability, exposing only verified read-only capabilities. CLI commands, file writes, and other write-capable tools are unconditionally rejected in read-only mode.
- **Write drafts.** When the model produces a write draft, reply "Please confirm this action on the platform page". In the first round, new channels support status queries only via the read-only assistant.
- **Model credentials.** Use the bound user's own model credentials; if unconfigured, prompt the user to configure their key rather than falling back to the Bot creator's identity.
- **Prompt boundaries.** Model input preserves role hierarchy and original user message, using input tags in prompts to distinguish material sources. Write permissions and target validation are enforced server-side, never relying on prompts.

Verify the above policies with three real project query types: project status, LOOP progress, and personal to-dos. Initial live acceptance uses regular project member accounts.

## 7. Connection Leases and Send State Machine

### 7.1 Lock Ordering, Connections, and Interaction Ownership

**Lock order is fixed as: config -> connection -> interaction/delivery.** When locking multiple rows in the same table, lock in ascending primary key order. All ownership-conditioned writes (saving reply, starting send, writing send outcome, writing card task ID, switching conversation, recovery, disable, delete, manual resend, manual confirmation) execute in a single transaction following these steps:

1. `SELECT ... FROM notification_bots WHERE id = ? FOR UPDATE`: read physical columns `enabled`, `interaction_enabled`, and `config_version`.
2. `SELECT ... FROM bot_connections WHERE bot_id = <bot.LeaseKey()> FOR UPDATE`: check `owner`, `epoch`, and `lease_until_us > <dbNowUS>`. Delete, disable, and manual actions have no connection owner, so they lock without comparing owner.
3. Conditionally update the interaction or delivery row and check `RowsAffected`.

```sql
-- Step 3 example (MySQL); Steps 1 and 2 already hold locks in the same transaction
UPDATE bot_interactions
SET status = ?, updated_at = ?
WHERE id = ?
  AND status = ?
  AND lease_owner = ?
  AND lease_epoch = ?;
```

If any condition in Steps 1 or 2 fails, or Step 3 updates 0 rows, return `ErrLeaseLost` or an explicit status conflict, and the execution loop immediately halts local work. SQLite lacks row locks and serializes via database-level write locks; `r.locking(tx)` omits clauses on SQLite with equivalent test semantics. The Stage C review checklist verifies lock order on every write path; MySQL tests interleave "delete" and "save reply" across two concurrent transactions to confirm no deadlocks.

**Connection leases.** Keep 45s TTL and 10s renewal, using database time for writes and checks per §5.2.

- Atomically increment `epoch` on owner change or reclaim after lease expiration; keep `epoch` unchanged when the same valid owner renews.
- Record `lease_owner`, `lease_epoch`, and `config_version` when claiming an interaction. Connection-related Repo methods consistently key by `bot.LeaseKey()`; config filters when claiming interactions use `bot.ID`.

**Renewal failure and recovery.** When a receiving replica fails to renew, it closes the connection and cancels model and send contexts. On recovery:

- `running` records under an old epoch get the existing message "Execution was interrupted; please check the result";
- `ready` records proceed to deliver their saved replies.

### 7.2 Reply Sending, Retries, and Terminal States

```text
queued -> running -> ready -> sending -> replied
             └─interrupted─> ready (interruption notice)

sending -> confirmed NotDelivered, retries remaining -> ready (next_send_at_us, keep body & key)
sending -> confirmed NotDelivered, retries exhausted -> reply_failed (undelivered_exhausted)
sending -> explicitly Rejected by platform           -> reply_failed
sending -> Unknown (Feishu, within window)           -> ready (same key, backoff within window)
sending -> Unknown (Feishu expired / WeCom / DingTalk) -> reply_unknown
ready   -> reply route expired                       -> reply_failed (route_expired)
reply_unknown / reply_failed -> manual resend        -> ready (generation + 1, new key)
reply_unknown -> manual confirm received             -> replied (receipt_source=manual)

queued  -> disable / delete -> cancelled (bot_disabled / bot_deleted)
running -> disable / delete -> cancelled, plus cancel signal to local task; execution log retained
ready   -> disable          -> stay ready (staged, not claimed while disabled)
ready   -> delete           -> cancelled (bot_deleted, body retained on records page)
sending -> disable / delete -> reply_unknown (bot_disabled_during_send / bot_deleted_during_send)
```

**Two automatic retry tracks handled separately:**

| Outcome | Basis | Handling |
| --- | --- | --- |
| `Delivered` | Platform confirms reply succeeded | Mark `replied`, save receipt. Indicates only that platform confirmed sending |
| `NotDelivered` | Evidence shows request was not submitted, or platform explicitly states unsent and retryable | **Retry by count**: up to 3 automatic retries after initial failure at 5s, 30s, and 2m intervals, tracked in `undelivered_retries`; transitions to `reply_failed` (`failed` for notifications) when exhausted. Uniform across all channels; retries reuse the same key |
| `Rejected` | Platform explicitly rejects | Transition directly to `reply_failed` with safe error code. Verified rate-limit codes or refreshable auth errors are treated as `NotDelivered` |
| `Unknown` | Request may have been written: read ack timeout, network drop, or process exited during send | **Feishu**: recover by fixed key and time window (§7.3) without incrementing `undelivered_retries`; transition to `reply_unknown` at window expiry. **WeCom, DingTalk**: transition directly to `reply_unknown` (`send_unknown` for notifications) |

Send steps:

1. Claim a `ready` record, re-verifying binding, project, current config, and reply route. Re-verification checks current config for valid app identity, enterprise scope, and enabled status, without requiring equality with the `config_version` at reply generation. This allows replies staged while disabled to send once re-enabled.
2. Atomically write per §7.1 lock order: `sending`, initial `send_started_at_us` for the current generation (only if null), attempt count, and short `send_lease_until_us`. `send_key` is already persisted when the reply is first generated.
3. Call SDK only after transaction commits; network calls stay outside transactions. Single-send timeout is 10s; require at least 15s remaining on the connection lease before sending.
4. Classify outcome from platform receipt and request evidence, then conditionally write back result and platform message ID.

**Delivery evidence.** Requests may be partially written on `WriteJSON` errors; HTTP 5xx can also occur after the platform has processed the request. Classification therefore relies on actual request evidence rather than error type. Existing WeCom behavior of "proactively re-sending once on stream failure" is restricted starting in Stage C to invoke fallback send only when non-delivery is confirmed.

**Send window on failover.** When an interaction in `sending` is taken over by a new owner, preserve its existing send lease window. The new owner waits until the prior send lease expires plus a clock-skew margin before performing platform idempotent recovery or marking pending verification. External IM APIs cannot inspect database epochs, so send windows, fixed keys, and unknown states work together to prevent duplicate sends.

**Disable and delete.** Both transactions follow lock order:

- **Late writebacks.** If success writeback commits first, interaction keeps `replied` and notification keeps `sent`; if disable/delete commits first, `sending` records transition to `reply_unknown` or `send_unknown`. Late writebacks from stale workers fail on status, lease, or config checks and halt, logging the late receipt to a separate audit record.
- **Pending-verification records after delete.** Can still be manually checked and confirmed received; manual resend returns `409 bot_deleted`. Delete transaction clears reply route, send lease, and stale writeback credentials while retaining body, generation, key, and existing receipts. Interaction records retain a project ownership snapshot so project admins can still view them on the project records page.
- **Replies staged while disabled.** Records page displays "Staged while disabled". After re-enabling, replies with valid routes send normally, while expired ones transition to `reply_failed` (`route_expired`).
- **Effect of disable on notifications.** Preserves existing behavior: if disabled when claimed, mark `cancelled`; if already `sending`, transition to `send_unknown`.

### 7.3 Fixed Keys and Manual Handling

**Fixed key.** Persist a random UUID or equivalent opaque key when a reply is first generated. Automatic retries read the same key, body, and target from the database.

**Feishu recovery window.** Feishu's `uuid` parameter provides a 1-hour request deduplication window; this proposal caps recovery for the current generation at `initial send_started_at_us + 55 minutes`:

- **Clock.** Initial timestamp is written by DB time, and recovery/retry eligibility is evaluated by the same DB clock. Automatic retries, connection failovers, and process restarts do not reset this value.
- **Pre-send check.** Re-check the window before every SDK call, requiring the single-request timeout to fit within the cap as well.
- **Backoff.** Back off at 5s, 30s, and 2m inside the window, then at most once every 2m; transition to `reply_unknown` upon reaching the deadline.

[Reply deduplication field in pinned Feishu SDK](https://github.com/larksuite/oapi-sdk-go/blob/v3.13.0/service/im/v1/model.go)

**SDK internal retries.** Adapters explicitly configure SDK and HTTP client retry policies so underlying retries reuse the same key. Sends lacking platform idempotency let the shared state machine decide retries and disable SDK automatic resends.

**Records page actions.** Lacking verified platform idempotency on WeCom and DingTalk, `Unknown` always transitions to `reply_unknown`. The records page offers separate "Confirm received" and "Resend" actions, with "Resend" clearly warning of potential duplicates.

**Manual resend:**

- Accepts only `reply_unknown` or `reply_failed` records.
- Inside transaction, validates: operator permissions, valid Bot and binding, and available target/route.
- When valid: set status to `ready`, increment `delivery_generation += 1`, generate a new key, reset `send_attempts`, `undelivered_retries`, and `next_send_at_us`, and clear `send_started_at_us` for the new generation (populated by DB upon first entering `sending`).
- Record operator and reason, deliver only the saved reply, and let normal send workers claim it.
- Request action key deduplicates state updates so duplicate clicks return the same generation.

**Manual confirm received:**

- Transitions interaction from `reply_unknown` to `replied`, and notification from `send_unknown` to `sent`.
- Records `confirmed_by`, DB time `confirmed_at`, and `receipt_source=manual`; UI displays "Manually confirmed".
- Related audit fields are added to both interaction and notification models in Stage C.

**Conflict responses.** When Bot is deleted, manual resend returns `409 bot_deleted`; when route is expired, returns `409 route_expired`. Expired DingTalk replies can switch to proactive private-chat resend starting in Stage G; see §9.2.

## 8. Implementation Details Across Three Channels

### 8.1 WeCom

**Receive.** Starting in Stage A, `channel_wecom.go` wraps `dial`, `socket.request`, `stream`, and card updates. `socket.request` errors now carry the send phase and classify as:

| Condition | Classification |
| --- | --- |
| Failed before writing out | `NotDelivered` |
| Write failure, or ack timeout / connection close / context cancel after write | `Unknown` |
| Platform returned non-zero error code | `Rejected` |

Stage A only maps classification results back to existing behavior, keeping user-visible behavior unchanged:

- `Delivered` marked sent;
- `Rejected` marked send failed;
- Other cases disconnect, reconnect, and resend `ready` records later;
- Still performs one fallback send after stream failure.

**Proactive notifications.** Continue using official CLI chat discovery, target validation, and authorization status.

**Compatibility regressions pin the following:**

- Derived legacy external Bot IDs, binding IDs, message IDs, and lease keys;
- Private chats, group chats, `@` mentions in groups, new-session commands, and streaming progress;
- Server task IDs and operator authorization checks for `waiting`/`failed` notification cards;
- Target discovery, expired-auth handling, and final text for proactive notifications;
- Same-key platform acks, connection drops, unknown send outcomes, and manual resends.

### 8.2 Feishu

**Dependency version.** Official `github.com/larksuite/oapi-sdk-go/v3@v3.13.0`. Verified in Stage A with the probe module under Go 1.26.11:

- `ws.Client.Start(ctx)` blocks and returns `context canceled` upon context cancellation;
- Provides `Close` and `CloseAndWait`;
- When event handler returns an error, SDK replies 500 and platform redelivers;
- `ReplyMessageReqBody.Uuid`, `CreateMessageReqBody.Uuid`, and `tenant/v2` `Query` all compile;
- govulncheck v1.9.0 reported zero vulnerabilities.

The dependency is added to the main module's `go.mod`, `go.sum`, and `THIRD_PARTY_NOTICES.md` when first actually used in Stage E, preventing `go mod tidy` from pruning an unused dependency. [Feishu Go SDK](https://github.com/larksuite/oapi-sdk-go)

| Aspect | Implementation Convention |
| --- | --- |
| App | Enterprise self-built app with bot, private chat receive, and send permissions enabled, published to pilot members |
| Verify | Fetch `tenant_access_token` with App ID / Secret to validate credentials. Enterprise ownership enters `awaiting_confirmation` and locks via the flow below |
| Enterprise info helper | Call `GET /open-apis/tenant/v2/tenant/query` with app token (official "Get enterprise info" API, usable by self-built apps, 1000 req/min limit). Pinned SDK `Tenant` model contains `tenant_key`, enterprise name, and `display_id`. Result is auxiliary info shown alongside event candidates on the confirmation page; API errors (e.g., `1184001` no permission) do not block the flow. Required permissions follow Open Platform console display |
| Connect | Official long-connection client + message event dispatcher with `WithAutoReconnect(false)`, letting shared connection loop manage reconnects. Close `Conn.Done()` when `Start` returns; `Close` calls `CloseAndWait` |
| Events | `header.app_id`, `header.tenant_key`, `event_id`, `message_id`, `sender.open_id`, `chat_id`, `chat_type`, `message_type`, text JSON |
| In-thread reply | Message Reply API passing original `message_id`, text, and persisted `send_key` (as `uuid`) |
| Proactive notification | Message Create API targeting the Bot's currently verified target with an independent delivery key |
| Auth & rate limits | Extract platform error codes from SDK responses and build an explicit retryable allowlist; conservatively halt auto-resend on unknown error codes and surface diagnosable reasons |

**Enterprise confirmation flow (`tenantState`).** Feishu and DingTalk share these states: `awaiting_confirmation` -> `locked`, or `conflict` on mismatch.

1. After passing Verify, new config saves `tenantState=awaiting_confirmation`. Receive config occupies the unique ReceiveSlot normally so the connection can receive enterprise discovery events. Admin page displays "Awaiting enterprise confirmation".
2. From the SDK connection authenticated with current credentials, the adapter reads the first message event with matching App ID and non-empty `tenant_key`, saving `tenantCandidate`, event ID, received timestamp, and credential version at that time. **Writing candidate fields does not increment `config_version`.** Processing for that event stops here:
   - Neither binding nor business interaction is created;
   - Replies to the sender via a persistent prompt record: "Bot is completing enterprise confirmation; please resend your message shortly."
   - If a conflicting candidate value appears, state moves to `conflict`, showing conflict diagnostics until an admin restarts discovery.
3. Bot admin confirms the candidate enterprise on a same-origin page: POST `/api/notification-bots/:id/tenant/confirm` with candidate value and `configVersion`. Transaction checks candidate source, current credential version, and admin permission, then writes pinned `tenant_key`, confirmer, and DB confirmation time, sets state to `locked`, and increments `config_version`. Because Step 2 left the version unchanged, the admin page's version stays valid; locking also triggers no reconnect (see §4.3).
4. Once locked, prompt the test user to resend their business message. Every subsequent event must match the pinned value. Rotating credentials for the same app preserves the locked scope and continues checking event ownership. Changing apps or locked enterprise scope requires creating a new config.
5. Stage E adapter, HTTP, and live tests cover: pre-discovery, candidate captured, concurrent confirmation, credential rotation, and post-lock cross-enterprise message rejection. Bots with valid tokens not yet locked persistently show "Enterprise pending confirmation" in UI and API.

Feishu event fixtures must cover: enterprise or app mismatch, different delivery IDs for the same message, app-scoped `open_id`, short transaction failure, and SDK shutdown. Keep app scoping when receiving `open_id`. [Feishu Identity Scope](https://open.feishu.cn/document/platform-overveiw/basic-concepts/user-identity-introduction/introduction)

### 8.3 DingTalk

**Use only part of the SDK.** Dependency is official `github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1`, the latest stable release alongside `v0.9.2-beta.1`. Stage A probe verification uncovered the following issues, so **Stage F does not use the SDK's `StreamClient` connection loop or `ChatbotReplier`**:

| Issue | Evidence | Impact |
| --- | --- | --- |
| Unrecovered panic exits process if a frame arrives after heartbeat timeout | In probe, server withheld pong and pushed a text frame after 10s; child exited with `send on closed channel` (exit 2). Cause: `processLoop` closes `readChan`/`closeChan` on exit while read goroutine and pong timeout goroutine still write to them | Crashes entire host process, disrupting all projects |
| `Start` connects without context | Internally calls `dialer.Dial` instead of `DialContext` | Can hang on shutdown |
| Auto-reconnect loops infinitely with `context.Background()` | `reconnect` implementation | May reconnect after `Close`, creating zombie connections |
| `ChatbotReplier` uses default redirect policy, fixed 5s timeout, and never closes 200 response body | `ReplyMessage` implementation | Violates "no redirects" rule and leaks connections |

Stage F adopts only verified, side-effect-free parts of the SDK:

- `payload.ConnectionEndpointRequest/Response` for endpoint lookup (built with a custom request during implementation: SDK's `GetConnectionEndpoint` hangs off `StreamClient` with default transport and redirect policy, violating this section's HTTP conventions);
- `payload` package to parse DataFrames and build ack frames;
- `chatbot.BotCallbackDataModel` to parse events.

WebSocket read/write loop, heartbeat, and reconnection are implemented by the adapter using `gorilla/websocket v1.5.3` already in the main module, matching WeCom connection lifecycle.

Session Webhooks and proactive sends use a custom HTTP client: redirects disabled, explicit timeouts, and bounded response reads. Re-evaluate switching back to the SDK loop only if upstream fixes these issues in a stable release.

**Credential check.** The SDK provides no access token API, so Verify calls official `POST https://api.dingtalk.com/v1.0/oauth2/accessToken` directly. [DingTalk Stream Go SDK](https://github.com/open-dingtalk/dingtalk-stream-sdk-go)

| Aspect | Implementation Convention |
| --- | --- |
| Verify | Validate Client ID / Secret with official `accessToken` endpoint |
| Enterprise confirmation | Reuses §8.2 `tenantState`. Admin must manually enter enterprise `CorpId`, saved as expected value in `awaiting_confirmation`. When the first trusted event's enterprise field matches expected value, automatically transitions to `locked`, records event ID and DB time, sets confirmer to the admin who entered `CorpId`, and increments `config_version`; on mismatch, transitions to `conflict`, skips business execution, and waits for admin correction and re-discovery. Messages during confirmation receive the same prompt as Feishu |
| Connect | Custom Stream read/write loop registering the bot callback topic; replies with success ack frame after event persists, or error frame if DB write fails |
| Sender | Prefer verified `senderStaffId` combined with current enterprise scope; if missing, reject business execution and log diagnostics |
| Events | `msgId`, `conversationId`, `conversationType`, `chatbotCorpId`, `senderCorpId`, `msgtype`, `text.content` |
| App ownership | Bound to current app's connection. When raw platform event includes `robotCode`, parse and verify it; fields not exposed by SDK model are covered by raw payload parsing tests |
| Session reply | Store encrypted `sessionWebhook` and `sessionWebhookExpiredTime` (interpreted in ms and converted to `route_expires_at_us`); leave timeout safety margin before sending |
| Expiration | Save business result, record reason "Session reply authorization expired", status `reply_failed` (`route_expired`), viewable on records page |
| Proactive notification | Uses official bot private-chat proactive send API to verified employee targets in this enterprise, independent of `sessionWebhook` |

`v0.9.1` public event model does not define `robotCode`, so app ownership verification relies on actual connection context and raw event contracts. Exact correspondence between `chatbotCorpId` format and configured `CorpId` is recorded in the channel guide after live pilot verification. [Pinned DingTalk Event Model](https://github.com/open-dingtalk/dingtalk-stream-sdk-go/blob/v0.9.1/chatbot/model.go)

Session Webhooks accept only platform HTTPS URLs provided by trusted Stream events: validate allowed host and path, forbid redirects, and fix HTTP method and content. Neither user input nor model output can supply this URL. Authorized URLs are purged per data retention policy once sending reaches a terminal state.

## 9. Assistant and Proactive Notifications

### 9.1 Assistant Integration

In the first round, new channels enter the existing assistant via `generateBotReply`, reusing `openAssistantToolSession`, `botReplyMessages`, and the platform tool gateway. Channel adapters handle transport only; project and user permissions remain server-determined.

**Write policies:**

- Legacy WeCom Bots' `auto` policy is read via compatibility branch.
- Newly created Bots always default to `readonly`.
- Stage G adds optional `confirm` policy for WeCom: after saving a write draft, returns an action summary and `/bot-approve.html#draft=<id>` link in IM.

**Web confirmation.** Requires sign-in and checks bound user, Bot config, project permissions, draft TTL, and frozen parameters.

- Drafts use random IDs. Confirmation POST atomically transitions status from `pending` to `executing` and passes the draft's execution key to the business write.
- Drafts interrupted mid-execution move to needs review; duplicate clicks return current execution status.
- Unbinding, disabling, deleting the Bot, or revoking permissions invalidates `pending` drafts.
- Draft execution reuses existing `resolveAssistantDrafts` and preflight logic. Web confirmation changes live in `AssistantRepo` and `assistantHandlers`.
- `confirm` mode for Feishu and DingTalk opens later after acceptance against the same contract.

### 9.2 Proactive LOOP Notifications

`notification.Service` retains existing delivery jobs, report generation, and `lease_token`. Feishu and DingTalk send via `PushSender`, working even on configs with only notifications enabled and chat disabled.

1. Record target metadata in trusted private chats bound by users; admin page selects targets from conversations known to this Bot.
2. After a successful server trial send, write `target_verified_at` bound to the config version and actual platform target at that time.
3. LOOP generates notifications from existing status events, covering all existing enum values: `succeeded`, `failed`, and `waiting`.
4. Before sending, re-read Bot and target while preserving frozen project, target, and key on the delivery record, classifying outcomes per §7. Unknown notification delivery outcomes use `send_unknown`.
5. For node waiting notifications, reuse `waitingNodeStale` and existing round checks; cancel stale notifications if the node has already advanced.

**Target maintenance:**

- After rotating a Bot's Secret, re-verify the original app identity and update target verification state alongside rotation.
- When switching targets, pending jobs are either explicitly cancelled or migrated by operator choice, with actions logged.

**Additional DingTalk constraints:**

- DingTalk notification configs can be enabled only after a standalone proactive send API call succeeds live.
- Admin page separately displays receive connection health, session reply capability, and proactive send permission.

**DingTalk expired-reply resend via proactive private chat (Stage G).** Prerequisite: proactive private-chat sending for this Bot has passed live verification (`target_verified_at` valid). When met, for DingTalk private-chat replies in `reply_failed` with reason `route_expired`, admins can **explicitly select** "Switch to proactive private send" on the records page. Inside a transaction, the server re-verifies:

- Operator's admin permission on this Bot;
- Original sender's binding is still valid and still holds project permission;
- Target is this Bot's verified private-chat target belonging to the original sender within the same enterprise scope.

Once validated, handle per manual resend rules: `delivery_generation += 1`, generate a new send key, switch reply route to proactive send, deliver only the saved result, and record operator, reason, and route switch. When no verified target exists, the button is hidden and the API returns `409 push_target_unverified`.

### 9.3 Stage G Implementation Notes (Differences from Above)

- **Target verification stored on bindings.** §5.1 placed `target_verified_at` on `bot_conversations`. Implementation places it on `bot_user_bindings`: Feishu and DingTalk notification targets are members bound in private chat with this Bot (Feishu `open_id`, DingTalk `staffId`), so unbinding or rebinding clears verification more directly than per-conversation tracking. Config `target` stores only the selected member, reading verification state from the binding for display.
- **Verification not tied to credential version.** App identifier is immutable after creation, and Secret rotation verifies the same app first, so verification remains valid across rotations without expiring on credential version changes.
- **No idempotency key on business writes.** §9.1 asked to pass the execution key to business writes; platform write APIs currently lack an idempotency parameter. Implementation stores the execution key on the draft only, guaranteeing "execute once" via the locked `pending -> executing` transition; interrupted drafts move to needs review and do not re-execute.
- **Recipient-switch handling covers Feishu and DingTalk only.** WeCom behavior when switching target chat stays unchanged to avoid altering existing configurations.

## 10. Stage Task Checklist

| Stage | Concrete Changes | Required Verification |
| --- | --- | --- |
| A | Define channel contracts, wrap WeCom, add mock channel, extract shared inbound entry, classify send outcomes; verify pinned SDKs with probe module | All existing WeCom cases pass; mock channel controls receive, ack, and disconnect; probe records SDK lifecycle, ack behavior, and vuln scan results |
| B | Domain fields & ID methods, physical columns (incl. enabled & versions), `dbNowUS` dialect functions, credential encryption, lifecycle transactions, CLI session map table & pre-launch write, maintenance toggle, manual SQL, config UI | Legacy keys byte-identical; concurrent saves enable only one receive config; SQLite & MySQL DB time comparison tests pass; new Bot native CLI runs traceable; key rotation & migration re-entrancy pass |
| C | Epoch, lock ordering & ownership conditions, send key, two-phase send, short send lease, two retry tracks, disable/delete semantics, status enums, manual actions | Stale owner cannot save reply after loss; `sending` recovery honors window; unknown outcome not misrecorded as success; retry exhaustion marks failure; disable preserves `ready`; concurrent delete & writeback never deadlock |
| D | Two-phase binding metadata & rate limits, project permission re-checks, read-only tool policy | Different user clicking link cannot complete original sender's binding; revocation takes effect; write tools & native writes rejected |
| E | Feishu Verify / Connect / Reply, enterprise confirmation (with enterprise info helper), Bot config form, official event fixtures; add dependencies | Before lock, captures candidate only; after lock, completes binding, status queries, same-message dedup, and restart recovery in real tenant |
| F | DingTalk custom Stream loop, enterprise confirmation (manual CorpId), encrypted session route & expiry; add dependencies | Real enterprise passes same cases as Feishu; expired replies inspectable on records page; connection anomalies never crash process |
| G | Independent proactive sending, 3 LOOP notification types, WeCom confirm, identity revocation linkage, DingTalk expired-reply proactive private resend | Notification-only Bot sends successfully; stale waiting notifications cancelled; duplicate confirmation executes once; proactive resend re-verifies and uses new key |
| H | Batched cleanup, installation config, migration & rollback guide, final test record | Live acceptance results traceable across all 3 channels; CI, API, and frontend docs match final implementation |

**Data retention.** Tentatively retain message bodies for 90 days and terminal metadata for 180 days, configurable. Hourly batched cleanup processes 1,000 rows per batch, filtering by terminal-state allowlist and actual completion time. `running`, `ready`, `sending`, and pending-verification records are retained until manual resolution or explicit business expiration.

**CLI session logs: Stage B creates mapping table and writes continuously; Stage H implements cleanup.** A single logical Bot session may span multiple message turns and multiple native sessions, so mappings are stored per "interaction + requested session" (supporting one-to-many).

- **Pre-launch write.** After `generateBotReply` generates `cliSessionID` and before `runAssistantCLI` spawns the process, atomically write `config_id`, `project_id`, `user_id`, `conversation_id`, `bot_session_id`, `interaction_id`, `engine`, and `requested_session_id` to `bot_native_sessions`. If writing fails, do not start the CLI for this turn and record the tracking error on the interaction.
- **Backfill actual session.** Update the actual session ID using existing native event parsing and the return value of `runAssistantCLI`; fill completion time on reaching a terminal state.
  - If a retry resumes the same native session, reuse the original mapping; if it actually creates a new session, add a new mapping row.
  - Mappings whose native session is unconfirmed or interrupted retain their tracking status.
- **Cleanup scope.** Store server-determined storage scope and relative log path, resolving against the current user's actual CLI HOME and verifying ownership. Cleanup deletes only Bot native logs satisfying all of: terminal state, past retention period, and unambiguously located by mapping. Log per-file cleanup results and errors.
- **Historical logs.** Native logs produced before upgrade receive historical mappings only for sessions with credible records enabling exact correlation; all others go into `legacy_unmapped` for manual review. Logs from web assistant and other sources sharing HOME are handled by their own owners.

Stage B tests cover: pre-launch mapping persistence, mapping write failure, actual session differing from requested ID, multi-turn sessions on the same Bot, and crash records. Stage H constructs mixed-origin logs in a temp directory to verify only expired Bot files pointed to by mappings are deleted.

### 10.1 Stage H Implementation Notes (Differences from Above)

- **Cleanup includes existing WeCom data.** Retention rules apply to all terminal records across `bot_interactions`, `notification_deliveries`, and `bot_pending_drafts` regardless of channel, so the first cleanup pass after upgrade processes historical WeCom records. Guide §2 Step 7 requires confirming retention settings first.
- **Notification completion time.** `notification_deliveries` has no completion-time column, so eligibility checks "created_at, last attempt time, and sent_at are all older than cutoff", preventing recently retried records from premature deletion.
- **Per-cycle batch cap.** Up to 10 batches (1,000 rows each) per category per cycle, preventing post-upgrade backlogs from monopolizing the DB on the first run.
- **Web confirmation enabled for Feishu and DingTalk.** §9.1 originally made Feishu and DingTalk read-only; on 2026-11-20, per acceptance lead request, Feishu and DingTalk can also select "Web confirmation" to create Requirements, dispatch, or start LOOPs in private chat. Mechanism matches WeCom, with the confirmation link on its own line in plain text; "Auto-execute" remains WeCom-only.
- **Native logs matched by filename.** Mappings do not record log paths at runtime; during cleanup, files are matched by requested and reported session IDs inside the user's CLI HOME (CodeBuddy, Claude Code, Codex), writing the relative path back to `log_path` after deletion. Other CLIs are marked `unsupported` for manual review.

## 11. Testing and Acceptance

### 11.1 Automated

| Layer | Coverage |
| --- | --- |
| Adapter | Official fixtures, message fields, reject on app/enterprise mismatch, non-text & oversized input, reply key, send-phase classification, WebSocket/Stream lifecycle; DingTalk custom loop never panics on heartbeat timeout, disconnect, or close |
| Repo | Original WeCom primary keys unchanged, same ID across Bots, one-time binding, multi-replica contention, epoch, 0-row update, delete transaction, unique index conflict, `dbNowUS` comparison, lock ordering |
| Service | Duplicate delivery of same message; crashes before/during/after send; reply saved at most once; `sending` recovery; race between delete and late ack; staging & recovery of `ready` after disable; exhaustion of confirmed non-delivery retries; manual resend back to `ready`; Feishu window boundary under DB clock; DingTalk route expiration; notification-only configs |
| HTTP | Unauthorized Bot access, cross-project interaction IDs, credential verification failures, config CAS, enterprise confirmation CAS, same-origin binding, permissions & idempotency of manual resend, draft confirmation |
| Frontend | Channel switching, Secret status, connection & send capability display, enterprise pending/conflict, binding confirmation, resend button, input preserved on error |
| Real CLI | Platform tools, external MCP, native commands, and file-write restrictions in read-only mode; Bot native session mapping and mixed-origin log cleanup; contract tests using existing gateway |

MySQL tests verify concurrent updates and unique indexes; SQLite tests cover common business logic. Lease race tests use a controllable DB clock and send barriers to reproduce: old process pauses after `sending`, new process takes over, old process resumes.

Development uses the repository's current Go version: `go.mod` requires `1.26.11`. Run tests for affected packages and frontend first, then complete full checks per contributing guidelines and `platform` CI. [Contributing Guidelines](../../CONTRIBUTING.zh-CN.md) · [Platform CI](../../.github/workflows/platform.yml)

```bash
# Run in IM dev worktree
go test -p=2 ./internal/botinteraction ./internal/notification ./internal/repo ./internal/httpapi -count=1 -timeout=600s
go vet ./...
npm --prefix webtest test
python3 scripts/check-public.py

# Build embedded frontend, then run full suite
bash scripts/build-chatbot.sh
go test -p=2 ./... -count=1 -timeout=600s

# Ephemeral local MySQL test DB
make test-mysql

# SDK probe (standalone module)
(cd scripts/im-sdk-probe && go test -count=1 ./... && go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...)

# Linux CI executes repo-provided scan and coverage workflows
bash scripts/scan-secrets.sh
```

`scan-secrets.sh` currently downloads a Linux x64 binary and runs in the corresponding CI environment. Coverage and real-browser tests follow the groupings and gates in `platform.yml`. Update third-party notices and run CI vulnerability checks whenever dependencies change.

### 11.2 Live Acceptance Checklist

| ID | Scenario | Pass Criteria |
| --- | --- | --- |
| IM-01 | Create & rotate Bot | Channel field, credential check, enterprise confirmation status, and connection & send capabilities visible; original config preserved on failure |
| IM-02 | Two-phase binding | Takes effect only after both platform sign-in and original IM sender confirm; expired codes or cross-Bot usage rejected |
| IM-03 | In-chat queries | Regular member queries current project status and receives reply in original chat executed with their own identity |
| IM-04 | Duplicate inbound | Duplicate pushes of same business message create one interaction and run model/business logic only once |
| IM-05 | Restart & failover | `queued` resumes execution; `ready` sends saved reply only; `running` interrupted and inspectable; stale owner cannot overwrite result |
| IM-06 | Unknown send outcome | When platform received reply while local timed out, status is accurate and handled per channel's idempotency capability |
| IM-07 | Read-only & revocation | Write tools blocked; unbind and project permission revocation take effect on next tool execution |
| IM-08 | WeCom regression | Legacy bots, legacy bindings, group chat, streaming progress, cards, and proactive notifications all pass; fallback send change accepted separately below |
| IM-09 | DingTalk reply expiration | Reason recorded after auth expires, generated reply viewable, resend button respects route TTL; from Stage G, can explicitly switch to proactive private resend |
| IM-10 | Proactive notifications | `succeeded`, `failed`, and `waiting` notifications received across all 3 channels; stale waiting notifications cancelled |
| IM-11 | Manual resend | `reply_unknown` and `reply_failed` atomically return to `ready` with incremented generation and new key; reuses saved result, logs operator, deduplicates same action key |
| IM-12 | Data upgrade & rollback | Legacy records readable, keys rotatable, migrations re-entrant; maintenance window executes "stop all old replicas, then start new version with workers disabled"; CLI sessions from Stage B onward have mappings; legacy unmapped list preserved; rollback follows version & data compatibility rules |

**IM-08 fallback send focus**, with evidence saved separately:

1. Confirmed unsent before transport, or explicitly rejected by platform with an error eligible for fallback: verify proactive send retries at most once, logging outcomes of both primary and fallback paths.
2. Stream reply received by platform while local ack timed out: verify record enters `reply_unknown`, platform send call counted only once, and page clearly shows "Delivery outcome pending verification".
3. Simulate user actually not receiving in the previous scenario: verify admin can view saved reply on records page and manually confirm or resend. Resend uses a new generation and warns of possible duplicates.
4. Delete Bot during send: verify `sending -> reply_unknown`, late result from stale worker cannot overwrite; project admin can verify, and resend returns `bot_deleted`.
5. Disable Bot during send: verify `sending -> reply_unknown`, `ready` records remain staged, and valid routes send normally after re-enabling.

**Feishu window focus**: using a controllable DB clock, simulate 54m59s after initial send, 55m, instance restart, and wall-clock skew between two replicas. Verify initial send timestamp is never reset; transitions to pending verification when cap is reached or remaining time is shorter than one request timeout.

Save one set of redacted evidence per platform (test enterprise, test project, regular member), recording config version, message ID, interaction ID, platform receipt, actual outcome, and test timestamp. Report statuses using four values: "Pass / Fail / Not Run / Blocked".

## 12. Rollout Execution and Handover

**Release notes and `CHANGELOG.md` must document three user-visible changes:**

1. **WeCom fallback send.** Previously, a stream failure proactively sent once more; now fallback send runs only for confirmed non-delivery errors, while unknown outcomes display "Pending verification". Users may need to check saved replies on the records page and manually resend. Attach IM-08 focus results, records page link, and support runbook to release notes.
2. **New WeCom Bots default to read-only.** Newly created WeCom Bots default to `writeApproval=readonly` instead of auto-executing writes; existing WeCom Bots keep their current policy. Projects needing writes must explicitly configure them in Bot settings (`confirm` available from Stage G).
3. **Disabling Bots.** Disabling cancels in-flight tasks; already-generated replies are staged and sent once re-enabled; in-flight `sending` records move to pending verification.

**Pilot order.** Enable sequentially: WeCom compatibility release -> Feishu for one project -> DingTalk for one project -> proactive notifications. Migrate per §5.4 with encryption keys and the new lease protocol synchronized across all replicas. Keep `AGENTFLOW_PUBLIC_URL` so users can open binding and run pages from IM.

```dotenv
AGENTFLOW_PUBLIC_URL=https://orqestra.example.com
AGENTFLOW_CREDENTIAL_KEYS=<current-kid>:<base64-encoded-32-byte-key>
AGENTFLOW_BOT_WORKERS_ENABLED=true
AGENTFLOW_BOT_MESSAGE_RETENTION_DAYS=90
AGENTFLOW_BOT_METADATA_RETENTION_DAYS=180
```

**Operations and observability:**

- App ID, Secret, and enterprise scope are managed through the admin UI.
- Logs correlate by project, channel, internal Bot ID, and interaction or delivery ID, recording safe error codes, send phase, and platform receipts.
- Establish observability metrics: connection anomalies, oldest `queued` message, `ready` backlog, unknown send outcomes, and credential failures.

**Handover deliverables:** this proposal, `docs/im-channels.md`, API docs and OpenAPI, manual migration scripts, sample configs, third-party notices, SDK probe, test results, and live acceptance records across channels. Final PR lists IM-01 through IM-12 statuses item by item and preserves per-stage commits for review.

**External conditions pending verification:**

| Condition | Verification Action | Stage | Status |
| --- | --- | --- | --- |
| SDK versions and close/ack APIs | Compile probe against pinned tags, inspect source and actual behavior | A | Done. Feishu usable; DingTalk connection loop unusable, switched to partial SDK usage (§8.3); reproduction steps and stack traces in `scripts/im-sdk-probe/README.md` |
| Feishu enterprise info API | Verify official docs and pinned SDK models | A | Done. Endpoint and fields confirmed; required permissions verified in app console |
| Feishu enterprise scope & permissions | Prepare self-built app, complete trusted event discovery, admin confirms tenant key, test private chat send/receive | E | Code complete; minimal permission list in `docs/im-channels.md` §4.1, live tenant pending |
| DingTalk enterprise ID & bot fields | Capture redacted raw events, verify mapping among CorpId, app, and sender | F | Pending setup |
| DingTalk proactive send permission | Send one private-chat notification in own enterprise via actual bot API | G | Pending setup |
| Legacy WeCom binding ownership | Run read-only SQL inventory to check duplicate Bots, orphaned bindings, and existing notification configs | B, pre-launch | Pending execution |
| Target baseline drift | Re-check files and migration numbers listed here against target branch before merge | Every stage | Verified against `e89cda9` |

This proposal targets three-channel integration, piloting Feishu first with read-only new channels in round one. Per-stage implementations and live tenant acceptance results are added by subsequent commits on this branch.
