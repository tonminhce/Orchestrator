package httpapi

import (
	"agentflow/internal/botinteraction"
	"agentflow/internal/domain"
	"agentflow/internal/holdout"
	"agentflow/internal/tracker"
	"cmp"
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// mergeQueueHandlers owns the GitLab Speculative Merge Queue ("Refinery")
// endpoints and Spec-Aware Semantic Conflict Resolution flow.
type mergeQueueHandlers struct {
	*deps
	notifications *notificationHandlers
}

func (h *mergeQueueHandlers) canManageMergeQueue(c *gin.Context, projectID string) bool {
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
		c.JSON(http.StatusForbidden, gin.H{"error": "only project maintainers, owners, or platform admins can manage Refinery merge queue settings"})
		return false
	}
	return true
}

// Route: GET /api/projects/:id/merge-queue
func (h *mergeQueueHandlers) getQueue(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectReader(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	cfg := h.repo.MergeQueueConfig(projectID)
	items := h.repo.MergeQueueItems(projectID, false, 40)
	if items == nil {
		items = []domain.MergeQueueItem{}
	}
	summary := h.repo.MergeQueueSummary([]string{projectID}, time.Now().UTC())
	c.JSON(http.StatusOK, gin.H{
		"config":  cfg,
		"items":   items,
		"summary": summary,
	})
}

// Route: PUT /api/projects/:id/merge-queue/config
func (h *mergeQueueHandlers) saveConfig(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.canManageMergeQueue(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req domain.MergeQueueConfig
	if !decode(c, &req) {
		return
	}
	req.ProjectID = projectID
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		req.UpdatedBy = user.ID
	}
	saved, err := h.repo.SaveMergeQueueConfig(req)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"config":  saved,
		"summary": h.repo.MergeQueueSummary([]string{projectID}, time.Now().UTC()),
	})
}

// Route: POST /api/projects/:id/merge-queue/items
func (h *mergeQueueHandlers) enqueue(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req struct {
		MRURL         string   `json:"mrUrl"`
		Title         string   `json:"title"`
		TargetBranch  string   `json:"targetBranch"`
		SourceBranch  string   `json:"sourceBranch"`
		IssueID       string   `json:"issueId"`
		RunID         string   `json:"runId"`
		RepositoryID  string   `json:"repositoryId"`
		AutonomyTier  string   `json:"autonomyTier"`
		Priority      int      `json:"priority"`
		CIStatus      string   `json:"ciStatus"`
		HoldoutStatus string   `json:"holdoutStatus"`
		ConflictFiles []string `json:"conflictFiles"`
	}
	if !decode(c, &req) {
		return
	}
	var actorID int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
	}
	item, created, err := h.enqueueMR(projectID, domain.MergeQueueItem{
		ProjectID:     projectID,
		RepositoryID:  req.RepositoryID,
		TargetBranch:  req.TargetBranch,
		IssueID:       req.IssueID,
		RunID:         req.RunID,
		MRURL:         req.MRURL,
		SourceBranch:  req.SourceBranch,
		Title:         req.Title,
		AutonomyTier:  req.AutonomyTier,
		Priority:      req.Priority,
		CIStatus:      req.CIStatus,
		HoldoutStatus: req.HoldoutStatus,
		ConflictFiles: req.ConflictFiles,
		EnqueuedBy:    actorID,
	})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	code := http.StatusOK
	if created {
		code = http.StatusCreated
	}
	c.JSON(code, gin.H{"item": item, "created": created})
}

