# Enterprise IM Channel Configuration and Integration Manual

This manual corresponds to `docs/proposals/enterprise-im.md` and documents configuration steps, required permissions, rollout order, and live environment verification for each channel. Currently configurable channels: **WeCom, Feishu (DM and group `@Bot`), and DingTalk (DM and group `@Bot`)**. All three channels support proactive LOOP notifications; write operations execute after confirmation via **"Web confirmation"** on the platform (WeCom also optionally supports auto-execution). See Section 9 for data retention, Sections 2 and 10 for upgrades and rollbacks, and [testing/im-final-test-record.md](testing/im-final-test-record.md) for the final test record.

## 1. Platform Prerequisites

| Setting | Description |
| --- | --- |
| `AGENTFLOW_PUBLIC_URL` | Public URL opened by users from IM for account binding, must be `http(s)://host` |
| `AGENTFLOW_CREDENTIAL_KEYS` | `kid:base64(32 bytes)[,kid:base64(32 bytes)]`; the first key is the active write key. Configure the same value on all replicas. When unset, legacy plaintext secrets remain readable, while saving new secrets returns `503 credential_key_missing` |
| `AGENTFLOW_BOT_WORKERS_ENABLED` | Default `true`. Set to `false` during maintenance windows: chat ingestion, notification delivery, and retention cleanup do not start, and Bot config write endpoints return `503 bot_maintenance` |
| `AGENTFLOW_BOT_BODY_RETENTION_DAYS` | Default `90`. Days after finished chats, notifications, and web-confirmation drafts finish before their body text and the Bot turn's native CLI log are purged. `0` disables purging |
| `AGENTFLOW_BOT_RECORD_RETENTION_DAYS` | Default `180`. Days after finished records finish before the records themselves are deleted. `0` disables deletion; values below the body retention period are raised to match it |

**Compose deployment** (`./start.sh`, `scripts/install.sh`): `scripts/configure.sh` generates `AGENTFLOW_CREDENTIAL_KEYS` in `.env` and automatically adds it if missing from an older `.env`; `compose.yaml` passes it, `AGENTFLOW_PUBLIC_URL` (falling back to `ORQESTRA_PUBLIC_URL`), and `AGENTFLOW_BOT_WORKERS_ENABLED` to the platform container. **Back up the keys in `.env` alongside the database**: if a key is lost, saved secrets cannot be decrypted and must be re-entered. Verify it took effect by checking for `bot credential keyring current_kid=...` in the platform startup logs; if the logs show `AGENTFLOW_CREDENTIAL_KEYS is not set`, the container did not receive the variable.

Generate a key:

```bash
echo "k$(date +%Y%m):$(openssl rand -base64 32)"
```

Credential maintenance subcommands (do not start the service; output only counts and `kid`, never secrets):

```bash
agentflow -credential-action status
agentflow -credential-action reencrypt   # idempotent / safe to re-run
```

Key rotation: put the new key first in the list while keeping the old key, restart all replicas, run `reencrypt`, and once `status` shows `0` for the old `kid`, remove the old key from the list.

## 2. Upgrade Maintenance Window

1. Back up the database and current binary.
2. **Stop all old-version replicas.** Old versions do not recognize `AGENTFLOW_BOT_WORKERS_ENABLED` and cannot be paused via it.
3. Start one new-version instance with `AGENTFLOW_BOT_WORKERS_ENABLED=false`. Incremental DDL at startup adds the new columns, indexes, and the `bot_native_sessions` table.
4. Run `migrations/036_enterprise_im_channels.sql`:
   - Section 1 verifies all new columns have `present = 1`;
   - Section 2 lists duplicate enabled configs that would share a receiver slot—resolve them first (disable or delete duplicates);
   - Sections 3 and 4 backfill physical columns and interaction project snapshots (safe to re-run);
   - Section 5 logs config counts and unbackfilled counts per channel; `not_backfilled` must be `0`.
5. Run `migrations/037_bot_binding_ownership.sql`: Sections 1 and 2 list WeCom bindings shared across multiple configs or orphaned, Section 3 backfills unique ownership, and Section 4 lists historical Bot native sessions (`legacy_unmapped`, for inspection only—not deleted).
6. Configure `AGENTFLOW_CREDENTIAL_KEYS`, run `agentflow -credential-action reencrypt`, and confirm `plaintext=0` with `status`.
7. **Verify data retention settings.** The first cleanup pass after enabling workers immediately processes pre-upgrade historical data: by default it purges bodies of records finished more than 90 days ago and deletes records finished more than 180 days ago, including existing WeCom chat and delivery records. To keep data longer, set the two variables in Section 9 in `.env` (or set them to `0` to skip cleanup for now) before proceeding. Database backups are the only recovery path.
8. Restart all new-version replicas with `AGENTFLOW_BOT_WORKERS_ENABLED=true`. Verify WeCom first, then enable Feishu, DingTalk, and proactive notifications in turn. Startup logs emit a `bot retention: …` line listing counts cleaned in that pass; nothing is logged if there was nothing to clean.

Configs without 036 applied (`config_version = 0`) will not open receiver connections, and startup logs report their count.

Releases after Stage C (Stages G, H, etc.) have no new manual scripts: startup incremental DDL creates `bot_pending_drafts` and added columns. To upgrade from any pre-release version (Stages B through G) to the final version, simply stop old replicas, start the new version, and verify retention settings per step 7.

**Database compatibility**: 036/037 were each executed twice consecutively on MySQL 8.4.13 (default `sql_mode` including `ONLY_FULL_GROUP_BY`) and MariaDB 10.11 with consistent results. Identifier comparisons uniformly use `BINARY` to avoid error 1267 when collations differ between `information_schema` and application tables.

**Rollback**: See Section 10 for the full rollback matrix. After running step 6 (`reencrypt`), secrets in the database are `lf1:` ciphertexts; an older version treats the ciphertext as the raw secret and WeCom connections will fail authentication. Old versions can still start and read configs, but they do not understand lease epochs and would contend with new versions over connections using two incompatible protocols. Therefore rollback must: stop all new-version replicas → restore the backup from step 1 → start the old version. Conversations and configs created after the maintenance window must be reconciled manually by downtime window. See the [R1 acceptance record (Section 3)](testing/im-r1-acceptance.md) for staging drill results.

## 3. WeCom

Configuration works the same as before the upgrade. Changes:

