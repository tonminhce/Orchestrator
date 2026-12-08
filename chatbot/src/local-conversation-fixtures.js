const conversations = [
  {
    id: "home",
    title: "Polish the workspace home layout",
    steps: ["Map out workspace hierarchy", "Standardize sidebar widths", "Complete interaction checks"],
    messages: [
      ["user", "Model the home page after Grasp while keeping the existing business features, and tidy up the sidebar and button interactions together."],
      ["assistant", "I'll split the workspace into primary navigation, conversation list, and content area. The icon rail stays at 56px and the session sidebar uses 304px with a white background, subtle gray active states, and fine borders.\n\nFeatures preserved: project and model pickers, file references, session search, archiving, and renaming. Icons play their own motion while the buttons themselves remain stationary."],
      ["user", "Group settings and execution machines together so they don't take up two separate entries."],
      ["assistant", "The entry points are now merged into Settings, opening Personal settings by default while keeping Execution machines accessible from the settings list. Clicking the gear icon again returns to the home view, and the button next to the title collapses the settings navigation.\n\n**Done**: sidebar dimensions, merged entry points, borders, and hover colors.\n\n**To confirm**: truncation for long conversation titles and reading space when expanding the sidebar on narrow screens. Once confirmed, this home layout pass is ready to wrap up."],
    ],
  },
  {
    id: "release",
    title: "Organize this week's release checklist and acceptance items",
    steps: ["Summarize this week's changes", "Verify owners and acceptance status", "List release blockers"],
    messages: [
      ["user", "Help me organize what's shipping this week, grouped by owner and acceptance status."],
      ["assistant", "This week's release scope is split into three items:\n\n| Item | Owner | Acceptance Status |\n| --- | --- | --- |\n| Login state restoration | Lin Yue | Passed on desktop; mobile regression pending |\n| Task completion notifications | Chen Mo | Default toggle pending confirmation |\n| Project list search | Zhou Ning | Passed for normal and empty-result flows |\n\nWe can draft the release notes now, while the release window waits on confirmation for the first two items."],
      ["user", "Pull out the blockers separately and suggest an order to tackle them."],
      ["assistant", "There are currently two release blockers:\n\n1. **Mobile login restoration**: Lin Yue needs to finish regression results for page refresh and reopening in Safari.\n2. **Default notification options**: Chen Mo needs to confirm which notifications are enabled by default for new users to avoid duplicate alerts after launch.\n\nSuggested order: finish mobile regression first, confirm notification copy and defaults next, then run the final release check. Project search has already passed and can go straight into the release checklist without waiting."],
    ],
  },
  {
    id: "flow",
    title: "Design a collaboration workflow from requirements to testing",
    steps: ["Define stage inputs and outputs", "Add human confirmation gates", "Document test rework paths"],
    messages: [
      ["user", "I want to connect requirement analysis, development, and testing—help me design a collaboration flow first."],
      ["assistant", "Each stage works best when it advances one clear outcome:\n\n- **Requirement clarification**: goals, scope, and acceptance criteria.\n- **Design review**: implementation plan, impact area, and key risks.\n- **Implementation**: code changes and self-test notes.\n- **Testing & acceptance**: regression results and remaining issues.\n\nWhen tests fail, route back to development so unresolved issues don't slip into delivery."],
      ["user", "Add a human confirmation step before development, and allow failed tests to loop back."],
      ["assistant", "Human confirmation sits right after design review. Here is the flow diagram:\n\n```mermaid filename=requirement-workflow.mmd\nflowchart TD\n  A[Requirement Clarification] --> B[Design Review]\n  B --> C{Human Confirmation}\n  C -->|Approved| D[Implementation]\n  C -->|More Info Needed| A\n  D --> E[Testing & Acceptance]\n  E -->|Failed| D\n  E -->|Passed| F[Delivery & Archive]\n```\n\nEach rework loop records the reason and items to fix while preserving prior approvals. The flow is now complete—next we need to confirm who owns the human confirmation gate and final test sign-off."],
    ],
  },
  {
    id: "mobile",
    title: "Review mobile layout and interaction ergonomics",
    steps: ["Inspect narrow-screen space allocation", "Check composer overlap issues", "List mobile acceptance checks"],
    messages: [
      ["user", "Check what still needs polish on mobile, especially the sidebar and message input box."],
      ["assistant", "Three priorities on narrow screens:\n\n1. Overlay the content area when the sidebar opens, and restore full reading width when collapsed.\n2. Keep long titles to a single line while keeping the More menu clickable.\n3. Let the input box grow with content while preserving the model picker and send button positions.\n\nThis pass covers the common 390px and 430px viewport widths first."],
      ["user", "Fix the sidebar taking too much space first, then check keyboard pop-up behavior."],
      ["assistant", "The sidebar now opens as an overlay and reserves zero column width when closed; the settings panel uses the same expand/collapse pattern.\n\n**Progress**: navigation widths and long-title handling are in place.\n\n**Next**: verify on a phone whether the input remains visible when the keyboard opens, whether the send button gets covered, and whether focus returns to the composer when closing the sidebar. Desktop keeps the multi-column workspace layout."],
    ],
  },
  {
    id: "search",
    title: "Add search and filtering to the project list",
    messages: [
      ["user", "We have more and more projects now—add a search box to the list and a filter for projects I've joined."],
      ["assistant", "Search matches against project name and summary, and the filter switches between All projects and Joined projects. Both work together, keeping the search query intact when toggling the filter.\n\nWhen nothing matches, the empty state displays the active filter and a Clear search action; when no projects exist at all, the New project button remains available."],
      ["user", "Handle extra spaces and letter casing too, and don't jump back to another page when switching filters."],
      ["assistant", "Leading/trailing whitespace and case differences are now normalized in matching. Searching and filtering only update the current list while keeping scroll and page state stable.\n\nChecks covered localized names, mixed-case English, whitespace-only input, empty results, and combined filters. Everything behaves as expected, and project details, creation, and member management remain intact."],
    ],
  },
  {
    id: "settings",
    title: "Merge personal settings and workspace settings",
    messages: [
      ["user", "Keeping personal settings and workspace settings separate feels confusing—merge them into one Settings entry."],
      ["assistant", "Settings can serve as the single entry point, defaulting to Personal settings and grouping everything by scope:\n\n- Personal settings and workspace appearance\n- Project settings and Bot management\n- LOOPs, roles, and capability assets\n- Execution machines and runtime environments\n\nExisting forms keep their current save behavior; navigation simply organizes the entry points."],
      ["user", "Open Personal settings by default when entering Settings, and click the gear icon again to return home."],
      ["assistant", "Updated to match that interaction: the first click on the gear opens Personal settings, and clicking it again while inside Settings returns home. The button beside the title collapses only the settings nav while keeping the current settings page open.\n\nVerified across Personal settings, Project settings, and Execution machines—clicking the global gear always returns home, and the session sidebar preserves its own open/collapsed state."],
    ],
  },
  {
    id: "icons",
    title: "Make icon motion feel more natural",
    messages: [
      ["user", "Don't make buttons jump up and down on hover—just let the icons animate inside."],
      ["assistant", "I'll remove translation and scaling on the button container itself and keep stroke animations inside the icon. Hover feedback comes from a soft gray fill and subtle ripple, while active states use a steadier neutral gray.\n\nKeyboard focus shows matching feedback, and transitions shorten when the system prefers reduced motion."],
      ["user", "Keep the New chat button flat too, and unify the settings and navigation icons."],
      ["assistant", "Removed the floating shadow on New chat, and unified navigation and settings entries on the same neutral palette. Icons play their internal motion while button bounds and label positions stay locked.\n\nChecked mouse hover, keyboard focus, touch tap, and disabled states—repeated pointer enter/leave causes zero layout jitter. Ready for sign-off."],
    ],
  },
  {
    id: "review",
    title: "Triage open items from code review",
    messages: [
      ["user", "Organize the review comments—tackle functional issues first and leave styling tweaks for later."],
      ["assistant", "Review comments are grouped into three buckets:\n\n| Priority | Issue | Resolution |\n| --- | --- | --- |\n| High | Switching projects keeps stale filter state | Reset list state on project switch |\n| Medium | Empty-result view lacks a quick reset action | Add a Clear filters button |\n| Low | Inconsistent list item spacing | Standardize line height and padding |\n\nThe first two affect core usability, so let's fix and verify those first."],
      ["user", "Once the first two are done, check that user selections aren't getting wiped out."],
      ["assistant", "The first two items are fixed and verified:\n\n- Switching projects clears inapplicable filters so stale project data never lingers.\n- The empty-result view has a one-click reset to return to the full list.\n- Selected models and workspace appearance preferences are preserved across list refreshes.\n\nThe remaining spacing tweaks are tracked separately for the next UI polish pass."],
    ],
  },
  {
    id: "docs",
    title: "Complete onboarding docs for new teammates",
    messages: [
      ["user", "New teammates aren't sure where to start—write a project onboarding guide."],
      ["assistant", "The guide walks through completing a first collaboration end-to-end: joining a project, checking personal settings, picking a model, starting a chat, reviewing artifacts, and confirming delivery.\n\nLocal dev setup stays in a separate environment section so the first screen isn't overloaded with config details. Permissions troubleshooting notes who to contact on the project."],
      ["user", "Spell out the shortest path and add an FAQ section."],
      ["assistant", "Here is the onboarding guide:\n\n```markdown filename=project-onboarding-guide.md\n# Project Onboarding Guide\n\n## Your First Collaboration\n1. Find your team project in the project list and confirm you are a member.\n2. Open Settings and verify your model credentials under Personal settings.\n3. Return to the workspace and select your project and model.\n4. Start a new chat describing your goal, constraints, and acceptance criteria.\n5. Inspect docs and diagrams in the artifact panel to confirm next steps.\n\n## FAQ\n- Project not visible: ask the project owner to check member permissions.\n- Cannot send messages: verify your model credentials and network connection.\n- Unsure how to frame a request: start with the problem to solve, then add usage context.\n\n## Pre-Delivery Checklist\n- Are all acceptance criteria covered?\n- Does every open item have an owner?\n- Can every artifact be traced back to the conversation?\n```\n\nShortest path and FAQ are ready for new teammates to walk through, and we can refine them based on real friction points."],
    ],
  },
  {
    id: "runners",
    title: "Check execution machine connectivity",
    messages: [
      ["user", "Execution machines occasionally show as offline—put together a troubleshooting order."],
      ["assistant", "Check in four layers—heartbeat, network, credentials, and version:\n\n1. Inspect the latest heartbeat timestamp to tell brief jitter apart from sustained downtime.\n2. Verify on the machine that the runner process is up and network reachability is healthy.\n3. Check whether the connection token has expired or been revoked.\n4. Compare the runner client version against the console requirement.\n\nRecord any active run before reconnecting so context isn't lost."],
      ["user", "Clarify the difference between offline and busy as well so on-call can judge quickly."],
      ["assistant", "Added status definitions:\n\n- **Online (Idle)**: heartbeat healthy and ready to accept new tasks.\n- **Online (Busy)**: heartbeat healthy and currently running an active task.\n- **Offline**: heartbeat past threshold; inspect the process and connectivity.\n\nBoth troubleshooting order and status definitions are ready. On-call should inspect active tasks on busy machines first and investigate processes on persistently offline ones rather than interrupting live work."],
    ],
  },
  {
    id: "notify",
    title: "Refine task completion notifications",
    messages: [
      ["user", "Too many notifications fire after tasks finish—separate successes, failures, and items needing my confirmation."],
      ["assistant", "Tier notifications by whether action is required:\n\n- Normal completion: roll up in the workspace without repeated pop-up alerts.\n- Execution failure: preserve the failure reason and a retry entry point.\n- Awaiting confirmation: highlight what needs approval and the next step.\n\nCollapse status updates for the same task instead of treating intermediate updates as separate notifications."],
      ["user", "Items awaiting confirmation must stay findable even after being marked read."],
      ["assistant", "Updated the notification rules: marking an item read only updates its read state and never dismisses pending confirmations; it only clears from the to-do list once confirmed, while remaining visible in history.\n\nVerified across normal completion, consecutive failures, duplicate events, and reopening after reading. Alert noise drops while failure recovery and human confirmation remain intact."],
    ],
  },
  {
    id: "summary",
    title: "Compile delivery notes for this iteration",
    messages: [
      ["user", "Write up this pass as delivery notes covering what changed and what remains open."],
      ["assistant", "I'll archive this iteration under navigation, interaction, and collaboration capabilities, keeping both verification results and follow-up owners so the next sprint can pick right up.\n\nI'll also highlight that existing features stay reachable after merging entries and that collapsing the sidebar preserves the active chat or settings view."],
      ["user", "Add verification results and follow-up owners, and keep it concise."],
      ["assistant", "Delivery notes compiled:\n\n```markdown filename=iteration-delivery-notes.md\n# Iteration Delivery Notes\n\n## Completed\n- Unified widths, borders, and active colors across workspace and settings navigation.\n- Merged Personal settings, workspace management, and Execution machines.\n- Refined icon motion and button transitions while keeping control bounds steady.\n- Completed session search, archive, and artifact inspection flows.\n\n## Verification\n- Key desktop and mobile navigation paths passed.\n- Collapsing and expanding settings preserves the current page.\n- Conversation content, model choice, and project context remain consistent.\n\n## Follow-ups\n- Lin Yue: capture mobile keyboard pop-up behavior notes.\n- Chen Mo: gather first-time user feedback and finalize helper copy.\n```\n\nCompleted work and follow-up owners are clearly separated for handoff."],
    ],
  },
];

