package httpapi

import (
	"agentflow/internal/botinteraction"
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type specKitHandlers struct {
	*deps
	notifications *notificationHandlers
	assistant     *assistantHandlers
	aiRunner      func(ctx context.Context, req specKitAIRequest, onProgress func(event, text string)) (string, string, error)
}

func (h *specKitHandlers) canManageConstitution(c *gin.Context, projectID string) bool {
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
		c.JSON(http.StatusForbidden, gin.H{"error": "only project maintainers, owners, or platform admins can edit the Project Constitution"})
		return false
	}
	return true
}

// Route: GET /api/projects/:id/constitution
func (h *specKitHandlers) getConstitution(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.requireProjectReader(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	constitution, configured := h.repo.ProjectConstitution(projectID)
	c.JSON(http.StatusOK, gin.H{
		"constitution": constitution,
		"configured":   configured,
	})
}

// Route: PUT /api/projects/:id/constitution
func (h *specKitHandlers) saveConstitution(c *gin.Context) {
	projectID := strings.TrimSpace(c.Param("id"))
	if !h.canManageConstitution(c, projectID) {
		return
	}
	if _, ok := h.repo.Project(projectID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "project not found"})
		return
	}
	var req struct {
		Title                        string `json:"title"`
		Content                      string `json:"content"`
		RequireSignedSpecForDispatch bool   `json:"requireSignedSpecForDispatch"`
	}
	if !decode(c, &req) {
		return
	}
	if strings.TrimSpace(req.Content) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "constitution content cannot be empty"})
		return
	}
	var actorID int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
	}
	saved, err := h.repo.SaveProjectConstitution(domain.ProjectConstitution{
		ProjectID:                    projectID,
		Title:                        req.Title,
		Content:                      req.Content,
		RequireSignedSpecForDispatch: req.RequireSignedSpecForDispatch,
		UpdatedBy:                    actorID,
	})
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"constitution": saved,
		"configured":   true,
	})
}

func (h *specKitHandlers) defaultIssueSpecKit(issue domain.Issue, constitution domain.ProjectConstitution) domain.IssueSpecKit {
	policy := h.repo.FactoryPolicy(issue.ProjectID)
	autonomy := cmp.Or(strings.TrimSpace(policy.MaxAutonomyMode), domain.AutonomyShow)
	maxFiles := policy.ShowMaxFiles
	if maxFiles <= 0 {
		maxFiles = 15
	}
	maxLOC := policy.ShowMaxLOC
	if maxLOC <= 0 {
		maxLOC = 500
	}
	if autonomy == domain.AutonomyShip && policy.ShipMaxFiles > 0 && policy.ShipMaxLOC > 0 {
		maxFiles = policy.ShipMaxFiles
		maxLOC = policy.ShipMaxLOC
	}
	return domain.IssueSpecKit{
		IssueID:             issue.ID,
		ProjectID:           issue.ProjectID,
		Phase:               domain.SpecKitPhaseSpecify,
		Status:              domain.SpecKitStatusDraft,
		AutonomyMode:        autonomy,
		DiffBudgetFiles:     maxFiles,
		DiffBudgetLOC:       maxLOC,
		Clarifications:      []domain.SpecClarificationItem{},
		ConstitutionVersion: constitution.Version,
		LockedHoldoutIDs:    []string{},
		ChatHistory:         []domain.SpecKitChatMessage{},
	}
}

func (h *specKitHandlers) buildSpecKitResponse(issue domain.Issue, sk domain.IssueSpecKit, constitution domain.ProjectConstitution, constitutionConfigured bool) gin.H {
	allHoldouts := h.repo.HoldoutScenarios(issue.ProjectID, false)
	lockedSet := map[string]bool{}
	for _, id := range sk.LockedHoldoutIDs {
		lockedSet[id] = true
	}
	lockedHoldouts := make([]domain.HoldoutScenario, 0)
	lockedTitleSet := map[string]bool{}
	for _, ho := range allHoldouts {
		if lockedSet[ho.ID] || (ho.Source == domain.HoldoutSourceSpec && ho.SourceRef == issue.ID) {
			lockedHoldouts = append(lockedHoldouts, ho)
			lockedTitleSet[strings.ToLower(strings.TrimSpace(ho.Title))] = true
		}
	}
	candidates := extractSpecHoldoutCandidates(issue, sk, lockedTitleSet)
	return gin.H{
		"specKit":                sk,
		"constitution":           constitution,
		"constitutionConfigured": constitutionConfigured,
		"candidates":             candidates,
		"lockedHoldouts":         lockedHoldouts,
	}
}