- Newly created WeCom Bots default to **"Read-only query"**; existing Bots keep **"Auto-run"**. This can be switched in Step ① **"Execution permission"**.
- Stage G adds **"Web confirmation"**: when platform writes are needed, instead of executing directly, the Bot replies with an action summary and a confirmation link (`/bot-approve.html#draft=…`, valid for 30 minutes); see Section 8.3.
- Re-sending after a streaming reply failure happens at most once, and only when confirmed unsent (streaming unavailable, request not written, or explicitly rejected by platform); replies written out without a receipt are recorded as `"Delivery unverified"`, where operators can `"Confirm received"` or `"Resend"` on the records page.

## 4. Feishu (Custom Enterprise App)

### 4.1 Open Platform App Configuration

1. Create a **Custom Enterprise App** on the Feishu Open Platform and note the App ID (starts with `cli_`) and App Secret.
2. Add app capability: **Bot**.
3. Under Events & Callbacks → Subscription mode, choose **Receive events via persistent connection** and add event `im.message.receive_v1` (Receive messages). To approve directly on notification cards, also choose persistent connection under "Callback configuration" and add callback `card.action.trigger` (Card interaction callback); see Section 8.5.
4. Enable the permissions in the table below under Permissions, create and publish a version, and set availability scope to pilot members.

| Permission (use exact display name in Open Platform) | Purpose | Required |
| --- | --- | --- |
| Read private messages sent by users to the bot | Receive DM message events | Required |
| Send messages as the app | Message Reply; Stage G proactive notifications (DMs to bound member `open_id`) also use this permission | Required |
| Obtain tenant information | Display tenant name and `tenant_key` on the tenant confirmation page for comparison against event candidates | Optional |
| Read group chat messages mentioning the bot | `@Bot` questions in group chats (since 2026-11-20) | Required for group chat |
| Read all messages in group chats | Quote-reply to node questions in groups without `@`-mentioning the bot (Section 8.8) | Optional |

**"Read all messages in group chats" is generally not needed.** The platform processes only group messages that `@`-mention the bot (determined by `mentioned_type=bot` in event `mentions`, or any `@` on older events lacking that field), with the sole exception of replies quoting a still-pending node question sent by the bot in that group. Without this permission, group members quoting a question must also `@`-mention the bot; with it enabled, `@` is unnecessary, though the bot receives all group messages and discards the rest, counting them under "Ignored group messages".

**Minimum permissions are just the first two.** "Obtain tenant information" affects only helper display on the confirmation page: when disabled, the page shows why the lookup failed while tenant confirmation still completes via "first trusted event discovery → admin confirmation". Use exact permission names and scope identifiers from the app console, and record actual values here during integration testing.

### 4.2 Platform Configuration

1. Go to Project → Bots → Add Bot, select channel **"Feishu"**, fill in Name, App ID, and App Secret, and turn on **"Enable this Bot"** and **"Enable chat"**. On save, the platform uses the App ID / Secret to fetch a `tenant_access_token` to verify credentials; if verification fails, the config is not saved.
2. Proceed to Step ② **"Tenant confirmation"**. Status is `"Pending tenant confirmation"`.
3. Have a pilot member send a DM to the bot in Feishu. The bot replies `"The bot is completing tenant confirmation; please resend your message shortly."`, and the confirmation page displays the candidate tenant ID (along with whether it matches the platform lookup).
4. The Bot admin clicks **"Confirm tenant"**. Status becomes `"Tenant confirmed"`, and thereafter only messages from that tenant are processed. Confirmation does not drop the connection.
5. If `"Tenant conflict"` appears (messages received from two different tenants), verify the app's release scope and click **"Rediscover"**.

Feishu Bot **"Execution permission"** can be set to **"Read-only query"** (default) or **"Web confirmation"**. In Read-only mode, write requests instruct the user to act on the platform page, model write drafts are not executed, and external MCP write calls and workspace tools are rejected. In Web confirmation mode, write actions such as creating requirements or dispatching/starting LOOPs first generate a confirmation card (Feishu) or confirmation link (DingTalk), executing only after the sender personally confirms; see Section 8.3. Neither Feishu nor DingTalk offers **"Auto-run"**.

**Reply model**: Step ① **"Reply model (CodeBuddy)"** determines which model the Bot uses to answer chats and generate completion reports; it can be picked at creation (defaulting to the platform default model) and changed anytime.

**Group chat**: After adding the bot to a group, members `@`-mention the bot to ask questions; group messages without `@` are ignored (counted as "Ignored group messages" in connection status), except for replies quoting node questions (Section 8.8). Each group shares one conversation context and history among its members; each message executes under the speaker's own bound platform account and project permissions, while unbound members receive a binding link (only the user themselves can send back the confirmation code to complete binding). Write-action confirmation cards are posted in the group, but only the initiator can confirm, and results are posted in the group. LOOPs started from a group post failures, pending human actions, and completions back to that group (Section 8.6); requirements can also be clarified collaboratively in the group (Section 8.7).

### 4.3 User Binding

1. Unbound members receive a binding link (valid for 15 minutes) after sending a message. While a valid link exists, sending another message prompts them to check the previous link; sending `"Bind account"` proactively requests a fresh link, up to once per minute and three times per 10 minutes. WeCom renders it as a Markdown link; Feishu and DingTalk send plain text with the URL on its own line so chat clients do not absorb trailing parentheses or text into the link.
2. Open the link and sign in to the platform; the page shows the channel, bot, project, and masked Feishu sender, and after confirmation outputs `/bind <confirmation-code>`.
3. Send that command in a **DM with that exact Feishu bot**. Bindings are isolated per bot config: the same person must bind separately in another Feishu bot.
4. Once bound, resend the question. Send `/unbind` or unbind in Personal settings to remove the binding.

### 4.4 Delivery and Retries

- Replies use Message Reply with the persisted send key as `uuid`. Feishu deduplicates identical `uuid` values within one hour.
- When the platform returns no result, automatic retries use the same key for up to 55 minutes after the initial send (5s, 30s, 2m, then every 2m), transitioning to `"Delivery unverified"` once the window expires.
- Explicit non-sends (connection failure, rate limit, invalid token) retry automatically up to 3 times before marking `"Reply failed"`.
- Explicit platform rejections (e.g., original message recalled) immediately mark `"Reply failed"`.

### 4.5 Inbound Acknowledgment and Fault Recovery

