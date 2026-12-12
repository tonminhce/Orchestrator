package httpapi

import (
	"agentflow/internal/domain"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestSpecKitConstitutionLifecycleHoldoutDispatchGuardAndReviewToRule(t *testing.T) {
	s, h := setupWebhookTestServer(t)

	// Seed a workflow and requirement in proj-gl.
	wf := domain.WorkflowDefinition{
		ID:               "wf-speckit-test",
		ProjectID:        "proj-gl",
		Name:             "Spec Kit Delivery LOOP",
		Version:          1,
		SandboxProfileID: "test-native",
		Nodes: []domain.WorkflowNode{
			{ID: "gate-1", Name: "Delivery Gate", Type: "approval", MaxAttempts: 1},
		},
	}
	if err := s.PutWorkflow(wf); err != nil {
		t.Fatal(err)
	}
	if err := s.PutIssue(domain.Issue{
		ID:             "iss-sk-1",
		ProjectID:      "proj-gl",
		Title:          "Idempotent webhook replay guard",
		Description:    "Deduplicate inbound GitLab webhook events using event UUID and return HTTP 200 idempotently.",
		Status:         "backlog",
		Priority:       "high",
		WorkflowID:     wf.ID,
		AssigneeUserID: 1,
	}); err != nil {
		t.Fatal(err)
	}

	// 1. Save Project Constitution with strict Spec-First dispatch guard enabled.
	constRec := doJSONReq(t, h, http.MethodPut, "/api/projects/proj-gl/constitution", map[string]any{
		"title":                        "NovaPay Engineering Constitution",
		"content":                      "# Constitution\n- Enforce strict idempotency on all webhook & payment mutations.\n- Never use float64 for currency amounts.\n- Preserve 1-to-1 domain Repo/Handler isolation.",
		"requireSignedSpecForDispatch": true,
	}, nil)
	if constRec.Code != http.StatusOK {
		t.Fatalf("save constitution failed: %d %s", constRec.Code, constRec.Body.String())
	}
	var constResp struct {
		Constitution domain.ProjectConstitution `json:"constitution"`
		Configured   bool                       `json:"configured"`
	}
	if err := json.Unmarshal(constRec.Body.Bytes(), &constResp); err != nil {
		t.Fatal(err)
	}
	if !constResp.Configured || !constResp.Constitution.RequireSignedSpecForDispatch || constResp.Constitution.Version != 1 {
		t.Fatalf("unexpected constitution response: %+v", constResp)
	}

	// 2. Dispatching before Spec Kit sign-off MUST be blocked with 409 Conflict!
	blockedRec := doJSONReq(t, h, http.MethodPost, "/api/issues/iss-sk-1/dispatch", map[string]any{}, nil)
	if blockedRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 when strict Spec-First guard is active, got %d: %s", blockedRec.Code, blockedRec.Body.String())
	}
	if !strings.Contains(blockedRec.Body.String(), "signed-off Spec Kit") {
		t.Fatalf("expected strict Spec-First message, got: %s", blockedRec.Body.String())
	}

	// 3. Auto-scaffold full GitHub Spec Kit (spec.md, clarifications, plan.md, tasks.md).
	genRec := doJSONReq(t, h, http.MethodPost, "/api/issues/iss-sk-1/spec-kit/generate", map[string]any{
		"phase":     "all",
		"overwrite": true,
	}, nil)
	if genRec.Code != http.StatusOK {
		t.Fatalf("generate spec kit failed: %d %s", genRec.Code, genRec.Body.String())
	}
	var skResp struct {
		SpecKit        domain.IssueSpecKit           `json:"specKit"`
		Candidates     []domain.SpecHoldoutCandidate `json:"candidates"`
		LockedHoldouts []domain.HoldoutScenario      `json:"lockedHoldouts"`
	}
	if err := json.Unmarshal(genRec.Body.Bytes(), &skResp); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(skResp.SpecKit.SpecMD, "Idempotent webhook replay guard") ||
		!strings.Contains(skResp.SpecKit.PlanMD, "Constitution Compliance") ||
		!strings.Contains(skResp.SpecKit.TasksMD, "T001") {
		t.Fatalf("generated spec kit missing expected sections: %+v", skResp.SpecKit)
	}
	if len(skResp.Candidates) < 2 {
		t.Fatalf("expected at least 2 Spec-to-Holdout candidates parsed from spec.md, got %d", len(skResp.Candidates))
	}

	// 4. Lock selected Spec-to-Holdout candidates as blind Holdout Scenarios.
	lockRec := doJSONReq(t, h, http.MethodPost, "/api/issues/iss-sk-1/spec-kit/spec-to-holdout", map[string]any{
		"keys": []string{skResp.Candidates[0].Key, skResp.Candidates[1].Key},
	}, nil)
	if lockRec.Code != http.StatusCreated {
		t.Fatalf("spec-to-holdout failed: %d %s", lockRec.Code, lockRec.Body.String())
	}
	var lockResp struct {
		Created        []domain.HoldoutScenario      `json:"created"`
		SpecKit        domain.IssueSpecKit           `json:"specKit"`
		Candidates     []domain.SpecHoldoutCandidate `json:"candidates"`
		LockedHoldouts []domain.HoldoutScenario      `json:"lockedHoldouts"`
	}
	if err := json.Unmarshal(lockRec.Body.Bytes(), &lockResp); err != nil {
		t.Fatal(err)
	}
	if len(lockResp.Created) != 2 || len(lockResp.SpecKit.LockedHoldoutIDs) != 2 {
		t.Fatalf("expected 2 locked holdouts, got created=%d ids=%v", len(lockResp.Created), lockResp.SpecKit.LockedHoldoutIDs)
	}
	if !lockResp.Created[0].Blind || lockResp.Created[0].Source != domain.HoldoutSourceSpec {
		t.Fatalf("locked holdout must be blind and source=spec: %+v", lockResp.Created[0])
	}

	// 5. Sign-off MUST fail with 409 while clarifications are unresolved.
	earlySignRec := doJSONReq(t, h, http.MethodPost, "/api/issues/iss-sk-1/spec-kit/sign-off", map[string]any{}, nil)
	if earlySignRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 when clarifications unresolved, got %d: %s", earlySignRec.Code, earlySignRec.Body.String())
	}

	// Resolve all clarifications via PUT /api/issues/iss-sk-1/spec-kit.
	resolvedClars := make([]domain.SpecClarificationItem, len(skResp.SpecKit.Clarifications))
	for i, cl := range skResp.SpecKit.Clarifications {
		cl.Resolved = true
		cl.Answer = "Agreed by Tech Lead"
		resolvedClars[i] = cl
	}
	saveRec := doJSONReq(t, h, http.MethodPut, "/api/issues/iss-sk-1/spec-kit", map[string]any{
		"phase":           domain.SpecKitPhaseTasks,
		"status":          domain.SpecKitStatusInReview,
		"autonomyMode":    domain.AutonomyShip,
		"diffBudgetFiles": 8,
		"diffBudgetLoc":   150,
		"specMd":          skResp.SpecKit.SpecMD,
		"clarifications":  resolvedClars,
		"planMd":          skResp.SpecKit.PlanMD,
		"tasksMd":         skResp.SpecKit.TasksMD,
	}, nil)
	if saveRec.Code != http.StatusOK {
		t.Fatalf("save spec kit failed: %d %s", saveRec.Code, saveRec.Body.String())
	}

	// 6. Sign off Spec Kit -> transitions to signed_off / implement and unblocks dispatch!
	signRec := doJSONReq(t, h, http.MethodPost, "/api/issues/iss-sk-1/spec-kit/sign-off", map[string]any{}, nil)
	if signRec.Code != http.StatusOK {
		t.Fatalf("sign-off failed: %d %s", signRec.Code, signRec.Body.String())
	}
	var signedResp struct {
		SpecKit domain.IssueSpecKit `json:"specKit"`
	}
	if err := json.Unmarshal(signRec.Body.Bytes(), &signedResp); err != nil {
		t.Fatal(err)
	}
	if signedResp.SpecKit.Status != domain.SpecKitStatusSignedOff || signedResp.SpecKit.Phase != domain.SpecKitPhaseImplement {
		t.Fatalf("expected signed_off/implement, got %+v", signedResp.SpecKit)
	}

	// 7. Dispatch now SUCCEEDS and injects Project Constitution + Spec Kit into run Input!
	dispRec := doJSONReq(t, h, http.MethodPost, "/api/issues/iss-sk-1/dispatch", map[string]any{}, nil)
	if dispRec.Code != http.StatusCreated {
		t.Fatalf("expected dispatch to succeed after Spec Kit sign-off, got %d: %s", dispRec.Code, dispRec.Body.String())
	}
	var task domain.Task
	if err := json.Unmarshal(dispRec.Body.Bytes(), &task); err != nil {
		t.Fatal(err)
	}
	run, ok := s.RunState(task.RunID)
	if !ok {
		t.Fatalf("expected run %s to exist", task.RunID)
	}
	if !strings.Contains(run.Input, "## Project Constitution") || !strings.Contains(run.Input, "## Spec Kit Contract") || !strings.Contains(run.Input, "### spec.md") {
		t.Fatalf("run input missing injected Constitution / Spec Kit context:\n%s", run.Input)
	}

	// 8. 1-click Review-to-Rule from the run -> creates Project Rule + Evolution Lab signal!
	ruleRec := doJSONReq(t, h, http.MethodPost, "/api/runs/"+run.ID+"/promote-rule", map[string]any{
		"name":    "Always check webhook event UUID idempotency",
		"content": "Every inbound GitLab webhook handler must check event UUID in the delivery log before triggering downstream jobs.",
	}, nil)
	if ruleRec.Code != http.StatusCreated {
		t.Fatalf("promote-rule failed: %d %s", ruleRec.Code, ruleRec.Body.String())
	}
	var ruleResp struct {
		Rule   domain.RuleDefinition `json:"rule"`
		Signal domain.EvoSignal      `json:"signal"`
	}
	if err := json.Unmarshal(ruleRec.Body.Bytes(), &ruleResp); err != nil {
		t.Fatal(err)
	}
	if ruleResp.Rule.ProjectID != "proj-gl" || !ruleResp.Rule.Global || len(ruleResp.Rule.WorkflowIDs) != 1 || ruleResp.Rule.WorkflowIDs[0] != wf.ID {
		t.Fatalf("unexpected promoted rule: %+v", ruleResp.Rule)
	}
	if _, found := s.Rule(ruleResp.Rule.ID); !found {
		t.Fatalf("promoted rule not persisted in catalog repo")
	}
	sigs := s.EvoSignals("proj-gl", time.Now().UTC().Add(-time.Hour))
	if len(sigs) == 0 || sigs[0].RunID != run.ID || sigs[0].Kind != "user_feedback" {
		t.Fatalf("expected Evolution Lab user_feedback signal recorded, got: %+v", sigs)
	}

	// 9. Mission Control snapshot includes live Spec Kit readiness summary!
	mcRec := doJSONReq(t, h, http.MethodGet, "/api/mission-control?projectId=proj-gl", nil, nil)
	if mcRec.Code != http.StatusOK {
		t.Fatalf("mission control failed: %d %s", mcRec.Code, mcRec.Body.String())
	}
	var mc domain.MissionControlSnapshot
	if err := json.Unmarshal(mcRec.Body.Bytes(), &mc); err != nil {
		t.Fatal(err)
	}
	if !mc.SpecKitSummary.ConstitutionConfigured || mc.SpecKitSummary.ConstitutionVersion != 1 ||
		!mc.SpecKitSummary.StrictGateEnabled || mc.SpecKitSummary.SignedOff != 1 || mc.SpecKitSummary.LockedHoldouts != 2 {
		t.Fatalf("unexpected Mission Control specKitSummary: %+v", mc.SpecKitSummary)
	}
}
