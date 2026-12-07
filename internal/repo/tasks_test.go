package repo

import (
	"testing"
	"time"

	"agentflow/internal/domain"
)

func TestTaskByRunID(t *testing.T) {
	t.Parallel()
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)

	if _, ok := st.TaskByRunID(""); ok {
		t.Fatal("empty runID matched a task")
	}
	if _, ok := st.TaskByRunID("missing"); ok {
		t.Fatal("missing runID matched a task")
	}

	if err := st.PutIssue(domain.Issue{ID: "iss-1", ProjectID: "proj-1", Title: "T1"}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutTask(domain.Task{ID: "task-old", IssueID: "iss-1", RunID: "run-1", Status: "failed"}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(15 * time.Millisecond)
	if err := st.PutTask(domain.Task{ID: "task-new", IssueID: "iss-1", RunID: "run-1", Status: "running"}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutTask(domain.Task{ID: "task-other", IssueID: "iss-1", RunID: "run-2", Status: "queued"}); err != nil {
		t.Fatal(err)
	}

	got, ok := st.TaskByRunID("run-1")
	if !ok {
		t.Fatal("expected task for run-1")
	}
	if got.ID != "task-new" || got.IssueID != "iss-1" {
		t.Fatalf("got task=%+v, want task-new", got)
	}
}
