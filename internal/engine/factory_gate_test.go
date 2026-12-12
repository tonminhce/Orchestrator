package engine

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func newFactoryGateTestEngine(t *testing.T) (*Engine, *repo.Store) {
	t.Helper()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	e := New(s, runtime.NewManager(filepath.Join(t.TempDir(), "workspaces")))
	if err := s.PutProject(domain.Project{ID: "proj-fg", Key: "FG", Name: "Factory Gate Test"}); err != nil {
		t.Fatal(err)
	}
	return e, s
}

func smallSafePatchArtifact() domain.Artifact {
	return domain.Artifact{
		ID:      "art-patch-safe",
		Name:    "repository-patch",
		Content: "M  internal/checkout/format.go (+18 -4)\nA  internal/checkout/format_test.go (+25 -0)\n",
	}
}

func TestFactoryGateMidFlowPlanApprovalNotAutoApproved(t *testing.T) {
	e, s := newFactoryGateTestEngine(t)
	_, err := s.PutHoldoutScenario(domain.HoldoutScenario{
		ID: "ho-1", ProjectID: "proj-fg", Title: "Always pass", CheckType: domain.HoldoutCheckAssertion,
		ExpectedContains: "plan ok", Blind: true, Enabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	wf := domain.WorkflowDefinition{
		ID: "wf-mid", Name: "Two-stage",
		Nodes: []domain.WorkflowNode{
			{ID: "plan", Type: "script", Name: "Plan"},
			{ID: "approve_plan", Type: "approval", Name: "Approve Plan"},
			{ID: "code", Type: "agent", Name: "Implement"},
		},
		Edges: []domain.WorkflowEdge{
			{Source: "plan", Target: "approve_plan", When: "success"},
			{Source: "approve_plan", Target: "code", When: "success"},
		},
	}
	run := domain.Run{
		ID: "run-mid", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "running",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-fg"},
		Artifacts:        []domain.Artifact{smallSafePatchArtifact()},
		Nodes: map[string]*domain.NodeRun{
			"plan":         {NodeID: "plan", Status: "succeeded", Output: "plan ok"},
			"approve_plan": {NodeID: "approve_plan", Status: "running"},
			"code":         {NodeID: "code", Status: "pending"},
		},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}
	// Mid-flow plan approval has downstream agent "code", so Factory Gate must NOT intercept it.
	if handled := e.evaluateApprovalFactoryGate(context.Background(), run.ID, wf, wf.Nodes[1]); handled {
		t.Fatal("mid-flow plan approval must not be intercepted as Delivery Gate")
	}
}

func TestFactoryGateShipAutoApprovesAndTriggersAutoMergeAndDigest(t *testing.T) {
	e, s := newFactoryGateTestEngine(t)
	policy := domain.DefaultFactoryPolicy("proj-fg")
	policy.AutoMergeOnShip = true
	if _, err := s.SaveFactoryPolicy(policy); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutHoldoutScenario(domain.HoldoutScenario{
		ID: "ho-ship", ProjectID: "proj-fg", Title: "Currency precision", CheckType: domain.HoldoutCheckAssertion,
		ExpectedContains: "decimal.Decimal\n!float64", Blind: true, Enabled: true,
	}); err != nil {
		t.Fatal(err)
	}
	var mergeCalled atomic.Int32
	var digestCalled atomic.Int32
	e.AutoMergeShipMR = func(_ context.Context, _ domain.Run) (string, string, error) {
		mergeCalled.Add(1)
		return "mwps_set", "GitLab MWPS scheduled for MR !42", nil
	}
	e.OnShipAutoApproved = func(_ domain.Run, _ domain.WorkflowNode, d domain.FactoryGateDecision) {
		if d.EffectiveTier == domain.AutonomyShip {
			digestCalled.Add(1)
		}
	}

	wf := domain.WorkflowDefinition{
		ID: "wf-ship", Name: "Delivery",
		Nodes: []domain.WorkflowNode{
			{ID: "code", Type: "script", Name: "Implement"},
			{ID: "gate", Type: "approval", Name: "Delivery Gate", RejectTo: "code"},
		},
		Edges: []domain.WorkflowEdge{{Source: "code", Target: "gate", When: "success"}},
	}
	run := domain.Run{
		ID: "run-ship", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "running",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-fg"},
		Artifacts:        []domain.Artifact{smallSafePatchArtifact()},
		Nodes: map[string]*domain.NodeRun{
			"code": {NodeID: "code", Status: "succeeded", Output: "used decimal.Decimal cleanly"},
			"gate": {NodeID: "gate", Status: "running"},
		},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}
	if !e.evaluateApprovalFactoryGate(context.Background(), run.ID, wf, wf.Nodes[1]) {
		t.Fatal("expected Delivery Gate to be handled")
	}
	got, _ := s.RunState(run.ID)
	nr := got.Nodes["gate"]
	if nr.Status != "succeeded" || nr.GateDecision == nil {
		t.Fatalf("expected auto-approved gate with GateDecision, got status=%s decision=%+v", nr.Status, nr.GateDecision)
	}
	if nr.GateDecision.EffectiveTier != domain.AutonomyShip || nr.GateDecision.Outcome != domain.GateOutcomeAutoApproved || nr.GateDecision.AutoMergeStatus != "mwps_set" {
		t.Fatalf("unexpected Ship decision: %+v", nr.GateDecision)
	}
	if mergeCalled.Load() != 1 {
		t.Fatalf("expected AutoMergeShipMR called once, got %d", mergeCalled.Load())
	}
	deadline := time.Now().Add(time.Second)
	for digestCalled.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if digestCalled.Load() != 1 {
		t.Fatalf("expected OnShipAutoApproved digest callback called once, got %d", digestCalled.Load())
	}
}

func TestFactoryGateHoldoutFailAutoReworksBlindAndStopsOnRepeat(t *testing.T) {
	e, s := newFactoryGateTestEngine(t)
	if _, err := s.PutHoldoutScenario(domain.HoldoutScenario{
		ID: "ho-blind-1", ProjectID: "proj-fg", Title: "JPY zero-decimal check",
		CheckType: domain.HoldoutCheckAssertion, ExpectedContains: "SECRET_MARKER_XYZ\n!float64",
		Blind: true, Enabled: true,
	}); err != nil {
		t.Fatal(err)
	}
	wf := domain.WorkflowDefinition{
		ID: "wf-ho", Name: "Delivery",
		Nodes: []domain.WorkflowNode{
			{ID: "code", Type: "script", Name: "Implement"},
			{ID: "gate", Type: "approval", Name: "Delivery Gate", RejectTo: "code", MaxReworks: 3},
		},
		Edges: []domain.WorkflowEdge{{Source: "code", Target: "gate", When: "success"}},
	}
	run := domain.Run{
		ID: "run-ho-loop", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "running",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-fg"},
		Artifacts:        []domain.Artifact{smallSafePatchArtifact()},
		Nodes: map[string]*domain.NodeRun{
			"code": {NodeID: "code", Status: "succeeded", Output: "var total float64 = 1500.00"},
			"gate": {NodeID: "gate", Status: "running"},
		},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}

	// Pass 1: Holdout fails -> auto-reworks "code" with strictly BLIND feedback.
	if !e.evaluateApprovalFactoryGate(context.Background(), run.ID, wf, wf.Nodes[1]) {
		t.Fatal("expected handled")
	}
	after1, _ := s.RunState(run.ID)
	codeNode := after1.Nodes["code"]
	if codeNode.Status != "pending" || codeNode.ReworkCount != 1 {
		t.Fatalf("expected code reset to pending with ReworkCount=1, got status=%s rework=%d", codeNode.Status, codeNode.ReworkCount)
	}
	if strings.Contains(codeNode.Feedback, "SECRET_MARKER_XYZ") || strings.Contains(codeNode.Feedback, "float64") {
		t.Fatalf("blind rework feedback leaked secret assertion rule: %q", codeNode.Feedback)
	}
	if !strings.Contains(codeNode.Feedback, "JPY zero-decimal check") {
		t.Fatalf("rework feedback missing behavioral scenario title: %q", codeNode.Feedback)
	}

	// Pass 2: Simulate agent failing with the EXACT same output -> early escalation to ASK (stops burning tokens!).
	after1.Nodes["code"].Status = "succeeded"
	after1.Nodes["code"].Output = "still using float64"
	after1.Nodes["gate"].Status = "running"
	if err := s.PutRun(after1); err != nil {
		t.Fatal(err)
	}
	if !e.evaluateApprovalFactoryGate(context.Background(), run.ID, wf, wf.Nodes[1]) {
		t.Fatal("expected handled on repeat failure")
	}
	after2, _ := s.RunState(run.ID)
	gate2 := after2.Nodes["gate"]
	if gate2.Status != "waiting_approval" || gate2.GateDecision == nil || gate2.GateDecision.EffectiveTier != domain.AutonomyAsk {
		t.Fatalf("expected early escalation to Ask waiting_approval on identical repeat failure, got status=%s decision=%+v", gate2.Status, gate2.GateDecision)
	}
}

func TestFactoryGateSensitivePathCodeOwnersZeroHoldoutAndMergeFailSafe(t *testing.T) {
	e, s := newFactoryGateTestEngine(t)

	// Case A: Zero holdouts + RequireHoldoutForShip=true -> routes to Show (never Ship).
	wf := domain.WorkflowDefinition{
		ID: "wf-safe", Name: "Delivery",
		Nodes: []domain.WorkflowNode{
			{ID: "code", Type: "script", Name: "Implement"},
			{ID: "gate", Type: "approval", Name: "Delivery Gate", RejectTo: "code"},
		},
		Edges: []domain.WorkflowEdge{{Source: "code", Target: "gate", When: "success"}},
	}
	runNoHo := domain.Run{
		ID: "run-no-ho", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "running",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-fg"},
		Artifacts:        []domain.Artifact{smallSafePatchArtifact()},
		Nodes: map[string]*domain.NodeRun{
			"code": {NodeID: "code", Status: "succeeded"},
			"gate": {NodeID: "gate", Status: "running"},
		},
	}
	if err := s.PutRun(runNoHo); err != nil {
		t.Fatal(err)
	}
	e.evaluateApprovalFactoryGate(context.Background(), runNoHo.ID, wf, wf.Nodes[1])
	gotNoHo, _ := s.RunState(runNoHo.ID)
	if gotNoHo.Nodes["gate"].Status != "waiting_approval" || gotNoHo.Nodes["gate"].GateDecision.EffectiveTier != domain.AutonomyShow {
		t.Fatalf("expected Show waiting_approval when 0 holdouts, got %+v", gotNoHo.Nodes["gate"])
	}

	// Case B: Sensitive path + .gitlab/CODEOWNERS -> routes to Ask with matched CODEOWNERS.
	if _, err := s.PutHoldoutScenario(domain.HoldoutScenario{
		ID: "ho-ok", ProjectID: "proj-fg", Title: "Smoke pass", CheckType: domain.HoldoutCheckAssertion,
		ExpectedContains: "ok", Blind: true, Enabled: true,
	}); err != nil {
		t.Fatal(err)
	}
	repoDir := filepath.Join(e.RunWorkspace("run-ask"), "repo")
	if err := os.MkdirAll(filepath.Join(repoDir, ".gitlab"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repoDir, ".gitlab", "CODEOWNERS"), []byte("internal/ledger/** @minh.tran @huy.vo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runAsk := domain.Run{
		ID: "run-ask", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "running",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-fg"},
		Artifacts: []domain.Artifact{{
			ID: "art-ledger", Name: "repository-patch", Content: "M  internal/ledger/rounding.go (+6 -2)\n",
		}},
		Nodes: map[string]*domain.NodeRun{
			"code": {NodeID: "code", Status: "succeeded", Output: "ok"},
			"gate": {NodeID: "gate", Status: "running"},
		},
	}
	if err := s.PutRun(runAsk); err != nil {
		t.Fatal(err)
	}
	e.evaluateApprovalFactoryGate(context.Background(), runAsk.ID, wf, wf.Nodes[1])
	gotAsk, _ := s.RunState(runAsk.ID)
	decAsk := gotAsk.Nodes["gate"].GateDecision
	if gotAsk.Nodes["gate"].Status != "waiting_approval" || decAsk.EffectiveTier != domain.AutonomyAsk || !slices.Equal(decAsk.CodeOwners, []string{"@huy.vo", "@minh.tran"}) {
		t.Fatalf("expected Ask with CODEOWNERS, got status=%s dec=%+v", gotAsk.Nodes["gate"].Status, decAsk)
	}

	// Case C: AutoMergeOnShip failure fails safe to human review instead of silently succeeding.
	pol := domain.DefaultFactoryPolicy("proj-fg")
	pol.AutoMergeOnShip = true
	_, _ = s.SaveFactoryPolicy(pol)
	e.AutoMergeShipMR = func(_ context.Context, _ domain.Run) (string, string, error) {
		return "", "", errors.New("405 merge conflict")
	}
	runFailMerge := domain.Run{
		ID: "run-fail-merge", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "running",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-fg"},
		Artifacts:        []domain.Artifact{smallSafePatchArtifact()},
		Nodes: map[string]*domain.NodeRun{
			"code": {NodeID: "code", Status: "succeeded", Output: "ok"},
			"gate": {NodeID: "gate", Status: "running"},
		},
	}
	if err := s.PutRun(runFailMerge); err != nil {
		t.Fatal(err)
	}
	e.evaluateApprovalFactoryGate(context.Background(), runFailMerge.ID, wf, wf.Nodes[1])
	gotFM, _ := s.RunState(runFailMerge.ID)
	if gotFM.Nodes["gate"].Status != "waiting_approval" || gotFM.Nodes["gate"].GateDecision.AutoMergeStatus != "failed" {
		t.Fatalf("expected fail-safe waiting_approval on auto-merge error, got %+v", gotFM.Nodes["gate"])
	}
}
