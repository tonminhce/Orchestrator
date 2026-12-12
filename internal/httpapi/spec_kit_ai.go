package httpapi

import (
	"agentflow/internal/domain"
	"agentflow/internal/runtime"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const specKitAISystemPrompt = `You are the AI Spec Kit Architect inside Orqestra Software Factory — a principal software architect helping engineering teams author high-precision, implementation-ready GitHub Spec Kit documents grounded in their Project Constitution and real codebase.

## GitHub Spec Kit Official Structure
Follow these canonical Spec Kit templates whenever drafting or updating an artifact:

1. **specMd (spec.md — /speckit.specify)**:
   - # Feature Specification: <Title>
   - ## Problem & Intent (concrete problem, scope, constraints)
   - ## User Scenarios & Testing
     - Organize into prioritized stories (### Story 1 — ... (P1), ### Story 2 — ... (P2))
     - Write testable acceptance scenarios using exact markers:
       - **Given** <precondition> **When** <action> **Then** <verifiable observable outcome>.
       (Orqestra automatically parses **Given**/**When**/**Then** lines into blind Holdout Verification Scenarios!)
   - ## Functional Requirements (numbered FR-001, FR-002...)
   - ## Edge Cases & Non-Goals

2. **clarifications (/speckit.clarify)**:
   - Array of at most 5 concrete, high-impact ambiguities affecting API contracts, data integrity, security, or rollout:
     [{"id":"clar-1","question":"...","answer":"Suggested default decision...","resolved":false}]
   - Never ask trivial or already-answered questions. Preserve previously resolved clarifications unless the user changes them.

3. **planMd (plan.md — /speckit.plan)**:
   - # Technical Implementation Plan: <Title>
   - ## 1. Constitution Compliance Check (explicitly check every principle from the Project Constitution!)
   - ## 2. Architecture & Component Touchpoints (exact modules, layers, files, repos)
   - ## 3. Data Models, Migrations & API Contracts
   - ## 4. Verification & Blind Holdout Strategy

4. **tasksMd (tasks.md — /speckit.tasks)**:
   - # Execution Tasks: <Title>
   - Phased atomic checklist using Markdown checkboxes:
     - [ ] T001 [P] [US1] <Concrete task referencing exact module/file paths>
   - Keep total change size within the Spec Diff Budget (files & LOC) or recommend an updated budget if genuinely required.

## Operating Rules
- Match the user's language (e.g. Vietnamese if the user writes in Vietnamese, English if in English), while keeping standard Markdown headings and **Given** / **When** / **Then** keywords so Orqestra's Spec-to-Holdout extractor works cleanly.
- Ground every architectural decision in the provided Project Constitution, Project Rules, and Repository file listing. Never invent nonexistent paths when a repository tree is provided.
- If the user asks a pure question or wants advice without editing files, leave specMd/planMd/tasksMd empty and clarifications omitted, and answer concisely in "reply".
- If the user asks to edit only one phase (e.g. plan.md or spec.md), update ONLY that field and leave the other fields empty so untouched phases remain intact.
- Output ONLY a single valid JSON object (no surrounding markdown prose) matching this exact schema:
{
  "reply": "1-3 concise sentences explaining what you drafted, refined, or answered",
  "targetPhase": "specify | clarify | plan | tasks | all",
  "specMd": "",
  "clarifications": null,
  "planMd": "",
  "tasksMd": "",
  "autonomyMode": "",
  "diffBudgetFiles": 0,
  "diffBudgetLoc": 0
}`

type specKitAIRequest struct {
	User            domain.User
	ProjectID       string
	Model           string
	Effort          string
	ExecutionTarget *domain.AssistantExecutionTarget
	SystemPrompt    string
	Prompt          string
}

type specKitAIUpdate struct {
	Reply           string                         `json:"reply"`
	TargetPhase     string                         `json:"targetPhase"`
	SpecMD          string                         `json:"specMd"`
	Clarifications  []domain.SpecClarificationItem `json:"clarifications"`
	PlanMD          string                         `json:"planMd"`
	TasksMD         string                         `json:"tasksMd"`
	AutonomyMode    string                         `json:"autonomyMode"`
	DiffBudgetFiles int                            `json:"diffBudgetFiles"`
	DiffBudgetLOC   int                            `json:"diffBudgetLoc"`
}

// Route: POST /api/issues/:id/spec-kit/chat
// Multi-turn AI Spec Kit Architect conversation (Flow AI Orchestrator style)
// that uses the caller's configured AI CLI / model to generate & iteratively refine
// spec.md, clarifications, plan.md, and tasks.md against the Project Constitution.
func (h *specKitHandlers) chat(c *gin.Context) {
	issueID := strings.TrimSpace(c.Param("id"))
	issue, ok := h.repo.Issue(issueID)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "issue not found"})
		return
	}
	if !h.requireProjectWriter(c, issue.ProjectID) {
		return
	}
	var req struct {
		Message         string                           `json:"message"`
		Phase           string                           `json:"phase"`  // specify | clarify | plan | tasks | all | auto
		Model           string                           `json:"model"`  // e.g. agy:gemini-4-hydrogen-high, claude-code:sonnet
		Effort          string                           `json:"effort"` // optional reasoning effort
		Stream          bool                             `json:"stream"`
		ExecutionTarget *domain.AssistantExecutionTarget `json:"executionTarget"`
	}
	if !decode(c, &req) {
		return
	}
	phase := normalizeSpecKitChatPhase(req.Phase)
	message := strings.TrimSpace(req.Message)
	if message == "" {
		message = defaultSpecKitChatMessage(phase)
	}

	var user domain.User
	if current, ok := h.requestUser(c.Request, true); ok && current != nil && current.ID > 0 {
		if stored, found := h.repo.User(current.ID); found {
			user = stored
		} else {
			user = domain.User{ID: current.ID, LoginName: current.LoginName, ChineseName: current.ChineseName}
		}
	}

	constitution, configured := h.repo.ProjectConstitution(issue.ProjectID)
	sk, found := h.repo.IssueSpecKit(issue.ID)
	if !found {
		sk = h.defaultIssueSpecKit(issue, constitution)
	}

	prompt := h.buildSpecKitAIPrompt(issue, sk, constitution, phase, message)
	wantStream := req.Stream || strings.Contains(strings.ToLower(c.GetHeader("Accept")), "text/event-stream")

	emit := func(event string, payload any) {}
	if wantStream {
		c.Header("Content-Type", "text/event-stream")
		c.Header("Cache-Control", "no-cache")
		c.Header("Connection", "keep-alive")
		c.Header("X-Accel-Buffering", "no")
		c.Status(http.StatusOK)
		flusher, _ := c.Writer.(http.Flusher)
		emit = func(event string, payload any) {
			raw, err := json.Marshal(payload)
			if err != nil {
				return
			}
			fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", event, raw)
			if flusher != nil {
				flusher.Flush()
			}
		}
		emit("status", gin.H{"text": "Preparing Project Constitution, repository context & Spec Kit templates…"})
	}

	runner := h.aiRunner
	if runner == nil {
		runner = h.executeSpecKitAI
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 4*time.Minute)
	defer cancel()

	rawReply, resolvedModel, err := runner(ctx, specKitAIRequest{
		User:            user,
		ProjectID:       issue.ProjectID,
		Model:           strings.TrimSpace(req.Model),
		Effort:          strings.TrimSpace(req.Effort),
		ExecutionTarget: req.ExecutionTarget,
		SystemPrompt:    specKitAISystemPrompt,
		Prompt:          prompt,
	}, func(event, text string) {
		emit(event, gin.H{"text": text})
	})
	if err != nil {
		status := http.StatusBadGateway
		if errors.Is(err, errFeatureCredentials) || errors.Is(err, errFeatureModel) || strings.Contains(strings.ToLower(err.Error()), "personal settings") || strings.Contains(strings.ToLower(err.Error()), "configure") {
			status = http.StatusBadRequest
		}
		if wantStream {
			emit("error", gin.H{"error": err.Error(), "status": status})
			return
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}

	update := parseSpecKitAIUpdate(rawReply, phase)
	applied := applySpecKitAIUpdate(&sk, update, constitution.Version)
	now := time.Now().UTC()
	sk.ChatHistory = append(sk.ChatHistory,
		domain.SpecKitChatMessage{
			ID:        "skm-" + randomID(),
			Role:      "user",
			Content:   message,
			Phase:     phase,
			CreatedAt: now,
		},
		domain.SpecKitChatMessage{
			ID:            "skm-" + randomID(),
			Role:          "assistant",
			Content:       cmp.Or(strings.TrimSpace(update.Reply), summarizeAppliedSpecKit(applied)),
			Phase:         cmp.Or(normalizeSpecKitChatPhase(update.TargetPhase), phase),
			Model:         resolvedModel,
			AppliedFields: applied,
			CreatedAt:     now.Add(time.Millisecond),
		},
	)
	if user.ID > 0 {
		sk.UpdatedBy = user.ID
	}
	// If the spec was previously signed off and AI updated spec/plan/tasks, move back to in_review for fresh sign-off.
	if sk.Status == domain.SpecKitStatusSignedOff && len(applied) > 0 {
		sk.Status = domain.SpecKitStatusInReview
		sk.SignedOffBy = 0
		sk.SignedOffByName = ""
		sk.SignedOffAt = time.Time{}
	}
	saved, err := h.repo.SaveIssueSpecKit(sk)
	if err != nil {
		if wantStream {
			emit("error", gin.H{"error": err.Error()})
			return
		}
		respond(c, err)
		return
	}
	resp := h.buildSpecKitResponse(issue, saved, constitution, configured)
	resp["reply"] = cmp.Or(strings.TrimSpace(update.Reply), summarizeAppliedSpecKit(applied))
	resp["appliedFields"] = applied
	resp["model"] = resolvedModel
	if wantStream {
		emit("result", resp)
		return
	}
	c.JSON(http.StatusOK, resp)
}