// Route: GET /api/issues/:id/spec-kit
func (h *specKitHandlers) getIssueSpecKit(c *gin.Context) {
	issueID := strings.TrimSpace(c.Param("id"))
	issue, ok := h.repo.Issue(issueID)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "issue not found"})
		return
	}
	if !h.requireProjectReader(c, issue.ProjectID) {
		return
	}
	constitution, configured := h.repo.ProjectConstitution(issue.ProjectID)
	sk, found := h.repo.IssueSpecKit(issue.ID)
	if !found {
		sk = h.defaultIssueSpecKit(issue, constitution)
	}
	c.JSON(http.StatusOK, h.buildSpecKitResponse(issue, sk, constitution, configured))
}

// Route: PUT /api/issues/:id/spec-kit
func (h *specKitHandlers) saveIssueSpecKit(c *gin.Context) {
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
		Phase           string                         `json:"phase"`
		Status          string                         `json:"status"`
		AutonomyMode    string                         `json:"autonomyMode"`
		DiffBudgetFiles int                            `json:"diffBudgetFiles"`
		DiffBudgetLOC   int                            `json:"diffBudgetLoc"`
		SpecMD          string                         `json:"specMd"`
		Clarifications  []domain.SpecClarificationItem `json:"clarifications"`
		PlanMD          string                         `json:"planMd"`
		TasksMD         string                         `json:"tasksMd"`
	}
	if !decode(c, &req) {
		return
	}
	constitution, configured := h.repo.ProjectConstitution(issue.ProjectID)
	existing, found := h.repo.IssueSpecKit(issue.ID)
	if !found {
		existing = h.defaultIssueSpecKit(issue, constitution)
	}
	var actorID int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
	}
	existing.IssueID = issue.ID
	existing.ProjectID = issue.ProjectID
	if strings.TrimSpace(req.Phase) != "" {
		existing.Phase = req.Phase
	}
	if strings.TrimSpace(req.Status) != "" {
		// Prevent bypassing the Sign-Off endpoint through plain PUT.
		if strings.EqualFold(strings.TrimSpace(req.Status), domain.SpecKitStatusSignedOff) && existing.Status != domain.SpecKitStatusSignedOff {
			c.JSON(http.StatusBadRequest, gin.H{"error": "use the sign-off action to approve and lock a Spec Kit"})
			return
		}
		existing.Status = req.Status
	}
	if strings.TrimSpace(req.AutonomyMode) != "" {
		existing.AutonomyMode = req.AutonomyMode
	}
	if req.DiffBudgetFiles > 0 {
		existing.DiffBudgetFiles = req.DiffBudgetFiles
	}
	if req.DiffBudgetLOC > 0 {
		existing.DiffBudgetLOC = req.DiffBudgetLOC
	}
	existing.SpecMD = req.SpecMD
	if req.Clarifications != nil {
		cleaned := make([]domain.SpecClarificationItem, 0, len(req.Clarifications))
		for i, item := range req.Clarifications {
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
		existing.Clarifications = cleaned
	}
	existing.PlanMD = req.PlanMD
	existing.TasksMD = req.TasksMD
	existing.ConstitutionVersion = constitution.Version
	existing.UpdatedBy = actorID
	if existing.Status != domain.SpecKitStatusSignedOff {
		existing.SignedOffBy = 0
		existing.SignedOffByName = ""
		existing.SignedOffAt = time.Time{}
	}
	saved, err := h.repo.SaveIssueSpecKit(existing)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, h.buildSpecKitResponse(issue, saved, constitution, configured))
}

