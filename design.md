# Orqestra Frontend Design Conventions

This document defines shared design rules for the workbench, navigation, settings, and session artifacts for ongoing frontend iterations. Visual structure follows Grasp, and interactive icons use Harness UI; both are MIT licensed.

## Design References

The two upstream references mentioned above are listed below. For any visual or interaction details not specified here, check these two upstream sources first.

| Reference | Link | Purpose | License & Source |
|---|---|---|---|
| Grasp | See license file | Visual structure: workbench layout, sidebar, artifact drawer, provider logos | MIT, `chatbot/src/assets/provider-logos/LICENSE.grasp`, `chatbot/src/assets/provider-logos/SOURCE.md` |
| Harness UI | See license file | Icons and motion, component design language for Status Badge, Selector, SlidingTabs, Switch, etc., plus panel language for Requirements, Runs, Bot management, Knowledge Center, and LOOP templates | MIT, upstream commit `da2e476895331ef4afee30878af0fb3fb1c73131`, `chatbot/src/HARNESS-UI-LICENSE.txt`, `web/app/harness-ui-LICENSE.txt` |

Preserve the corresponding MIT license and attribution notices whenever introducing upstream assets or code.

## Scope & Principles

- Preserve existing sessions, projects, requirements, workflows, runners, approvals, and artifacts, optimizing entry points through layout and interaction.
- Pure visual adjustments are scoped to `chatbot/`, `web/`, and this document; do not modify permission rules, databases, or migrations. Read-only aggregation extensions for analytics are documented under "R&D Efficiency".
- Content-first pages: reduce duplicate headings, helper banners, and decorative entry points; consolidate needed actions into explicit menus.
- Hover states change only color, overlays, or internal icon shapes; button, icon frame, and list row positions remain stable.
- Light and dark themes share the same layout. All motion respects `prefers-reduced-motion`, presenting the interactive final state directly when reduced motion is enabled.

## Layout & Color Palette

| Element | Convention |
| --- | --- |
| Global icon rail | 56px wide, keeps business navigation and bottom settings entry; no decorative top logo |
| Secondary sidebar | Default desktop width 304px; consistent between workbench and settings, with workbench retaining drag-resize and width persistence |
| Sidebar cards | 14px vertical padding, 16px border radius, thin border; heading and list share the full card background |
| Home content | Input area max width 768px, brand lockup aligned with input area, vertical scroll allowed on short viewports |
| Artifact drawer | Default width 440px, 4px resize handle; overlay panel on narrow workspaces |
| Model menu | 240px wide, 12px border radius, max height 420px, 6px gap from trigger |

Base colors are managed via Warm Paper (light) and Lunar Obsidian (dark) CSS variables; components must not depend on hardcoded screenshot background colors. Typography uses self-hosted SIL OFL font families: `Inter Tight` (body and headings `--hui-display`/`--hui-sans`), `Instrument Serif` italic (editorial accent words `--hui-serif`), and `Geist Mono` (code and index numbers `--hui-mono`).

| Purpose | Light (Warm Paper) | Dark (Lunar Obsidian) |
| --- | --- | --- |
| Primary surface | `#fdfdfc` | `#11151b` |
| Icon rail background | `#efefe9` | `#080a0d` |
| Primary text | `#141418` | `#f0f3fb` |
| Secondary text | `#504e5d` | `#93a0b7` |
| Divider | `rgba(20, 20, 24, .09)` | `rgba(235, 242, 255, .09)` |
| Selected background | `#eceff9` | `#182238` |

Hover uses a light neutral gray, and selected states keep a stable gray background. Semantic colors (success, failure, running, etc.) express only real status—never use persistent colored backgrounds in place of ordinary navigation selection states.

## Navigation & Settings

- Main navigation keeps all business entry points; Personal settings, Configuration & management, and Runners are grouped under Settings.
- Clicking the global settings button from the workspace opens Personal settings by default; clicking it again while in settings or management returns to the workbench home.
- The sidebar collapse button controls only sidebar visibility without changing the current business view. Both collapse and expand must have complete transitions.
- The left icon rail is fixed at 56px icon-only width with no toggle to expand into text rows. Hover tooltips continue to label each entry.
- Next to the LOOP name on the flow designer page sits an unobtrusive copy button (`#copyWorkflowName`, Harness `copy`, 14px, muted by default). It only copies the current LOOP name to the clipboard and does not open the switcher menu. It is hidden when no workflow is open. Its hover tooltip uses `data-tip` exclusively without a browser `title`. Each LOOP name in the switcher list also has the same copy button on the right (`.fd-pop-copy`), which copies only that row's name without switching LOOPs or closing the menu; that button uses `title` only.
- Switching between settings mode and workbench mode is coordinated by a shared transition controller; transition clones must not accept clicks, keyboard focus, or submissions.
- Jump targets such as credential anchoring should focus after the target view mounts; cancel stale focus requests if the user has already switched to another view.
- When the platform server lacks the CLI selected by a session, show an install entry inline inside the notice. Check and submit phases each have status indicators, and once accepted by the server it displays "Preparing / Downloading & installing / Verifying" and elapsed time. When a direct-download install script reports total size, show byte-level progress; other stages use an activity bar. Installation continues on the server if the page is closed, restoring task status on return. Failures show the failing stage and offer a retry; on success, refresh executor status and prompt that the message can be resent. The install entry only offers CLIs permitted by the platform.
- In Personal settings, Codex, Claude Code, and protocol-capable Agent CLIs allow fetching, toggling, reordering, and renaming models. When the catalog is empty, official endpoints use the CLI's built-in models, while setting a Base URL follows the models published by that service. Saved catalogs apply to both official endpoints and custom URLs. Cursor CLI uses official models only.
- Each model catalog row can expand "Reasoning effort" to choose Auto or custom effort levels; unchecking all custom levels means using only the model's default effort. Fetching models preserves service-provided levels and falls back to existing CLI catalog capabilities when absent; user customizations take precedence, while Cursor's effort-to-model-ID mapping is preserved separately. Additional capability metadata for the same ID must also be saved.
- The theme switcher lives in the "Appearance" row of the bottom-left avatar card (`#userProfilePopover`): a "Light / Dark / System" segmented switch (`.upp-theme-seg`, `role="radiogroup"`), shown on both guest and signed-in cards with copy matching chatbot settings, persisted to the shared key `agentflow.theme.v3`. The three segments are preceded by Harness `sun`, `moon`, and `monitor` icons that play a one-shot animation on hover, focus, or click; the active pill is driven by SlidingTabs and aligns immediately when the card opens. Switching transitions page colors over ~280ms, or switches immediately under reduced motion.
- The topbar `#themeToggle` is shown only at width <=1000px (when the icon rail is hidden) as a one-click light/dark fallback; on wide screens it is hidden while keeping the DOM node for AI assistant button positioning.

### Topbar Title

A page name appears at most once in the visible area. When a view has its own page header (`.page-heading`, `.page-header`, or `.kb-head` in Knowledge Center), the navigation function adds `view-has-heading` to `body`, and `product-v4.css` hides `.page-context` in the topbar; search, project switcher, narrow-screen theme toggle, and narrow-screen menu button remain unaffected. The flow designer page without its own header still shows its title in the topbar, while the AI workbench hides the topbar itself. `#pageTitle` text always updates with the view for E2E assertions and assistive technologies. Any new view with its own H1 should use `.page-heading` instead of writing a duplicate title inside the page.

Session tree icon centers align with vertical connector lines. Currently the tree axis is 17px and horizontal branches are 11px, with list text left-aligned uniformly. Full-row hover backgrounds span title, participants, and status indicators without abrupt gaps at row ends.

Session actions are provided via context menu, retaining keyboard Menu key, Shift+F10, and touch long-press triggers. Pin, rename, archive, and delete preserve existing permissions. Ordinary rows no longer add persistent ellipsis buttons.

## Icons & Shared Components

The publish button in flow design is disabled while publishing and when current content is already published; saving identical content does not create a new revision, and duplicate server publishes keep the version unchanged. New edits after saving enable publishing again. Switching workflows with unsaved changes offers explicit "Continue editing / Discard changes & switch" buttons. The script editor's input layer, line numbers, and syntax-highlight layer share font, letter-spacing, and tab width; long lines scroll horizontally, and highlighting scrolls in sync with input.

The file tree in skill details has a capped height and scrolls independently.

### Harness Icons

`HarnessIcon.jsx` and `harness-motion.js` on native pages share the same SVG definitions. Upstream commit is `da2e476895331ef4afee30878af0fb3fb1c73131`, with MIT license preserved in source.

Native page templates can write empty `<svg class="agent-icon harness-icon" data-icon="…">` placeholders populated by `AgentFlowHarnessIcons.hydrate()`; newly inserted nodes inside `#issuesView`, `#assetsView`, and `#approvalsView` are hydrated automatically, while popovers attached to `<body>` should invoke hydration after rendering.

Icon animations play on paths, strokes, or inner shapes; never simulate hover feedback by translating, bouncing, or scaling the entire icon. Ongoing states such as loading and processing may use corresponding looping icons, while ordinary icons use finite animations.

### Model & Permission Selection

- After a session sends its first message, the top-right runner control shows only the bound machine and cannot be re-selected. Run mode is switched automatically by the agent based on the task, with no mode switch in the UI; closing the file sidebar does not change mode. Native files and commands inside the workspace sandbox execute by default without approval cards; commands writing to systems outside the sandbox (such as `git push` or `gh pr create`) and platform writes follow "Ask approval / Assisted / Full access". Under "Assisted", such commands are approved or rejected solely by independent review without showing cards or escalating to human confirmation, and rejection reasons are explained by the agent in its reply; under "Ask approval", external commands and external MCP writes display an "Approve external write" card at the end of the current reply. The card shows a warning icon, action title, command or redacted MCP arguments, and "Reject" and "Approve once" buttons. Only the current turn's speaker can act. Cards are cleared once the reply ends. Stop interrupts execution immediately without showing an intermediate "Stopping" state; sending resumes after the runner exits, workspace snapshots are saved in the background, and the next turn can preempt archiving.

