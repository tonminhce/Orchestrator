package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"agentflow/internal/domain"

	"gorm.io/gorm"
)

func attachUnfilteredIssuesCounter(t *testing.T, db *gorm.DB) (*atomic.Int64, *atomic.Int64) {
	t.Helper()
	var unfiltered atomic.Int64
	var fullPayload atomic.Int64
	cbName := "test:phase5_lf018:" + t.Name()
	if err := db.Callback().Query().After("gorm:query").Register(cbName, func(tx *gorm.DB) {
		if tx.Statement == nil || tx.Statement.Table != "issues" {
			return
		}
		sqlLower := strings.ToLower(tx.Statement.SQL.String())
		if !strings.Contains(sqlLower, "where") {
			unfiltered.Add(1)
		}
		if len(tx.Statement.Selects) == 0 {
			fullPayload.Add(1)
			return
		}
		for _, sel := range tx.Statement.Selects {
			trimmed := strings.TrimSpace(strings.ToLower(sel))
			if trimmed == "payload" || trimmed == "`payload`" || trimmed == "*" {
				fullPayload.Add(1)
			}
		}
	}); err != nil {
		t.Fatalf("register query callback: %v", err)
	}
	t.Cleanup(func() {
		_ = db.Callback().Query().Remove(cbName)
	})
	return &unfiltered, &fullPayload
}

