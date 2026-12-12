package httpapi

import (
	"agentflow/internal/domain"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const gitlabWebhookPrefix = "/api/webhooks/gitlab/"

type webhooksHandlers struct {
	*deps
	mergeQueue *mergeQueueHandlers
}

func isGitLabWebhookIngestPath(path string) bool {
	rest, ok := strings.CutPrefix(path, gitlabWebhookPrefix)
	return ok && rest != "" && !strings.Contains(rest, "/")
}

func (h *webhooksHandlers) canManageProject(c *gin.Context, projectID string) bool {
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
		c.JSON(http.StatusForbidden, gin.H{"error": "only project maintainers, project owners, or platform administrators can manage webhooks"})
		return false
	}
	return true
}

func (h *webhooksHandlers) getGitLabConfig(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectReader(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	cfg := h.repo.GitLabWebhookConfig(projectID)
	deliveries := h.repo.GitLabWebhookDeliveries(projectID, 25)
	c.JSON(http.StatusOK, gin.H{
		"config":     cfg,
		"deliveries": deliveries,
	})
}

func (h *webhooksHandlers) saveGitLabConfig(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.canManageProject(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req struct {
		Enabled                  bool   `json:"enabled"`
		SecretToken              string `json:"secretToken"`
		ClearSecret              bool   `json:"clearSecret"`
		AutoReworkOnMention      bool   `json:"autoReworkOnMention"`
		AutoRepairOnPipelineFail bool   `json:"autoRepairOnPipelineFail"`
		MaxPipelineRepairs       int    `json:"maxPipelineRepairs"`
		AutoIntakeLabel          string `json:"autoIntakeLabel"`
		DefaultWorkflowID        string `json:"defaultWorkflowId"`
		AutonomyMode             string `json:"autonomyMode"`
	}
	if !decode(c, &req) {
		return
	}
	saved, err := h.repo.SaveGitLabWebhookConfig(domain.GitLabWebhookConfig{
		ProjectID:                projectID,
		Enabled:                  req.Enabled,
		AutoReworkOnMention:      req.AutoReworkOnMention,
		AutoRepairOnPipelineFail: req.AutoRepairOnPipelineFail,
		MaxPipelineRepairs:       req.MaxPipelineRepairs,
		AutoIntakeLabel:          req.AutoIntakeLabel,
		DefaultWorkflowID:        req.DefaultWorkflowID,
		AutonomyMode:             req.AutonomyMode,
	}, req.SecretToken, req.ClearSecret)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"config": saved})
}

func (h *webhooksHandlers) listDeliveries(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectReader(c, projectID) {
		return
	}
	limit := 30
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}
	c.JSON(http.StatusOK, gin.H{"deliveries": h.repo.GitLabWebhookDeliveries(projectID, limit)})
}

type gitlabWebhookPayload struct {
	ObjectKind string `json:"object_kind"`
	EventType  string `json:"event_type"`
	User       struct {
		ID       int64  `json:"id"`
		Name     string `json:"name"`
		Username string `json:"username"`
	} `json:"user"`
	Project struct {
		ID                int64  `json:"id"`
		Name              string `json:"name"`
		PathWithNamespace string `json:"path_with_namespace"`
		WebURL            string `json:"web_url"`
	} `json:"project"`
	ObjectAttributes struct {
		ID           int64  `json:"id"`
		IID          int    `json:"iid"`
		Title        string `json:"title"`
		Description  string `json:"description"`
		Action       string `json:"action"`
		State        string `json:"state"`
		Status       string `json:"status"`
		Ref          string `json:"ref"`
		URL          string `json:"url"`
		Note         string `json:"note"`
		NoteableType string `json:"noteable_type"`
		System       bool   `json:"system"`
		Position     *struct {
			NewPath string `json:"new_path"`
			OldPath string `json:"old_path"`
			NewLine int    `json:"new_line"`
			OldLine int    `json:"old_line"`
		} `json:"position"`
	} `json:"object_attributes"`
	MergeRequest *struct {
		ID           int64  `json:"id"`
		IID          int    `json:"iid"`
		Title        string `json:"title"`
		URL          string `json:"url"`
		SourceBranch string `json:"source_branch"`
		TargetBranch string `json:"target_branch"`
		State        string `json:"state"`
	} `json:"merge_request"`
	Labels []struct {
		Title string `json:"title"`
	} `json:"labels"`
	Builds []struct {
		ID     int64  `json:"id"`
		Name   string `json:"name"`
		Stage  string `json:"stage"`
		Status string `json:"status"`
	} `json:"builds"`
}

