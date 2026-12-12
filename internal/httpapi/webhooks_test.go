package httpapi

import (
	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

func setupWebhookTestServer(t *testing.T) (*repo.Store, http.Handler) {
	t.Helper()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	e := engine.New(s, runtime.NewManager(filepath.Join(t.TempDir(), "workspaces")))
	h := New(s, e, nil, "", "")
	if err := s.PutProject(domain.Project{ID: "proj-gl", Key: "GL", Name: "GitLab Demo", WorkflowID: "wf-demo"}); err != nil {
		t.Fatal(err)
	}
	return s, h
}

func doJSONReq(t *testing.T, h http.Handler, method, path string, body any, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestGitLabWebhooksAuthDedupAndIssueIntake(t *testing.T) {
	s, h := setupWebhookTestServer(t)

	// 1. Save webhook config for project.
	rec := doJSONReq(t, h, http.MethodPut, "/api/projects/proj-gl/webhooks/gitlab", map[string]any{
		"enabled":                  true,
		"secretToken":              "gl-secret-123",
		"autoReworkOnMention":      true,
		"autoRepairOnPipelineFail": true,
		"maxPipelineRepairs":       2,
		"autoIntakeLabel":          "ai-factory",
		"autonomyMode":             "show",
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("save webhook config: %d %s", rec.Code, rec.Body.String())
	}
	var cfgResp struct {
		Config domain.GitLabWebhookConfig `json:"config"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &cfgResp)
	if !cfgResp.Config.Enabled || !cfgResp.Config.SecretConfigured || cfgResp.Config.AutonomyMode != "show" {
		t.Fatalf("unexpected saved config: %+v", cfgResp.Config)
	}

	// 2. Reject invalid token with 401.
	bad := doJSONReq(t, h, http.MethodPost, "/api/webhooks/gitlab/proj-gl", map[string]any{"object_kind": "issue"}, map[string]string{
		"X-Gitlab-Token": "wrong-token",
	})
	if bad.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong token, got %d", bad.Code)
	}

	// 3. Issue Hook with `ai-factory` label creates an Orqestra Requirement.
	issuePayload := map[string]any{
		"object_kind": "issue",
		"object_attributes": map[string]any{
			"id":          9001,
			"iid":         42,
			"title":       "Add idempotency key to checkout API",
			"description": "Reject duplicate POST /v1/checkout calls within 24h.",
			"action":      "open",
			"state":       "opened",
			"url":         "https://gitlab.company.local/novapay/checkout/-/issues/42",
		},
		"labels": []map[string]any{{"title": "ai-factory"}, {"title": "backend"}},
	}
	headers := map[string]string{
		"X-Gitlab-Token":      "gl-secret-123",
		"X-Gitlab-Event":      "Issue Hook",
		"X-Gitlab-Event-UUID": "uuid-issue-open-1",
	}
	okRec := doJSONReq(t, h, http.MethodPost, "/api/webhooks/gitlab/proj-gl", issuePayload, headers)
	if okRec.Code != http.StatusOK {
		t.Fatalf("issue hook failed: %d %s", okRec.Code, okRec.Body.String())
	}
	var res map[string]any
	_ = json.Unmarshal(okRec.Body.Bytes(), &res)
	if res["action"] != "issue_created" || res["issueId"] == "" {
		t.Fatalf("expected issue_created, got %+v", res)
	}
	issues := s.IssuesByProject("proj-gl")
	if len(issues) != 1 || issues[0].Source != "gitlab" || issues[0].Title != "Add idempotency key to checkout API" {
		t.Fatalf("unexpected imported issues: %+v", issues)
	}

	// 4. Duplicate X-Gitlab-Event-UUID is idempotently deduplicated.
	dupRec := doJSONReq(t, h, http.MethodPost, "/api/webhooks/gitlab/proj-gl", issuePayload, headers)
	if dupRec.Code != http.StatusOK {
		t.Fatalf("duplicate hook failed: %d", dupRec.Code)
	}
	var dupRes map[string]any
	_ = json.Unmarshal(dupRec.Body.Bytes(), &dupRes)
	if dupRes["status"] != "duplicate" {
		t.Fatalf("expected duplicate status, got %+v", dupRes)
	}
	if len(s.IssuesByProject("proj-gl")) != 1 {
		t.Fatalf("duplicate created extra issue")
	}
}

func TestGitLabWebhooksMRNoteReworkAndPipelineRepair(t *testing.T) {
	s, h := setupWebhookTestServer(t)
	_, err := s.SaveGitLabWebhookConfig(domain.GitLabWebhookConfig{
		ProjectID:                "proj-gl",
		Enabled:                  true,
		AutoReworkOnMention:      true,
		AutoRepairOnPipelineFail: true,
		MaxPipelineRepairs:       1,
		AutoIntakeLabel:          "ai-factory",
		AutonomyMode:             "show",
	}, "gl-secret-mr", false)
	if err != nil {
		t.Fatal(err)
	}

	mrURL := "https://gitlab.company.local/novapay/checkout/-/merge_requests/88"
	issue := domain.Issue{
		ID:            "iss-mr-88",
		ProjectID:     "proj-gl",
		Title:         "Refund rounding fix",
		Status:        "in_review",
		DeliveryMRURL: mrURL,
		CreatedAt:     time.Now().UTC(),
		UpdatedAt:     time.Now().UTC(),
	}
	if err := s.PutIssue(issue); err != nil {
		t.Fatal(err)
	}
	wf := domain.WorkflowDefinition{
		ID:   "wf-gl",
		Name: "GitLab Delivery",
		Nodes: []domain.WorkflowNode{
			{ID: "code", Type: "script", Name: "Implement", ScriptLanguage: "shell", Script: "echo ok"},
			{ID: "gate", Type: "approval", Name: "Human Gate", RejectTo: "code"},
		},
		Edges: []domain.WorkflowEdge{
			{Source: "code", Target: "gate", When: "success"},
		},
	}
	run := domain.Run{
		ID:               "run-mr-88",
		WorkflowID:       wf.ID,
		WorkflowSnapshot: wf,
		Status:           "waiting",
		Repository:       domain.RepositoryContext{WorkBranch: "feat/refund-rounding"},
		ExecutionContext: domain.TelemetryContext{ProjectID: "proj-gl", IssueID: issue.ID},
		Nodes: map[string]*domain.NodeRun{
			"code": {NodeID: "code", Status: "succeeded", Attempt: 1},
			"gate": {NodeID: "gate", Status: "waiting_approval", Attempt: 1},
		},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}

	// Note Hook mentioning @orqestra fix on a diff line bounces waiting run back to "code" & records issue comment.
	notePayload := map[string]any{
		"object_kind": "note",
		"user":        map[string]any{"username": "minh.tran", "name": "Minh Tran"},
		"object_attributes": map[string]any{
			"note":          "@orqestra fix use integer minor units for JPY",
			"noteable_type": "MergeRequest",
			"system":        false,
			"position":      map[string]any{"new_path": "internal/ledger/rounding.go", "new_line": 42},
		},
		"merge_request": map[string]any{
			"iid":           88,
			"url":           mrURL,
			"source_branch": "feat/refund-rounding",
		},
	}
	rec := doJSONReq(t, h, http.MethodPost, "/api/webhooks/gitlab/proj-gl", notePayload, map[string]string{
		"X-Gitlab-Token":      "gl-secret-mr",
		"X-Gitlab-Event":      "Note Hook",
		"X-Gitlab-Event-UUID": "uuid-note-1",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("note hook failed: %d %s", rec.Code, rec.Body.String())
	}
	var noteRes map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &noteRes)
	if noteRes["action"] != "mr_rework" || noteRes["runId"] != "run-mr-88" {
		t.Fatalf("expected mr_rework on run-mr-88, got %+v", noteRes)
	}
	comments := s.Comments(issue.ID)
	if len(comments) != 1 || comments[0].AuthorType != "gitlab" {
		t.Fatalf("expected gitlab comment recorded on issue, got %+v", comments)
	}

	// Put run back into waiting to test Pipeline Hook failed repair + budget guard (max=1).
	cur, _ := s.RunState("run-mr-88")
	cur.Status = "waiting"
	cur.Nodes["gate"] = &domain.NodeRun{NodeID: "gate", Status: "waiting_approval", Attempt: 2}
	if err := s.PutRun(cur); err != nil {
		t.Fatal(err)
	}
	pipePayload := map[string]any{
		"object_kind": "pipeline",
		"object_attributes": map[string]any{
			"id":     5001,
			"status": "failed",
			"ref":    "feat/refund-rounding",
		},
		"builds": []map[string]any{{"name": "go-test", "stage": "test", "status": "failed"}},
	}
	pRec := doJSONReq(t, h, http.MethodPost, "/api/webhooks/gitlab/proj-gl", pipePayload, map[string]string{
		"X-Gitlab-Token":      "gl-secret-mr",
		"X-Gitlab-Event":      "Pipeline Hook",
		"X-Gitlab-Event-UUID": "uuid-pipe-1",
	})
	if pRec.Code != http.StatusOK {
		t.Fatalf("pipeline hook failed: %d %s", pRec.Code, pRec.Body.String())
	}
	var pRes map[string]any
	_ = json.Unmarshal(pRec.Body.Bytes(), &pRes)
	if pRes["action"] != "pipeline_repair" {
		t.Fatalf("expected pipeline_repair, got %+v", pRes)
	}
	// Second pipeline failure must stop at repair_limit_reached (max=1).
	pRec2 := doJSONReq(t, h, http.MethodPost, "/api/webhooks/gitlab/proj-gl", pipePayload, map[string]string{
		"X-Gitlab-Token":      "gl-secret-mr",
		"X-Gitlab-Event":      "Pipeline Hook",
		"X-Gitlab-Event-UUID": "uuid-pipe-2",
	})
	var pRes2 map[string]any
	_ = json.Unmarshal(pRec2.Body.Bytes(), &pRes2)
	if pRes2["action"] != "repair_limit_reached" {
		t.Fatalf("expected repair_limit_reached, got %+v", pRes2)
	}
}