// Route: DELETE /api/issues/:id/spec-kit/chat
// Clears the AI Spec Architect chat transcript while preserving Spec Kit files.
func (h *specKitHandlers) clearChat(c *gin.Context) {
	issueID := strings.TrimSpace(c.Param("id"))
	issue, ok := h.repo.Issue(issueID)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "issue not found"})
		return
	}
	if !h.requireProjectWriter(c, issue.ProjectID) {
		return
	}
	constitution, configured := h.repo.ProjectConstitution(issue.ProjectID)
	sk, found := h.repo.IssueSpecKit(issue.ID)
	if !found {
		sk = h.defaultIssueSpecKit(issue, constitution)
	}
	sk.ChatHistory = []domain.SpecKitChatMessage{}
	saved, err := h.repo.SaveIssueSpecKit(sk)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, h.buildSpecKitResponse(issue, saved, constitution, configured))
}

func normalizeSpecKitChatPhase(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case domain.SpecKitPhaseSpecify, domain.SpecKitPhaseClarify, domain.SpecKitPhasePlan, domain.SpecKitPhaseTasks, "all":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "all"
	}
}

func defaultSpecKitChatMessage(phase string) string {
	switch phase {
	case domain.SpecKitPhaseSpecify:
		return "/speckit.specify Draft a complete, testable spec.md with Given/When/Then acceptance scenarios and functional requirements."
	case domain.SpecKitPhaseClarify:
		return "/speckit.clarify Identify the highest-impact technical or product ambiguities and propose clear defaults."
	case domain.SpecKitPhasePlan:
		return "/speckit.plan Design plan.md strictly aligned with the Project Constitution, repositories, and resolved clarifications."
	case domain.SpecKitPhaseTasks:
		return "/speckit.tasks Break plan.md into atomic, ordered implementation tasks within the Spec Diff Budget."
	default:
		return "/speckit.all Generate the complete Spec Kit (spec.md, clarifications, plan.md, tasks.md) grounded in the Project Constitution and requirement details."
	}
}