func (h *webhooksHandlers) ingestGitLab(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("projectId"))
	token := c.GetHeader("X-Gitlab-Token")
	cfg, ok := h.repo.VerifyGitLabWebhookToken(projectID, token)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid or disabled GitLab webhook token"})
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, 2<<20))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "failed to read webhook body"})
		return
	}
	var payload gitlabWebhookPayload
	if err := json.Unmarshal(rawBody, &payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON webhook payload"})
		return
	}
	eventType := strings.TrimSpace(c.GetHeader("X-Gitlab-Event"))
	if eventType == "" {
		eventType = strings.TrimSpace(payload.ObjectKind)
	}
	deliveryKey := strings.TrimSpace(c.GetHeader("X-Gitlab-Event-UUID"))
	if deliveryKey == "" {
		sum := sha256.Sum256(append([]byte(eventType+"\x00"), rawBody...))
		deliveryKey = "sha256:" + hex.EncodeToString(sum[:16])
	}
	deliveryID := "glwh-" + randomID()
	inserted, err := h.repo.RecordGitLabWebhookDelivery(domain.GitLabWebhookDelivery{
		ID:          deliveryID,
		ProjectID:   projectID,
		DeliveryKey: deliveryKey,
		EventType:   eventType,
		Status:      "received",
		CreatedAt:   time.Now().UTC(),
	})
	if err != nil {
		respond(c, err)
		return
	}
	if !inserted {
		c.JSON(http.StatusOK, gin.H{"status": "duplicate", "deliveryKey": deliveryKey})
		return
	}

	var status, action, summary, issueID, runID, mrURL string
	switch strings.ToLower(strings.TrimSpace(payload.ObjectKind)) {
	case "note":
		status, action, summary, issueID, runID, mrURL = h.handleGitLabNote(cfg, payload)
	case "pipeline":
		status, action, summary, issueID, runID, mrURL = h.handleGitLabPipeline(cfg, payload)
	case "issue":
		status, action, summary, issueID, runID, mrURL = h.handleGitLabIssue(cfg, payload)
	default:
		status, action, summary = "ignored", "unsupported_event", fmt.Sprintf("Ignored GitLab event %q", payload.ObjectKind)
	}
	_ = h.repo.UpdateGitLabWebhookDelivery(deliveryID, status, action, summary, issueID, runID, mrURL)
	c.JSON(http.StatusOK, gin.H{
		"deliveryId": deliveryID,
		"status":     status,
		"action":     action,
		"summary":    summary,
		"issueId":    issueID,
		"runId":      runID,
	})
}

var orqestraMentionRE = regexp.MustCompile(`(?is)@orqestra\b\s*(.*)`)

func parseOrqestraMention(note string) (cmd, body string, ok bool) {
	m := orqestraMentionRE.FindStringSubmatch(note)
	if len(m) < 2 {
		return "", "", false
	}
	rest := strings.TrimSpace(m[1])
	if rest == "" {
		return "fix", "", true
	}
	fields := strings.Fields(rest)
	first := strings.ToLower(strings.TrimRight(fields[0], ":"))
	switch first {
	case "approve", "lgtm", "ship":
		return "approve", strings.TrimSpace(strings.TrimPrefix(rest, fields[0])), true
	case "fix", "rework", "revise", "changes":
		return "fix", strings.TrimSpace(strings.TrimPrefix(rest, fields[0])), true
	default:
		return "fix", rest, true
	}
}

