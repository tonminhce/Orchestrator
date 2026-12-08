# Enterprise IM Integration Final Test Record (Stages A-H)

Corresponds to `docs/proposals/enterprise-im.md` §10 and §11, and operations guide `docs/im-channels.md`. Status values: Pass, Fail, Not Run, Blocked; cases where the acceptance lead confirmed overall without itemized reporting are marked separately. All times are Beijing Time (UTC+8).

## 1. Versions and Stages

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im`, baseline `origin/main@e89cda9`, merged into `origin/main@6f606cf` on 2026-11-20 |
| Final code commit | `6df93df` (merge commit; only documentation commits thereafter) |
| Channels | WeCom (chat, notifications, web confirmation), Feishu (read-only private chat, notifications), DingTalk (read-only private chat, notifications) |

| Stage | Key Commits | Scope | Acceptance |
| --- | --- | --- | --- |
| A | `e8f24e3`, `edd060a`, `386a7b1`, `addcaa1` | Channel contracts, WeCom wrapper, SDK probe (standalone module) | Automated |
| B-D | `7fc24c1` | Config scoping, physical columns, credential encryption, lease epoch, two-phase send, two-phase binding, read-only Bot, migrations 036/037 | Automated; staging upgrade drill (R1 record §3) |
| E (R1) | `5d52656`, `57c5450`, `b533691`, `e148fe1` | Feishu private chat end-to-end | Passed 2026-11-18, [R1 Record](im-r1-acceptance.md) |
| F (R2) | `f9c94e0`, `64e1619` | DingTalk Stream private chat end-to-end | Passed 2026-11-19, [R2 Record](im-r2-acceptance.md) |
| G | `32e8eea`, `03f9541`, `74bbc34`, `f86881a` | Feishu & DingTalk proactive notifications; DingTalk expired-reply proactive private resend; WeCom web confirmation | Passed 2026-11-20 (not reported item-by-item), [Stage G Record](im-stage-g-acceptance.md) |
| H | `859e0bf`, `96efdf8`, `6df93df` | Data retention and native log cleanup, installation config, merge to main, migration & rollback guide | This record |

## 2. Automated Results on Final Code (`6df93df`, 2026-11-20)

| Scope | Environment | Result |
| --- | --- | --- |
| `go build ./...`, `go vet ./...` | Go 1.26.11 | Pass |
| `gofmt -l internal cmd` | — | All files modified on this branch pass; `internal/domain/workflow.go` and `internal/runtime/workspace_preparation_test.go` are similarly unformatted on `origin/main` and untouched by this branch |
| `go test -p=2 ./...` (after `scripts/build-chatbot.sh`) | Local SQLite | All pass except the two items below |
| ↳ `cmd/agentflow` `TestSDNotifySendsReadyAndMainPID` | Local | Failed, environment-related: local temp directory path too long, Unix socket bind returns `invalid argument`; fails identically on `origin/main@6f606cf` |
| ↳ `internal/runtime` 7 Docker cases | Local | Failed, no Docker locally; fails identically on `origin/main@6f606cf` |
| All `internal/repo` MySQL cases | MySQL 8.4.13 | All pass except `TestMySQLReadsObserveExternalChangesWithoutReload`; fails identically on baseline |
| Branch MySQL cases: lease contention, Stage G statements, data retention | MySQL 8.4.13; MariaDB 10.11 | Pass |
| Feishu fault tests F1-F6, DingTalk fault tests D1-D5 | MySQL 8.4.13 | Pass (123s, 65s) |
| Data retention: retention boundaries, terminal states only, body purge leaves `updated_at` untouched, no resend or retry after purge, expired drafts, batching | SQLite; MySQL 8.4.13; MariaDB | Pass |
| Native log cleanup: mixed-origin dir deletes only mapped expired files; other users, web assistant, non-expired, and symlinks outside HOME preserved; Codex matches by thread ID and cleans thread index; unregistered CLIs marked `unsupported`; shared sessions skipped | Local temp dir | Pass |
| Frontend `webtest` (`npm run coverage`) | Node 22.23.5 | 222 passed, line coverage 87.89% (threshold 85%) |
| `scripts/test-install.py` | Local | 50 passed |
| `scripts/check-public.py`, `scripts/collect-go-notices.py` | Local | Pass (95 modules) |
| `govulncheck ./...` | Local | Code unaffected (1 vulnerability in dependency, uncalled) |
| SDK probe `scripts/im-sdk-probe`: tests and `govulncheck` | Local | Pass; no vulnerabilities |
| OpenAPI | Local | YAML parses; all `/api/notification*` and `/api/bot*` routes in `server.go` have entries |
| Go coverage gate, real browser cases, `scan-secrets.sh`, Playwright e2e | — | Not Run: depends on CI Linux environment and browser; executed by PR `platform` and `e2e` workflows |

## 3. Final Version Upgrade and Rollback Drill

Environment: local MySQL 8.4.13. Old binary built from `origin/main@6f606cf`, new binary built from `6df93df`. Time: 2026-11-20 01:07-01:12.

**Pre-upgrade data** (written via old version API, plus historical rows inserted via SQL): 4 WeCom configs (including shared Bot ID and one rejected duplicate enable); 4 bindings (normal, shared, orphaned, incomplete); 6 interactions: 1 replied 200 days ago, 1 replied 100 days ago, 1 recent replied, 1 reply_failed, 1 ready, 1 running; 4 notification deliveries: 1 sent 200 days ago, 1 still pending 200 days ago, 1 failed 100 days ago, 1 recent sent; 1 pre-upgrade native log file in user's CLI HOME. Backup `mysqldump --single-transaction`, 84 KB.

| Step (Guide §2) | Actual Result |
| --- | --- |
| 3. Start new version with `AGENTFLOW_BOT_WORKERS_ENABLED=false` | Workers off; connections `offline`; saving config returns `503 bot_maintenance`. **Data retention did not run**: 6 interactions and 4 notifications preserved intact, no `bot retention` in logs |
| 4. 036, executed twice | 15 new columns `present=1`; 4 `wecom` configs, 2 receive slots, 0 unbackfilled; 0 interactions missing project. Identical output on both runs. `updated_at` on 200-day-old interaction untouched |
| 5. 037, executed twice | Listed 1 shared and 1 orphaned binding; 2 uniquely owned backfilled; `legacy_unmapped` listed 4 rows. Identical output on both runs |
| 6. Credentials | `plaintext=4` -> `reencrypt` rewrote 4 rows -> re-run skipped 4 rows -> `plaintext=0 kid_h1=4`; no plaintext in DB |
| 8. Restart with workers enabled (default 90/180 days) | Log `bot retention: interaction bodies=2 interactions=1 notification bodies=2 notifications=1 ...`. 200-day-old replied interaction and sent notification deleted; 100-day-old interaction body cleared, `body_purged_at` recorded, `updated_at` unchanged; 100-day-old failed notification body cleared, `content_source=purged`, retry returns 409; recent, ready, and running interactions untouched; 200-day-old pending notification not deleted (handled as expired by notification worker per existing rules); pre-upgrade native log file retained |
| New schema | `bot_interactions.body_purged_at`, `send_route`, `notification_deliveries.send_key`, `receipt_source`, `bot_native_sessions.cleanup_detail`, `cleaned_at`, `bot_user_bindings.target_verified_at` added by startup DDL; `bot_pending_drafts` uses `utf8mb4_unicode_ci` |
| Rollback A: run old version directly on migrated DB | Starts, reads config, and claims connections, but Secret is encrypted and unusable by old version. **Unsupported** |
| Rollback B: restore backup then start old version | Row counts across 4 tables match pre-upgrade (6 interactions, including records deleted by retention), Secret is plaintext, no new columns in DB; old version reads all 4 Bots and claims connections |

No live WeCom callbacks locally, so WeCom connections stayed in "Reconnecting", matching the R1 drill.

## 4. Traceability of Live Acceptance Checklist (Proposal §11.2)

| ID | WeCom | Feishu | DingTalk | Evidence |
| --- | --- | --- | --- | --- |
| IM-01 Create & rotate Bot | Regression item, not run separately | Pass (R1-01, R1-02) | Pass (R2-01, R2-02) | R1, R2 records; rotation not run live, covered by automation |
| IM-02 Two-phase binding | Regression item, not run separately | Single-user path pass (pre-R1-05), cross-user Not Run (waived) | Single-user path pass (R2-04) | `64e1619` fixed links on plain-text channels |
| IM-03 In-chat queries | Regression item, not run separately | Pass (R1-05 received natural-language reply) | Pass (R2-02 first message received reply) | Three query types not reported individually |
| IM-04 Duplicate inbound | Not Run | Not Run (waived), F1 & F2 pass | Not Run (waived), D1 & D2 pass | Fault tests |
| IM-05 Restart & failover | Drill step 8: running marked interrupted, ready kept | Not Run (waived), F4 & F5 pass | Not Run (waived), D3 & D4 pass | Fault tests, §3 of this record |
| IM-06 Unknown send outcome | Not Run | Not Run (waived), F5 & F6 pass | Not Run (waived) | Automated |
| IM-07 Read-only & revocation | Regression item | Write rejection pass (R1-05); revocation Not Run (waived) | Not Run (waived) | Read-only policy & revocation tests |
| IM-08 WeCom regression & fallback send | Not Run (waived, R1-12) | — | — | Unit tests; in staging, old Bots readable, decryptable, and claim connections |
| IM-09 DingTalk reply expiration | — | — | G-07 confirmed pass (not reported item-by-item) | D5, Stage G service tests |
| IM-10 Proactive notifications | G-10 regression confirmed pass (not reported item-by-item) | G-01, G-03 confirmed pass (not reported item-by-item) | G-02, G-03 confirmed pass (not reported item-by-item) | Stage G record |
| IM-11 Manual resend | Not Run | Not Run | G-07 confirmed pass (not reported item-by-item) | Automated |
| IM-12 Data upgrade & rollback | Pass (drill env: R1 §3, §3 of this record) | Same as left | Same as left | Executed once on team staging DB per R1 guide; final version run in drill env only |

**Data retention (Stage H) has no live acceptance item**: cleanup starts at 90 days by default, and staging lacked data that old. Recommend temporarily setting `AGENTFLOW_BOT_BODY_RETENTION_DAYS=1` and `AGENTFLOW_BOT_RECORD_RETENTION_DAYS=2` on staging DB to observe one cycle before restoring defaults.

## 5. Feishu & DingTalk Web Confirmation (Added 2026-11-20)

Per acceptance lead's request, "Web confirmation" was added to "Execution permission" for Feishu and DingTalk to create Requirements, dispatch, or start LOOPs from private chat. "Auto-execute" remains WeCom-only.

Automated: saving config accepts "Read-only" and "Web confirmation" for Feishu and DingTalk while rejecting "Auto-execute"; ran web confirmation end-to-end once each for Feishu and DingTalk: does not execute before confirmation, reply is plain text with link on its own line, creates only once after originator confirms, duplicate confirmation does not re-execute; config UI shows only the two options.

| ID | Scenario | Steps & Pass Criteria | Status |
| --- | --- | --- | --- |
| W-01 | Feishu create Requirement | Select "Web confirmation" for execution permission, ask to create a Requirement in private chat: summary and standalone-line link received; after originator opens, signs in, and confirms, Requirement created once; clicking confirm again shows result only | Not Run |
| W-02 | DingTalk create Requirement | Same as W-01 | Not Run |
| W-03 | Start LOOP | Ask in Feishu or DingTalk to dispatch a Requirement to a LOOP or start a run: after confirmation, run appears on platform once | Not Run |
| W-04 | Invalidation | Another platform account opens link and sees no content; after sender `/unbind`s, original link shows invalidated | Not Run |
| W-05 | Select LOOP | Say "Create a Requirement: xxx" in private chat (no LOOP specified): summary states "Project default · Name"; dropdown on confirmation page lists "Project default LOOP (Name)" first and selected by default, plus generic templates; switch to another LOOP and check start immediately, then confirm -> Requirement binds selected LOOP and run appears on platform | Not Run |
| W-06 | Named LOOP | Say "Create a Requirement: xxx, using <some LOOP>" in private chat: summary shows that named LOOP | Not Run |
| W-07 | Feishu confirmation card | Ask to create Requirement in Feishu private chat: confirmation card received (not just a link); after clicking "Confirm and start LOOP", "Action executed... started" message received, one Requirement and one run on platform; clicking again prompts already executed | Not Run |
| W-08 | Card cancel & click by others | Another bound member clicks the same card: toast only says "Only the originator can confirm"; originator clicks "Cancel" -> card updates to "Cancelled, not executed" and buttons disappear | Not Run |
| W-09 | Select LOOP in card | Ask to create a Requirement in Feishu: card has LOOP dropdown defaulting to "Project default LOOP (Name)"; switch to another LOOP and click "Confirm and start LOOP" -> Requirement binds selected LOOP and starts | Not Run |
| W-10 | Confirm in group, reply in group | `@` Bot in group to create Requirement, originator clicks confirm: card buttons immediately turn into status line, execution result appears as a reply to the card in the group; private-chat requests still reply in private chat | Not Run |
| W-11 | Select repository | Project has 2+ repos with a default repo set: ask in Feishu to create Requirement, summary and card show "Repository: Project default · Name"; switch "Repository" dropdown in card and confirm -> Requirement binds selected repo; confirmation page also allows changing; saying "create in <some repo>" puts that repo in summary | Not Run |
| G-11 | Group chat `@` Bot | Add bot to group on both Feishu and DingTalk: messages without `@` get no reply; `@` Bot question receives reply using speaker's permissions; unbound member `@`ing receives binding link | Not Run |
| M-01 | Select reply model on create | Create new Feishu Bot, open Step 1 "Reply model", select a model and save: list shows that model; chat replies use that model; can switch back to "Default" | Not Run |

## 5A. Feishu & DingTalk Notification Cards (Added 2026-11-20)

Per acceptance lead's request, Needs review and execution-failed notifications in Feishu and DingTalk are sent as cards with buttons for direct approval on click (guide §8.5).

Automated: Feishu cards are `interactive` messages with action and delivery IDs in button values and user text not rendered as Markdown; DingTalk sends text when no template is configured and calls `createAndDeliver` (`STREAM` callback, `IM_ROBOT` scope, button toggle variables) when template is set; click callbacks on both channels map to card actions and unknown actions are dropped; clicks execute through common inbound path and reply in private chat, while non-recipient clicks go to their own session (subsequently handled as expired); Feishu click passes waiting node end-to-end and second click prompts already handled; notification-only Bots do not send cards.

| ID | Scenario | Steps & Pass Criteria | Status |
| --- | --- | --- | --- |
| C-01 | Feishu card approval | Add `card.action.trigger` long-connection callback in developer console; run a LOOP with a manual confirmation node: recipient receives card, clicks "Approve" -> toast appears, "Action completed" message received, node approved on platform | Not Run |
| C-02 | DingTalk card approval | Create template per guide and enter template ID; same as C-01 | Not Run |
| C-03 | Duplicate click | Click same card again: prompts expired or already handled, node unchanged | Not Run |
| C-04 | Failed node | Script node fails: card shows "Retry" and "Manual approve", clicking yields correct result | Not Run |
| C-05 | Empty template | Clear DingTalk template ID: notifications revert to plain text | Not Run |

## 5B. Run Progress Returned to Originating Session, Chat Clarification (Added 2026-11-20)

Per acceptance lead's request: runs started from chat send failure, waiting, and completion updates back to the originating session (guide §8.6); clarify Requirements in Feishu and DingTalk private and group chats where any group member can answer, distinguishing answers from chitchat, confirming with the speaker when the model is unsure, and restricting save to Requirement assignee, originator, and project maintainers (guide §8.7).

Automated: starting a Requirement run from group records group and originator; node failures, waiting, and completion route back to group or originator based on source, one run replies to only one session, early startup events are backfilled by Requirement source, runs without source do not send; any bound member can click group cards while unbound, read-only, and non-project members are rejected, clicks enqueue into group session and record operator on card; Feishu sends group messages by `chat_id` while DingTalk calls group message API and `IM_GROUP` cards. Clarification: start, questions sent to session, numbered answers, model classifies chitchat, confirms with speaker when unsure (clicks by others rejected), auto-advances to next round when all answered, responder recorded in next round input, conclusion not auto-written to Requirement, regular members cannot save, assignee saves once, every private-chat message counts as answer, 3-minute auto next round, 30-minute pause and resume, post-end commands prompt no active clarification; MySQL 8.4 source and session statements.

| ID | Scenario | Steps & Pass Criteria | Status |
| --- | --- | --- | --- |
| O-01 | Group-started run fails | `@` Bot in Feishu group to create Requirement and click "Confirm and start LOOP", make a node fail: group receives failure card (reason, Retry, View details), even with no notification Bot configured on the LOOP | Not Run |
| O-02 | Group member clicks card | Another bound project member clicks "Retry": card shows "<name> submitted 'Retry'", buttons disappear; result replies in group naming operator; unbound member click shows toast only | Not Run |
| O-03 | Waiting & completion | LOOP with manual confirmation node: group receives pending card, continues after clicking "Approve"; on completion group receives "LOOP completed" | Not Run |
| O-04 | Private chat origin | Confirm and start in private chat: above messages go to originator, not to any group | Not Run |
| O-05 | DingTalk group | Same as O-01 through O-03 in DingTalk group (card if template configured, text otherwise) | Not Run |
| L-01 | Start clarification in group | `@` Bot in Feishu group with "clarify <Requirement ID>": replies "Clarification started", minutes later group receives Q1, Q2... question card | Not Run |
| L-02 | Numbered answers & chitchat | Two members each `@` Bot answering "Q1: ..." and "Q2: ...": each receives "Recorded"; `@` Bot with unrelated question gets normal reply without entering clarification | Not Run |
| L-03 | Confirm when unsure | `@` Bot sends an ambiguous message: Bot asks "Is this an answer to Qn?"; others clicking button are rejected, speaker clicking "Yes" records it | Not Run |
| L-04 | Next round | All answered auto-starts next round; or click "Submit answers, next round"; or auto-starts after 3 minutes of idle | Not Run |
| L-05 | Save permissions | After clarification conclusion appears, regular member clicking "Save clarification result" gets toast only; after Requirement assignee, originator, or maintainer clicks, Requirement description appends conclusion, status becomes clarified, and TAPD/Gongfeng item writes back to original ticket; clicking again prompts already saved | Not Run |
| L-06 | Save and start | Click "Save and start LOOP": Requirement starts and run progress returns to this group per O-01 | Not Run |
| L-07 | Private chat clarification | Clarify in private chat: every message counts as an answer without confirmation prompts | Not Run |
| L-08 | DingTalk | Clarify in DingTalk group: questions are text, completed via text commands like "next round", "save clarification", "yes/no" | Not Run |
| L-09 | Pause and end | After 30 minutes without answers, receives pause notice; sending "resume clarification" re-sends questions; sending "end clarification" then "next round" prompts no active clarification | Not Run |

## 5D. Node Asks Question to Session (Added 2026-11-20)

Per acceptance lead's request: when any LOOP node needs supplementary info, the question is sent to the run's Feishu or DingTalk session; answers in the session are submitted to the same node of the same run to continue execution. IM and the platform UI share the same pending-question node, cannot submit again once answered, node finished, or run cancelled, and speaker's project permission is checked on answer (guide §8.8). Project/LOOP toggles for pre-start clarification are out of scope and reverted.

Automated: for a run started in group, after node submits `human` decision, group receives "Node needs supplementary info", question, and reply instructions (Feishu and DingTalk once each; DingTalk omits quote instruction), with card status "Pending" for question; after member `@`s Bot with "answer: ...", the original node of the original run returns to pending execution with the answer written into node feedback and human supplement context, run count unchanged, card invalidated; second answer to same question (quote or "answer:") rejected, group answer after platform answer rejected; rejected after run cancelled; unbound member gets binding link, read-only member rejected, node unchanged; Feishu quote-replying to question message counts as answer without prefix, multiple questions list numbers and select via "answer 1:"; private-chat questions go to originator and can only be answered in their private chat; ordinary messages do not count as answers. Feishu question card has only answer input box and "Submit answer" (form submission), empty answer rejected on card, card locks and shows answer after submission, answer submits to original node via card and second submission rejected; WeCom questions switched to text messages (neither LOOP notification nor originating-session return sends cards), quote-replying to that message submits the answer.

| ID | Scenario | Steps & Pass Criteria | Status |
| --- | --- | --- | --- |
| Q-01 | Answer node question in group | Start a LOOP in Feishu group and make a node request supplementary info: group receives question; member `@`s Bot with "answer: ...": replies "Submitted answer to '<node>'" naming responder, that node of the original run re-executes using the answer, and only that one run exists in runs list | Not Run |
| Q-02 | Quote reply | Quote question message directly in Feishu group with answer text: same as Q-01 | Not Run |
| Q-03 | Submit once only | Answer again after Q-01, or "Supplement info & rerun current node" on platform first then answer in group: prompts already answered, node unaffected | Not Run |
| Q-04 | Run cancelled | Cancel run after node asks question, then answer in group: prompts run cancelled | Not Run |
| Q-05 | Permissions | Unbound member answering receives binding link; read-only member answering prompts no execution permission; node stays waiting | Not Run |
| Q-06 | DingTalk | `@` Bot in DingTalk group with "answer: ...": same as Q-01; question message mentions only "answer:" method | Not Run |
| Q-07 | Feishu card input box | Question card has only answer input box, "Submit answer", and "View details", without "Approve & continue" or "Rerun"; submitting blank prompts "Please enter an answer first"; submitting after filling shows "<name> submitted answer: ...", input box disappears, result matches Q-01 | Not Run |
| Q-08 | WeCom | Same as Q-01 in WeCom group: question is sent as text message, quote-replying to that message with answer submits it | Not Run |

## 5C. WeCom Alignment with Feishu (Added 2026-11-20)

Per acceptance lead's request, WeCom added write-operation confirmation cards, run progress routed back to originating session, and chat clarification, all using cards (guide §8.3, §8.6, §8.7).

Automated: confirmation card rendering (multi-select card has 3 dropdowns, up to 10 items each while keeping default and current selection, notice if truncated; button card includes platform link; locks into same-type card after handling); submit event parses repository, LOOP, and action, unknown actions dropped; submissions by others have no effect, out-of-project repositories rejected, originator submission saves selections and enqueues into originating session; end-to-end via mock long connection: sends card after reply, updates card in callback after submission, sends execution result into group; clarification card task ID carries session and button references, regular members cannot end clarification; WeCom run origin delivers by `chat_id` and queues via long connection (marked conversation unavailable when chat disabled); WeCom quoted text recognized as answer to question.

| ID | Scenario | Steps & Pass Criteria | Status |
| --- | --- | --- | --- |
| E-01 | Confirmation card | Select "Web confirmation" for WeCom Bot, `@` Bot in group to create Requirement: card appears after text summary with 3 dropdowns ("Repository", "LOOP", "After submit"); change repository and LOOP, select "Confirm and start LOOP", and submit -> card greys out and locks, group receives execution result, Requirement binds selected repository and LOOP and starts | Not Run |
| E-02 | Submitted by others | Another member submits the same card: group prompts "Only the originator can confirm this action", nothing executed | Not Run |
| E-03 | Progress returned to group | Node fails or waits in run started by E-01: group receives card; another bound member clicks "Retry" or "Approve" -> card updates with result; on completion group receives "LOOP completed" | Not Run |
| E-04 | Clarification | `@` Bot in group "clarify <Requirement ID>": receives question text and card with buttons; answer, confirm, and save per L-02 through L-05 | Not Run |

## 6. Open Items

1. **DingTalk proactive private chat permissions**: exact permission name and whether `robotCode` works with Client ID were not reported from live environment (Stage G record §3).
2. **Waived items**: waived items from R1 and R2 and overall confirmation of Stage G have no per-item live evidence; retained as "Not Run" or "Confirmed Pass (not reported item-by-item)" above.
3. **Multi-replica deployment**: native log cleanup requires shared `AGENTFLOW_ASSISTANT_SESSION_DIR`, otherwise other replicas record `missing` (guide §9.2).
4. **CLIs with unregistered log locations**: Bot logs for engines such as OpenCode and Kimi Code are marked `unsupported` and require manual cleanup.
5. **CI items**: Go coverage gate, real browser cases, secret scanning, and e2e are run by PR CI; CI results are authoritative.
6. **Personal login in commit message**: commit `57adbf2` message contains a staff login; file was corrected in `c9ea35e`; rewriting commit message requires force-push and was not performed.
