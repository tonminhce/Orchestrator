package httpapi

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"slices"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/locale"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
)

// A conversation workspace is an environment, not a checkout: Main Bot picks
// the sandbox profile (or workspaceRunId to bind a same-project LOOP run or an
// earlier workspace of this conversation on the same execution machine). Empty
// workspaces start empty so the agent clones, branches, commits and pushes with
// its own git using the requester's Git credentials.
const workspaceOpenSchema = `{"type":"object","properties":{"sandboxProfileId":{"type":"string","maxLength":128,"description":"Runtime environment (sandbox profile) ID; used to open or switch back to this conversation's own workspace in that environment. Omit to reuse the current workspace's environment (or, if none exists, the session setting, preferred AI assistant setting, or generic-docker). When passing workspaceRunId to attach to an existing workspace/LOOP, its originally frozen sandbox environment is reused—do not pass a different sandboxProfileId"},"workspaceRunId":{"type":"string","maxLength":128,"description":"Optional: same-project LOOP run ID (or earlier workspace ID opened by this conversation) to attach to directly. Must be on the same execution machine as this conversation: binds and operates directly on that original workspace (including uncommitted changes and intermediate artifacts, and allows returning to the LOOP afterward to rerun or continue later nodes; recycled workspaces restore from snapshot automatically; passing a child LOOP resolves to its parent workspace). Omit when continuing in the current workspace or switching only this conversation's own environment"}},"additionalProperties":false}`

func workspaceOpenDescriptor() agentToolDescriptor {
	return agentToolDescriptor{
		Name:        "workbench_workspace_open",
		Description: "Enter workspace mode: open this conversation's workspace in the specified runtime environment (sandbox profile), or attach directly to the original workspace of a same-project LOOP run, then work with native CLI file, patch, and command tools. Call this when reading or editing code, running commands, building, or accessing GitHub or GitLab (inspecting/opening/merging/commenting on PRs/MRs, etc.). A newly opened regular workspace is an empty writable directory where you can create files, run commands, and preview outputs. For existing repositories, run git clone, create branches, commit, push, and open PRs/MRs yourself. To continue work in the original workspace of a historical/paused LOOP from an ordinary new conversation (preserving uncommitted changes and artifacts, with support for rerunning or continuing nodes in the original LOOP afterward), pass workspaceRunId to attach directly (must be on the same execution machine; recycled snapshots restore automatically; deleting this conversation does not delete the borrowed LOOP workspace). The platform configures Git using the current speaker's personal credentials (HTTPS auto-authentication for configured hosts, personal SSH keys for SSH), and gh and glab receive per-host tokens (install them yourself if absent from the environment); other APIs can obtain tokens per host via git credential fill. Never print, echo, or write any tokens. A conversation has at most one active workspace at a time: pass no arguments or the same environment to keep the current workspace, or pass a different sandboxProfileId to switch; unbound workspaces save snapshots and reclaim when idle. When handoff=true is returned, reply only with \"Okay.\" and end this phase—the platform will resume the same native session inside the workspace. GitHub PRs or GitLab MRs opened in a project conversation are automatically registered on the requirement and tracked for merge at the end of the turn. Subagents cannot call this tool.",
		InputSchema: json.RawMessage(workspaceOpenSchema),
		Kind:        "workspace",
	}
}