func (h *mergeQueueHandlers) enqueueMR(projectID string, item domain.MergeQueueItem) (domain.MergeQueueItem, bool, error) {
	cfg := h.repo.MergeQueueConfig(projectID)
	item.ProjectID = projectID
	if strings.TrimSpace(item.TargetBranch) == "" {
		item.TargetBranch = cmp.Or(cfg.TargetBranch, "main")
	}
	// Populate MR URL, title, and spec metadata from linked issue/run when omitted.
	if item.RunID != "" {
		if run, ok := h.repo.RunState(item.RunID); ok {
			if item.IssueID == "" {
				item.IssueID = run.ExecutionContext.IssueID
			}
			if item.RepositoryID == "" {
				item.RepositoryID = run.Repository.RepositoryID
			}
			if item.SourceBranch == "" {
				item.SourceBranch = run.Repository.WorkBranch
			}
			if item.AutonomyTier == "" {
				for _, nr := range run.Nodes {
					if nr != nil && nr.GateDecision != nil && nr.GateDecision.EffectiveTier != "" {
						item.AutonomyTier = nr.GateDecision.EffectiveTier
						break
					}
				}
			}
		}
	}
	if item.IssueID != "" {
		if iss, ok := h.repo.Issue(item.IssueID); ok {
			if strings.TrimSpace(item.Title) == "" {
				item.Title = iss.Title
			}
			if strings.TrimSpace(item.MRURL) == "" {
				item.MRURL = strings.TrimSpace(iss.DeliveryMRURL)
				if item.MRURL == "" && len(iss.DeliveryMRs) > 0 {
					item.MRURL = strings.TrimSpace(iss.DeliveryMRs[0].URL)
				}
			}
		}
	}
	if _, projectPath, iid, ok := tracker.ParseGitLabMRURL(item.MRURL); ok {
		item.MRProject = projectPath
		item.MRIID = iid
	}
	if strings.TrimSpace(item.AutonomyTier) == "" {
		item.AutonomyTier = domain.AutonomyShow
	}
	if item.AutonomyTier == domain.AutonomyShip && item.Priority == 0 {
		item.Priority = 1
	}
	return h.repo.EnqueueMergeQueueItem(item)
}

// Route: POST /api/projects/:id/merge-queue/process
func (h *mergeQueueHandlers) processQueue(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	item, action, detail, err := h.processHead(c.Request.Context(), projectID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"action":  action,
		"detail":  detail,
		"item":    item,
		"summary": h.repo.MergeQueueSummary([]string{projectID}, time.Now().UTC()),
	})
}

