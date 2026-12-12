package httpapi

import (
	"agentflow/internal/domain"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHoldoutSuiteCRUDPromoteAndBlindEvaluation(t *testing.T) {
	s, h := setupWebhookTestServer(t)

	// Start a mock app server representing a live preview / built service.
	appSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/quote/jpy" {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"currency":"JPY","total":1500,"minorUnits":0}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer appSrv.Close()

	// 1. Create an HTTP holdout scenario (Spec-to-Holdout).
	createRec := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/holdouts", map[string]any{
		"title":            "JPY zero-decimal checkout quote",
		"description":      "Verify JPY totals never emit fractional decimals",
		"source":           "spec",
		"checkType":        "http",
		"targetUrl":        appSrv.URL + "/v1/quote/jpy",
		"httpMethod":       "GET",
		"expectedStatus":   200,
		"expectedContains": `"total":1500` + "\n" + `!1500.00`,
		"blind":            true,
		"enabled":          true,
		"autonomyTier":     "ask",
	}, nil)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("create holdout failed: %d %s", createRec.Code, createRec.Body.String())
	}

	// 2. Promote a Review-to-Holdout scenario directly from a run!
	run := domain.Run{
		ID:               "run-ho-1",
		WorkflowID:       "wf-demo",
		Status:           "waiting",
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-gl"},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}
	promRec := doJSONReq(t, h, http.MethodPost, "/api/runs/run-ho-1/promote-holdout", map[string]any{
		"title":            "No float64 in ledger code",
		"description":      "Captured during MR review",
		"checkType":        "assertion",
		"expectedContains": "decimal.Decimal\n!float64",
	}, nil)
	if promRec.Code != http.StatusCreated {
		t.Fatalf("promote holdout failed: %d %s", promRec.Code, promRec.Body.String())
	}
	var promoted domain.HoldoutScenario
	_ = json.Unmarshal(promRec.Body.Bytes(), &promoted)
	if promoted.Source != domain.HoldoutSourceReview || promoted.SourceRef != "run-ho-1" || !promoted.Blind {
		t.Fatalf("unexpected promoted holdout: %+v", promoted)
	}

	// 3. Evaluate in BlindView against code containing forbidden float64 -> fails with masked blind diagnostic!
	evalFail := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/holdouts/evaluate", map[string]any{
		"runId":      "run-ho-1",
		"targetText": "func calc() float64 { return 1.5 }",
		"blindView":  true,
	}, nil)
	if evalFail.Code != http.StatusOK {
		t.Fatalf("evaluate holdouts failed: %d %s", evalFail.Code, evalFail.Body.String())
	}
	var evFail domain.HoldoutEvaluation
	_ = json.Unmarshal(evalFail.Body.Bytes(), &evFail)
	if evFail.Status != "failed" || evFail.Passed != 1 || evFail.Failed != 1 {
		t.Fatalf("expected 1 pass / 1 fail, got %+v", evFail)
	}
	for _, r := range evFail.Results {
		if !r.Passed && (strings.Contains(r.Diagnostic, "decimal.Decimal") || strings.Contains(r.Diagnostic, "forbidden pattern")) {
			t.Fatalf("blind diagnostic leaked raw assertion rule to Coder agent: %q", r.Diagnostic)
		}
	}

	// 4. Evaluate against fixed output -> 2/2 PASS!
	evalPass := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/holdouts/evaluate", map[string]any{
		"runId":      "run-ho-1",
		"targetText": "var amount decimal.Decimal = decimal.NewFromInt(1500)",
	}, nil)
	var evPass domain.HoldoutEvaluation
	_ = json.Unmarshal(evalPass.Body.Bytes(), &evPass)
	if evPass.Status != "passed" || evPass.Passed != 2 || evPass.Failed != 0 {
		t.Fatalf("expected 2/2 passed, got %+v", evPass)
	}

	// 5. Verify list returns scenarios + both persisted evaluations.
	listRec := doJSONReq(t, h, http.MethodGet, "/api/projects/proj-gl/holdouts", nil, nil)
	if listRec.Code != http.StatusOK {
		t.Fatalf("list holdouts failed: %d", listRec.Code)
	}
	var listResp struct {
		Scenarios   []domain.HoldoutScenario   `json:"scenarios"`
		Evaluations []domain.HoldoutEvaluation `json:"evaluations"`
	}
	_ = json.Unmarshal(listRec.Body.Bytes(), &listResp)
	if len(listResp.Scenarios) != 2 || len(listResp.Evaluations) != 2 {
		t.Fatalf("expected 2 scenarios and 2 evaluations, got %d / %d", len(listResp.Scenarios), len(listResp.Evaluations))
	}

	// 6. Verify Factory Policy GET/PUT round-trip and run evaluations API.
	polSave := doJSONReq(t, h, http.MethodPut, "/api/projects/proj-gl/factory-policy", map[string]any{
		"enabled":                        true,
		"maxAutonomyMode":                "ship",
		"shipMaxFiles":                   4,
		"shipMaxLoc":                     120,
		"showMaxFiles":                   15,
		"showMaxLoc":                     500,
		"askPathPatterns":                []string{"migrations/**", "**/ledger/**"},
		"requireHoldoutForShip":          true,
		"requireZeroDeletedTestsForShip": true,
		"maxHoldoutReworks":              2,
		"autoMergeOnShip":                true,
	}, nil)
	if polSave.Code != http.StatusOK {
		t.Fatalf("save factory policy failed: %d %s", polSave.Code, polSave.Body.String())
	}
	polGet := doJSONReq(t, h, http.MethodGet, "/api/projects/proj-gl/factory-policy", nil, nil)
	var polResp struct {
		Policy domain.FactoryPolicy `json:"policy"`
	}
	_ = json.Unmarshal(polGet.Body.Bytes(), &polResp)
	if polResp.Policy.ShipMaxLOC != 120 || !polResp.Policy.AutoMergeOnShip || len(polResp.Policy.AskPathPatterns) != 2 {
		t.Fatalf("unexpected factory policy: %+v", polResp.Policy)
	}
	runEvalRec := doJSONReq(t, h, http.MethodGet, "/api/runs/run-ho-1/holdout-evaluations", nil, nil)
	if runEvalRec.Code != http.StatusOK {
		t.Fatalf("run holdout evaluations failed: %d %s", runEvalRec.Code, runEvalRec.Body.String())
	}
	var runEvalResp struct {
		Evaluations []domain.HoldoutEvaluation `json:"evaluations"`
	}
	_ = json.Unmarshal(runEvalRec.Body.Bytes(), &runEvalResp)
	if len(runEvalResp.Evaluations) != 2 {
		t.Fatalf("expected 2 run evaluations, got %d", len(runEvalResp.Evaluations))
	}
}