// workspaceOpenDescriptorFor lists the environments this conversation may
// choose from, so the model can pick without extra lookups.
func (h *agentToolGateway) workspaceOpenDescriptorFor(s *AgentToolSession) agentToolDescriptor {
	d := workspaceOpenDescriptor()
	var b strings.Builder
	b.WriteString(d.Description)
	if fixed := strings.TrimSpace(s.SandboxProfileID); fixed != "" {
		fmt.Fprintf(&b, "\n\nThe user specified runtime environment %s in advanced settings; do not pass sandboxProfileId.", fixed)
	} else {
		choices, preferred := h.conversationSandboxChoices(s)
		fmt.Fprintf(&b, "\n\nAvailable runtime environments (sandboxProfileId, %s):", workspaceSandboxGuide(choices, preferred))
		for _, profile := range choices {
			name := profile.Name
			if profile.Driver != "" && profile.Driver != domain.SandboxDriverDocker {
				name += ", " + profile.Driver + " sandbox"
			}
			if toolchain := strings.TrimSpace(profile.Toolchain); toolchain != "" {
				name += " · " + toolchain
			}
			fmt.Fprintf(&b, "\n- %s: %s", profile.ID, truncateRunes(name, 80))
		}
	}
	if s.ProjectID == "" {
		b.WriteString("\n\nPersonal conversations can open a writable workspace directly using shared runtime environments. workspaceRunId can only switch back to workspaces previously opened in this conversation.")
	} else if repos := workspaceRepositoryHints(h.repo, s.ProjectID); len(repos) > 0 {
		catalog := jsonObject(repos)
		if len(catalog) <= workspaceRepositoryInlineBytes {
			b.WriteString("\n\nRegistered repositories for the current project (JSON data for git clone reference)\n" + catalog)
		} else {
			b.WriteString("\n\nYou can read the full project repository list after entering the workspace.")
		}
	}
	d.Description = b.String()
	return d
}

// conversationSandboxKind folds a sandbox driver into the kinds a user can
// prefer for conversation workspaces.
func conversationSandboxKind(profile domain.SandboxProfile) string {
	switch strings.TrimSpace(profile.Driver) {
	case "", domain.SandboxDriverDocker:
		return domain.SandboxDriverDocker
	}
	return domain.SandboxDriverNative
}

// conversationSandboxChoices lists the environments the agent may open for
// this conversation, sandboxes of the speaker's preferred kind first, and the
// one it should use by default: empty without a preference or a sandbox of
// that kind.
func (h *agentToolGateway) conversationSandboxChoices(s *AgentToolSession) ([]domain.SandboxProfile, string) {
	choices := h.repo.ConversationSandboxes(s.ProjectID)
	nativeAvailable := runtime.NativeSandboxAvailable
	if s.ExecutionRunnerID != "" {
		runner, _ := h.repo.Runner(s.ExecutionRunnerID)
		nativeAvailable = runner.SupportsNativeSandbox
	}
	choices = slices.DeleteFunc(choices, func(profile domain.SandboxProfile) bool {
		return conversationSandboxKind(profile) == domain.SandboxDriverNative && !nativeAvailable(profile.Driver)
	})
	prefer := h.repo.AssistantPreferences(s.UserID).WorkspaceDriver
	if prefer == "" {
		return choices, ""
	}
	rank := func(profile domain.SandboxProfile) int {
		switch {
		case conversationSandboxKind(profile) != prefer:
			return 2
		case profile.ID == repo.DefaultSandboxProfileID:
			return 0
		}
		return 1
	}
	slices.SortStableFunc(choices, func(a, b domain.SandboxProfile) int { return rank(a) - rank(b) })
	if len(choices) == 0 || rank(choices[0]) == 2 {
		return choices, ""
	}
	return choices, choices[0].ID
}

func workspaceSandboxGuide(choices []domain.SandboxProfile, preferred string) string {
	for _, profile := range choices {
		if profile.ID != preferred {
			continue
		}
		if conversationSandboxKind(profile) == domain.SandboxDriverNative {
			return fmt.Sprintf("User prefers the native sandbox in AI assistant settings (lightweight OS isolation on the runner using toolchains installed on the runner): use %s for new workspaces when there are no special requirements, and switch only if the required language or toolchain is available only in another environment", preferred)
		}
		return fmt.Sprintf("User prefers the Docker sandbox in AI assistant settings: use %s for new workspaces when there are no special requirements, and switch only if the required language or toolchain is available only in another environment", preferred)
	}
	return "Choose based on the language and toolchain needed for the task; use generic-docker if unsure"
}

