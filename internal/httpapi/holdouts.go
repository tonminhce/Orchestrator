package httpapi

import (
	"agentflow/internal/domain"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type holdoutsHandlers struct {
	*deps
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
		c.JSON(http.StatusForbidden, gin.H{"error": "only project maintainers, owners, or platform admins can manage holdout scenarios"})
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
	c.JSON(http.StatusOK, gin.H{
		"scenarios":   scenarios,
		"evaluations": evals,
	})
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
	// Blind defaults to true unless explicitly toggled on update.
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
	corpus := req.TargetText
	if req.RunID != "" {
		if run, ok := h.repo.RunView(req.RunID); ok {
			var sb strings.Builder
			if corpus != "" {
				sb.WriteString(corpus)
				sb.WriteString("\n")
			}
			for _, art := range run.Artifacts {
				if art.Content != "" {
					sb.WriteString(art.Content)
					sb.WriteString("\n")
				}
			}
			corpus = sb.String()
		}
	}

	results := make([]domain.HoldoutCaseResult, 0, len(scenarios))
	passed, failed := 0, 0
	for _, sc := range scenarios {
		res := executeHoldoutScenario(c.Request.Context(), sc, corpus)
		if res.Passed {
			passed++
		} else {
			failed++
		}
		results = append(results, res)
	}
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

func executeHoldoutScenario(ctx context.Context, sc domain.HoldoutScenario, corpus string) domain.HoldoutCaseResult {
	start := time.Now()
	res := domain.HoldoutCaseResult{
		ScenarioID: sc.ID,
		Title:      sc.Title,
		CheckType:  sc.CheckType,
		Blind:      sc.Blind,
	}
	switch sc.CheckType {
	case domain.HoldoutCheckHTTP:
		ok, diag := runHoldoutHTTPCheck(ctx, sc)
		res.Passed, res.Diagnostic = ok, diag
	case domain.HoldoutCheckCommand:
		ok, diag := runHoldoutCommandCheck(ctx, sc)
		res.Passed, res.Diagnostic = ok, diag
	default:
		ok, diag := runHoldoutAssertionCheck(sc, corpus)
		res.Passed, res.Diagnostic = ok, diag
	}
	res.DurationMS = time.Since(start).Milliseconds()
	if res.Passed {
		res.BlindDiagnostic = fmt.Sprintf("Holdout %q passed", sc.Title)
	} else {
		res.BlindDiagnostic = fmt.Sprintf("Holdout %q failed behavioral verification (details masked from Coder agent; review edge cases against spec)", sc.Title)
	}
	return res
}

func runHoldoutAssertionCheck(sc domain.HoldoutScenario, corpus string) (bool, string) {
	lines := strings.Split(sc.ExpectedContains, "\n")
	checked := 0
	for _, raw := range lines {
		rule := strings.TrimSpace(raw)
		if rule == "" {
			continue
		}
		checked++
		if forbidden, neg := strings.CutPrefix(rule, "!"); neg {
			forbidden = strings.TrimSpace(forbidden)
			if forbidden != "" && strings.Contains(corpus, forbidden) {
				return false, fmt.Sprintf("forbidden pattern %q appeared in output", forbidden)
			}
			continue
		}
		if !strings.Contains(corpus, rule) {
			return false, fmt.Sprintf("expected behavioral marker %q not found", rule)
		}
	}
	if checked == 0 {
		return true, "no assertion clauses configured"
	}
	return true, fmt.Sprintf("all %d behavioral assertion(s) satisfied", checked)
}

func runHoldoutHTTPCheck(ctx context.Context, sc domain.HoldoutScenario) (bool, string) {
	parsed, err := url.Parse(strings.TrimSpace(sc.TargetURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return false, "invalid holdout HTTP target URL"
	}
	method := strings.ToUpper(strings.TrimSpace(sc.HTTPMethod))
	if method == "" {
		method = http.MethodGet
	}
	callCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(callCtx, method, parsed.String(), nil)
	if err != nil {
		return false, err.Error()
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return false, fmt.Sprintf("HTTP request failed: %v", err)
	}
	defer resp.Body.Close()
	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
	wantStatus := sc.ExpectedStatus
	if wantStatus <= 0 {
		wantStatus = http.StatusOK
	}
	if resp.StatusCode != wantStatus {
		return false, fmt.Sprintf("HTTP %s %s returned %d, expected %d", method, parsed.Path, resp.StatusCode, wantStatus)
	}
	if strings.TrimSpace(sc.ExpectedContains) != "" {
		return runHoldoutAssertionCheck(sc, string(bodyBytes))
	}
	return true, fmt.Sprintf("HTTP %d matched expected status", resp.StatusCode)
}

func runHoldoutCommandCheck(ctx context.Context, sc domain.HoldoutScenario) (bool, string) {
	script := strings.TrimSpace(sc.Script)
	if script == "" {
		return false, "empty holdout script"
	}
	dir, err := os.MkdirTemp("", "orqestra-holdout-*")
	if err != nil {
		return false, err.Error()
	}
	defer os.RemoveAll(dir)
	scriptPath := filepath.Join(dir, "check.sh")
	if err := os.WriteFile(scriptPath, []byte("#!/bin/sh\nset -e\n"+script+"\n"), 0o500); err != nil {
		return false, err.Error()
	}
	callCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(callCtx, "/bin/sh", scriptPath)
	cmd.Dir = dir
	cmd.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "HOLDOUT_READONLY=1"}
	out, err := cmd.CombinedOutput()
	outText := strings.TrimSpace(string(out))
	if err != nil {
		if len(outText) > 400 {
			outText = outText[:400] + "…"
		}
		return false, fmt.Sprintf("command exited with error (%v): %s", err, outText)
	}
	if strings.TrimSpace(sc.ExpectedContains) != "" {
		return runHoldoutAssertionCheck(sc, outText)
	}
	return true, "holdout command exited 0"
}