func (h *webhooksHandlers) handleGitLabNote(cfg domain.GitLabWebhookConfig, payload gitlabWebhookPayload) (status, action, summary, issueID, runID, mrURL string) {
	if payload.ObjectAttributes.System || payload.MergeRequest == nil || !strings.EqualFold(payload.ObjectAttributes.NoteableType, "MergeRequest") {
		return "ignored", "non_mr_note", "Ignored non-MR or system note", "", "", ""
	}
	mrURL = strings.TrimSpace(payload.MergeRequest.URL)
	cmd, body, mentioned := parseOrqestraMention(payload.ObjectAttributes.Note)
	if !mentioned {
		return "ignored", "no_mention", "MR note did not mention @orqestra", "", "", mrURL
	}
	if !cfg.AutoReworkOnMention {
		return "ignored", "mention_disabled", "@orqestra MR command ignored (autoReworkOnMention disabled)", "", "", mrURL
	}
	issue, run := h.findLinkedProjectIssueAndRun(cfg.ProjectID, mrURL, payload.MergeRequest.SourceBranch)
	if issue.ID != "" {
		issueID = issue.ID
	}
	if run.ID != "" {
		runID = run.ID
	}
	author := strings.TrimSpace(payload.User.Username)
	if author == "" {
		author = strings.TrimSpace(payload.User.Name)
	}
	location := ""
	if pos := payload.ObjectAttributes.Position; pos != nil {
		p := strings.TrimSpace(pos.NewPath)
		if p == "" {
			p = strings.TrimSpace(pos.OldPath)
		}
		line := pos.NewLine
		if line == 0 {
			line = pos.OldLine
		}
		if p != "" {
			if line > 0 {
				location = fmt.Sprintf(" at %s:%d", p, line)
			} else {
				location = " at " + p
			}
		}
	}
	feedback := fmt.Sprintf("GitLab MR !%d note from @%s%s: %s", payload.MergeRequest.IID, author, location, strings.TrimSpace(body))
	if issue.ID != "" {
		_ = h.repo.PutComment(domain.IssueComment{
			ID:         "icmt-" + randomID(),
			IssueID:    issue.ID,
			AuthorType: "gitlab",
			AuthorID:   author,
			Body:       feedback,
			CreatedAt:  time.Now().UTC(),
		})
	}
	if run.ID == "" {
		if issue.ID != "" {
			return "processed", "comment_recorded", "Recorded @orqestra MR feedback on linked requirement (no active run waiting)", issueID, "", mrURL
		}
		return "ignored", "mr_not_linked", fmt.Sprintf("No linked Orqestra requirement or run found for MR %s", mrURL), "", "", mrURL
	}
	nodeID, reworkTargetID := waitingGateAndReworkTarget(run)
	if cmd == "approve" {
		if run.Status != "waiting" || nodeID == "" {
			return "ignored", "not_waiting", "Run is not currently awaiting human approval", issueID, runID, mrURL
		}
		if err := h.engine.Approve(run.ID, nodeID, feedback); err != nil {
			return "failed", "approve_failed", err.Error(), issueID, runID, mrURL
		}
		return "processed", "mr_approved", fmt.Sprintf("Approved waiting step %q via GitLab MR comment from @%s", nodeID, author), issueID, runID, mrURL
	}
	if run.Status == "waiting" && nodeID != "" && reworkTargetID != "" {
		err := h.engine.Reject(run.ID, domain.RejectRequest{
			NodeID:   nodeID,
			TargetID: reworkTargetID,
			Reason:   feedback,
			Context:  feedback,
		})
		if err != nil {
			return "failed", "rework_failed", err.Error(), issueID, runID, mrURL
		}
		return "processed", "mr_rework", fmt.Sprintf("Sent run back to %q from GitLab MR !%d%s", reworkTargetID, payload.MergeRequest.IID, location), issueID, runID, mrURL
	}
	return "processed", "comment_recorded", "Recorded @orqestra MR feedback (run has no waiting rework gate)", issueID, runID, mrURL
}