type workspaceRepositoryHint struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	CloneURL       string `json:"cloneUrl,omitempty"`
	WebURL         string `json:"webUrl,omitempty"`
	DefaultBranch  string `json:"defaultBranch,omitempty"`
	ProjectDefault bool   `json:"projectDefault,omitempty"`
}

func workspaceRepositoryHints(store *repo.Store, projectID string) []workspaceRepositoryHint {
	project, _ := store.Project(projectID)
	return projectRepositoryHints(store.Repositories(), projectID, strings.TrimSpace(project.DefaultRepositoryID))
}

func projectRepositoryHints(all []domain.Repository, projectID, defaultRepositoryID string) []workspaceRepositoryHint {
	repositories := projectRepositories(all, projectID)
	hints := make([]workspaceRepositoryHint, 0, len(repositories))
	for _, r := range repositories {
		hint := workspaceRepositoryHint{
			ID: r.ID, Name: r.Name, CloneURL: workspaceRepositoryURL(r.CloneURL), DefaultBranch: strings.TrimSpace(r.DefaultBranch),
			ProjectDefault: defaultRepositoryID != "" && r.ID == defaultRepositoryID,
		}
		if hint.CloneURL == "" {
			hint.WebURL = workspaceRepositoryURL(r.WebURL)
		}
		hints = append(hints, hint)
	}
	slices.SortFunc(hints, func(a, b workspaceRepositoryHint) int {
		return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID))
	})
	return hints
}

// Network URLs in model input need only the base address. Older records
// may have signed query strings or fragments in addition to URL userinfo.
func workspaceRepositoryURL(raw string) string {
	base := strings.TrimSpace(raw)
	separator := strings.Index(base, "://")
	if separator < 0 {
		return base
	}
	prefix, err := url.Parse(base[:separator+3])
	if err != nil || prefix.Scheme == "" {
		return base
	}
	// Git treats these characters in file:// paths as part of the filename.
	if prefix.Scheme != "file" {
		if i := strings.IndexAny(base, "?#"); i >= 0 {
			base = base[:i]
		}
	}
	if _, err := url.Parse(base); err != nil {
		return ""
	}
	return domain.StripURLCredentials(base)
}

type workspaceOpenChoice struct {
	SandboxID      string
	WorkspaceRunID string
}

func parseWorkspaceOpenChoice(args map[string]any) (workspaceOpenChoice, error) {
	choice := workspaceOpenChoice{}
	for key := range args {
		if key != "sandboxProfileId" && key != "workspaceRunId" {
			return choice, fmt.Errorf("workbench_workspace_open accepts only sandboxProfileId and optional workspaceRunId: regular workspaces no longer pre-checkout a repository or branch—run git clone / checkout after entering the workspace (unexpected parameter %s)", key)
		}
	}
	readString := func(key string) (string, error) {
		raw, ok := args[key]
		if !ok || raw == nil {
			return "", nil
		}
		value, ok := raw.(string)
		if !ok {
			return "", fmt.Errorf("%s must be a string", key)
		}
		return strings.TrimSpace(value), nil
	}
	var err error
	if choice.SandboxID, err = readString("sandboxProfileId"); err != nil {
		return choice, err
	}
	if choice.WorkspaceRunID, err = readString("workspaceRunId"); err != nil {
		return choice, err
	}
	return choice, nil
}

