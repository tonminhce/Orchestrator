import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useChat } from "./useChat";
import NativeApprovalPanel from "./NativeApprovalPanel";
import { useNativeApprovals } from "./useNativeApprovals";
import { AgentBrowserLinks } from "./agent-browser-links.js";
import ActivityTrace, { ReplyTimeline } from "./ActivityTrace";
import MessageInfo from "./MessageInfo";
import MessageHistory from "./MessageHistory";
import GenerationDiagnostics from "./GenerationDiagnostics";
import { fullTime, messageSentAt, messageTimeLabel } from "./message-info.js";
import {
  activityForReply,
  finalReply,
  generationStored,
  hasTextSegments,
  streamingAnswerOpen,
} from "./activity";
import {
  api,
  write,
  attachmentURL,
  attachmentThumbnailURL,
  parseReply,
  collectArtifacts,
  messageOffset,
  visibleText,
  elapsedSeconds,
  formatElapsed,
  formatFileSize,
  confirmationCaption,
  isProposalTimeout,
  canChatInProject,
  projectPickerOptions,
} from "./api";
import {
  RichContent,
  CopyButton,
  Attachment,
  ArtifactPreview,
  ImageLightbox,
} from "./RichContent";
import KnowledgeSources from "./KnowledgeSources";
import {
  buildKnowledgeSummary,
  formatTextForCopy,
} from "./knowledge-citations.js";
import { DraftCard } from "./SidePanel";
import ArtifactPanel from "./ArtifactPanel";
import { useWorkspaceChanges } from "./useWorkspaceChanges";
import { localId } from "./local-id.js";
import RunAlerts from "./RunAlerts";
import { runProblems, useConversationRuns } from "./runs.js";
import { isWorkflowDocument, reconcileOperation, visibleSidebarArtifact } from "./platform.js";
import { isGeneratedArtifact, shouldRevealArtifactPanel } from "./artifact-autoreveal.js";
import { IconButton, Dialog, Menu, SelectMenu, CredentialAction } from "./ui";
import { CLIInstallAction, displayCLIInstallNotice, isCLIInstallNotice } from "./cli-install.jsx";
import { credentialFieldForEngine, openCredentialSettings } from "./credentials";
import { groupSessionHistory, scheduledSession, sessionProjectName } from "./session-history.js";
import { runSessionState, sessionName, sessionReplyStatus, sessionTooltip, sidebarReplyStatus } from "./session-status.js";
import { displayCopy, displayProjectName, uiText } from "./display-copy.js";
import { unreadReply, useReadReplies } from "./session-unread.js";
import ReferenceInput from "./ReferenceInput";
import Participants, { Avatar, authorFor } from "./Participants";
import IssueContext from "./IssueContext";
import { insertMention } from "./mentions.js";
import { elementTitle } from "./element-context.js";
import HarnessIcon from "./HarnessIcon";
import QueuedMessages from "./QueuedMessages";
import "./message-queue.css";
import ConversationStatusIcon from "./ConversationStatusIcon";
import { SidebarSection } from "./SidebarPreview";
import SlidingTabs from "./SlidingTabs";
import {
  splitSidebarSections,
  groupScheduledSessionsByTask,
  summarizeSidebarTabBadges,
  PROJECT_PREVIEW_LIMIT,
  SCHEDULED_TASK_PREVIEW_LIMIT,
  previewSessions,
} from "./session-sections.js";
import { useLocalConversations } from "./useLocalConversations.js";
import SessionContextMenu from "./SessionContextMenu";
import { usePanelPresence } from "./usePanelPresence";
import HomeWelcome from "./HomeWelcome";
import ModelPicker from "./ModelPicker";
import ModelProviderIcon, { hasProviderLogo } from "./ModelProviderIcon";
import PermissionPicker, { normalizeApprovalMode } from "./PermissionPicker";
import { useComposerOptions } from "./composer-preferences.js";
import { EXECUTORS, conversationEngine, engineBrand } from "./engines.js";
import { effortOptions } from "./effort.js";
import QuickAccessWizard from "./QuickAccessWizard";
import HarnessSelect from "./HarnessSelect";
import "../../web/app/knowledge-refs.js";
import "../../web/app/knowledge-refs.css";
import SandboxPicker from "./SandboxPicker";
import ExecutionMachinePicker from "./ExecutionMachinePicker";
import { shouldRevealTitle, titleRevealTiming } from "./title-reveal.js";
import {
  THEME_KEY,
  readThemePreference,
  resolveTheme,
  writeThemePreference,
} from "./theme.js";

const THEME_OPTIONS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System default" },
];
const environmentVisibilityKey = "agentflow.native-chat.environmentVisibility.v1";
const sessionApprovalScope = ({ id, projectId }) => `approval.session:${JSON.stringify([id, projectId || ""])}`;
const draftApprovalScope = (slot, projectId) =>
  slot.startsWith("issue:") ? `approval.${JSON.stringify([slot, projectId])}` : `approval.${slot}`;
const maxMessageAttachments = 8;
const incompleteDownload = /\.(?:crdownload|part|partial|download)$/i;
const workflowDraftRequest = "Save the confirmed process as a LOOP draft for this project and let me review it.";
const draftSnapshot = ({ text, attachments, references }) => JSON.stringify({ text, attachments, references });
const sidebarWidthKey = "agentflow.sidebarWidth";
const sidebarLayoutKey = "agentflow.sidebarLayoutVersion";
const sidebarLayoutVersion = "grasp-reference-v3";
function unreadLabel(count) {
  return `${count} unread`;
}
function showMoreConversations(count) {
  return `Show ${count} more`;
}
function sidebarViewport() {
  try {
    // The workbench and settings share the host's desktop breakpoint.
    window.parent.matchMedia("(min-width:1001px)");
    return window.parent;
  } catch {
    return window;
  }
}
function readSidebarWidth() {
  // Also migrate standalone workbench loads, before the first React render.
  if (localStorage.getItem(sidebarLayoutKey) !== sidebarLayoutVersion) {
    localStorage.removeItem(sidebarWidthKey);
    localStorage.setItem(sidebarLayoutKey, sidebarLayoutVersion);
  }
  const saved = Number(localStorage.getItem(sidebarWidthKey));
  return sidebarViewport().matchMedia("(min-width:1001px)").matches && saved
    ? Math.round(Math.min(420, Math.max(220, saved)))
    : 304;
}
function useTitleReveal(sessionId, title, revealId) {
  const lastRevealedId = useRef(null);
  const [reveal, setReveal] = useState(null);
  // A layout effect swaps in the per-character spans before the first paint,
  // so the new title never flashes as plain text first.
  useLayoutEffect(() => {
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const play = shouldRevealTitle({
      sessionId,
      revealId,
      lastRevealedId: lastRevealedId.current,
      reducedMotion,
    });
    // Leaving for the home page means the next arrival is a fresh opening.
    lastRevealedId.current = sessionId || null;
    if (!play) return;
    const timing = titleRevealTiming(title);
    setReveal({ id: sessionId, title, timing });
    const timer = setTimeout(() => setReveal(null), timing.total + 30);
    return () => {
      clearTimeout(timer);
      setReveal(null);
    };
  }, [sessionId, title, revealId]);
  return reveal && reveal.id === sessionId && reveal.title === title
    ? reveal.timing
    : null;
}

const homeStarters = [
  {
    id: "quick-access",
    icon: "sparkles",
    tone: "blue",
    title: "Quick project setup",
    description: "When you first hand work off, set up the project, repository and model, and pick a default LOOP.",
    action: "Create or connect a project",
  },
  {
    id: "environment",
    icon: "terminal",
    tone: "violet",
    title: "Check the runtime",
    description: "Before running code, check the agent's runner, image and sandbox.",
    action: "Fill in an environment check",
    prompt:
      "Check this project's runner, image, environment script, and sandbox, list any missing configuration, and tell me where to add it.\nRepository and commands I want to run:",
  },
  {
    id: "sop",
    icon: "workflow",
    tone: "green",
    title: "Choose a delivery LOOP",
    description: "Assign roles, approvals and deliverables for product, launch or engineering work.",
    action: "Fill in a LOOP question",
    prompt:
      "For this project, help me choose from the built-in product, frontend, and backend delivery workflows. List the role for each step and how to dispatch and review it.\nMy requirement and acceptance criteria:",
  },
];

const readJSON = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
function MessageTime({ messages, index }) {
  const date = messageSentAt(messages, index);
  if (!date) return null;
  return (
    <time
      className="message-time"
      dateTime={date.toISOString()}
      title={fullTime(date)}
    >
      {messageTimeLabel(date)}
    </time>
  );
}
function copiedReply(message, generation, live) {
  const steps = activityForReply(message, generation, live);
  const text = parseReply(message).message;
  const reply = hasTextSegments(steps) ? finalReply(text, steps) : text;
  if (message?.knowledgeReads?.length > 0) {
    const narrationTexts = steps
      .filter((s) => s.kind === "text" && s.text)
      .map((s) => s.text);
    return formatTextForCopy(reply, message.knowledgeReads, [
      ...narrationTexts,
      reply,
    ]);
  }
  return reply;
}
function ReplyHeading({ message, steps, deferredActivity, outcome }) {
  return (
    <div className="reply-heading">
      <ActivityTrace
        steps={steps}
        startedAt={message.startedAt}
        finishedAt={message.createdAt}
        interrupted={!!message.unfinished}
        deferredActivity={deferredActivity}
        outcome={outcome}
      />
    </div>
  );
}
function AssistantTurn({ message, steps, deferredActivity, assets, projectId, sessionId, local, readOnly, onCLIInstall }) {
  const reply = parseReply(message);
  const outcome = message.failure || message.unfinished === "The AI assistant failed to generate a reply. Try again later." ? "failed"
    : message.unfinished === "Generation stopped" ? "cancelled"
    : message.unfinished ? "interrupted"
    : reply.stopped ? "cancelled"
    : message.generationId && !local ? "completed" : "";
  const answer = hasTextSegments(steps)
    ? finalReply(reply.message, steps)
    : message;
  const answerText = typeof answer === "string" ? answer : visibleText(answer);
  const hasReads =
    Array.isArray(message.knowledgeReads) && message.knowledgeReads.length > 0;
  const knowledgeSummary = useMemo(() => {
    if (!hasReads) return null;
    const narrationTexts = steps
      .filter((s) => s.kind === "text" && s.text)
      .map((s) => s.text);
    return buildKnowledgeSummary(message.knowledgeReads, [
      ...narrationTexts,
      answerText,
    ]);
  }, [hasReads, message.knowledgeReads, steps, answerText]);
  const [highlightedCite, setHighlightedCite] = useState(null);
  const sourcesRef = useRef(null);
  const highlightTimer = useRef(null);
  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);
  const handleCitationClick = useCallback((citeIndex) => {
    setHighlightedCite(citeIndex);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlightedCite(null), 2000);
  }, []);
  return (
    <>
      {hasTextSegments(steps) ? (
        <ReplyTimeline
          steps={steps}
          startedAt={message.startedAt}
          finishedAt={message.createdAt}
          deferredActivity={deferredActivity}
          interrupted={!!message.unfinished}
          outcome={outcome}
          knowledgeReads={message.knowledgeReads}
          knowledgeSummary={knowledgeSummary}
          onCitationClick={handleCitationClick}
        />
      ) : (
        <ReplyHeading message={message} steps={steps} deferredActivity={deferredActivity} outcome={outcome} />
      )}
      <div className="message-body">
        <RichContent
          message={answer}
          assets={assets}
          projectId={projectId}
          knowledgeReads={message.knowledgeReads}
          knowledgeSummary={knowledgeSummary}
          onCitationClick={handleCitationClick}
        />
      </div>
      <KnowledgeSources
        knowledgeReads={message.knowledgeReads}
        text={answerText}
        summary={knowledgeSummary}
        highlightedIndex={highlightedCite}
        containerRef={sourcesRef}
      />
      {message.failure && message.generationId && !local ? (
        <GenerationDiagnostics sessionId={sessionId} generationId={message.generationId} failure={message.failure} onCLIInstall={onCLIInstall} readOnly={readOnly} />
      ) : message.unfinished ? (
        <p className="reply-stopped">Reply unfinished · {displayCLIInstallNotice(message.unfinished)}</p>
      ) : reply.stopped ? (
        <p className="reply-stopped">Stopped. Everything above was written before stopping.</p>
      ) : null}
    </>
  );
}
function LiveMessage({ live, generation, finished = false, local = false, readOnly = false, hasKnowledgeRefs = false, approvals = [] }) {
  const steps = live.activity || [];
  const textual = hasTextSegments(steps);
  const outcome = finished ? generation?.status : "";
  // A streamed paragraph followed by tool calls stays in the process above;
  // only the paragraph still being written shows as the answer.
  const answer =
    live.draftMessage ||
    (textual
      ? finished || streamingAnswerOpen(steps)
        ? finalReply(live.answer, steps)
        : ""
      : live.answer);
  return (
    <div
      className={`message assistant ${finished ? "interrupted" : "live"}`}
      aria-live="polite"
    >
      {textual ? (
        <ReplyTimeline
          steps={steps}
          startedAt={generation?.startedAt}
          finishedAt={generation?.updatedAt}
          live={!finished}
          interrupted={finished}
          outcome={outcome}
          citationsEnabled={hasKnowledgeRefs}
          streaming={!finished}
          approvals={approvals}
        />
      ) : (
        <div className="reply-heading">
          <ActivityTrace
            steps={steps}
            startedAt={generation?.startedAt}
            finishedAt={generation?.updatedAt}
            live={!finished}
            interrupted={finished}
            outcome={outcome}
            citationProps={{
              citationsEnabled: hasKnowledgeRefs,
              streaming: !finished,
            }}
            approvals={approvals}
          />
        </div>
      )}
      {answer ? (
        <RichContent
          message={answer}
          citationsEnabled={hasKnowledgeRefs}
          streaming={!finished}
        />
      ) : null}
      {!finished && !local && !readOnly && generation?.id ? <GenerationDiagnostics sessionId={generation.sessionId} generationId={generation.id} compact /> : null}
      {finished ? (
        <p className="reply-stopped">
          {generation?.status === "failed" && generation?.error
            ? generation.error
            : "Stopped. Everything above was written before stopping."}
        </p>
      ) : null}
    </div>
  );
}

function readIssueMention() {
  const params = new URLSearchParams(location.search);
  const issueId = params.get("mentionIssue") || "";
  const intent = params.get("mentionIntent") || "";
  return issueId ? { issueId, projectId: params.get("projectId") || "", ...(intent ? { intent } : {}) } : null;
}

