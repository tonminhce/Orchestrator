# Orqestra RSI Workbench Architecture and User Guide

> The RSI (Recursive Self-Improvement) Workbench centers on **SOPs (LOOP workflows)**, automatically tracking cost, efficiency, and quality metrics for every business run, distilling improvement drafts for role prompts and rules based on user-configured **optimization priorities (`P1 > P2 > …`)** and **aggregation intervals**, validating them safely via isolated historical replay and small-traffic canary rollouts, and supporting one-click rollback to any historical version at any time.

---

## 1. Core Concepts and Three-Stage Loop

The RSI Workbench distills each SOP's self-improvement process into a clear **three-stage loop**:

```mermaid
flowchart LR
    A["1. Monitoring (monitor)<br/>Continuously collect run metrics and trace anomalies"] -->|"Cumulative runs reach batch size N<br/>or click 'Optimize now'"| B["2. Optimizing (optimize)<br/>Generate edit drafts by P1>P2 priority<br/>+ isolated historical replay verification"]
    B -->|"Replay passes; human confirms 'Start canary'"| C["3. Canary (gray)<br/>50% traffic split between old and new versions<br/>continuously comparing live business metrics"]
    C -->|"Confirm 'Release v(N+1)'"| A
    C -->|"Poor results: 'Stop canary'"| A
    B -->|"Replay rejected / failed<br/>Display specific reason and allow retry"| A
```

- **Explicit per-SOP toggle and independent configuration**: Each SOP disables auto-evolution by default (preventing unconfigured SOPs from unexpectedly consuming tokens after an upgrade) and takes effect as soon as its switch is turned on; priorities, aggregation intervals, and analysis models are all managed per SOP; the top-right settings entry retains L0–L3 autonomy levels for roles/rules and fixed validation sample configuration.
- **All changes comparable, verifiable, and rollback-capable**: Beyond RSI-generated optimization proposals, changes made via **Chatbot edits**, **manual asset edits**, and **version rollbacks** are unified into the SOP version trend and Diff views.

---

## 2. UI and Feature Walkthrough

### 1. Home: SOP Evolution List (`#/evolution`)

Opening **"RSI Workbench"** lands directly on the SOP list, with only a clean refresh button, status filter (`All / Monitoring / Optimizing / Canary`), and name search at the top. Each row displays the core status of one SOP:

| Column | Description |
| --- | --- |
| **SOP & Recent Analysis** | SOP name, currently active version (`vN`), and analysis summary of the most recent run (trace anomalies, recent Chatbot edits, or the last optimization failure reason appear directly on this row). |
| **Optimization Priority · Interval** | Shows current optimization order and trigger interval with `›` (e.g., `Save tokens › Fewer tools · every 5 runs`); hover to see the full `P1 > P2 > ...` chain, or click to open the settings modal. |
| **Recent Batch Metrics** | Averages for the latest statistical batch: **Avg tokens**, **Avg tool calls**, and **SOP overall score**. |
| **Status** | Current stage badge: `Monitoring` / `Optimizing` / `Canary` / `Sleeping` (auto-sleeps after 3 consecutive non-improving runs and can be manually woken at any time). |
| **Auto-Evolution Switch** | Independent per-SOP auto-evolution toggle; pausing continues metric collection without automatically initiating new optimization proposals. |

---

### 2. Optimization Priorities, Aggregation Interval, and Per-SOP Model Settings

Click any SOP's preference pill on the home list, or the `Preferences · P1 ...` button at the top of the detail page, to open the configuration modal:

1. **Optimization Priorities (`P1 Primary > P2 > P3 > P4`)**
   - Four core optimization dimensions are available:
     - **Reduce tokens (Save tokens)**: Compress redundant context, repeated research, and unnecessary output;
     - **Reduce tool calls (Fewer tools)**: Cut down high-frequency repeated calls to the same tool and error retries;
     - **Shorten duration (Faster)**: Reduce serial node rework and wait time;
     - **Improve first-pass success rate (First-pass)**: Lower failures and rework rejections to raise first-pass rate.
   - **Quick presets**: Built-in presets `Save cost (Save tokens › Fewer tools)`, `Faster (Faster › Fewer tools)`, and `Stability (First-pass › Save tokens)` order priorities in one click.
   - **Ordering and conflict resolution**: Checked items sort to the top by priority, with the first item highlighted as **`P1 Primary`**; reorder live via the **drag handle (`⋮⋮`)** or **`↑` / `↓` buttons**. Unchecked items stay below and are appended to the end when checked.