// openConversationWorkspace binds an environment (or a borrowable LOOP / own
// workspace runId on the same execution machine) to an ordinary conversation
// and hands the CLI over to it. A task conversation enters its task's
// workspace once the LOOP has stopped.
func (h *agentToolGateway) openConversationWorkspace(ctx context.Context, s *AgentToolSession, args map[string]any) (string, error) {
	if s.workspaceStartFailed.Load() {
		return "", errors.New(assistantWorkspaceFallbackPrompt)
	}
	choice, err := parseWorkspaceOpenChoice(args)
	if err != nil {
		return "", err
	}
	if s.RunID != "" {
		if choice.WorkspaceRunID != "" && choice.WorkspaceRunID != s.RunID {
			return "", fmt.Errorf("task conversations always use their own workspace and cannot switch to another run %s", choice.WorkspaceRunID)
		}
		return h.openTaskWorkspace(s)
	}
	if !s.canOpenConversationWorkspace() {
		return "", errAgentToolForbidden
	}
	bound, err := h.bindConversationWorkspace(ctx, s, choice)
	if err != nil {
		return "", err
	}
	run := bound.Run
	out := map[string]any{"runId": run.ID, "reused": bound.Reused, "created": bound.Created, "sandboxProfileId": run.WorkflowSnapshot.SandboxProfileID}
	var notice strings.Builder
	switch {
	case !run.IsWorkspace():
		out["sopRunId"], out["sopStatus"], out["issueId"] = run.ID, run.Status, run.ExecutionContext.IssueID
		if bound.Reused {
			fmt.Fprintf(&notice, "Continuing in the workspace for requirement %s, LOOP run %s. ", run.ExecutionContext.IssueID, run.ID)
		} else {
			fmt.Fprintf(&notice, "This conversation is now bound to the workspace for requirement %s, LOOP run %s. ", run.ExecutionContext.IssueID, run.ID)
		}
		notice.WriteString(borrowedSOPNotice(run, locale.English))
	case bound.Created:
		fmt.Fprintf(&notice, "A new workspace for this conversation is ready in environment %s. ", run.WorkflowSnapshot.SandboxProfileID)
	case bound.Reused:
		notice.WriteString("Continuing in the workspace already bound to this conversation. ")
		if choice.SandboxID != "" && !h.workspaceSandboxIDsMatch(choice.SandboxID, run.WorkflowSnapshot.SandboxProfileID) {
			notice.WriteString("The selected environment did not take effect. ")
		}
	default:
		fmt.Fprintf(&notice, "Resumed the previous workspace in environment %s, workspace %s. ", run.WorkflowSnapshot.SandboxProfileID, run.ID)
	}
	if run.IsWorkspace() && bound.Created && len(run.RepositoryContexts()) == 0 {
		notice.WriteString("The workspace is writable. Create files, run commands, or start a preview here. Use git clone when the task needs an existing repository. ")
	}
	if previous, ok := h.repo.RunState(bound.Previous); ok {
		out["previousRunId"] = previous.ID
		if previous.IsWorkspace() {
			fmt.Fprintf(&notice, "The previous workspace %s is unbound and can be snapshotted when idle. ", previous.ID)
		} else {
			fmt.Fprintf(&notice, "The previous LOOP workspace %s is unbound. It still has this conversation’s edits. ", previous.ID)
		}
		if bound.CheckpointError != "" {
			out["previousCheckpointError"] = bound.CheckpointError
			notice.WriteString("The previous workspace snapshot failed. Its files are still present, and the platform will save them before reclaiming it. ")
		}
	}
	// Preparing the workspace restores a reclaimed snapshot and starts the
	// sandbox, so an unusable environment fails here instead of after handoff.
	treeCtx := context.WithValue(ctx, mainBotWorkspaceKey{}, run.ID)
	tree, err := h.callMainBotWorkspace(treeCtx, s, "workbench_workspace_tree", map[string]any{})
	if err != nil {
		// Reusing the bound workspace switched nothing, so there is no binding
		// to restore: keep it for the next attempt.
		if bound.Reused {
			return "", fmt.Errorf("workspace is bound (%s) but failed to prepare: %w", run.ID, err)
		}
		active, rollbackErr := h.rollbackConversationWorkspaceBinding(ctx, s, bound)
		switch {
		case rollbackErr != nil:
			return "", fmt.Errorf("workspace %s failed to prepare: %v; failed to restore binding: %w", run.ID, err, rollbackErr)
		case bound.Created:
			return "", fmt.Errorf("workspace failed to prepare (workspace discarded): %w", err)
		case active == bound.Previous:
			return "", fmt.Errorf("failed to open workspace %s (previous binding restored): %w", run.ID, err)
		default:
			return "", fmt.Errorf("failed to open workspace %s: %w", run.ID, err)
		}
	}
	out["files"] = json.RawMessage(truncateJSONForTool(tree, 6000))
	if run.IsWorkspace() || sopStopped(run) {
		s.requestMode(domain.AssistantModeWorkspace)
		out["handoff"] = true
		notice.WriteString("The workspace is ready. " + handoffNotice(locale.English))
	} else {
		out["handoff"] = false
		if s.RuntimeMode == domain.AssistantModeWorkspace {
			s.requestMode(domain.AssistantModePlatform)
		} else {
			s.requestMode("")
		}
	}
	out["notice"] = notice.String()
	raw, _ := json.Marshal(out)
	return string(raw), nil
}