- Once a session binds a workspace, the topbar displays the actual sandbox type icon and ID beside the runner. A container icon represents Docker, and a shield represents lightweight system isolation. It updates synchronously when sandboxes switch, renders as a static non-clickable status indicator, and shows the full "type-sandbox ID" on hover.
- Model triggers and options display brand icons; unknown brands use a generic icon without affecting model selectability.
- Brand icons preserve original colors and light/dark variants, playing only a brief internal sheen on hover.
- Model lists preserve server order, real model ID, name, family, and multiplier metadata; brand inference is for display only.
- The chat composer remembers the most recently selected CLI, model per CLI, and reasoning effort per model in the current browser. The model menu lists only concrete models. New conversations prefer the most recently used available model for that CLI, falling back to the first item in the list. Existing conversations prefer restoring the current account's previously selected model and reasoning effort in that session (including unsent selections), falling back to session history. Confirmation mode is remembered per account, session, and bound project, defaulting to "Ask approval" before first selection. Approval choices on a new-conversation draft are saved with the draft to the session and cleared once the first message sends successfully.
- When Antigravity uses an account-authenticated runner, it prefers the saved catalog and queries available models on that machine if the catalog is empty. Effort variants of the same model merge into one model entry, the reasoning effort menu displays only levels offered by the catalog, and execution uses the matching model ID. Gemini API Keys use the Gemini model catalog, and custom gateways use that service's catalog. The CLI selector shows the Antigravity logo, while Gemini and Claude models show their respective logos.
- Sending a message validates that the approval selection matches the currently signed-in account. After switching accounts, sending from a stale tab prompts a refresh.
- Codex and Claude Code each load models and reasoning efforts based on the selected runner's authentication method. Account sign-in uses the account catalog saved on that machine, falling back to the CLI's built-in list if empty. API Key mode uses the catalog and base URL from Personal settings.
- Saving CLI credentials automatically updates models and efforts in the composer. Background Cursor probing updates the account model catalog upon completion.
- Search matches name, ID, and family; selected state uses a fixed checkmark position, and empty search results show an explicit state.
- Popovers expand upward or downward based on available space and stay clamped within the viewport; reposition when mobile keyboards resize `visualViewport`.
- Escape closes and returns focus to the trigger, Tab continues normal order after the composer, and clicking outside closes without stealing focus.
- Permission selection preserves existing confirmation modes and values; visual changes do not alter execution permissions or approval semantics.
- The LOOP "AI Orchestrator" panel keeps only a fixed header (New chat, Collapse) and canvas build status; the chat itself embeds the `sop-designer` chatbot surface (`/chatbot/?surface=sop-designer`, `chatbot/src/SopDesigner.jsx`), reusing workbench components for messages, execution trace, CLI/model picker, send, and stop buttons. CLI/model selection reuses `/api/assistant/models`, reading personal model catalogs and account models on accessible runners in the current project with separate memory (`agentflow.orchestratorModel`); switching models within the same CLI keeps the session, switching CLIs starts a new conversation while preserving the canvas. Selectors are disabled during generation, approval is fixed to confirm every time, and only drafts are produced. Chat and canvas communicate solely via `agentflow-sop-designer-*` window messages: the canvas hands over the current workflow before each turn, streams draft nodes onto the canvas during generation, and updates in place or starts a new LOOP (with user confirmation) based on LOOP ID when done. On narrow screens the panel is constrained to the canvas width.

Model brand SVGs come from Grasp's brand asset collection. See `chatbot/src/assets/provider-logos/README.md`, `SOURCE.md`, and adjacent license files for attribution and licensing.

### Tabs & Hover

Native pages and React tabs share `sliding-tabs.js` / `sliding-tabs.css`, with the sliding indicator tracking the true active item. Switching preserves business content, keyboard order, and selection semantics.

Standard buttons use brief color transitions; gray overlays on navigation and session rows expand from the pointer position. Hover effects must not alter control dimensions, margins, layout positions, or text alignment.

## Design System

Native pages in `web/` share one Harness design system (`chatbot/` has its own styles outside this scope), with `web/app/harness-ui.css` as the single source of truth. It loads immediately after `product-v4.css` in `index.html`, ahead of all page stylesheets so pages can override dimensions afterward. This file defines appearance only (colors, borders, radii, shadows, font sizes, internal spacing, focus states) and never defines display, grid, columns, or positioning; page layout remains governed by page-specific rules.

### Tokens

All `--hui-*` tokens are declared exclusively in `:root` and `html[data-theme="dark"]` of `harness-ui.css`; popovers attached to `<body>` inherit them directly. Other files may only reference them and must not redeclare them (enforced by `harness_design_system_test.go`). Page-private token families (`--rl-*`, `--cr-*`, `--bot-*`, `--kb-*`, `--pw-*`, `--hu-*`, `--rv-*`, `--pa-*`) may only alias `--hui-*` or store page-unique values such as animation durations and terminal backgrounds.

| Token | Light (Warm Paper) | Dark (Lunar Obsidian) |
| --- | --- | --- |
| Accent / Hover / Soft | `#3458b9` / `#274494` / `#eceff9` | `#7da9ff` / `#95b7fb` / `#182238` |
| Primary / Secondary / Muted / Subtle text | `#141418` / `#3c3a47` / `#504e5d` / `#6b6875` | `#f0f3fb` / `#c5d0e3` / `#93a0b7` / `#6b768c` |
| Border / Soft / Strong | `rgba(20, 20, 24, .09)` / `rgba(20, 20, 24, .05)` / `rgba(20, 20, 24, .16)` | `rgba(235, 242, 255, .09)` / `rgba(235, 242, 255, .05)` / `rgba(235, 242, 255, .16)` |
| Canvas / Alt / Surface / Stage | `#f6f6f4` / `#f1f0ec` / `#fdfdfc` / `#efefe9` | `#0b0e11` / `#161b23` / `#11151b` / `#080a0d` |
| Status info / success / error / warn / neutral | `#29659e` `#1d8a5e` `#c73742` `#b87819` `#504e5d` | `#7da9ff` `#3fd19a` `#f87171` `#e7b76b` `#93a0b7` |
| Typography / Motion / Texture | `--hui-display` / `--hui-serif` / `--hui-mono`, `--hui-dur-quick` / `--hui-dur-base` / `--hui-ease-out` / `--hui-ease-spring`, welcome 14px dot-grid halo & subtle paper noise | Same names (nebula cobalt highlight & radial mask) |
| Shadows | `--hui-panel-shadow` (panels, cards) and `--hui-popover-shadow` (menus, selects, popovers) | Same names |

Unmigrated legacy pages in Settings (Personal settings, Project settings, Runners, Roles, R&D efficiency, Business domains, Access guide, Platform admin, Domain management) map legacy base tokens (`--text`, `--muted`, `--line`, `--panel`, `--blue`, `--v3-*`, etc.) to `--hui-*` within their view scope—changing colors only, without altering dimensions.

### Component Appearance

| Component | Specification |
| --- | --- |
| Buttons | Three tiers: solid accent (`.button.primary` / `.button.dark`, text `--hui-on-accent`), soft lavender (`.hui-btn-soft`, inline primary actions), white with strong border (default). Plus red text/outline `.danger-outline` and borderless icon button `.hui-icon-btn`. 7px radius, `--hui-focus-ring` focus, 45% opacity disabled; hover changes color only. Heights follow existing elements; page-level 32px and `.small` 28px on Requirements, Assets, Needs review, MCP, and Bot pages |
| Status Badge | `.hui-badge[data-tone]`, tones neutral / info / success / error / warn / accent / muted; pill shape, 8% status tint + 23% border. Default 26px; `data-size="sm"` is 24px with 12px text. Preceded by `.hui-lamp` (breathing dot, `.is-hollow` for hollow) or `.hui-badge-glyph` icon slot, text in `.hui-badge-label`. Output by `issueStageTone`, `runStatusBadgeHTML` (including SSE patching), `botBadge` / `botPatchDeliveryRow`, `kbBadge`, and `credentialBadgeHTML`; original `data-status` preserved |
| Panels / Cards | 7–8px crisp radius, `--hui-border` thin border, `--hui-surface` fill, flat hairline shadows; ordinary panels keep neutral borders while execution cards use `[data-tone]` status rails |
| Page Header | `.page-heading`: H1 22px/600, subtitle 13px secondary text; `.page-view > .page-heading` carries a subtle left accent rule and bottom hairline divider; no eyebrow label |
| Inputs | Strong border, 7-8px radius, focus shows accent border + 3px soft lavender ring; active switch uses accent color |
| Selector / Menus | `.hui-select-*` and `.hui-menu*`: 8px radius, thin border, `--hui-popover-shadow`, 36px options, at most one popover open at a time |
| Charts | Single-series primary color `--hui-accent`; multi-series charts retain distinct colors |

### Opted-in Views & Settings Container

Button, page header, and input mappings apply only to registered views: `#issuesView`, `#approvalsView`, `#assetsView`, `#mcpView`, `#botsView`, `#assistantView`, `#knowledgeView`, `#evolutionView`, and all Settings views (`#settingsView`, `#projectsView`, `#runnersView`, `#agentsView`, `#metricsView`, `#businessDomainsView`, `#guideView`, `#platformView`, `#businessDomainManagementView`), plus `#agentModal`, `#customMcpModal`, `.pw-root`, and `#kbDrawer` mounted to `<body>`.

Outer content in Settings views is uniformly centered with max width 1200px (direct children of `.page-view.active`), removing per-page width caps. Flow designer (`#flowView`), workspace views, icon rail, sidebar, and topbar are unaffected.

### Form Controls, Dialogs & Tooltips

Neither frontend displays browser-default select dropdowns, checkboxes, date pickers, file inputs, browser alert/confirm/prompt dialogs, or native `title` tooltips. Native pages use progressive enhancement: native elements stay in the DOM for values, form submission, and `input` / `change` events while the Harness layer handles rendering and interaction; business code continues reading and writing `value`, `checked`, and `disabled` normally. Control styles live in `web/app/hui-controls.css`, loaded first in `index.html` and referencing only `--hui-*` tokens (tooltip background, backdrop, and popover z-index are also declared in `harness-ui.css`), allowing page stylesheets to override sizes locally.

When an element or any ancestor has `data-native`, the enhancements below and global check styles are skipped to preserve native browser controls. No pages currently use it; add it only when true native behavior (such as a system multi-select listbox) is genuinely required, and document the reason here.

| Control | Specification |
| --- | --- |
| Select (Selector) | Single-select `select` (excluding `multiple`, `size>1`). Panel 8px radius, thin border, panel shadow, 36px options, selected item gets soft lavender fill + checkmark, `optgroup` renders as non-selectable group header, `hidden` options are omitted, search box appears when >5 options. Keyboard: Down / Up / Enter / Space / F4 opens, arrow keys / Home / End navigate, Enter selects, Escape closes and returns to trigger, Tab closes and continues normal order |
| Checkbox / Radio | 16px; checkbox 4px radius, radio circular; checked uses accent background + white checkmark (CSS mask), `indeterminate` uses dash; 45% opacity when disabled; keyboard focus shows accent ring |
| Switch | `input[type="checkbox"][role="switch"]` or `.hui-switch`, uniform 34x20 with 14px thumb, accent color when on; retains switch appearance rather than degrading to a checkbox |
| Confirm Dialogs | `afConfirm` / `afPrompt` / `afAlert` (`web/app.js`) are the sole entry points, returning `Promise<boolean>` / `Promise<string \| null>` / `Promise<void>` without falling back to browser dialogs; created from template if `#confirmModal` is absent. Card 14px radius, Harness icon (warning / delete / info / edit / success), solid red button for destructive actions. Only one open at a time, subsequent requests queue; Escape or backdrop click cancels, Enter confirms (Ctrl/Cmd+Enter for multiline), Tab stays trapped inside dialog, focus returns to opener on close; ~180ms fade-in float-up |
| Date | Inserts a calendar-icon trigger after `input[type="date"]`; popover is a Monday-first 6x7 calendar with prev/next month, "Clear", and "Today"; respects `min` / `max`, cannot clear when `required`. Keyboard: arrows move by day/week, PageUp/PageDown change month (with Shift for year), Home/End jump to week start/end, Escape closes. Value always formatted as `YYYY-MM-DD` |
| Upload | Enhances only visible `input[type="file"]`: dashed dropzone, "Choose file" (or "Choose folder") button, and file list (up to 5 shown). Drag-and-drop validates `accept` and `multiple`, displaying errors with `role="alert"`; folders can only be picked via button. Hidden file inputs opened by custom buttons are untouched; buttons follow Harness button specs |
| Tooltip | Takes over all `title` attributes: ~400ms hover delay, immediate on keyboard focus; during display, moves `title` into `data-hui-title` and sets `aria-describedby`, restoring and hiding on leave, blur, mousedown, scroll, Escape, or element removal. Single `role="tooltip"` bubble, prefers above and flips below when tight, max width 280px. Disabled on touch; skipped for `data-hui-tooltip="off"` and inside Monaco editor |

