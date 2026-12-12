package httpapi

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"cmp"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type governanceHandlers struct {
	*deps
}

func (h *governanceHandlers) canManageGovernance(c *gin.Context, projectID string) bool {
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
		c.JSON(http.StatusForbidden, gin.H{"error": "only project maintainers, owners, or platform admins can manage project governance"})
		return false
	}
	return true
}

// Route: GET /api/projects/:id/governance
func (h *governanceHandlers) getProjectGovernance(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectReader(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	gov := h.repo.ProjectGovernance(projectID)
	budget := h.repo.ProjectTokenSpend(projectID, time.Now().UTC())
	c.JSON(http.StatusOK, gin.H{
		"governance": gov,
		"budget":     budget,
	})
}

// Route: PUT /api/projects/:id/governance
func (h *governanceHandlers) saveProjectGovernance(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.canManageGovernance(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req struct {
		ServiceIdentityEnabled bool   `json:"serviceIdentityEnabled"`
		ServiceAccountName     string `json:"serviceAccountName"`
		GitLabHost             string `json:"gitlabHost"`
		GitLabToken            string `json:"gitlabToken"`
		ClearToken             bool   `json:"clearToken"`
		AllowedScopes          string `json:"allowedScopes"`
		DailyTokenBudget       int64  `json:"dailyTokenBudget"`
		MonthlyTokenBudget     int64  `json:"monthlyTokenBudget"`
		BudgetAction           string `json:"budgetAction"`
	}
	if !decode(c, &req) {
		return
	}
	var actorID int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
	}
	saved, err := h.repo.SaveProjectGovernance(domain.ProjectGovernance{
		ProjectID:              projectID,
		ServiceIdentityEnabled: req.ServiceIdentityEnabled,
		ServiceAccountName:     req.ServiceAccountName,
		GitLabHost:             req.GitLabHost,
		AllowedScopes:          req.AllowedScopes,
		DailyTokenBudget:       req.DailyTokenBudget,
		MonthlyTokenBudget:     req.MonthlyTokenBudget,
		BudgetAction:           req.BudgetAction,
		UpdatedBy:              actorID,
	}, req.GitLabToken, req.ClearToken)
	if err != nil {
		respond(c, err)
		return
	}
	budget := h.repo.ProjectTokenSpend(projectID, time.Now().UTC())
	c.JSON(http.StatusOK, gin.H{
		"governance": saved,
		"budget":     budget,
	})
}

// Route: GET /api/mission-control?projectId=...
func (h *governanceHandlers) missionControl(c *gin.Context) {
	projectID := strings.TrimSpace(c.Query("projectId"))
	if projectID != "" && !h.requireProjectReader(c, projectID) {
		return
	}
	now := time.Now().UTC()
	cutoff24h := now.Add(-24 * time.Hour)

	loads, _ := h.repo.LoadSnapshots(nil)
	platformLoad := loads[repo.PlatformAdmissionBucketKey]

	runners := h.repo.Runners()
	runnersOnline := 0
	for _, r := range runners {
		if r.Status == domain.RunnerStatusOnline {
			runnersOnline++
		}
	}

	issuesByID := map[string]domain.Issue{}
	var projectIDs []string
	if projectID != "" {
		projectIDs = []string{projectID}
		for _, iss := range h.repo.IssuesByProject(projectID) {
			issuesByID[iss.ID] = iss
		}
	} else {
		for _, p := range h.repo.Projects() {
			if !authRequired() || h.isPlatformAdmin(c.Request) {
				projectIDs = append(projectIDs, p.ID)
			} else if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
				if p.OwnerID == user.ID || hasProjectMember(p, user.ID) {
					projectIDs = append(projectIDs, p.ID)
				}
			}
		}
		for _, pid := range projectIDs {
			for _, iss := range h.repo.IssuesByProject(pid) {
				issuesByID[iss.ID] = iss
			}
		}
	}
	allowedSet := map[string]bool{}
	for _, pid := range projectIDs {
		allowedSet[pid] = true
	}

	usersByID := map[int64]string{}
	for _, u := range h.repo.Users() {
		usersByID[u.ID] = cmp.Or(strings.TrimSpace(u.ChineseName), u.LoginName)
	}

	var activeRuns []domain.MissionControlRunItem
	var waitingApprovals []domain.MissionControlRunItem
	overdueApprovals := 0
	failed24h := 0
	autonomy := domain.MissionControlAutonomyCounts{}

	for _, r := range h.repo.Runs() {
		if r.IsWorkspace() || r.HistoricalGroup() || r.WorkflowID == "scheduled-baseline-align" {
			continue
		}
		pid := strings.TrimSpace(r.ExecutionContext.ProjectID)
		if pid == "" && r.ExecutionContext.IssueID != "" {
			if iss, ok := issuesByID[r.ExecutionContext.IssueID]; ok {
				pid = iss.ProjectID
			}
		}
		if projectID != "" && pid != projectID {
			continue
		}
		if projectID == "" && len(allowedSet) > 0 && pid != "" && !allowedSet[pid] {
			continue
		}
		// Count autonomy tiers across runs that carry a FactoryGateDecision.
		var latestGate *domain.FactoryGateDecision
		activeStep := ""
		seenNodes := map[string]bool{}
		inspectNode := func(nodeID, nodeName string, nr *domain.NodeRun) {
			if nr == nil || seenNodes[nodeID] {
				return
			}
			seenNodes[nodeID] = true
			if nr.GateDecision != nil {
				latestGate = nr.GateDecision
				switch strings.ToLower(nr.GateDecision.EffectiveTier) {
				case domain.AutonomyShip:
					autonomy.Ship++
				case domain.AutonomyShow:
					autonomy.Show++
				case domain.AutonomyAsk:
					autonomy.Ask++
				}
			}
			if activeStep == "" && (nr.Status == "running" || nr.Status == "waiting_approval") {
				activeStep = cmp.Or(strings.TrimSpace(nodeName), nodeID)
			}
		}
		for _, n := range r.WorkflowSnapshot.Nodes {
			inspectNode(n.ID, n.Name, r.Nodes[n.ID])
		}
		for nid, nr := range r.Nodes {
			inspectNode(nid, "", nr)
		}

		title := r.WorkflowSnapshot.Name
		if r.ExecutionContext.IssueID != "" {
			if iss, ok := issuesByID[r.ExecutionContext.IssueID]; ok && iss.Title != "" {
				title = iss.Title
			}
		}
		if title == "" {
			title = r.WorkflowID
		}
		reviewer := "Unassigned"
		if rid := r.ExecutionContext.ResponsibleUserID; rid > 0 {
			reviewer = cmp.Or(usersByID[rid], "User")
		}
		item := domain.MissionControlRunItem{
			RunID:        r.ID,
			ProjectID:    pid,
			IssueID:      r.ExecutionContext.IssueID,
			Title:        title,
			WorkflowName: cmp.Or(r.WorkflowSnapshot.Name, r.WorkflowID),
			Status:       r.Status,
			Admission:    r.AdmissionState,
			ActiveStep:   activeStep,
			ReviewerName: reviewer,
			GateDecision: latestGate,
			UpdatedAt:    r.UpdatedAt,
		}
		switch r.Status {
		case "running", "queued":
			activeRuns = append(activeRuns, item)
		case "waiting":
			if !r.UpdatedAt.IsZero() && now.Sub(r.UpdatedAt) >= time.Hour {
				item.Overdue = true
				overdueApprovals++
			}
			waitingApprovals = append(waitingApprovals, item)
		case "failed":
			if !r.UpdatedAt.Before(cutoff24h) {
				failed24h++
			}
		}
	}
	sort.Slice(activeRuns, func(i, j int) bool { return activeRuns[i].UpdatedAt.After(activeRuns[j].UpdatedAt) })
	sort.Slice(waitingApprovals, func(i, j int) bool { return waitingApprovals[i].UpdatedAt.Before(waitingApprovals[j].UpdatedAt) })

	// Collect baseline alignment blockers from scheduled jobs.
	var blockers []domain.ScheduleJobBlocker
	for _, job := range h.repo.ScheduleJobs() {
		if projectID != "" && job.ProjectID != projectID {
			continue
		}
		if projectID == "" && len(allowedSet) > 0 && job.ProjectID != "" && !allowedSet[job.ProjectID] {
			continue
		}
		blockers = append(blockers, job.Blockers...)
	}

	// Aggregate Holdout Suite metrics, Shared Knowledge, Webhooks, and Governance.
	holdoutScenarios := 0
	holdoutEvaluations := 0
	holdoutPassed := 0
	holdoutCaught := 0
	sharedKnowledgeCount := 0
	webhooksEnabled := false
	var recentDeliveries []domain.GitLabWebhookDelivery

	for _, pid := range projectIDs {
		holdoutScenarios += len(h.repo.HoldoutScenarios(pid, true))
		for _, ev := range h.repo.HoldoutEvaluations(pid, 50) {
			holdoutEvaluations++
			if ev.Failed > 0 {
				holdoutCaught++
			} else {
				holdoutPassed++
			}
		}
		for _, conn := range h.repo.ListProjectKnowledgeConnectors(pid) {
			if conn.Enabled {
				sharedKnowledgeCount++
			}
		}
		whCfg := h.repo.GitLabWebhookConfig(pid)
		if whCfg.Enabled {
			webhooksEnabled = true
		}
		recentDeliveries = append(recentDeliveries, h.repo.GitLabWebhookDeliveries(pid, 6)...)
	}
	sort.Slice(recentDeliveries, func(i, j int) bool { return recentDeliveries[i].CreatedAt.After(recentDeliveries[j].CreatedAt) })
	if len(recentDeliveries) > 8 {
		recentDeliveries = recentDeliveries[:8]
	}
	catchRate := 0.0
	if holdoutEvaluations > 0 {
		catchRate = float64(holdoutCaught) * 100 / float64(holdoutEvaluations)
	}

	gov := domain.DefaultProjectGovernance(projectID)
	budget := domain.ProjectBudgetStatus{ProjectID: projectID, BudgetAction: domain.BudgetActionBlock}
	if projectID != "" {
		gov = h.repo.ProjectGovernance(projectID)
		budget = h.repo.ProjectTokenSpend(projectID, now)
	} else {
		activeBots := 0
		var lastBotName string
		var lastBotHost string
		for _, pid := range projectIDs {
			pg := h.repo.ProjectGovernance(pid)
			if pg.ServiceIdentityEnabled && pg.GitLabTokenConfigured {
				activeBots++
				lastBotName = cmp.Or(pg.ServiceAccountName, pid)
				lastBotHost = pg.GitLabHost
			}
			b := h.repo.ProjectTokenSpend(pid, now)
			budget.DailyTokensUsed += b.DailyTokensUsed
			budget.MonthlyTokensUsed += b.MonthlyTokensUsed
			budget.DailyTokenBudget += b.DailyTokenBudget
			budget.MonthlyTokenBudget += b.MonthlyTokenBudget
			if b.Exceeded {
				budget.Exceeded = true
				if budget.ExceedReason == "" {
					budget.ExceedReason = pid + ": " + b.ExceedReason
				}
			}
		}
		if activeBots > 0 {
			gov.ServiceIdentityEnabled = true
			gov.GitLabTokenConfigured = true
			if activeBots == 1 {
				gov.ServiceAccountName = lastBotName
				gov.GitLabHost = lastBotHost
			} else {
				gov.ServiceAccountName = fmt.Sprintf("%d project service bots", activeBots)
			}
		}
		if budget.DailyTokenBudget > 0 {
			budget.DailyPercent = float64(budget.DailyTokensUsed) * 100 / float64(budget.DailyTokenBudget)
		}
		if budget.MonthlyTokenBudget > 0 {
			budget.MonthlyPercent = float64(budget.MonthlyTokensUsed) * 100 / float64(budget.MonthlyTokenBudget)
		}
	}

	if activeRuns == nil {
		activeRuns = []domain.MissionControlRunItem{}
	}
	if waitingApprovals == nil {
		waitingApprovals = []domain.MissionControlRunItem{}
	}
	if blockers == nil {
		blockers = []domain.ScheduleJobBlocker{}
	}
	if recentDeliveries == nil {
		recentDeliveries = []domain.GitLabWebhookDelivery{}
	}

	mqSummary := h.repo.MergeQueueSummary(projectIDs, now)
	specKitSummary := h.repo.SpecKitSummary(projectIDs)
	var mqItems []domain.MergeQueueItem
	if projectID != "" {
		mqItems = h.repo.MergeQueueItems(projectID, false, 12)
	} else {
		for _, item := range h.repo.MergeQueueItems("", false, 20) {
			if len(allowedSet) == 0 || allowedSet[item.ProjectID] {
				mqItems = append(mqItems, item)
				if len(mqItems) >= 12 {
					break
				}
			}
		}
	}
	if mqItems == nil {
		mqItems = []domain.MergeQueueItem{}
	}

	platformOnline := true
	if h.engine != nil {
		platformOnline = h.engine.PlatformRunnerOnline(projectID)
	}

	var tgConfigured bool
	var tgBotID, tgBotName, tgBotHandle, tgTargetID, tgTargetName string
	for _, pid := range projectIDs {
		bots, err := h.repo.NotificationBots(pid)
		if err != nil {
			continue
		}
		for _, b := range bots {
			if b.ChannelKind() == domain.BotChannelTelegram && b.Enabled {
				tgConfigured = true
				tgBotID = b.ID
				tgBotName = b.Name
				tgBotHandle = b.TenantName
				if b.Target != nil {
					tgTargetID = b.Target.ID
					tgTargetName = b.Target.Name
				}
				break
			}
		}
		if tgConfigured {
			break
		}
	}

	c.JSON(http.StatusOK, domain.MissionControlSnapshot{
		ProjectID:             projectID,
		GeneratedAt:           now,
		PlatformLoad:          platformLoad,
		PlatformRunLimit:      h.repo.PlatformRunnerRunLimit(),
		PlatformServerOnline:  platformOnline,
		RunnersOnline:         runnersOnline,
		RunnersTotal:          len(runners),
		ActiveRuns:            activeRuns,
		WaitingApprovals:      waitingApprovals,
		OverdueApprovals:      overdueApprovals,
		FailedRuns24h:         failed24h,
		BaselineBlockers:      blockers,
		HoldoutScenarios:      holdoutScenarios,
		HoldoutEvaluations:    holdoutEvaluations,
		HoldoutPassed:         holdoutPassed,
		HoldoutCaught:         holdoutCaught,
		HoldoutCatchRate:      catchRate,
		AutonomyBreakdown:     autonomy,
		SharedKnowledgeCount:  sharedKnowledgeCount,
		WebhooksEnabled:       webhooksEnabled,
		RecentDeliveries:      recentDeliveries,
		Governance:            gov,
		Budget:                budget,
		MergeQueueSummary:     mqSummary,
		MergeQueueItems:       mqItems,
		SpecKitSummary:        specKitSummary,
		TelegramBotConfigured: tgConfigured,
		TelegramBotID:         tgBotID,
		TelegramBotName:       tgBotName,
		TelegramBotHandle:     tgBotHandle,
		TelegramTargetID:      tgTargetID,
		TelegramTargetName:    tgTargetName,
	})
}

func hasProjectMember(p domain.Project, uid int64) bool {
	for _, m := range p.Members {
		if m.UserID == uid {
			return true
		}
	}
	return false
}