- After receiving an event, the platform persists it and acknowledges within 2.5 seconds. If the database is slow or unavailable, it returns failure (`500`) at the deadline so Feishu redelivers; redelivered copies of the same message are deduplicated by business message ID, producing only one interaction and running the model once.
- When the persistent connection drops, the receiver automatically reconnects; replies already executing use Open Platform HTTP APIs and are unaffected by the persistent connection.
- If a receiver process crashes, another replica takes over after the 45-second connection lease expires: in-flight jobs reply `"The previous turn was interrupted…"` without re-running the model; generated but unsent replies are sent once; in-flight replies retry with the same `uuid` so the user receives only one message.
- Multi-process fault test for the scenarios above: `internal/botinteraction/feishu_fault_mysql_test.go` (requires a dedicated empty database):

```bash
AGENTFLOW_BOT_FAULT_TEST_MYSQL_DSN='user:pass@tcp(127.0.0.1:3306)/bot_fault?parseTime=true' \
  go test -count=1 -run '^TestFeishuFaultMySQL$' -v -timeout 15m ./internal/botinteraction
```

## 4A. DingTalk (Internal Enterprise App)

### 4A.1 Developer Console Configuration

1. Create an **Internal Enterprise App** in the DingTalk Developer Console and note its Client ID (formerly AppKey) and Client Secret (formerly AppSecret).
2. Add app capability: **Bot**. Select **Stream mode** for message reception (no public callback URL required).
3. Publish the app and set availability scope to pilot members.
4. Note the enterprise's **CorpId** (starts with `ding`, visible under enterprise info in the Developer Console or Admin Console).

In-session replies use each message's built-in `sessionWebhook` and require no extra API permissions. Stage G proactive notifications and expired-reply resends call `POST /v1.0/robot/oToMessages/batchSend` (batch bot DM send, using Client ID as `robotCode`), which requires enabling the `"Send messages via internal enterprise bot"` permission in Permissions. Use exact permission and field names from the Developer Console and record actual values during integration testing; if ungranted, test sends show DingTalk's error code and the recipient is not saved.

### 4A.2 Platform Configuration

1. Go to Project → Bots → Add Channel, choose **"DingTalk"**, enter Name, Client ID, Client Secret, and **Enterprise CorpId**, and turn on **"Enable this Bot"** and **"Enable chat"**. On save, the platform fetches an `accessToken` using Client ID / Secret to verify credentials; if verification fails, the config is not saved.
2. Step ② **"Tenant confirmation"** displays `"Pending tenant confirmation"`. Unlike Feishu, **DingTalk does not require a manual confirm click**: when the first DM's enterprise (`chatbotCorpId`) matches the entered CorpId, it confirms automatically and processes that message normally. The confirmer is recorded as the admin who entered the CorpId.
3. On mismatch, status becomes `"Tenant conflict"`, and subsequent messages only reply with a `"completing tenant confirmation"` notice without processing business logic. Verify and fix the CorpId in Step ① and save, or click **"Rediscover"**. Once confirmed, CorpId cannot be changed; create a new config to switch enterprises.

Binding flow and execution permissions (`Read-only query` or `Web confirmation`) match Feishu (Sections 4.2 and 4.3). Sender identity uses `senderStaffId`; events missing it are dropped and logged as `missing_staff_id`. Messages whose sender enterprise differs from the bot's enterprise are dropped (`sender_corp_mismatch`).

### 4A.3 Connection and Delivery

- **Connection**: The platform implements the Stream connection layer itself, using only the official SDK's frame and event data structures (see `scripts/im-sdk-probe/README.md` for why). It sends a WebSocket ping every 60 seconds, disconnects and reconnects if no data arrives within 70 seconds, reconnects immediately on server `disconnect`, and backs off starting at 1 second while reloading credentials on each attempt.
- **Inbound ack**: Returns `200` after persisting the message; if the database is slow or unavailable, returns `500` within 2.5 seconds so DingTalk redelivers, deduplicating redeliveries by `msgId`.
- **Session reply**: `sessionWebhook` accepts only `https://oapi.dingtalk.com/robot/sendBySession` with redirects disallowed; stored encrypted, bound to that interaction, and cleared after reply success or expiration.
- **Expiration**: If less than 10 seconds remain before `sessionWebhookExpiredTime` when sending, it records `"Reply failed · Session reply authorization expired"`; reply text stays on the records page and cannot be resent in the original session.
- **Retries**: Explicit non-sends (connection failure, rate limit `130101`, HTTP `429`) retry up to 3 times. DingTalk session replies have no idempotency key, so unknown outcomes (timeout, 5xx, system busy `-1`) go straight to `"Delivery unverified"` without automatic resend, letting an admin confirm or resend on the records page.

Multi-process fault test `internal/botinteraction/dingtalk_fault_mysql_test.go` (dedicated empty database):

```bash
AGENTFLOW_BOT_FAULT_TEST_MYSQL_DSN='user:pass@tcp(127.0.0.1:3306)/bot_fault_dt?parseTime=true' \
  go test -count=1 -run '^TestDingTalkFaultMySQL$' -v -timeout 15m ./internal/botinteraction
```

### 4A.4 R2 Live Acceptance Checklist (DingTalk DM Loop)

See [R2 acceptance record](testing/im-r2-acceptance.md) for item-by-item results.

## 5. Manual Actions on the Records Page

| Status | Available actions |
| --- | --- |
| Delivery unverified (`reply_unknown`) | Confirm received; Resend (new key—the recipient may receive a duplicate) |
| Reply failed (`reply_failed`) | Resend; replies whose session reply authorization expired cannot be resent in the original session. DingTalk also offers `"Switch to proactive DM"`—see Section 8.2 |
| Bot deleted | Can confirm received; Resend returns `bot_deleted` |
| Notification delivery unverified (`send_unknown`) | `"Confirm received"` (marks manual confirmation) or `"Resend"` (new generation and new key) in delivery records |

When disabling a Bot, generated but unsent replies are held and sent after re-enabling; running tasks are cancelled; in-flight deliveries transition to `"Delivery unverified"`.

## 6. R1 Live Acceptance Checklist (Feishu DM Loop)

See [R1 acceptance record](testing/im-r1-acceptance.md) for actual item-by-item results, evidence levels, and pinned acceptance commits. The table below defines the steps and pass criteria; the status column follows the acceptance record.

Record for each item: test tenant (redacted), config ID, `configVersion`, message ID, interaction ID, platform receipt, actual result, and Beijing Time (UTC+8). Status values: `Pass / Fail / Not run / Blocked`.