// Route: POST /api/issues/:id/spec-kit/generate
// Scaffolds structured GitHub Spec-Kit artifacts (spec.md, clarifications, plan.md, tasks.md)
// grounded in the Requirement, bound Repositories, and Project Constitution.
func (h *specKitHandlers) generatePhase(c *gin.Context) {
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
		Phase     string `json:"phase"`     // specify | clarify | plan | tasks | all
		Overwrite bool   `json:"overwrite"` // replace existing non-empty artifact
	}
	if !decode(c, &req) {
		return
	}
	phase := strings.ToLower(strings.TrimSpace(req.Phase))
	if phase == "" {
		phase = "all"
	}
	constitution, configured := h.repo.ProjectConstitution(issue.ProjectID)
	sk, found := h.repo.IssueSpecKit(issue.ID)
	if !found {
		sk = h.defaultIssueSpecKit(issue, constitution)
	}
	var repoNames []string
	for _, rid := range issue.EffectiveRepositoryIDs() {
		if r, ok := h.repo.Repository(rid); ok {
			label := r.Name
			if branch := strings.TrimSpace(r.DefaultBranch); branch != "" {
				label += " (`" + branch + "`)"
			}
			repoNames = append(repoNames, label)
		}
	}
	if len(repoNames) == 0 {
		if project, ok := h.repo.Project(issue.ProjectID); ok && strings.TrimSpace(project.DefaultRepositoryID) != "" {
			if r, ok := h.repo.Repository(project.DefaultRepositoryID); ok {
				repoNames = append(repoNames, r.Name)
			}
		}
	}
	repoSummary := "Workspace default repository"
	if len(repoNames) > 0 {
		repoSummary = strings.Join(repoNames, ", ")
	}
	principles := extractConstitutionPrinciples(constitution.Content, 4)

	if phase == "all" || phase == domain.SpecKitPhaseSpecify {
		if req.Overwrite || strings.TrimSpace(sk.SpecMD) == "" {
			sk.SpecMD = scaffoldSpecMD(issue, repoSummary, sk, principles)
		}
		if phase == domain.SpecKitPhaseSpecify {
			sk.Phase = domain.SpecKitPhaseSpecify
		}
	}
	if phase == "all" || phase == domain.SpecKitPhaseClarify {
		if req.Overwrite || len(sk.Clarifications) == 0 {
			sk.Clarifications = scaffoldClarifications(issue, sk)
		}
		if phase == domain.SpecKitPhaseClarify {
			sk.Phase = domain.SpecKitPhaseClarify
		}
	}
	if phase == "all" || phase == domain.SpecKitPhasePlan {
		if req.Overwrite || strings.TrimSpace(sk.PlanMD) == "" {
			sk.PlanMD = scaffoldPlanMD(issue, repoSummary, sk, constitution, principles)
		}
		if phase == domain.SpecKitPhasePlan {
			sk.Phase = domain.SpecKitPhasePlan
		}
	}
	if phase == "all" || phase == domain.SpecKitPhaseTasks {
		if req.Overwrite || strings.TrimSpace(sk.TasksMD) == "" {
			sk.TasksMD = scaffoldTasksMD(issue, repoSummary, sk)
		}
		if phase == domain.SpecKitPhaseTasks {
			sk.Phase = domain.SpecKitPhaseTasks
		}
	}
	if phase == "all" && sk.Status != domain.SpecKitStatusSignedOff {
		sk.Phase = domain.SpecKitPhaseSpecify
	}
	sk.ConstitutionVersion = constitution.Version
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		sk.UpdatedBy = user.ID
	}
	saved, err := h.repo.SaveIssueSpecKit(sk)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(http.StatusOK, h.buildSpecKitResponse(issue, saved, constitution, configured))
}

// Route: POST /api/issues/:id/spec-kit/sign-off
func (h *specKitHandlers) signOff(c *gin.Context) {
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
		Force bool `json:"force"`
	}
	_ = c.ShouldBindJSON(&req)

	constitution, configured := h.repo.ProjectConstitution(issue.ProjectID)
	sk, found := h.repo.IssueSpecKit(issue.ID)
	if !found || strings.TrimSpace(sk.SpecMD) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "spec.md is required before signing off the Spec Kit"})
		return
	}
	unresolved := 0
	for _, cl := range sk.Clarifications {
		if !cl.Resolved {
			unresolved++
		}
	}
	if unresolved > 0 && !req.Force {
		c.JSON(http.StatusConflict, gin.H{
			"error":      fmt.Sprintf("%d open clarification(s) remain unresolved. Resolve them in the Clarify phase before sign-off.", unresolved),
			"unresolved": unresolved,
		})
		return
	}
	var actorID int64
	actorName := "Team Lead"
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
		actorName = cmp.Or(strings.TrimSpace(user.ChineseName), strings.TrimSpace(user.LoginName), fmt.Sprintf("user-%d", user.ID))
	}
	now := time.Now().UTC()
	sk.Status = domain.SpecKitStatusSignedOff
	sk.Phase = domain.SpecKitPhaseImplement
	sk.ConstitutionVersion = constitution.Version
	sk.SignedOffBy = actorID
	sk.SignedOffByName = actorName
	sk.SignedOffAt = now
	sk.UpdatedBy = actorID
	saved, err := h.repo.SaveIssueSpecKit(sk)
	if err != nil {
		respond(c, err)
		return
	}
	// Promote backlog requirement to todo once its Spec Kit is signed off.
	_, _ = h.repo.PatchIssue(issue.ID, func(cur *domain.Issue) error {
		promoteClarifiedIssueTodo(cur)
		cur.AppendOperation(domain.IssueOperation{
			At:          now,
			Actor:       actorName,
			ActorUserID: actorID,
			Action:      "spec_signoff",
			Detail:      fmt.Sprintf("Signed off Spec Kit (Constitution v%d, %s autonomy, %d locked holdouts)", constitution.Version, strings.ToUpper(saved.AutonomyMode), len(saved.LockedHoldoutIDs)),
		})
		return nil
	})
	go h.notifySpecSignedOff(issue, saved, constitution)
	c.JSON(http.StatusOK, h.buildSpecKitResponse(issue, saved, constitution, configured))
}

