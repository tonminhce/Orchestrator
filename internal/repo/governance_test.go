package repo

import (
	"agentflow/internal/domain"
	"strings"
	"testing"
	"time"
)

func TestGovernanceServiceIdentityAndTokenBudgetEnforcement(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	if err := s.PutProject(domain.Project{ID: "proj-gov", Key: "GOV", Name: "Governance Test"}); err != nil {
		t.Fatal(err)
	}

	// 1. Save sealed GitLab Service Identity + Daily/Monthly budget caps.
	saved, err := s.SaveProjectGovernance(domain.ProjectGovernance{
		ProjectID:              "proj-gov",
		ServiceIdentityEnabled: true,
		ServiceAccountName:     "orqestra-gov-bot",
		GitLabHost:             "gitlab.corp.local",
		AllowedScopes:          "write_repository,api",
		DailyTokenBudget:       10000,
		MonthlyTokenBudget:     50000,
		BudgetAction:           domain.BudgetActionBlock,
		UpdatedBy:              1,
	}, "glpat-secret-999", false)
	if err != nil {
		t.Fatalf("SaveProjectGovernance: %v", err)
	}
	if !saved.GitLabTokenConfigured || saved.ServiceAccountName != "orqestra-gov-bot" || saved.DailyTokenBudget != 10000 {
		t.Fatalf("unexpected saved governance: %+v", saved)
	}
	host, token, ok := s.ProjectServiceGitLabToken("proj-gov")
	if !ok || host != "gitlab.corp.local" || token != "glpat-secret-999" {
		t.Fatalf("ProjectServiceGitLabToken = %q %q %v", host, token, ok)
	}

	// 2. Record run token spend under cap -> allowed.
	now := time.Now().UTC()
	if err := s.PutRun(domain.Run{
		ID:               "run-gov-1",
		WorkflowID:       "wf-1",
		Status:           "succeeded",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-gov"},
		Usage:            domain.TokenUsage{InputTokens: 4000, OutputTokens: 2000, TotalTokens: 6000},
		CreatedAt:        now,
		UpdatedAt:        now,
	}); err != nil {
		t.Fatal(err)
	}
	st, err := s.CheckProjectAutomationBudget("proj-gov")
	if err != nil || st.Exceeded || st.DailyTokensUsed != 6000 {
		t.Fatalf("expected under budget, got st=%+v err=%v", st, err)
	}

	// 3. Push spend over daily budget (10,000) -> blocked!
	if err := s.PutRun(domain.Run{
		ID:               "run-gov-2",
		WorkflowID:       "wf-1",
		Status:           "succeeded",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-gov"},
		Usage:            domain.TokenUsage{InputTokens: 3000, OutputTokens: 2500, TotalTokens: 5500},
		CreatedAt:        now,
		UpdatedAt:        now,
	}); err != nil {
		t.Fatal(err)
	}
	st2, err := s.CheckProjectAutomationBudget("proj-gov")
	if err == nil || !st2.Exceeded || st2.DailyTokensUsed != 11500 || !strings.Contains(err.Error(), "Daily token budget exceeded") {
		t.Fatalf("expected blocked daily budget error, got st=%+v err=%v", st2, err)
	}

	// 4. Switch BudgetAction to "warn" -> still reports Exceeded=true, but does not block.
	saved.BudgetAction = domain.BudgetActionWarn
	if _, err := s.SaveProjectGovernance(saved, "", false); err != nil {
		t.Fatal(err)
	}
	st3, err := s.CheckProjectAutomationBudget("proj-gov")
	if err != nil || !st3.Exceeded {
		t.Fatalf("expected warn mode to allow with Exceeded=true, got st=%+v err=%v", st3, err)
	}
}

func TestProjectSharedKnowledgeConnectorsIsolationAndAccess(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	// Personal connector for user 101.
	if err := s.PutKnowledgeConnector(domain.KnowledgeConnector{
		ID:          "kc-personal-1",
		OwnerUserID: 101,
		Name:        "Alice Notes",
		Type:        domain.ConnectorTypeNotion,
		Endpoint:    "https://api.notion.com",
		Enabled:     true,
	}); err != nil {
		t.Fatal(err)
	}

	// Project-shared connector for proj-checkout created by user 101.
	if err := s.PutProjectKnowledgeConnector(domain.KnowledgeConnector{
		ID:          "kc-proj-1",
		OwnerUserID: 101,
		ProjectID:   "proj-checkout",
		Scope:       domain.KnowledgeScopeProject,
		Name:        "NovaPay Architecture Wiki",
		Type:        domain.ConnectorTypeNotion,
		Endpoint:    "https://wiki.novapay.local",
		Enabled:     true,
	}); err != nil {
		t.Fatal(err)
	}

	// Personal list of user 101 only contains personal connectors (zero leakage).
	if personal := s.ListKnowledgeConnectors(101); len(personal) != 1 || personal[0].ID != "kc-personal-1" {
		t.Fatalf("unexpected personal connectors: %+v", personal)
	}
	// Project-shared list for proj-checkout contains the shared connector.
	if shared := s.ListProjectKnowledgeConnectors("proj-checkout"); len(shared) != 1 || shared[0].Scope != domain.KnowledgeScopeProject {
		t.Fatalf("unexpected project connectors: %+v", shared)
	}
	// Any other squad member (user 202) in proj-checkout can access the project-shared connector,
	// but CANNOT access user 101's personal connector or another project's shared connector!
	if got, ok := s.GetAccessibleKnowledgeConnector(202, "proj-checkout", "kc-proj-1"); !ok || got.Name != "NovaPay Architecture Wiki" {
		t.Fatalf("expected user 202 to access project-shared connector, got %+v %v", got, ok)
	}
	if _, ok := s.GetAccessibleKnowledgeConnector(202, "proj-checkout", "kc-personal-1"); ok {
		t.Fatal("user 202 must not access user 101 personal connector")
	}
	if _, ok := s.GetAccessibleKnowledgeConnector(202, "proj-other", "kc-proj-1"); ok {
		t.Fatal("proj-other must not access proj-checkout shared connector")
	}
	// Cross-project hijack must be rejected.
	if err := s.PutProjectKnowledgeConnector(domain.KnowledgeConnector{
		ID: "kc-proj-1", OwnerUserID: 202, ProjectID: "proj-other", Name: "Hijack", Type: domain.ConnectorTypeNotion, Endpoint: "https://evil.local",
	}); err == nil {
		t.Fatal("expected error on cross-project hijack")
	}
}