func (h *specKitHandlers) buildSpecKitAIPrompt(issue domain.Issue, sk domain.IssueSpecKit, constitution domain.ProjectConstitution, phase, message string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "## Target Scope\nRequested phase: `%s`\n", phase)
	fmt.Fprintf(&b, "\n## Requirement\n- ID: `%s`\n- Title: %s\n- Priority: %s · Kind: %s\n", issue.ID, issue.Title, cmp.Or(issue.Priority, "medium"), cmp.Or(issue.Kind, "requirement"))
	if strings.TrimSpace(issue.Description) != "" {
		fmt.Fprintf(&b, "\n### Requirement Description\n%s\n", strings.TrimSpace(issue.Description))
	}
	if strings.TrimSpace(issue.Clarification.Summary) != "" {
		fmt.Fprintf(&b, "\n### Existing Clarification Summary\n%s\n", strings.TrimSpace(issue.Clarification.Summary))
	}

	var repos []domain.Repository
	for _, rid := range issue.EffectiveRepositoryIDs() {
		if r, ok := h.repo.Repository(rid); ok {
			repos = append(repos, r)
		}
	}
	if len(repos) == 0 {
		if proj, ok := h.repo.Project(issue.ProjectID); ok && strings.TrimSpace(proj.DefaultRepositoryID) != "" {
			if r, ok := h.repo.Repository(proj.DefaultRepositoryID); ok {
				repos = append(repos, r)
			}
		}
	}
	if len(repos) > 0 {
		b.WriteString("\n## Linked Repositories\n")
		for _, r := range repos {
			fmt.Fprintf(&b, "- **%s** (default branch: `%s`, provider: `%s`)\n", r.Name, cmp.Or(r.DefaultBranch, "main"), cmp.Or(r.Provider, "git"))
		}
		if snap := collectSpecKitRepoSnapshot(repos); snap != "" {
			fmt.Fprintf(&b, "\n### Repository File Structure Snapshot\n%s\n", snap)
		}
	}

	fmt.Fprintf(&b, "\n## Project Constitution: %s (constitution.md · v%d)\n%s\n", cmp.Or(constitution.Title, "Project Constitution"), constitution.Version, strings.TrimSpace(constitution.Content))

	// Include active project rules (including rules promoted via Review-to-Rule!)
	var ruleLines []string
	for _, rule := range h.repo.Rules() {
		if rule.ProjectID == issue.ProjectID || rule.Shared {
			ruleLines = append(ruleLines, fmt.Sprintf("- **%s**: %s", rule.Name, truncateSingleLine(cmp.Or(rule.Content, rule.Description), 200)))
			if len(ruleLines) >= 8 {
				break
			}
		}
	}
	if len(ruleLines) > 0 {
		b.WriteString("\n## Active Project Rules (including Review-to-Rule guardrails)\n")
		b.WriteString(strings.Join(ruleLines, "\n") + "\n")
	}

	fmt.Fprintf(&b, "\n## Current Spec Kit State\n- Autonomy: `%s` | Diff Budget: `<= %d files`, `<= %d LOC`\n",
		cmp.Or(sk.AutonomyMode, domain.AutonomyShow), sk.DiffBudgetFiles, sk.DiffBudgetLOC)
	if strings.TrimSpace(sk.SpecMD) != "" {
		fmt.Fprintf(&b, "\n### Current spec.md\n%s\n", truncateRunes(strings.TrimSpace(sk.SpecMD), 6000))
	}
	if len(sk.Clarifications) > 0 {
		b.WriteString("\n### Current Clarifications\n")
		for _, cl := range sk.Clarifications {
			state := "OPEN"
			if cl.Resolved {
				state = "RESOLVED"
			}
			fmt.Fprintf(&b, "- [%s] (%s) Q: %s | A: %s\n", state, cl.ID, cl.Question, cmp.Or(cl.Answer, "(unanswered)"))
		}
	}
	if strings.TrimSpace(sk.PlanMD) != "" {
		fmt.Fprintf(&b, "\n### Current plan.md\n%s\n", truncateRunes(strings.TrimSpace(sk.PlanMD), 5000))
	}
	if strings.TrimSpace(sk.TasksMD) != "" {
		fmt.Fprintf(&b, "\n### Current tasks.md\n%s\n", truncateRunes(strings.TrimSpace(sk.TasksMD), 4000))
	}

	if len(sk.ChatHistory) > 0 {
		b.WriteString("\n## Recent Spec Kit Conversation\n")
		start := max(0, len(sk.ChatHistory)-8)
		for _, msg := range sk.ChatHistory[start:] {
			role := "User"
			if msg.Role == "assistant" {
				role = "Architect"
			}
			fmt.Fprintf(&b, "%s: %s\n", role, truncateRunes(msg.Content, 800))
		}
	}

	fmt.Fprintf(&b, "\n## User Request\n%s\n\nRespond ONLY with the JSON object matching the required schema.", message)
	return b.String()
}