// Route: POST /api/issues/:id/spec-kit/spec-to-holdout
// Converts Acceptance Scenarios extracted from spec.md into blind project Holdout Scenarios.
func (h *specKitHandlers) lockHoldouts(c *gin.Context) {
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
		Keys       []string                      `json:"keys"`
		Candidates []domain.SpecHoldoutCandidate `json:"candidates"`
	}
	if !decode(c, &req) {
		return
	}
	constitution, configured := h.repo.ProjectConstitution(issue.ProjectID)
	sk, found := h.repo.IssueSpecKit(issue.ID)
	if !found {
		sk = h.defaultIssueSpecKit(issue, constitution)
	}
	allHoldouts := h.repo.HoldoutScenarios(issue.ProjectID, false)
	existingTitles := map[string]bool{}
	for _, ho := range allHoldouts {
		existingTitles[strings.ToLower(strings.TrimSpace(ho.Title))] = true
	}

	var chosen []domain.SpecHoldoutCandidate
	if len(req.Candidates) > 0 {
		chosen = req.Candidates
	} else {
		parsed := extractSpecHoldoutCandidates(issue, sk, existingTitles)
		if len(req.Keys) == 0 {
			for _, cand := range parsed {
				if !cand.AlreadyLocked {
					chosen = append(chosen, cand)
				}
			}
		} else {
			keySet := map[string]bool{}
			for _, k := range req.Keys {
				keySet[strings.TrimSpace(k)] = true
			}
			for _, cand := range parsed {
				if keySet[cand.Key] && !cand.AlreadyLocked {
					chosen = append(chosen, cand)
				}
			}
		}
	}
	var actorID int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
	}
	created := make([]domain.HoldoutScenario, 0, len(chosen))
	for _, cand := range chosen {
		title := strings.TrimSpace(cand.Title)
		if title == "" || existingTitles[strings.ToLower(title)] {
			continue
		}
		checkType := strings.TrimSpace(cand.CheckType)
		if checkType == "" || checkType == domain.HoldoutCheckCommand {
			// Spec-to-Holdout generates safe behavioral assertion checks by default.
			checkType = domain.HoldoutCheckAssertion
		}
		savedHo, err := h.repo.PutHoldoutScenario(domain.HoldoutScenario{
			ID:               "ho-spec-" + randomID(),
			ProjectID:        issue.ProjectID,
			Title:            title,
			Description:      strings.TrimSpace(cand.Description),
			Source:           domain.HoldoutSourceSpec,
			SourceRef:        issue.ID,
			CheckType:        checkType,
			ExpectedContains: strings.TrimSpace(cand.ExpectedContains),
			Blind:            true,
			Enabled:          true,
			AutonomyTier:     cmp.Or(strings.TrimSpace(cand.AutonomyTier), sk.AutonomyMode, domain.AutonomyShow),
			CreatedBy:        actorID,
		})
		if err != nil {
			continue
		}
		created = append(created, savedHo)
		existingTitles[strings.ToLower(title)] = true
		sk.LockedHoldoutIDs = append(sk.LockedHoldoutIDs, savedHo.ID)
	}
	sk.UpdatedBy = actorID
	savedSK, err := h.repo.SaveIssueSpecKit(sk)
	if err != nil {
		respond(c, err)
		return
	}
	resp := h.buildSpecKitResponse(issue, savedSK, constitution, configured)
	resp["created"] = created
	c.JSON(http.StatusCreated, resp)
}

