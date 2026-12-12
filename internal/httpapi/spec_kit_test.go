package httpapi

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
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

func TestSpecKitAIChatMultiTurnPartialUpdateSSEAndClear(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutProject(domain.Project{ID: "proj-ai", Name: "NovaPay AI"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveProjectConstitution(domain.ProjectConstitution{
		ProjectID: "proj-ai",
		Title:     "NovaPay Constitution",
		Content:   "# Constitution\n- Use integer minor units for VND & JPY; never float64.",
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutRule(domain.RuleDefinition{
		ID:        "rule-decimal",
		ProjectID: "proj-ai",
		Name:      "Decimal Math Guard",
		Content:   "Always enforce exact decimal rounding with zero float64 conversions.",
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutIssue(domain.Issue{
		ID:          "iss-ai-1",
		ProjectID:   "proj-ai",
		Title:       "Zero-decimal checkout rounding for JPY & VND",
		Description: "Round JPY and VND totals to exact integer minor units.",
	}); err != nil {
		t.Fatal(err)
	}

	var capturedPrompts []string
	turn := 0
	skh := &specKitHandlers{
		deps: &deps{repo: s},
		aiRunner: func(_ context.Context, req specKitAIRequest, onProgress func(event, text string)) (string, string, error) {
			capturedPrompts = append(capturedPrompts, req.Prompt)
			turn++
			onProgress("status", "Drafting with Gemini 4 Hydrogen…")
			if turn == 1 {
				return "```json\n" + `{
  "reply": "Đã sinh đầy đủ spec.md, 2 câu hỏi clarify, plan.md và tasks.md bám sát Constitution.",
  "targetPhase": "all",
  "specMd": "# Feature Specification: Zero-decimal checkout rounding\n\n## User Scenarios & Testing\n### Story 1 — JPY/VND Integer Rounding (P1)\n- **Given** a checkout cart in VND or JPY **When** totals are calculated **Then** the amount is stored as exact integer minor units with zero float64 drift.\n- **Given** a negative or NaN amount **When** validation runs **Then** HTTP 400 is returned cleanly.\n",
  "clarifications": [{"id":"clar-1","question":"Should half-up or banker rounding apply to FX conversion?","answer":"Half-up to integer minor unit.","resolved":false}],
  "planMd": "# Technical Implementation Plan\n## 1. Constitution Compliance Check\n- [x] Integer minor units enforced; zero float64.\n",
  "tasksMd": "# Execution Tasks\n- [ ] T001 Add integer minor-unit rounding helper\n- [ ] T002 Add unit tests for JPY and VND\n",
  "autonomyMode": "ship",
  "diffBudgetFiles": 4,
  "diffBudgetLoc": 120
}` + "\n```", "agy:gemini-4-hydrogen-high", nil
			}
			onProgress("delta", "Updating plan.md…")
			return `{
  "reply": "Đã cập nhật riêng plan.md bổ sung kiểm tra idempotency key mà giữ nguyên spec.md và tasks.md.",
  "targetPhase": "plan",
  "planMd": "# Technical Implementation Plan (v2)\n## 1. Constitution Compliance Check\n- [x] Integer minor units enforced.\n- [x] Idempotency key checked before ledger write.\n"
}`, "agy:gemini-4-hydrogen-high", nil
		},
	}

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/api/issues/:id/spec-kit/chat", skh.chat)
	r.DELETE("/api/issues/:id/spec-kit/chat", skh.clearChat)

	// Turn 1: JSON full Spec Kit generation.
	rec1 := doJSONReq(t, r, http.MethodPost, "/api/issues/iss-ai-1/spec-kit/chat", map[string]any{
		"message": "Sinh trọn bộ Spec Kit cho JPY & VND theo Constitution",
		"phase":   "all",
		"model":   "agy:gemini-4-hydrogen-high",
	}, nil)
	if rec1.Code != http.StatusOK {
		t.Fatalf("turn 1 failed: %d %s", rec1.Code, rec1.Body.String())
	}
	var resp1 struct {
		SpecKit       domain.IssueSpecKit           `json:"specKit"`
		Candidates    []domain.SpecHoldoutCandidate `json:"candidates"`
		AppliedFields []string                      `json:"appliedFields"`
		Model         string                        `json:"model"`
	}
	if err := json.Unmarshal(rec1.Body.Bytes(), &resp1); err != nil {
		t.Fatal(err)
	}
	if resp1.Model != "agy:gemini-4-hydrogen-high" || len(resp1.AppliedFields) != 4 {
		t.Fatalf("unexpected turn 1 meta: model=%s applied=%v", resp1.Model, resp1.AppliedFields)
	}
	if resp1.SpecKit.AutonomyMode != domain.AutonomyShip || resp1.SpecKit.DiffBudgetFiles != 4 || resp1.SpecKit.DiffBudgetLOC != 120 {
		t.Fatalf("expected AI contract updates applied: %+v", resp1.SpecKit)
	}
	if len(resp1.Candidates) < 2 {
		t.Fatalf("expected >=2 Spec-to-Holdout candidates extracted from AI spec.md, got %d", len(resp1.Candidates))
	}
	if !strings.Contains(capturedPrompts[0], "NovaPay Constitution") || !strings.Contains(capturedPrompts[0], "Decimal Math Guard") {
		t.Fatalf("AI prompt must inject Project Constitution and Project Rules")
	}

	// Turn 2: SSE streaming partial update of plan.md only (spec.md & tasks.md must remain intact!).
	bodyBytes, _ := json.Marshal(map[string]any{
		"message": "Cập nhật plan.md thêm kiểm tra idempotency key",
		"phase":   "plan",
		"stream":  true,
		"model":   "agy:gemini-4-hydrogen-high",
	})
	req2 := httptest.NewRequest(http.MethodPost, "/api/issues/iss-ai-1/spec-kit/chat", bytes.NewReader(bodyBytes))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("Accept", "text/event-stream")
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("turn 2 SSE failed: %d %s", rec2.Code, rec2.Body.String())
	}
	sseText := rec2.Body.String()
	if !strings.Contains(sseText, "event: status") || !strings.Contains(sseText, "event: delta") || !strings.Contains(sseText, "event: result") {
		t.Fatalf("expected SSE status/delta/result frames, got:\n%s", sseText)
	}
	saved, ok := s.IssueSpecKit("iss-ai-1")
	if !ok {
		t.Fatal("spec kit not saved")
	}
	if !strings.Contains(saved.PlanMD, "Idempotency key checked") {
		t.Fatalf("plan.md not updated on turn 2: %s", saved.PlanMD)
	}
	if !strings.Contains(saved.SpecMD, "Zero-decimal checkout rounding") || !strings.Contains(saved.TasksMD, "T001") {
		t.Fatalf("partial plan update must preserve existing spec.md and tasks.md")
	}
	if len(saved.ChatHistory) != 4 {
		t.Fatalf("expected 4 persisted chat messages after 2 turns, got %d", len(saved.ChatHistory))
	}

	// Turn 3: Clear chat preserves Spec Kit artifacts while emptying chatHistory.
	delRec := doJSONReq(t, r, http.MethodDelete, "/api/issues/iss-ai-1/spec-kit/chat", nil, nil)
	if delRec.Code != http.StatusOK {
		t.Fatalf("clear chat failed: %d %s", delRec.Code, delRec.Body.String())
	}
	afterClear, _ := s.IssueSpecKit("iss-ai-1")
	if len(afterClear.ChatHistory) != 0 || !strings.Contains(afterClear.PlanMD, "Idempotency key") {
		t.Fatalf("clear chat should empty transcript while keeping plan.md intact: history=%d", len(afterClear.ChatHistory))
	}
}