function RenameSessionDialog({ session, rename, onClose }) {
  const [value, setValue] = useState(session.title || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const title = value.trim();

  async function save(event) {
    event.preventDefault();
    if (!title || saving) return;
    setSaving(true);
    setError("");
    try {
      if (await rename(session.id, title)) onClose();
      else setError("Could not save the conversation name");
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      title="Rename conversation"
      onClose={onClose}
      footer={
        <>
          <button className="quiet-button" onClick={onClose}>Cancel</button>
          <button className="primary-button" type="submit" form="rename-session" disabled={!title || saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <form id="rename-session" onSubmit={save} aria-busy={saving}>
        <label className="field">
          Conversation name
          <input
            value={value}
            readOnly={saving}
            aria-invalid={!!error}
            aria-describedby={error ? "rename-session-error" : undefined}
            onChange={(event) => {
              setValue(event.target.value);
              setError("");
            }}
          />
        </label>
        {error ? <div id="rename-session-error" className="chat-error" role="alert">{error}</div> : null}
      </form>
    </Dialog>
  );
}

export default function App() {
  const realChat = useChat();
  const chat = useLocalConversations(realChat);
  // One poll feeds the cards, the reply status and the tool rows alike.
  const approvals = useNativeApprovals(chat);
  const waitingApproval = Boolean(chat.busy) && approvals.count > 0;
  const sessionTitle = sessionName(chat.session) || "New chat";
  const canRenameSession = !chat.readOnly && !chat.session?.shared;
  const titleReveal = useTitleReveal(
    chat.session?.id,
    sessionTitle,
    chat.revealId,
  );
  const [sidebar, setSidebar] = useState(
      () => sidebarViewport().matchMedia("(min-width:1001px)").matches,
    );
  const [panel, setPanel] = useState(false),
    [panelView, setPanelView] = useState("artifacts"),
    [artifactUnread, setArtifactUnread] = useState(0),
    [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth),
    [selectedArtifact, setSelectedArtifact] = useState(null),
    [menu, setMenu] = useState(null),
    [sessionContext, setSessionContext] = useState(null),
    [dialog, setDialog] = useState(null),
    [issueContextOpen, setIssueContextOpen] = useState(false),
    [searchQuery, setSearchQuery] = useState(""),
    [transcriptSearch, setTranscriptSearch] = useState(null),
    [archived, setArchived] = useState(false),
    [mineOnly, setMineOnly] = useState(false),
    [collapsedProjects, setCollapsedProjects] = useState({}),
    [expandedProjects, setExpandedProjects] = useState({}),
    [pinnedOpen, setPinnedOpen] = useState(true),
    [pins, setPins] = useState({}),
    [text, setText] = useState(""),
    [attachments, setAttachments] = useState([]),
    [pendingAttachments, setPendingAttachments] = useState([]),
    [imagePreview, setImagePreview] = useState(null),
    [references, setReferences] = useState([]),
    [issueMention, setIssueMention] = useState(readIssueMention),
    [issueDraft, setIssueDraft] = useState(readIssueMention),
    [mention, setMention] = useState(null),
    [repositorySelections, setRepositorySelections] = useState({}),
    [uploading, setUploading] = useState(false),
    [runsRefresh, setRunsRefresh] = useState(0),
    [starterDraft, setStarterDraft] = useState(null),
    [completedSetupProject, setCompletedSetupProject] = useState(null),
    [quickAccessOpen, setQuickAccessOpen] = useState(
      () => new URLSearchParams(location.search).get("quickAccess") === "1",
    ),
    [theme, setTheme] = useState(() => readThemePreference(localStorage)),
    [environmentVisibility, setEnvironmentVisibility] = useState(() => readJSON(environmentVisibilityKey, {}));
  const environmentPreferenceOwner = String(chat.user?.id || "guest");
  const showEnvironmentPicker = environmentVisibility[environmentPreferenceOwner] === true;
  function changeEnvironmentVisibility(visible) {
    const next = { ...readJSON(environmentVisibilityKey, {}), [environmentPreferenceOwner]: visible };
    setEnvironmentVisibility(next);
    try { localStorage.setItem(environmentVisibilityKey, JSON.stringify(next)); } catch {}
  }
  function startNewChat() {
    setSidebarTab("personal");
    setIssueDraft(null);
    setIssueMention(null);
    chat.newChat();
  }
  const input = useRef(),
    referenceInput = useRef(),
    sessionPress = useRef(null),
    sessionClickSuppressed = useRef(null),
    projectPicker = useRef(null),
    headerProjectPicker = useRef(null),
    fileInput = useRef(),
    scroll = useRef(),
    follow = useRef(true),
    draftReady = useRef(null),
    draftOrigin = useRef(null),
    savingDraftApproval = useRef(null),
    previousArtifacts = useRef({ id: null, ids: new Set(), baselined: false }),
    dialogInput = useRef();
  const previews = useMemo(() => ({ uploaded: new Map(), pending: new Set() }), [chat.user?.id]);
  useEffect(() => () => {
    for (const url of previews.uploaded.values()) URL.revokeObjectURL(url);
    for (const url of previews.pending) URL.revokeObjectURL(url);
    previews.uploaded.clear();
    previews.pending.clear();
  }, [previews]);
  // A requirement handed over by the workbench drafts in its own slot so the
  // project's unsent new-conversation draft and attachments stay untouched.
  const newDraftSlot = issueDraft && issueDraft.projectId === chat.projectId ? "issue:" + issueDraft.issueId : "new:" + chat.projectId;
  const draftKeyPrefix = `agentflow.native-chat.draft.${chat.user?.id || "guest"}.`;
  const draftKey = draftKeyPrefix + (chat.activeId || newDraftSlot);
  const visibleDraft = useRef(null);
  visibleDraft.current = { key: draftKey, text, attachments, references };
  const approvalOwner = realChat.user?.isGuest ? "guest" : realChat.user?.id;
  const { readOptions: readApproval, saveOptions: saveApproval } = useComposerOptions(approvalOwner);
  const approvalScope = chat.activeId
    ? chat.session?.id === chat.activeId && sessionApprovalScope(chat.session)
    : draftApprovalScope(newDraftSlot, chat.projectId);
  const approval = normalizeApprovalMode((approvalScope && readApproval(approvalScope).mode) || (!chat.activeId && chat.defaultApproval));
  function setApproval(value) {
    if (!approvalScope) return;
    const mode = normalizeApprovalMode(value);
    const saving = savingDraftApproval.current;
    if (saving?.scope === approvalScope && saving.owner === approvalOwner &&
        draftSnapshot(visibleDraft.current) === saving.snapshot) saving.mode = mode;
    saveApproval(approvalScope, { mode });
  }
  function clearDraftApproval(scope, mode) {
    if (readApproval(scope).mode === mode) saveApproval(scope, null);
  }
  function persistDraft(key, draft) {
    try {
      localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      chat.setError(uiText("Browser storage is full. The draft is still on this page. Remove a large attachment and try again.", "Browser storage is full. Your draft is still on this page; remove large attachments and try again."));
    }
  }
  function clearDraftIfUnchanged(key, snapshot) {
    const visible = visibleDraft.current;
    const inComposer = visible.key === key && draftReady.current === key;
    const stored = readJSON(key, null);
    if ((inComposer && draftSnapshot(visible) !== snapshot) ||
        (stored && draftSnapshot(stored) !== snapshot)) return false;
    try { localStorage.removeItem(key); } catch {}
    if (inComposer) {
      draftOrigin.current = null;
      setMention(null);
      setText("");
      setAttachments([]);
      setReferences([]);
      if (input.current) input.current.style.height = "";
    }
    return true;
  }
  useEffect(() => {
    if (!chat.activeId) return;
    setIssueDraft(null);
    setIssueMention(null);
  }, [chat.activeId]);
  useEffect(() => setMention(null), [draftKey]);
  // The open conversation's reply is reported read; the history list dots
  // the replies the server still counts as unread.
  const readReplies = useReadReplies({
    enabled: realChat.ready,
    sessions: realChat.sessions,
    activeId: realChat.activeId,
    generation: realChat.generation,
  });
  const conversationRuns = useConversationRuns(chat.session, runsRefresh);
  // The workspace of this conversation (opened by workbench_workspace_open).
  // Its git state drives the "Changes" view of the side panel.
  // Task conversations keep their workspace on the task run; ordinary
  // conversations bind the temporary workspace opened by Main Bot.
  const workspaceRunId =
    chat.session?.workspaceRunId || chat.session?.runId || "";
  const workspaceChanges = useWorkspaceChanges(workspaceRunId, {
    active: panel && panelView === "changes",
  });
  // A finished turn has changed the workspace; refresh the badge and the diff
  // so the panel never shows the state from before the last edits.
  const generationStatus = chat.generation?.status || "";
  const refreshWorkspaceChanges = workspaceChanges.refresh;
  useEffect(() => {
    if (workspaceRunId && generationStatus && generationStatus !== "running")
      refreshWorkspaceChanges();
  }, [workspaceRunId, generationStatus, refreshWorkspaceChanges]);
  const runAlertKeys = conversationRuns
    .flatMap((run) => runProblems(run).map((p) => p.key))
    .join(",");
  const artifactList = useMemo(
    () =>
      collectArtifacts(chat.session).map((a) =>
        reconcileOperation(a, conversationRuns),
      ),
    [chat.session, conversationRuns],
  );
  const sidebarArtifacts = artifactList.filter(visibleSidebarArtifact);
  useEffect(() => setRepositorySelections({}), [chat.activeId]);
  useEffect(() => setPanelView("artifacts"), [chat.activeId]);
  // Workspace and localhost addresses in replies open in the side panel's
  // Agent browser: the user's own browser cannot reach the execution machine.
  const [browserRequest, setBrowserRequest] = useState(null);
  useEffect(() => setBrowserRequest(null), [chat.activeId]);
  const openAgentBrowser = useCallback((url) => {
    setBrowserRequest({ id: `${Date.now()}-${Math.random()}`, url });
    setPanelView("browser");
    setPanel(true);
  }, []);
  const browserRequestHandled = useCallback(
    (id) => setBrowserRequest((current) => (current?.id === id ? null : current)),
    [],
  );
  useEffect(() => setIssueContextOpen(false), [chat.activeId, chat.projectId]);
  const [unlinkingIssue, setUnlinkingIssue] = useState(false);
  const activeIdRef = useRef(chat.activeId);
  activeIdRef.current = chat.activeId;
  useEffect(() => setUnlinkingIssue(false), [chat.activeId, chat.issueId]);
  const issueUnavailable = chat.session?.id === chat.activeId && chat.session?.issueUnavailable;
  const canManageIssue = !!chat.projectId && !chat.busy && (!chat.activeId || chat.session?.id === chat.activeId) && !chat.session?.shared && !chat.readOnly;
  function manageIssue() {
    setMention(null);
    setIssueContextOpen(true);
  }
  async function unlinkIssue() {
    if (!canManageIssue || unlinkingIssue) return;
    const activeAtStart = activeIdRef.current;
    setUnlinkingIssue(true);
    try {
      const ok = await chat.linkIssue("");
      if (ok && activeIdRef.current === activeAtStart) {
        requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
      }
    } finally {
      if (activeIdRef.current === activeAtStart) setUnlinkingIssue(false);
    }
  }
  const historyReferences = useMemo(
    () => chat.session?.messages?.flatMap((message) => message.references || []) || [],
    [chat.session?.messages],
  );
  const operationContext = {
    projects: chat.projects,
    projectId: chat.projectId,
    issueId: chat.issueId,
    runId: chat.session?.runId,
    onLinkIssue: chat.linkIssue,
    references: historyReferences,
    // Runs already loaded for this conversation name a run card's LOOP and node.
    runs: conversationRuns,
    repositorySelections,
    onRepositorySelection: (id, ids, projectId) =>
      setRepositorySelections((old) => ({ ...old, [id]: { ids, projectId } })),
  };
  const pinned =
    pins[chat.user?.id] ||
    readJSON(`agentflow.native-chat.pins.${chat.user?.id}`, []);
  const currentProject = chat.projects.find((p) => p.id === chat.projectId);
  const projectName =
    currentProject?.name ||
    (chat.projectId && (displayProjectName(chat.projectId, chat.session?.projectName) || chat.projectId)) ||
    displayCopy("Personal conversation");
  const protectsKnowledge = chat.session?.knowledgeRestricted ||
    chat.session?.knowledgeRefs?.length || chat.knowledgeRefs?.length;
  const linkViewable = chat.projectId && !chat.session?.runId && !protectsKnowledge;
  const conversationVisibility = chat.projectId
    ? `Anyone with project access can view this conversation and its sent attachments.${linkViewable ? " Anyone signed in with this link can view it, but not edit it." : ""}`
    : "A personal conversation and the files sent in it are visible only to you.";
  const sessionLoading = !!chat.activeId && chat.session?.id !== chat.activeId;
  const composerLoading = sessionLoading || chat.replyStatePending;
  const hasComposerExecutor = !!chat.executor || chat.local;
  const cliInstalled = isCLIInstallNotice(chat.error);
  const needsExecutor = chat.ready && chat.user && !chat.user.isGuest && !chat.readOnly &&
    !hasComposerExecutor && !composerLoading && (chat.machinesReady || chat.machineError);
  const selectedModel = chat.models.find((m) => m.id === chat.model) || (!chat.local ? chat.modelDetails : null);
  // A model ID typed by hand has no catalog entry; show it without the
  // "<cli>:" prefix it is stored with, like the listed models.
  const typedModel = chat.executor && chat.model?.startsWith(`${chat.executor}:`) ? chat.model.slice(chat.executor.length + 1) : chat.model;
  const modelLabel =
    (hasComposerExecutor && (selectedModel?.name || typedModel)?.replace(/^Claude-/, "").replace(/^GPT-/, "")) || "Model";
  const hasConcreteModel = chat.models.some(({ id, disabled, unavailable }) =>
    !disabled && !unavailable && id && id !== "default" && id !== `${chat.executor}:default`);
  let modelCredentialAction;
  if (chat.executor && chat.user && !chat.user.isGuest) {
    if (chat.executor === "codebuddy") {
      modelCredentialAction = {
        label: chat.user.codeBuddyApiKeyConfigured ? "Manage your personal CodeBuddy key" : "Set up a personal CodeBuddy key",
        hint: chat.sponsored ? "Shared models enabled by the platform are available. Add a personal key to use your own account's models." : "",
        run: () => openCredentialSettings("codeBuddyApiKey"),
      };
    } else if (!hasConcreteModel) {
      const runnerLogin = chat.modelCredentialSource === "Runner local sign-in";
      modelCredentialAction = {
        label: runnerLogin ? "Manage runner models" : "Add a model",
        hint: runnerLogin ? "The local account offers no concrete models yet. Check the CLI sign-in and the account's model catalog."
          : chat.canEnterCustomModel ? "Your credentials offer no concrete models yet. Enter a model ID, or add models in Personal settings."
            : "This executor offers no concrete models yet. Check your credentials and model catalog in Personal settings.",
        run: () => runnerLogin ? navigate("runners") : openCredentialSettings(credentialFieldForEngine(chat.executor)),
      };
    }
  }
  // The CLI switch is only for a conversation that has not started. A reply
  // in flight, or one already saved, keeps that CLI; another CLI needs a new chat.
  const lockedExecutorId = chat.session
    ? conversationEngine(chat.session.messages, chat.models, chat.session.executor) ||
      (chat.busy ? chat.executor : "")
    : "";
  const pinnedExecutor = lockedExecutorId
    ? EXECUTORS.find((item) => item.id === lockedExecutorId)
    : undefined;
  const projectOptions = projectPickerOptions(
    chat.projects,
    chat.user,
    chat.session,
    chat.projectId,
  );
  const projectActions = [
    {
      id: "new-project",
      label: "Create or connect a project",
      icon: "plus",
      onSelect: () => setQuickAccessOpen(true),
    },
  ];
  function chooseProject(id) {
    const project = chat.projects.find((p) => p.id === id);
    if (project && !canChatInProject(project, chat.user)) {
      chat.setError(
        `You are not a member of “${project.name}” yet. Ask the project owner to add you, or use Personal chat first.`,
      );
      return;
    }
    void chat.selectProject(id);
  }
  const currentStarter = starterDraft?.key === draftKey && text.startsWith(starterDraft.prompt)
    ? starterDraft : null;
  const isWorkflowDraftRequest = [workflowDraftRequest, displayCopy(workflowDraftRequest)]
    .some((prompt) => text.trimStart().startsWith(prompt));
  const canPrepareWorkflowDraft = Boolean(chat.projectId && chat.user && !chat.user.isGuest &&
    !chat.local && !chat.readOnly && !chat.session?.runId && !chat.session?.shared && !sessionLoading);
  function useStarter(starter) {
    const prompt = displayCopy(starter.prompt);
    const current = (currentStarter ? text.slice(currentStarter.prompt.length) : text).trim();
    setText(current ? `${prompt}\n${current}` : prompt);
    setStarterDraft({ ...starter, prompt, key: draftKey });
    setMention(null);
    requestAnimationFrame(() => {
      const editor = input.current;
      if (!editor) return;
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
      editor.style.height = "auto";
      editor.style.height = `${Math.min(editor.scrollHeight, 220)}px`;
    });
  }
  function handleStarter(starter) {
    if (starter.id === "quick-access") {
      setQuickAccessOpen(true);
      return;
    }
    if (!chat.projectId) {
      setMenu({ type: "project" });
      projectPicker.current?.focus();
      return;
    }
    useStarter(starter);
  }
  function prepareWorkflowDraft({ attachment, workspacePath } = {}) {
    if (!canPrepareWorkflowDraft) return;
    let source = "Use the conversation file I specify, or a process I have already confirmed. If the source is unclear, ask me to pick an artifact or upload a file.";
    if (attachment)
      source = `Use the file published in this conversation ${JSON.stringify(attachment.name)} (attachment ID ${attachment.id}).`;
    else if (workspacePath)
      source = `Read the file I selected in this conversation's current workspace at relative path ${JSON.stringify(workspacePath)}.`;
    useStarter({
      prompt: [
        workflowDraftRequest,
        source,
        "Keep the steps, human gates and deliverables. Check the project's roles and dependencies, ask me when something is missing, and do not publish or start the LOOP.",
      ].join("\n"),
    });
    closeMenu();
  }
  function closeQuickAccess() {
    setQuickAccessOpen(false);
    if (window.parent !== window) return;
    const url = new URL(location.href);
    if (!url.searchParams.has("quickAccess")) return;
    url.searchParams.delete("quickAccess");
    history.replaceState(history.state, "", url);
  }
  // The workbench lifts its toasts over the composer only when the composer
  // sits at the bottom (an open conversation). On the home page the composer
  // is centred and grows downward, so a lifted toast would land on Send.
  const layout = chat.activeId ? "conversation" : "home";
  useEffect(() => {
    if (window.parent !== window)
      window.parent.postMessage({ type: "agentflow-chat-layout", layout }, location.origin);
  }, [layout]);
  useEffect(() => {
    const wide = sidebarViewport().matchMedia("(min-width:1001px)");
    const apply = () => setSidebarWidth(readSidebarWidth());
    const onStorage = (event) => {
      if (
        !event.key ||
        event.key === sidebarWidthKey ||
        event.key === sidebarLayoutKey
      ) apply();
    };
    apply();
    wide.addEventListener("change", apply);
    window.addEventListener("storage", onStorage);
    return () => {
      wide.removeEventListener("change", apply);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(
        theme,
        media.matches,
      );
    };
    apply();
    writeThemePreference(localStorage, theme);
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    // The host shell writes the same key; storage events only reach the other documents.
    const onStorage = (event) => {
      if (!event.key || event.key === THEME_KEY)
        setTheme(readThemePreference(localStorage));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    if (!chat.user) return;
    const value = readJSON(draftKey, {});
    setText(value.text || "");
    setAttachments(value.attachments || []);
    setReferences(value.references || []);
    draftOrigin.current = value.copiedFrom || null;
    draftReady.current = draftKey;
  }, [draftKey, chat.user?.id]);
  useEffect(() => {
    if (!chat.user || draftReady.current !== draftKey) return;
    persistDraft(draftKey, {
      text, attachments, references,
      ...(draftOrigin.current && { copiedFrom: draftOrigin.current }),
    });
  }, [text, attachments, references, draftKey, chat.user?.id]);
  // A requirement handed over by the workbench ("Create and clarify in chat") opens a
  // new conversation with the requirement already @-mentioned. It waits for
  // the new conversation's draft to load so the draft does not overwrite it.
  useEffect(() => {
    const listener = (event) => {
      if (
        event.source !== window.parent ||
        event.origin !== location.origin
      ) return;
      if (event.data?.type === "agentflow-chat-resume-quick-access") {
        setQuickAccessOpen(true);
        return;
      }
      if (event.data?.type === "agentflow-chat-open-search") {
        setMenu(null);
        setDialog({ type: "search" });
        return;
      }
      if (event.data?.type !== "agentflow-chat-mention-issue") return;
      const issueId = String(event.data.issueId || "");
      const projectId = String(event.data.projectId || "");
      const intent = String(event.data.intent || "");
      if (!issueId || !projectId) return;
      chat.startProjectDraft(projectId);
      setIssueDraft({ issueId, projectId });
      setIssueMention({ issueId, projectId, ...(intent ? { intent } : {}) });
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [chat.startProjectDraft]);
  useEffect(() => {
    if (
      !issueMention ||
      !chat.user ||
      chat.activeId ||
      chat.projectId !== issueMention.projectId ||
      newDraftSlot !== "issue:" + issueMention.issueId ||
      draftReady.current !== draftKey
    ) return;
    let current = true;
    const focusBeforeHandoff = document.activeElement;
    api(`/api/issues/${encodeURIComponent(issueMention.issueId)}`)
      .then((data) => {
        if (!current) return;
        const issue = data.issue || data;
        if ((readJSON(draftKey, {}).references || []).some((r) => r.type === "issue" && r.id === issue.id)) return;
        const ref = {
          type: "issue",
          id: issue.id,
          name: issue.title || issue.id,
          projectId: issue.projectId,
        };
        const value = insertMention("", { start: 0, end: 0 }, ref);
        const initialText = issueMention.intent === "clarify"
          ? `${value.text}${displayCopy("Help me clarify this requirement.")}`
          : value.text;
        const initialCaret = initialText.length;
        setText(initialText);
        setReferences([ref]);
        setMention(null);
        const editor = input.current;
        requestAnimationFrame(() => {
          // Preserve the user’s focus if they interacted during the handoff.
          if (draftReady.current !== draftKey || !editor?.isConnected || editor.value !== initialText) return;
          if (document.activeElement !== focusBeforeHandoff) return;
          editor.focus();
          editor.setSelectionRange(initialCaret, initialCaret);
        });
      })
      .catch((e) => current && chat.setError(e.message))
      .finally(() => {
        if (!current) return;
        setIssueMention(null);
        const url = new URL(location.href);
        url.searchParams.delete("mentionIssue");
        url.searchParams.delete("mentionIntent");
        history.replaceState({}, "", url);
      });
    return () => {
      current = false;
    };
  }, [issueMention, chat.user, chat.activeId, chat.projectId, newDraftSlot, draftKey]);
  useEffect(() => {
    let previous = previousArtifacts.current;
    if (previous.id !== chat.activeId) {
      setSelectedArtifact(null);
      setPanel(false);
      setArtifactUnread(0);
      previous = { id: chat.activeId, ids: new Set(), baselined: false };
      previousArtifacts.current = previous;
    }
    if (!chat.activeId || chat.session?.id !== chat.activeId) return;
    // A view=recent tail is still part of restoring the conversation. The
    // full transcript adds the artifacts of earlier turns, which are not new,
    // so the first complete snapshot is the baseline, as for any other open.
    if (chat.session.messagesPartial) return;
    const entries = [...sidebarArtifacts, ...conversationRuns];
    const addedEntries = previous.baselined
      ? entries.filter((entry) => !previous.ids.has(entry.id)) : [];
    const addedArtifacts = previous.baselined
      ? sidebarArtifacts.filter(
          (artifact) => isGeneratedArtifact(artifact) && !previous.ids.has(artifact.id),
        ).length
      : 0;
    previousArtifacts.current = {
      id: chat.activeId,
      ids: new Set(entries.map((entry) => entry.id)),
      baselined: true,
    };
    if (panel) {
      setArtifactUnread(0);
      return;
    }
    if (addedEntries.length)
      setArtifactUnread((count) => count + addedEntries.length);
    // A newly generated artifact reveals the drawer by itself so the user does
    // not have to notice the badge. Restored artifacts (the first snapshot of
    // an existing conversation), conversations without artifacts and layouts
    // where the drawer would cover the answer keep the drawer as it was.
    const revealArtifacts = shouldRevealArtifactPanel({
      addedArtifacts,
      panelOpen: panel,
      viewportWidth: window.innerWidth || document.documentElement.clientWidth,
      sidebarOpen: sidebar,
      sidebarWidth,
    });
    if (revealArtifacts) {
      setArtifactUnread(0);
      setPanelView("artifacts");
      setPanel(true);
    }
  }, [
    chat.activeId,
    chat.session?.id,
    chat.session?.messagesPartial,
    artifactList,
    conversationRuns,
    panel,
    sidebar,
    sidebarWidth,
  ]);
  useEffect(() => {
    if (follow.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [
    chat.activeId,
    chat.session?.messages?.length,
    chat.live.answer,
    chat.live.thinking,
    chat.busy,
    runAlertKeys,
  ]);
  useEffect(() => {
    const keyboard = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setDialog({ type: "search" });
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "o"
      ) {
        e.preventDefault();
        startNewChat();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "b") {
        e.preventDefault();
        setSidebar((v) => !v);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setDialog({ type: "settings" });
      }
      if (e.key === "Escape") {
        setMenu(null);
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [chat.newChat]);
  const closeMenu = () => setMenu(null),
    closeDialog = () => {
      setDialog(null);
    };
  function togglePin(id) {
    const updated = pinned.includes(id)
      ? pinned.filter((x) => x !== id)
      : [...pinned, id];
    localStorage.setItem(
      `agentflow.native-chat.pins.${chat.user.id}`,
      JSON.stringify(updated),
    );
    setPins({ ...pins, [chat.user.id]: updated });
    closeMenu();
  }
  function openArtifact(a) {
    setArtifactUnread(0);
    setPanelView("artifacts");
    setPanel(true);
    setSelectedArtifact(a);
  }
  function navigate(view, options = {}) {
    if (window.parent !== window)
      window.parent.postMessage(
        { type: "agentflow-chat-open-view", view, ...options },
        location.origin,
      );
    else location.href = `/${options.projectId ? "?projectId=" + encodeURIComponent(options.projectId) : ""}#/${view}${options.action === "create" ? "/__new__" : ""}`;
    closeDialog();
    closeMenu();
  }
  async function submit() {
    if (!chat.ready || !hasComposerExecutor || uploading || composerLoading || draftReady.current !== draftKey ||
        (!chat.activeId && savingDraftApproval.current)) return;
    follow.current = true;
    const snapshot = draftSnapshot({ text, attachments, references });
    const draftApproval = chat.activeId ? null : { owner: approvalOwner, scope: approvalScope, mode: approval, snapshot };
    const copiedFrom = draftOrigin.current;
    if (draftApproval) savingDraftApproval.current = draftApproval;
    let savedDraftKey, savedApprovalMode;
    const onSessionCreated = draftApproval ? (saved) => {
      savedDraftKey = draftKeyPrefix + saved.id;
      savedApprovalMode = draftApproval.mode;
      saveApproval(sessionApprovalScope(saved), { mode: savedApprovalMode });
    } : undefined;
    const ok = await chat.send({
      text,
      attachments,
      references,
      approvalMode: isWorkflowDraftRequest ? "confirm" : approval,
      onSessionCreated,
      isDraftActive: draftApproval ? () => visibleDraft.current.key === draftKey &&
        draftSnapshot(visibleDraft.current) === snapshot : undefined,
    }).finally(() => {
      if (savingDraftApproval.current === draftApproval) savingDraftApproval.current = null;
    });
    const visible = visibleDraft.current;
    if (ok) {
      const clearedDraft = clearDraftIfUnchanged(draftKey, snapshot);
      if (clearedDraft && savedDraftKey) clearDraftApproval(draftApproval.scope, savedApprovalMode);
      if (copiedFrom?.snapshot === snapshot && /^(new|issue):/.test(copiedFrom.slot)) {
        const originKey = draftKeyPrefix + copiedFrom.slot;
        if (clearDraftIfUnchanged(originKey, snapshot)) {
          if (copiedFrom.approvalScope) clearDraftApproval(copiedFrom.approvalScope, copiedFrom.mode);
        }
      }
      if (!clearedDraft && copiedFrom) {
        // A newer draft can share this slot. Retire the consumed copy's
        // linkage while keeping the newer draft itself.
        const origin = JSON.stringify(copiedFrom);
        if (visible.key === draftKey && JSON.stringify(draftOrigin.current) === origin)
          draftOrigin.current = null;
        const stored = readJSON(draftKey, null);
        if (stored && JSON.stringify(stored.copiedFrom) === origin) {
          const { text, attachments, references } = stored;
          persistDraft(draftKey, { text, attachments, references });
        }
      }
    } else if (visible.key === savedDraftKey && draftReady.current === savedDraftKey &&
        !visible.text && !visible.attachments.length && !visible.references.length) {
      // The session was saved but the first message was rejected. Keep its
      // content in the visible conversation so the user can retry.
      draftOrigin.current = {
        slot: newDraftSlot,
        approvalScope: draftApproval.scope,
        mode: savedApprovalMode,
        snapshot,
      };
      setText(text);
      setAttachments(attachments);
      setReferences(references);
    }
  }
  function editQueued(item) {
    chat.removeQueued(item.id);
    setText((current) =>
      current.trim() ? `${item.text}\n${current}` : item.text,
    );
    setAttachments((old) => [...(item.attachments || []), ...old]);
    setReferences((old) => [
      ...(item.references || []).filter(
        (ref) => !old.some((o) => o.type === ref.type && o.id === ref.id),
      ),
      ...old,
    ]);
    input.current?.focus();
  }
  function composerPreviewURL(a) {
    return (
      previews.uploaded.get(a.id) ||
      attachmentURL(a, chat.session?.id || chat.activeId || "")
    );
  }
  function releaseUploadedPreview(id) {
    const url = previews.uploaded.get(id);
    if (!url) return;
    URL.revokeObjectURL(url);
    previews.uploaded.delete(id);
  }
  function removeAttachment(a) {
    releaseUploadedPreview(a.id);
    setAttachments((old) => old.filter((x) => x.id !== a.id));
  }
  async function upload(files) {
    if (!files.length) return;
    const completed = files.filter(file => !incompleteDownload.test(file.name.trim()));
    if (completed.length !== files.length)
      chat.setError(uiText("Some files are still downloading. Wait until they finish before uploading.", "Some files are still downloading. Wait for downloads to finish before uploading."));
    if (!completed.length) return;
    if (completed.length + attachments.length > maxMessageAttachments) {
      chat.setError(uiText("You can upload up to 8 files per turn.", "You can upload up to 8 files per turn."));
      return;
    }
    const origin = visibleDraft.current.key;
    setUploading(true);
    const results = [];
    try {
      for (const file of completed) {
        if (file.size > 10 * 1024 * 1024) throw Error(uiText("Each attachment must be 10 MB or smaller", "Attachments must be 10 MB or smaller"));
        // Show the picture as soon as it is pasted or dropped. A filename
        // chip alone leaves people unable to tell which screenshot is queued.
        const previewURL =
          file.type?.startsWith("image/") && !chat.local
            ? URL.createObjectURL(file)
            : "";
        const slot = previewURL
          ? {
              id: localId("pending"),
              name: file.name || uiText("Pasted image", "Pasted image"),
              mimeType: file.type,
              size: file.size,
              previewURL,
            }
          : null;
        if (slot) {
          previews.pending.add(previewURL);
          setPendingAttachments((old) => [...old, slot]);
        }
        try {
          if (chat.local) {
            const localDataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () =>
                reject(Error(uiText("Could not read the file. Choose it again.", "Failed to read file. Please choose it again.")));
              reader.readAsDataURL(file);
            });
            results.push({
              id: localId("local-attachment"),
              name: file.name,
              mimeType: file.type || "application/octet-stream",
              size: file.size,
              localDataUrl,
            });
            continue;
          }
          const body = new FormData();
          body.append("file", file);
          body.append("projectId", chat.projectId);
          const uploaded = await api("/api/assistant/attachments", {
            method: "POST",
            body,
          });
          if (previewURL) {
            // A disposed view already revoked its pending URLs.
            if (!previews.pending.delete(previewURL)) return;
            // Keep a full turn of recent screenshots through optimistic sends
            // and transcript refreshes, without persisting browser-local URLs.
            if (previews.uploaded.size >= maxMessageAttachments)
              releaseUploadedPreview(previews.uploaded.keys().next().value);
            previews.uploaded.set(uploaded.id, previewURL);
          }
          results.push(uploaded);
        } catch (err) {
          if (previews.pending.delete(previewURL)) URL.revokeObjectURL(previewURL);
          throw err;
        } finally {
          if (slot)
            setPendingAttachments((old) =>
              old.filter((x) => x.id !== slot.id),
            );
        }
      }
    } catch (e) {
      chat.setError(e.message);
    } finally {
      if (results.length && visibleDraft.current.key === origin)
        setAttachments((old) => [...old, ...results]);
      setUploading(false);
    }
  }
  // addElementReference takes an element picked in the native preview: it
  // rides along as a reference chip, without a token in the text.
  function addElementReference(ref) {
    if (references.length >= 12) {
      chat.setError(uiText("You can reference up to 12 objects per turn.", "You can reference up to 12 items per turn."));
      return;
    }
    setReferences((old) => [...old, ref]);
    requestAnimationFrame(() => input.current?.focus());
  }
  const [sidebarTab, setSidebarTab] = useState("personal");
  const [scheduledGroupMode, setScheduledGroupMode] = useState("task");
  const [collapsedTasks, setCollapsedTasks] = useState({});
  const [expandedTasks, setExpandedTasks] = useState({});
  const [scheduleJobs, setScheduleJobs] = useState([]);
  const enabledPromptJobs = scheduleJobs.filter((job) => job.skipDispatch && job.enabled).length;
  const [runningScheduleId, setRunningScheduleId] = useState("");

  const activeSessionSummary = useMemo(
    () =>
      chat.session ||
      (chat.sessions || []).find((item) => item.id === chat.activeId) ||
      null,
    [chat.session, chat.sessions, chat.activeId],
  );
  const isViewingScheduled = Boolean(
    chat.activeId && scheduledSession(activeSessionSummary),
  );
  const activeScheduleJob = useMemo(() => {
    const taskId = String(activeSessionSummary?.taskId || "").trim();
    if (!taskId) return null;
    return scheduleJobs.find((job) => job.id === taskId) || null;
  }, [activeSessionSummary?.taskId, scheduleJobs]);
  const scheduleMinutes = Math.max(1, Math.round((activeScheduleJob?.intervalSec || 3600) / 60));

  useEffect(() => {
    if (!chat.activeId) return;
    if (scheduledSession(activeSessionSummary)) {
      setSidebarTab("scheduled");
    } else if (activeSessionSummary) {
      setSidebarTab((current) => (current === "scheduled" ? "personal" : current));
    }
  }, [chat.activeId, activeSessionSummary?.source, activeSessionSummary?.title]);

  const loadScheduleJobs = useCallback(() => {
    if (!chat.ready || chat.local) return;
    let alive = true;
    api("/api/schedule-jobs")
      .then((list) => {
        if (alive && Array.isArray(list)) setScheduleJobs(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [chat.ready, chat.local]);

  useEffect(() => {
    if (!chat.ready || chat.local) return;
    if (sidebarTab !== "scheduled" && !isViewingScheduled) return;
    return loadScheduleJobs();
  }, [chat.ready, chat.local, sidebarTab, isViewingScheduled, loadScheduleJobs]);

  async function runScheduledJobNow(jobId) {
    if (!jobId || runningScheduleId) return;
    setRunningScheduleId(jobId);
    try {
      const saved = await write(`/api/schedule-jobs/${encodeURIComponent(jobId)}/run`, {});
      if (saved?.id) {
        setScheduleJobs((list) =>
          list.some((item) => item.id === saved.id)
            ? list.map((item) => (item.id === saved.id ? saved : item))
            : [saved, ...list],
        );
      }
      await chat.refresh?.();
      if (saved?.lastSessionId) {
        setSidebarTab("scheduled");
        chat.open(saved.lastSessionId);
      }
    } catch (err) {
      chat.setError(err?.message || uiText("Could not run the scheduled task now", "Failed to run scheduled task now"));
    } finally {
      setRunningScheduleId("");
    }
  }

  const sidebarTabBadges = useMemo(
    () =>
      summarizeSidebarTabBadges(chat.sessions, {
        activeId: chat.activeId,
        archived,
        mineOnly,
        currentUserId: chat.user?.id,
        readReplies,
        activeGeneration: chat.generation,
        activeBusy: chat.busy,
      }),
    [
      chat.sessions,
      chat.activeId,
      archived,
      mineOnly,
      chat.user?.id,
      readReplies,
      chat.generation,
      chat.busy,
    ],
  );
  const sidebarSections = splitSidebarSections(chat.sessions, chat.projects, {
    archived,
    mineOnly,
    currentUserId: chat.user?.id,
    pinned,
    activeId: chat.activeId,
    hideIdleRuns: true,
    bucket: sidebarTab === "scheduled" ? "scheduled" : "personal",
  });
  const scheduledTaskGroups = useMemo(
    () =>
      sidebarTab === "scheduled" && scheduledGroupMode === "task"
        ? groupScheduledSessionsByTask(chat.sessions, chat.projects, {
            jobs: scheduleJobs,
            archived,
            mineOnly,
            currentUserId: chat.user?.id,
            pinned,
            activeId: chat.activeId,
            readReplies,
            activeGeneration: chat.generation,
            activeBusy: chat.busy,
          })
        : [],
    [
      sidebarTab,
      scheduledGroupMode,
      chat.sessions,
      chat.projects,
      scheduleJobs,
      archived,
      mineOnly,
      chat.user?.id,
      pinned,
      chat.activeId,
      readReplies,
      chat.generation,
      chat.busy,
    ],
  );
  const searchOpen = dialog?.type === "search";
  const searchTerm = searchQuery.trim();
  const searchUser = chat.user?.isGuest ? null : chat.user?.id;
  const canSearchMessages = Boolean(searchUser) && [...searchTerm].length >= 2;
  useEffect(() => {
    setSearchQuery("");
    setTranscriptSearch(null);
  }, [searchUser]);
  useEffect(() => {
    if (!searchOpen || !canSearchMessages) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const items = await api(`/api/assistant/sessions?${new URLSearchParams({ messageQuery: searchTerm })}`, { signal: request.signal });
        if (!Array.isArray(items)) throw new Error("Invalid conversation search response");
        if (!request.signal.aborted) setTranscriptSearch({ searchTerm, searchUser, items, failed: false });
      } catch {
        if (!request.signal.aborted) setTranscriptSearch({ searchTerm, searchUser, items: [], failed: true });
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [searchOpen, canSearchMessages, searchUser, searchTerm]);
  const transcriptResult = transcriptSearch?.searchTerm === searchTerm && transcriptSearch.searchUser === searchUser
    ? transcriptSearch : null;
  const searchSessions = new Map(searchOpen ? chat.sessions.map((session) => [session.id, session]) : []);
  const messageMatches = new Set();
  if (searchOpen && searchTerm) {
    for (const session of transcriptResult?.items || []) {
      messageMatches.add(session.id);
      if (!searchSessions.has(session.id)) searchSessions.set(session.id, session);
    }
    const needle = searchTerm.toLocaleLowerCase();
    for (const session of searchSessions.values()) {
      if (session.messages?.some((message) => ["user", "assistant"].includes(message.role) && (parseReply(message).message || "").toLocaleLowerCase().includes(needle))) {
        messageMatches.add(session.id);
      }
    }
  }
  const searchGroups = searchOpen ? groupSessionHistory([...searchSessions.values()], chat.projects, {
    query: searchTerm,
    pinned,
    messageMatches,
  }) : [];
  useEffect(() => {
    // A search result or project switch should reveal the selected conversation.
    setCollapsedProjects((previous) => ({
      ...previous,
      [chat.projectId]: false,
    }));
  }, [chat.activeId, chat.projectId]);
  const messages = chat.session?.messages || [];
  // Stored index of messages[0]; artifacts name messages by that index.
  const messageBase = messageOffset(chat.session);
  const conversationStarted = Boolean(
    chat.activeId && chat.session?.id === chat.activeId &&
    (messages.length || chat.busy || sidebarArtifacts.length || conversationRuns.length),
  );
  const artifactPanelVisible = panel && conversationStarted;
  useEffect(() => {
    if (conversationStarted)
      setMenu((current) => (current?.type === "host" || current?.type === "project" ? null : current));
  }, [conversationStarted]);
  const sidebarPresence = usePanelPresence(sidebar);
  const artifactPresence = usePanelPresence(artifactPanelVisible);
  const previousSidebar = useRef(sidebar);
  useEffect(() => {
    if (previousSidebar.current && !sidebar) {
      const navigation = document.getElementById("conversation-navigation");
      if (navigation?.contains(document.activeElement) || document.activeElement === document.body)
        document.querySelector(".sidebar-toggle")?.focus({ preventScroll: true });
      setMenu(null);
      setSessionContext(null);
    }
    previousSidebar.current = sidebar;
  }, [sidebar]);
  function cancelSessionPress() {
    if (sessionPress.current) window.clearTimeout(sessionPress.current.timer);
    sessionPress.current = null;
  }
  useEffect(() => cancelSessionPress, []);
  function openSessionContext(event, session, keyboard = false) {
    event.preventDefault();
    event.stopPropagation();
    cancelSessionPress();
    if (["touch", "pen"].includes(event.nativeEvent?.pointerType))
      sessionClickSuppressed.current = { id: session.id, until: Date.now() + 1200 };
    const anchor = event.currentTarget.matches("button")
      ? event.currentTarget
      : event.currentTarget.querySelector(".session-link");
    const bounds = anchor.getBoundingClientRect();
    setMenu(null);
    setSessionContext({
      id: session.id,
      key: `${session.id}:${performance.now()}`,
      anchor,
      x: keyboard ? bounds.left + 16 : event.clientX,
      y: keyboard ? bounds.bottom + 4 : event.clientY,
    });
  }
  function startSessionPress(event, session) {
    if (!["touch", "pen"].includes(event.pointerType)) return;
    cancelSessionPress();
    const anchor = event.currentTarget;
    const x = event.clientX;
    const y = event.clientY;
    sessionPress.current = {
      x, y,
      timer: window.setTimeout(() => {
        sessionClickSuppressed.current = { id: session.id, until: Date.now() + 1200 };
        setMenu(null);
        setSessionContext({ id: session.id, key: `${session.id}:${performance.now()}`, anchor, x, y });
        sessionPress.current = null;
      }, 550),
    };
  }
  const renderSession = (s, options = {}) => {
    const status = sidebarReplyStatus(
      sessionReplyStatus(s, s.id === chat.activeId ? {
        generation: chat.generation,
        busy: chat.busy,
        approvalCount: approvals.count,
      } : undefined),
      unreadReply(s, { activeId: chat.activeId, read: readReplies }),
    );
    const runState = runSessionState(s);
    return (
    <div
      key={s.id}
      className={`session-row ${s.id === chat.activeId ? "active" : ""}`}
      onContextMenu={(event) => openSessionContext(event, s)}
    >
      <button
        type="button"
        className="session-link"
        data-i18n-skip-attrs="title"
        title={sessionTooltip(
          {
            ...s,
            displayTitle: sessionName(s) || displayCopy("New chat"),
            runStatusLabel: displayCopy(s.runStatusLabel),
          },
          {
            projectName: s.projectId ? options.projectName : displayCopy(options.projectName),
            replyLabel: displayCopy(status.label),
          },
        )}
        aria-haspopup="menu"
        aria-expanded={sessionContext?.id === s.id}
        aria-controls={sessionContext?.id === s.id ? "session-context-menu" : undefined}
        onKeyDown={(event) => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
            openSessionContext(event, s, true);
        }}
        onPointerDown={(event) => startSessionPress(event, s)}
        onPointerMove={(event) => {
          const press = sessionPress.current;
          if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10)
            cancelSessionPress();
        }}
        onPointerUp={cancelSessionPress}
        onPointerCancel={cancelSessionPress}
        onPointerLeave={cancelSessionPress}
        onClick={(event) => {
          const suppressed = sessionClickSuppressed.current;
          if (suppressed?.id === s.id && Date.now() < suppressed.until) {
            event.preventDefault();
            return;
          }
          setSessionContext(null);
          chat.open(s.id);
          if (innerWidth < 850) setSidebar(false);
        }}
      >
        <span
          key={options.label || sessionName(s) ? "named" : "default"}
          data-i18n-skip={options.label || sessionName(s) ? "" : undefined}
        >
          {options.label || sessionName(s) || "New chat"}
        </span>
        {!options.hideScheduledTag && scheduledSession(s) ? (
          <span className="session-project-tag session-source-tag" title="Conversation created by a scheduled task">
            Scheduled
          </span>
        ) : null}
        {options.projectName ? (
          <span className="session-project-tag" data-i18n-skip={s.projectId ? "" : undefined}>
            {options.projectName}
          </span>
        ) : null}
        {runState ? (
          <span
            className="session-run"
            data-run-state={runState.state}
            title={`Run status: ${displayCopy(runState.label)}`}
          >
            {runState.label}
          </span>
        ) : null}
        <Participants session={s} users={chat.users} compact />
        {pinned.includes(s.id) ? (
          <HarnessIcon name="pin" size={12} className="pin-mark" />
        ) : null}
        {status.icon || status.dot ? (
          <span className="session-status" data-session-status={status.state} role="img" aria-label={status.label} title={status.label}>
            {status.icon ? (
              <HarnessIcon name={status.icon} size={15} motion={status.busy ? "busy" : "idle"} />
            ) : (
              <span className="session-unread-dot" aria-hidden="true" />
            )}
          </span>
        ) : null}
      </button>
      {sessionContext?.id === s.id ? (
        <SessionContextMenu
          key={sessionContext.key}
          x={sessionContext.x}
          y={sessionContext.y}
          anchor={sessionContext.anchor}
          activeSessionId={chat.activeId}
          onClose={() => setSessionContext((current) => current?.key === sessionContext.key ? null : current)}
        >
          <button role="menuitem" onClick={() => togglePin(s.id)}>
            <HarnessIcon name="pin" size={15} />
            {pinned.includes(s.id) ? "Unpin" : "Pinned"}
          </button>
          {!s.shared && !s.readOnly ? (
            <button
              role="menuitem"
              onClick={() => {
                setDialog({ type: "rename", session: s });
                closeMenu();
              }}
            >
              <HarnessIcon name="edit" size={15} />
              Rename
            </button>
          ) : null}
          {!s.shared ? (
            <>
              <button
                role="menuitem"
                onClick={() => {
                  void chat.archive(s.id, !archived);
                  closeMenu();
                }}
              >
                <HarnessIcon name="history" size={15} />
                {archived ? "Restore conversation" : "Archive"}
              </button>
              <button
                role="menuitem"
                className="danger"
                onClick={() => {
                  setDialog({ type: "delete", session: s });
                  closeMenu();
                }}
              >
                <HarnessIcon name="trash" size={15} />
                Delete
              </button>
            </>
          ) : null}
        </SessionContextMenu>
      ) : null}
    </div>
    );
  };
  return (
    <AgentBrowserLinks.Provider
      value={conversationStarted && workspaceRunId ? openAgentBrowser : null}
    >
    <div
      className={[
        "chat-shell",
        !chat.activeId && "home-shell",
        !sidebar && "sidebar-hidden",
        sidebarPresence.mounted && "sidebar-mounted",
        sidebarPresence.animating && "sidebar-transitioning",
        sidebarPresence.phase === "entering" && "sidebar-entering",
        sidebarPresence.phase === "closing" && "sidebar-closing",
        artifactPresence.mounted && "with-panel",
        artifactPresence.animating && "artifact-transitioning",
        artifactPresence.phase === "entering" && "artifact-entering",
        artifactPresence.phase === "closing" && "artifact-closing",
      ].filter(Boolean).join(" ")}
      style={{ "--sidebar-width": `${sidebarWidth}px` }}
    >
      <header className="brand">
        <button
          className="brand-home"
          onClick={startNewChat}
          aria-label="Orqestra Home"
          inert={!sidebar}
          aria-hidden={!sidebar || undefined}
        >
          <span className="brand-icon" aria-hidden="true">
            <svg viewBox="0 0 64 64" width="22" height="22" fill="none" focusable="false">
              <defs>
                <linearGradient id="oqSidebarBrandGrad" x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
                  <stop offset="0" stopColor="var(--hui-accent, #3458b9)" />
                  <stop offset="0.52" stopColor="var(--hui-info, #526ce8)" />
                  <stop offset="1" stopColor="#604fb9" />
                </linearGradient>
              </defs>
              <g stroke="url(#oqSidebarBrandGrad)" strokeLinecap="round" strokeLinejoin="round">
                <path d="M52.08 38.14 A21 21 0 1 1 40.21 12.67" strokeWidth="6.4" />
                <path d="M22.82 29.54 A9.5 9.5 0 1 1 27.99 40.61" strokeWidth="5.2" />
              </g>
              <circle cx="51.03" cy="23.12" r="4.6" fill="var(--hui-accent, #3458b9)" />
            </svg>
          </span>
          <strong>Orqestra</strong>
        </button>
        <IconButton
          className="sidebar-toggle"
          data-hover-ink-control=""
          label={sidebar ? "Hide conversation sidebar" : "Show conversation sidebar"}
          aria-expanded={sidebar}
          aria-controls="conversation-navigation"
          onClick={() => setSidebar(!sidebar)}
        >
          <HarnessIcon name="panel-left" size={16} />
        </IconButton>
      </header>
      <header className="conversation-header">
        <div className="conversation-title">
          {chat.session ? (
            <>
              <ConversationStatusIcon
                status={sessionReplyStatus(chat.session, {
                  generation: chat.generation,
                  busy: chat.busy,
                  approvalCount: approvals.count,
                })}
              />
              {waitingApproval ? (
                <span className="conversation-status-chip" title="Waiting for you to approve an external write">
                  Awaiting approval
                </span>
              ) : null}
              <button
                key={sessionName(chat.session) ? "named" : "default"}
                disabled={!canRenameSession}
                data-i18n-skip={sessionName(chat.session) ? "" : undefined}
                title={sessionTitle}
                aria-label={sessionTitle}
                className={titleReveal ? "title-typing" : undefined}
                style={
                  titleReveal
                    ? {
                        "--title-step": `${titleReveal.step}ms`,
                        "--title-fade": `${titleReveal.fade}ms`,
                      }
                    : undefined
                }
                onClick={() =>
                  setDialog({
                    type: "rename",
                    session: chat.session,
                  })
                }
              >
                {titleReveal
                  ? titleReveal.chars.map((char, i) => (
                      <span
                        key={`${chat.session.id}-${i}`}
                        className="title-ch"
                        aria-hidden="true"
                        style={{ "--i": i }}
                      >
                        {char}
                      </span>
                    ))
                  : sessionTitle}
              </button>
              {canRenameSession ? (
                <IconButton
                  label="Rename conversation"
                  onClick={() =>
                    setDialog({
                      type: "rename",
                      session: chat.session,
                    })
                  }
                >
                  <HarnessIcon name="edit" size={13} />
                </IconButton>
              ) : null}
              {pinnedExecutor ? (
                <span
                  className="conversation-engine"
                  title={`This conversation uses ${pinnedExecutor.label}. Start a new conversation to switch CLIs.`}
                >
                  <ModelProviderIcon
                    brand={engineBrand(pinnedExecutor.id)}
                    size={12}
                  />
                  {pinnedExecutor.label}
                </span>
              ) : null}
              {!chat.local ? <span className="conversation-visibility" role="note" title={conversationVisibility}>
                <HarnessIcon name={chat.projectId ? "users" : "lock"} size={12} aria-hidden="true" />
                {chat.projectId ? "Visible to the project" : "Only you"}
                <span className="sr-only">{conversationVisibility}</span>
              </span> : null}
              {chat.local ? <span className="preview-badge">Example</span> : null}
            </>
          ) : null}
        </div>
        <div className="header-actions">
          {chat.session ? (
            <>
              {conversationStarted ? <ExecutionMachinePicker chat={chat} onManage={() => navigate("runners")} /> : null}
              {projectName ? (
                <div className="menu-anchor conversation-project-anchor">
                  {/* The conversation's project; picking another one opens a
                      new chat there (a personal chat is bound in place). */}
                  <button
                    ref={headerProjectPicker}
                    type="button"
                    className="conversation-project"
                    title={`Project: ${projectName} — click to switch`}
                    aria-label={`Project: ${projectName}, switch project`}
                    aria-haspopup="listbox"
                    aria-expanded={menu?.type === "header-project"}
                    onClick={() =>
                      setMenu(
                        menu?.type === "header-project"
                          ? null
                          : { type: "header-project" },
                      )
                    }
                  >
                    <HarnessIcon name="folder" size={12} interactive={false} />
                    <span data-i18n-skip={chat.projectId ? "" : undefined}>{projectName}</span>
                    <HarnessIcon name="chevron-down" size={11} interactive={false} />
                  </button>
                  <SelectMenu
                    open={menu?.type === "header-project"}
                    label="Switch project"
                    value={chat.projectId}
                    options={projectOptions}
                    onSelect={chooseProject}
                    onClose={closeMenu}
                    anchorRef={headerProjectPicker}
                    searchable
                    emptyText="No matching projects"
                    actions={projectActions}
                  />
                </div>
              ) : null}
              {!chat.local && !chat.readOnly && chat.projectId && !chat.sandboxLocked ? <button className="context-pill knowledge-picker" type="button" title="Link my knowledge: answers in this conversation search the selected personal connectors, read-only" aria-label="Link my knowledge" onClick={()=>window.editKnowledgeRefs(chat.projectId,chat.knowledgeRefs,chat.saveKnowledgeRefs)}><HarnessIcon name="layers" size={13} interactive={false} /><span>Knowledge{chat.knowledgeRefs?.length ? " · "+chat.knowledgeRefs.length : ""}</span><HarnessIcon name="chevron-down" size={12} interactive={false} /></button> : null}
              {showEnvironmentPicker ? <SandboxPicker chat={chat} onCreate={() => navigate("sandboxes", { action: "create", projectId: chat.projectId })} /> : null}
              <Participants session={chat.session} users={chat.users} />
            </>
          ) : null}
          {conversationStarted && workspaceRunId ? (
            <button
              type="button"
              className={`panel-toggle changes-toggle ${panel && panelView === "changes" ? "active" : ""}`}
              title="View code changes in this conversation"
              aria-label={`View changes, ${workspaceChanges.files.length} ${workspaceChanges.files.length === 1 ? "file" : "files"}`}
              aria-expanded={panel && panelView === "changes"}
              aria-controls="conversation-artifacts"
              onClick={() => {
                if (panel && panelView === "changes") {
                  setPanel(false);
                  return;
                }
                setPanelView("changes");
                setPanel(true);
              }}
            >
              <HarnessIcon name="edit" size={15} />
              <span className="changes-toggle-label">Changes</span>
              {workspaceChanges.files.length ? (
                <span className="changes-toggle-count">
                  {workspaceChanges.files.length > 99
                    ? "99+"
                    : workspaceChanges.files.length}
                </span>
              ) : null}
            </button>
          ) : null}
          {conversationStarted ? <button
            type="button"
            className={`panel-toggle ${panel ? "active" : ""}`}
            data-hover-ink-control=""
            aria-label="View conversation artifacts"
            aria-expanded={panel}
            aria-controls="conversation-artifacts"
            aria-describedby={!panel && artifactUnread ? "artifact-unread-description" : undefined}
            title="View conversation artifacts"
            onClick={() => {
              setArtifactUnread(0);
              if (panel && panelView === "artifacts") {
                setPanel(false);
                return;
              }
              setPanelView("artifacts");
              setPanel(true);
            }}
          >
            <span className="artifact-toggle-glyph">
              <HarnessIcon name="chat-artifacts" size={16} />
              {!panel && artifactUnread ? (
                <span className="artifact-unread-badge" aria-hidden="true">
                  {artifactUnread > 99 ? "99+" : artifactUnread}
                </span>
              ) : null}
            </span>
            {!panel && artifactUnread ? (
              <span className="sr-only" id="artifact-unread-description">
                {`${artifactUnread} new ${artifactUnread === 1 ? "artifact" : "artifacts"}`}
              </span>
            ) : null}
          </button> : null}
        </div>
      </header>
      {sidebarPresence.mounted ? (
        <aside
          id="conversation-navigation"
          className="conversation-sidebar"
          aria-label="Conversations"
          inert={!sidebar}
          aria-hidden={!sidebar || undefined}
        >
          <div className="sidebar-create-row">
            <button className="new-chat-button" onClick={startNewChat} title="New chat · Ctrl/⌘ ⇧ O">
              <HarnessIcon name="edit" size={17} />
              <span>New chat</span>
            </button>
            <IconButton
              label="Search conversations"
              onClick={() => setDialog({ type: "search" })}
            >
              <HarnessIcon name="search" size={16} />
            </IconButton>
            <div className="menu-anchor">
              <IconButton
                label="Filter conversations"
                aria-haspopup="menu"
                aria-expanded={menu?.type === "filter"}
                onClick={() =>
                  setMenu(menu?.type === "filter" ? null : { type: "filter" })
                }
              >
                <HarnessIcon name="filter" size={14} />
              </IconButton>
              {menu?.type === "filter" ? (
                <Menu label="Filter conversations" className="sidebar-filter-menu" onClose={closeMenu}>
                  <button
                    role="menuitemradio"
                    aria-checked={!archived && !mineOnly}
                    onClick={() => {
                      setArchived(false);
                      setMineOnly(false);
                      closeMenu();
                    }}
                  >
                    Recent conversations
                    {!archived && !mineOnly ? <HarnessIcon name="check" size={14} /> : null}
                  </button>
                  <button
                    role="menuitemradio"
                    aria-checked={archived}
                    onClick={() => {
                      setArchived(true);
                      setMineOnly(false);
                      closeMenu();
                    }}
                  >
                    Archived
                    {archived ? <HarnessIcon name="check" size={14} /> : null}
                  </button>
                  <button
                    role="menuitemradio"
                    aria-checked={mineOnly}
                    onClick={() => {
                      setArchived(false);
                      setMineOnly(true);
                      closeMenu();
                    }}
                  >
                    Only conversations I joined
                    {mineOnly ? <HarnessIcon name="check" size={14} /> : null}
                  </button>
                </Menu>
              ) : null}
            </div>
          </div>
          <SlidingTabs
            className="sidebar-bucket-tabs"
            aria-label={uiText("Conversation source tabs", "Conversation source tabs")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "personal"}
              className={`sidebar-bucket-tab ${sidebarTab === "personal" ? "active" : ""}`}
              onClick={() => setSidebarTab("personal")}
            >
              <span>Personal</span>
              {sidebarTab !== "personal" && sidebarTabBadges.personal.unread > 0 ? (
                <span
                  className="sidebar-tab-dot"
                  data-tone="unread"
                  title={unreadLabel(sidebarTabBadges.personal.unread)}
                  aria-label={unreadLabel(sidebarTabBadges.personal.unread)}
                />
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "scheduled"}
              className={`sidebar-bucket-tab ${sidebarTab === "scheduled" ? "active" : ""}`}
              onClick={() => setSidebarTab("scheduled")}
            >
              <span>Scheduled task</span>
              {sidebarTabBadges.scheduled.running > 0 ? (
                <span
                  className="sidebar-tab-dot"
                  data-tone="running"
                  title={`${sidebarTabBadges.scheduled.running} running`}
                  aria-label={`${sidebarTabBadges.scheduled.running} running`}
                />
              ) : sidebarTabBadges.scheduled.failed > 0 ? (
                <span
                  className="sidebar-tab-dot"
                  data-tone="failed"
                  title={`${sidebarTabBadges.scheduled.failed} failed`}
                  aria-label={`${sidebarTabBadges.scheduled.failed} failed`}
                />
              ) : sidebarTab !== "scheduled" && sidebarTabBadges.scheduled.unread > 0 ? (
                <span
                  className="sidebar-tab-dot"
                  data-tone="unread"
                  title={unreadLabel(sidebarTabBadges.scheduled.unread)}
                  aria-label={unreadLabel(sidebarTabBadges.scheduled.unread)}
                />
              ) : null}
            </button>
          </SlidingTabs>
          <div className="session-list">
            {sidebarTab === "scheduled" ? (
              <>
                <div className="sidebar-subbar">
                  <div className="sidebar-mode-pills" role="group" aria-label="Scheduled conversation view">
                    <button
                      type="button"
                      className={scheduledGroupMode === "task" ? "active" : ""}
                      onClick={() => setScheduledGroupMode("task")}
                    >
                      By task
                    </button>
                    <button
                      type="button"
                      className={scheduledGroupMode === "timeline" ? "active" : ""}
                      onClick={() => setScheduledGroupMode("timeline")}
                    >
                      By project
                    </button>
                  </div>
                  <button
                    type="button"
                    className="sidebar-subbar-action"
                    onClick={() =>
                      navigate("aiSchedules", {
                        projectId: chat.projectId,
                        action: "create",
                      })
                    }
                  >
                    + New
                  </button>
                </div>
                {scheduledGroupMode === "task" ? (
                  scheduledTaskGroups.length ? (
                    scheduledTaskGroups.map((group) => {
                      const stored = collapsedTasks[group.key];
                      const expanded =
                        stored === undefined
                          ? group.sessions.some((item) => item.id === chat.activeId) ||
                            group.running ||
                            scheduledTaskGroups.indexOf(group) < 3
                          : !stored;
                      const showAll = !!expandedTasks[group.key];
                      const rows = showAll
                        ? group.sessions
                        : previewSessions(
                            group.sessions,
                            SCHEDULED_TASK_PREVIEW_LIMIT,
                            chat.activeId,
                          );
                      const hidden = group.sessions.length - rows.length;
                      return (
                        <section
                          key={group.key}
                          className="sidebar-project-section"
                          aria-label={`Conversations for scheduled task ${group.title}`}
                        >
                          <div className="sidebar-task-head">
                            <button
                              type="button"
                              className="sidebar-task-toggle"
                              aria-expanded={expanded}
                              onClick={() =>
                                setCollapsedTasks((prev) => ({
                                  ...prev,
                                  [group.key]: expanded,
                                }))
                              }
                            >
                              <HarnessIcon
                                name={expanded ? "chevron-down" : "chevron-right"}
                                size={12}
                              />
                              <span data-i18n-skip="" title={`${group.title} · ${group.projectName}`}>
                                {group.title}
                              </span>
                              {group.fixedSession ? (
                                <span className="session-project-tag">Same conversation</span>
                              ) : null}
                            </button>
                            <div className="sidebar-task-actions">
                              {group.taskId ? (
                                <>
                                  <button
                                    type="button"
                                    className="sidebar-task-quick is-run"
                                    title="Run once now"
                                    aria-label={`Run ${group.title} now`}
                                    disabled={runningScheduleId === group.taskId}
                                    onClick={() => runScheduledJobNow(group.taskId)}
                                  >
                                    <HarnessIcon
                                      name={runningScheduleId === group.taskId ? "arc-spinner" : "play"}
                                      size={12}
                                      motion={runningScheduleId === group.taskId ? "busy" : "idle"}
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    className="sidebar-task-quick"
                                    title="Task settings"
                                    aria-label={`Open ${group.title} settings`}
                                    onClick={() =>
                                      navigate("aiSchedules", {
                                        projectId: group.projectId || chat.projectId,
                                        action: "edit",
                                        jobId: group.taskId,
                                      })
                                    }
                                  >
                                    <HarnessIcon name="edit" size={12} />
                                  </button>
                                </>
                              ) : null}
                              {group.running ? (
                                <span className="sidebar-tab-dot" data-tone="running" title="Running" />
                              ) : group.failed ? (
                                <span className="sidebar-tab-dot" data-tone="failed" title="Run failed" />
                              ) : group.unread > 0 ? (
                                <span className="sidebar-tab-dot" data-tone="unread" title={unreadLabel(group.unread)} />
                              ) : null}
                              <span className="sidebar-task-count">{group.sessions.length}</span>
                            </div>
                          </div>
                          <div
                            className={`sidebar-section-collapse ${expanded ? "is-open" : ""}`}
                            aria-hidden={!expanded || undefined}
                            inert={!expanded}
                          >
                            <div className="sidebar-section-items">
                              {rows.map((session) =>
                                renderSession(session, { hideScheduledTag: true }),
                              )}
                              {hidden > 0 ? (
                                <button
                                  type="button"
                                  className="sidebar-more"
                                  onClick={() =>
                                    setExpandedTasks((prev) => ({
                                      ...prev,
                                      [group.key]: true,
                                    }))
                                  }
                                >
                                  {showMoreConversations(hidden)}
                                </button>
                              ) : null}
                              {showAll && group.sessions.length > SCHEDULED_TASK_PREVIEW_LIMIT ? (
                                <button
                                  type="button"
                                  className="sidebar-more"
                                  onClick={() =>
                                    setExpandedTasks((prev) => ({
                                      ...prev,
                                      [group.key]: false,
                                    }))
                                  }
                                >
                                  Show less
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </section>
                      );
                    })
                  ) : (
                    <div className="empty-session-list">
                      <p className="end-label">
                        {chat.ready ? "No scheduled conversations yet" : "Connecting…"}
                      </p>
                    </div>
                  )
                ) : (
                  <>
                    {sidebarSections.groups.length ? (
                      sidebarSections.groups.map((group) => {
                        const stored = collapsedProjects[`sched:${group.projectId}`];
                        const expanded = stored !== true;
                        return (
                          <SidebarSection
                            key={`sched-${group.projectId}`}
                            title={group.name}
                            named={!!group.projectId}
                            icon={group.projectId ? "folder" : "clock"}
                            count={group.sessions.length}
                            expanded={expanded}
                            onToggle={() =>
                              setCollapsedProjects((previous) => ({
                                ...previous,
                                [`sched:${group.projectId}`]: expanded,
                              }))
                            }
                          >
                            {group.sessions.map((session) =>
                              renderSession(session, { hideScheduledTag: true }),
                            )}
                          </SidebarSection>
                        );
                      })
                    ) : (
                      <div className="empty-session-list">
                        <p className="end-label">
                          {chat.ready ? "No scheduled conversations yet" : "Connecting…"}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                {archived ? <div className="section-label">Archived</div> : null}
                {!archived && sidebarSections.pinnedSessions.length ? (
                  <SidebarSection
                    className="sidebar-pinned"
                    title="Pinned"
                    icon="pin"
                    count={sidebarSections.pinnedSessions.length}
                    expanded={pinnedOpen}
                    onToggle={() => setPinnedOpen((open) => !open)}
                  >
                    {sidebarSections.pinnedSessions.map((session) =>
                      renderSession(session, {
                        projectName: sessionProjectName(
                          session.projectId,
                          chat.projects,
                        ),
                      }),
                    )}
                  </SidebarSection>
                ) : null}
                {sidebarSections.groups.length ? (
                  <>
                    {sidebarSections.groups.map((group) => {
                      const stored = collapsedProjects[group.projectId];
                      const expanded =
                        stored === undefined
                          ? group.projectId === chat.projectId || !group.projectId
                          : !stored;
                      const showAll = !!expandedProjects[group.projectId];
                      const sessions = showAll
                        ? group.sessions
                        : previewSessions(
                            group.sessions,
                            PROJECT_PREVIEW_LIMIT,
                            chat.activeId,
                          );
                      const hidden = group.sessions.length - sessions.length;
                      return (
                        <SidebarSection
                          key={group.projectId}
                          title={group.name}
                          named={!!group.projectId}
                          icon={group.projectId ? "folder" : "user"}
                          count={group.sessions.length}
                          expanded={expanded}
                          onToggle={() =>
                            setCollapsedProjects((previous) => ({
                              ...previous,
                              [group.projectId]: expanded,
                            }))
                          }
                        >
                          {sessions.map((session) => renderSession(session))}
                          {hidden > 0 ? (
                            <button
                              type="button"
                              className="sidebar-more"
                              onClick={() =>
                                setExpandedProjects((previous) => ({
                                  ...previous,
                                  [group.projectId]: true,
                                }))
                              }
                            >
                              {showMoreConversations(hidden)}
                            </button>
                          ) : null}
                          {showAll && group.sessions.length > PROJECT_PREVIEW_LIMIT ? (
                            <button
                              type="button"
                              className="sidebar-more"
                              onClick={() =>
                                setExpandedProjects((previous) => ({
                                  ...previous,
                                  [group.projectId]: false,
                                }))
                              }
                            >
                              Show less
                            </button>
                          ) : null}
                        </SidebarSection>
                      );
                    })}
                  </>
                ) : null}
                {!sidebarSections.pinnedSessions.length &&
                !sidebarSections.groups.length ? (
                  <div className="empty-session-list">
                    <p className="end-label">
                      {chat.ready
                        ? archived
                          ? "No archived conversations"
                          : mineOnly
                            ? "No conversations you joined"
                            : "No conversations yet"
                        : "Connecting…"}
                    </p>
                  </div>
                ) : null}
              </>
            )}
          </div>
          {sidebarTab === "scheduled" ? (
            <div className="sidebar-bucket-footer">
              <span>{`${enabledPromptJobs} ${enabledPromptJobs === 1 ? "task" : "tasks"} enabled`}</span>
              <button
                type="button"
                onClick={() => navigate("aiSchedules", { projectId: chat.projectId })}
              >
                Manage scheduled tasks ↗
              </button>
            </div>
          ) : null}
        </aside>
      ) : null}
      <main
        className={`conversation-main ${!chat.activeId ? "empty-conversation" : ""}`}
      >
        {isViewingScheduled && activeSessionSummary?.taskId ? (
          <div className="scheduled-context-banner" role="region" aria-label={displayCopy("Scheduled task details")}>
            <div className="scheduled-context-meta">
              <HarnessIcon name="clock" size={14} />
              <b data-i18n-skip={activeScheduleJob?.name || activeSessionSummary.title ? "" : undefined}>
                {activeScheduleJob?.name || activeSessionSummary.title || "AI scheduled task"}
              </b>
              {activeScheduleJob?.cron || activeScheduleJob?.intervalSec ? (
                <span>
                  · {activeScheduleJob.cron || `Every ${scheduleMinutes} ${scheduleMinutes === 1 ? "minute" : "minutes"}`}
                </span>
              ) : null}
              {activeScheduleJob?.sessionMode === "fixed" ? <span> · Keep the same conversation</span> : null}
            </div>
            <div className="scheduled-context-actions">
              <button
                type="button"
                className="scheduled-action-btn"
                disabled={runningScheduleId === activeSessionSummary.taskId || activeScheduleJob?.lastStatus === "running"}
                onClick={() => runScheduledJobNow(activeSessionSummary.taskId)}
              >
                <HarnessIcon
                  name={runningScheduleId === activeSessionSummary.taskId ? "arc-spinner" : "play"}
                  size={12}
                  motion={runningScheduleId === activeSessionSummary.taskId ? "busy" : "idle"}
                />
                {runningScheduleId === activeSessionSummary.taskId || activeScheduleJob?.lastStatus === "running"
                  ? "Running…"
                  : "Run once more now"}
              </button>
              <button
                type="button"
                className="scheduled-action-btn"
                onClick={() =>
                  navigate("aiSchedules", {
                    projectId: activeSessionSummary.projectId || chat.projectId,
                    action: "edit",
                    jobId: activeSessionSummary.taskId,
                  })
                }
              >
                Task settings
              </button>
              <button
                type="button"
                className="scheduled-action-btn"
                onClick={() =>
                  navigate("aiSchedules", {
                    projectId: activeSessionSummary.projectId || chat.projectId,
                    action: "executions",
                    jobId: activeSessionSummary.taskId,
                  })
                }
              >
                Run history ↗
              </button>
            </div>
          </div>
        ) : null}
        {chat.activeId ? (
          <MessageHistory
            key={chat.activeId}
            messages={messages}
            scroll={scroll}
            follow={follow}
            loading={!chat.session && !chat.error}
            earlier={!!chat.session?.messagesPartial}
            live={chat.live}
            busy={chat.busy}
            generation={chat.generation}
            renderMessage={(message, index) =>
                isProposalTimeout(message, messages[index - 1]) ? null : confirmationCaption(message, messages[index - 1]) ? (
                  <div
                    key={index}
                    className="confirmation-note"
                    data-message-index={index}
                  >
                    <HarnessIcon name="check" size={14} aria-hidden="true" />
                    {confirmationCaption(message, messages[index - 1])}
                  </div>
                ) : (
                  <article
                    key={index}
                    className={`message ${message.role}`}
                    data-message-index={index}
                  >
                    {message.role === "assistant" ? (
                      <AssistantTurn
                        message={message}
                        deferredActivity={message.activityRef ? {
                          sessionId: chat.session.id, index: messageBase + index,
                          activityRef: message.activityRef, loadActivity: chat.loadActivity,
                        } : null}
                        steps={activityForReply(
                          message,
                          chat.generation,
                          chat.live.activity,
                        )}
                        assets={artifactList}
                        projectId={chat.session?.projectId}
                        sessionId={chat.session?.id}
                        local={chat.local}
                        readOnly={chat.readOnly}
                        onCLIInstall={chat.adoptCLIInstall}
                      />
                    ) : null}
                    {message.role === "user" ? (
                    <div className="message-body">
                        <>
                          <div className="message-author">
                            <Avatar
                              person={authorFor(
                                message,
                                chat.session,
                                chat.users,
                              )}
                            />
                            <span data-i18n-skip="">
                              {
                                authorFor(message, chat.session, chat.users)
                                  .name
                              }
                            </span>
                            <MessageTime messages={messages} index={index} />
                          </div>
                          <div className="user-bubble" data-i18n-skip="">{message.content}</div>
                          {message.references?.length ? (
                            <div className="message-references">
                              {message.references.map((ref) => (
                                <span
                                  key={ref.type + ref.id}
                                  data-i18n-skip=""
                                  title={ref.type === "element" ? elementTitle(ref) : undefined}
                                >
                                  {ref.type === "element" ? (
                                    <HarnessIcon name="crosshair" size={12} />
                                  ) : (
                                    "@"
                                  )}
                                  {ref.name || ref.id}
                                </span>
                              ))}
                            </div>
                          ) : null}
                          <div className="user-actions">
                            {!chat.readOnly ? (
                              <>
                                <IconButton
                                  label="Edit message"
                                  disabled={chat.busy || !!chat.session?.messagesPartial}
                                  onClick={() =>
                                    setDialog({
                                      type: "edit",
                                      index,
                                      value: message.content,
                                      fork: false,
                                    })
                                  }
                                >
                                  <HarnessIcon name="edit" size={14} />
                                </IconButton>
                                <IconButton
                                  label="Branch from this message"
                                  disabled={chat.busy || !!chat.session?.messagesPartial}
                                  onClick={() =>
                                    setDialog({
                                      type: "edit",
                                      index,
                                      value: message.content,
                                      fork: true,
                                    })
                                  }
                                >
                                  <HarnessIcon name="branch" size={14} />
                                </IconButton>
                              </>
                            ) : null}
                            <CopyButton
                              value={message.content}
                              label="Copy message"
                            />
                          </div>
                        </>
                    </div>
                    ) : null}
                    {message.attachments?.length ? (
                      <div className="message-attachments">
                        {message.attachments.map((a) => {
                          const file = <Attachment key={a.id} attachment={a}
                            localPreviewURL={previews.uploaded.get(a.id)} sessionId={chat.session.id} onOpen={openArtifact} />;
                          if (!canPrepareWorkflowDraft || !isWorkflowDocument(a.name)) return file;
                          const saveDraft = displayCopy("Save as workflow draft");
                          return <div key={a.id} className="workflow-document">
                            {file}
                            <button type="button" disabled={uploading || chat.busy}
                              data-i18n-skip-attrs="aria-label"
                              aria-label={`${saveDraft} ${a.name}`} onClick={() => prepareWorkflowDraft({ attachment: a })}>
                              <HarnessIcon name="workflow" size={13} />
                              {saveDraft}
                            </button>
                          </div>;
                        })}
                      </div>
                    ) : null}
                    {message.role === "assistant" ? (
                      <>
                        <div className="message-drafts">
                          {artifactList
                            .filter((a) => a.draft && a.messageIndex === messageBase + index)
                            .map((a) => (
                              <DraftCard
                                key={a.id}
                                artifact={a}
                                context={operationContext}
                                onApply={chat.readOnly ? null : chat.applyDraft}
                                onDecide={
                                  chat.readOnly
                                    ? null
                                    : (messageIndex, draftIndex, decision) =>
                                        chat.decideProposal(messageIndex, draftIndex, decision, approval)
                                }
                                onPreview={openArtifact}
                              />
                            ))}
                        </div>
                        <div className="message-actions">
                          <MessageTime messages={messages} index={index} />
                          <CopyButton
                            value={copiedReply(
                              message,
                              chat.generation,
                              chat.live.activity,
                            )}
                            label="Copy reply"
                          />
                          <MessageInfo message={message} sessionExecutor={chat.session?.executor} />
                          {!chat.local && !chat.readOnly && message.generationId && !message.failure ? <GenerationDiagnostics sessionId={chat.session.id} generationId={message.generationId} compact /> : null}
                        </div>
                      </>
                    ) : null}
                  </article>
                )
            }
          >
              {/* The live reply belongs right under its question. Alerts stay
                  last, so a finished reply does not jump above them. */}
              {chat.busy ? (
                <LiveMessage live={chat.live} generation={chat.generation} local={chat.local} readOnly={chat.readOnly} hasKnowledgeRefs={Boolean(chat.knowledgeRefs?.length || chat.session?.knowledgeRestricted)} approvals={approvals.items} />
              ) : chat.generation &&
                !generationStored(messages, chat.generation) &&
                !["completed", "running"].includes(chat.generation.status) &&
                !messages.at(-1)?.unfinished &&
                (chat.live.activity?.length || chat.live.answer) ? (
                <LiveMessage
                  live={chat.live}
                  generation={chat.generation}
                  finished
                  local={chat.local}
                  readOnly={chat.readOnly}
                  hasKnowledgeRefs={Boolean(chat.knowledgeRefs?.length || chat.session?.knowledgeRestricted)}
                />
              ) : null}
              <NativeApprovalPanel approvals={approvals} onChange={() => {
                if (follow.current && scroll.current)
                  scroll.current.scrollTop = scroll.current.scrollHeight;
              }} />
              {!chat.local && !chat.busy && chat.generation?.failure && !messages.some((m) => m.generationId === chat.generation.id && m.failure) ? <GenerationDiagnostics sessionId={chat.session?.id} generationId={chat.generation.id} failure={chat.generation.failure} onCLIInstall={chat.adoptCLIInstall} readOnly={chat.readOnly} /> : null}
              {!chat.local && !chat.readOnly && !chat.busy && chat.generation?.id && chat.generation.status === "cancelled" && !chat.generation.failure && !messages.some((m) => m.generationId === chat.generation.id) ? <GenerationDiagnostics sessionId={chat.session?.id} generationId={chat.generation.id} compact /> : null}
              <RunAlerts
                runs={conversationRuns}
                user={chat.user}
                users={chat.users}
                readOnly={chat.readOnly}
                onChanged={() => setRunsRefresh((n) => n + 1)}
                onOpenNode={(run, nodeId) =>
                  openArtifact({
                    kind: "run",
                    id: run.id,
                    runId: run.id,
                    name: run.workflowSnapshot?.name || "LOOP runs",
                    nodeId,
                  })
                }
                onAsk={(item) => {
                  setText(
                    `Step "${item.nodeName}" of run ${item.runId} is ${item.kind === "failed" ? "failed" : "waiting for approval"}. Help me diagnose where it is stuck, why it happened, and who needs to take action.`,
                  );
                  document
                    .querySelector('textarea[aria-label="Message"]')
                    ?.focus();
                }}
              />
          </MessageHistory>
        ) : (
          <HomeWelcome />
        )}
        <div className="composer-region">
          <div className="composer-column">
            {chat.error && !(chat.generation?.failure && chat.error === chat.generation.error) ? (
              <div className={cliInstalled ? "chat-error cli-install-success" : "chat-error"}>
                <span role={cliInstalled ? "status" : "alert"}>{displayCLIInstallNotice(chat.error)}</span>
                <CredentialAction text={chat.error} />
                <CLIInstallAction text={chat.error} onResult={chat.adoptCLIInstall} />
                <IconButton label="Dismiss notice" onClick={() => chat.setError("")}>
                  <HarnessIcon name="close" size={15} />
                </IconButton>
              </div>
            ) : null}
            {chat.missingServerCLI && !chat.busy && (!chat.error || cliInstalled) && !chat.readOnly ? (
              <div className="runtime-cli-notice">
                <HarnessIcon name="terminal" size={16} aria-hidden="true" />
                <span role="status" data-i18n-skip="">
                  {`${chat.missingServerCLI.name} is not installed on the platform server.${chat.missingServerCLI.serverInstallable ? "" : " Ask an administrator to install it."}`}
                </span>
                {chat.missingServerCLI.serverInstallable ? (
                  <CLIInstallAction
                    key={chat.missingServerCLI.id}
                    executor={{ engine: chat.missingServerCLI.id, label: chat.missingServerCLI.name }}
                    onResult={chat.adoptCLIInstall}
                  />
                ) : null}
              </div>
            ) : null}
            {needsExecutor ? (
              <div className="credential-notice" role="status">
                <HarnessIcon name="terminal" size={16} aria-hidden="true" />
                <span>Add an executor to start chatting</span>
                <button
                  type="button"
                  onClick={() => openCredentialSettings("executors")}
                >
                  Add executor
                </button>
              </div>
            ) : null}
            {chat.readOnly ? (
              <div className="readonly-notice" role="status">
                <HarnessIcon name="eye" size={16} aria-hidden="true" />
                <span>
                  {uiText("You aren't a member of “", "This conversation is read-only. Join ")}
                  <span data-i18n-skip="">{projectName}</span>
                  {uiText("”, so this conversation is read-only. Join the project to continue.", " to reply.")}
                </span>
              </div>
            ) : (
              <>
                {issueUnavailable ? (
                  <div className="linked-issue-notice">
                    <div className="linked-issue-notice-main">
                      <span className="linked-issue-notice-icon" aria-hidden="true">
                        <HarnessIcon name="warning" size={14} interactive={false} />
                      </span>
                      <span className="linked-issue-notice-text" role="status">
                        The linked requirement is unavailable. You can keep chatting.
                      </span>
                    </div>
                    <div className="linked-issue-notice-actions">
                      <button
                        type="button"
                        className="linked-issue-unlink"
                        disabled={!canManageIssue || unlinkingIssue}
                        title={!canManageIssue && chat.busy ? "Available once the reply finishes" : undefined}
                        onClick={() => void unlinkIssue()}
                      >
                        {unlinkingIssue ? "Unlinking…" : "Unlink"}
                      </button>
                      <button
                        type="button"
                        className="linked-issue-relink"
                        disabled={!canManageIssue || unlinkingIssue}
                        title={!canManageIssue && chat.busy ? "Available once the reply finishes" : undefined}
                        onClick={manageIssue}
                        aria-haspopup="dialog"
                      >
                        Link another requirement
                      </button>
                    </div>
                  </div>
                ) : null}
                <div
                  className="composer-stack"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void upload([...e.dataTransfer.files]);
                  }}
                >
                  {isWorkflowDraftRequest ? (
                    <p className="home-starter-guidance" role="status">This message drafts a LOOP for you to review. After you check it, you can save it in the flow designer.</p>
                  ) : null}
                  {!conversationStarted ? (
                  <div className="composer-context">
                    <ExecutionMachinePicker chat={chat} onManage={() => navigate("runners")} />
                    <ChevronRightSmall />
                    <div className="menu-anchor">
                      <button
                        ref={projectPicker}
                        className={`context-pill project-picker${chat.projectId ? "" : " is-unset"}`}
                        title={`Requirements, repositories, roles, and LOOPs switch with the project. ${displayCopy(conversationVisibility)}`}
                        aria-label="Select project"
                        aria-haspopup="listbox"
                        aria-expanded={menu?.type === "project"}
                        onClick={() =>
                          setMenu(
                            menu?.type === "project" ? null : { type: "project" },
                          )
                        }
                      >
                        <HarnessIcon name="folder" size={14} />
                        <span data-i18n-skip={chat.projectId ? "" : undefined}>
                          {chat.projectId
                            ? projectName
                            : chat.activeId
                              ? "Link a project"
                              : "Select project"}
                        </span>
                        <HarnessIcon name="chevron-down" size={12} />
                      </button>
                      <SelectMenu
                        open={menu?.type === "project"}
                        label="Projects"
                        value={chat.projectId}
                        options={projectOptions}
                        onSelect={chooseProject}
                        onClose={closeMenu}
                        anchorRef={projectPicker}
                        searchable
                        emptyText="No matching projects"
                        actions={projectActions}
                      />
                    </div>
                    {showEnvironmentPicker && chat.projectId ? <ChevronRightSmall /> : null}
                    {!chat.local && !chat.readOnly && chat.projectId && !chat.sandboxLocked ? <button className="context-pill knowledge-picker" type="button" title="Link my knowledge: answers in this conversation search the selected personal connectors, read-only" aria-label="Link my knowledge" onClick={()=>window.editKnowledgeRefs(chat.projectId,chat.knowledgeRefs,chat.saveKnowledgeRefs)}><HarnessIcon name="layers" size={13} interactive={false} /><span>Knowledge{chat.knowledgeRefs?.length ? " · "+chat.knowledgeRefs.length : ""}</span><HarnessIcon name="chevron-down" size={12} interactive={false} /></button> : null}
                {showEnvironmentPicker ? <SandboxPicker chat={chat} onCreate={() => navigate("sandboxes", { action: "create", projectId: chat.projectId })} /> : null}
                  </div>
                  ) : null}
                  <QueuedMessages
                  items={chat.queue}
                  steering={chat.steering}
                  held={chat.queueHeld}
                  busy={chat.busy}
                  readOnly={chat.readOnly}
                  onEdit={editQueued}
                  onRemove={chat.removeQueued}
                  onResume={chat.resumeQueue}
                  onSendNow={chat.sendNow}
                />
                <div className="composer">
                  {attachments.length || pendingAttachments.length ? (
                    <div className="composer-attachments">
                      {pendingAttachments.map((a) => (
                        <span
                          key={a.id}
                          className="composer-attachment-thumb is-uploading"
                          title={`Uploading ${a.name}`}
                        >
                          <span className="composer-attachment-preview">
                            <img src={a.previewURL} alt={a.name} />
                          </span>
                          <span className="composer-attachment-progress" />
                        </span>
                      ))}
                      {attachments.map((a) => {
                        const image = a.mimeType?.startsWith("image/");
                        const url = composerPreviewURL(a);
                        return image ? (
                          <span key={a.id} className="composer-attachment-thumb">
                            <button
                              type="button"
                              className="composer-attachment-preview"
                              title={`${a.name} · Click to view full image`}
                              aria-label={`View image ${a.name}`}
                              onClick={() =>
                                setImagePreview({ src: url, name: a.name })
                              }
                            >
                              <img src={attachmentThumbnailURL(url, a.mimeType)} alt={a.name} />
                            </button>
                            <button
                              type="button"
                              className="composer-attachment-remove"
                              aria-label={`Remove ${a.name}`}
                              title={`Remove ${a.name}`}
                              onClick={() => removeAttachment(a)}
                            >
                              <HarnessIcon name="close" size={11} />
                            </button>
                          </span>
                        ) : (
                          <span
                            key={a.id}
                            className="composer-attachment-file"
                          >
                            <HarnessIcon name="paperclip" size={13} />
                            <span className="composer-attachment-name">
                              {a.name}
                            </span>
                            {a.size ? (
                              <small>{formatFileSize(a.size)}</small>
                            ) : null}
                            <button
                              aria-label={`Remove ${a.name}`}
                              onClick={() => removeAttachment(a)}
                            >
                              <HarnessIcon name="close" size={13} />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                  <ReferenceInput
                    ref={referenceInput}
                    editorRef={input}
                    projectId={chat.projectId}
                    text={text}
                    references={references}
                    mention={mention}
                    onMentionChange={setMention}
                    onChange={({ text: nextText, references: nextReferences }) => {
                      setText(nextText);
                      setReferences(nextReferences);
                    }}
                    onError={(message) => chat.setError(message)}
                    issueId={chat.issueId}
                    issueUnavailable={issueUnavailable}
                    canManageIssue={canManageIssue}
                    onManageIssue={manageIssue}
                    textareaProps={{
                      "aria-label": "Message",
                      rows: 2,
                      placeholder: chat.activeId ? "Tell me what you want to do next" : "Share an idea, or hand me something to do",
                      onInput: (e) => {
                        e.target.style.height = "auto";
                        e.target.style.height = Math.min(e.target.scrollHeight, 220) + "px";
                      },
                      onPaste: (e) => {
                        const files = [...e.clipboardData.items]
                          .filter((i) => i.kind === "file")
                          .map((i) => i.getAsFile())
                          .filter(Boolean);
                        if (files.length) {
                          e.preventDefault();
                          void upload(files);
                        }
                      },
                      onKeyDown: (e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          void submit();
                        }
                      },
                    }}
                  />
                  <footer className="composer-toolbar">
                    <div className="menu-anchor">
                      <IconButton
                        label="Add"
                        disabled={uploading}
                        aria-haspopup="menu"
                        aria-expanded={menu?.type === "add"}
                        onClick={() =>
                          setMenu(menu?.type === "add" ? null : { type: "add" })
                        }
                      >
                        <HarnessIcon name="plus" size={20} />
                      </IconButton>
                      {menu?.type === "add" ? (
                        <Menu
                          label="Add to message"
                          className="above"
                          onClose={closeMenu}
                        >
                          <button
                            role="menuitem"
                            title={conversationVisibility}
                            onClick={() => {
                              fileInput.current.click();
                              closeMenu();
                            }}
                          >
                            <HarnessIcon name="paperclip" size={15} />
                            Upload an image or file
                          </button>
                          <button role="menuitem" onClick={() => {
                            referenceInput.current?.openReferences();
                            closeMenu();
                          }}>
                            <HarnessIcon name="connector" size={15} />
                            Reference a project asset
                          </button>
                          {canPrepareWorkflowDraft ? <button role="menuitem" onClick={() => prepareWorkflowDraft()}>
                            <HarnessIcon name="workflow" size={15} />
                            Draft a LOOP from a SOP file
                          </button> : null}
                          <button role="menuitem" onClick={() => {
                            closeMenu();
                            setDialog({ type: "advanced" });
                          }}>
                            <HarnessIcon name="settings" size={15} />
                            Advanced settings
                          </button>
                        </Menu>
                      ) : null}
                    </div>
                    <input
                      ref={fileInput}
                      type="file"
                      multiple
                      hidden
                      onChange={(e) => {
                        void upload([...e.target.files]);
                        e.target.value = "";
                      }}
                    />
                    {hasComposerExecutor && chat.executors.length > 0 && !pinnedExecutor && !chat.submitting ? (
                      <PermissionPicker
                        label="CLI"
                        disabled={composerLoading}
                        options={chat.executors.map((executor) => {
                          const brand = engineBrand(executor.id);
                          return {
                            ...executor,
                            glyph: hasProviderLogo(brand)
                              ? <ModelProviderIcon brand={brand} size={16} />
                              : null,
                          };
                        })}
                        value={chat.executor}
                        onSelect={(id) => {
                          chat.setExecutor(id);
                          input.current?.focus();
                        }}
                        open={menu?.type === "executor"}
                        onOpenChange={(open) => setMenu(open ? { type: "executor" } : null)}
                      />
                    ) : null}
                    <ModelPicker
                      models={hasComposerExecutor ? chat.models : []}
                      disabled={composerLoading || !hasComposerExecutor}
                      value={chat.model}
                      label={modelLabel}
                      credentialSource={chat.modelCredentialSource}
                      credentialAction={modelCredentialAction}
                      onCustomModel={chat.canEnterCustomModel ? (id) => chat.setModel(`${chat.executor}:${id}`) : undefined}
                      open={menu?.type === "model"}
                      onOpenChange={(open) => setMenu(open ? { type: "model" } : null)}
                      onSelect={(id) => {
                        chat.setModel(id);
                        input.current?.focus();
                      }}
                    />
                    <PermissionPicker
                      label="Reasoning effort"
                      disabled={composerLoading || !hasComposerExecutor}
                      options={effortOptions(selectedModel)}
                      value={chat.effort}
                      onSelect={chat.setEffort}
                      open={menu?.type === "effort"}
                      onOpenChange={(open) => setMenu(open ? { type: "effort" } : null)}
                    />
                    <PermissionPicker
                      disabled={sessionLoading || isWorkflowDraftRequest}
                      value={isWorkflowDraftRequest ? "confirm" : approval}
                      onSelect={setApproval}
                      open={menu?.type === "approval"}
                      onOpenChange={(open) => setMenu(open ? { type: "approval" } : null)}
                    />
                    <span className="toolbar-spacer" />
                    {uploading ? (
                      <span className="upload-status">Uploading…</span>
                    ) : null}
                    {chat.busy ? (
                      <button
                        className="send-button stop"
                        aria-label="Stop generating"
                        title="Stop and keep what was already generated. Queued messages wait."
                        disabled={
                          chat.submitting || chat.stopping || chat.generation?.status !== "running"
                        }
                        onClick={chat.stop}
                      >
                        <HarnessIcon name="chat-stop" size={14} />
                      </button>
                    ) : null}
                    {!chat.busy || text.trim() || attachments.length ? (
                      <button
                        className="send-button"
                        aria-label={chat.busy ? "Queue message" : "Send message"}
                        title={chat.busy ? "Sends automatically when the current reply finishes" : undefined}
                        disabled={
                          !chat.ready ||
                          !!chat.session?.messagesPartial ||
                          !hasComposerExecutor ||
                          !!chat.missingServerCLI ||
                          chat.submitting ||
                          chat.machineSaving ||
                          composerLoading ||
                          (!text.trim() && !attachments.length) ||
                          uploading
                        }
                        onClick={submit}
                      >
                        <HarnessIcon name="chat-send" size={20} />
                      </button>
                    ) : null}
                  </footer>
                </div>
                </div>
              </>
            )}
          </div>
        </div>
        {!chat.activeId && !chat.readOnly ? (
          <section className="home-starters" aria-label="Ways to start">
            <div className="home-starter-grid">
              {homeStarters.map((starter, index) => (
                <button
                  type="button"
                  className={`home-starter home-starter-${starter.tone}`}
                  data-starter={starter.id}
                  key={starter.id || starter.title}
                  style={{ "--card-index": index }}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
                    e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
                  }}
                  onClick={() => handleStarter(starter)}
                >
                  <span className="home-starter-top">
                    <span className="home-starter-icon">
                      <HarnessIcon name={starter.icon} size={20} />
                    </span>
                    <span className="home-starter-index" aria-hidden="true">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <HarnessIcon
                      name="chevron-right"
                      className="home-starter-arrow"
                      size={16}
                      aria-hidden="true"
                    />
                  </span>
                  <strong>{starter.title}</strong>
                  <span className="home-starter-description">
                    {starter.description}
                  </span>
                  <span className="home-starter-action">
                    {starter.id === "quick-access" && completedSetupProject && completedSetupProject === chat.projectId
                      ? "This project is set up · View settings"
                      : starter.id === "quick-access" && currentProject?.workflowId && currentProject?.defaultRepositoryId
                        ? "Repository and LOOP already linked · View settings"
                      : currentStarter?.id === starter.id
                        ? "Filled in · Add details and send"
                        : !chat.projectId && starter.id !== "quick-access"
                          ? "Select a project first"
                          : starter.action}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </main>
      {artifactPresence.mounted ? (
        <ArtifactPanel
          open={artifactPanelVisible}
          operationContext={operationContext}
          artifacts={artifactList}
          runs={conversationRuns}
          selected={
            artifactList.find((a) => a.id === selectedArtifact?.id) ||
            selectedArtifact
          }
          setSelected={setSelectedArtifact}
          chat={chat}
          view={panelView}
          onViewChange={setPanelView}
          workspaceChanges={workspaceChanges}
          workspaceRunId={workspaceRunId}
          browserRequest={browserRequest}
          onBrowserRequestHandled={browserRequestHandled}
          onAddElement={chat.readOnly ? null : addElementReference}
          onPrepareWorkflowDraft={canPrepareWorkflowDraft && !chat.busy && !uploading ? prepareWorkflowDraft : null}
          onClose={() => setPanel(false)}
        />
      ) : null}
      <IssueContext
        chat={chat}
        open={issueContextOpen}
        onClose={() => {
          setIssueContextOpen(false);
          requestAnimationFrame(() => input.current?.focus());
        }}
        hideTrigger
      />
      {dialog?.type === "rename" ? (
        <RenameSessionDialog
          key={dialog.session.id}
          session={dialog.session}
          rename={chat.rename}
          onClose={() => setDialog((current) => current === dialog ? null : current)}
        />
      ) : dialog ? (
        <Dialog
          title={
            {
              search: "Search conversations",
              delete: "Delete conversation",
              edit: dialog.fork ? "Create a branch" : "Edit message",
              settings: "Settings",
              advanced: "Advanced settings",
            }[dialog.type]
          }
          onClose={closeDialog}
          footer={
            ["edit", "delete"].includes(dialog.type) ? (
              <>
                <button className="quiet-button" onClick={closeDialog}>
                  Cancel
                </button>
                <button
                  className={
                    dialog.type === "delete"
                      ? "danger-button"
                      : "primary-button"
                  }
                  onClick={async () => {
                    if (dialog.type === "delete") {
                      await chat.remove(dialog.session.id);
                      closeDialog();
                    } else {
                      const stored = await chat.edit(
                        dialog.index,
                        dialog.value,
                        dialog.fork,
                      );
                      if (stored) {
                        closeDialog();
                        const mode = normalizeApprovalMode(readApproval(sessionApprovalScope(stored)).mode);
                        await chat.regenerate(stored, mode);
                      }
                    }
                  }}
                  disabled={dialog.type !== "delete" && !dialog.value?.trim()}
                >
                  {dialog.type === "delete"
                    ? "Delete"
                    : dialog.fork
                      ? "Create and continue"
                      : "Save and regenerate"}
                </button>
              </>
            ) : dialog.type === "advanced" ? (
              <button className="primary-button" onClick={closeDialog}>Done</button>
            ) : null
          }
        >
          {dialog.type === "search" ? (
            <>
              <label className="dialog-search">
                <HarnessIcon name="search" size={17} />
                <input
                  autoFocus
                  aria-label="Search titles, projects or messages"
                  placeholder="Search titles, projects or messages"
                  maxLength={120}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </label>
              <p className="session-search-scope">Searches every conversation you can see: personal, project and archived.</p>
              {canSearchMessages && !transcriptResult ? <p className="session-search-scope" role="status">Searching messages…</p> : null}
              {transcriptResult?.failed ? <p className="session-search-scope" role="alert">Message search failed. Showing title and project matches. Edit the query to try again.</p> : null}
              <div className="search-results">
                {searchGroups.map((group) => (
                  <section
                    key={group.projectId}
                    aria-label={`Search results in ${group.name}`}
                  >
                    <div className="date-label" data-i18n-skip={group.projectId ? "" : undefined}>{group.name}</div>
                    {group.sessions.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          chat.open(s.id);
                          closeDialog();
                        }}
                      >
                        <HarnessIcon name="new-request" size={16} />
                        <span>
                          <span
                            key={sessionName(s) ? "named" : "default"}
                            data-i18n-skip={sessionName(s) ? "" : undefined}
                          >
                            {sessionName(s) || "New chat"}
                          </span>
                          <small>
                            <span data-i18n-skip={s.projectId ? "" : undefined}>
                              {sessionProjectName(s.projectId, chat.projects)}
                            </span>
                            {s.archived ? " · Archived" : ""}
                            {messageMatches.has(s.id) ? " · Matched in the message" : ""}
                          </small>
                        </span>
                      </button>
                    ))}
                  </section>
                ))}
                {!searchGroups.length && (!canSearchMessages || transcriptResult) ? (
                  <p className="end-label">No matching conversations</p>
                ) : null}
              </div>
            </>
          ) : dialog.type === "delete" ? (
            <p>
              {uiText(
                <>Delete the chat “<span data-i18n-skip="">{dialog.session.title}</span>”? Requirements in this conversation that don't have an MR yet are deleted too. Requirements that already have an MR, and saved LOOPs, are kept.</>,
                <>Delete conversation “<span data-i18n-skip="">{dialog.session.title}</span>”? Unsubmitted requirements created in this chat will also be deleted; requirements with a PR/MR and saved LOOPs are kept.</>,
              )}
            </p>
          ) : dialog.type === "edit" ? (
            <>
              <textarea
                className="edit-message"
                autoFocus
                value={dialog.value}
                onChange={(e) =>
                  setDialog({ ...dialog, value: e.target.value })
                }
              />
              <p className="muted">
                {dialog.fork
                  ? "Creates a separate branch and keeps the original conversation."
                  : "The conversation after this message is regenerated. Platform actions that already ran are not undone."}
              </p>
            </>
          ) : dialog.type === "advanced" ? (
            <>
              <p className="muted">The project environment is used automatically. These settings only change your view.</p>
              <label className="settings-row">
                <span>Show the runtime picker</span>
                <HarnessSelect
                  ariaLabel="Advanced runtime options"
                  value={showEnvironmentPicker ? "show" : "hide"}
                  onChange={(e) => changeEnvironmentVisibility(e.target.value === "show")}
                  options={[{ value: "hide", label: "Hidden (default)" }, { value: "show", label: "Show" }]}
                />
              </label>
              <p className="muted">When shown, the runtime sits next to the project. Hiding it does not change the environment or workspace already chosen.</p>
            </>
          ) : dialog.type === "settings" ? (
            <>
              <label className="settings-row">
                <span>Appearance</span>
                <HarnessSelect
                  value={theme}
                  ariaLabel="Appearance"
                  onChange={(e) => setTheme(e.target.value)}
                  options={THEME_OPTIONS}
                />
              </label>
              <button
                className="settings-row"
                onClick={() => navigate("settings")}
              >
                <span>Personal settings and model credentials</span>
                <ChevronRightSmall />
              </button>
              <button
                className="settings-row"
                onClick={() => navigate("runners")}
              >
                <span>Runners</span>
                <ChevronRightSmall />
              </button>
              <small className="muted">
                {chat.user?.chineseName || chat.user?.loginName}
              </small>
            </>
          ) : null}
        </Dialog>
      ) : null}
      {imagePreview ? (
        <ImageLightbox
          src={imagePreview.src}
          alt={imagePreview.name}
          onClose={() => setImagePreview(null)}
        />
      ) : null}
      <QuickAccessWizard
        open={quickAccessOpen}
        user={chat.user}
        projects={chat.projects}
        projectId={chat.projectId}
        defaultModel={chat.model}
        sponsoredModel={chat.sponsoredModel}
        sponsoredModels={chat.sponsoredModels}
        onClose={closeQuickAccess}
        onOpenView={(view) => navigate(view)}
        onCredentialsSaved={chat.refreshCredentials}
        onCompleted={async (nextProjectId) => {
          await chat.refresh();
          if (nextProjectId) {
            await chat.selectProject(nextProjectId);
            setCompletedSetupProject(nextProjectId);
          }
        }}
      />
    </div>
    </AgentBrowserLinks.Provider>
  );
}
function ChevronRightSmall() {
  return (
    <HarnessIcon name="chevron-right" size={14} className="small-chevron" />
  );
}