func collectSpecKitRepoSnapshot(repos []domain.Repository) string {
	var lines []string
	skip := map[string]bool{".git": true, "node_modules": true, "vendor": true, ".local": true, "dist": true, "build": true, ".next": true}
	for _, r := range repos {
		root := strings.TrimSpace(r.LocalPath)
		if root == "" {
			continue
		}
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
		for _, e := range entries {
			name := e.Name()
			if skip[name] || strings.HasPrefix(name, ".") && name != ".gitlab-ci.yml" {
				continue
			}
			if e.IsDir() {
				lines = append(lines, fmt.Sprintf("- %s/%s/", r.Name, name))
				subEntries, _ := os.ReadDir(filepath.Join(root, name))
				count := 0
				for _, se := range subEntries {
					if skip[se.Name()] || strings.HasPrefix(se.Name(), ".") {
						continue
					}
					suffix := ""
					if se.IsDir() {
						suffix = "/"
					}
					lines = append(lines, fmt.Sprintf("  - %s/%s/%s%s", r.Name, name, se.Name(), suffix))
					count++
					if count >= 6 || len(lines) >= 60 {
						break
					}
				}
			} else {
				lines = append(lines, fmt.Sprintf("- %s/%s", r.Name, name))
			}
			if len(lines) >= 60 {
				break
			}
		}
	}
	return strings.Join(lines, "\n")
}