// Route: POST /api/runs/:id/promote-rule
// 1-click Review-to-Rule: turns a reviewer finding from Team Review into an active
// Project Rule (automatically injected into the LOOP workflow) AND an Evolution Lab signal.
func (h *specKitHandlers) promoteRuleFromRun(c *gin.Context) {
	runID := strings.TrimSpace(c.Param("id"))
	run, ok := h.repo.RunState(runID)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "run not found"})
		return
	}
	issueProject := ""
	issueTitle := ""
	if iss, found := h.repo.Issue(run.ExecutionContext.IssueID); found {
		issueProject = iss.ProjectID
		issueTitle = iss.Title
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
		Name        string `json:"name"`
		Description string `json:"description"`
		Content     string `json:"content"`
		Priority    int    `json:"priority"`
	}
	if !decode(c, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	content := strings.TrimSpace(req.Content)
	if name == "" && content != "" {
		name = truncateSingleLine(content, 72)
	}
	if content == "" && name != "" {
		content = name
	}
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "rule name or guidance content is required"})
		return
	}
	priority := req.Priority
	if priority <= 0 {
		priority = 10
	}
	desc := strings.TrimSpace(req.Description)
	if desc == "" {
		ref := cmp.Or(issueTitle, run.WorkflowSnapshot.Name, run.ID)
		desc = fmt.Sprintf("Promoted via Review-to-Rule from run %s (%s)", run.ID, ref)
	}
	var workflowIDs []string
	if strings.TrimSpace(run.WorkflowID) != "" {
		workflowIDs = []string{run.WorkflowID}
	}
	rule := domain.RuleDefinition{
		ID:          "rule-rev-" + randomID(),
		Name:        name,
		ProjectID:   projectID,
		Description: desc,
		Content:     content,
		Priority:    priority,
		Global:      len(workflowIDs) > 0,
		WorkflowIDs: workflowIDs,
	}
	if err := h.repo.PutRule(rule); err != nil {
		respond(c, err)
		return
	}
	storedRule, _ := h.repo.Rule(rule.ID)
	var actorID int64
	if user, ok := h.requestUser(c.Request, true); ok && user.ID > 0 {
		actorID = user.ID
	}
	sig := domain.EvoSignal{
		ID:        "sig-rev-" + randomID(),
		ProjectID: projectID,
		RunID:     run.ID,
		Kind:      "user_feedback",
		Detail:    fmt.Sprintf("Review-to-Rule [%s]: %s", storedRule.Name, truncateSingleLine(content, 200)),
		UserID:    actorID,
		CreatedAt: time.Now().UTC(),
	}
	_ = h.repo.AddEvoSignal(sig)
	c.JSON(http.StatusCreated, gin.H{
		"rule":   storedRule,
		"signal": sig,
	})
}

func (h *specKitHandlers) notifySpecSignedOff(issue domain.Issue, sk domain.IssueSpecKit, constitution domain.ProjectConstitution) {
	if h.notifications == nil || h.notifications.service == nil || h.notifications.service.Interactions == nil {
		return
	}
	bots, err := h.repo.NotificationBots(issue.ProjectID)
	if err != nil || len(bots) == 0 {
		return
	}
	title := cmp.Or(strings.TrimSpace(issue.Title), issue.ID)
	rows := [][2]string{
		{"Signed By", cmp.Or(sk.SignedOffByName, "Team Lead")},
		{"Constitution", fmt.Sprintf("v%d", constitution.Version)},
		{"Autonomy Contract", fmt.Sprintf("%s (<= %d files / %d LOC)", strings.ToUpper(sk.AutonomyMode), sk.DiffBudgetFiles, sk.DiffBudgetLOC)},
		{"Locked Holdouts", fmt.Sprintf("%d blind scenario(s)", len(sk.LockedHoldoutIDs))},
	}
	text := fmt.Sprintf("[SPEC · SIGNED OFF] %s · Ready for Implement (%s autonomy, %d holdouts locked)", title, strings.ToUpper(sk.AutonomyMode), len(sk.LockedHoldoutIDs))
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
				Tag:   "SPEC · SIGNED OFF",
				Title: title,
				Body:  "Spec Kit (spec.md, clarifications, plan.md, tasks.md) has been signed off and unlocked for autonomous Factory implementation.",
				Rows:  rows,
				Hint:  fmt.Sprintf("Requirement: %s · Open #/issues", issue.ID),
			},
		})
	}
}

