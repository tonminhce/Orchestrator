package httpapi

import (
	"agentflow/internal/domain"
	"agentflow/internal/schedule"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestMissionControlGovernanceAndProjectSharedKnowledgeAPI(t *testing.T) {
	s, h := setupWebhookTestServer(t)

	// 1. Save Project Governance (GitLab Service Identity + Daily/Monthly Token Budgets).
	govSave := doJSONReq(t, h, http.MethodPut, "/api/projects/proj-gl/governance", map[string]any{
		"serviceIdentityEnabled": true,
		"serviceAccountName":     "orqestra-factory-bot",
		"gitlabHost":             "gitlab.corp.local",
		"gitlabToken":            "glpat-service-xyz",
		"allowedScopes":          "write_repository,api",
		"dailyTokenBudget":       20000,
		"monthlyTokenBudget":     100000,
		"budgetAction":           "block",
	}, nil)
	if govSave.Code != http.StatusOK {
		t.Fatalf("save governance failed: %d %s", govSave.Code, govSave.Body.String())
	}
	var govResp struct {
		Governance domain.ProjectGovernance   `json:"governance"`
		Budget     domain.ProjectBudgetStatus `json:"budget"`
	}
	_ = json.Unmarshal(govSave.Body.Bytes(), &govResp)
	if !govResp.Governance.ServiceIdentityEnabled || !govResp.Governance.GitLabTokenConfigured || govResp.Governance.DailyTokenBudget != 20000 {
		t.Fatalf("unexpected governance response: %+v", govResp.Governance)
	}

	// 2. Create a Project-Shared Knowledge Connector.
	kcCreate := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/knowledge/connectors", map[string]any{
		"name":     "NovaPay Architecture Wiki",
		"type":     "notion",
		"endpoint": "https://api.notion.com",
		"token":    "ntn_secret_123",
		"enabled":  true,
	}, nil)
	if kcCreate.Code != http.StatusCreated {
		t.Fatalf("create project knowledge connector failed: %d %s", kcCreate.Code, kcCreate.Body.String())
	}
	var kc domain.KnowledgeConnector
	_ = json.Unmarshal(kcCreate.Body.Bytes(), &kc)
	if kc.Scope != domain.KnowledgeScopeProject || kc.ProjectID != "proj-gl" || !kc.SecretConfigured {
		t.Fatalf("unexpected project knowledge connector: %+v", kc)
	}

	// 3. Seed one waiting run with GateDecision + token usage + one Holdout evaluation.
	now := time.Now().UTC()
	if err := s.PutRun(domain.Run{
		ID:               "run-mc-1",
		WorkflowID:       "wf-demo",
		Status:           "waiting",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-gl"},
		Usage:            domain.TokenUsage{TotalTokens: 25000},
		Nodes: map[string]*domain.NodeRun{
			"gate": {
				NodeID: "gate",
				Status: "waiting_approval",
				GateDecision: &domain.FactoryGateDecision{
					EffectiveTier: domain.AutonomyAsk,
					Outcome:       domain.GateOutcomeWaitHuman,
					HoldoutTotal:  2,
					HoldoutPassed: 1,
					HoldoutFailed: 1,
				},
			},
		},
		CreatedAt: now,
		UpdatedAt: now.Add(-2 * time.Hour),
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutHoldoutScenario(domain.HoldoutScenario{
		ID: "ho-mc-1", ProjectID: "proj-gl", Title: "Ledger check", CheckType: domain.HoldoutCheckAssertion, Enabled: true, Blind: true,
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutHoldoutEvaluation(domain.HoldoutEvaluation{
		ID: "hev-mc-1", ProjectID: "proj-gl", RunID: "run-mc-1", Status: "failed", Total: 2, Passed: 1, Failed: 1, CreatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}

	// 4. Query Mission Control snapshot and verify fleet, bottlenecks, catch rate, shared knowledge, and exceeded budget!
	mcRec := doJSONReq(t, h, http.MethodGet, "/api/mission-control?projectId=proj-gl", nil, nil)
	if mcRec.Code != http.StatusOK {
		t.Fatalf("mission control failed: %d %s", mcRec.Code, mcRec.Body.String())
	}
	var snap domain.MissionControlSnapshot
	_ = json.Unmarshal(mcRec.Body.Bytes(), &snap)
	if len(snap.WaitingApprovals) != 1 || snap.HoldoutScenarios != 1 || snap.HoldoutCaught != 1 || snap.SharedKnowledgeCount != 1 {
		t.Fatalf("unexpected mission control snapshot: %+v", snap)
	}
	if snap.AutonomyBreakdown.Ask != 1 || !snap.Budget.Exceeded || snap.Budget.DailyTokensUsed != 25000 {
		t.Fatalf("unexpected autonomy/budget metrics: autonomy=%+v budget=%+v", snap.AutonomyBreakdown, snap.Budget)
	}

	// 5. Verify Schedule Job is blocked cleanly when project daily budget is exceeded!
	job := domain.ScheduleJob{
		ID:              "sched-budget-1",
		ProjectID:       "proj-gl",
		Name:            "Nightly Sweep",
		Enabled:         true,
		SkipDispatch:    true,
		AssistantPrompt: "Summarize open issues",
	}
	if err := s.PutScheduleJob(job); err != nil {
		t.Fatal(err)
	}
	sched := schedule.New(s, nil, nil)
	ran, err := sched.RunNow(job.ID)
	if err == nil || !strings.Contains(err.Error(), "budget") || ran.LastStatus != "failed" {
		t.Fatalf("expected schedule job blocked by project token budget, got status=%s err=%v", ran.LastStatus, err)
	}
}