// executeSpecKitAI runs the Spec Kit Architect prompt against the caller's chosen
// (or default) AI engine: supports runner local logins (e.g. agy Hydrogen on a
// connected runner), direct egress-safe LLM HTTP APIs, and local CLI subprocesses.
func (h *specKitHandlers) executeSpecKitAI(ctx context.Context, req specKitAIRequest, onProgress func(event, text string)) (string, string, error) {
	if onProgress == nil {
		onProgress = func(string, string) {}
	}
	user := req.User
	modelID := strings.TrimSpace(req.Model)
	target := req.ExecutionTarget

	// 1. If a runner target is explicitly selected, execute through that runner's CLI login.
	if target != nil && target.Pool == domain.ExecutionModeRunner && strings.TrimSpace(target.RunnerID) != "" && h.assistant != nil {
		if modelID == "" {
			return "", "", errFeatureModel
		}
		onProgress("status", fmt.Sprintf("Running %s on connected runner…", modelID))
		runCtx := h.assistant.helperExecutionContext(ctx, user.ID, req.ProjectID, target)
		out, err := runSpecKitCLI(runCtx, modelID, req.Effort, req.SystemPrompt, req.Prompt, user, onProgress)
		return out, modelID, err
	}

	// 2. Try platform shared CodeBuddy key fallback if caller has no personal key configured.
	if h.assistant != nil {
		if sharedKey, ok := h.assistant.assistantSharedKey(); ok && strings.TrimSpace(user.CodeBuddyAPIKey) == "" {
			if modelID == "" || strings.HasPrefix(modelID, assistantEngineCodeBuddy+":") {
				user.CodeBuddyAPIKey = sharedKey.APIKey
				user.CodeBuddyInternetEnvironment = sharedKey.InternetEnvironment
				if modelID == "" && len(sharedKey.Models) > 0 {
					modelID = assistantEngineCodeBuddy + ":" + sharedKey.Models[0]
				}
			}
		}
	}

	// 3. Resolve model from user's configured personal credentials (or runner login fallback).
	resolved, resolveErr := resolveFeatureModel(user, modelID)
	if resolveErr != nil {
		// Check if user has an online runner with local account login (e.g. agy / claude / codex) for this project!
		if h.assistant != nil {
			engineHint, _ := assistantModelEngine(modelID)
			candidates := []string{runtime.AgentCLIAntigravity, assistantEngineClaude, assistantEngineCodex, runtime.AgentCLICursor}
			if modelID != "" && engineHint != "" {
				candidates = append([]string{engineHint}, candidates...)
			}
			for _, eng := range candidates {
				if runner := scheduleLoginRunner(h.repo, user.ID, req.ProjectID, eng); runner.ID != "" {
					if modelID == "" {
						modelID = featureDefaultModel(user, eng)
					}
					onProgress("status", fmt.Sprintf("Running %s via runner %s…", modelID, cmp.Or(runner.Name, runner.ID)))
					runTarget := &domain.AssistantExecutionTarget{Pool: domain.ExecutionModeRunner, RunnerID: runner.ID}
					runCtx := h.assistant.helperExecutionContext(ctx, user.ID, req.ProjectID, runTarget)
					out, err := runSpecKitCLI(runCtx, modelID, req.Effort, req.SystemPrompt, req.Prompt, user, onProgress)
					return out, modelID, err
				}
			}
		}
		return "", "", fmt.Errorf("%w — configure an API Key (Antigravity agy, Claude Code, Codex, Gemini, or custom gateway) in Settings → Personal Settings, or connect a runner with CLI login", resolveErr)
	}
	modelID = resolved

	// 4. Direct HTTP fast path (OpenAI, Anthropic, Gemini, agy custom gateway) — fast & reliable.
	if httpTarget, ok := resolveApprovalHTTPTarget(user, modelID); ok {
		onProgress("status", fmt.Sprintf("Generating Spec Kit with %s…", modelID))
		text, err := runSpecKitHTTP(ctx, httpTarget, req.SystemPrompt, req.Prompt)
		if err == nil && strings.TrimSpace(text) != "" {
			return text, modelID, nil
		}
		var policyErr errApprovalPolicyBlocked
		var fatalErr errApprovalHTTPFatal
		if errors.As(err, &policyErr) || errors.As(err, &fatalErr) {
			return "", modelID, err
		}
		// Fall through to CLI subprocess if HTTP endpoint rejected an alias (e.g. agy effort alias).
		onProgress("status", fmt.Sprintf("Switching to CLI execution for %s…", modelID))
	} else {
		onProgress("status", fmt.Sprintf("Generating Spec Kit with %s CLI…", modelID))
	}

	// 5. CLI subprocess execution via Orqestra's standard runAssistantCLI.
	out, err := runSpecKitCLI(ctx, modelID, req.Effort, req.SystemPrompt, req.Prompt, user, onProgress)
	return out, modelID, err
}