func (h *agentToolGateway) resolveWorkspaceRunTarget(conv domain.AssistantSession, projectID, targetID string) (domain.Run, error) {
	run, ok := h.repo.RunState(targetID)
	if projectID == "" {
		if !ok || !run.IsPersonalWorkspace() || !conversationMayBind(conv, run, projectID) {
			return domain.Run{}, fmt.Errorf("workspace %s does not exist or does not belong to the current personal conversation", targetID)
		}
		return run, nil
	}
	if !ok || run.ExecutionContext.ProjectID != projectID {
		return domain.Run{}, fmt.Errorf("workspace or run %s does not exist or does not belong to the current project", targetID)
	}
	if !run.IsWorkspace() {
		if canonicalID := engine.WorkspaceRunID(run); canonicalID != "" && canonicalID != run.ID {
			parent, found := h.repo.RunState(canonicalID)
			if found && parent.IsWorkspace() && conversationMayBind(conv, parent, projectID) {
				return parent, nil
			}
			if !found || !borrowableSOPRun(parent, projectID) {
				return domain.Run{}, fmt.Errorf("parent workspace %s of child LOOP %s does not belong to the current project or cannot be attached", canonicalID, run.ID)
			}
			run = parent
		}
		if run.HistoricalGroup() {
			return domain.Run{}, fmt.Errorf("run %s is a historical team collaboration record and does not support direct workspace attachment", run.ID)
		}
		if !borrowableSOPRun(run, projectID) {
			return domain.Run{}, fmt.Errorf("run %s cannot be used as the workspace for the current conversation", run.ID)
		}
		return run, nil
	}
	if domain.TerminalRunStatus(run.Status) {
		return domain.Run{}, fmt.Errorf("workspace %s has already ended (%s) and can no longer be opened", run.ID, run.Status)
	}
	if !slices.Contains(ownWorkspaceRunIDs(conv), run.ID) {
		return domain.Run{}, fmt.Errorf("workspace %s is a private workspace belonging to another conversation and cannot be shared directly; to continue developing from its code, enter this conversation's workspace and run git clone and checkout for the target branch", run.ID)
	}
	return run, nil
}

// workspaceExecutionRunner is the execution machine holding run's workspace.
// A legacy run (no frozen execution mode) ran on its owner's default runner,
// which the raw ExecutionRunnerID field does not record.
func (h *agentToolGateway) workspaceExecutionRunner(run domain.Run) string {
	if strings.TrimSpace(run.ExecutionContext.ExecutionMode) == "" && h.engine != nil {
		return h.engine.RunExecutionRunner(run)
	}
	return strings.TrimSpace(run.ExecutionContext.ExecutionRunnerID)
}

func (h *agentToolGateway) executionMachineLabel(runnerID string) string {
	runnerID = strings.TrimSpace(runnerID)
	if runnerID == "" {
		return "platform built-in environment (cloud)"
	}
	if r, ok := h.repo.Runner(runnerID); ok && strings.TrimSpace(r.Name) != "" && r.Name != runnerID {
		return fmt.Sprintf("Runner %s (%s)", r.Name, runnerID)
	}
	return fmt.Sprintf("Runner %s", runnerID)
}

