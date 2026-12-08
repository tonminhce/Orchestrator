# R2 Acceptance Record: DingTalk Private Chat End-to-End

Corresponds to `docs/proposals/enterprise-im.md` Stage F and operations guide `docs/im-channels.md` §4A. Status values: Pass, Fail, Not Run, Blocked. All times are Beijing Time (UTC+8).

## 1. Pinned Acceptance Commit

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im` |
| Acceptance commit | `f9c94e07b87c4de8aaaa19e421cd8fd30f62b86e` |
| Build | `bash scripts/build-chatbot.sh && go build -o bin/agentflow ./cmd/agentflow` (Go 1.26.11, Node 22); Compose deployment follows standard procedure |
| Upgrade | No new database migration when upgrading from R1: new `tenantExpected` is stored in config payload, session reply URL uses existing `reply_route` column; swap binary directly |

Only documentation commits follow this commit. If code fixes are needed during acceptance, a new acceptance commit is produced and a row is appended to this table.

| Fix Acceptance Commit | Reason |
| --- | --- |
| `64e1619` | Binding link could not be opened in real DingTalk: Feishu and DingTalk use plain-text messages, and the closing parenthesis of Markdown links was parsed into the URL. Changed to put link on its own line, with tolerant token extraction on the binding page |

## 2. Automated Results (2026-11-18)

| Scope | Environment | Result |
| --- | --- | --- |
| DingTalk adapter unit tests: event mapping, credential verification, ping/ack/enqueue timeouts, `disconnect`, heartbeat timeout and late frames, frames during close, cancellation, reply classification, redirect blocking | Local, `-race` 3 consecutive runs | Pass |
| Service layer end-to-end: auto enterprise confirmation, cross-enterprise drop, route encryption and post-reply clearing, unknown outcome not auto-resent, session reply expiration | Local | Pass |
| Repo: expected enterprise lock, conflict retention, CorpId correction, immutable after lock, encrypted route bound to interaction | Local | Pass |
| HTTP: missing CorpId, failed credential check not saved, auto-execution forbidden, changing CorpId after lock rejected | Local | Pass |
| Full `go test ./...` | Local | Only baseline environmental failures remain (`cmd/agentflow` Unix socket path, `internal/runtime` Docker) |
| `internal/repo` MySQL integration tests | MySQL 8.4.13 | 362 passed; `TestMySQLReadsObserveExternalChangesWithoutReload` fails identically on baseline |
| Feishu fault tests F1-F6 | MySQL 8.4.13 | Pass; route-clearing changes did not affect Feishu |
| DingTalk fault tests D1-D5 | MySQL 8.4.13 | Passed 2 consecutive runs; see §3 |
| Frontend `webtest` | Node 22.23.5 | 209 passed, coverage 87.61% (threshold 85%) |
| `go vet`, `check-public.py`, dependency license inventory (92 modules), govulncheck | Local | Pass; newly added DingTalk SDK has no vulnerabilities |

## 3. Fault Tests (Mock DingTalk Gateway + Real MySQL 8.4 + Real Receiver Process)

`internal/botinteraction/dingtalk_fault_mysql_test.go`. The parent process mocks DingTalk's endpoint, Stream frames, and session Webhook, as well as the model. The receiver runs production code in a child process and simulates crashes with SIGKILL.

| ID | Scenario | Result | Model Runs | Webhook Calls |
| --- | --- | --- | --- | --- |
| D1 | Same message delivered with 3 frame IDs during model execution; also the first message | replied; all 3 acks return 200; enterprise auto-confirmed, `config_version` incremented by 1 | 1 | 1 |
| D2 | Database write locked for 4 seconds | Ack 500 at 2.507s; handled normally upon redelivery | 1 | 1 |
| D3 | Gateway stops returning pong during model run, pushes late frame on old connection after 3s (scenario where SDK would crash) | Receiver process did not exit, auto-reconnected; reply sent normally, and new messages after reconnect processed normally | 1 | 1 |
| D4 | Receiver process crashes after reply request sent and before response returns | New process takes over and marks `reply_unknown`, no auto-resend; manual resend creates generation 2 and delivers | 1 | 2 (second is manual resend) |
| D5 | Before reply generation finishes, session Webhook remaining TTL is under 10 seconds | `reply_failed / route_expired`, reply body preserved, route cleared, Webhook not called | 1 | 0 |

## 4. R2 Live Environment Acceptance (Itemized)

Live environment refers to a real DingTalk enterprise and pilot accounts. On 2026-11-19, after deploying `64e1619` to the staging instance, the acceptance lead completed the passing items below; remaining items were not executed separately in the live environment. "Existing evidence" comes from automated or simulated environments and cannot substitute for live acceptance.

| ID | Scenario | Steps & Pass Criteria | Status | Existing Evidence |
| --- | --- | --- | --- | --- |
| R2-01 | Credential verification | Save with wrong Client Secret -> prompts `credential_invalid` and does not save; save with right secret -> succeeds with status "Enterprise pending confirmation" | Pass (happy path) | HTTP tests |
| R2-02 | Enterprise auto-confirmation | Enter correct CorpId, pilot member sends first private chat message: enterprise auto-confirmed, **this message receives a normal reply**, connection stays up | Pass | D1, service layer tests |
| R2-03 | Enterprise conflict | Intentionally enter wrong CorpId and send message: status becomes "Enterprise conflict", receives only "Completing enterprise confirmation" prompt; after fixing CorpId and sending again, recovers | Not Run | Repo tests |
| R2-04 | Two-phase binding | Same as R1-03: member B sending A's code fails, A sending own code succeeds | Pass (single-user path, after `64e1619`) | Binding tests (shared with Feishu) |
| R2-05 | Read-only queries | Query project status, LOOP progress, and personal to-dos; replies received in original chat | Not Run | Read-only policy tests |
| R2-06 | Write request | Request creating a Requirement: prompts to perform on platform page, no new data created on platform | Not Run | Read-only policy tests, R1-05 passed on live Feishu |
| R2-07 | Duplicate delivery | Send message while test DB runs `FLUSH TABLES WITH READ LOCK` for 4s: receives only one reply, creates only one interaction | Not Run | D1, D2 |
| R2-08 | Restart recovery | Restart container during model processing: receives one "Previous turn interrupted" reply; Stream auto-reconnects | Not Run | D3, D4 |
| R2-09 | Session reply expiration | Record actual `sessionWebhookExpiredTime` duration; after expiration, logs page shows "Session reply authorization expired" and resend is disabled | Not Run | D5 |
| R2-10 | Non-text and group chat | Sending image receives "Text only" prompt; `@` mentioning bot in group gives no reply and increments group message counter on connection | Not Run | Service layer tests |
| R2-11 | Revocation & unlink | Same as R1-08 | Not Run | Revocation tests |
| R2-12 | Regression | Feishu and WeCom Bots send and receive normally on the same build | Not Run | F1-F6, full regression |

### Acceptance Conclusion

At 2026-11-19 20:06, the acceptance lead confirmed R2 had no issues and approved proceeding to Stage G, on deployed version `feature/enterprise-im@64e1619`.

- Passed in live environment: R2-01 (happy path), R2-02, R2-04 (single-user binding).
- Remaining items were not executed separately in live environment and were waived by the acceptance lead; evidence is listed in the table above and §3 fault tests. Results from supplementary pilot tests will be appended to this table without changing this conclusion.
- Live environment facts: the first private chat message auto-confirmed the enterprise, showing `chatbotCorpId` matches the CorpId in admin console; reply delivered normally, showing sessionWebhook is within the allowlist (`oapi.dingtalk.com/robot/sendBySession`); whether `robotCode` equals Client ID was not recorded, and Stage G proactive private chat sends using Client ID and will display DingTalk's error code if trial send fails.

**Facts to record in live environment**:
- Whether `chatbotCorpId` format matches the CorpId shown in admin console exactly, which determines whether R2-02 auto-confirms;
- Whether `robotCode` is present in raw events and whether it equals Client ID;
- Domain and path of `sessionWebhook`. If not `oapi.dingtalk.com/robot/sendBySession`, messages are dropped as `untrusted_webhook` and require reporting to adjust the allowlist.

## 5. Prerequisites for Live Acceptance

1. **DingTalk enterprise internal app**: enable bot capability, select Stream mode for message receiving, and publish to pilot members. Provide Client ID, Client Secret, and enterprise CorpId; see guide §4A.1.
2. **Deployment**: deploy acceptance commit `f9c94e0` or later documentation commits; machine must reach `api.dingtalk.com` and `oapi.dingtalk.com`. Stream is outbound-only and requires no open inbound ports.
3. **Pilot accounts**: two regular project members, each with personal model credentials configured.
