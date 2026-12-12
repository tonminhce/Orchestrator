package httpapi

import (
	"agentflow/internal/botinteraction"
	"agentflow/internal/domain"
	"agentflow/internal/holdout"
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type holdoutsHandlers struct {
	*deps
	notifications *notificationHandlers
	mergeQueue    *mergeQueueHandlers
}

func (h *holdoutsHandlers) canManageHoldouts(c *gin.Context, projectID string) bool {
	if !authRequired() {
		return true
	}
	user, ok := h.requestUser(c.Request, true)
	if !ok || user.ID <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return false
	}
	if h.isPlatformAdmin(c.Request) {
		return true
	}
	project, found := h.repo.Project(projectID)
	if !found {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return false
	}
	_, manage := domain.ProjectCredentialAccess(project, user.ID, false)
	if !manage {
		c.JSON(http.StatusForbidden, gin.H{"error": "only project maintainers, owners, or platform admins can manage holdout scenarios and factory policies"})
		return false
	}
	return true
}

func (h *holdoutsHandlers) list(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectReader(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	scenarios := h.repo.HoldoutScenarios(projectID, false)
	evals := h.repo.HoldoutEvaluations(projectID, 15)
	policy := h.repo.FactoryPolicy(projectID)
	c.JSON(http.StatusOK, gin.H{
		"scenarios":   scenarios,
		"evaluations": evals,
		"policy":      policy,
	})
}

func (h *holdoutsHandlers) getFactoryPolicy(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectReader(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"policy": h.repo.FactoryPolicy(projectID)})
}

func (h *holdoutsHandlers) saveFactoryPolicy(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.canManageHoldouts(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req domain.FactoryPolicy
	if !decode(c, &req) {
		return
	}
	req.ProjectID = projectID
	saved, err := h.repo.SaveFactoryPolicy(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"policy": saved})
}

// listRunEvaluations returns full holdout evaluations recorded for one run so
// human reviewers in Team Review / Run Detail can inspect exact diagnostics.
func (h *holdoutsHandlers) listRunEvaluations(c *gin.Context) {
	runID := strings.TrimSpace(c.Param("id"))
	run, ok := h.repo.RunState(runID)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "run not found"})
		return
	}
	issueProject := ""
	if iss, found := h.repo.Issue(run.ExecutionContext.IssueID); found {
		issueProject = iss.ProjectID
	}
	projectID := domain.RunProjectID(run, issueProject)
	if projectID != "" && !h.requireProjectReader(c, projectID) {
		return
	}
	c.JSON(http.StatusOK, gin.H{"evaluations": h.repo.HoldoutEvaluationsByRun(runID, 10)})
}

func (h *holdoutsHandlers) create(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req domain.HoldoutScenario
	if !decode(c, &req) {
		return
	}
	if strings.EqualFold(strings.TrimSpace(req.CheckType), domain.HoldoutCheckCommand) && !h.canManageHoldouts(c, projectID) {
		return
	}
	req.ID = "ho-" + randomID()
	req.ProjectID = projectID
	if !req.Enabled && req.Title != "" {
		req.Enabled = true
	}
	if req.Source == "" {
		req.Source = domain.HoldoutSourceManual
	}
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		req.CreatedBy = user.ID
	}
	saved, err := h.repo.PutHoldoutScenario(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, saved)
}