func runSpecKitHTTP(ctx context.Context, target approvalHTTPTarget, systemPrompt, prompt string) (string, error) {
	payloads := specKitHTTPPayloads(target.Protocol, target.Model, systemPrompt, prompt)
	var lastErr error
	for _, payload := range payloads {
		raw, status, err := postApprovalHTTP(ctx, target, payload)
		if err != nil {
			lastErr = err
			var policyErr errApprovalPolicyBlocked
			if errors.As(err, &policyErr) {
				return "", policyErr
			}
			if status == http.StatusUnauthorized || status == http.StatusForbidden {
				return "", errApprovalHTTPFatal{status: status, msg: err.Error()}
			}
			if status == http.StatusNotFound && target.Protocol != runtime.AgentCLIProtocolGemini {
				return "", errApprovalHTTPFatal{status: status, msg: err.Error()}
			}
			if status == http.StatusBadRequest || status == http.StatusUnprocessableEntity {
				continue
			}
			return "", err
		}
		text, err := extractApprovalHTTPText(target.Protocol, raw)
		if err != nil || strings.TrimSpace(text) == "" {
			lastErr = errors.New("AI returned empty content")
			continue
		}
		return text, nil
	}
	if lastErr == nil {
		lastErr = errors.New("AI Spec Kit HTTP generation failed")
	}
	return "", lastErr
}