func TestPhase5LF018RestrictedRunsAndTasksUseIssueProjectIDs(t *testing.T) {
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "true")
	f := cvBNewHTTPFixture(t)

	if err := f.s.PutUser(domain.User{
		ID:          202,
		LoginName:   "member-202",
		ChineseName: "Member 202",
	}); err != nil {
		t.Fatal(err)
	}
	member, ok := f.s.User(202)
	if !ok {
		t.Fatal("expected user 202")
	}
	if err := f.s.PutProject(domain.Project{
		ID:      "proj-visible",
		Name:    "Visible",
		OwnerID: f.user.ID,
		Members: []domain.ProjectMember{{UserID: member.ID, Role: "member"}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutProject(domain.Project{
		ID:      "proj-hidden",
		Name:    "Hidden",
		OwnerID: f.user.ID,
		Members: []domain.ProjectMember{{UserID: f.user.ID, Role: "owner"}},
	}); err != nil {
		t.Fatal(err)
	}

	if err := f.s.PutIssue(domain.Issue{ID: "iss-vis", ProjectID: "proj-visible", Number: 1, Title: "Visible issue", Status: "in_review", LatestTaskID: "task-vis"}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutIssue(domain.Issue{ID: "iss-hid", ProjectID: "proj-hidden", Number: 1, Title: "Hidden issue", Status: "in_review", LatestTaskID: "task-hid"}); err != nil {
		t.Fatal(err)
	}
	// Runs omit ExecutionContext.ProjectID so authorization must resolve ProjectID via IssueProjectIDs.
	for _, r := range []domain.Run{
		{ID: "run-vis", Status: "succeeded", ExecutionContext: domain.TelemetryContext{IssueID: "iss-vis"}, Nodes: map[string]*domain.NodeRun{}},
		{ID: "run-hid", Status: "succeeded", ExecutionContext: domain.TelemetryContext{IssueID: "iss-hid"}, Nodes: map[string]*domain.NodeRun{}},
	} {
		if err := f.s.PutRun(r); err != nil {
			t.Fatal(err)
		}
	}
	for _, task := range []domain.Task{
		{ID: "task-vis", IssueID: "iss-vis", RunID: "run-vis", Status: "completed"},
		{ID: "task-hid", IssueID: "iss-hid", RunID: "run-hid", Status: "completed"},
	} {
		if err := f.s.PutTask(task); err != nil {
			t.Fatal(err)
		}
	}

	unfiltered, fullPayload := attachUnfilteredIssuesCounter(t, f.s.DB)

	reqRuns := authedRequest(t, httptest.NewRequest(http.MethodGet, "/api/runs", nil), member)
	recRuns := httptest.NewRecorder()
	f.h.ServeHTTP(recRuns, reqRuns)
	if recRuns.Code != http.StatusOK {
		t.Fatalf("GET /api/runs status=%d body=%s", recRuns.Code, recRuns.Body.String())
	}
	var gotRuns []domain.Run
	if err := json.Unmarshal(recRuns.Body.Bytes(), &gotRuns); err != nil {
		t.Fatal(err)
	}
	if len(gotRuns) != 1 || gotRuns[0].ID != "run-vis" {
		t.Fatalf("restricted runs = %+v, want [run-vis]", gotRuns)
	}

	reqTasks := authedRequest(t, httptest.NewRequest(http.MethodGet, "/api/tasks", nil), member)
	recTasks := httptest.NewRecorder()
	f.h.ServeHTTP(recTasks, reqTasks)
	if recTasks.Code != http.StatusOK {
		t.Fatalf("GET /api/tasks status=%d body=%s", recTasks.Code, recTasks.Body.String())
	}
	var gotTasks []domain.Task
	if err := json.Unmarshal(recTasks.Body.Bytes(), &gotTasks); err != nil {
		t.Fatal(err)
	}
	if len(gotTasks) != 1 || gotTasks[0].ID != "task-vis" {
		t.Fatalf("restricted tasks = %+v, want [task-vis]", gotTasks)
	}

	if got := unfiltered.Load(); got != 0 {
		t.Fatalf("expected 0 unfiltered issues scans, got %d", got)
	}
	if got := fullPayload.Load(); got != 0 {
		t.Fatalf("expected 0 full-payload issues selects, got %d", got)
	}
}

func TestPhase5LF018WorkbenchIssueReferences(t *testing.T) {
	f := cvBNewHTTPFixture(t)
	if err := f.s.PutProject(domain.Project{ID: "proj-ref-a", Name: "Ref A", OwnerID: f.user.ID}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutProject(domain.Project{ID: "proj-ref-b", Name: "Ref B", OwnerID: f.user.ID}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutIssue(domain.Issue{ID: "iss-ref-a", ProjectID: "proj-ref-a", Number: 1, Title: "Alpha Feature", Status: "todo"}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutIssue(domain.Issue{ID: "iss-ref-b", ProjectID: "proj-ref-b", Number: 1, Title: "Beta Feature", Status: "todo"}); err != nil {
		t.Fatal(err)
	}

	_, fullPayload := attachUnfilteredIssuesCounter(t, f.s.DB)

	recScoped := cvBRequest(t, f, http.MethodGet, "/api/assistant/references?projectId=proj-ref-a&type=issue", nil, true)
	if recScoped.Code != http.StatusOK {
		t.Fatalf("scoped status=%d body=%s", recScoped.Code, recScoped.Body.String())
	}
	var scopedRefs []domain.AssistantReference
	if err := json.Unmarshal(recScoped.Body.Bytes(), &scopedRefs); err != nil {
		t.Fatal(err)
	}
	if len(scopedRefs) != 1 || scopedRefs[0].ID != "iss-ref-a" {
		t.Fatalf("scoped refs = %+v, want [iss-ref-a]", scopedRefs)
	}

	recAll := cvBRequest(t, f, http.MethodGet, "/api/assistant/references?scope=all&type=issue", nil, true)
	if recAll.Code != http.StatusOK {
		t.Fatalf("scope=all status=%d body=%s", recAll.Code, recAll.Body.String())
	}
	var allResp struct {
		Items []domain.AssistantReference `json:"items"`
	}
	if err := json.Unmarshal(recAll.Body.Bytes(), &allResp); err != nil {
		t.Fatal(err)
	}
	if len(allResp.Items) != 2 {
		t.Fatalf("scope=all refs = %+v, want 2 items", allResp.Items)
	}
	if got := fullPayload.Load(); got != 0 {
		t.Fatalf("expected 0 full-payload issues selects, got %d", got)
	}
}

func TestPhase5LF018HasOpenIssueUsingWorkflowAndClarificationStatus(t *testing.T) {
	f := cvBNewHTTPFixture(t)
	if err := f.s.PutProject(domain.Project{ID: "proj-wf-18", Name: "WF18"}); err != nil {
		t.Fatal(err)
	}
	const wfID = "wf-lf018-del"
	if err := f.s.PutWorkflow(domain.WorkflowDefinition{ID: wfID, Name: "Del Check", ProjectID: "proj-wf-18"}); err != nil {
		t.Fatal(err)
	}

	// Closed issue referencing workflowID both directly and via SOPBindings must NOT block deletion.
	if err := f.s.PutIssue(domain.Issue{
		ID:         "iss-closed-both",
		ProjectID:  "proj-wf-18",
		Number:     1,
		Title:      "Closed",
		Status:     "closed",
		WorkflowID: wfID,
		SOPBindings: []domain.IssueSOPBinding{
			{WorkflowID: wfID},
		},
		Clarification: domain.ClarificationAssessment{Status: domain.ClarificationReady},
	}); err != nil {
		t.Fatal(err)
	}
	if f.s.HasOpenIssueUsingWorkflow(wfID) {
		t.Fatal("closed issue should not report HasOpenIssueUsingWorkflow")
	}

	// Open issue referencing workflowID via SOPBindings only (empty WorkflowID) MUST block deletion.
	if err := f.s.PutIssue(domain.Issue{
		ID:        "iss-open-binding",
		ProjectID: "proj-wf-18",
		Number:    2,
		Title:     "Open binding",
		Status:    "todo",
		SOPBindings: []domain.IssueSOPBinding{
			{WorkflowID: wfID},
		},
		Clarification: domain.ClarificationAssessment{Status: domain.ClarificationAnalyzing},
	}); err != nil {
		t.Fatal(err)
	}
	if !f.s.HasOpenIssueUsingWorkflow(wfID) {
		t.Fatal("open issue with SOPBindings should report HasOpenIssueUsingWorkflow=true")
	}
	ch := &catalogHandlers{deps: &deps{repo: f.s}}
	reason, err := ch.workflowArchiveBlocker(wfID)
	if err != nil || reason == "" {
		t.Fatalf("workflowArchiveBlocker with SOPBinding open issue = (%q, %v), want non-empty blocker", reason, err)
	}

	// Close SOPBinding issue, add open direct WorkflowID issue -> still blocked.
	if _, err := f.s.PatchIssue("iss-open-binding", func(cur *domain.Issue) error {
		cur.Status = "closed"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutIssue(domain.Issue{
		ID:            "iss-open-direct",
		ProjectID:     "proj-wf-18",
		Number:        3,
		Title:         "Open direct",
		Status:        "in_progress",
		WorkflowID:    wfID,
		Clarification: domain.ClarificationAssessment{Status: domain.ClarificationNeedsUser},
	}); err != nil {
		t.Fatal(err)
	}
	if !f.s.HasOpenIssueUsingWorkflow(wfID) {
		t.Fatal("open issue with WorkflowID should report HasOpenIssueUsingWorkflow=true")
	}
	reason, err = ch.workflowArchiveBlocker(wfID)
	if err != nil || reason == "" {
		t.Fatalf("workflowArchiveBlocker with direct WorkflowID open issue = (%q, %v), want non-empty blocker", reason, err)
	}

	// Close direct issue -> archive blocker must clear and DELETE must succeed (204).
	if _, err := f.s.PatchIssue("iss-open-direct", func(cur *domain.Issue) error {
		cur.Status = "closed"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	reason, err = ch.workflowArchiveBlocker(wfID)
	if err != nil || reason != "" {
		t.Fatalf("workflowArchiveBlocker after closing all issues = (%q, %v), want empty", reason, err)
	}
	rec := cvBRequest(t, f, http.MethodDelete, "/api/workflows/"+wfID, nil, true)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE clean workflow status=%d body=%s", rec.Code, rec.Body.String())
	}

	analyzingIDs := f.s.IssueIDsByClarificationStatus(domain.ClarificationAnalyzing)
	if len(analyzingIDs) != 1 || analyzingIDs[0] != "iss-open-binding" {
		t.Fatalf("IssueIDsByClarificationStatus = %v, want [iss-open-binding]", analyzingIDs)
	}
}

func TestPhase5LF018ListIssuesSQLPushdownAndVisibility(t *testing.T) {
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "true")
	f := cvBNewHTTPFixture(t)

	if err := f.s.PutUser(domain.User{ID: 303, LoginName: "member-303", ChineseName: "Member 303"}); err != nil {
		t.Fatal(err)
	}
	member, ok := f.s.User(303)
	if !ok {
		t.Fatal("expected user 303")
	}
	if err := f.s.PutProject(domain.Project{
		ID:      "proj-list-vis",
		Name:    "List Vis",
		OwnerID: f.user.ID,
		Members: []domain.ProjectMember{{UserID: member.ID, Role: "member"}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutProject(domain.Project{
		ID:      "proj-list-hid",
		Name:    "List Hid",
		OwnerID: f.user.ID,
		Members: []domain.ProjectMember{{UserID: f.user.ID, Role: "owner"}},
	}); err != nil {
		t.Fatal(err)
	}

	for _, iss := range []domain.Issue{
		{ID: "iss-m1", ProjectID: "proj-list-vis", Number: 1, Title: "Login OAuth Fix", Status: "todo", Source: "local", AssigneeUserID: member.ID},
		{ID: "iss-m2", ProjectID: "proj-list-vis", Number: 2, Title: "Login Cache", Status: "in_progress", Source: "gongfeng", AssigneeUserID: f.user.ID},
		{ID: "iss-m3", ProjectID: "proj-list-vis", Number: 3, Title: "Closed item", Status: "closed", Source: "local", AssigneeUserID: member.ID},
		{ID: "iss-h1", ProjectID: "proj-list-hid", Number: 1, Title: "Login Secret", Status: "todo", Source: "local", AssigneeUserID: member.ID},
	} {
		if err := f.s.PutIssue(iss); err != nil {
			t.Fatal(err)
		}
	}

	unfiltered, _ := attachUnfilteredIssuesCounter(t, f.s.DB)

	req := authedRequest(t, httptest.NewRequest(http.MethodGet, "/api/issues?projectId=proj-list-vis&status=TODO,In_Progress&source=LOCAL&q=oauth&assignee=303", nil), member)
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/issues status=%d body=%s", rec.Code, rec.Body.String())
	}
	var got []issueDeletionView
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].ID != "iss-m1" {
		t.Fatalf("filtered issues = %+v, want [iss-m1]", got)
	}

	// Restricted member without projectId filter must only see proj-list-vis items (iss-m1..m3), never iss-h1.
	reqAll := authedRequest(t, httptest.NewRequest(http.MethodGet, "/api/issues", nil), member)
	recAll := httptest.NewRecorder()
	f.h.ServeHTTP(recAll, reqAll)
	if recAll.Code != http.StatusOK {
		t.Fatalf("GET /api/issues all status=%d body=%s", recAll.Code, recAll.Body.String())
	}
	var gotAll []issueDeletionView
	if err := json.Unmarshal(recAll.Body.Bytes(), &gotAll); err != nil {
		t.Fatal(err)
	}
	if len(gotAll) != 3 {
		t.Fatalf("restricted GET /api/issues len=%d, want 3 (no hidden project leak)", len(gotAll))
	}
	for _, item := range gotAll {
		if item.ProjectID == "proj-list-hid" {
			t.Fatalf("hidden project issue leaked: %+v", item)
		}
	}

	if cnt := unfiltered.Load(); cnt != 0 {
		t.Fatalf("expected 0 unfiltered issues scans in GET /api/issues, got %d", cnt)
	}
}