func (h *webhooksHandlers) handleGitLabPipeline(cfg domain.GitLabWebhookConfig, payload gitlabWebhookPayload) (status, action, summary, issueID, runID, mrURL string) {
	pipeStatus := strings.ToLower(strings.TrimSpace(payload.ObjectAttributes.Status))
	if payload.MergeRequest != nil {
		mrURL = strings.TrimSpace(payload.MergeRequest.URL)
	}
	if pipeStatus == "success" {
		if h.mergeQueue != nil && payload.MergeRequest != nil {
			if handled, msg := h.mergeQueue.onGitLabPipelineStatus(context.Background(), cfg.ProjectID, mrURL, payload.MergeRequest.IID, pipeStatus); handled {
				return "processed", "refinery_pipeline_passed", msg, "", "", mrURL
			}
		}
		return "ignored", "pipeline_success", "Ignored pipeline status \"success\"", "", "", mrURL
	}
	if pipeStatus != "failed" {
		return "ignored", "pipeline_" + pipeStatus, fmt.Sprintf("Ignored pipeline status %q", pipeStatus), "", "", mrURL
	}
	if h.mergeQueue != nil && payload.MergeRequest != nil {
		_, _ = h.mergeQueue.onGitLabPipelineStatus(context.Background(), cfg.ProjectID, mrURL, payload.MergeRequest.IID, pipeStatus)
	}
	branch := strings.TrimSpace(payload.ObjectAttributes.Ref)
	issue, run := h.findLinkedProjectIssueAndRun(cfg.ProjectID, mrURL, branch)
	if issue.ID != "" {
		issueID = issue.ID
	}
	if run.ID != "" {
		runID = run.ID
	}
	var failedJobs []string
	for _, b := range payload.Builds {
		if strings.EqualFold(b.Status, "failed") {
			failedJobs = append(failedJobs, fmt.Sprintf("%s (%s)", b.Name, b.Stage))
		}
	}
	diag := fmt.Sprintf("GitLab CI pipeline #%d failed on branch %q", payload.ObjectAttributes.ID, branch)
	if len(failedJobs) > 0 {
		diag += ": failed jobs " + strings.Join(failedJobs, ", ")
	}
	if issue.ID != "" {
		_ = h.repo.PutComment(domain.IssueComment{
			ID:         "icmt-" + randomID(),
			IssueID:    issue.ID,
			AuthorType: "gitlab-ci",
			AuthorID:   "pipeline",
			Body:       diag,
			CreatedAt:  time.Now().UTC(),
		})
	}
	if !cfg.AutoRepairOnPipelineFail {
		return "processed", "pipeline_logged", diag + " (auto-repair disabled)", issueID, runID, mrURL
	}
	if run.ID == "" {
		return "ignored", "pipeline_unlinked", diag + " (no matching run)", issueID, "", mrURL
	}
	prior := h.repo.CountGitLabPipelineRepairs(cfg.ProjectID, run.ID)
	if prior >= cfg.MaxPipelineRepairs {
		return "ignored", "repair_limit_reached", fmt.Sprintf("Auto-repair budget reached (%d/%d) for run %s", prior, cfg.MaxPipelineRepairs, run.ID), issueID, runID, mrURL
	}
	nodeID, reworkTargetID := waitingGateAndReworkTarget(run)
	if run.Status == "waiting" && nodeID != "" && reworkTargetID != "" {
		err := h.engine.Reject(run.ID, domain.RejectRequest{
			NodeID:   nodeID,
			TargetID: reworkTargetID,
			Reason:   diag,
			Context:  diag + ". Inspect CI failures, fix the root cause, re-run tests, and push updated commits.",
		})
		if err != nil {
			return "failed", "pipeline_repair_failed", err.Error(), issueID, runID, mrURL
		}
		return "processed", "pipeline_repair", fmt.Sprintf("Triggered CI auto-repair (%d/%d) on step %q", prior+1, cfg.MaxPipelineRepairs, reworkTargetID), issueID, runID, mrURL
	}
	return "processed", "pipeline_logged", diag, issueID, runID, mrURL
}