2. **Runs per Batch (1–100, default 10)**
   - Provides quick buttons for `Every 5 / 10 / 15 / 20 / 30 runs` plus custom input.
   - When new terminal business runs accumulated in the current round reach this threshold, the backend automatically triggers optimization evaluation and proposal generation.
3. **Analysis and Optimization Model**
   - Supports **Follow default** (uses the policy saver's or project default model; background automatic jobs **do not** use the platform-shared CodeBuddy Key by default to prevent unattended jobs from consuming shared quota);
   - Or switch to **Specify per SOP** to freely pick an executor (CodeBuddy / Codex / Claude Code, etc.) and concrete model for an individual SOP.

---

### 3. SOP Detail Page (`#/evolution/sops/:workflowId`)

Click any SOP to open its detail page, organized top-to-bottom into four sections:

#### (1) Header Action Bar & Live Status Banner
- **Action bar**: `Preferences · P1 ...`, `Versions & Rollback · vN`, `Optimize now` (available while Monitoring), and `View full proposal` (available during Optimizing/Canary).
- **Status banner (transparently surfaces all key states without silent stalls)**:
  - **Optimizing**: Shows that a draft is being generated or displays historical sample replay progress (`x/y` completed); once verification passes, prompts `"Optimization complete. Start canary?"` with a one-click `Start canary` button.
  - **Canary**: Shows traffic split (default 50%), sample counts collected in control vs. candidate groups, and the verdict, with `Stop canary` and `Release v(N+1)` buttons.
  - **Last optimization failed**: If async replay verification, static checks, or model calls fail, the top banner highlights the exact error reason and offers `View failure details` and `Retry optimization`.
  - **Threshold reached / accumulating prompt**: If `pending >= batchSize` is already met or a prior proposal just finished and new runs are accumulating, the banner clearly shows the current count.

#### (2) 5 Core Metric Cards
Displays 5 core metrics for the active version on one screen (with delta against the previous version, green for improvement and red for regression), while highlighting the **`P1 Primary`** badge on the matching metric card:

| Metric | Calculation |
| --- | --- |
| **SOP Score (0–100)** | Uses the evaluation average directly if `RunEval` results exist for the batch; otherwise weighted continuously: first-pass success scores **65 outcome stability** + **35 continuous efficiency** (15 tokens + 10 tools + 10 duration); success after rework scales efficiency by 0.6x; failed runs get no efficiency score (8–18 points), ensuring `Failed < Rework success < First-pass success`. |
| **Avg Tokens** | Total tokens across terminal business runs in this batch ÷ run count. |
| **Avg Tool Calls** | Cumulative tool calls in this batch ÷ run count. |
| **Avg Duration** | Mean active execution duration for this batch. |
| **First-Pass Rate** | Runs succeeding without rework ÷ run count in this batch. |

#### (3) Tab 1: Version History Trends & Recent Canary Data
- **Historical Official Versions**:
  - Canvas line chart switching across all 5 metrics (automatically adapts to light/dark themes).
  - The version table below lists runs, score, tokens, tool calls, duration, and first-pass rate for each official version.
  - If an associated role or rule is modified via **Chatbot**, **manual edit**, or **rollback** without incrementing the workflow version number, the system automatically splits the current version by edit time into `"Before edit"` and `"After edit (e.g., v2 · Chatbot / v2 · Rollback)"` points for direct before/after comparison.
  - Each row provides quick actions on the right: **`Rollback to vN`** or **`Version history / Select version to roll back`**.
- **Recent Canary Data**:
  - Displays `Baseline → Candidate` status and metric comparisons for each canary round; click `Details` to inspect whether each canary run was routed to `"Baseline control"` or `"Candidate"` along with per-run consumption.

#### (4) Tab 2: Current Edits & Issues
- **Batch Statistical Evidence Bar**: Summarizes batch sample count, total tokens, total tool calls, average duration, and first-pass rate.
- **Issues Found in This Round**: Displays issue cards, hit counts, and optimization directions sorted by SOP optimization priority (`P1 · ...`, `P2 · ...`).
- **Modified Files (Split Diff)**:
  - Defaults to **Split Diff** showing `"Before (original)"` vs. `"After (candidate)"`, with one-click toggle to `"Inline view"`.
  - Supports tab switching for multi-file edits; when no RSI proposal is active, also displays the latest **Chatbot / manual edit Diff** directly.

---

### 4. Version Timeline and One-Click Rollback to `vN`

Every release, Chatbot edit, manual edit, and rollback of any role prompt or rule is saved as an immutable version (`asset_versions`):

1. **Entry 1 (Top button)**: Click **`Versions & Rollback · vN`** in the top-right corner of the SOP detail page to open the version timeline drawer; if the SOP binds multiple roles or rules, switch assets directly at the top of the drawer.
2. **Entry 2 (Version history table)**: Click **`Rollback to vN`** or **`Select version to roll back`** on the right side of the "Version History Trends" table.
3. **Compare and Rollback Behavior**:
   - Clicking `Compare` on any historical version in the drawer shows the full `vN → current content` Diff first;
   - Clicking `Roll back to this version` and confirming writes `vN`'s content back to the live asset and **appends** a new version record with `source = rollback` (without overwriting or deleting any historical version); completed run records remain unaffected, and page trends and metrics refresh automatically.

---

## 3. Background Automation Mechanisms

```mermaid
sequenceDiagram
    participant Run as Business Run (terminal)
    participant Det as Auto Trace Detection<br/>(sweepSOPDetections)
    participant Batch as Batch Auto Trigger<br/>(sweepSOPBatches)
    participant Imp as Priority Improver<br/>(runProposalJob)
    participant Rep as Isolated Historical Replay<br/>(StartEvolutionReplay)

    Run->>Det: Scan new runs for enabled SOPs every 10s
    Det-->>Det: Check repeated steps / repeated tool calls / call failures
    Run->>Batch: Scan on startup / every 30s / on workbench open or policy save
    Batch->>Batch: Check pendingRuns >= batchSize<br/>Resolve execution identity (incl. platform shared key fallback)
    Batch->>Imp: Build tiered priority prompt (P1 > P2 > ...)<br/>Pick bottleneck role and representative samples by P1→P2
    Imp->>Imp: Generate candidate content + StaticCheck guardrail validation
    Imp->>Rep: Strip business credentials and MCP, replay historical samples in isolation
    Rep-->>Batch: Replay complete → enter "Awaiting canary confirmation" or surface failure reason
```

### 1. Automatic Trace Detection
- Background `monitorSOPDetection` periodically scans newly completed runs across all enabled SOP policies, without needing the legacy project-level master switch.
- Detection prefers the model configured individually for that SOP, falling back to the default model if unset.

### 2. Automatic Batch Optimization on Threshold
- **Trigger timing**: Scans once immediately at service startup; scans periodically every 30 seconds in the background; checks immediately after an SOP policy is updated (`GET /api/evolution/overview` remains strictly read-only with no write side effects).
- **Explicit per-SOP opt-in**: Only scans SOPs with the auto-evolution switch explicitly turned on (`Enabled = true`); unconfigured or disabled SOPs never trigger background auto-optimization or consume tokens.
- **Failure backoff without losing samples**: If a proposal fails (`failed`), accumulated runs in the current batch are not cleared; the system automatically retries after a 10-minute cooldown (or immediately if a new run finishes or a user clicks `"Retry optimization"`).
- **Project-level token budget precheck**: Supports per-project daily and monthly RSI token budgets (`PUT /api/evolution/budget`); automatic batch triggers, automatic trace detection, and automatic reflection fixes all check the budget beforehand and pause background triggers when exceeded.
- **Exponential sleep on consecutive zero-gain runs & manual wake**: After 3 consecutive optimizations on the same SOP yield no valid improvement (failure, replay/canary missed threshold, or rejected), it automatically enters **`Sleeping (sleeping)`**, extending the sleep interval progressively along **1 day → 3 days → 7 days → max 14 days**; users can click `"Re-enable auto-evolution"` in the list or detail page at any time to wake it manually and reset the backoff counter.
- **Strict identity and credential isolation**: Background auto-detection, auto-batch optimization, and auto-reflection strictly use the identity of the write-capable member who explicitly enabled/saved that SOP policy (`policy.UpdatedBy`), never borrowing a read-only member's (`viewer`) or another member's personal key, and **disallow automatic jobs from falling back to the platform-shared CodeBuddy Key by default** (allowed only when operators explicitly enable `AGENTFLOW_EVOLUTION_AUTO_ALLOW_SHARED_KEY=true`).

### 3. How Priorities Actually Shape Optimization Outcomes
1. **Prompt conflict resolution**: `SOPPreferencePromptGuidance` converts user ordering into explicit tiered instructions—prioritizing tangible gains on the **P1 Primary** goal, optimizing secondary goals only without harming higher-priority goals, and strictly forbidding degradation of artifact correctness or acceptance gates.
2. **Bottleneck role selection**: When an SOP contains multiple private roles, node costs (tokens / tool calls / duration / failures and rework counts) are compared in `P1 → P2 → …` order to automatically target the most critical role for optimization.
3. **Sample and issue ranking**: `BuildSOPPreferenceFinding` multi-level sorts historical samples in `P1 → P2 → …` order to feed the most representative samples to the improver; the detail page's issue list is likewise sorted by priority order.

---

## 4. Security Boundaries and Replay Isolation

To prevent historical replay from causing side effects on live business environments, the engine enforces strict isolation and admission checks during replay:

| Item | Isolation / Check Policy | Description |
| --- | --- | --- |
| **Asset modification scope** | Only **private role prompts and private rule content** of the current project may be modified | Shared or platform-level assets cannot be modified directly to prevent cross-project contamination. |
| **Credential & tool isolation** | Replay automatically strips Git credentials, deploy credentials, project MCPs, platform MCPs, knowledge bases, and business notifications | Retains only model inference credentials and executes in an isolated temporary workspace. |
| **Command acceptance gate (`mode: "command"`)** | **Replay allowed only in cloud unprivileged Docker sandboxes, and gate commands are forced to run offline with `--network none`** | During replay, the Agent container can call model APIs normally (with business credentials and MCPs stripped), while command gates execute separately inside a temporary `--network none` (`--cap-drop=ALL`) offline container mounting only the replay workspace; `native`, privileged containers, and remote Runners are always rejected. |
| **MR verification gate** | **Replay rejected** | Prevents inspecting or acting on real MRs during replay. |
| **Bound code repository (Git / MR)** | **Replay rejected** | v1 does not support historical replay for workflows with bound Git/MR repositories. |
| **Script / command / sub-SOP nodes** | **Replay rejected** | Only workflows composed of Agent nodes and approval nodes are permitted. |
| **Role lifecycle scripts (Hooks)** | **Replay rejected** | Prevents Hook scripts from performing external write operations. |
| **Node external credentials (`CredentialEnv`)** | **Replay rejected** | Prevents replay from accessing external production or test systems. |
| **Static check guardrails (`StaticCheck`)** | Enforced | Rejects empty content, unchanged content, oversized content, content shrunk by more than 2/3, or candidates missing key placeholders such as `{{input}}`. |

---

## 5. Core APIs and Code Structure Quick Reference

### 1. SOP-Dimension Core APIs

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/evolution/overview?projectId=…&days=14` | Fetch project RSI overview and SOP list (including status, priorities, recent batch metrics); qualifying SOPs automatically trigger background checks |
| `GET` | `/api/evolution/sops?projectId=…&days=14` | Fetch project SOP summary list |
| `GET` | `/api/evolution/sops/{workflowId}?projectId=…&days=14` | Fetch SOP details (5 core metrics, version trends, canary rounds, issue list, split Diff, external edit records, linked assets, and version counts) |
| `PUT` | `/api/evolution/sops/{workflowId}/policy` | Save an SOP's toggle switch, ordered `preferences`, `batchSize`, and dedicated `model` |
| `POST` | `/api/evolution/sops/{workflowId}/optimize` | Immediately initiate a preference-driven optimization proposal for the SOP |
| `GET` | `/api/evolution/assets/{kind}/{id}/versions` | Fetch complete version history and current content for a role/rule |
| `POST` | `/api/evolution/assets/{kind}/{id}/rollback` | Roll back a role/rule to a specified historical `version` |
| `POST` | `/api/evolution/proposals/{id}/approve` | Start canary (`mode: "canary"`) or full release (`mode: "release"`) |
| `POST` | `/api/evolution/proposals/{id}/reject` | Reject proposal or stop canary |

See [docs/api/evolution.md](api/evolution.md) for additional low-level proposal, queue, replay comparison, and sample endpoints.

### 2. Frontend and Backend Module Map

| Module | Primary Files | Responsibilities |
| --- | --- | --- |
| **Domain models** | `internal/domain/evolution.go` | SOP policies, metrics, version trend points, canary rounds, external edits, asset references, and proposal structures |
| **Metrics & algorithms** | `internal/evolution/sop_metrics.go`<br/>`internal/evolution/improver.go`<br/>`internal/evolution/replay.go` | SOP scoring algorithm, version trends and external edit splitting, priority prompt generation, multi-level sample sorting, compact Diff, and replay verdicts |
| **Storage layer** | `internal/repo/evolution.go` | `EvolutionRepo` (SOP policies, proposals, replays, immutable asset versions, run pins, external edit version records) |
| **APIs & scheduling** | `internal/httpapi/evolution_sop.go`<br/>`internal/httpapi/evolution_jobs.go`<br/>`internal/httpapi/evolution_detection.go`<br/>`internal/httpapi/evolution.go` | SOP list/detail/policy/optimize endpoints, automatic batch scanning, automatic trace detection, async proposal generation, and replay monitoring |
| **Engine replay isolation** | `internal/engine/evolution_replay.go` | Replay admission security checks, credential/MCP stripping, and reuse of unaffected upstream node outputs |
| **Frontend workbench** | `web/app/evolution-sop.js`<br/>`web/app/evolution-sop.css`<br/>`web/evolution.js` | SOP list, priority ordering modal, detail metrics/trends/canary/split Diff, version timeline drawer, and one-click rollback |

---

## 6. Troubleshooting

1. **Why hasn't the SOP entered "Optimizing" after reaching N runs?**
   - Open the SOP's detail page to check the top banner, or inspect the summary under its row on the home list:
     - **Shows `"Last optimization failed: …"`**: Auto-optimization triggered but was blocked by a specific condition (e.g., bound code repository, MR verification or script node present, missing usable model credentials, shared role asset, etc.); address the issue per the message and click `"Retry optimization"`.
     - **Shows `"Accumulating new runs for this round (x/N)"`**: A previous completed proposal already consumed earlier runs; once `N` new runs accumulate it will trigger automatically, or click `"Optimize now"`.
     - **Switch is off**: Turn on the `"Auto-evolution"` switch on the right side of the home list to resume.
2. **If a role prompt is modified via Chatbot or manually, will RSI notice?**
   - Yes. On save, the backend automatically writes to `asset_versions` (tagged as `Chatbot edit` or `Manual edit`), and the SOP detail page's `"Version History Trends"` automatically splits before/after metrics and displays the split Diff under `"Current Edits & Issues"`.
3. **If performance degrades after a release or edit, how do I restore an earlier `vN`?**
   - Click **`Versions & Rollback`** in the top-right corner of the SOP detail page, or click **`Rollback to vN`** on the right side of the `"Version History Trends"` table; after confirmation, the old content is restored losslessly with a rollback version recorded.