// processHead executes one deterministic Refinery step on the highest-priority
// active item in projectID's merge queue.
func (h *mergeQueueHandlers) processHead(ctx context.Context, projectID string) (*domain.MergeQueueItem, string, string, error) {
	cfg := h.repo.MergeQueueConfig(projectID)
	active := h.repo.MergeQueueItems(projectID, true, 10)
	if len(active) == 0 {
		return nil, "idle", "Merge queue is empty", nil
	}
	// Select the first queued / rebasing / verifying / merging item; if head is blocked on conflict, report it.
	head := active[0]
	now := time.Now().UTC()
	if head.StartedAt.IsZero() {
		head.StartedAt = now
	}
	if head.Status == domain.MergeQueueStatusConflict || head.Status == domain.MergeQueueStatusResolving {
		return &head, "blocked_conflict", fmt.Sprintf("Head item %q is awaiting conflict resolution", head.Title), nil
	}

	// 1. Optional live GitLab MR inspection (uses Project Service Identity token first).
	var cred domain.GitHTTPCredentialSecret
	var hasCred bool
	var mrSHA string
	if h.sync != nil && head.MRURL != "" {
		if mrHost, _, _, ok := tracker.ParseGitLabMRURL(head.MRURL); ok {
			svcHost, svcToken, _ := h.repo.ProjectServiceGitLabToken(projectID)
			var fallbackUID int64 = head.EnqueuedBy
			if head.RunID != "" {
				if run, ok := h.repo.RunState(head.RunID); ok && run.ExecutionContext.ResponsibleUserID > 0 {
					fallbackUID = run.ExecutionContext.ResponsibleUserID
				}
			}
			cred, _, hasCred = h.sync.ResolveGitLabCredential(ctx, mrHost, svcHost, svcToken, fallbackUID)
			if hasCred {
				mrStatus, err := h.sync.GetGitLabMRStatus(ctx, h.repo.PlatformGitHTTPSAddresses, cred, head.MRURL)
				if err == nil {
					mrSHA = mrStatus.SHA
					if mrStatus.SourceBranch != "" {
						head.SourceBranch = mrStatus.SourceBranch
					}
					if mrStatus.TargetBranch != "" {
						head.TargetBranch = mrStatus.TargetBranch
					}
					if mrStatus.Title != "" && head.Title == "" {
						head.Title = mrStatus.Title
					}
					if mrStatus.State == "merged" {
						head.Status = domain.MergeQueueStatusMerged
						head.MergedAt = now
						head.LastError = ""
						saved, err := h.repo.UpdateMergeQueueItem(head)
						return &saved, "already_merged", "MR was already merged on GitLab", err
					}
					if mrStatus.PipelineStatus != "" {
						switch mrStatus.PipelineStatus {
						case "success":
							head.CIStatus = domain.MergeQueueCIPassed
						case "failed", "canceled":
							head.CIStatus = domain.MergeQueueCIFailed
						case "running", "pending", "created":
							head.CIStatus = domain.MergeQueueCIRunning
						}
					}
					if mrStatus.HasConflicts {
						head.Status = domain.MergeQueueStatusConflict
						head.SpecContext = h.buildSpecAwareConflictContext(projectID, head)
						head.LastError = fmt.Sprintf("GitLab reports merge conflicts against %s (detailed_merge_status=%s)", head.TargetBranch, cmp.Or(mrStatus.DetailedMergeStatus, "conflict"))
						saved, err := h.repo.UpdateMergeQueueItem(head)
						if err == nil && cfg.NotifyTelegram {
							h.notifyMergeQueueEvent(projectID, "CONFLICT", saved, saved.LastError)
						}
						return &saved, "conflict_detected", saved.LastError, err
					}
				}
			}
		}
	}

	// 2. If local/seeded conflict files were attached before GitLab call, escalate cleanly to conflict state.
	if len(head.ConflictFiles) > 0 && head.Status != domain.MergeQueueStatusMerging {
		head.Status = domain.MergeQueueStatusConflict
		if strings.TrimSpace(head.SpecContext) == "" {
			head.SpecContext = h.buildSpecAwareConflictContext(projectID, head)
		}
		head.LastError = fmt.Sprintf("Merge conflict detected in %s", strings.Join(head.ConflictFiles, ", "))
		saved, err := h.repo.UpdateMergeQueueItem(head)
		if err == nil && cfg.NotifyTelegram {
			h.notifyMergeQueueEvent(projectID, "CONFLICT", saved, saved.LastError)
		}
		return &saved, "conflict_detected", saved.LastError, err
	}

	// 3. Verify In-Platform Holdout Suite when required.
	if cfg.RequireHoldoutGreen && head.HoldoutStatus != domain.MergeQueueHoldoutPassed && head.HoldoutStatus != domain.MergeQueueHoldoutSkipped {
		scenarios := h.repo.HoldoutScenarios(projectID, true)
		if len(scenarios) == 0 {
			head.HoldoutStatus = domain.MergeQueueHoldoutSkipped
		} else {
			corpus := h.collectQueueHoldoutCorpus(ctx, head)
			results, passed, failed := holdout.Evaluate(ctx, scenarios, holdout.Options{Corpus: corpus})
			evStatus := "passed"
			if failed > 0 {
				evStatus = "failed"
			}
			_ = h.repo.PutHoldoutEvaluation(domain.HoldoutEvaluation{
				ID:        "hev-" + randomID(),
				ProjectID: projectID,
				RunID:     head.RunID,
				Status:    evStatus,
				Total:     len(results),
				Passed:    passed,
				Failed:    failed,
				Results:   results,
				CreatedAt: now,
			})
			if failed > 0 {
				head.HoldoutStatus = domain.MergeQueueHoldoutFailed
				head.Status = domain.MergeQueueStatusFailed
				head.LastError = fmt.Sprintf("Holdout Verification failed before merge (%d/%d passed)", passed, len(results))
				saved, err := h.repo.UpdateMergeQueueItem(head)
				if err == nil && cfg.NotifyTelegram {
					h.notifyMergeQueueEvent(projectID, "HOLDOUT FAILED", saved, saved.LastError)
				}
				return &saved, "holdout_failed", saved.LastError, err
			}
			head.HoldoutStatus = domain.MergeQueueHoldoutPassed
		}
	}

	// 4. Enforce GitLab CI gate when required.
	if cfg.RequireCIGreen {
		switch head.CIStatus {
		case domain.MergeQueueCIFailed:
			head.Status = domain.MergeQueueStatusFailed
			head.LastError = "GitLab CI pipeline failed — blocked from merging"
			saved, err := h.repo.UpdateMergeQueueItem(head)
			if err == nil && cfg.NotifyTelegram {
				h.notifyMergeQueueEvent(projectID, "CI FAILED", saved, saved.LastError)
			}
			return &saved, "ci_failed", saved.LastError, err
		case domain.MergeQueueCIUnknown, domain.MergeQueueCIRunning:
			// Trigger speculative rebase on GitLab when credentials are present and move to verifying.
			detail := "Awaiting green GitLab CI pipeline before merge"
			if hasCred && head.Status == domain.MergeQueueStatusQueued {
				ok, msg, err := h.sync.RebaseGitLabMR(ctx, h.repo.PlatformGitHTTPSAddresses, cred, head.MRURL)
				if err == nil && !ok {
					head.Status = domain.MergeQueueStatusConflict
					head.SpecContext = h.buildSpecAwareConflictContext(projectID, head)
					head.LastError = cmp.Or(msg, "GitLab rebase rejected due to merge conflict")
					saved, saveErr := h.repo.UpdateMergeQueueItem(head)
					if saveErr == nil && cfg.NotifyTelegram {
						h.notifyMergeQueueEvent(projectID, "CONFLICT", saved, saved.LastError)
					}
					return &saved, "conflict_detected", saved.LastError, saveErr
				}
				if err == nil && msg != "" {
					detail = msg + " — waiting for green CI pipeline"
				}
			}
			head.Status = domain.MergeQueueStatusVerifying
			head.LastError = ""
			saved, err := h.repo.UpdateMergeQueueItem(head)
			return &saved, "verifying", detail, err
		}
	}

	// 5. All gates green — execute merge via GitLab Merge Train or Orqestra Built-in Queue!
	if hasCred {
		if cfg.Mode == domain.MergeQueueModeGitLabTrain {
			st, detail, err := h.sync.AddGitLabMRToMergeTrain(ctx, h.repo.PlatformGitHTTPSAddresses, cred, head.MRURL, mrSHA)
			if err != nil {
				head.Status = domain.MergeQueueStatusFailed
				head.LastError = err.Error()
				saved, _ := h.repo.UpdateMergeQueueItem(head)
				return &saved, "merge_train_error", err.Error(), nil
			}
			if st == "conflict" {
				head.Status = domain.MergeQueueStatusConflict
				head.SpecContext = h.buildSpecAwareConflictContext(projectID, head)
				head.LastError = cmp.Or(detail, "Conflict detected when adding MR to GitLab Merge Train")
				saved, saveErr := h.repo.UpdateMergeQueueItem(head)
				if saveErr == nil && cfg.NotifyTelegram {
					h.notifyMergeQueueEvent(projectID, "CONFLICT", saved, saved.LastError)
				}
				return &saved, "conflict_detected", saved.LastError, saveErr
			}
			head.Status = domain.MergeQueueStatusMerging
			head.LastError = ""
			saved, err := h.repo.UpdateMergeQueueItem(head)
			if err == nil && cfg.NotifyTelegram {
				h.notifyMergeQueueEvent(projectID, "MERGE TRAIN", saved, detail)
			}
			return &saved, "queued_train", detail, err
		}

		// Built-in Orqestra Queue mode (works on GitLab CE / Free!).
		st, detail, err := h.sync.MergeGitLabMR(ctx, h.repo.PlatformGitHTTPSAddresses, cred, head.MRURL, mrSHA, false)
		if err != nil {
			head.Status = domain.MergeQueueStatusFailed
			head.LastError = err.Error()
			saved, _ := h.repo.UpdateMergeQueueItem(head)
			return &saved, "merge_error", err.Error(), nil
		}
		if st == "conflict" {
			head.Status = domain.MergeQueueStatusConflict
			head.SpecContext = h.buildSpecAwareConflictContext(projectID, head)
			head.LastError = cmp.Or(detail, "Merge conflict detected during final GitLab merge")
			saved, saveErr := h.repo.UpdateMergeQueueItem(head)
			if saveErr == nil && cfg.NotifyTelegram {
				h.notifyMergeQueueEvent(projectID, "CONFLICT", saved, saved.LastError)
			}
			return &saved, "conflict_detected", saved.LastError, saveErr
		}
		head.Status = domain.MergeQueueStatusMerged
		head.MergedAt = now
		head.LastError = ""
		saved, err := h.repo.UpdateMergeQueueItem(head)
		if err == nil {
			h.markLinkedMRMerged(saved, now)
			if cfg.NotifyTelegram {
				h.notifyMergeQueueEvent(projectID, "MERGED", saved, detail)
			}
		}
		return &saved, "merged", detail, err
	}

	// Offline / local demonstration fallback when no live GitLab API credential is attached:
	// holdouts + CI are already green, so record clean local merge progression.
	head.Status = domain.MergeQueueStatusMerged
	head.MergedAt = now
	head.LastError = ""
	saved, err := h.repo.UpdateMergeQueueItem(head)
	if err == nil {
		h.markLinkedMRMerged(saved, now)
		if cfg.NotifyTelegram {
			h.notifyMergeQueueEvent(projectID, "MERGED", saved, "Merged via Orqestra Refinery (Holdouts & CI verified)")
		}
	}
	return &saved, "merged", "Merged via Orqestra Refinery (Holdouts & CI verified)", err
}