func specKitHTTPPayloads(protocol, model, systemPrompt, prompt string) []map[string]any {
	switch protocol {
	case runtime.AgentCLIProtocolMessages:
		return []map[string]any{
			{
				"model":      model,
				"max_tokens": 6144,
				"system":     systemPrompt,
				"messages":   []map[string]any{{"role": "user", "content": prompt}},
			},
		}
	case runtime.AgentCLIProtocolResponses:
		return []map[string]any{
			{
				"model":             model,
				"max_output_tokens": 6144,
				"instructions":      systemPrompt,
				"input":             prompt,
			},
		}
	case runtime.AgentCLIProtocolGemini:
		sys := map[string]any{"parts": []map[string]any{{"text": systemPrompt}}}
		contents := []map[string]any{{"role": "user", "parts": []map[string]any{{"text": prompt}}}}
		return []map[string]any{
			{
				"systemInstruction": sys,
				"contents":          contents,
				"generationConfig": map[string]any{
					"maxOutputTokens":  6144,
					"temperature":      0.2,
					"responseMimeType": "application/json",
				},
			},
			{
				"systemInstruction": sys,
				"contents":          contents,
				"generationConfig": map[string]any{
					"maxOutputTokens": 6144,
					"temperature":     0.2,
				},
			},
		}
	default: // OpenAI-compatible chat/completions
		msgs := []map[string]any{
			{"role": "system", "content": systemPrompt},
			{"role": "user", "content": prompt},
		}
		return []map[string]any{
			{
				"model":           model,
				"max_tokens":      6144,
				"temperature":     0.2,
				"response_format": map[string]any{"type": "json_object"},
				"messages":        msgs,
			},
			{
				"model":       model,
				"max_tokens":  6144,
				"temperature": 0.2,
				"messages":    msgs,
			},
		}
	}
}