Selects have two modes. Default in-place mode: the `select` itself acts as the trigger (styled uniformly via `hui-controls.css`), while document-level mousedown / touch / keyboard listeners swap the browser popup for a Harness panel. The panel exists only while open and is removed from `<body>` after exit animation, so re-rendering views leaves no leaked instances and existing layout styles need no changes. Calling `enhanceSelect(select)` enters trigger mode: hides the `select` and inserts a `.hui-select-trigger` button after it, syncing `disabled`, `hidden`, inline width, and `label` name; Requirements filters, MCP install scope, and Assets still use this mode.

Popovers share `window.HuiPopover` (`hui-select.js`): only one open at a time (selects, date pickers, and Requirements "More" menu are mutually exclusive), with singleton outside-mousedown, window resize, and external scroll listeners handling dismissal, clamped within viewport above `.modal`. `window.HuiAuto` uses one document-level MutationObserver (coalesced per microtask) to auto-enhance newly inserted date and upload inputs and destroy instances/popovers/listeners on removal. Therefore `hui-select.js` must load before `hui-date.js`, `hui-upload.js`, and `hui-tooltip.js`, all four before `app/issues.js`, with `app/start.js` still last.

`chatbot/` uses controlled React components without DOM enhancement: selects use `HarnessSelect.jsx` (matching Selector specs, `onChange` receives `{ target: { value } }` so existing handlers work directly); checkboxes and tooltips directly include the same `web/app/hui-controls.css` and `web/app/hui-tooltip.js`, with tokens declared in `chatbot/src/hui-tokens.css` (the workbench does not load `harness-ui.css`, so values must stay in sync), relying solely on CSS and event delegation without altering React-managed state.

Under reduced motion, transitions and popup animations on all controls above are disabled to present the final state immediately.

## Requirements List

The Requirements list page (`#issuesView`: architectural header with bottom rule, split project context Bento deck with left cobalt rule and uppercase monospace stat tiles, docked filter shelf with sharp segmented List/Board toggle, and monospace ledger rows / top-accented Kanban columns) follows Harness UI conventions while keeping data, columns, and filter logic unchanged. Tokens, buttons, Status Badges, Selectors, and menus follow "Design System"; page-specific styles live in `web/app/issues-list.css`, loaded last in `index.html` and scoped to `#issuesView` and its two popovers mounted to `<body>`.

- Buttons have three tiers: only "New Requirement" on the entire page uses solid accent; inline primary actions use soft lavender; everything else uses white with strong border. "Handle failure" uses red text/outline, and "..." is a borderless icon button. Page-level buttons are 32px, inline buttons 28px, and hover changes color only.
- Header right side offers Refresh, "More", "Import TAPD", and "New Requirement". "More" retains external sync and trigger config, showing sync status and trigger count on the right side of menu items; a red dot appears on "More" when sync fails. AI Scheduled Tasks sits separately in the global icon rail, scoped by current project and managing prompt tasks only; Trigger Config manages automatic LOOP dispatch only (one per project, modal edits existing config directly and saves on first entry, with no New button or task name). Both preserve existing APIs, data, and button IDs.
- Current stage uses Status Badge with color determined jointly by stage kind and label: running (blue breathing dot), queued (blue clock), pending clarification & needs review (amber), failed (red), merged & completed (green), closed & not started (gray). Mapped in `issueStageTone()`.
- The four filters are enhanced by `hui-select.js` in trigger mode into Harness Selectors: native `select` elements remain in the DOM for values and `change` events while the enhancement syncs options and labels via MutationObserver and `value` writes. A search box appears when options exceed 5, and non-default selections tint the trigger soft lavender.
- The "More" menu, filter panels, and inline "..." share the same popover spec: 8px radius, thin border, panel shadow, 36px options, at most one open at a time.
- Requirement menus and details show "Delete requirement". When finished tasks/runs exist or the requirement is completed, the action reads "Force delete" and the destructive confirmation dialog explains that execution data will also be purged. Batch deletion including such items shows how many require force deletion. When clarification or execution is still running, the action is disabled with the backend-supplied reason and a link to handle it. Unknown deletion eligibility prompts a refresh; the server validates against full history.
- Priority uses signal-bar icons and Urgent uses a lightning bolt; assignees show initial-letter avatars, agents show a robot icon, and unassigned shows a person placeholder. Overlong IDs truncate to a single line with max column width 120px and full ID on hover.
- Below 1200px viewport width, search box, filter buttons, and project stats narrow together, keeping the filter bar on one row down to 1024px; below 960px, header, project bar, and filter bar stack vertically.

Selected states on the Requirements page (active filters, project stat blocks, checked rows, active page number, selected Selector item) use soft accent fill as an intentional exception to "neutral gray hover, stable gray selected": here selection indicates active filters or bulk selection that must stand out clearly from hover. Other pages continue using neutral gray.

- The AI Scheduled Tasks page switches via "Project Tasks / Shared Task Market" SlidingTabs; the market reuses MCP market cards and search, showing source, version, recommended schedule, and current project subscription count, allowing additional subscriptions with different arguments or schedules. Standalone tasks can publish immutable shared versions. Project subscriptions show source and pinned version, filling business parameters in the existing task modal while keeping independent schedule, model, and Bot notifications. Subscriptions with newer versions highlight their entry in soft lavender; version picker, prompt, and parameter diffs expand directly inside the same task editor, updating parameters for the target version and taking effect on "Save & upgrade". Market details remain a separate read-only modal. Successful saves close the modal and refresh the list while failures preserve inputs; late save responses must not close a newly opened editor. Modals follow Harness tokens and dismiss behavior, collapsing to one column on narrow screens.
- The final tab of AI Scheduled Tasks is "Execution History" (`#aiScheduleExecPanel`, `web/app/schedule-executions.js`), listing each execution of prompt tasks and LOOP triggers for the current project via `GET /api/schedule-job-executions/dashboard`: filtering, counts, pagination, and overview are all computed server-side, fetching one page at a time so large datasets never distort results by truncation. The tab badge shows total retained records for the project, turning red if any failure occurred in the last 7 days and hiding when zero. The panel has three blocks separated by 16px:
  - **Execution Overview Card**: titled "Execution Overview (Last 7 Days)", appending the task name when filtered by task. Four metric cards in order: Runs (purple `layers`), Success Rate (green `check`), Avg Duration (blue `priority-bolt`), Total Tokens (purple `layers`). Icons sit in 36px rounded squares with 12% matching tint. Success Rate shows "N succeeded · N failed" underneath, highlighted red only when failures > 0 instead of using a separate card. Runs and Avg Duration show "±N% vs last week" with `arrow-up` / `arrow-down`, green for improvement and red for regression (shorter duration counts as improvement); "No data last week" when absent. The Token card shows reported execution count underneath, summing only this AI call's consumption over the last 7 days (including retries, excluding downstream LOOPs) without treating unreported executions as zero. "Last 7 days" means the latest 7x24 hours including the current hour, and "last week" is the preceding 7x24 hours, bucketed by execution start hour. Finished executions come from hourly server-aggregated stats (retained 30 days) unaffected by the 200-record per-task retention limit; in-progress executions are counted from records. Overview draws no trend chart and responds only to the task filter.
  - **Filter Bar**: search box (matches task name, task ID, Trace ID, error, AI reply, dispatched requirement), time range (All time / Today / Last 7 days / Last 30 days), task, and status, each with a left Harness icon (`search` / `calendar` / `layers` / `filter`), and a purple "Reset" button (`refresh`, disabled when no filters are active) on the far right. Changing any filter resets to page 1 and re-queries the server; search input debounces 250ms after typing stops.
  - **Execution Records Card**: titled "Execution Records (N total)" above a table with columns: expand chevron, status, task name, triggered at, duration (header `info` tooltip explains definition), tokens, Trace ID, actions. Tokens show this run's total ("Unreported" if absent, "Pending" while running), with expanded details showing model and input, output, and cache read/write breakdown. Status uses Status Badge (running blue breathing dot, succeeded green `check`, failed red `alert`, awaiting baseline amber `clock`). Task name cell shows type tag + task name on line 1, and single-line ellipsis summary on line 2: error (red), AI reply, or LOOP "N candidates · N started · requirement title". Triggered time uses `YYYY/MM/DD HH:mm:ss`. Trace ID column is an outlined pill button showing the last 8 chars + `copy` to copy troubleshooting info (red text/outline on failed rows). Actions column fixes two slots per row, right-aligned with "..." aligned across rows: left primary action slot (min-width 88px) shows "Open session" (`preview-expand`, new tab) for AI runs or "View run" (opens first run) for LOOP triggers; when nothing can be opened, the slot stays reserved with gray text "No session" / "Preparing" / "Not dispatched" explaining why on hover. Failed executions that already created a session (e.g., server restart mid-run) can still open the session. Execution records outlive sessions; when a session has been purged (exceeded retention count/period or manually deleted), this slot shows gray "Session purged" instead of a broken link while the AI reply remains viewable in details (`sessionGone` from the list API is authoritative). Right slot is the "..." menu (Copy troubleshooting info, Filter to this task, Edit task, reusing task-row menu component and keyboard behavior). Clicking the chevron or row body expands details: trigger mode, start/end time, duration, full Trace ID, LOOP candidates/started, full error or AI reply (max height 220px, scrollable), and all dispatched runs. Footer pagination: left "10 / 20 / 50 per page", right Previous, page numbers (first, last, current ±1, "..." in between), "N pages", Next, active page purple fill with white text. Paging and page-size changes query the server; if shrinking records leaves the current page past the last page, jump to the last page. Footnote notes that the list retains the latest 200 executions per task while overview aggregates all executions.
  - Each task row's "..." menu includes "Execution History", switching to this tab filtered to that task and clearing other filters. AI task rows omit "Copy Trace", as troubleshooting info is copied from Execution History. Copied text starts with "Scheduled Task Execution Troubleshooting Info", line 2 `Trace ID: <32-char ID>` (matching `trace=` in server scheduler logs), followed by task, type, project, trigger, status, start time, duration, error or AI reply summary, dispatched runs, page, and copy timestamp (empty fields omitted); it can be pasted directly to the AI assistant, which queries via `schedule_job_executions_list` by `traceId`.
  - Overview metrics auto-wrap columns to fit content width (min card width 240px); subtitles allow wrapping and very long token numbers are never clipped. On narrow screens (<=860px), the table hides triggered at, duration, tokens, and Trace ID columns, which remain accessible in expanded row details.