// appendSpecKitContext appends the project's Constitution and the requirement's
// Spec Kit contract (spec.md, clarifications, plan.md, tasks.md) into the LOOP prompt.
func appendSpecKitContext(store *repo.Store, projectID, issueID, input string) string {
	if store == nil {
		return input
	}
	var sections []string
	if constitution, ok := store.ProjectConstitution(projectID); ok && strings.TrimSpace(constitution.Content) != "" {
		sections = append(sections, fmt.Sprintf("## Project Constitution (constitution.md · v%d)\n%s", constitution.Version, strings.TrimSpace(constitution.Content)))
	}
	if sk, ok := store.IssueSpecKit(issueID); ok {
		var sb strings.Builder
		fmt.Fprintf(&sb, "## Spec Kit Contract (status: %s | autonomy: %s | diff budget: <= %d files, <= %d LOC)",
			sk.Status, strings.ToUpper(sk.AutonomyMode), sk.DiffBudgetFiles, sk.DiffBudgetLOC)
		if strings.TrimSpace(sk.SpecMD) != "" {
			sb.WriteString("\n\n### spec.md\n")
			sb.WriteString(strings.TrimSpace(sk.SpecMD))
		}
		if len(sk.Clarifications) > 0 {
			sb.WriteString("\n\n### Resolved Clarifications")
			for _, cl := range sk.Clarifications {
				status := "OPEN"
				if cl.Resolved {
					status = "RESOLVED"
				}
				ans := cmp.Or(strings.TrimSpace(cl.Answer), "Pending")
				fmt.Fprintf(&sb, "\n- [%s] Q: %s → A: %s", status, cl.Question, ans)
			}
		}
		if strings.TrimSpace(sk.PlanMD) != "" {
			sb.WriteString("\n\n### plan.md\n")
			sb.WriteString(strings.TrimSpace(sk.PlanMD))
		}
		if strings.TrimSpace(sk.TasksMD) != "" {
			sb.WriteString("\n\n### tasks.md\n")
			sb.WriteString(strings.TrimSpace(sk.TasksMD))
		}
		sections = append(sections, sb.String())
	}
	if len(sections) == 0 {
		return input
	}
	return input + "\n\n" + strings.Join(sections, "\n\n")
}

// ---------- Spec Kit Scaffolder & Spec-to-Holdout Parser ----------

var (
	reGivenWhenThen = regexp.MustCompile(`(?i)\*\*Given\*\*\s+(.+?)\s+\*\*When\*\*\s+(.+?)\s+\*\*Then\*\*\s+(.+)`)
	reBulletLine    = regexp.MustCompile(`^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.+)$`)
)

func extractConstitutionPrinciples(content string, maxItems int) []string {
	var out []string
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "- ") || strings.HasPrefix(line, "* ") {
			item := strings.TrimSpace(line[2:])
			if item != "" {
				out = append(out, item)
				if len(out) >= maxItems {
					break
				}
			}
		}
	}
	return out
}

func scaffoldSpecMD(issue domain.Issue, repoSummary string, sk domain.IssueSpecKit, principles []string) string {
	title := cmp.Or(strings.TrimSpace(issue.Title), "Untitled Feature")
	desc := strings.TrimSpace(issue.Description)
	if desc == "" {
		desc = "Implement " + title + " with clean boundaries, deterministic validation, and zero regressions."
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "# Feature Specification: %s\n\n", title)
	fmt.Fprintf(&sb, "**Requirement ID:** `%s` · **Repository:** %s · **Autonomy:** `%s` (<= %d files / %d LOC)\n\n",
		issue.ID, repoSummary, strings.ToUpper(sk.AutonomyMode), sk.DiffBudgetFiles, sk.DiffBudgetLOC)
	sb.WriteString("## Problem & Intent\n")
	sb.WriteString(desc + "\n\n")
	sb.WriteString("## User Stories & Acceptance Scenarios\n")
	fmt.Fprintf(&sb, "### Story 1 — Core Behavior (P1)\n")
	fmt.Fprintf(&sb, "- **Given** an authenticated user invokes `%s` with valid inputs **When** the operation executes **Then** the system returns a deterministic success result and persists state safely.\n", title)
	fmt.Fprintf(&sb, "- **Given** an invalid, duplicate, or unauthorized request arrives for `%s` **When** validation runs **Then** the request is rejected cleanly with structured error diagnostics and zero partial writes.\n", title)
	sb.WriteString("\n### Story 2 — Observability & Edge Cases (P2)\n")
	sb.WriteString("- **Given** concurrent requests or retry attempts occur **When** processing completes **Then** idempotency holds and existing regression tests remain 100% green.\n")
	sb.WriteString("\n## Functional Requirements\n")
	sb.WriteString("- **FR-001:** Implement the core logic strictly inside the owning domain layer without breaking existing API contracts.\n")
	sb.WriteString("- **FR-002:** Enforce permission checks, input validation, and structured audit telemetry.\n")
	sb.WriteString("- **FR-003:** Keep code diff focused within the Spec Diff Budget.\n")
	sb.WriteString("\n## Non-Goals & Guardrails\n")
	if len(principles) > 0 {
		for _, p := range principles {
			sb.WriteString("- Constitution invariant: " + p + "\n")
		}
	} else {
		sb.WriteString("- Do not weaken or delete existing automated tests to force CI green.\n")
		sb.WriteString("- Do not introduce unrelated refactors outside the stated scope.\n")
	}
	return strings.TrimSpace(sb.String())
}