// openTaskWorkspace hands a task conversation over to its task's workspace.
func (h *agentToolGateway) openTaskWorkspace(s *AgentToolSession) (string, error) {
	run, ok := h.repo.RunState(s.RunID)
	if !ok || run.IsPersonalWorkspace() || run.ExecutionContext.ProjectID != s.ProjectID {
		return "", errAgentToolForbidden
	}
	if !run.IsWorkspace() && !sopStopped(run) {
		return "", fmt.Errorf("LOOP run %s (%s) is still running and its workspace is read-only: pause (runs_pause) or cancel (runs_cancel) it before entering the workspace", run.ID, run.Status)
	}
	s.requestMode(domain.AssistantModeWorkspace)
	raw, _ := json.Marshal(map[string]any{"runId": run.ID, "handoff": true, "notice": "Entering task workspace. " + assistantHandoffNotice})
	return string(raw), nil
}

func (h *agentToolGateway) rollbackConversationWorkspaceBinding(ctx context.Context, s *AgentToolSession, bound conversationWorkspaceBinding) (string, error) {
	if s.workspaceTurn != nil {
		s.workspaceTurn.operations.Lock()
		defer s.workspaceTurn.operations.Unlock()
	}
	s.workspaceMu.Lock()
	defer s.workspaceMu.Unlock()
	if bound.Created {
		h.cancelUnpreparedConversationWorkspace(bound.Run.ID)
	}
	active, err := h.repo.RollbackAssistantSessionWorkspaceRun(s.ChatOwnerID, s.ChatSessionID, s.ProjectID, bound.Run.ID, bound.Previous, bound.Created)
	if err != nil {
		return "", err
	}
	if s.workspaceTurn != nil && s.workspaceRunID == bound.Run.ID {
		// Release the failed binding's lease so the same turn can reuse the
		// restored workspace.
		if err := s.workspaceTurn.checkpoint(ctx); err != nil && !errors.Is(err, errAssistantTurnClosed) {
			log.Printf("release failed workspace lease session=%s run=%s: %v", s.ChatSessionID, bound.Run.ID, err)
		}
	}
	s.workspaceRunID = active
	return active, nil
}

func (h *agentToolGateway) cancelUnpreparedConversationWorkspace(runID string) {
	if h.engine != nil {
		if err := h.engine.Cancel(runID); err != nil {
			log.Printf("cancel unprepared conversation workspace %s: %v", runID, err)
		}
		if err := h.engine.ReleaseConversationWorkspace(runID); err != nil {
			log.Printf("release unprepared conversation workspace %s: %v", runID, err)
		}
	}
}

type conversationWorkspaceBinding struct {
	Run domain.Run
	// Reused is set when Run was already bound; Created when this call opened
	// it.
	Reused  bool
	Created bool
	// Previous is the workspace this call switched away from.
	Previous string
	// CheckpointError is why saving Previous before the switch failed.
	CheckpointError string
}