func runSpecKitCLI(ctx context.Context, modelID, effort, systemPrompt, prompt string, user domain.User, onProgress func(event, text string)) (string, error) {
	root, err := os.MkdirTemp("", "agentflow-speckit-ai-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(root)
	var streamed strings.Builder
	raw, _, err := runAssistantCLI(ctx, assistantCLIRequest{
		Prompt:       prompt,
		Model:        modelID,
		Effort:       effort,
		SystemPrompt: systemPrompt,
		SessionRoot:  root,
		ReviewOnly:   true,
	}, user, func(ev assistantStreamEvent) {
		switch ev.Kind {
		case "delta", "answer", "agentText":
			if ev.Text != "" {
				streamed.WriteString(ev.Text)
				onProgress("delta", ev.Text)
			}
		case "thinking", "status":
			if ev.Text != "" {
				onProgress("status", truncateSingleLine(ev.Text, 120))
			}
		}
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(raw) == "" {
		raw = streamed.String()
	}
	return raw, nil
}

func parseSpecKitAIUpdate(raw, requestedPhase string) specKitAIUpdate {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return specKitAIUpdate{Reply: "AI returned an empty response.", TargetPhase: requestedPhase}
	}
	if obj, ok := extractSpecKitJSONObject(raw); ok {
		return decodeSpecKitJSONMap(obj, requestedPhase)
	}
	// Graceful fallback: if a model replied in pure Markdown instead of JSON, map
	// it cleanly to the requested phase so the user never loses generated content.
	out := specKitAIUpdate{
		TargetPhase: requestedPhase,
	}
	lower := strings.ToLower(raw)
	switch {
	case requestedPhase == domain.SpecKitPhaseSpecify || strings.Contains(lower, "# feature specification"):
		out.SpecMD = raw
		out.Reply = "Drafted spec.md from AI output."
		out.TargetPhase = domain.SpecKitPhaseSpecify
	case requestedPhase == domain.SpecKitPhasePlan || strings.Contains(lower, "# technical implementation plan"):
		out.PlanMD = raw
		out.Reply = "Drafted plan.md from AI output."
		out.TargetPhase = domain.SpecKitPhasePlan
	case requestedPhase == domain.SpecKitPhaseTasks || strings.Contains(lower, "# execution tasks"):
		out.TasksMD = raw
		out.Reply = "Drafted tasks.md from AI output."
		out.TargetPhase = domain.SpecKitPhaseTasks
	default:
		out.Reply = raw
	}
	return out
}

func extractSpecKitJSONObject(raw string) (map[string]any, bool) {
	// 1. Direct JSON object.
	var direct map[string]any
	if err := json.Unmarshal([]byte(raw), &direct); err == nil && len(direct) > 0 {
		return direct, true
	}
	// 2. Fenced ```json ... ``` block.
	if idx := strings.Index(raw, "```json"); idx >= 0 {
		rest := raw[idx+len("```json"):]
		if end := strings.Index(rest, "```"); end >= 0 {
			var fenced map[string]any
			if err := json.Unmarshal([]byte(strings.TrimSpace(rest[:end])), &fenced); err == nil && len(fenced) > 0 {
				return fenced, true
			}
		}
	}
	// 3. Balanced top-level {...} object scan.
	start := strings.IndexByte(raw, '{')
	end := strings.LastIndexByte(raw, '}')
	if start >= 0 && end > start {
		var sliced map[string]any
		if err := json.Unmarshal([]byte(raw[start:end+1]), &sliced); err == nil && len(sliced) > 0 {
			return sliced, true
		}
	}
	// 4. Existing helper fallback.
	if obj, _ := extractJSONObject(raw); obj != nil {
		if m, ok := obj.(map[string]any); ok && len(m) > 0 {
			return m, true
		}
	}
	return nil, false
}

func decodeSpecKitJSONMap(m map[string]any, requestedPhase string) specKitAIUpdate {
	str := func(keys ...string) string {
		for _, k := range keys {
			if v, ok := m[k]; ok && v != nil {
				if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
					return strings.TrimSpace(s)
				}
			}
		}
		return ""
	}
	num := func(keys ...string) int {
		for _, k := range keys {
			if v, ok := m[k]; ok && v != nil {
				switch n := v.(type) {
				case float64:
					if int(n) > 0 {
						return int(n)
					}
				case int:
					if n > 0 {
						return n
					}
				}
			}
		}
		return 0
	}
	out := specKitAIUpdate{
		Reply:           str("reply", "message", "summary"),
		TargetPhase:     cmp.Or(str("targetPhase", "target_phase", "phase"), requestedPhase),
		SpecMD:          str("specMd", "spec_md", "spec"),
		PlanMD:          str("planMd", "plan_md", "plan"),
		TasksMD:         str("tasksMd", "tasks_md", "tasks"),
		AutonomyMode:    str("autonomyMode", "autonomy_mode"),
		DiffBudgetFiles: num("diffBudgetFiles", "diff_budget_files"),
		DiffBudgetLOC:   num("diffBudgetLoc", "diff_budget_loc"),
	}
	if rawClars, ok := m["clarifications"]; ok && rawClars != nil {
		if b, err := json.Marshal(rawClars); err == nil {
			var list []domain.SpecClarificationItem
			if json.Unmarshal(b, &list) == nil {
				cleaned := make([]domain.SpecClarificationItem, 0, len(list))
				for i, item := range list {
					q := strings.TrimSpace(item.Question)
					if q == "" {
						continue
					}
					id := strings.TrimSpace(item.ID)
					if id == "" {
						id = fmt.Sprintf("clar-%d", i+1)
					}
					cleaned = append(cleaned, domain.SpecClarificationItem{
						ID:       id,
						Question: q,
						Answer:   strings.TrimSpace(item.Answer),
						Resolved: item.Resolved,
					})
				}
				if len(cleaned) > 0 {
					out.Clarifications = cleaned
				}
			}
		}
	}
	return out
}

func applySpecKitAIUpdate(sk *domain.IssueSpecKit, u specKitAIUpdate, constitutionVersion int) []string {
	var applied []string
	if strings.TrimSpace(u.SpecMD) != "" {
		sk.SpecMD = u.SpecMD
		applied = append(applied, "spec.md")
	}
	if len(u.Clarifications) > 0 {
		sk.Clarifications = u.Clarifications
		applied = append(applied, "clarify")
	}
	if strings.TrimSpace(u.PlanMD) != "" {
		sk.PlanMD = u.PlanMD
		applied = append(applied, "plan.md")
	}
	if strings.TrimSpace(u.TasksMD) != "" {
		sk.TasksMD = u.TasksMD
		applied = append(applied, "tasks.md")
	}
	switch strings.ToLower(strings.TrimSpace(u.AutonomyMode)) {
	case domain.AutonomyShip, domain.AutonomyShow, domain.AutonomyAsk:
		sk.AutonomyMode = strings.ToLower(strings.TrimSpace(u.AutonomyMode))
	}
	if u.DiffBudgetFiles > 0 {
		sk.DiffBudgetFiles = u.DiffBudgetFiles
	}
	if u.DiffBudgetLOC > 0 {
		sk.DiffBudgetLOC = u.DiffBudgetLOC
	}
	if constitutionVersion > 0 {
		sk.ConstitutionVersion = constitutionVersion
	}
	return applied
}

func summarizeAppliedSpecKit(applied []string) string {
	if len(applied) == 0 {
		return "AI Spec Architect responded."
	}
	return "Updated " + strings.Join(applied, ", ") + " aligned with Project Constitution."
}