export function createLocalConversations(user, model) {
  const now = Date.now();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const elapsedToday = now - today.getTime();
  const userId = user?.id ?? 0;
  const authorName = user?.chineseName || user?.loginName || "Me";
  return conversations.map((fixture, index) => {
    const updated = index < 6
      ? today.getTime() + elapsedToday * (12 - index) / 12
      : yesterday.getTime() + (today.getTime() - yesterday.getTime()) * (18 - index) / 24;
    const gap = index < 6 ? Math.min(90_000, elapsedToday / 48) : 90_000;
    const created = updated - (fixture.messages.length - 1) * gap;
    return {
      id: `local-preview-${fixture.id}`,
      local: true,
      title: fixture.title,
      userId,
      projectId: "",
      model: model || "",
      archived: false,
      readOnly: false,
      participants: [{ id: userId, name: authorName }],
      generationStatus: "completed",
      createdAt: new Date(created).toISOString(),
      updatedAt: new Date(updated).toISOString(),
      messages: fixture.messages.map(([role, content], messageIndex) => ({
        role,
        content,
        createdAt: new Date(created + messageIndex * gap).toISOString(),
        ...(role === "user" ? { authorId: userId, authorName } : {}),
        ...(role === "assistant" && messageIndex === 1 && fixture.steps ? {
          activity: fixture.steps.map((text, stepIndex) => ({
            kind: "status",
            text,
            at: new Date(created + gap * (0.2 + stepIndex * 0.2)).toISOString(),
          })),
        } : {}),
      })),
    };
  });
}
