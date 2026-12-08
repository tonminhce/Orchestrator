# Stage G Acceptance Record: Proactive Notifications, DingTalk Expired-Reply Resend, WeCom Web Confirmation

Corresponds to `docs/proposals/enterprise-im.md` §9 and §10 Stage G, and operations guide `docs/im-channels.md` §8. Status values: Pass, Fail, Not Run, Blocked. All times are Beijing Time (UTC+8).

## 1. Pinned Acceptance Commit

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im` |
| Code commits | `32e8eea` (proactive notifications), `03f9541` (DingTalk expired-reply resend), `74bbc34` (WeCom web confirmation), `f86881a` (confirmation page embedded in binary) |
| Acceptance commit | `f86881a`, followed only by documentation commits |
| Upgrade | No manual migration script; startup incremental DDL adds columns and creates `bot_pending_drafts` (see guide §8.4) |

## 2. Automated Results (2026-11-19)

| Scope | Environment | Result |
| --- | --- | --- |
| Feishu proactive send: `open_id`, `uuid` pass-through, rejection, and missing target | Local, `-race` | Pass |
| DingTalk proactive send: token caching and re-fetch on rotation, 401 cache clear, `invalidStaffIdList`, `flowControlledStaffIdList`, 429, 5xx, unrecognized response, credential rejection | Local, `-race` | Pass |
| Notification service: trial send verification (unknown outcome does not count as verified), all 3 LOOP notification types delivered on notification-only config, Feishu unknown outcome retried with same key, DingTalk unknown outcome stops at `send_unknown`, reclaim after interruption (DingTalk does not resend, Feishu retries within window), `not_delivered` does not retain start time, stops sending and clears verification after unlink, stale waiting notifications skipped, manual confirmation and resend (new generation, new key), migrate or cancel when switching recipient | Local, `-race` | Pass |
| HTTP: unbound member cannot be selected, unknown trial send not saved, saving same recipient again skips re-trial, pending notifications require explicit choice, confirm received, test button re-runs trial send | Local | Pass |
| DingTalk expired reply switched to proactive private chat: unverified and different account rejected, new generation and new key, routes through `PushSender` instead of Webhook, duplicate clicks do not resend; HTTP layer availability flag and 409 | Local, `-race` | Pass |
| WeCom web confirmation: does not execute before confirmation, others cannot view or confirm, cross-origin requests rejected, confirm executes only once, duplicate clicks return current state, cancel, invalidated after permission revocation / unlinking / mode switch, DingTalk cannot select web confirmation | Local, `-race` | Pass |
| Draft state machine: only 1 of 8 concurrent confirmations succeeds, interrupted execution moves to needs review and cannot re-execute, expiration, rejected if parameters are modified | Local SQLite; MariaDB | Pass |
| Stage G statement integration test `TestMySQLStageGPushAndDrafts` | MariaDB (local) | Pass |
| All `internal/repo` MySQL tests | MariaDB (local) | New tests pass; `TestMySQLReadsObserveExternalChangesWithoutReload` fails identically to baseline; `TestMySQLAssistantParticipantProjectionReadOnly` uses `CAST(? AS JSON)`, unsupported on MariaDB, unrelated to this stage |
| MySQL 8.4 re-run | MySQL 8.4.13 (re-run on 2026-11-20) | `TestMySQLStageGPushAndDrafts`, F1-F6, D1-D5 pass; across all `internal/repo` MySQL tests only `TestMySQLReadsObserveExternalChangesWithoutReload` fails, matching baseline. Earlier "Not Run" note was mistaken: local MySQL 8.4 had not been wiped; see [Final Test Record](im-final-test-record.md) |
| `internal/httpapi`, `internal/notification`, `internal/botinteraction`, `internal/repo`, `internal/domain` | Local | Pass |
| Frontend `webtest` | Node 22.23.5 | 213 passed, coverage 87.63% (threshold 85%) |
| `go vet ./...`, `gofmt`, `check-public.py` | Local | Pass |

## 3. Live Environment Acceptance (Itemized)

Live environment refers to real Feishu tenants, DingTalk enterprises, and WeCom Bots. "Existing evidence" comes from automated tests and cannot substitute for live acceptance.

### Acceptance Conclusion

At 2026-11-20 00:24, the acceptance lead confirmed Stage G passed on the staging instance and approved proceeding to Stage H. Deployed version: `feature/enterprise-im@f86881a` (followed only by documentation commits).

The acceptance lead did not report individual outcomes per scenario; status in the table below is recorded as "Confirmed Pass (not reported item-by-item)", meaning overall confirmation by the acceptance lead rather than separate per-item evidence. Itemized results added during pilot testing (such as the exact permission name required for DingTalk proactive private chat and whether `robotCode` works with Client ID) will be appended to this table without altering this conclusion.

| ID | Scenario | Steps & Pass Criteria | Status | Existing Evidence |
| --- | --- | --- | --- | --- |
| G-01 | Feishu trial send | Bound member -> Step 3 refresh -> trial send and save: member receives trial message, UI displays "Trial send succeeded" | Confirmed Pass (not reported item-by-item) | Notification service, HTTP tests |
| G-02 | DingTalk trial send | Same as G-01. Record: whether extra permissions are needed, permission name, whether `robotCode` works with Client ID | Confirmed Pass (not reported item-by-item) | DingTalk proactive send unit tests |
| G-03 | All 3 LOOP notifications | Disable "Enable chat", run a LOOP bound to this Bot: waiting, failed, and succeeded notifications all arrive via private chat, delivery record shows "Sent" | Confirmed Pass (not reported item-by-item) | Notification service tests |
| G-04 | Stale waiting notification | Handle the node in platform while a waiting notification is queued: notification is not sent, record shows "Expired" | Confirmed Pass (not reported item-by-item) | Notification service tests |
| G-05 | Unlink linkage | Recipient sends `/unbind` then triggers notification: record shows "Conversation unavailable", Step 3 shows re-trial is required | Confirmed Pass (not reported item-by-item) | Notification service tests |
| G-06 | Switch recipient | Switch recipient while notifications are pending: prompt appears to redirect or cancel, result recorded in delivery logs | Confirmed Pass (not reported item-by-item) | HTTP, frontend tests |
| G-07 | DingTalk expired-reply resend | After session Webhook expires, click "Switch to proactive private send" in chat logs: original sender receives saved reply, record shows replied | Confirmed Pass (not reported item-by-item) | Service layer, HTTP tests |
| G-08 | WeCom web confirmation | Select "Web confirmation" for "Execution permission", request creating a Requirement in WeCom: summary and link received; after originator opens and confirms, Requirement is created once; clicking again shows result only | Confirmed Pass (not reported item-by-item) | HTTP, page tests |
| G-09 | Web confirmation invalidation | Another account opens link and sees no content; after unlinking, original link shows invalidated | Confirmed Pass (not reported item-by-item) | HTTP tests |
| G-10 | Regression | Existing WeCom Bot inbound chats, test notifications, and cards work as usual; Feishu and DingTalk chats work as usual | Confirmed Pass (not reported item-by-item) | Full regression |

## 4. Prerequisites for Live Acceptance

1. Deploy `f86881a` or a subsequent documentation commit; `AGENTFLOW_PUBLIC_URL` must be reachable from pilot members' browsers (required by web confirmation links).
2. Feishu app has "Send messages as the app" enabled; DingTalk app has permission to send bot private messages (see guide §4A.1).
3. At least one member bound via private chat on Feishu and DingTalk Bots; one WeCom Bot and one bound member.