func (h *holdoutsHandlers) update(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	scenarioID := strings.TrimSpace(c.Param("scenarioId"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	existing, ok := h.repo.HoldoutScenario(scenarioID)
	if !ok || existing.ProjectID != projectID {
		c.JSON(http.StatusNotFound, gin.H{"error": "holdout scenario not found"})
		return
	}
	var req domain.HoldoutScenario
	if !decode(c, &req) {
		return
	}
	if strings.EqualFold(strings.TrimSpace(req.CheckType), domain.HoldoutCheckCommand) && !h.canManageHoldouts(c, projectID) {
		return
	}
	req.ID = existing.ID
	req.ProjectID = existing.ProjectID
	req.CreatedBy = existing.CreatedBy
	req.CreatedAt = existing.CreatedAt
	if req.Title == "" {
		req.Title = existing.Title
	}
	saved, err := h.repo.PutHoldoutScenario(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, saved)
}

func (h *holdoutsHandlers) remove(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	scenarioID := strings.TrimSpace(c.Param("scenarioId"))
	if !h.canManageHoldouts(c, projectID) {
		return
	}
	deleted, err := h.repo.DeleteHoldoutScenario(projectID, scenarioID)
	if err != nil {
		respond(c, err)
		return
	}
	if !deleted {
		c.JSON(http.StatusNotFound, gin.H{"error": "holdout scenario not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

// promoteFromRun captures a human review finding or bug directly from a LOOP
// run into a permanent project Holdout Scenario (Review-to-Holdout flywheel).
func (h *holdoutsHandlers) promoteFromRun(c *gin.Context) {
	runID := strings.TrimSpace(c.Param("id"))
	run, ok := h.repo.RunState(runID)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "run not found"})
		return
	}
	issueProject := ""
	if iss, found := h.repo.Issue(run.ExecutionContext.IssueID); found {
		issueProject = iss.ProjectID
	}
	projectID := domain.RunProjectID(run, issueProject)
	if projectID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "run is not associated with a project"})
		return
	}
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	var req struct {
		Title            string `json:"title"`
		Description      string `json:"description"`
		Source           string `json:"source"`
		CheckType        string `json:"checkType"`
		TargetURL        string `json:"targetUrl"`
		ExpectedStatus   int    `json:"expectedStatus"`
		ExpectedContains string `json:"expectedContains"`
		AutonomyTier     string `json:"autonomyTier"`
	}
	if !decode(c, &req) {
		return
	}
	source := strings.TrimSpace(req.Source)
	if source == "" {
		source = domain.HoldoutSourceReview
	}
	var createdBy int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		createdBy = user.ID
	}
	saved, err := h.repo.PutHoldoutScenario(domain.HoldoutScenario{
		ID:               "ho-" + randomID(),
		ProjectID:        projectID,
		Title:            strings.TrimSpace(req.Title),
		Description:      strings.TrimSpace(req.Description),
		Source:           source,
		SourceRef:        runID,
		CheckType:        req.CheckType,
		TargetURL:        req.TargetURL,
		ExpectedStatus:   req.ExpectedStatus,
		ExpectedContains: req.ExpectedContains,
		Blind:            true,
		Enabled:          true,
		AutonomyTier:     req.AutonomyTier,
		CreatedBy:        createdBy,
	})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, saved)
}

func (h *holdoutsHandlers) evaluate(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req struct {
		RunID      string   `json:"runId"`
		TargetText string   `json:"targetText"`
		ScenarioID []string `json:"scenarioIds"`
		BlindView  bool     `json:"blindView"`
	}
	if c.Request.ContentLength > 0 {
		if !decode(c, &req) {
			return
		}
	}
	scenarios := h.repo.HoldoutScenarios(projectID, true)
	if len(req.ScenarioID) > 0 {
		want := map[string]bool{}
		for _, id := range req.ScenarioID {
			want[strings.TrimSpace(id)] = true
		}
		filtered := scenarios[:0]
		for _, s := range scenarios {
			if want[s.ID] {
				filtered = append(filtered, s)
			}
		}
		scenarios = filtered
	}
	var sb strings.Builder
	if req.TargetText != "" {
		sb.WriteString(req.TargetText)
		sb.WriteString("\n")
	}
	var wsDir, previewURL string
	if req.RunID != "" {
		if run, ok := h.repo.RunView(req.RunID); ok {
			if h.engine != nil {
				wsDir = h.engine.RunWorkspace(req.RunID)
			}
			if prev, hasPrev := h.repo.PreviewByRun(req.RunID); hasPrev {
				previewURL = strings.TrimSpace(prev.BackendURL)
			}
			for _, nr := range run.Nodes {
				if nr != nil && nr.Output != "" {
					sb.WriteString(nr.Output)
					sb.WriteString("\n")
				}
			}
			for _, art := range run.Artifacts {
				if art.Content != "" {
					sb.WriteString(art.Content)
					sb.WriteString("\n")
					continue
				}
				if art.ID != "" {
					if _, body, err := h.repo.OpenArtifactContent(c.Request.Context(), req.RunID, art.ID); err == nil && body != nil {
						data, _ := io.ReadAll(io.LimitReader(body, 512<<10))
						body.Close()
						sb.Write(data)
						sb.WriteString("\n")
					}
				}
			}
		}
	}
	results, passed, failed := holdout.Evaluate(c.Request.Context(), scenarios, holdout.Options{
		Corpus:       sb.String(),
		WorkspaceDir: wsDir,
		PreviewURL:   previewURL,
	})
	status := "passed"
	if failed > 0 {
		status = "failed"
	}
	var actorID int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
	}
	ev := domain.HoldoutEvaluation{
		ID:          "hev-" + randomID(),
		ProjectID:   projectID,
		RunID:       strings.TrimSpace(req.RunID),
		Status:      status,
		Total:       len(results),
		Passed:      passed,
		Failed:      failed,
		Results:     results,
		TriggeredBy: actorID,
		CreatedAt:   time.Now().UTC(),
	}
	if err := h.repo.PutHoldoutEvaluation(ev); err != nil {
		respond(c, err)
		return
	}
	if req.BlindView {
		masked := make([]domain.HoldoutCaseResult, len(ev.Results))
		for i, r := range ev.Results {
			masked[i] = r
			if r.Blind {
				masked[i].Diagnostic = r.BlindDiagnostic
			}
		}
		ev.Results = masked
	}
	c.JSON(http.StatusOK, ev)
}

