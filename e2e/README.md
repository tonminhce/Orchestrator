# Platform Acceptance Suite

Tests a deployed HTTP/API instance, Runner, MySQL, model execution, and browser pages. The default target is `http://127.0.0.1:8090`; select your acceptance environment explicitly, as test cases create, modify, and clean up test resources.

```bash
cd e2e
npm ci
npx playwright install chromium
./run.sh unit     # Pure Node unit checks; no browser, platform, or webtest dependency
./run.sh layout   # Isolated Chromium layout checks; no platform, login, or webtest dependency
# First create an API Token in Personal settings on the platform and pass it via the current terminal environment.
export AGENTFLOW_E2E_BASE=http://127.0.0.1:8090
./run.sh api
./run.sh ui
```

### Run against the current checkout

To verify unmerged local changes, use `local.sh`. It builds and starts a temporary platform instance from the current checkout, prepares a MySQL container, test users and tokens, and a local bare repository, then cleans everything up afterwards. The platform provides the built-in `generic-docker`, and tests create `e2e-native` on demand.

```bash
./local.sh                                         # All API tests
./local.sh api/30-runs.test.mjs api/35-runner-mode.test.mjs
AGENTFLOW_E2E_CODEBUDDY_API_KEY=ck_... ./local.sh api/40-model.test.mjs   # With real models
./local.sh all                                     # API + UI
```

A fresh database has no knowledge base, generic templates, or built-in roles, so assertions depending on them are skipped locally. `local.sh` also enables loopback-only acceptance login (`AGENTFLOW_LOCAL_LOGIN_USER`, for endpoints that only accept browser session cookies), creates a second non-admin user B and its token, and runs `migrations/001_run_obs_generated_columns.sql` once tables are ready (migrations do not run on startup; without it, run detail telemetry filtering returns 400).

