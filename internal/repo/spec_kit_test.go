package repo

import (
	"agentflow/internal/domain"
	"testing"
	"time"
)

func TestSpecKitRepoConstitutionSpecLifecycleAndSummary(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	def, found := s.ProjectConstitution("proj-sk")
	if found || def.Version != 1 || def.Content == "" {
		t.Fatalf("unexpected default constitution: found=%v c=%+v", found, def)
	}
	c1, err := s.SaveProjectConstitution(domain.ProjectConstitution{
		ProjectID:                    "proj-sk",
		Title:                        "NovaPay Engineering Constitution",
		Content:                      "# Constitution\n- Never use float64 for currency amounts.\n",
		RequireSignedSpecForDispatch: true,
		UpdatedBy:                    10,
	})
	if err != nil || c1.Version != 1 || !c1.RequireSignedSpecForDispatch {
		t.Fatalf("save constitution v1 failed: c=%+v err=%v", c1, err)
	}
	c2, err := s.SaveProjectConstitution(domain.ProjectConstitution{
		ProjectID:                    "proj-sk",
		Title:                        "NovaPay Engineering Constitution",
		Content:                      "# Constitution\n- Never use float64 for currency amounts.\n- Require idempotency keys.\n",
		RequireSignedSpecForDispatch: true,
		UpdatedBy:                    10,
	})
	if err != nil || c2.Version != 2 {
		t.Fatalf("expected constitution version bump to 2, got %+v err=%v", c2, err)
	}

	now := time.Now().UTC()
	sk, err := s.SaveIssueSpecKit(domain.IssueSpecKit{
		IssueID:             "iss-sk-1",
		ProjectID:           "proj-sk",
		Phase:               domain.SpecKitPhaseImplement,
		Status:              domain.SpecKitStatusSignedOff,
		AutonomyMode:        domain.AutonomyShow,
		DiffBudgetFiles:     10,
		DiffBudgetLOC:       350,
		SpecMD:              "# Spec\n## Acceptance Scenarios\n- JPY rounds to integer minor units\n",
		Clarifications:      []domain.SpecClarificationItem{{ID: "q1", Question: "Support VND?", Answer: "Yes", Resolved: true}},
		PlanMD:              "# Plan\nUpdate rounding service",
		TasksMD:             "- [ ] T1 Implement rounding\n- [ ] T2 Unit tests",
		ConstitutionVersion: c2.Version,
		LockedHoldoutIDs:    []string{"ho-1", "ho-2"},
		SignedOffBy:         10,
		SignedOffByName:     "Admin",
		SignedOffAt:         now,
	})
	if err != nil || sk.Status != domain.SpecKitStatusSignedOff || len(sk.LockedHoldoutIDs) != 2 {
		t.Fatalf("save spec kit failed: sk=%+v err=%v", sk, err)
	}
	sum := s.SpecKitSummary([]string{"proj-sk"})
	if !sum.ConstitutionConfigured || sum.ConstitutionVersion != 2 || !sum.StrictGateEnabled || sum.SignedOff != 1 || sum.LockedHoldouts != 2 {
		t.Fatalf("unexpected spec kit summary: %+v", sum)
	}
}