| ID | Scenario | Steps | Pass criteria | Status |
| --- | --- | --- | --- | --- |
| R1-01 | Credential validation | Save with wrong App Secret; then enter valid value | Errors with `credential_invalid` without saving; valid value enters `"Pending tenant confirmation"` | Not run |
| R1-02 | Tenant confirmation | Per Section 4.2 steps 3–4 | Before confirmation, receives only fixed prompt without model calls; candidate matches `"Obtain tenant information"` (if enabled); connection stays up after confirmation | Not run |
| R1-03 | Two-stage binding | Member A opens link; Member B sends A's code in B's DM; then A sends it | B's confirmation fails; A binds successfully and page shows channel, bot, project, and masked sender | Not run |
| R1-04 | Read-only query | Regular project member asks for project status, LOOP progress, or their pending items | Replies to original message scoped to that member's permissions; records page shows `replied` with platform message ID | Not run |
| R1-05 | Write request | Ask bot to `"create a requirement"` | Prompts to use the platform page; no new data created on platform | Not run |
| R1-06 | Duplicate delivery | Delay DB insert >3s during handling (or observe platform redelivery) | Only one interaction for the same message; model runs once | Not run |
| R1-07 | Restart recovery | Restart instance mid-model; restart when reply is generated but unsent | In-flight record shows `"Execution interrupted"`; generated reply is sent once | Not run |
| R1-08 | Revoke & unbind | Remove member's project access then ask; `/unbind` then ask | Next question immediately stops executing | Not run |
| R1-09 | Non-text & group chat | Send image; add bot to group and `@`-mention | Image gets `"Text only supported"` prompt; group message gets no reply and connection count increases (R1 behavior; since 2026-11-20 group `@Bot` replies while non-`@` stays ignored—see Section 4.2) | Not run |
| R1-10 | Cross-tenant | User from another tenant (if app is externally available) sends message | No reply; logs `tenant_mismatch` | Not run |
| R1-11 | Unknown delivery | Drop platform egress network after sending reply request | Retries with same `uuid` on recovery so user receives one message; becomes `"Delivery unverified"` past window | Not run |
| R1-12 | WeCom regression | Existing WeCom Bot: DM, group chat, streaming progress, cards, proactive notifications | Matches pre-upgrade behavior; streaming failure resend matches Section 3 | Not run |
| R1-13 | Upgrade migration | Run Section 2 on staging DB | Two runs of 036/037 yield identical results; `plaintext=0`; WeCom Bot ingests normally | Not run |

## 7. Behavior Change: Bot Adopts Natural Language Replies Directly

**Change**: Bot chats (WeCom and Feishu, both Read-only and Auto-run modes) directly adopt the model's natural language output as the reply when the model exits cleanly without calling a terminal tool.

**Reason**: The terminal tool `submit_assistant_reply` only accepts write drafts, rejecting submissions without drafts. Before the upgrade, when a Bot answered pure query questions it retried the terminal step twice and failed with `"Assistant did not submit a reply"`. Users saw `"This turn did not complete"`, wasting three model runs. Reproduced on unmodified baseline code: same input ran the model 3 times and failed.

**Adoption conditions** (all must hold):

| Condition | When unmet |
| --- | --- |
| CLI run exited successfully | Retry terminal step or fail per original rule |
| Output is plain text without assistant protocol JSON | Retry terminal step (protocol JSON indicates a write-draft attempt and is not adopted even if drafts are filtered during parsing) |
| Not progress-only text such as `"Let me check first"` (same check as web assistant) | Retry terminal step |
| Output is non-empty | Retry terminal step; fail if still empty after 3 tries |

**Unchanged behavior**: Write operations still execute only through drafts or the platform tool gateway, write drafts on Read-only Bots do not execute, personal credentials in replies are still redacted, and retrying the terminal step does not re-query.

**Scope**: Affects only the Bot chat entry point `generateBotReply`; web assistant, LOOP nodes, and notification reports are unaffected. Applies to both existing and new WeCom and Feishu Bots.

**Residual risk**: If the model outputs vague text (e.g., `"The result is ready"`), that text is sent to the user verbatim without retrying. This matches web assistant behavior.

**Tests**: `internal/httpapi/bot_natural_reply_test.go` covers 9 cases (first-turn adoption in Read-only and Auto-run, progress-only, empty output, protocol JSON with draft, protocol JSON without draft, CLI failure, three empty attempts, and credential redaction), plus baseline comparison; see [R1 acceptance record (Section 4)](testing/im-r1-acceptance.md).

## 8. Stage G: Proactive Notifications, Expired Reply Resends, and Web Confirmation

### 8.1 LOOP Notifications for Feishu and DingTalk

LOOP completion (`succeeded`), failure (`failed`), and pending (`waiting`) notifications are sent as Bot DMs to a designated **notification recipient**. Configs with only notifications enabled and **"Enable chat"** turned off can still send.

1. The recipient must first complete account binding in a DM with that Bot (Section 4.3).
2. After tenant confirmation, click **"Refresh member list"** in Step ③ **"Notification recipient"** on the config page to list members bound to this Bot.
3. Select a member and click **"Test send & save"**: the platform sends them a test message first, saving **only after confirming delivery** and recording `target_verified_at` on that member's binding. If the test send fails or its outcome is unknown, nothing is saved and the page shows the reason.
4. When the recipient unbinds or rebinds, verification is cleared; subsequent notifications record `"Conversation unavailable"` and require a fresh test send. Binding and project permissions are re-checked before every send.
5. When switching recipients, if pending notifications exist for the old recipient, the page lets admins choose: reroute to the new recipient or cancel those notifications. Both choices are recorded in delivery logs. Messages sent back to the originating chat for runs started from chat are unaffected and still go to the originating group or DM.

Delivery rules:

| Channel | Endpoint | Idempotency | On unknown outcome |
| --- | --- | --- | --- |
| Feishu | `POST /open-apis/im/v1/messages?receive_id_type=open_id`, send key as `uuid` | Deduplicates identical `uuid` for 1 hour | Auto-retries with same key for 55 minutes |
| DingTalk | `POST /v1.0/robot/oToMessages/batchSend` | None | Marks `"Delivery unverified"`, no auto-resend |

Before calling the endpoint, the send key, generation, and DB timestamp are written to the delivery record; if the process exits mid-call, the next claim knows it `"may have been sent"` and follows the table above. Message bodies are plain text: WeCom Markdown headings, bolding, and links are converted to text with links on their own line. `invalidStaffIdList` returned by DingTalk marks `"Conversation unavailable"`, while `flowControlledStaffIdList` and `429` retry later.

When rotating the Secret, App ID / Client ID cannot change; the platform verifies the same app with the new Secret first, and recipient verifications remain valid once verified.

### 8.2 Switching Expired DingTalk Replies to Proactive DM

