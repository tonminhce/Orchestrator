# R1 Acceptance Record: Feishu Private Chat End-to-End

Corresponds to `docs/proposals/enterprise-im.md` Stages A-E and operations guide `docs/im-channels.md`. Status values: Pass, Fail, Not Run, Blocked. All times are Beijing Time (UTC+8).

## 1. Pinned Acceptance Commit

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im` |
| Acceptance commit | `57c54503c0f25658a043128b00b8cdce1fd82db5` |
| Baseline | `origin/main@e89cda9` |
| Build | `bash scripts/build-chatbot.sh && go build -o bin/agentflow ./cmd/agentflow` (Go 1.26.11, Node 22) |

Only documentation commits follow this commit, verifiable with `git diff 57c5450 HEAD --stat -- . ':!docs'`, which should output empty. If code fixes are needed during acceptance, a new acceptance commit is produced and a row is appended to this table.

## 2. Automated Results (2026-11-18)

| Scope | Environment | Result |
| --- | --- | --- |
| Full `go test ./...` | Local | 28 packages passed. `cmd/agentflow` (Unix socket path too long) and `internal/runtime` (no Docker) fail identically on unmodified baseline |
| `go vet`, `check-public.py`, Go dependency license inventory | Local | Pass |
| `internal/repo` MySQL integration tests | MySQL 8.4.13 | 361 passed. `TestMySQLReadsObserveExternalChangesWithoutReload` fails identically on baseline (analytics related, unrelated to IM) |
| MySQL tests requiring isolated DBs (6 suites) | MySQL 8.4.13 | 41 passed |
| 036/037 migration tests | MySQL 8.4.13, MariaDB 10.11 | Pass. First run on 8.4 caught `ONLY_FULL_GROUP_BY` violation in 037, fixed in acceptance commit |
| Feishu multi-process fault tests F1-F6 | MySQL 8.4.13 | Pass; see §5 |
| Frontend `webtest` | Node 22.23.5, production bundle | 208 passed, coverage 87.58% (threshold 85%). Acceptance commit did not modify frontend |
| Dependency vulnerability scan | govulncheck v1.9.0 | No vulnerabilities in new dependencies; one pre-existing `golang.org/x/crypto` entry in baseline is unreachable |

## 3. Staging Upgrade and Rollback Drill

Environment: MySQL 8.4.13 in local sandbox (official Debian 12 package, default `sql_mode`). Old binary built from `origin/main@e89cda9`; new binary built from acceptance commit. Time: 2026-11-18 15:28-15:33.

**Pre-upgrade data**: all written via old version API.

- 4 WeCom configs:
  - Chat A, Chat C;
  - Notification B1, B2 sharing the same Bot ID;
  - Plus one duplicate enable rejected by old version (409).
- 4 bindings:
  - 1 normal;
  - 1 shared Bot ID;
  - 1 orphaned;
  - 1 incomplete.
- 4 interactions: 1 each of replied, reply_failed, ready, running.
- Backup: `mysqldump --single-transaction`, size 81 KB.

| Step (Guide §2) | Actual Result |
| --- | --- |
| 3. Start new version with `AGENTFLOW_BOT_WORKERS_ENABLED=false` | Logs report workers disabled; both connections `offline`, unclaimed; saving config returns `503 bot_maintenance`; reading config works |
| 4. 036, executed twice | All 15 new columns `present=1`. 4 `wecom` configs, 2 receive slots, 0 unbackfilled; 0 interactions missing project. Both runs produced identical output |
| 5. 037, executed twice | Listed 1 shared Bot ID binding and 1 orphaned binding for manual handling; 2 uniquely owned bindings backfilled `config_id`; `legacy_unmapped` listed 2 rows. Both runs produced identical output |
| 6. `-credential-action` | First `status` showed `plaintext=4`, `reencrypt` rewrote 4 rows; second `reencrypt` skipped 4 rows; final `status` showed `plaintext=0 kid_pre1=4`. All DB values prefixed `lf1:pre1:`, no plaintext found |
| 7. Restart with workers enabled | Both receive connections claimed, `epoch=1`; credentials decryptable; running interaction updated to "Previous turn interrupted..."; ready reply kept intact; all 4 interactions gained project snapshot |
| Post-upgrade APIs | Old configs read with `credentialFormat=encrypted` and legacy auto-exec write policy; stale `configVersion` returns `409 config_changed`; new WeCom Bot defaults to `readonly` with encrypted Secret; duplicate enable for same app returns `409 receive_slot_taken`; DingTalk returns `409 channel_not_ready`; Feishu verified fake App ID against **real Feishu Open Platform**, returned `400 credential_invalid` (error code 10003), config not saved; pending review list queryable by project |
| Rollback A: run old version directly on migrated DB | Starts, reads config, and claims connections; however Secret is encrypted and unusable by old version. **This rollback is unsupported** |
| Rollback B: restore backup then start old version | Row counts across 4 tables match pre-upgrade, Secret is plaintext, DB has no new columns; old version reads all 4 Bots and claims connections |

No live WeCom or Feishu callbacks were present locally, so WeCom connections stayed in "Reconnecting". This is expected; live WeCom send/receive is verified in R1-12.

## 4. Behavior Change Tests: Natural Language Replies

Baseline comparison: on `origin/main`, when the model gave a plain natural-language answer to a query without calling a terminal tool, the model ran 3 times and finally returned "Assistant did not submit a reply".

All 9 cases in `internal/httpapi/bot_natural_reply_test.go` passed:

| Case | Model Runs | Result |
| --- | --- | --- |
| Natural language answer (legacy WeCom, auto-execute) | 1 | Adopted |
| Natural language answer (read-only) | 1 | Adopted |
| Turn 1 progress only ("Let me check"), Turn 2 gives answer | 2 | Turn 2 answer adopted |
| Turn 1 empty output, Turn 2 gives answer | 2 | Turn 2 answer adopted |
| Protocol JSON with draft | 3 | Not adopted, failed |
| Protocol JSON without draft, Turn 2 gives answer | 2 | JSON ignored, Turn 2 answer adopted |
| CLI exited with failure (output an answer) | 3 | Not adopted, failed |
| No output in all 3 attempts | 3 | Failed |
| Answer contains personal credential | 1 | Adopted, credential replaced with `[redacted]` |

This test suite caught and fixed a bug: after filtering out drafts from protocol JSON during parsing, the remaining text "Will create Requirement" had been sent as a reply. Now only plain text is adopted.

## 5. Fault Tests (Mock Feishu Platform + Real MySQL 8.4 + Real Receiver Process)

`internal/botinteraction/feishu_fault_mysql_test.go`. The parent process mocks Feishu Open Platform, including long connection, protobuf frames, Message Reply, and 1-hour `uuid` deduplication, as well as the model. The receiver runs production code in a child process killed with SIGKILL to simulate crashes. Executed twice after fix (run 2 on acceptance commit) with identical results.

| ID | Scenario | Interaction Status | Model Runs | Reply Requests | Received by User | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | Same message delivered with 3 different event IDs during model run | replied | 1 | 1 | 1 | All 3 deliveries acked 200 |
| F2 | DB write locked for 4s (`FLUSH TABLES WITH READ LOCK`), exceeding 3s ack window | replied | 1 | 1 | 1 | Acked 500 at 2.501s; redelivery acked 200. Before fix, no ack was received and test failed |
| F3 | Long connection drops during model run | replied | 1 | 1 | 1 | Auto-reconnected; subsequent new messages processed normally |
| F4 | Receiver process crashes during model run | replied | 1 | 1 | 1 | Another process took over after 46s, `epoch=2`; sent "Interrupted" note without re-running model |
| F5 | Receiver process crashes after reply request delivered, before response returns | replied | 1 | 2 (same `uuid`) | 1 | New process retried with original key, deduplicated by platform |
| F6 | Reply response lost (12s no response) | replied | 1 | 2 (same `uuid`) | 1 | Retried after 5s with original key |

Final check: all 7 interactions were `replied`, with no leftover `sending` or `reply_unknown`.

## 6. R1 Live Environment Acceptance (Itemized)

Live environment refers to a real Feishu tenant and pilot accounts. Live deployment: user staging instance, `feature/enterprise-im@e148fe1`, completed around 2026-11-18 17:55. "Status" in the table below reflects live environment pass criteria; "Existing evidence" comes from drill or mock environments and cannot substitute for live acceptance.

| ID | Status | Existing Evidence | Still Needed |
| --- | --- | --- | --- |
| R1-01 Credential check | Pass | Error path: real Feishu Open Platform returned 10003 -> `credential_invalid`, not saved (§3). Happy path: after user deployed `e148fe1` (same Go code as `57c5450`) on 2026-11-18, saved real app successfully, admin page health showed "Message permission available" (user screenshot) | — |
| R1-02 Enterprise confirmation | Pass | On 2026-11-18, admin page showed enterprise confirmed and connection healthy (user screenshot); fixed pre-confirmation prompt and uninterrupted connection post-confirmation verified by user as "Verified no issues" | — |
| R1-03 Two-phase binding | Not Run (waived) | Single-user binding succeeded: pilot member bound and received model reply (R1-05). Cross-user code rejection passed in tests, not reported in live env | Member B sends A's confirmation code in B's private chat; expected to fail |
| R1-04 Read-only queries | Not Run (waived) | Bound member received normal natural-language reply (R1-05), model credentials worked; status, LOOP progress, and to-do queries not reported | Screenshots or interaction records for all 3 query types |
| R1-05 Write request | Pass | On 2026-11-18 requested "Create a Requirement titled R1 write test"; bot replied read-only mode cannot create and directed user to platform page; user confirmed no Requirement was added. Also verified "direct adoption of natural-language reply" live (§4) | — |
| R1-06 Duplicate delivery | Not Run (waived) | F1, F2 passed | Live platform redelivery |
| R1-07 Restart recovery | Not Run (waived) | F4, F5, and staging step 7 passed | Staging instance |
| R1-08 Revocation & unlink | Not Run (waived) | Tests: revocation and unlinking take effect on next turn | Pilot member |
| R1-09 Non-text & group chat | Not Run (waived) | Service tests: image receives prompt; group chat increments counter and ignores | Feishu app |
| R1-10 Cross-enterprise | Not Run (waived) | Service tests: events from other enterprises dropped, recorded as `tenant_mismatch` | Second enterprise, or change test enterprise availability scope |
| R1-11 Unknown delivery | Not Run (waived) | F5, F6 passed; 55-minute window boundary unit-tested | Outbound network control on staging instance |
| R1-12 WeCom regression | Not Run (waived) | Unit tests passed; in staging, legacy Bots read, credentials decrypted, connections claimed | A real legacy WeCom Bot |
| R1-13 Upgrade migration | Pass (drill env) | §3: 036/037 identical across two runs, `plaintext=0`, Rollback B passed | Run once more on team staging DB per guide §2 |

### Acceptance Conclusion

At 2026-11-18 21:48, the acceptance lead confirmed **R1 Acceptance Passed** on deployed version `feature/enterprise-im@e148fe1` (Go code identical to acceptance commit `57c5450`).

- Passed in live environment: R1-01, R1-02, R1-05.
- Passed in drill environment: R1-13.
- Remaining items were not executed separately in live environment and were waived by the acceptance lead; evidence for corresponding capabilities is the automated tests above and §5 fault tests.
- If these items are tested later during pilot, results will be appended to this table without altering this conclusion.

## 7. Prerequisites for Live Acceptance

1. **Feishu app**: enterprise internal app, bot capability enabled, long connection subscribed to `im.message.receive_v1`, permissions from `docs/im-channels.md` §4.1 granted, published to pilot members.
2. **Staging instance**:
   - Deploy acceptance commit `57c5450`;
   - Can reach `open.feishu.cn` (long connection is outbound-only; no inbound port required);
   - `AGENTFLOW_PUBLIC_URL` reachable from pilot members' browsers (required by binding page);
   - `AGENTFLOW_CREDENTIAL_KEYS` configured;
   - Uses MySQL 8.4.
3. **Pilot accounts**: two regular project members, each with personal model credentials configured.
4. **WeCom regression**: one active WeCom Bot.