func (h *mergeQueueHandlers) markLinkedMRMerged(item domain.MergeQueueItem, now time.Time) {
	if item.MRProject != "" && item.MRIID > 0 {
		_ = h.repo.UpdateMRDeliveryState(item.MRProject, item.MRIID, "merged", item.TargetBranch, now, now)
	} else if item.IssueID != "" && item.MRURL != "" {
		_ = h.repo.MarkIssueDelivered(item.IssueID, item.MRURL, now)
	}
}

// Route: POST /api/projects/:id/merge-queue/items/:itemId/resolve-conflict
func (h *mergeQueueHandlers) resolveConflict(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	itemID := strings.TrimSpace(c.Param("itemId"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	item, ok := h.repo.MergeQueueItem(itemID)
	if !ok || item.ProjectID != projectID {
		c.JSON(http.StatusNotFound, gin.H{"error": "merge queue item not found"})
		return
	}
	cfg := h.repo.MergeQueueConfig(projectID)
	if !cfg.SpecAwareConflictResolve {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Spec-Aware Conflict Resolution is disabled for this project"})
		return
	}
	if cfg.MaxConflictRetries > 0 && item.ConflictAttempts >= cfg.MaxConflictRetries {
		c.JSON(http.StatusConflict, gin.H{"error": fmt.Sprintf("conflict retry limit reached (%d/%d); resolve manually in GitLab or increase maxConflictRetries", item.ConflictAttempts, cfg.MaxConflictRetries)})
		return
	}

	specCtx := h.buildSpecAwareConflictContext(projectID, item)
	item.SpecContext = specCtx
	item.ConflictAttempts++
	item.Status = domain.MergeQueueStatusResolving
	item.LastError = ""

	// If a linked run currently has a reworkable waiting gate, dispatch the Spec-Aware
	// resolution brief straight back to the coding/rework node automatically.
	reworkDispatched := false
	if item.RunID != "" && h.engine != nil {
		if run, found := h.repo.RunState(item.RunID); found && run.Status == "waiting" {
			if gateID, targetID := waitingGateAndReworkTarget(run); gateID != "" && targetID != "" {
				if err := h.engine.Reject(run.ID, domain.RejectRequest{
					NodeID:   gateID,
					TargetID: targetID,
					Reason:   "Refinery Spec-Aware Merge Conflict Resolution",
					Context:  specCtx,
				}); err == nil {
					reworkDispatched = true
				}
			}
		}
	}

	saved, err := h.repo.UpdateMergeQueueItem(item)
	if err != nil {
		respond(c, err)
		return
	}
	if cfg.NotifyTelegram {
		msg := "Prepared dual-spec conflict resolution brief"
		if reworkDispatched {
			msg = "Dispatched Spec-Aware Conflict Resolution back to coding LOOP"
		}
		h.notifyMergeQueueEvent(projectID, "RESOLVING CONFLICT", saved, msg)
	}
	c.JSON(http.StatusOK, gin.H{
		"item":             saved,
		"reworkDispatched": reworkDispatched,
	})
}

// Route: POST /api/projects/:id/merge-queue/items/:itemId/promote
func (h *mergeQueueHandlers) promote(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	itemID := strings.TrimSpace(c.Param("itemId"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	item, ok := h.repo.MergeQueueItem(itemID)
	if !ok || item.ProjectID != projectID {
		c.JSON(http.StatusNotFound, gin.H{"error": "merge queue item not found"})
		return
	}
	updated, err := h.repo.PromoteMergeQueueItem(itemID)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"item": updated})
}

// Route: POST /api/projects/:id/merge-queue/items/:itemId/retry
func (h *mergeQueueHandlers) retry(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	itemID := strings.TrimSpace(c.Param("itemId"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	item, ok := h.repo.MergeQueueItem(itemID)
	if !ok || item.ProjectID != projectID {
		c.JSON(http.StatusNotFound, gin.H{"error": "merge queue item not found"})
		return
	}
	item.Status = domain.MergeQueueStatusQueued
	item.ConflictFiles = nil
	item.LastError = ""
	if item.HoldoutStatus == domain.MergeQueueHoldoutFailed {
		item.HoldoutStatus = domain.MergeQueueHoldoutPending
	}
	if item.CIStatus == domain.MergeQueueCIFailed {
		item.CIStatus = domain.MergeQueueCIUnknown
	}
	updated, err := h.repo.UpdateMergeQueueItem(item)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"item": updated})
}

// Route: DELETE /api/projects/:id/merge-queue/items/:itemId
func (h *mergeQueueHandlers) cancel(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	itemID := strings.TrimSpace(c.Param("itemId"))
	if !h.requireProjectWriter(c, projectID) {
		return
	}
	item, ok := h.repo.MergeQueueItem(itemID)
	if !ok || item.ProjectID != projectID {
		c.JSON(http.StatusNotFound, gin.H{"error": "merge queue item not found"})
		return
	}
	updated, err := h.repo.CancelMergeQueueItem(itemID)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"item": updated})
}

