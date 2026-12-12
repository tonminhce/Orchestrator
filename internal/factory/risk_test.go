package factory

import (
	"agentflow/internal/domain"
	"agentflow/internal/gitwork"
	"slices"
	"testing"
)

func TestMatchGlobAndCodeOwners(t *testing.T) {
	if !MatchGlob("migrations/**", "migrations/056_policy.sql") {
		t.Fatal("expected migrations/** match")
	}
	if !MatchGlob("**/ledger/**", "internal/ledger/rounding.go") {
		t.Fatal("expected **/ledger/** match")
	}
	if !MatchGlob("Dockerfile*", "deploy/Dockerfile.prod") {
		t.Fatal("expected basename Dockerfile* match")
	}
	if MatchGlob("**/auth/**", "internal/checkout/cart.go") {
		t.Fatal("unexpected auth match")
	}

	co := `
# Default owners
* @eng-core

[Ledger]
internal/ledger/** @minh.tran @huy.vo
migrations/** @dba-team
`
	got := ParseCodeOwners(co, []string{"internal/ledger/rounding.go"})
	want := []string{"@eng-core", "@huy.vo", "@minh.tran"}
	if !slices.Equal(got, want) {
		t.Fatalf("ParseCodeOwners = %v, want %v", got, want)
	}
}

func TestClassifyGateShipShowAskRules(t *testing.T) {
	policy := domain.DefaultFactoryPolicy("proj-pay")
	passEval := &domain.HoldoutEvaluation{ID: "hev-1", Status: "passed", Total: 2, Passed: 2, Failed: 0}

	// 1. Small non-sensitive diff + passing holdouts -> SHIP auto-approved!
	smallDiff := SummarizePatchFiles([]gitwork.PatchFileSummary{
		{Path: "internal/checkout/format.go", Status: "M", Added: 24, Deleted: 6},
		{Path: "internal/checkout/format_test.go", Status: "M", Added: 30, Deleted: 2},
	}, policy.AskPathPatterns)
	dShip := ClassifyGate(policy, smallDiff, passEval, nil, ClassifyOptions{})
	if dShip.EffectiveTier != domain.AutonomyShip || dShip.Outcome != domain.GateOutcomeAutoApproved {
		t.Fatalf("expected SHIP auto_approved, got %+v", dShip)
	}

	// 2. Same small diff but 0 holdouts & RequireHoldoutForShip=true -> SHOW!
	emptyEval := &domain.HoldoutEvaluation{Total: 0}
	dNoHo := ClassifyGate(policy, smallDiff, emptyEval, nil, ClassifyOptions{})
	if dNoHo.EffectiveTier != domain.AutonomyShow || dNoHo.Outcome != domain.GateOutcomeWaitHuman {
		t.Fatalf("expected SHOW with 0 holdouts, got %+v", dNoHo)
	}

	// 3. Touching sensitive path (internal/ledger/rounding.go) -> ASK!
	ledgerDiff := SummarizePatchFiles([]gitwork.PatchFileSummary{
		{Path: "internal/ledger/rounding.go", Status: "M", Added: 5, Deleted: 2},
	}, policy.AskPathPatterns)
	dLedger := ClassifyGate(policy, ledgerDiff, passEval, []string{"@minh.tran"}, ClassifyOptions{})
	if dLedger.EffectiveTier != domain.AutonomyAsk || dLedger.Outcome != domain.GateOutcomeWaitHuman {
		t.Fatalf("expected ASK for sensitive ledger path, got %+v", dLedger)
	}

	// 4. Deleting more test lines than added -> ASK (anti-gaming guard)!
	deletedTests := SummarizePatchFiles([]gitwork.PatchFileSummary{
		{Path: "internal/checkout/format_test.go", Status: "M", Added: 2, Deleted: 40},
	}, policy.AskPathPatterns)
	dDel := ClassifyGate(policy, deletedTests, passEval, nil, ClassifyOptions{})
	if dDel.EffectiveTier != domain.AutonomyAsk {
		t.Fatalf("expected ASK when test coverage is deleted, got %+v", dDel)
	}

	// 5. Diff > 150 LOC and <= 600 LOC -> SHOW!
	medDiff := SummarizePatchFiles([]gitwork.PatchFileSummary{
		{Path: "internal/checkout/service.go", Status: "M", Added: 220, Deleted: 40},
	}, policy.AskPathPatterns)
	dShow := ClassifyGate(policy, medDiff, passEval, nil, ClassifyOptions{})
	if dShow.EffectiveTier != domain.AutonomyShow {
		t.Fatalf("expected SHOW for 260 LOC diff, got %+v", dShow)
	}

	// 6. Diff unavailable -> fail closed to SHOW (never Ship)!
	dNoDiff := ClassifyGate(policy, domain.FactoryDiffSummary{Available: false}, passEval, nil, ClassifyOptions{})
	if dNoDiff.EffectiveTier != domain.AutonomyShow {
		t.Fatalf("expected fail-closed SHOW when diff unavailable, got %+v", dNoDiff)
	}
}