// autoMergeShipMR schedules GitLab Merge When Pipeline Succeeds for any linked
// self-hosted GitLab MR on a Ship-tier auto-approved run.
func (h *holdoutsHandlers) autoMergeShipMR(ctx context.Context, run domain.Run) (string, string, error) {
	if h.sync == nil {
		return "skipped", "Git tracker service not enabled", nil
	}
	mrURL := ""
	if run.ExecutionContext.IssueID != "" {
		if iss, ok := h.repo.Issue(run.ExecutionContext.IssueID); ok {
			mrURL = strings.TrimSpace(iss.DeliveryMRURL)
			if mrURL == "" && len(iss.DeliveryMRs) > 0 {
				mrURL = strings.TrimSpace(iss.DeliveryMRs[0].URL)
			}
		}
	}
	if mrURL == "" {
		return "skipped", "No linked GitLab MR URL found on requirement", nil
	}
	if projectID := strings.TrimSpace(run.ExecutionContext.ProjectID); projectID != "" {
		if h.mergeQueue != nil {
			mqCfg := h.repo.MergeQueueConfig(projectID)
			if mqCfg.Enabled && mqCfg.AutoEnqueueOnShip {
				if item, _, err := h.mergeQueue.enqueueMR(projectID, domain.MergeQueueItem{
					ProjectID:     projectID,
					IssueID:       run.ExecutionContext.IssueID,
					RunID:         run.ID,
					MRURL:         mrURL,
					AutonomyTier:  domain.AutonomyShip,
					Priority:      1,
					HoldoutStatus: domain.MergeQueueHoldoutPassed,
					EnqueuedBy:    run.ExecutionContext.ResponsibleUserID,
				}); err == nil {
					return "scheduled", fmt.Sprintf("Enqueued in Refinery Merge Queue (#%d · %s)", item.Position, item.ID), nil
				}
			}
		}
		if svcHost, svcToken, hasSvc := h.repo.ProjectServiceGitLabToken(projectID); hasSvc {
			status, detail, err := h.sync.ScheduleGitLabAutoMergeWithToken(ctx, h.repo.PlatformGitHTTPSAddresses, svcHost, svcToken, mrURL)
			if err != nil || status != "skipped" {
				if detail != "" {
					detail += " (via Project Service Identity)"
				}
				return status, detail, err
			}
		}
	}
	return h.sync.ScheduleGitLabAutoMerge(ctx, h.repo.PlatformGitHTTPSAddresses, run.ExecutionContext.ResponsibleUserID, mrURL)
}

// notifyShipAutoApproved sends a concise digest to enabled project chat bots
// (e.g. Telegram Forum Topic) whenever a Delivery Gate auto-approves under Ship.
func (h *holdoutsHandlers) notifyShipAutoApproved(run domain.Run, node domain.WorkflowNode, decision domain.FactoryGateDecision) {
	if h.notifications == nil || h.notifications.service == nil || h.notifications.service.Interactions == nil {
		return
	}
	projectID := strings.TrimSpace(run.ExecutionContext.ProjectID)
	if projectID == "" {
		return
	}
	bots, err := h.repo.NotificationBots(projectID)
	if err != nil || len(bots) == 0 {
		return
	}
	title := run.WorkflowSnapshot.Name
	if run.ExecutionContext.IssueID != "" {
		if iss, ok := h.repo.Issue(run.ExecutionContext.IssueID); ok && iss.Title != "" {
			title = iss.Title
		}
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "[SHIP · Auto-approved] %s\n", title)
	fmt.Fprintf(&sb, "• Gate: %s\n", node.Name)
	fmt.Fprintf(&sb, "• Holdouts: %d/%d passed\n", decision.HoldoutPassed, decision.HoldoutTotal)
	if decision.Diff != nil && decision.Diff.Available {
		fmt.Fprintf(&sb, "• Diff: %d files (+%d/-%d LOC)\n", decision.Diff.FilesChanged, decision.Diff.LinesAdded, decision.Diff.LinesDeleted)
	}
	if decision.AutoMergeDetail != "" {
		fmt.Fprintf(&sb, "• GitLab Auto-Merge: %s\n", decision.AutoMergeDetail)
	}
	text := strings.TrimSpace(sb.String())
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, bot := range bots {
		if !bot.Enabled || bot.Target == nil || strings.TrimSpace(bot.Target.ID) == "" {
			continue
		}
		rows := [][2]string{
			{"Gate", node.Name},
			{"Holdouts", fmt.Sprintf("%d/%d passed", decision.HoldoutPassed, decision.HoldoutTotal)},
		}
		if decision.Diff != nil && decision.Diff.Available {
			rows = append(rows, [2]string{"Diff", fmt.Sprintf("%d files (+%d/-%d LOC)", decision.Diff.FilesChanged, decision.Diff.LinesAdded, decision.Diff.LinesDeleted)})
		}
		if decision.AutoMergeDetail != "" {
			rows = append(rows, [2]string{"Refinery / Auto-Merge", decision.AutoMergeDetail})
		}
		_ = h.notifications.service.Interactions.Push(ctx, bot, botinteraction.OutboundMessage{
			ChatID:   bot.Target.ID,
			ChatType: bot.Target.Type,
			Text:     text,
			Card: &botinteraction.PushCard{
				Tag:   "SHIP · AUTO-APPROVED",
				Title: title,
				Body:  "All blind Holdout Scenarios passed and diff stayed within Ship guardrails.",
				Rows:  rows,
				Hint:  fmt.Sprintf("Run ID: %s", run.ID),
			},
		})
	}
}