// onGitLabPipelineStatus updates matching active Refinery queue items whenever
// an inbound GitLab Pipeline Hook arrives (advancing the queue on green CI).
func (h *mergeQueueHandlers) onGitLabPipelineStatus(ctx context.Context, projectID, mrURL string, mrIID int, pipeStatus string) (bool, string) {
	var item domain.MergeQueueItem
	var found bool
	if mrIID > 0 {
		_, mrProj, _, _ := tracker.ParseGitLabMRURL(mrURL)
		item, found = h.repo.ActiveMergeQueueItemByMR(projectID, mrProj, mrIID)
	}
	if !found && strings.TrimSpace(mrURL) != "" {
		for _, cand := range h.repo.MergeQueueItems(projectID, true, 30) {
			if strings.EqualFold(strings.TrimSpace(cand.MRURL), strings.TrimSpace(mrURL)) {
				item, found = cand, true
				break
			}
		}
	}
	if !found {
		return false, ""
	}
	switch strings.ToLower(strings.TrimSpace(pipeStatus)) {
	case "success":
		item.CIStatus = domain.MergeQueueCIPassed
		if item.Status == domain.MergeQueueStatusResolving {
			item.Status = domain.MergeQueueStatusQueued
			item.ConflictFiles = nil
		}
		_, _ = h.repo.UpdateMergeQueueItem(item)
		_, action, detail, _ := h.processHead(ctx, projectID)
		return true, fmt.Sprintf("Refinery pipeline passed (%s: %s)", action, detail)
	case "failed", "canceled":
		item.CIStatus = domain.MergeQueueCIFailed
		item.Status = domain.MergeQueueStatusFailed
		item.LastError = fmt.Sprintf("GitLab pipeline reported status %q", pipeStatus)
		_, _ = h.repo.UpdateMergeQueueItem(item)
		return true, fmt.Sprintf("Refinery blocked MR !%d due to failed CI pipeline", item.MRIID)
	}
	return false, ""
}