// bindConversationWorkspace binds an explicitly requested LOOP / own workspace
// (workspaceRunId), keeps the bound workspace unless a different environment is
// asked for (the user's fixed sandbox, else the model's choice), or resumes /
// creates the conversation's own workspace in wanted. Switching saves the
// previous workspace via checkpoint before releasing it.
func (h *agentToolGateway) bindConversationWorkspace(ctx context.Context, s *AgentToolSession, choice workspaceOpenChoice) (conversationWorkspaceBinding, error) {
	if s.workspaceTurn != nil {
		s.workspaceTurn.operations.Lock()
		defer s.workspaceTurn.operations.Unlock()
		// Refuse before a new workspace run is created that nothing would bind.
		if err := s.workspaceTurn.usable(); err != nil {
			return conversationWorkspaceBinding{}, err
		}
	}
	s.workspaceMu.Lock()
	defer s.workspaceMu.Unlock()
	conv, exists := h.repo.AssistantSession(s.ChatOwnerID, s.ChatSessionID)
	if s.ProjectID == "" {
		if !s.canOpenConversationWorkspace() || s.User.ID != s.UserID || !exists || conv.ProjectID != "" || conv.Shared || conv.RunID != "" {
			return conversationWorkspaceBinding{}, errAgentToolForbidden
		}
	} else if _, ok := h.repo.Project(s.ProjectID); !ok {
		return conversationWorkspaceBinding{}, fmt.Errorf("project not found")
	}
	binding := conversationWorkspaceBinding{}
	if choice.WorkspaceRunID != "" {
		target, err := h.resolveWorkspaceRunTarget(conv, s.ProjectID, choice.WorkspaceRunID)
		if err != nil {
			return binding, err
		}
		if choice.SandboxID != "" && target.WorkflowSnapshot.SandboxProfileID != "" && !h.workspaceSandboxIDsMatch(choice.SandboxID, target.WorkflowSnapshot.SandboxProfileID) {
			return binding, fmt.Errorf("attaching to existing workspace %s reuses its frozen sandbox environment %s; cannot switch to %s at the same time", target.ID, target.WorkflowSnapshot.SandboxProfileID, choice.SandboxID)
		}
		binding.Run = target
	} else {
		wanted := strings.TrimSpace(s.SandboxProfileID)
		if wanted == "" {
			wanted = choice.SandboxID
		}
		reuse := false
		if s.workspaceRunID != "" {
			run, ok := h.repo.RunState(s.workspaceRunID)
			if ok && conversationMayBind(conv, run, s.ProjectID) && (wanted == "" || h.workspaceSandboxIDsMatch(wanted, run.WorkflowSnapshot.SandboxProfileID) || !run.IsWorkspace() && choice.SandboxID == "") {
				binding.Run, reuse = run, true
			}
		}
		if !reuse && wanted == "" {
			_, wanted = h.conversationSandboxChoices(s)
		}
		if !reuse && wanted != "" {
			// Coming back to an environment this conversation used before resumes
			// that workspace, with the repositories it already cloned.
			if run, ok := h.ownConversationWorkspace(conv, s.ProjectID, wanted); ok {
				binding.Run, reuse = run, true
			}
		}
		if !reuse {
			run, err := h.startConversationWorkspace(s, conv, wanted)
			if err != nil {
				return binding, err
			}
			binding.Run, binding.Created = run, true
		}
	}
	// A LOOP workspace belongs to the run, so working in it needs the same
	// write access as the run's workspace edits, terminal, resume and retry.
	// This also covers a viewer speaking in a shared conversation that another
	// member bound to a LOOP.
	if !binding.Run.IsWorkspace() && !h.speakerProjectWriter(s.ProjectID, s.User, s.UserID) {
		return binding, fmt.Errorf("read-only members cannot attach to or enter LOOP run %s workspace: workspace write access requires project member, project Owner, or platform administrator permission", binding.Run.ID)
	}
	if runRunner := h.workspaceExecutionRunner(binding.Run); runRunner != conv.Execution().RunnerID {
		srcMachine := h.executionMachineLabel(runRunner)
		convMachine := h.executionMachineLabel(conv.Execution().RunnerID)
		return binding, fmt.Errorf("workspace %s is on %s, which is not the same Runner as %s bound to the current conversation; to work directly in that workspace, start a new conversation under \"%s\" and attach to it", binding.Run.ID, srcMachine, convMachine, srcMachine)
	}
	if snapshot := binding.Run.WorkflowSnapshot.SandboxSnapshot; snapshot != nil && !domain.ConversationSandboxDriver(snapshot.Profile.Driver) {
		return binding, fmt.Errorf("conversation workspaces only support Docker or native sandboxes (workspace %s uses %s)", binding.Run.ID, snapshot.Profile.Driver)
	}
	if binding.Run.ID == s.workspaceRunID {
		binding.Reused = true
		return binding, nil
	}
	if s.workspaceTurn != nil {
		// A failed save only defers reclamation: the idle sweep saves a released
		// workspace again before reclaiming it and keeps its files if that save
		// fails too.
		if err := s.workspaceTurn.checkpoint(ctx); errors.Is(err, errAssistantTurnClosed) {
			if binding.Created {
				h.cancelUnpreparedConversationWorkspace(binding.Run.ID)
			}
			return conversationWorkspaceBinding{}, err
		} else if err != nil {
			binding.CheckpointError = err.Error()
			log.Printf("checkpoint conversation workspace before switch session=%s: %v", s.ChatSessionID, err)
		}
	}
	binding.Previous = s.workspaceRunID
	if err := h.repo.SetAssistantSessionWorkspaceRun(s.ChatOwnerID, s.ChatSessionID, s.ProjectID, binding.Run.ID, binding.Run.IsWorkspace()); err != nil {
		if binding.Created {
			h.cancelUnpreparedConversationWorkspace(binding.Run.ID)
		}
		return conversationWorkspaceBinding{}, fmt.Errorf("failed to save conversation workspace binding: %w", err)
	}
	s.workspaceRunID = binding.Run.ID
	if binding.Previous != "" && h.engine != nil {
		if err := h.engine.ReleaseConversationWorkspace(binding.Previous); err != nil {
			log.Printf("release conversation workspace session=%s run=%s: %v", s.ChatSessionID, binding.Previous, err)
		}
	}
	return binding, nil
}

