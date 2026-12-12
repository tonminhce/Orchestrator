package httpapi

import (
	"agentflow/internal/domain"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestRefineryMergeQueueProcessSpecConflictAndMissionControl(t *testing.T) {
	s, h := setupWebhookTestServer(t)

	// Seed two requirements so Spec-Aware Conflict Resolution can reference both specs.
	if err := s.PutIssue(domain.Issue{
		ID:          "iss-mq-1",
		ProjectID:   "proj-gl",
		Title:       "Zero-decimal rounding for JPY checkout",
		Description: "JPY amounts must always round to integer minor units using exact decimal math.",
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutIssue(domain.Issue{
		ID:          "iss-mq-2",
		ProjectID:   "proj-gl",
		Title:       "Multi-currency fee breakdown on receipt",
		Description: "Preserve exact FX fee calculation while displaying itemized currency totals.",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutHoldoutScenario(domain.HoldoutScenario{
		ID:               "ho-mq-1",
		ProjectID:        "proj-gl",
		Title:            "No float64 in rounding",
		CheckType:        domain.HoldoutCheckAssertion,
		ExpectedContains: "decimal\n!float64",
		Enabled:          true,
		Blind:            true,
	}); err != nil {
		t.Fatal(err)
	}

	// 1. Save Refinery Merge Queue config.
	cfgRec := doJSONReq(t, h, http.MethodPut, "/api/projects/proj-gl/merge-queue/config", map[string]any{
		"enabled":                  true,
		"mode":                     domain.MergeQueueModeOrqestra,
		"targetBranch":             "main",
		"autoEnqueueOnShip":        true,
		"requireHoldoutGreen":      true,
		"requireCiGreen":           true,
		"specAwareConflictResolve": true,
		"maxConflictRetries":       2,
		"speculativeBatchSize":     2,
		"notifyTelegram":           false,
	}, nil)
	if cfgRec.Code != http.StatusOK {
		t.Fatalf("save merge queue config failed: %d %s", cfgRec.Code, cfgRec.Body.String())
	}

	// 2. Enqueue MR #1 (with green CI) and process -> passes Holdouts & merges cleanly!
	enq1 := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/merge-queue/items", map[string]any{
		"mrUrl":        "https://gitlab.corp.local/novapay/checkout/-/merge_requests/301",
		"issueId":      "iss-mq-1",
		"sourceBranch": "feat/jpy-rounding",
		"autonomyTier": domain.AutonomyShip,
		"ciStatus":     domain.MergeQueueCIPassed,
	}, nil)
	if enq1.Code != http.StatusCreated {
		t.Fatalf("enqueue MR 1 failed: %d %s", enq1.Code, enq1.Body.String())
	}
	proc1 := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/merge-queue/process", nil, nil)
	if proc1.Code != http.StatusOK {
		t.Fatalf("process MR 1 failed: %d %s", proc1.Code, proc1.Body.String())
	}
	var proc1Resp struct {
		Action string                `json:"action"`
		Item   domain.MergeQueueItem `json:"item"`
	}
	_ = json.Unmarshal(proc1.Body.Bytes(), &proc1Resp)
	if proc1Resp.Action != "merged" || proc1Resp.Item.Status != domain.MergeQueueStatusMerged || proc1Resp.Item.HoldoutStatus != domain.MergeQueueHoldoutPassed {
		t.Fatalf("expected MR 1 merged with holdouts passed, got %+v", proc1Resp)
	}

	// 3. Enqueue MR #2 with conflict files -> process detects conflict & builds dual-spec context!
	enq2 := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/merge-queue/items", map[string]any{
		"mrUrl":         "https://gitlab.corp.local/novapay/checkout/-/merge_requests/302",
		"issueId":       "iss-mq-2",
		"sourceBranch":  "feat/fx-receipt",
		"autonomyTier":  domain.AutonomyShow,
		"ciStatus":      domain.MergeQueueCIPassed,
		"conflictFiles": []string{"internal/fx/rounding.go", "internal/receipt/format.go"},
	}, nil)
	if enq2.Code != http.StatusCreated {
		t.Fatalf("enqueue MR 2 failed: %d %s", enq2.Code, enq2.Body.String())
	}
	var enq2Resp struct {
		Item domain.MergeQueueItem `json:"item"`
	}
	_ = json.Unmarshal(enq2.Body.Bytes(), &enq2Resp)

	proc2 := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/merge-queue/process", nil, nil)
	if proc2.Code != http.StatusOK {
		t.Fatalf("process MR 2 failed: %d %s", proc2.Code, proc2.Body.String())
	}
	var proc2Resp struct {
		Action string                `json:"action"`
		Item   domain.MergeQueueItem `json:"item"`
	}
	_ = json.Unmarshal(proc2.Body.Bytes(), &proc2Resp)
	if proc2Resp.Action != "conflict_detected" || proc2Resp.Item.Status != domain.MergeQueueStatusConflict {
		t.Fatalf("expected conflict_detected, got %+v", proc2Resp)
	}
	// Dual-spec context must reference BOTH incoming MR #2 spec AND recently landed MR #1 spec!
	if !strings.Contains(proc2Resp.Item.SpecContext, "Multi-currency fee breakdown on receipt") ||
		!strings.Contains(proc2Resp.Item.SpecContext, "Zero-decimal rounding for JPY checkout") ||
		!strings.Contains(proc2Resp.Item.SpecContext, "internal/fx/rounding.go") {
		t.Fatalf("expected dual-spec conflict context, got:\n%s", proc2Resp.Item.SpecContext)
	}

	// 4. Trigger Spec-Aware Conflict Resolution -> transitions to resolving with attempt=1.
	resRec := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/merge-queue/items/"+enq2Resp.Item.ID+"/resolve-conflict", nil, nil)
	if resRec.Code != http.StatusOK {
		t.Fatalf("resolve conflict failed: %d %s", resRec.Code, resRec.Body.String())
	}
	var resResp struct {
		Item domain.MergeQueueItem `json:"item"`
	}
	_ = json.Unmarshal(resRec.Body.Bytes(), &resResp)
	if resResp.Item.Status != domain.MergeQueueStatusResolving || resResp.Item.ConflictAttempts != 1 {
		t.Fatalf("unexpected resolved state: %+v", resResp.Item)
	}

	// 5. Verify Mission Control exposes live Refinery Merge Queue summary & items.
	mcRec := doJSONReq(t, h, http.MethodGet, "/api/mission-control?projectId=proj-gl", nil, nil)
	if mcRec.Code != http.StatusOK {
		t.Fatalf("mission control failed: %d %s", mcRec.Code, mcRec.Body.String())
	}
	var snap domain.MissionControlSnapshot
	_ = json.Unmarshal(mcRec.Body.Bytes(), &snap)
	if !snap.MergeQueueSummary.Enabled || snap.MergeQueueSummary.Merged24h != 1 || snap.MergeQueueSummary.Resolving != 1 || len(snap.MergeQueueItems) != 2 {
		t.Fatalf("unexpected Mission Control merge queue data: summary=%+v items=%d", snap.MergeQueueSummary, len(snap.MergeQueueItems))
	}

	// 6. Retry item 2 -> resets back to queued cleanly.
	retryRec := doJSONReq(t, h, http.MethodPost, "/api/projects/proj-gl/merge-queue/items/"+enq2Resp.Item.ID+"/retry", nil, nil)
	if retryRec.Code != http.StatusOK {
		t.Fatalf("retry failed: %d %s", retryRec.Code, retryRec.Body.String())
	}
}
