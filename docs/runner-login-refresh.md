# Runner Local Login and Automatic Renewal

Conversation workspaces and both native and Docker LOOP sandboxes share the same login preparation logic.
API Key mode uses Personal settings directly and does not go through the local OAuth refresh manager.

## Codex / Claude Code

The Runner safeguards the original host credentials. A task only receives the current access token and refresh capability for that task,
and never receives the upstream refresh token. Even if a task switches accounts, forges identity fields, or replaces the refresh token inside its own HOME,
cleanup never writes those files back to the host.

- **Codex**: The refresh token in the private `auth.json` is a random per-task handle, and
  `CODEX_REFRESH_TOKEN_URL_OVERRIDE` points to the Runner's temporary endpoint. The official CLI decides when a refresh is needed;
  the Runner requests a refresh from the OAuth service using the host's original credentials, saves the result, and returns the access token and next temporary handle.
  Retries with the same old handle reuse the original response instead of refreshing upstream again.
- **Claude Code**: Calls back to the Runner over the `oauth_token_refresh` control channel in `stream-json`,
  returning the access token via stdin. The task credential file contains no refresh token; host credentials nearing expiration are renewed before startup.
  A single LOOP closes stdin after receiving the final result; conversations keep the input channel open so further messages can be sent.

Regular Docker LOOPs use the network specified by `AGENTFLOW_DOCKER_NETWORK`. Conversation workspaces and Docker LOOPs containing nodes with Codex account login
use the relay network configuration to reach the callback on the execution machine. Preparation scripts, terminals, and execution nodes in a LOOP share the same container.

The Claude Code callback has been verified on the official **2.1.326** client, but it is an entry-point-restricted internal protocol
rather than a public, stable SDK type contract. It is currently bound to the `local-agent` entry point, with version 2.1.326 bundled.
Known older versions or initialization failures prompt for an update rather than falling back to sending the real refresh token into the sandbox.
Acceptance was not run against a live Claude subscription; tests used the official binary, synthetic credentials, and local mock auth/model services.

## Concurrency, Persistence, and Account Switching

Each credential source uses both an in-process lock and a cross-process file lock. When two LOOPs refresh concurrently, the first completes the upstream exchange,
and subsequent requests reuse the updated credentials already saved on the host. Host processes wired into the same manager also obey this lock.

Before refreshing, the exchange state is recorded; upon receiving a response, the complete new credentials are first written to a private journal, then atomically swapped into the host file and synced to disk.
Afterward, only a token-free hash receipt is kept so another Runner process can recognize the update; the journal is deleted after normal completion.
On process restart, any newly received credentials are recovered first to avoid reusing an already-rotated old refresh token.
Task cancellation does not abort an exchange already in flight, waiting up to an independent 30-second deadline to persist the result.

If a request was sent but the response is lost or unparseable, the old access token and host file are preserved;
the same refresh token will not be automatically redeemed again. Renewal can resume only after the host login source is re-authenticated or updated by another official process.
The client cannot recover a new token it never received. Explicit HTTP 4xx rejections (except 408) allow later retries.

Signing out on the host will not be resurrected by the journal; if the host switches accounts, existing tasks will not attach to the new account.
When the credential source is a symlink, the original path is also verified; if the link is deleted or repointed, the old target is no longer used and in-flight refreshes will not write back to it.
Codex anchors on both user identity and workspace; Claude uses account/organization profile metadata from the trusted host `.claude.json`.
When account profile metadata is missing, only updates with a manager receipt are accepted; other changes require restarting the task.

The default private state directory is `Orqestra/runner-auth` under the system user cache directory; you can specify a persistent directory with
`AGENTFLOW_RUNNER_AUTH_DIR`, which must sit outside task workspaces. Directory permissions are `0700` and files are `0600`.
Native managed tasks mask original credentials and refresh directories; Docker tasks only receive a private copy in the workspace.
When a task finishes, the refresh endpoint is closed and temporary credentials are removed, without writing refresh control messages to task logs.

**Standalone official CLIs launched independently on the host without the manager are not bound by this lock.**
The Runner does its best to detect and preserve host updates, but file-content re-checking is not equivalent to a shared transaction across all applications.

## Antigravity

The official CLI is left to refresh on its own inside the sandbox's private files. Current Google logins have been verified to allow concurrent reuse of the same refresh token;
a normal refresh updates the access token while keeping the refresh token unchanged.

Cleanup requires the refresh token to match the host original and verifies via Google OIDC `userinfo` that the new access token
belongs to the original account. Write-back is skipped if the access token did not change. Before writing back, `expiry` is checked to be an unexpired timestamp,
and any explicitly provided `token_type` must be `Bearer`. The host's existing account metadata and refresh token are preserved.
If the host changed, verification fails, or only the refresh token was replaced, the host record is kept as-is.
This does not implement access-only hot updates for long-running tasks, nor does it treat potential future Google refresh-token rotation as verified behavior.

## Verification

Standard tests do not read local real logins. You can explicitly enable the following tests:

```sh
# Official Codex / Claude Code: local mock auth service only; macOS sandbox-exec blocks external network and real credential access
ORQESTRA_PROBE_CODEX_BIN=/absolute/path/to/codex \
ORQESTRA_PROBE_CLAUDE_BIN=/absolute/path/to/claude \
go test ./internal/runtime -run 'TestManagedLoginOfficial' -race -count=1

# Real native + Docker, conversation and LOOP; uses Python CLI fixtures and synthetic tokens
# Requires python:3.13-alpine pre-pulled; on macOS, place the workspace under a Docker-shared user cache directory
ORQESTRA_PROBE_AUTH_SANDBOXES=1 \
go test ./internal/runtime -run TestManagedLoginRuntimePaths -race -count=1
```

Real Google refresh experiments for Antigravity are opt-in separately; see the [verification record](proposals/runner-login-writeback-verification.md) for commands and boundaries. It does not share a process with the mock auth proxy.