For reply failures caused by expired session webhooks (`"Reply failed · Session reply authorization expired"`), chat records allow switching to proactive DM to deliver the saved reply to the original sender:

- If the original sender has already passed a proactive-send test, it shows **"Send via proactive DM"**; otherwise it shows **"Test send to original sender"** and switches after the test succeeds. Test sends do not alter the notification recipient.
- Inside a transaction, the server re-verifies that the reply is still `reply_failed / route_expired`, the Bot is enabled with chat turned on, and the original sender's binding still belongs to the same platform account and passed a test send; the HTTP layer also re-checks project permissions. Verification failure returns `409 push_target_unverified`.
- Once verified, it sends as a new generation with a new key, recording the operator, reason, and `"proactive DM"` route. DingTalk has no idempotency, so unknown outcomes likewise stop at `"Delivery unverified"`.

### 8.3 Web Confirmation (WeCom, Feishu, DingTalk)

When **"Execution permission"** is set to **"Web confirmation"**:

1. Queries are answered directly. When platform writes are needed, the model only submits a draft; the platform freezes the draft (random ID, argument hash, valid for 30 minutes) and replies with an action summary and a **"Confirm these actions on the platform"** link.
2. Only the platform account bound to the chat sender can open the link. On confirmation, it re-checks that the Bot still has chat enabled in Web confirmation mode, the chat account binding is unchanged, the account still has project execute permission, the draft has not expired, and arguments were not altered. If any check fails, the draft is voided with an explanation.
3. Confirmation transitions the draft from `"Pending confirmation"` to `"Executing"` in a locked statement; repeated clicks or confirmation in another tab return the current state without executing again. Execution reuses the web assistant's preflight: drafts with dependency warnings do not execute.
4. Drafts whose executing process exited show `"Execution interrupted, check manually"` after 10 minutes; the platform will not auto-re-execute them—verify results on the platform.
5. Unbinding, deleting the Bot, turning off chat, or switching to another execution permission voids all pending confirmation drafts.

**Feishu confirmation cards.** When replying with write actions, a Feishu Bot sends a card directly: Bot summary on top, action list below; when creating exactly one requirement, the card includes a LOOP dropdown (first item `"Project default LOOP (name)"`, followed by the same LOOP list as the confirmation page, up to 60 items) whose selection saves immediately; buttons are `"Confirm & execute"`, `"Confirm & start LOOP"` (shown when creating a requirement), `"Cancel"`, and `"Confirm on platform"` (the confirmation page pre-selects the LOOP chosen on the card). Clicking a button runs the same checks and state transitions as confirming on the confirmation page; only the initiator can use it, while others receive a toast `"Only the initiator can confirm this action"`.

After clicking, the card updates immediately: buttons and dropdowns are replaced by a single status line (e.g., `"Submitted 'Confirm & start LOOP', executing; results will be posted in the chat"`) and cannot be clicked again; execution results are posted as a reply to that card in the originating chat—group chats reply in the group, DMs reply in the DM. Notification cards (approve, retry, rework, etc.) similarly hide buttons after clicking and send results via DM to the clicker; DingTalk templates hide buttons via `show_*` variables and show state via `status`. Card callbacks require `card.action.trigger` from Section 4.1. DingTalk continues using text descriptions plus a confirmation link.

**WeCom confirmation cards** (since 2026-11-20; Bot must have chat enabled). Following the text reply (summary and `"Confirm these actions on the platform"` link), the bot sends a card in the same chat. Because WeCom cards cannot mix dropdowns and multiple buttons on the same card, when creating a single requirement the card shows three dropdowns plus a `"Submit"` button: `"Repository"` (shown if the project has repositories), `"LOOP"`, and `"After submit"` (`Confirm & execute` / `Confirm & start LOOP` / `Cancel, do not execute`). Each dropdown holds up to 10 options, with the project default first and the active selection guaranteed to appear; if truncated, a note below the card title directs users to confirm on the platform. Other write actions use button cards (`Confirm & execute`, `Cancel`, plus a `"Confirm on platform"` link). Only the initiator's submission takes effect, while others receive a chat reply `"Only the initiator can confirm this action"`; if the chosen repository or LOOP is not selectable in this project, the entire draft is aborted. After submission, the card enters a grayed-out handled state within the callback timeout with dropdowns locked; execution results are posted in the originating chat.

Business write endpoints themselves have no idempotency key; `"execute once"` is guaranteed by the state machine rather than endpoint deduplication. Feishu and DingTalk can also select **"Web confirmation"** (since 2026-11-20): the mechanism matches WeCom, with the confirmation link on its own line in plain text; `"Auto-run"` is not offered.

**LOOP for new requirements.** Each new requirement in a draft states which LOOP it will bind: if the user named a LOOP in chat, the model looks it up and puts it in the draft; if unnamed, it uses the project default LOOP (matching the rule when creating requirements on the platform). The confirmation page provides a LOOP dropdown per new requirement matching the platform requirement form: `"Project default LOOP (name)"` first, followed by project LOOPs, shared LOOPs, and generic templates (prefixed `"Generic · "`; archived ones omitted), which can be changed alongside a `"Start this LOOP right after creation"` checkbox. If the model named a LOOP, it is selected by default; switching back to `"Project default"` binds the project default. Only LOOPs listed on the page are accepted; choosing a LOOP from another project aborts the entire draft. Unnamed entries in the chat summary read `"LOOP: Project default · name"`. Launch outcomes appear in the execution result (`"Started: LOOP name (run ID)"` or `"Not started: reason"`); if requirement creation succeeded but starting failed, it can be started manually on the platform.