- AI Scheduled Task rows permanently show an enable/disable switch (`.hui-switch`, `role="switch"`, labeled "Enabled / Disabled"), "Run now", and a "..." button (Harness `more-horizontal`, `aria-haspopup="menu"`). The switch calls `POST /api/schedule-jobs/{id}/enabled`, toggling only enabled state without altering prompt, execution key, or session; disabled during the request and reverted with an error toast on failure; disabled task names use secondary text color. The edit modal no longer displays "Enabled", preserving the row's state on save (new tasks default to enabled), while the trigger config modal retains "Enabled". Only subscriptions with a newer version show a soft lavender "New vN" badge on the row. The "..." menu lists Edit, Execution History, Publish Shared (or "View Version" for subscriptions), divider, and Delete (red text). The menu uses `position: fixed`, right-aligned 6px below trigger (flipping above if space is insufficient); opening focuses the first item, arrow keys / Home / End navigate, Esc closes and returns focus to trigger, and outside clicks, Tab, scroll, or window resize dismiss it; polling redraws keep the menu open. Clicking the row body still opens Edit.
- AI Scheduled Tasks in the same project sharing the same task name (2 or more) collapse into a group (`.schedule-job-group`) positioned at the first task's original slot, collapsed by default. The group header is a button (`data-schedule-group`, `aria-expanded`) with Harness `chevron-right` (rotates 90deg when expanded), task name, and "N items" badge; underneath is a summary line listing schedules (up to 3 distinct), "Enabled x/N", counts for running/failed/upgradable subscriptions if any (same upgrade condition as task rows), and last run time in the group. When any task in the group is running, the summary line uses running color; when all are disabled, the task name uses secondary color. Clicking the header expands or collapses the original task rows (indented to align with group header text), with switches, Run now, and "..." menus unchanged; expand state persists across polling redraws and tab switches and resets to collapsed on page reload. Single tasks do not group. Group names wrap on narrow screens while type and count badges do not shrink; keyboard focus on group headers shows an inset `--hui-focus-ring` outline visible in high-contrast mode.
- The AI Scheduled Task modal does not let users choose an execution identity: tasks run with the key of the user who saved them (the creator initially, or the member who edits and saves it later—never borrowing someone else's key), and the selected model determines which CLI's key is used. If the saver has no personal CodeBuddy key, the platform shared key is used and only admin-permitted models may be selected (selecting CLI default uses the shared key's default model); if neither exists, or Codex / Claude Code is chosen without a corresponding key, saving is rejected with guidance to configure a key in Personal settings or ask an admin to configure the shared key. Modal copy and model hints explain this rule. Below Model is "Session" (Start a new session each time / Continue in the same session); when a fixed session already exists, the hint appends "Open current session ↗". Selecting "Start a new session each time" reveals "Retained sessions" (Latest 10 / 50 / 100 / Unlimited, default 50); once exceeded, the oldest session is deleted at the end of each run while execution records are kept. After deleting a session, screenshots, uploaded files, and reply files referenced by its messages (stored in the sender's attachments directory) are cleaned up in the background: deletion sets a pending-cleanup marker, and a background worker checks references in batches after ~10 seconds (with a 30-minute fallback sweep) before deleting, preserving files still referenced by other sessions (such as forked sessions), in-flight replies, or space messages; this applies to all session deletions, not just scheduled tasks. When "Continue in the same session" is selected, this field is hidden. List rows omit whose key is used; fixed-session tasks display "Same session".

## Needs Review

The Needs review page (`#approvalsView`: header, stats bar, cards, empty state) follows the Requirements list Harness conventions while preserving action semantics, APIs, and button copy. Tokens and shared components follow "Design System"; page styles live in `web/app/approvals-harness.css`, loaded last in `index.html`, scoped entirely under `#approvalsView`, and referencing only `--hui-*` tokens.

| Area | Convention |
| --- | --- |
| Page Header | No eyebrow label; H1 28px/600 + 14px description. Right "Updated HH:MM" has unbacked breathing lamp + 12px muted text (`--hui-success` when items are pending); Refresh is a 32px white button with strong border and leading `refresh` icon |
| Stats Bar | Borderless muted text "N awaiting review", count in primary text 500 |
| Cards | Vertical: header band -> decision body -> button group. 1px `--hui-border` with `3px` `--hui-warn` left accent rail, `9px` radius, solid `--hui-surface` fill, padding 16px 18px; hover elevates border contrast and `--hui-card-shadow` |
| Title Row | Left title 14px/500 + Status Badge, metadata 12.5px muted below separated by "·", monospace requirement ID; right actions in order: "Open requirement" (or "Inspect logs" / "View alignment details"), "Update to latest LOOP (vX #Y)" when a newer version exists and run is not paused, "...". Secondary buttons 28px, 7px radius, strong border |
| ... Menu | Borderless 28px icon button (`more-horizontal`, `aria-haspopup="menu"`, `aria-expanded`), opens a right-aligned action popover inside the card matching the Requirements inline popover spec; sole item "Cancel run" is red danger item, dismissing popover before opening the existing confirm dialog. Only one open at a time; closes on outside click, Escape, scroll, or list redraw |
| Body | Decision rationale uses a block with `--hui-canvas` fill, `--hui-border-soft` thin border, 9px radius, and 12px muted subheadings; paused panels drop their own header bar and border, merging title and description into the same block style. Additional context input uses strong border, 8px radius, focus accent border + soft lavender ring |
| Button Group | Right-aligned, wrappable, content-width; primary action (Approve / Retry node / Continue directly) placed rightmost via CSS `order`; "Do not retry" uses red text/outline |
| Empty State | Centered inside a thin-bordered 13px radius container: soft Cobalt `check` icon block + 14px/500 title + 13px muted subtitle |
| Narrow Screens | <=960px header stacks vertically, secondary actions move below title/metadata, wrapped button group stays right-aligned |

Status badges are generated by `approvalStatusBadgeHTML()`, matching Requirements Status Badge specs: pending review (including exhausted chat turns) uses amber `pending-review`, consistent with Requirements "Needs review"; paused uses neutral gray `pause`.

**Solid primary button exception**: Each card's primary action uses solid accent fill (text `--hui-on-accent` / `--hui-surface`, i.e., white on light, dark on dark), exempt from the "one solid button per page" rule. Each card represents an independent decision whose primary action must be immediately scannable; approved for this page's cards only.

Decision panels (`humanDecisionPanelHTML`, `pausedRunPanelHTML`, `waitingActionButtons`, `refreshRunSOPButtonHTML`) are shared with the requirement drawer and run details with unchanged output; this page only restructures the card shell (`approvalCardHTML()`) and positions buttons via CSS so panels on other pages remain unaffected.

## R&D Efficiency

The analytics page preserves existing Harness filter bars and white grouped cards with "Overview / Delivery" tabs. Personal/Project scope, assignee, execution source, requirement source, and time granularity share one query filter set.

- "Personal" defaults to the current account and allows filtering by assignee; "Project" aggregates all members of the topbar's current project, restoring the selected assignee when switching back to Personal. Personal runs, tokens, and cost filter by execution assignee or linked requirement assignee; sessions filter by creator or actual participant. Cross-project personal details are displayed separately without merging into the current project's KPIs.
- Overview keeps four modules: Core Overview (top 3 Harness-icon metric micro-cards: Delivered Requirements, LOOP Success Rate, LOOP Human Intervention Rate, above a full-width delivery trend chart), Vibe Coding (Sessions / Output), LOOP (Human Intervention / Execution Efficiency), and Usage & Cost. The middle two cards share a uniform baseline and equal-height chart areas. Cost displays total tokens and RMB amount inline in the header, with "By Member / By Model" toggle and expand button on the right: "By Member" pairs a monochrome daily total bar chart on the left with a scrollable member leaderboard on the right (searchable when >5 members; clicking a member overlays their daily usage against a light-gray team total bar, and hovering the all-member bar shows daily total + top 3 members) to avoid cluttered multi-member stacked bars; "By Model" displays horizontal bars with light-gray tracks. Long date/model lists support zooming while retaining all data. Switching views or clicking members preserves chart instances and updates smoothly without adding extra tabs or metric cards. The Delivery tab status column uniformly uses Harness Status Badge (`.hui-badge`).
- Vibe Coding panel toggles "Sessions / Output": Sessions shows total sessions, collaborative sessions, session tokens, and coding workspaces; Output shows coding requirements, PR-opened requirements, delivered requirements, and a flow diagram. Coding requirements deduplicate requirements linked to workspaces created within the current time range rather than counting all newly created requirements; reopening a workspace for the same requirement counts once. PR and Delivery reflect current status of that cohort; baseline-merged, partially merged across repos, or reopened requirements never count as delivered. Core delivery trend attributes by the merge timestamp of the last required PR merged into the default branch, representing delivery events and coding requirement flow respectively.
- LOOP panel toggles "Human Intervention / Execution Efficiency". Efficiency view shows LOOP runs, average execution duration, and tool call success rate, with a chart comparing average vs. P95 duration; success/failure counts and P95 sample sizes appear on hover. Duration includes only terminal top-level LOOPs with node execution times, displaying "—" instead of 0 when missing; child LOOPs do not inflate run or duration denominators, while tool completion events and human decisions are attributed to the top-level run's creation period (including sub-workflows completed by other execution assignees). Tool success rate uses tool completion events only and never infers from the model's own status. Switching views in both panels preserves chart instances and honors Personal/Project, assignee, and time filters without adding persistent explanatory footnotes.
- Token breakdown follows execution usage definitions (LOOPs, coding workspaces, and external executions), attributed to execution assignee or requirement assignee when missing; daily bucketing follows existing UTC rules. `dashboard=1` attaches `tokenUsage` aggregated by date, assignee, and actual model in the same read-only query, with both views filtered by the selected period when switching Day/Week/Month. Unreported models or historical node usage conflicting with execution totals are kept under "Unidentified model" so breakdown totals match execution totals; models and members are two views of the same tokens and never double-count cost. Avoid persistent footnotes or methodology disclaimers; convey meaning via chart titles, legends, units, and hover tooltips. Detailed deliveries remain on the Delivery tab, and full stats remain exportable.
- Personal/Project switching preserves current visual language; collaborative sessions are a subset of sessions and do not add extra cost. Ratios with zero runs show "—", empty charts show a concise empty state and collapse excess height, and partial API failures never masquerade as all-zero data.
- `scope=dashboard` is a read-only aggregation and does not return Run, MR, or member detail indices. Quality and human decisions are attributed by top-level in-platform LOOP creation time, excluding workspaces, child runs, and legacy free collaboration from the run denominator; child LOOP decisions attribute to the top-level run while retaining actual node info. Approval, manual pass, rejection, retry request, and decline-to-continue count as human decisions; pause and resume are excluded. Node filters affect only the human-intervention trend while keeping the same LOOP cohort denominator.
- Existing `scope=overview` or full queries attach aggregations via `dashboard=1`, preserving details and existing UTC time buckets; each bucket contains LOOP successes, failures, and runs with human decisions, keeping proportions on the same cohort when switching Day/Week/Month without node filters altering overview ratios. All data shares the Personal/Project filter in the same request. Rapid switching aborts stale requests and avoids showing old-scope metrics while the new scope loads. Exports also validate scope so stale assignee data cannot leak into a new scope's report.
- Deliveries count only when all required PRs of a requirement have merged into the default branch, attributed by the merge timestamp of the last required PR; each requirement counts once in aggregations, partial repo merges / baseline merges / reopens do not count as delivered, and missing merge timestamps never guess a delivery date. Vibe Coding deliveries require coding workspace evidence; requirements that also have a LOOP are attributed to LOOP.
- Charts reuse local ECharts and existing number animations; the new human-intervention panel follows existing panel styling, preserving chart instances and updating smoothly when toggling nodes or count modes. Hover does not shift layout, and motion respects `prefers-reduced-motion`.
- Styles live in `web/app/observability-dashboard.css`, and behavior/pure chart options in `web/app/observability-dashboard.js`, referencing shared Harness tokens only. Aggregation extensions belong in `AnalyticsRepo` with no new migrations, seeds, or write queries.

## Business Domains

The Business Domains report page (`#businessDomainsView`) follows the analytics page as its design baseline, keeping APIs, statistical definitions, sorting, and drill-down unchanged. `#businessDomainsView` joins the shared light/dark `--hui-*` token selectors in `web/app/issues-list.css`; styles live in `web/app/business-harness.css`, loaded after `observability-harness.css` and scoped entirely within `#businessDomainsView`. `web/business-domains.css` is kept for the "Domain Management" editor page and project settings business-ownership fields.

| Area | Convention |
| --- | --- |
| Page Header | No eyebrow label; "Export Report" and "Refresh" are both 32px white buttons with strong borders and leading `download` / `refresh` icons, never solid primary buttons. Keep IDs `#businessExport`, `#businessRefresh`; export disabled until report is ready |
| Filter Bar | 12px radius white panel; time range uses SlidingTabs (34px track); business scope uses Harness Selector (soft lavender fill when non-default); start/end dates use 34px inputs; "Apply Filters" 34px thin-bordered button |
| Metrics Area | One grouped metric card: header shows business scope, date range, and project count; 6 delivery metrics (new post-completion merge duration, 12px label, 24px monospace value, vertical dividers, 12px muted footnote); resource summary as a secondary footer row. Missing samples show "—" with footnote "Pending collection · N samples"; tables still show "Pending collection" |
| Data Notice | Amber notice banner with leading `warning` icon, unchanged copy |
| Trend Charts | `obs-card2` cards + `obsChartSlot`. Deliveries use a two-color grouped bar chart (`--c1` / `--c2`, matching legend), cycle time uses line + dots (breaking at `null` for missing-sample dates). Empty data collapses the chart slot to a ~110px dashed empty box. When ECharts is unavailable, falls back to hand-drawn SVG labeled "Simplified chart" |
| Table | Harness panel header + count badge; 36px muted table header, 52px row height, neutral gray hover; domain rows show initial-letter avatar, name button with `chevron-right` preserving `data-business-scope` drill-down; sort control uses Selector |
| Collapsible Sections | "Runs & Resource Investment" and "Definitions & Data Coverage" are 12px radius panels whose `chevron-right` rotates 90deg on expand; mount and resize charts inside after expanding |
| States | Loading shows spinner + original copy, error shows red alert panel (`role="alert"`), filter bar remains fixed at top without jumping |
| Narrow Screens | <=1100px 3-column metrics, <=850px single-column charts & collapsibles, <=700px 2-column metrics and full-width wrapped filters |

Chart options are generated by pure functions `businessDeliveryOption`, `businessCycleOption`, and `businessRunsOption`, reusing `obsChartBase`, `obsCategoryAxis`, `obsValueAxis`, and `obsTooltipRows`, with tooltip content escaped via `obsEsc`. Chart instances share `obs-charts.js`'s global registry, so all keys carry the `biz-` prefix; `businessDisposeView()` disposes only this page's charts and Selector popovers before re-render and on view leave.

Export report: regenerates the report template, renders charts to static SVG via `echarts.init(null, null, {renderer: 'svg', ssr: true, width, height})` with animations disabled and `renderToSVGString()` (falling back to hand-drawn SVG if ECharts is unavailable); inlines `business-domains.css`, `business-harness.css`, and computed `--hui-*` / `--c1`...`--c4` values for the current theme, wraps in `#businessDomainsView` with collapsible sections expanded by default, omits `<script>` tags and external assets, and saves as `business-report-YYYY-MM-DD.html`.

## Home Brand Entrance

The home page uses a left-logo, right-title-and-subtitle lockup on a transparent background. The logo is drawn with SVG paths—no video playback, no fullscreen overlay, and the composer remains interactive throughout.

Sequence: gradient arcs draw a circle, the circle collapses into the Orqestra mark, a blue-purple light sweep reveals the title, the subtitle "Turn ideas into the next step." reveals continuously, and it settles on the static wordmark for the active theme.

All stages share `--home-intro-tempo: .45`, including trailing-ring delays, to avoid partial speedups desynchronizing the sequence.

| Stage | Current Timing |
| --- | --- |
| Circle draw | 0-450ms |
| Collapse to logo | 450-675ms |
| Light sweep across title | ~576-1206ms, trailing ring fades out afterward |
| Title fully revealed | ~1170ms |
| Subtitle continuous reveal | ~1238-1580ms |
| Light cursor & trailing ring finish | ~1778ms |

Logo defaults to 64px (52px on small or short screens); title is 36px (30px on small screens). Full text width is reserved from frame 1 and revealed via mask without per-character DOM rewrites, preventing width jitter. Theme changes, typing, and hover do not replay the entrance animation.

## Popovers, Collapsibles & Focus

| Scenario | Behavior |
| --- | --- |
| Workbench sidebar, artifact drawer | ~220ms expand/collapse on fixed grid tracks; keeps session body stable on narrow screens |
| Native settings sidebar | ~240ms bidirectional width and clip transition |
| Model menu | ~160ms show/hide transition, delayed unmount after close |
| `@` mention panel | ~260ms, expands upward from above the input and collapses in reverse |
| Session groups | ~220ms content collapse; hover does not shift position |
| Quick access wizard | Modal ~300ms fade-in float-up and reverse unmount; steps ~320ms directional slide in; repository section ~300ms height collapse. Neutral buttons/links use landing ink, accent buttons change background/shadow only; info icon aligns inline with first line of text |

Components with exit animations must not be unmounted immediately via conditional rendering. `usePanelPresence` keeps exiting nodes until animations finish, immediately applying `inert` and `aria-hidden` and disabling selection logic on close. Rapid reverse actions cancel stale timers and continue seamlessly from current state.

The `@` panel preserves editor focus while open; closing, selecting, searching categories, and pagination preserve existing mention logic. Searching and switching categories do not replay entrance animations, and late responses after closing must not mutate exiting content. Explicit close or Escape returns focus to the editor; outside clicks or opening other modals do not steal focus back after a delay.

## Sessions, Composer & Artifacts

- The home view retains only brand, composer, and actionable starters—no duplicate breadcrumbs, keyboard legends, or noisy context banners.
- The runner selector above the home composer offers "Orqestra Cloud". Personal chats can pick compatible machines bound by the user. Project chats allow members with write access to pick machines bound by themselves or shared with the project by other members. Project chats prefer a compatible project-default machine, then a compatible personal-default machine, otherwise Cloud. When a project LOOP falls back to a personal-default machine, that machine must already be shared with the project. The menu provides search, refresh, and manage entries, applying selection to the current session draft. Machine owners in Settings can multi-select shared projects, and members with write access can set a shared machine as their own default within that project. After a session starts, the selector moves to the topbar, while existing workspaces display the fixed machine from the run's `executionContext`. Online status comes from the runner API. On load failure, keep already-loaded options for the current project and offer retry.
- Upload and mention entries merge into the `+` menu; typing `@` searches roles, requirements, LOOPs, runs, and repositories, while a session's primary requirement can still be linked, changed, or unlinked.
- Reply status is driven by actual generations. "Reply finished" does not equal project or task completion, and unknown states must not be inferred as waiting for approval.
- Trailing reply status on session sidebar rows follows Codex: spinning (`arc-spinner`) while generating, exclamation mark (`alert` / `warning`) on failure or interruption, and an 8px blue dot when a reply finished while the user was away and has not been viewed yet; opening that session clears the dot, while already-read completions and manually stopped replies show no badge. Read state is stored per user per session on the server (`assistant_session_reads`), and the list API returns `unread` accordingly: when opening a session or when a reply completes while open, the frontend calls `POST /api/assistant/sessions/{id}/read` (`session-unread.js`) so state stays consistent across devices. Replies finished before upgrading do not count as unread, and project sessions started by teammates without the user's participation show no dot.
- Messages sent while a reply is generating enter a queued tray (following Codex): the tray sits flush above the composer, inset horizontally and tucked under the composer top border without a header row; each row has a queue icon, single-line truncated message, and "Steer / Edit / Delete", where "Steer" interrupts the current reply and sends that message immediately (labeled "Send" when no reply is running). After stopping, the tray top prompts "Auto-send paused" with a resume action. Input placeholder text does not change with generation state.
- Participants count users who actually sent messages; the popover closes on outside click, blur, or Escape.
- An unstarted home view hides the artifact toggle. Once session content exists, the icon toggle appears; when new artifacts are generated, the artifact drawer expands automatically so users see them without clicking first. When there are no artifacts, when restoring history only, or on narrow screens where the drawer would cover the conversation, keep it collapsed and show only an unread indicator without stealing focus from the reply being read.
- Artifacts preserve search, preview, source, copy, download, and viewing support for Markdown, Mermaid, HTML, SVG, images, presentations, and node handoff payloads.
- Model switching, project binding, requirement mentions, approvals, and real sends reuse existing APIs and permission boundaries rather than substituting visual state for backend outcomes.

When the server has no sessions, editable local sessions stored in the browser may demonstrate full lists and interactions. Local IDs are intercepted by `useLocalConversations` and never enter real session APIs or URLs; local replies never impersonate real model runs, and new conversations still follow the real send flow. Local content is never written to the database, and initial records never fake an active generation.

## Knowledge Center

The Knowledge Center in Settings (`#knowledgeView`, Obsidian-only vendor mode) shares the compact Harness panel language with a single-row `.kb-metrics` strip and Workspace Console panels. Built-in external vendor connectors (`notion`, `siyuan`, `feishu`, `weknora`, `mcp`) are hidden from the vendor gallery, empty-state cards, and connector type selector so only `Obsidian` is exposed alongside user-configured vaults. Tokens, buttons, badges, and inputs follow "Design System"; overrides to sliding-tabs are scoped strictly within `#knowledgeView`.

| Area | Convention |
| --- | --- |
| Container | Uses Settings outer container (max width 1200px centered); page background `--hui-canvas`, panels `--hui-surface` |
| Page Header | `.kb-head`: H1 "Knowledge Center" 22px/600 + one 13px description sentence; right "Open Console ↗" is a 34px white button with strong border (hidden if URL not configured). No eyebrow label or refresh button; auto-refreshes on page enter and successful writes |
| Overview Metrics | Four metric cards (`#kbMetrics`) between header and tabs: 14px radius, thin border, subtle shadow, 12px label, 26px/600 tabular value, 12px muted footnote. In order: Connection status (dot + Connected / Disabled / Not connected / Connection error / Read failed, node `#kbStatus`, full details in `title`), Available sources (footnote follows platform default / project custom), Total documents (sum of `doc_count` across project-available `status=ready` sources, thousands-separated, footnote names largest source), Enabled roles / Pending review (each number is a button switching to Roles or Review tab; footnote shows recent retrieval count from `usage.activity`). All data comes from existing `kbRefresh` calls; source-dependent numbers show "—" when disabled, unreachable, or config fails to load, with divide-by-zero guards |
| Tabs | Four underline tabs: Connection, Roles, Review, Search, with 2px accent underline on active tab. Roles shows enabled count, Review shows pending count (run candidates + pending review), hidden when 0; switching tabs does not re-fetch |
| Panels | `.kb-panel`: 14px radius, thin border, `--hui-panel-shadow`; panel header min height 52px, padding 10px 18px, 14px/600 title, muted note or controls on right, bottom divider |
| List Rows | Min height 54px, padding 12px 18px, `--hui-border-soft` between rows; clickable rows hover neutral light gray and activate on Enter / Space. Role rows lead with a 28px gray icon tile |
| Connection | `.kb-grid` two columns (1fr : 1.1fr, 16px gap): left "Connection Config" panel (non-admins see "Only platform admins can edit" in header; footer has check result + "Test connection" + "Save"); right "Project Available Sources" panel with "Follow platform / Custom" segmented toggle in header, each row showing monospace source ID, proportion bar (relative to largest source doc count), doc count, and switch; non-ready sources replace the proportion bar with a status badge |
| Review | Panel header left has "Pending / Written back / Rejected" segments, right small "New" button |
| Search | Panel header has 44px search box (focus accent border + soft lavender ring) and source dropdown; panel body shows results or "Recent agent retrievals", matching rows keep title, section, two-line snippet, and citation |
| Buttons | Three tiers: solid accent / white strong border / quiet (red text for delete). Main page has only one solid button ("Save"); drawer primary actions are counted separately |
| Inputs & Switches | Inputs 36px, strong border, focus accent border + soft lavender ring; switches 34x20, accent when on |

Status badges are generated by `kbBadge(label, tone)`, outputting `.hui-badge` (`data-size="sm"`), with colors reflecting real state only:

| Status | Tone |
| --- | --- |
| Candidate, Rejected | Neutral gray |
| Pending review, Indexing, Queued for indexing | Amber |
| Written back | Green |
| Source error, Search failed | Red |

Runtime injection details, review edits, run candidates, and source citations share a right drawer of width `min(520px, 94vw)`: slides in/out over ~220ms, closes via close button, Escape, or backdrop click, and returns focus to the triggering row; sets `inert` and `aria-hidden` when collapsed. Drawer title is 16px/600, field labels 12.5px medium gray, and highlighted source lines use soft amber fill with a thin left amber rule.

Permissions and validation keep existing semantics: read-only for non-admins; custom sources must retain at least one entry; write-back validates source and `.md` path with secondary confirmation; write-back button is disabled when "Write back after review" is off. Role switches disable during requests and roll back with an error on failure.

Responsiveness and motion: below 1080px, connection columns stack and metric cards become 2x2; below 640px, metric cards become 1-column, input rows stack, and source proportion bars hide. Under reduced motion, drawers, switches, and tab indicators update immediately; hover changes color only without altering size or position.

## RSI Workbench

The first release allows generating, piloting, and publishing only project-private roles and rules; shared/platform assets show read-only reasons. L3 activates per overview `autoEnabled`; when disabled, buttons are disabled and actual L2 behavior is shown. Unsupported replays (such as those involving repositories and scripts) fail explicitly before candidate generation; the page preserves real errors instead of showing verified pass.

The Settings RSI Workbench (`#evolutionView`, nav icon Harness `sparkles`) centers on "What went wrong -> Which asset changed -> Did the change work", reusing Knowledge Center's page header, underline tabs, panels, and Harness design tokens. Home aggregates active improvements by role or rule. Opening a task navigates to a dedicated detail view, and returning preserves category, search, filters, sort, and page number.

| Area | Convention |
| --- | --- |
| Page Header | `.kb-head` displays only H1 "RSI Workbench". Right-side evolution settings, refresh, and "Run Diagnosis" retain their roles; refresh does not trigger diagnosis |
| List Summary | `#evoMetrics` displays pending, in-progress, and published counts for loaded tasks. Individual replay and canary results live inside details. Active live version is verified asynchronously in details |
| Home | "Improvement Tasks / Recent Publishes / Rollback History" show active improvements and loaded history. Filterable by status and linked SOP, searchable by issue, SOP, or task. Rows highlight concise issue, linked SOP or asset, change summary, stage, and updated time. Full text is viewable in details |
| Empty State & Checks | Hide filters when empty and show "View runs" in main area. Check count displays once in the status row. Distinguish no runs, no pending issues, and check failure; switching projects isolates stale results |
| Human Feedback | A single explicit feedback entry can create a pending issue; submission organizes issues only for that role and returns to the issue/feedback group entry without auto-generating drafts or overwriting current proposal evidence. When unable to link to a saved role, evolution disabled, stale version, or out-of-window run, preserve original feedback and explain clearly. Run details show a persistent notice and "View issues"; subsequent feedback counts as follow-up suggestions so current edits on the same asset do not mask it |
| Issues & Edits | Same role or rule aggregates current issues, edits, and follow-up suggestions; repeated signals such as terminal failures or gates do not inflate independent issue counts. Current edits link only to their own finding/proposal issues; follow-up suggestions list separately without mixing into current validation |
| Edit Details | Header shows issue, asset, version, and available actions. A 6-step progress bar spans the page and highlights the current stage. Left column shows instruction diff and replay cases; right column shows replay effectiveness and publish recommendation. Four replay metrics use recorded paired samples. Replay cases show single-line conclusions, clickable to view raw records and issue evidence. Canary details open from the stage bar |
| Publish Recommendation | Uses completed smart evaluations on both sides of the same replay case with matching model and rules. Scores and pass threshold come from existing eval records, with dimensions and weights expandable on demand. Missing scores show "N/A" and link to usable run entries. Scores assist review; publishing continues to follow existing replay, canary, and version verification rules |
| Instruction Diff | Shows a preview of one addition and one deletion by default, preserving line numbers and brief rationale. Expanding the full Diff supports side-by-side mode and context toggling |
| Input & Result Comparison | Case modal shows original run vs. replay outcome and a one-line change summary. When inputs match on both sides, prefers comparing the current attempt's JSON artifact at the same node, path, and name; otherwise uses node output. Log line numbers are used in summaries only when `evidence.line` / `text` matches input lines verbatim. Full inputs, node outputs, artifacts, rationale, and run links collapse under "Run Inputs & Raw Records" by default. Long inputs/outputs scroll independently and stack on narrow screens |
| Historical Validation | Retains diagnostic, holdout, regression, and pinned samples. Case list shows verdicts and supports filtering by result. Click any cell or use keyboard to open the case modal and inspect original vs. replay scores during validation. Blocked samples are excluded from paired effectiveness stats |
| Evolution Settings | Project-level SOP auto-detection is off by default; enabling selects a detection model. Checks each newly finished run for repeated steps, repeated tool usage, and call failures. Roles & rules, pinned validation samples, and their existing actions are preserved |
| Pinned Validation Samples | Pinned runs can be unpinned; run details still offer "Pin as regression sample" |
| Actions & Advanced Details | When awaiting confirmation, header primary action is "Start Canary", while More menu retains "Publish Directly / Reject"; canary settings use a native dialog that closes before opening the shared confirm dialog. Asynchronously verifies `currentVersion` / `liveHash` / `drifted` and concurrent edit conflicts, disabling canary and publish when baseline drifts. Full trace, versions, and follow-up suggestions continue using `#kbDrawer.evo-owned.evo-wide` without affecting Knowledge Center |
| Proposal Drawer | Top workflow stepper `.evo-steps`: Issue Found / Rewrite Body / Replay Check / Canary / Publish / Post-Publish Watch, each with a 28px dot + label + one-line note (e.g., "2/2", "50% · 3/5", "v4"). Completed is green check, in-progress is accent outline with pulsing dot, awaiting decision is amber, failed is red "!", stopped/skipped is gray, unstarted is gray number and non-clickable. Opening pops dots and fills connectors left-to-right (110ms stagger per step). The stepper acts as tabs so clicking any step shows only its panel below (6px upward fade-in on switch), defaulting to the most urgent active step. Below the stepper sits an `.evo-now` status banner ("Current state / Next step") colored by verdict |
| Step Panels | Issue Found: rationale for the change. Rewrite Body: `+n lines -m lines` stats + body diff. Replay Check: summary "Picked n historical runs and reran with new body" + non-zero result count badges + one card per replay. Canary: canary comparison table, or (when awaiting confirmation and replay passed) canary settings + "Start canary with these settings". Publish: version number, timestamp, and notes. Post-Publish Watch: before/after comparison table |
| Replay Cards | `.evo-replay`: index + sample type + verdict badge; middle row "Original Run" -> "Rerun with new body" -> "Replay" with clickable run-result pills on both ends (first-pass green, rework green/amber, failed red) and flowing dashed connector while running; three fixed label rows below: What happened / How it ran / Verdict. "Per-node comparison" fetches `/api/evolution/proposals/:id/replays/:rid/compare` on demand, listing the sample's requirement and each node's "Original -> Replay" result; nodes affected by the new body have an accent left bar, changed nodes have amber fill with old/new rationale, and unchanged nodes dim opacity; rows fade in sequentially (45ms stagger) |
| Body Diff | LCS line-level diff: added lines light green, deleted lines light red with strikethrough, unchanged runs collapsed as "... n unchanged lines" with 2 lines of context before and after. When a deleted block immediately precedes an added block with >=30% similarity, runs a word-level (character-level for CJK) diff inside: actually changed spans get darker fill (plus strikethrough on deletions) without striking through the entire line |
| Canary / Watch Panels | Process shows actual traffic split, status, and both arms' runs / first-pass success counts; decision rationale expands on demand without mixing into historical replays. Process retains `.evo-arms` full success, rework, failure, and probabilities. Canary settings offer 10 / 25 / 50% split and minimum 5 / 10 / 20 runs per arm, reusing `.kb-field-pair` |

Under reduced motion (`prefers-reduced-motion`), stepper, cards, and node rows render immediately, stopping pulse, flowing dashes, mini progress bars, and blinking banner dots.

Status badges reuse `kbBadge`: Generating, Replaying, Canary, Observing, Blocked, Continue watching are amber; Awaiting review, Published, Canary passed, Rolled out, Healthy, Fixed are green; Failed, Canary failed, Regressed, Worth fixing are red; Rejected, Rolled back, Terminated, Observation ended, No change, Likely noise are neutral gray.

Issue triage (`internal/evolution/triage.go`): each asset's current version issue rate uses a Beta-Binomial posterior estimate whose prior is the project-wide mean issue rate across all roles and rules (strength 10 runs), counting rework as 0.5 issue and decaying runs with a 7-day half-life while excluding runs on older body versions. Probability >=90% of being worse than average with >=1 extra issue run per week is "Worth fixing", <60% is "Likely noise", and the rest "Continue watching". Re-diagnosing updates existing pending/proposed issues on the same asset (preserving first-seen timestamp and snooze), and pending issues that do not recur in the round automatically archive as resolved.

Publish, reject, rollback, force publish, start canary, stop canary, and full rollout all go through `afPrompt` secondary confirmation with optional notes. Pending-review details use "Start Canary" as primary action and "Publish Directly / Reject" in the More menu; canary and publish are enabled only when replay passed and the live baseline matches. During canary, shows "Stop Canary / Publish", opening Publish once canary passes; during post-publish observation, shows "Versions / Rollback to v<prev>", making rollback primary on regression. "Force Publish" is shown only to platform admins on failed proposals that carry a draft body. Replay runs carry an "Evolution Replay" tag in run details without feedback or pin buttons; canary runs carry an "Evolution Canary" tag and keep feedback and pin buttons active.

## Execution Machines (Runners)

- Below `Connect New Machine` sits the project dispatch bar (`#runnerDispatchBar`), showing `#runnerPoolStatus`, the "Auto-assign" toggle (`#runnerAutoAssign`, using `aria-pressed`), and dispatch scope notes clarifying that it covers both `Platform Machine` and compatible `Available Machines`. Below that sits the standalone `Platform Machine` section (`#platformRunnerSection` / `#platformRunnerHost`), displaying a full-width horizontal card for "Platform Runner (Cloud)" with Harness `server` icon, online status, "Built-in" badge, active load, concurrency limit, and "Set as project default / Clear project default" actions; platform admins can edit the limit while other members see a read-only limit.
- `Available Machines` (`#runnersList`) and `#runnerCount` list and count only bound or shared execution machines, with bottom action bars aligned to card bottoms; CLI, check for updates, share with projects, and remove belong to bindable machines.
- When "Auto-assign" is enabled, newly created top-level project LOOPs can be dispatched to compatible shared machines or the platform runner, and the status row shows the count of online available machines. When the project default is set to Platform, the platform bar shows "Project default". Under both settings, new chats default to Cloud while allowing compatible machines bound by the user or shared with the project to be picked in the session draft.
- Cards and the platform bar show "Running X · Used Y / Z" (or "Running X · Unlimited" when limit is 0). Queued counts or configured cloud pools display their respective counts. Default platform limit is 10 shared across all projects. Workspaces of failed, paused, or awaiting-review SOPs are archived after 1 hour of idle time to release capacity.

## Runs List

The Pipeline Runs page (`#runsView` non-detail state) replaces the flat wrapper box with a separated telemetry-and-deck layout while preserving `.run-row` grid geometry and pagination behavior. Entering details hides both header and panel so detail page layout stays independent.

| Area | Convention |
| --- | --- |
| Header Row | "Runs" 22px/600, concurrency rule info icon, live status pill (breathing dot + 12px text); `#refreshRuns` (32px icon trigger) aligns to the right of the title row, separated from the Bento telemetry strip below |
| Telemetry Deck | `#runOverview` renders 4 independent Bento cards (`Active & Queued`, `Completion Rate`, `Total Executions`, `Token Spend`) in a 4-column grid (`2x2` at <=1180px), each with uppercase label, tabular figure, and muted note |
| Control Bar | Transparent `.run-panel` with a distinct bordered `.run-panel-head` deck (`34px` sliding tabs with counts on the left; `220x34` search input + `184x34` `enhanceSelect` `#runWorkflowFilter` `"All blueprints"` trigger on the right) |
| Execution Cards | `#runList` stacks spaced cards (`8px` gap) with thin borders, 8px radius, `[data-tone]` `3px` status-colored left accent rail, `5px` progress track, resting `.45` hover-reveal actions, and `"Completed"` / `"Queued"` status badges |
| Footer | 44px height, left "N total", right shared paginator |
| Narrow Screens | <=860px wraps actions cleanly; list keeps icon, title area, and status |

Tab counts and filtered results share `runMatchesFilter(r, key)`; counts cover project scope + LOOP dropdown + search term without applying the status filter itself. Count changes update only `.sliding-tab-count` text and `is-warn` / `is-danger` / `is-zero` classes without rebuilding buttons, keeping the sliding indicator aligned. Success rate and cumulative tokens depend only on project scope.

Status badges are generated by `runStatusBadgeHTML(r)`; both list rendering and SSE patching replace the badge wholesale, and progress bar color follows the same tone. Badges are `.hui-badge` (`data-size="sm"`, tone mapped by `runStatusTone`) with glyph in `.hui-badge-glyph` (or `.hui-lamp` for running):

| Status | Tone | Glyph |
| --- | --- | --- |
| Running | Blue | Breathing lamp |
| Queued | Neutral gray | `clock` |
| Needs review | Amber | `user-hold` |
| Paused | Amber | `pause` |
| Completed | Green | `check` |
| Failed | Red | `alert` |
| Cancelled | Neutral gray | `close` |
| Free collaboration · Awaiting instruction | Neutral gray | `chat` |

Leading icon tiles are neutral gray: LOOP runs use `workflow`, free collaboration (`collaborationMode==='group'`) uses `chat`; free collaboration rows show "—" for progress and omit duration. View (`eye`) and Delete (`trash`) icon buttons appear on row hover or keyboard focus, with Delete turning red on hover; non-deletable rows render no delete button or spacer. Clicking the row or pressing Enter opens details. Periodic list refreshes preserve keyboard focus on rows or buttons.

### Node Current Activity

In run details, while the selected node is actively executing, a spinner shows beside the status text and the current activity text sweeps a highlight from left to right on a ~2.4s cycle. Labels, model info, and layout remain stationary; live logs update text and status classes only so element rebuilds never interrupt the animation. Completed, failed, cancelled, paused, awaiting human confirmation, and child-LOOP awaiting confirmation states are all static. Light/dark themes follow Harness text tokens, long activity text truncates with ellipsis, and reduced motion or forced-colors mode disables both animations while keeping readable text and static status glyphs.

## Bot Management

The Bot Management page (`#botsView`) follows the Harness conventions of Requirements and Runs lists while keeping APIs, permissions, three-step onboarding, and form fields unchanged. Tokens and shared components follow "Design System"; motion references only `--bot-*` duration and easing tokens without redeclaring curves outside tokens.

| Area | Convention |
| --- | --- |
| Page Header | `.page-heading`: H1 22px/600 + one description line, no eyebrow label; right "Add Bot" (`#botNew`) is the sole solid accent button on the page, disabled when lacking create permission, busy, or loading, and hidden when the list is empty or in edit/create mode (the editor provides its own primary button and avoids discarding unsaved edits) |
| Panel | Single panel under header: 14px radius, thin border, subtle shadow; panel header padding 10px 12px with bottom divider |
| Panel Header · List / Records | Left sliding tabs "Bots N / Records" (34px track, 28px buttons, 13px, count hidden when 0); right 32px refresh icon button |
| Panel Header · Edit | Breadcrumb `nav[aria-label="Location"]`: "[robot] Bots > Name / New Bot", where "Bots" returns to list (disabled when busy); right "Delete Bot" with red text/outline, rendered only when saved and manageable. Internally still `botUI.tab='edit'`, not rendered as a tab |
| List Rows | Leading 28px gray `robot` icon tile; 500-weight name + model subtitle; receiving chat prefixed with "Group / DM" pill. Edit and Delete are 28px icon buttons (with `title` and `aria-label`) revealed on row hover or keyboard focus, Delete turning red on hover; Delete omitted without permission. At <=680px, hide connection health column and move receiving chat under name |
| Editor | Stepper with 22px circular step numbers: active step solid accent + soft lavender halo, completed green border + checkmark, locked 45% opacity non-clickable. Inputs 36px, strong border, focus accent border + soft lavender ring; "Enable this Bot" and "Enable chat" are switch-styled native checkboxes (`role="switch"`). Form max width 820px, thin divider above footer actions, step 3 keeps "Done, return to list" |
| Records | Sub-toolbar inside panel: underline segments "Delivery Records / Chat Records" (`.bot-record-tabs` still registers sliding-tabs with 2px accent underline indicator), muted "Retains latest 100" on right. "Retry" is a soft lavender inline button; chat messages are thin-bordered cards |
| Empty List | Soft lavender icon tile, 16px title, three-step thin-bordered cards, and "Get started" as the sole solid button |

Status badges are generated by `botBadge()`, outputting `.hui-badge` (`data-size="sm"`). In-progress states (waiting to send, sending, connecting, processing, etc.) show a breathing dot, while other states use glyphs mapped in `botBadgeIcon()`:

| Status | Tone | Glyph |
| --- | --- | --- |
| Enabled, Message permission ready, Sent, Connected, Replied | Green | `check` |
| Disabled, Disconnected | Neutral gray | `minus` (drawn inline, absent from Harness icon set) |
| Pending verification, Expired | Neutral gray | `clock` |
| Re-auth required, Awaiting authorization | Amber | `user` |
| Connection error, Send failed, Chat unavailable, Reply failed | Red | `alert` |
| Cancelled | Neutral gray | `close` |

Delivery status polling (`botPatchDeliveryRow`) keeps the original badge node and updates only `data-tone` and inner glyph so colors transition smoothly.

## AI Assistant Settings

Labeled "AI Assistant" in the UI to avoid confusion with WeCom bots in "Bot Management". Settings, LOOP suggestion cards, and subagent panels all use this name.

The AI Assistant page (`#assistantView`, route `#/assistant`) sits right after Bot Management under "Management & Records" in Settings nav with Harness `sparkles` icon. Page header has only H1 and one descriptive sentence (first stating what it is, then what can be configured); content spans the 1200px centered container like other Settings pages using four 14px-radius panels: "Message Sending" offers a "Send message while generating" dropdown defaulting to "Queue" with "Send immediately" as an option (explaining that it interrupts the current reply, preserves generated output, and processes the new message); "Proactive Dispatch" has "Proactively dispatch roles" and "Proactively run LOOPs" rows (off by default; panel copy explains more proactive behavior, direct dispatch for roles, and confirmation first for LOOPs), left title + description and right `role="switch"` toggles; "Conversation Workspace" offers "Preferred sandbox" dropdown defaulting to "Chosen by agent" with Docker or native sandbox options (noting it does not override a session's pinned environment and still switches when required by a task); "Custom Rules" is a vertically resizable textarea with "N / 4000" counter at bottom right. Footer "Save" is the page's sole solid button, disabled when clean or saving; signed-out visitors see only a notice. Styles live in `web/app/assistant-settings.css`, scoped inside `#assistantView` and referencing `--hui-*` tokens only.

Send behavior is saved per user as `steerOnSend`, and preferred sandbox as `workspaceDriver`; saving notifies open workbench tabs to refresh immediately. Send immediately reuses the queued message's "Steer" action; messages sent during a steer transition queue first, and failed steer requests preserve the message. Manual "Steer" remains available in Queue mode.

Without `@ LOOP` or naming a LOOP, choosing to hand work to a LOOP is a suggestion from the AI Assistant. Under Ask approval, the user confirms on a card; under Assisted, independent review decides, also producing a suggestion card if not approved; under Full access, it starts directly. Roles always dispatch directly without cards. `timing=start` suggestions time out after 3 minutes without action, returning the task to the AI Assistant server-side without requiring the browser to remain open. Decisions submit via `POST /api/assistant/sessions/{id}/proposals`. Toggles and custom rules are stored per user in `assistant_preferences` (created by AutoMigrate) via `GET` / `PUT /api/assistant/preferences`.

## Role Definition Modal

Creating and editing roles share `#agentModal` (`web/index.html`, panels in `web/app/flows.js`, `web/app/agents.js`), with styles in the `#agentModal` section of `web/product-v4.css`.

| Area | Convention |
| --- | --- |
| Dimensions | Edit mode scales with viewport: width 72% of viewport (min 880px, max 1320px), height 84% of viewport (min 640px, max 1000px), never exceeding 94% / 92% of viewport; modal size and position stay fixed across tab switches; overflowing body scrolls inside `.as-main`, while the Task tab prompt textarea fills remaining height; fullscreen at <=720px |
| Header | Title + one muted metadata line "CLI · Model ('Default' when unset) · Version · Version history" written by `renderAgentSummary()` into `#agentRuntimeMeta`; no status pills |
| Tabs | Identity / Task / Artifacts & Gates / Skills & Tools; counts hidden when 0 |
| Identity | Name and read-only ID on one line (on create, ID sits below Name and can be "Edited"); Responsibility is a single-line input up to 160 chars with counter; CLI, Model, and Reasoning effort group under "Runtime" with three matching 36px thin-bordered triggers with chevrons. Creating a role or switching CLI selects the first concrete model, or prompts to pick/enter a model ID when catalog is empty. Model and effort menus expand inside the scrolling body, choosing up/down direction based on remaining trigger space and capping max height to that space; trigger tooltips are suppressed while menus are open and on untruncated labels |
| Task | Single role prompt textarea; runtime variable buttons form a toolbar attached to the top of the textarea and insert at cursor; one muted line below lists auto-attached runtime context (role name, artifact count, gate count, retry count), updating live as other tabs change |
| Toggles | Shared, auto-retry, human intervention, platform MCP, and knowledge base all use `.as-switch-row`: left title + description, right `role="switch"` toggle; no bordered checkbox cards |
| Helper Copy | Tabs omit intro sentences at the top; explanations live in muted subtitles under field or section headings |

## LOOP Template Cards

Flow Blueprints (`#sopsView`, desktop 2-column grid pairing a `236px` sticky overview & default-workflow rail on the left with the scope tabs, filter toolbar, Grid/List `#sopViewToggle` switcher, and catalog on the right) render project, shared, and generic templates using `web/app/sop-catalog.css` and `web/app/sops-harness.css`. Project cards include a mini step pipeline preview (`.sop-step-preview`) and compact list mode (`#sopCatalog.is-list`). The Flow Designer (`#flowView`) uses docked top/bottom toolbars, 2-column palette tiles (collapsing cleanly into a single hairline-separated icon strip), unclipped circular node ports, dotted failure-loop paths with dynamically sized `"Send back on failure"` pill badges, and stealth dart arrowheads.

| Area | Convention |
| --- | --- |
| Card | `--hui-surface` fill, thin border, 8px crisp radius, flat elevation; responsive `minmax(330px, 1fr)` grid (`is-list` stacks full-width horizontal rows) |
| Header | Left health Status Badge + 12px muted summary (success rate or note), right publish status badge; generic templates show "Generic" on left and version on right |
| Body | 28px gray `workflow` icon tile (soft lavender for generic) + 16px/600 single-line title; 13px description clamped to 3 lines; KPI area `--hui-soft` fill with 4 monospace columns (failures red when non-zero). Generic template runtime dependencies use success / warn badges |
| Footer | Below thin divider: metadata (owner · version · last run; shared cards prefix "From <project>", generic cards prefix "Platform"), sole primary action (28px soft lavender), and "..." |

Each card has only one primary action, with remaining actions inside the "..." menu:

| Card | Primary Action | Menu |
| --- | --- | --- |
| Project LOOP | "Open" (`data-open-sop`, opens designer) | Share with other projects / Unshare (`toggleShare`), red "Delete" (`deleteWorkflow`) |
| Shared LOOP | "Copy to this project" (`cloneWorkflow`) | None; "..." not rendered |
| Generic Template | "Copy to this project" (`openGenericTemplateModal`); "View project copy" if already copied | "Run directly" (`openRunModal`); platform admins also get "Edit template" (`openGenericTemplateEditor`) |

Clicking the card (`tabindex=0`, `role=button`) or pressing Enter / Space opens the designer for project/shared LOOPs, or the copy preflight modal for generic templates. The "..." menu is a singleton popover mounted to `<body>` (`issue-action-popover sop-action-popover`) reusing the Requirements popover spec; opening closes any Requirements menu, focuses the first item, arrow keys / Home / End navigate, Escape or Tab closes and returns focus to "...", and outside clicks, scroll, or window resize dismiss it; trigger syncs `aria-expanded`.

Health badges map by `metricHealth().label` (`sopHealthTone()`):

| Status | Tone | Glyph |
| --- | --- | --- |
| Running | info | Breathing dot |
| Pending approval | warn | `user-hold` |
| Closed-loop | success | `check` |
| Blocked / Open | error | `alert` |
| Never run | neutral | `circle` |

Publish status: Published success `check`, Draft neutral `edit`, Archived neutral `circle`, Generic accent `layers`.

Motion is controlled by `sopCatalogMotion`:

- Entrance: newly appearing cards float up 22px, scale from .97, and unblur from 3px over a .55s spring curve, staggered 30ms per card up to 300ms max delay.
- Reorder: when switching scope, health filter, or sort, remaining cards smoothly FLIP from old to new positions (.58s `--hui-ease-flow`); removed cards convert to absolutely positioned exiting nodes, fade out over ~.18s, and unmount with `inert` and `aria-hidden`.
- No replay on refresh: display context = view activation count + project + scope + health filter + sort. Content refreshes like `refreshWorkflowMetrics` replace content only when context is unchanged; refreshes mid-entrance continue with negative delay instead of restarting. Returning to `#sopsView` from another page resets and replays once. Refresh preserves keyboard focus on cards or buttons and re-anchors open menus to the new "...".
- Hover deepens shadow only (purple tint `0 12px 28px -16px`) with strong border, explicitly overriding `translateY` from product-v3 / v4 / sops.css; keyboard focus shows accent border + 3px soft lavender ring. Primary actions and "..." carry `data-hover-ink-control` driven by `hover-ink.js`.
- Under reduced motion, the controller skips entrance, FLIP, and exiting nodes while CSS disables card animations, transitions, and breathing dots.

## Implementation Locations

| Location | Responsibility |
| --- | --- |
| `web/app.js`, `web/app/navigation.css` | Native shell, unified settings entry, nav width and collapse |
| `web/app/sidebar-mode-motion.js` | Transition between workbench and settings modes |
| `chatbot/src/navigation*.css`, `SidebarPreview.jsx` | Session sidebar, groups, tree lines, and drawer transitions |
| `HomeLogo.jsx`, `HomeWelcome.jsx`, `home-*.css` | Transparent brand mark, title light sweep, and subtitle |
| `HarnessIcon.jsx`, `harness-icons.css` | React icon definitions and internal motion |
| `ModelPicker.jsx`, `ModelProviderIcon.jsx` | Model menu, brand icons, and internal sheen |
| `MentionPicker.jsx`, `mention-context.css` | `@` mention search, selection, and expand/collapse |
| `ArtifactPanel.jsx`, `useArtifactPanelLayout.js`, `artifact-*.css` | Artifact list, preview, and responsive drawer |
| `usePanelPresence.js` | Mount, exit, and rapid-reverse handling for bidirectional motion |
| `useLocalConversations.js`, `session-status.js`, `session-unread.js` | Local session isolation, true reply status, and unread badge display |
| `web/app/hover-ink.*`, `web/app/sliding-tabs.*` | Shared hover and tab behavior across both frontends |
| `web/app/harness-ui.css` | Sole design system: `--hui-*` tokens, buttons, Status Badge, panels, inputs, Selector & menus, Settings legacy token mapping, and 1200px container |
| `web/app/issues-list.css` | Action columns, board, and responsive styles unique to Requirements list |
| `web/app/approvals.js`, `web/app/approvals-harness.css` | Needs review card shell (`approvalCardHTML`), status badges, ... menu interactions, and Harness styles |
| `web/app/hui-select.js` | Harness Selector (in-place and trigger modes), shared `HuiPopover` (mutex & positioning), and `HuiAuto` (auto-enhance & removal cleanup) |
| `web/app/business-domains.js`, `web/app/business-harness.css` | Business Domains report template (`businessReportHTML`), chart options (`businessDeliveryOption`, etc.), `biz-` chart lifecycle, static SVG export, and Harness styles |
| `web/knowledge.js`, `web/knowledge.css` | Knowledge Center overview metrics (`kbMetricsHTML`), four-tab panels and row templates (`kbPanel`, `kbRow`, `kbBadge`), shared right drawer |
| `web/evolution.js`, `web/evolution.css`, `web/app/evolution-{review,story,home}.*`, `web/app/evolution-simple.js`, `internal/httpapi/evolution*.go` | RSI Workbench asset-grouped list; single-page details showing issue / instruction excerpt, matched-input result comparison, and full historical validation. Optional review metadata generated by improver and verified against source snippets, falling back to real diff for older proposals; small JSON artifacts guarded by identity, size, timeout, and stale-response checks. Full text and evidence expand on demand; canary and publish unlock after version check, reusing real APIs for versions, rollbacks, and follow-up queue |
| `web/app/runs.js`, `web/product-v4.css` (runs list section) | Runs list panel, tab counts, status badges, and row template |
| `web/app.js` (view switching), `web/product-v4.css` (`.page-context`) | Toggles `body.view-has-heading` based on whether view provides its own header to hide duplicate topbar titles |
| `web/app/assistant-settings.js`, `web/app/assistant-settings.css` | AI Assistant settings toggles, custom rules, and save |
| `web/app/bots.js`, `web/bots.css` | Bot Management panel header (tabs / breadcrumb), list rows, status badges, onboarding editor, and records |
| `web/app/hui-controls.css` | Selector panels, checkbox / radio / switch, confirm dialogs, date popover, upload dropzone, and Tooltip styles |
| `web/app/hui-date.js`, `hui-upload.js`, `hui-tooltip.js` | Date popover, upload dropzone, `title`-takeover Tooltip |
| `web/app.js` (`afOpenDialog`, `afConfirm`, `afPrompt`, `afAlert`) | Confirm dialog queueing, focus management, and template |
| `chatbot/src/HarnessSelect.jsx`, `harness-select-model.js`, `harness-controls.css` | Workbench React select component, testable option/keyboard/positioning logic, and styles |
| `web/app/sops.js`, `web/app/sop-catalog.css` | LOOP template card templates (`projectSOPCard`, `sharedSOPCard`, `genericSOPCard`), badge mapping, "..." menu popover, `sopCatalogMotion` entrance / FLIP / exit motion |
| `web/app/observability-*.css`, `web/sync.css`, `web/access.css`, `web/platform.css`, `web/bots.css`, `web/app/evolution-home.css`, `web/app/mcp.css`, `web/app/knowledge.css`, `web/app/project-credentials.css` | Orqestra Studio architectural telemetry & console styling: Usage (`#observabilityView`) Bento hero strip, docked 3px-cobalt filter rail, semantic top-accent cards, uppercase monospace ledger headers, and left-rail hover indicators across Console views |
| `chatbot/src/App.jsx` | Workbench Home streamlines the welcome & prompt surface by omitting the three onboarding starter cards (`home-starters`) |

## Verification & Delivery

Run the checks corresponding to your changes after editing:

```bash
npm --prefix chatbot test
npm --prefix chatbot run build
GOCACHE=/tmp/agentflow-gocache go test ./web -run 'TestAppBundleFilesAreEmbeddedAndListed|TestAppJSParses' -count=1
# Form controls, dialogs, tooltips (node fake DOM: web/hui_*_test.js + web/hui_fake_dom.js)
GOCACHE=/tmp/agentflow-gocache go test ./web -run 'Hui|NoNativeDialogs' -count=1
```

The server embeds frontend assets, so build `chatbot/` before compiling the server at release time; the full build entry point is `make build`. Updating source files without rebuilding embedded assets will not update the running pages.

Browser acceptance covers desktop and narrow viewports, light and dark themes, reduced motion, rapid expand/collapse, keyboard and outside clicks, popover positioning under soft keyboards, and layout stability during animations. Acceptance tests involving sends and platform writes must use intercepted or isolated environments to inspect real request parameters and permissions rather than masking functional issues with faked state.

Commit source code, asset attributions, and licenses; exclude `web/native-chat/` build outputs, `node_modules/`, `state/`, run logs, credentials, and reference videos.