func (h *webhooksHandlers) handleGitLabIssue(cfg domain.GitLabWebhookConfig, payload gitlabWebhookPayload) (status, action, summary, issueID, runID, mrURL string) {
	act := strings.ToLower(strings.TrimSpace(payload.ObjectAttributes.Action))
	if act != "open" && act != "update" && act != "reopen" {
		return "ignored", "issue_" + act, fmt.Sprintf("Ignored GitLab issue action %q", act), "", "", ""
	}
	targetLabel := strings.ToLower(strings.TrimSpace(cfg.AutoIntakeLabel))
	matchedLabel := targetLabel == ""
	for _, lbl := range payload.Labels {
		if strings.EqualFold(strings.TrimSpace(lbl.Title), targetLabel) {
			matchedLabel = true
			break
		}
	}
	if !matchedLabel {
		return "ignored", "label_mismatch", fmt.Sprintf("GitLab issue #%d does not carry intake label %q", payload.ObjectAttributes.IID, cfg.AutoIntakeLabel), "", "", ""
	}
	extID := strconv.FormatInt(payload.ObjectAttributes.ID, 10)
	extURL := strings.TrimSpace(payload.ObjectAttributes.URL)
	now := time.Now().UTC()

	// Idempotent lookup by ExternalRef.ExternalID / ExternalURL within project.
	var existing domain.Issue
	for _, cand := range h.repo.IssuesByProject(cfg.ProjectID) {
		if cand.ExternalRef != nil && strings.EqualFold(cand.ExternalRef.Source, "gitlab") &&
			(cand.ExternalRef.ExternalID == extID || (extURL != "" && cand.ExternalRef.ExternalURL == extURL)) {
			existing = cand
			break
		}
	}
	if existing.ID != "" {
		existing.Title = strings.TrimSpace(payload.ObjectAttributes.Title)
		existing.Description = payload.ObjectAttributes.Description
		existing.ExternalRef.ExternalState = strings.TrimSpace(payload.ObjectAttributes.State)
		existing.ExternalRef.SyncedAt = now
		existing.UpdatedAt = now
		if err := h.repo.PutIssue(existing); err != nil {
			return "failed", "issue_update_failed", err.Error(), existing.ID, "", ""
		}
		return "processed", "issue_updated", fmt.Sprintf("Updated linked requirement %s from GitLab issue #%d", existing.ID, payload.ObjectAttributes.IID), existing.ID, "", ""
	}

	project, _ := h.repo.Project(cfg.ProjectID)
	wfID := strings.TrimSpace(cfg.DefaultWorkflowID)
	if wfID == "" {
		wfID = strings.TrimSpace(project.WorkflowID)
	}
	created := domain.Issue{
		ID:           "iss-" + randomID(),
		ProjectID:    cfg.ProjectID,
		Title:        strings.TrimSpace(payload.ObjectAttributes.Title),
		Description:  payload.ObjectAttributes.Description,
		Status:       "todo",
		Priority:     "medium",
		Kind:         "requirement",
		Source:       "gitlab",
		WorkflowID:   wfID,
		RepositoryID: project.DefaultRepositoryID,
		ExternalRef: &domain.ExternalRef{
			Source:        "gitlab",
			ExternalID:    extID,
			ExternalIID:   payload.ObjectAttributes.IID,
			ExternalURL:   extURL,
			ExternalState: strings.TrimSpace(payload.ObjectAttributes.State),
			ExternalType:  "issue",
			SyncedAt:      now,
			Imported:      true,
		},
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := h.repo.PutIssue(created); err != nil {
		return "failed", "issue_create_failed", err.Error(), "", "", ""
	}
	return "processed", "issue_created", fmt.Sprintf("Created requirement %s from GitLab issue #%d (tier: %s)", created.ID, payload.ObjectAttributes.IID, cfg.AutonomyMode), created.ID, "", ""
}

func (h *webhooksHandlers) findLinkedProjectIssueAndRun(projectID, mrURL, branch string) (domain.Issue, domain.Run) {
	mrURL = strings.TrimRight(strings.TrimSpace(mrURL), "/")
	branch = strings.TrimSpace(branch)
	var matchedIssue domain.Issue
	for _, iss := range h.repo.IssuesByProject(projectID) {
		if mrURL != "" {
			if strings.TrimRight(strings.TrimSpace(iss.DeliveryMRURL), "/") == mrURL {
				matchedIssue = iss
				break
			}
			for _, dm := range iss.DeliveryMRs {
				if strings.TrimRight(strings.TrimSpace(dm.URL), "/") == mrURL {
					matchedIssue = iss
					break
				}
			}
			if matchedIssue.ID != "" {
				break
			}
		}
		if branch != "" && matchedIssue.ID == "" {
			if strings.TrimSpace(iss.BaseBranch) == branch {
				matchedIssue = iss
			}
			for _, b := range iss.RepositoryBranches {
				if strings.TrimSpace(b) == branch {
					matchedIssue = iss
					break
				}
			}
		}
	}
	var matchedRun domain.Run
	for _, summary := range h.repo.Runs() {
		if summary.ExecutionContext.ProjectID != projectID {
			continue
		}
		if matchedIssue.ID != "" && summary.ExecutionContext.IssueID == matchedIssue.ID {
			if full, ok := h.repo.RunState(summary.ID); ok {
				if full.Status == "waiting" || matchedRun.ID == "" {
					matchedRun = full
					if full.Status == "waiting" {
						break
					}
				}
			}
			continue
		}
		if branch != "" && runMatchesBranch(summary, branch) {
			if full, ok := h.repo.RunState(summary.ID); ok {
				if full.Status == "waiting" || matchedRun.ID == "" {
					matchedRun = full
				}
			}
		}
	}
	if matchedIssue.ID == "" && matchedRun.ExecutionContext.IssueID != "" {
		if iss, ok := h.repo.Issue(matchedRun.ExecutionContext.IssueID); ok {
			matchedIssue = iss
		}
	}
	return matchedIssue, matchedRun
}

func runMatchesBranch(run domain.Run, branch string) bool {
	if strings.TrimSpace(run.Repository.WorkBranch) == branch {
		return true
	}
	for _, r := range run.Repositories {
		if strings.TrimSpace(r.WorkBranch) == branch {
			return true
		}
	}
	return false
}

func waitingGateAndReworkTarget(run domain.Run) (nodeID, targetID string) {
	var waitingNode *domain.WorkflowNode
	for i := range run.WorkflowSnapshot.Nodes {
		n := &run.WorkflowSnapshot.Nodes[i]
		nr := run.Nodes[n.ID]
		if nr != nil && nr.Status == "waiting_approval" {
			nodeID = n.ID
			waitingNode = n
			break
		}
	}
	if nodeID == "" {
		return "", ""
	}
	if waitingNode != nil && strings.TrimSpace(waitingNode.RejectTo) != "" {
		return nodeID, strings.TrimSpace(waitingNode.RejectTo)
	}
	// Fall back to the nearest upstream agent/script node.
	incoming := map[string][]string{}
	nodeType := map[string]string{}
	for _, n := range run.WorkflowSnapshot.Nodes {
		nodeType[n.ID] = n.Type
	}
	for _, edge := range run.WorkflowSnapshot.Edges {
		if edge.When == "reject" || edge.When == "rejected" {
			continue
		}
		incoming[edge.Target] = append(incoming[edge.Target], edge.Source)
	}
	queue := append([]string(nil), incoming[nodeID]...)
	seen := map[string]bool{nodeID: true}
	for len(queue) > 0 {
		curr := queue[0]
		queue = queue[1:]
		if seen[curr] {
			continue
		}
		seen[curr] = true
		if nodeType[curr] == "agent" || nodeType[curr] == "script" {
			return nodeID, curr
		}
		queue = append(queue, incoming[curr]...)
	}
	return nodeID, ""
}