| Variable | Purpose |
| --- | --- |
| `AGENTFLOW_E2E_TOKEN` | API Token for the test account (must be provided explicitly; never reads other apps' local config) |
| `AGENTFLOW_E2E_TOKEN_B` | API Token for a second **non-admin** user to verify non-member, viewer, member, and maintainer authorization boundaries. Skips those tests if unset; `local.sh` sets it automatically |
| `AGENTFLOW_E2E_BASE` | Acceptance environment, default `localhost:8090` |
| `AGENTFLOW_E2E_MODEL` | Set to `1` explicitly to enable paid model tests; disabled by default |
| `AGENTFLOW_E2E_MODEL_ID` | Model ID for real Agent nodes, e.g. `deepseek-v4.1-flash` |
| `AGENTFLOW_E2E_CLI_KEY` | Personal credential for the selected CLI during local testing |
| `AGENTFLOW_E2E_CLI_BASE_URL` | Optional custom model gateway for local testing |
| `AGENTFLOW_E2E_EXECUTOR` | Executor, default `codebuddy` |
| `AGENTFLOW_E2E_SANDBOX` | Sandbox for LOOPs, default `e2e-native`: an auto-created native sandbox in the test project; scripts run isolated on the deployment host (Linux requires `bubblewrap`) |
| `AGENTFLOW_E2E_MODEL_SANDBOX` | Sandbox for real-model tests; image must include the executor CLI. Defaults to `AGENTFLOW_E2E_SANDBOX` |
| `AGENTFLOW_E2E_REPO_CLONE_URL` | Repository-bound tests clone this repo read-only (never push). Skipped if unset; `local.sh` sets it to a local bare repo automatically |
| `AGENTFLOW_E2E_REPO_BRANCH` | Base branch of the repository above, default `main` |
| `AGENTFLOW_E2E_PROJECT` | Test project, default `e2e-auto` |
| `AGENTFLOW_E2E_VIEW_PROJECT` | Second project for UI view tour, default `welcome` |
| `ORQESTRA_TEST_USER` / `ORQESTRA_TEST_PASSWORD` | UI real password login (default admin; falls back to `.local/admin-password`) |
| `AGENTFLOW_E2E_KEEP` | Set to `1` to keep created resources for inspection |
| `AGENTFLOW_E2E_KNOWN_ERRORS` | Regex of known frontend errors already fixed upstream but not yet deployed on target, temporarily ignored, e.g. `'Content Security Policy'` |
| `E2E_CHROMIUM` | Optional Chromium binary path |

The API Token and UI login account should belong to the same user. Model keys are configured in Personal settings on the platform, and the network environment must match the key's edition. Tests never hardcode model keys in test source. Never publish `.auth/`, raw failure traces, or local credential files.

### Bulk-importing Model Keys and Git Tokens for Test Deployments

Copy the template to the git-ignored `.local/e2e-model-keys.json`, or mount an identically formatted secret JSON file in CI. Fill in `apiKeys` and GitHub personal access `gitToken` per account as needed; passwords are read from the CI secret environment variable named by `passwordEnv`. Test accounts must already exist with passwords set. After the platform health check passes, run the following command from the repository root (Node.js 20+). [Config template](model-keys.example.json)

```bash
export AGENTFLOW_E2E_BASE=http://127.0.0.1:8090
export AGENTFLOW_E2E_MODEL_KEYS_FILE="$PWD/.local/e2e-model-keys.json"
node e2e/setup-model-keys.mjs
```

If the pipeline already runs `node e2e/setup-auth.mjs`, pass the same environment variables to that step; it imports credentials first and then creates the Orqestra test API Token. Set `ORQESTRA_TEST_USER` to choose the account for the token. Remote test platforms use HTTPS.

- Skipped when no file path is given, the file is empty, or all credential values are blank. Blank strings and `null` are treated as empty, preserving existing credentials. Exits non-zero if an explicitly specified file is unreadable, misconfigured, or login/save fails.
- `gitToken` is saved as the test account's `github.com` HTTPS Git credential. Re-importing updates the same credential. `apiKeys` may be omitted when importing a Git Token alone. Test deployments must support saving Git credentials per host.
- `dsh` maps to DeepSeek Harness and `kimi` maps to Kimi Code. CodeBuddy stores one key per account, using `ioa` and `internal` for iOA and China editions respectively; pass `""` explicitly for the international edition, or omit the environment field to keep the account's existing setting.
- Importing only saves credentials. Running real-model tests still requires `AGENTFLOW_E2E_MODEL=1` and selecting the executor and model ID per test. Test deployments must support the CLIs used in the configuration.

## Coverage

- `api/00-smoke`: Health, anonymous and forged identity rejection, token permission boundaries, and ~40 read endpoints.
- `api/10-catalog`: Rules, skill files, MCP, environments, sandboxes, roles, and LOOP CRUD; revision/restore/clone, reference protection, template adoption, and repository registration.
- `api/20-issues`: Requirements, comments, audits, clarification gates, dispatch, close/reopen, and delete (execution history requires force confirmation, active runs block deletion, finished runs can be force-deleted).
- `api/30-runs`: Script execution, artifacts and workspace, approve/reject, rework, retry, pause/resume, cancel, child LOOPs, and SSE.
- Repository-bound child LOOPs in `api/30-runs` and `api/35-runner-mode`: parent writes a file -> child LOOP reads it and writes another -> parent reads it; also verifies no node commits and no remote pushes, covering both local platform execution and runner machines.
- `api/35-runner-mode`: Downloads, starts, and binds a real Runner, verifies cross-node artifact handoff and failure cases, and restores the default runner afterwards.
- `api/36-cloud-pool`: Worker/cloud-pool execution path and shared sandbox when no personal Runner is available.
- `api/40-model`: Real model generates a file verified by script, child LOOP agent modifies parent code, run evaluation, assistant Q&A, session saving, and SSE; creating a new project inside a project chat drafts it without binding the current project, and confirming a draft avoids repeating the write on the next turn.
- `api/45-delivery-model`: Four real-model roles complete planning, code fix, independent review, and delivery; real Python tests, human approval, and post-acceptance code hash verification.
- `api/50-platform`: Knowledge review queue, rooms & dispatch, scheduled jobs, assistant tasks, platform MCP, and secret non-disclosure. Knowledge search tests skip explicitly when no external knowledge base is configured.
- `api/60-spaces`: Requirement spaces creation validation, editing and pinning, main timeline and thread messages, linked requirements, deliverable versions and sandboxed preview, members and invitations, and read-only panels.
- `api/62-integrations`: Notification bots (secrets are write-only and never echoed), external insight sources and ingest tokens, business domains and project ownership history, and IM account binding (browser session only). Never connects to external IM.
- `api/64-auth-permissions`: Local acceptance login (loopback + same-origin only), personal tokens managed via session only, logout, non-member/viewer/member/maintainer read-write boundaries, and assistant attachments visible only to uploader.
- `api/68-workspace-edit`: Human takeover of a stopped run workspace: read-only while running, viewers cannot take over, `expectedSha256` overwrite protection and path validation, relay edits by another member, diff projection, and `resume` cannot bypass an approval gate.
- `api/69-assistant-sessions`: AI session persistence (author cannot be spoofed), rename, link requirement (optimistic concurrency), fork and edit, archive, delete, and project session sharing & permissions.
- `ui/01-views`: Under a real password session, tours every page in both the demo project and test project; checks page content, console errors, and failed requests without mocking login.
- `ui/02-interactions`: Requirement created -> visible in list -> open drawer -> start script LOOP; enter approvals queue from sidebar, enter context, and approve; run detail approval and required-tab assertions; designer edit & save and optional real AI analysis.
- `ui/03-workbench-settings`: AI workspace conversation list (open, search, rename, archive, delete), personal credential wizard (format validation, save, clear), bot create & delete, bot page permissions seen by viewer/member, and domain editing & duplicate ID checks.
- `public/`: Public login, language/theme, real script approval, plus home draft and real-model chat regressions; see [Run guide](public/README.md).

## Running Individually & Artifacts

```bash
node --test --test-concurrency=1 api/40-model.test.mjs
npx playwright test ui/02-interactions.spec.mjs
npm run cleanup -- --all --dry-run
```

HTML reports and screenshots are written to `test-results/`, or elsewhere via `--output=<dir>`. Each file registers the resources it creates and cleans them up in reverse order; `run.sh` also runs a fallback sweep. Tests never create external GitHub PRs/Issues, never write back to external knowledge bases, and never send real enterprise notifications. Behavior involving those services requires separate configuration and authorization; local passes cannot substitute for external live testing.


Each `run.sh` invocation exports a unique `AGENTFLOW_E2E_RUN_TAG`. Its final sweep only removes resources belonging to that invocation. To inspect or clean an interrupted run, pass the same tag. `node cleanup.mjs --all --dry-run` lists the whole dedicated test project's leftovers; remove `--dry-run` only when no other suite is running there. Permission tests temporarily change fixture membership, so use separate projects for simultaneous acceptance runs. `api/05-cleanup-scope.test.mjs` protects an unrelated waiting workflow while sweeping another run.