func scaffoldClarifications(issue domain.Issue, sk domain.IssueSpecKit) []domain.SpecClarificationItem {
	title := cmp.Or(strings.TrimSpace(issue.Title), "this requirement")
	items := []domain.SpecClarificationItem{
		{
			ID:       "clar-1",
			Question: fmt.Sprintf("What exact edge-case behavior or error status should `%s` return when input is invalid or retried?", title),
			Answer:   "Return structured 400/409 JSON diagnostics with zero partial state mutation and preserve idempotency.",
			Resolved: false,
		},
		{
			ID:       "clar-2",
			Question: "Are schema migrations, feature flags, or backward-compatible fallbacks required for rollout?",
			Answer:   "Keep schema changes additive and idempotent; preserve backward compatibility for existing clients.",
			Resolved: false,
		},
		{
			ID:       "clar-3",
			Question: fmt.Sprintf("Confirm autonomy contract (`%s`, <= %d files / %d LOC) and whether any sensitive paths require Ask (CODEOWNERS) review.", strings.ToUpper(sk.AutonomyMode), sk.DiffBudgetFiles, sk.DiffBudgetLOC),
			Answer:   "Confirmed — route any auth, billing, or migration changes through Ask review.",
			Resolved: false,
		},
	}
	if summary := strings.TrimSpace(issue.Clarification.Summary); summary != "" {
		items[0].Answer = truncateSingleLine(summary, 240)
		items[0].Resolved = true
	}
	return items
}

func scaffoldPlanMD(issue domain.Issue, repoSummary string, sk domain.IssueSpecKit, constitution domain.ProjectConstitution, principles []string) string {
	title := cmp.Or(strings.TrimSpace(issue.Title), "Feature")
	var sb strings.Builder
	fmt.Fprintf(&sb, "# Technical Implementation Plan: %s\n\n", title)
	fmt.Fprintf(&sb, "**Target Repositories:** %s · **Constitution Alignment:** v%d\n\n", repoSummary, constitution.Version)
	sb.WriteString("## 1. Constitution Compliance Check\n")
	for _, p := range principles {
		sb.WriteString("- [x] Verified against: " + p + "\n")
	}
	if len(principles) == 0 {
		sb.WriteString("- [x] Domain repository & HTTP handler 1-to-1 separation preserved.\n")
	}
	sb.WriteString("\n## 2. Architecture & Touchpoints\n")
	sb.WriteString("- **Domain & Persistence:** Add/extend domain models and repository methods cleanly without leaking cross-domain logic into `Store`.\n")
	sb.WriteString("- **API & Validation:** Expose minimal REST endpoints with explicit RBAC checks (`requireProjectReader`/`requireProjectWriter`).\n")
	sb.WriteString("- **UI & Telemetry:** Surface clear status feedback, error recovery states, and light/dark Harness UI parity.\n")
	if len(sk.Clarifications) > 0 {
		sb.WriteString("\n## 3. Decisions Locked from Clarify Phase\n")
		for _, cl := range sk.Clarifications {
			ans := cmp.Or(strings.TrimSpace(cl.Answer), "(pending decision)")
			fmt.Fprintf(&sb, "- **%s** → %s\n", cl.Question, ans)
		}
	}
	sb.WriteString("\n## 4. Verification Strategy\n")
	sb.WriteString("- Unit tests covering happy path, validation failure, idempotency, and permission boundaries.\n")
	sb.WriteString("- Blind Holdout Verification Scenarios locked from `spec.md` Acceptance Scenarios (executed outside the Coder sandbox).\n")
	return strings.TrimSpace(sb.String())
}