**Repository for new requirements.** When a project has code repositories, the summary also states which repository the new requirement will bind: if the user named one in chat, the model looks it up and writes it to the draft; if unnamed, it uses the project default repository (summary reads `"Repository: Project default · name"`, or `"Repository: Unbound"` if no project default is set). Feishu confirmation cards show an extra `"Repository"` dropdown above the LOOP dropdown (first item `"Project default repository (name)"`, followed by the project's repositories), saved immediately and editable only by the initiator; the confirmation page also shows a `"Repository"` dropdown per new requirement pre-populated from the card selection. Only the project's own repositories are accepted; selecting another project's repository aborts the entire draft. Execution results record the actually bound repository and LOOP.

### 8.4 Upgrades

Stage G has no manual migration scripts. Sections 8.6 and 8.7 (added 2026-11-20) are likewise added by startup incremental DDL: new tables `bot_chat_origins` and `bot_clarify_sessions` (`utf8mb4`), and new columns `notification_deliveries.origin` and `bot_interactions.reply_to`. Startup incremental DDL in the new version adds send key, generation, start time, platform message ID, and manual confirmation columns on `notification_deliveries`, `target_verified_at` on `bot_user_bindings`, `send_route` on `bot_interactions`, and creates `bot_pending_drafts` (`utf8mb4`). When rolling back to a Stage F version, these columns and tables remain unused; handle any `"Executing"` web-confirmation drafts before rolling back. Section 8.8 adds no new tables or columns.

See [Stage G acceptance record](testing/im-stage-g-acceptance.md) for item-by-item live verification.

### 8.5 Notification Cards: Direct Approval in Feishu and DingTalk

When a Bot has **chat enabled**, **"Awaiting human confirmation"** and **"Execution failed"** node notifications are sent to the notification recipient as interactive button cards matching WeCom cards: Approve, Retry, Rework, Manual pass, Resume, and Decline retry (shown per node state). Completion notifications remain text. Bots with notifications enabled and chat disabled cannot receive clicks and continue sending text notifications.

On click:

1. Within the callback timeout, the platform records the click and responds (Feishu shows a toast; DingTalk shows `"Received"` in the card status bar), then processes it under the same rules as WeCom cards: the clicker must be bound to a platform account with project permission, the node must still be in the notified state and attempt, and the button's action must still be valid.
2. Only clicks by the notification recipient execute; clicks by others or on forwarded cards record `"Expired or already handled"`. Group cards (Section 8.6) are the exception: any group member bound to a platform account with project execute permission can click.
3. The result is sent as a DM to the clicker, e.g., `"'Human confirmation' completed: approved to continue workflow"`. Clicking the same card again notifies that it was already handled.

**Feishu**: No extra setup required beyond adding the `card.action.trigger` callback (persistent connection) per Section 4.1. Cards use Message Card JSON 1.0, with button values carrying the action and delivery ID.

**DingTalk**: Create an interactive card template under Developer Console → Card Platform, publish it, and enter its template ID under **"Interactive card template ID"** in Step ① of Bot config. Leaving it blank falls back to text notifications. Also enable **"Interactive card instance write permission"**. Template contract:

| Variable | Type | Content |
| --- | --- | --- |
| `title` | Text | e.g., `"Awaiting human confirmation: Login optimization"` |
| `content` | Markdown | Reason, pending items, requirement, node, LOOP, rework target |
| `detail_url` | Text | Run detail page URL for a `"View details"` link button |
| `status` | Text | Initially empty; written back by platform on click as `"Received; results will be sent to you via message"` |
| `show_approve`, `show_retry`, `show_reject`, `show_pass`, `show_resume`, `show_decline` | Boolean | Whether each button is currently available, controlling button visibility |
| `text_approve`, etc. | Text | Platform-suggested button labels (optional) |

Configure all six buttons' click events as **Callback requests** with payload `{"action": "approve"}` (and `retry`, `reject`, `pass`, `resume`, `decline` respectively). The platform creates cards with `callbackType=STREAM`; clicks return over the existing Stream connection (topic `/v1.0/card/instances/callback`), delivered to Bot DM (`IM_ROBOT`, `robotCode` = Client ID) or to group chats (`dtv1.card//IM_GROUP.<openConversationId>`, `imGroupOpenDeliverModel.robotCode` = Client ID). The card instance ID is `<deliveryId>.<first-12-chars-of-sendKey>`, and resending creates a new card. Use exact template variable and permission names from the Card Platform and Developer Console, recording actual values during integration testing.

### 8.6 Runs Started from Chat Report Progress Back to the Originating Chat

When confirming `"Confirm & start LOOP"`, dispatching or starting an existing requirement, or clicking `"Save & start LOOP"` after chat clarification in Feishu, DingTalk, or WeCom, the platform records which Bot, chat, and initiator started the run. Subsequent key events for that run automatically post back to that chat **without configuring notification Bots on the LOOP or nodes**:

| Event | Content posted to chat |
| --- | --- |
| Node failed | Card: requirement, LOOP, node, failure reason, buttons `"Retry"`, `"Manual pass"` (script nodes), and `"View details"` |
| Node awaiting human action | Card: buttons `"Approve"`, `"Retry"`, `"Rework"`, etc. per current node state |
| Node needs more info | Node question and reply instructions, answerable directly in chat (Section 8.8) |
| LOOP succeeded | Text: LOOP completed, with run detail link |
| LOOP failed (without node failure) | Text: failure reason; suppressed if a node-failure card was already sent |

Rules:

1. Runs started in a group post back to that group; runs started in a DM post back to the initiator. A run posts only to the chat that started it, never to other groups.
2. Any member in the group with a bound platform account and project execute permission can click cards in the group; the action runs under the clicker's own account, and the result replies in the group naming the actor. After clicking, the card displays `"<User> submitted 'Retry'"` and removes buttons so others cannot click again. Unbound or read-only members receive only a toast while the card stays unchanged.
3. Cards require the Bot to have chat enabled (clicks return over the persistent connection); DingTalk also requires the card template from Section 8.5 and falls back to text if blank. Group messages use Feishu group `chat_id` messaging or DingTalk's bot group message endpoint (`/v1.0/robot/groupMessages/send` with `openConversationId` as conversation ID). DingTalk requires enabling the `"Send group messages via internal enterprise bot"` permission per the Developer Console.
4. If the LOOP itself also configured node alerts for the same Bot and recipient, the same event is sent only once.
5. WeCom posts back via the Bot's persistent connection (bypassing the notification conversation list) and requires chat enabled on the Bot; if disabled, it records `"Conversation unavailable"`. Cards in groups can likewise be clicked by any bound member and update to show the outcome.
6. These messages appear in **"Notification records"** with recipient shown as `"Originating group"` or `"Initiator (DM)"`. Group messages do not require test-send verification; DMs to the initiator only require that they remain bound to that Bot with project access.

Even events in the first few seconds of a run find the chat: when started from chat, the originating chat is saved alongside the run so the very first event routes to it. Only the run started from chat posts back to chat: subsequent runs started on the platform for the same requirement, requirements only created in chat and started on the platform, and child LOOP runs do not post to chat.

### 8.7 Clarifying Requirements in Chat

Requirements can be clarified in Feishu, DingTalk, or WeCom DMs or group chats (WeCom requires chat enabled on the Bot). Clarification uses the platform's requirement clarification (reading the requirement, code, and source ticket to raise questions), simply conducting Q&A inside chat.

**Start**: Send `"Clarify LOOP-7"` (`@Bot` in groups). The requirement can be specified by key (`LOOP-7`, `#7`, TAPD ID) or exact title; sending `"Clarify this requirement"` picks the most recently created or started requirement in that chat. One chat clarifies at most one requirement at a time, and one requirement is clarified in at most one chat at a time. The bot replies `"Clarification started…"`; AI analysis typically takes a few minutes and is not bound by the 2-minute chat reply timeout.

**Questions**: Once each analysis round finishes, the bot proactively posts questions numbered Q1, Q2, … in the chat (Feishu sends a card with `"Submit answers & next round"` and `"End clarification"` buttons; WeCom sends question text followed by a card with the same buttons; DingTalk sends text).

**How answers are matched**:

| Order | Rule | Result |
| --- | --- | --- |
| ① | Reply (quote) a clarification question (Feishu checks the quoted message; WeCom quotes carry text only and match by requirement key and `"Clarification round n"` in the quoted text) | Always counts as an answer; recorded to Q1 if only one question exists, otherwise matched by ②④⑤ |
| ② | Starts with a number: `"Q2: phone number only"`, `"2. Not needed"`, `"Question 3: …"`; multiple lines can answer multiple questions at once | Recorded to the matching question |
| ③ | Commands: `End clarification`, `Resume clarification`, `Next round`, `Clarification progress`, `Save clarification`, `Save and start`, `Yes`, `No` | Executed as a command, not counted as an answer |
| ④ | None of the above (group chat) | A lightweight model decides which question it answers vs. off-topic chatter, applying it when confidence ≥ 0.75; chatter is answered normally by the bot without entering clarification |
| ⑤ | Model is unsure | Not recorded; the bot asks the speaker `"Is this an answer to Q2?"`. Feishu and WeCom attach `"Yes, record as Q2"` / `"No"` buttons (or reply `"Yes"` / `"No"`); DingTalk replies `"Yes"` or `"No"`. Accepts only the original speaker |

In DMs, every message counts as an answer: if unnumbered, it records to the sole question or sole remaining unanswered question, otherwise as supplemental notes. Each answer records the responder and is formatted for the AI as `"Q1 …\n- Alice: …"`; when multiple people disagree, the AI lists conflicts and asks again in the next round.

**Advancing to the next round**: Starts automatically once all questions have answers; when someone clicks `"Submit answers & next round"` or sends `"Next round"`; or 3 minutes after the last answer with no new answers. Clarification pauses after 30 minutes of inactivity and resumes on `"Resume clarification"` (re-posting current questions). If analysis fails, send `"Next round"` to retry.

**Who can participate**: Answering questions and advancing rounds—any group member bound to a platform account with project execute permission; unbound members `@`-mentioning the bot receive a binding link and their words are excluded. Saving clarification results or ending clarification—only the requirement owner (or project Owner if unassigned), the clarification initiator, and project maintainers; clicks by others only show a toast.

**Conclusion and saving**: When the AI deems information sufficient, the bot posts `"Clarification conclusion"` (Feishu and WeCom cards include `"Save clarification result"`, `"Save & start LOOP"`, and `"End clarification"`). Conclusions **are not written to the requirement automatically**; the round's analysis appears in the requirement's clarification log while status remains `"Clarifying"`. Once saved by an authorized user: the conclusion is appended to the requirement description and status becomes `"Clarified"`; requirements from TAPD or Gongfeng also write back a comment to the source ticket (failures explain the reason and can be retried in platform requirement details). The same conclusion is saved once, and duplicate clicks notify that it is already saved. Bots whose execution permission is `"Read-only query"` cannot save from chat (both buttons and text commands check the latest config at save time) and prompt to save in platform requirement details, leaving the requirement, source ticket, and LOOP unchanged. `"Save & start LOOP"` saves and starts the requirement's LOOP under the clicker's account, routing run progress back to this chat per Section 8.6. To add more details, send supplemental text (quoting the conclusion card in groups) and then send `"Next round"`.

**Relationship to the platform**: Questions from each round sync to the requirement's clarification panel on the platform; requirements currently being clarified on the platform cannot start clarification in chat. Analyses interrupted by a service restart automatically re-run that round after ~12 minutes. Clarification sessions, answers, and source records are cleaned up per the retention periods in Section 9.

### 8.8 Nodes Asking Questions in Chat

When any LOOP Agent node lacks information, it submits `"Human confirmation needed"` specifying what input is required (`human` decision and `actionRequired` in `submit_gate_result`), pausing at `"Awaiting human confirmation"`. For runs started from chat, the platform sends this question back to the originating chat (Section 8.6) titled `"Node needs more information"`, with requirement, LOOP, node, question, and reply instructions. Format per channel:

| Channel | Question message | How to answer |
| --- | --- | --- |
| Feishu | Card with answer input box and `"Submit answer"` button below | Fill in and submit on the card, or use the text format below |
| DingTalk | Card (without buttons) if card template is configured; otherwise text | Text format |
| WeCom | Text message (template cards lack text inputs) | Text format; quoting this message is easiest |

Question cards omit `"Approve"` and `"Retry"`: the node needs an answer—to approve without input or rerun without an answer, use run details on the platform. After card submission it displays `"<User> submitted answer: …"` and hides the input box so it cannot be submitted again.

Text format:

- Group chat: `@Bot` and send `"Answer: your answer"`. On Feishu and WeCom you can also quote-reply directly to the question message without `"Answer:"`. Feishu defaults to delivering only `@Bot` group messages, so `@Bot` when quoting too; if the app enabled `"Read all messages in group chats"` (Section 4.1), `@` is not required. DingTalk provides no quote metadata, so only `"Answer:"` works.
- WeCom question messages carry a `"Question ref"` identifier so the bot locates the original run, node, and attempt. When quoting an older notification or a quote missing a valid identifier, the bot lists open questions and asks the user to confirm with `"Answer <number>: your answer"`.
- DM: Send `"Answer: your answer"`, or quote-reply to the question message.
- When multiple unanswered questions exist in the same chat, the bot lists their numbers and you choose with `"Answer 2: …"`.

The answer is delivered to **the exact node of that exact run**, equivalent to `"Add info & rerun current node"` on the platform. The answer is passed to that node as supplemental human context and the node continues executing within the LOOP without creating a new run. Group replies name the responder; run history records `"Feishu answered node question, platform account: …"` along with the verbatim answer.

Rules:

1. IM and the platform page operate on the same pending node. Whoever submits first causes the other side's submission to be rejected with `"This question has already been answered, or the node has ended"`. Submissions are likewise blocked if the node, run, or execution has ended or been cancelled.
2. Answers execute under the speaker's own bound platform account. Unbound members receive a binding link, and read-only project members or non-members are rejected without submitting.
3. Questions can only be answered in the chat where they were posted: group questions only in that group, DM questions only by the initiator.
4. Messages that neither start with `"Answer:"` nor quote a question message are handled as ordinary chat.
5. Submitting an empty Feishu card input shows `"Please enter an answer first"` without submitting.

## 9. Data Retention (Stage H)

### 9.1 Rules

Every process running Bot workers cleans up hourly in batches of 1,000 rows, up to 10 batches per type per pass, measured from when each record **actually finished**:

| Data | After body retention expires (default 90 days) | After record retention expires (default 180 days) |
| --- | --- | --- |
| Chat interactions (`bot_interactions`) in `replied`, `reply_failed`, or `cancelled` | Clear message, quote, reply, and session reply route; record `body_purged_at`; records page shows `"Body purged per retention policy"` and blocks resending | Delete |
| Notification deliveries (`notification_deliveries`) in `sent`, `failed`, `cancelled`, `expired`, or `unavailable` | Clear rendered body and AI report request; set `content_source=purged` and block retry | Delete |
| Web confirmation drafts (`bot_pending_drafts`) in `executed`, `failed`, `expired`, or `cancelled` | Clear draft, summary, and execution result | Delete |
| Native CLI logs of Bot turns | Delete log files per mapping (see 9.2) | Delete mappings whose logs were removed or confirmed absent |
| Chat clarification sessions (`bot_clarify_sessions`) in `saved` or `ended` | Clear questions, answers, and conclusions | Delete |
| Chat origins for runs and requirements (`bot_chat_origins`) | — | Delete by creation time; afterward the run stops posting back to chat |

**Excluded from cleanup**: queued, executing, pending send, sending, delivery unverified (`reply_unknown`, `send_unknown`), pending authorization, and web confirmations in `"Executing"` or `"Execution interrupted, check manually"`. These records stay until handled by a human. Expired pending-confirmation drafts first transition to `"expired"`, then follow the table above. Account bindings, Bot configs, conversation mappings (`bot_conversations`), and connection states are outside cleanup scope.

How `"actually finished"` is determined: chat interactions and drafts use last updated time; notification deliveries lack a finish-time column and require creation time, last attempt time, and sent time all to be older than the threshold so recently retried records are not cleaned prematurely. Purging bodies does not touch `updated_at`, so record retention still counts from finish time.

### 9.2 Native CLI Logs

Bot turns run in the user's shared CLI `HOME` (`AGENTFLOW_ASSISTANT_SESSION_DIR/<userId>/home`), which also contains logs from other sources. Cleanup only touches files meeting all of these criteria:

- The corresponding `bot_native_sessions` mapping has finished (completed, failed, or interrupted) and finished before the body retention cutoff;
- Filename matches the mapping's requested session ID or CLI-reported session ID: under `.codebuddy/projects` or `.codebuddy/sessions` for CodeBuddy, `.claude/projects` for Claude Code, or matched by thread ID at `.codex/sessions/**/rollout-*-<threadId>.jsonl` for Codex (also removing the entry from `codex-threads.json`);
- Located inside that mapping owner's own CLI `HOME`. Symlinks are never followed; if the log directory traverses a symlink outside `HOME`, the entire tree is skipped;
- Skipped in this pass if the same session is still referenced by another unfinished or unexpired mapping.

Each mapping records its outcome: `removed` (with deleted relative path), `missing` (file not found), `error` (retried next pass), or `unsupported` (CLI log location unregistered, e.g., OpenCode or Kimi Code, kept for manual inspection). Inspect counts:

```sql
SELECT engine, cleanup_status, COUNT(*) FROM bot_native_sessions GROUP BY engine, cleanup_status;
SELECT id, user_id, requested_session_id, native_session_id, cleanup_detail FROM bot_native_sessions WHERE cleanup_status IN ('error', 'unsupported');
```

With multiple API replicas, `AGENTFLOW_ASSISTANT_SESSION_DIR` must be shared storage; otherwise a replica that did not run the turn cannot find the file and marks it `missing`, leaving the log on the original replica. Mappings in `started` state (process exited mid-run) are kept for tracking and not auto-cleaned.

**Pre-upgrade historical logs** have no mappings and are never touched by cleanup. Section 4 of `migrations/037_bot_binding_ownership.sql` lists `legacy_unmapped` interactions during upgrade—export and save this list before enabling workers, because once record retention expires those interactions are deleted and the list can no longer be generated. Inspect the list manually before deciding whether to delete the corresponding logs.

### 9.3 Adjusting and Pausing

- Change retention periods: update the two variables in `.env` and restart. Shortening takes effect on the next pass; lengthening cannot restore already purged data.
- Pause cleanup: set both variables to `0`, or set `AGENTFLOW_BOT_WORKERS_ENABLED=false` during maintenance (which also stops ingestion and delivery).
- Cleanup results: logged as `bot retention: interaction bodies=… interactions=… notification bodies=… notifications=… drafts expired=… draft bodies=… drafts=… native mappings=… native logs handled=…`; on failure, logs `bot retention: cleanup failed` and retries the next hour.

## 10. Rollback

| Rollback target | Procedure | Data impact |
| --- | --- | --- |
| Final version → Stage B–G pre-release | Stop all new-version replicas and start target version. Added columns and tables remain unused | Stops data retention cleanup. Inferred from stage code: rolling back to Stage F or earlier cancels queued Feishu/DingTalk proactive notifications (`"Proactive notifications are not yet enabled for this channel"`), breaks web confirmation links (`/bot-approve.html` absent), and leaves pending drafts unexecuted. Rolling back to Stage E or earlier stops DingTalk configs from connecting |
| Final version → Pre-IM version without credential re-encryption | Stop all new-version replicas and start old version | Old version can read configs and use plaintext secrets, but lacks lease epochs so all new replicas must stop first. Added columns and tables remain unused. Old version lacks the channel column and reads Feishu/DingTalk configs as WeCom configs (inferred from code, not drilled); disable those configs before rolling back |
| Final version → Pre-IM version after credential re-encryption | **Must** stop all new-version replicas → restore pre-upgrade backup → start old version | Chats, configs, and notifications created after the maintenance window must be reconciled manually by downtime window; records deleted by retention cleanup are restored with the backup |

Drill results: [R1 acceptance record, Section 3](testing/im-r1-acceptance.md) (Stage B, MySQL 8.4.13) and [Final test record, Section 3](testing/im-final-test-record.md) (Final version, including first retention cleanup pass).