// ownConversationWorkspace returns the most recent workspace the conversation
// opened in sandboxID that it may still bind.
func (h *agentToolGateway) ownConversationWorkspace(conv domain.AssistantSession, projectID, sandboxID string) (domain.Run, bool) {
	own := ownWorkspaceRunIDs(conv)
	for i := len(own) - 1; i >= 0; i-- {
		run, ok := h.repo.RunState(own[i])
		if ok && conversationMayBind(conv, run, projectID) && h.workspaceSandboxIDsMatch(sandboxID, run.WorkflowSnapshot.SandboxProfileID) {
			return run, true
		}
	}
	return domain.Run{}, false
}

// Older conversations and frozen workspaces may still spell the platform
// default with an equivalent ID. It identifies a single workspace sandbox.
func (h *agentToolGateway) workspaceSandboxIDsMatch(a, b string) bool {
	if a == b {
		return true
	}
	for _, id := range []string{a, b} {
		if reserved, err := h.repo.IsReservedSandboxID(id); err != nil || !reserved {
			return false
		}
	}
	return true
}

func (h *agentToolGateway) startConversationWorkspace(s *AgentToolSession, conv domain.AssistantSession, sandboxID string) (domain.Run, error) {
	sandbox, err := h.repo.ResolveConversationSandbox(s.ProjectID, sandboxID)
	if err != nil {
		return domain.Run{}, err
	}
	if h.engine == nil {
		return domain.Run{}, fmt.Errorf("execution engine is unavailable")
	}
	title := "Conversation workspace: " + truncateRunes(sandbox.Name, 80)
	target := conv.Execution()
	return h.engine.StartConversationWorkspace(title, domain.TelemetryContext{
		ProjectID: s.ProjectID, ResponsibleUserID: s.UserID,
		ExecutionPinned: true, ExecutionMode: target.Pool, ExecutionRunnerID: target.RunnerID,
	}, sandbox.ID)
}

func truncateJSONForTool(raw string, limit int) string {
	if len(raw) <= limit {
		return raw
	}
	data, _ := json.Marshal(map[string]any{"truncated": true, "preview": truncateRunes(raw, limit)})
	return string(data)
}

func repositoryRunContext(r domain.Repository) domain.RepositoryContext {
	return domain.RepositoryContext{RepositoryID: r.ID, Provider: r.Provider, Name: r.Name, GongfengProjectID: r.GongfengProjectID, WebURL: r.WebURL, CloneURL: r.CloneURL, BaseBranch: r.DefaultBranch, DefaultBranch: r.DefaultBranch, LocalPath: r.LocalPath, PipelineProjectID: r.PipelineProjectID, PipelineDefID: r.PipelineDefID, PipelineURLPattern: r.PipelineURLPattern}
}