func scaffoldTasksMD(issue domain.Issue, repoSummary string, sk domain.IssueSpecKit) string {
	title := cmp.Or(strings.TrimSpace(issue.Title), "Feature")
	var sb strings.Builder
	fmt.Fprintf(&sb, "# Execution Tasks: %s\n\n", title)
	fmt.Fprintf(&sb, "> Target: %s · Budget: <= %d files / %d LOC\n\n", repoSummary, sk.DiffBudgetFiles, sk.DiffBudgetLOC)
	sb.WriteString("## Phase 1 — Foundation & Contracts\n")
	sb.WriteString("- [ ] T001 Confirm data contracts, domain types, and additive SQL migration (if needed)\n")
	sb.WriteString("- [ ] T002 Implement repository persistence and unit tests covering edge cases\n")
	sb.WriteString("\n## Phase 2 — Core Implementation\n")
	sb.WriteString("- [ ] T003 [P] Implement HTTP API handler, permission checks, and request validation\n")
	sb.WriteString("- [ ] T004 [P] Wire UI interactions and empty/error states in alignment with design tokens\n")
	sb.WriteString("\n## Phase 3 — Verification & Delivery Gate\n")
	sb.WriteString("- [ ] T005 Run unit & integration tests without weakening existing assertions\n")
	sb.WriteString("- [ ] T006 Verify Spec Diff Budget, blind Holdout Scenarios, and open GitLab MR for Refinery\n")
	return strings.TrimSpace(sb.String())
}

func extractSpecHoldoutCandidates(issue domain.Issue, sk domain.IssueSpecKit, lockedTitles map[string]bool) []domain.SpecHoldoutCandidate {
	var out []domain.SpecHoldoutCandidate
	seen := map[string]bool{}
	addCandidate := func(title, desc, expected string) {
		title = strings.TrimSpace(title)
		if title == "" {
			return
		}
		norm := strings.ToLower(title)
		if seen[norm] {
			return
		}
		seen[norm] = true
		sum := sha256.Sum256([]byte(issue.ID + ":" + norm))
		out = append(out, domain.SpecHoldoutCandidate{
			Key:              "cand-" + hex.EncodeToString(sum[:6]),
			Title:            title,
			Description:      strings.TrimSpace(desc),
			CheckType:        domain.HoldoutCheckAssertion,
			ExpectedContains: strings.TrimSpace(expected),
			AutonomyTier:     cmp.Or(sk.AutonomyMode, domain.AutonomyShow),
			AlreadyLocked:    lockedTitles[norm],
		})
	}

	inAcceptance := false
	for _, rawLine := range strings.Split(sk.SpecMD, "\n") {
		line := strings.TrimSpace(rawLine)
		lower := strings.ToLower(line)
		if strings.HasPrefix(line, "## ") {
			inAcceptance = strings.Contains(lower, "acceptance") || strings.Contains(lower, "user stor") || strings.Contains(lower, "scenario") || strings.Contains(lower, "requirement")
			continue
		}
		if m := reGivenWhenThen.FindStringSubmatch(line); len(m) == 4 {
			whenPart := strings.TrimSpace(m[2])
			thenPart := strings.TrimSpace(m[3])
			title := fmt.Sprintf("Spec [%s]: %s", issue.ID, truncateSingleLine(thenPart, 72))
			desc := fmt.Sprintf("Given %s | When %s | Then %s", strings.TrimSpace(m[1]), whenPart, thenPart)
			keyword := extractAssertionToken(thenPart)
			addCandidate(title, desc, keyword)
			continue
		}
		if inAcceptance {
			if m := reBulletLine.FindStringSubmatch(line); len(m) == 2 {
				body := strings.TrimSpace(strings.ReplaceAll(m[1], "**", ""))
				if len(body) >= 16 {
					title := fmt.Sprintf("Spec [%s]: %s", issue.ID, truncateSingleLine(body, 72))
					addCandidate(title, body, extractAssertionToken(body))
				}
			}
		}
		if len(out) >= 6 {
			break
		}
	}
	return out
}

func extractAssertionToken(text string) string {
	// Look for meaningful domain keywords or return a concise phrase for the assertion check.
	cleaned := strings.TrimSpace(strings.TrimRight(text, ".!"))
	if len(cleaned) > 48 {
		// Pick a meaningful clause or first few words.
		words := strings.Fields(cleaned)
		if len(words) > 5 {
			return strings.Join(words[:5], " ")
		}
	}
	return cleaned
}

func truncateSingleLine(s string, maxLen int) string {
	s = strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
	runes := []rune(s)
	if len(runes) <= maxLen {
		return s
	}
	return string(runes[:maxLen-1]) + "…"
}
