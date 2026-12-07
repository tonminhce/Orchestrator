package repo

import (
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"

	"gorm.io/gorm"
)

func TestPhase5LF016TasksByIssueAndRunID(t *testing.T) {
	t.Parallel()
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)

	if got := st.TasksByIssueID("  "); got != nil {
		t.Fatalf("expected nil for empty issueID, got %+v", got)
	}
	if got := st.TasksByRunID("  "); got != nil {
		t.Fatalf("expected nil for empty runID, got %+v", got)
	}
	if got := st.TasksByIssueID("missing-issue"); got != nil {
		t.Fatalf("expected nil for missing issueID, got %+v", got)
	}
	if got := st.TasksByRunID("missing-run"); got != nil {
		t.Fatalf("expected nil for missing runID, got %+v", got)
	}

	if err := st.PutProject(domain.Project{ID: "proj-16", Name: "P16"}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutIssue(domain.Issue{
		ID:        "iss-target",
		ProjectID: "proj-16",
		Number:    1,
		Title:     "Target Issue",
		Status:    "todo",
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutIssue(domain.Issue{
		ID:           "iss-latest-only",
		ProjectID:    "proj-16",
		Number:       2,
		Title:        "Latest Fallback",
		Status:       "todo",
		LatestTaskID: "legacy-id",
	}); err != nil {
		t.Fatal(err)
	}

	// Seed 300 unrelated tasks across other issues and runs.
	for i := 0; i < 300; i++ {
		if err := st.PutTask(domain.Task{
			ID:         fmt.Sprintf("noise-task-%03d", i),
			IssueID:    fmt.Sprintf("noise-issue-%02d", i%30),
			RunID:      fmt.Sprintf("noise-run-%02d", i%30),
			WorkflowID: "wf-noise",
			Status:     "completed",
		}); err != nil {
			t.Fatal(err)
		}
	}

	// Seed target tasks with distinct CreatedAt timestamps.
	if err := st.PutTask(domain.Task{
		ID:         "target-task-old",
		IssueID:    "iss-target",
		RunID:      "run-target-a",
		WorkflowID: "wf-alpha",
		Status:     "failed",
	}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(15 * time.Millisecond)
	if err := st.PutTask(domain.Task{
		ID:         "target-task-legacy-wf",
		IssueID:    "iss-target",
		RunID:      "run-target-a",
		WorkflowID: "",
		Status:     "completed",
	}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(15 * time.Millisecond)
	if err := st.PutTask(domain.Task{
		ID:         "target-task-newest",
		IssueID:    "iss-target",
		RunID:      "run-target-b",
		WorkflowID: "wf-beta",
		Status:     "running",
	}); err != nil {
		t.Fatal(err)
	}

	var unfilteredTaskScans atomic.Int64
	var taskSelects atomic.Int64
	cbName := "test:phase5_lf016:" + t.Name()
	if err := st.DB.Callback().Query().After("gorm:query").Register(cbName, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "tasks" {
			taskSelects.Add(1)
			sqlStr := strings.ToLower(tx.Statement.SQL.String())
			if !strings.Contains(sqlStr, "where") {
				unfilteredTaskScans.Add(1)
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = st.DB.Callback().Query().Remove(cbName)
	})

	byIssue := st.TasksByIssueID("iss-target")
	if len(byIssue) != 3 {
		t.Fatalf("TasksByIssueID len = %d, want 3", len(byIssue))
	}
	if byIssue[0].ID != "target-task-newest" || byIssue[1].ID != "target-task-legacy-wf" || byIssue[2].ID != "target-task-old" {
		t.Fatalf("TasksByIssueID order = [%s, %s, %s]", byIssue[0].ID, byIssue[1].ID, byIssue[2].ID)
	}

	byRun := st.TasksByRunID("run-target-a")
	if len(byRun) != 2 || byRun[0].ID != "target-task-legacy-wf" || byRun[1].ID != "target-task-old" {
		t.Fatalf("TasksByRunID = %+v", byRun)
	}

	// Verify IssueHasTaskForWorkflow semantics with indexed lookup:
	// 1. Empty workflow matches any task for the issue.
	if !st.IssueHasTaskForWorkflow("iss-target", "") {
		t.Fatal("expected IssueHasTaskForWorkflow with empty workflow to match")
	}
	// 2. Matching workflow matches.
	if !st.IssueHasTaskForWorkflow("iss-target", "wf-beta") {
		t.Fatal("expected IssueHasTaskForWorkflow(wf-beta) to match")
	}
	// 3. Legacy task with empty WorkflowID matches any requested workflow.
	if !st.IssueHasTaskForWorkflow("iss-target", "wf-unrelated") {
		t.Fatal("expected legacy task with empty WorkflowID to match any workflow")
	}
	// 4. Issue with only a non-legacy task must NOT match an unrelated workflow.
	if err := st.PutIssue(domain.Issue{ID: "iss-strict", ProjectID: "proj-16", Number: 3, Title: "Strict"}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutTask(domain.Task{ID: "strict-task", IssueID: "iss-strict", WorkflowID: "wf-only", Status: "completed"}); err != nil {
		t.Fatal(err)
	}
	if st.IssueHasTaskForWorkflow("iss-strict", "wf-other") {
		t.Fatal("did not expect strict issue to match wf-other")
	}
	// 5. Fallback to LatestTaskID when no tasks exist and workflowID is empty.
	if !st.IssueHasTaskForWorkflow("iss-latest-only", "") {
		t.Fatal("expected LatestTaskID fallback to return true")
	}
	if st.IssueHasTaskForWorkflow("iss-latest-only", "wf-any") {
		t.Fatal("did not expect LatestTaskID fallback when workflowID is non-empty")
	}

	// Verify RequirementSnapshot hydrates only tasks belonging to the issue.
	snap, ok := st.RequirementSnapshot("iss-target")
	if !ok || snap.Issue.ID != "iss-target" {
		t.Fatalf("RequirementSnapshot ok=%v id=%q", ok, snap.Issue.ID)
	}

	if got := unfilteredTaskScans.Load(); got != 0 {
		t.Fatalf("detected %d unfiltered full-table scans on tasks; want 0", got)
	}
	if got := taskSelects.Load(); got == 0 {
		t.Fatal("expected indexed SELECT queries on tasks")
	}
}