// notifyGateWaitingHuman pushes an immediate Review Card to enabled project
// chat channels (e.g. Telegram) whenever a Delivery Gate pauses for Show or Ask.
func (h *holdoutsHandlers) notifyGateWaitingHuman(run domain.Run, node domain.WorkflowNode, decision domain.FactoryGateDecision) {
	if h.notifications == nil || h.notifications.service == nil || h.notifications.service.Interactions == nil {
		return
	}
	projectID := strings.TrimSpace(run.ExecutionContext.ProjectID)
	if projectID == "" {
		return
	}
	bots, err := h.repo.NotificationBots(projectID)
	if err != nil || len(bots) == 0 {
		return
	}
	title := run.WorkflowSnapshot.Name
	if run.ExecutionContext.IssueID != "" {
		if iss, ok := h.repo.Issue(run.ExecutionContext.IssueID); ok && iss.Title != "" {
			title = iss.Title
		}
	}
	tierTag := strings.ToUpper(strings.TrimSpace(decision.EffectiveTier))
	if tierTag == "" {
		tierTag = "SHOW"
	}
	tag := tierTag + " · REVIEW NEEDED"
	if tierTag == "ASK" {
		tag = "ASK · CODEOWNERS REVIEW"
	}
	holdoutSummary := fmt.Sprintf("%d/%d passed", decision.HoldoutPassed, decision.HoldoutTotal)
	if decision.HoldoutFailed > 0 {
		holdoutSummary = fmt.Sprintf("%d/%d passed (%d caught)", decision.HoldoutPassed, decision.HoldoutTotal, decision.HoldoutFailed)
	} else if decision.HoldoutTotal == 0 {
		holdoutSummary = "No blind holdouts configured"
	}
	rows := [][2]string{
		{"Gate", node.Name},
		{"Autonomy Tier", tierTag},
		{"Holdouts", holdoutSummary},
	}
	if decision.Diff != nil && decision.Diff.Available {
		rows = append(rows, [2]string{"Diff", fmt.Sprintf("%d files (+%d/-%d LOC)", decision.Diff.FilesChanged, decision.Diff.LinesAdded, decision.Diff.LinesDeleted)})
	}
	reason := ""
	if len(decision.Reasons) > 0 {
		reason = strings.Join(decision.Reasons, "; ")
	}
	text := fmt.Sprintf("[%s] %s · Gate: %s · Holdouts: %s", tag, title, node.Name, holdoutSummary)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, bot := range bots {
		if !bot.Enabled || bot.Target == nil || strings.TrimSpace(bot.Target.ID) == "" {
			continue
		}
		_ = h.notifications.service.Interactions.Push(ctx, bot, botinteraction.OutboundMessage{
			ChatID:   bot.Target.ID,
			ChatType: bot.Target.Type,
			Text:     text,
			Card: &botinteraction.PushCard{
				Tag:      tag,
				Title:    title,
				Body:     "Delivery Gate paused for human review. Open Team Review in Orqestra to inspect the Evidence Bundle and approve or rework.",
				Rows:     rows,
				Reason:   reason,
				Required: "Approve to finish delivery & enter Refinery Merge Queue, or Reject to rework.",
				Hint:     fmt.Sprintf("Run ID: %s · Open #/approvals", run.ID),
			},
		})
	}
}