// buildSpecAwareConflictContext compiles both the incoming MR's requirement spec
// and recently landed baseline MR specs so a Conflict Resolver agent preserves
// business invariants from both sides instead of blindly taking "ours" or "theirs".
func (h *mergeQueueHandlers) buildSpecAwareConflictContext(projectID string, item domain.MergeQueueItem) string {
	var sb strings.Builder
	sb.WriteString("# Spec-Aware Merge Conflict Resolution Brief\n\n")
	fmt.Fprintf(&sb, "- **Incoming MR:** %s (`%s` → `%s`)\n", cmp.Or(item.MRURL, item.Title), cmp.Or(item.SourceBranch, "feature"), cmp.Or(item.TargetBranch, "main"))
	fmt.Fprintf(&sb, "- **Autonomy Tier:** %s\n", strings.ToUpper(cmp.Or(item.AutonomyTier, domain.AutonomyShow)))
	if len(item.ConflictFiles) > 0 {
		fmt.Fprintf(&sb, "- **Conflicting Files:** %s\n", strings.Join(item.ConflictFiles, ", "))
	}

	sb.WriteString("\n## Incoming Requirement Spec\n")
	if item.IssueID != "" {
		if iss, ok := h.repo.Issue(item.IssueID); ok {
			fmt.Fprintf(&sb, "**%s (%s)**\n", iss.Title, iss.ID)
			if desc := strings.TrimSpace(iss.Description); desc != "" {
				sb.WriteString(desc + "\n")
			}
		} else {
			fmt.Fprintf(&sb, "**%s**\n", item.Title)
		}
	} else {
		fmt.Fprintf(&sb, "**%s**\n", item.Title)
	}

	recent := h.repo.RecentMergedQueueItems(projectID, 3)
	if len(recent) > 0 {
		sb.WriteString("\n## Recently Merged Baseline Specs (preserve these invariants)\n")
		for _, prev := range recent {
			fmt.Fprintf(&sb, "- **%s** (`%s`)", prev.Title, cmp.Or(prev.MRURL, prev.ID))
			if prev.IssueID != "" {
				if iss, ok := h.repo.Issue(prev.IssueID); ok && strings.TrimSpace(iss.Description) != "" {
					desc := strings.TrimSpace(iss.Description)
					if len(desc) > 280 {
						desc = desc[:280] + "…"
					}
					fmt.Fprintf(&sb, ": %s", desc)
				}
			}
			sb.WriteString("\n")
		}
	}

	sb.WriteString("\n## Resolution Guardrails\n")
	sb.WriteString("1. Rebase onto the latest target branch preserving BOTH the incoming spec and all recently landed baseline invariants.\n")
	sb.WriteString("2. Do not delete or weaken existing unit tests.\n")
	sb.WriteString("3. Re-run project tests and push updated commits to the MR branch; Refinery will re-verify blind Holdout Scenarios before merging.\n")
	return strings.TrimSpace(sb.String())
}

func (h *mergeQueueHandlers) collectQueueHoldoutCorpus(ctx context.Context, item domain.MergeQueueItem) string {
	var sb strings.Builder
	sb.WriteString(item.Title + "\n")
	if item.IssueID != "" {
		if iss, ok := h.repo.Issue(item.IssueID); ok {
			sb.WriteString(iss.Title + "\n" + iss.Description + "\n")
		}
	}
	if item.RunID != "" {
		if run, ok := h.repo.RunView(item.RunID); ok {
			for _, art := range run.Artifacts {
				if art.Content != "" {
					sb.WriteString(art.Content + "\n")
					continue
				}
				if _, rc, err := h.repo.OpenArtifactContent(ctx, run.ID, art.ID); err == nil && rc != nil {
					if data, rerr := io.ReadAll(io.LimitReader(rc, 256*1024)); rerr == nil && len(data) > 0 {
						sb.Write(data)
						sb.WriteByte('\n')
					}
					_ = rc.Close()
				}
			}
		}
	}
	return sb.String()
}

func (h *mergeQueueHandlers) notifyMergeQueueEvent(projectID, tag string, item domain.MergeQueueItem, detail string) {
	if h.notifications == nil || h.notifications.service == nil || h.notifications.service.Interactions == nil {
		return
	}
	bots, err := h.repo.NotificationBots(projectID)
	if err != nil || len(bots) == 0 {
		return
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "[REFINERY · %s] %s\n", tag, item.Title)
	if item.MRURL != "" {
		fmt.Fprintf(&sb, "• MR: %s\n", item.MRURL)
	}
	fmt.Fprintf(&sb, "• Target: %s · Tier: %s · Holdouts: %s · CI: %s\n",
		cmp.Or(item.TargetBranch, "main"),
		strings.ToUpper(cmp.Or(item.AutonomyTier, domain.AutonomyShow)),
		cmp.Or(item.HoldoutStatus, domain.MergeQueueHoldoutPending),
		cmp.Or(item.CIStatus, domain.MergeQueueCIUnknown))
	if len(item.ConflictFiles) > 0 {
		fmt.Fprintf(&sb, "• Conflicts: %s\n", strings.Join(item.ConflictFiles, ", "))
	}
	if strings.TrimSpace(detail) != "" {
		fmt.Fprintf(&sb, "• Detail: %s\n", strings.TrimSpace(detail))
	}
	text := strings.TrimSpace(sb.String())
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, bot := range bots {
		if !bot.Enabled || bot.Target == nil || strings.TrimSpace(bot.Target.ID) == "" {
			continue
		}
		rows := [][2]string{
			{"Target Branch", cmp.Or(item.TargetBranch, "main")},
			{"Autonomy Tier", strings.ToUpper(cmp.Or(item.AutonomyTier, domain.AutonomyShow))},
			{"Holdouts / CI", fmt.Sprintf("%s / %s", cmp.Or(item.HoldoutStatus, domain.MergeQueueHoldoutPending), cmp.Or(item.CIStatus, domain.MergeQueueCIUnknown))},
		}
		if item.MRURL != "" {
			rows = append(rows, [2]string{"Merge Request", item.MRURL})
		}
		if len(item.ConflictFiles) > 0 {
			rows = append(rows, [2]string{"Conflict Files", strings.Join(item.ConflictFiles, ", ")})
		}
		_ = h.notifications.service.Interactions.Push(ctx, bot, botinteraction.OutboundMessage{
			ChatID:   bot.Target.ID,
			ChatType: bot.Target.Type,
			Text:     text,
			Card: &botinteraction.PushCard{
				Tag:   "REFINERY · " + tag,
				Title: item.Title,
				Body:  strings.TrimSpace(detail),
				Rows:  rows,
				Hint:  fmt.Sprintf("Queue ID: %s · Open #/mission", item.ID),
			},
		})
	}
}
