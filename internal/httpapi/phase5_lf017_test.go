package httpapi

import (
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"

	"gorm.io/gorm"
)

func TestPhase5LF017SyncTasksPreservesFullTaskPayload(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	if err := s.PutIssue(domain.Issue{
		ID:        "iss-payload-1",
		ProjectID: "platform",
		Title:     "Preserve task payload",
		Status:    "in_progress",
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutIssue(domain.Issue{
		ID:        "iss-payload-2",
		ProjectID: "platform",
		Title:     "Missing run task",
		Status:    "in_progress",
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutRun(domain.Run{
		ID:     "run-done-17",
		Status: "succeeded",
		Nodes:  map[string]*domain.NodeRun{},
	}); err != nil {
		t.Fatal(err)
	}

	taskSucceeded := domain.Task{
		ID:            "task-done-17",
		IssueID:       "iss-payload-1",
		AgentID:       "agent-dev",
		WorkflowID:    "wf-delivery",
		RunID:         "run-done-17",
		Status:        "running",
		DispatchMode:  "primary",
		TriggerOrigin: "manual",
		Repository:    domain.RepositoryContext{RepositoryID: "repo-1", CloneURL: "https://git.example.com/org/repo.git"},
	}
	taskMissingRun := domain.Task{
		ID:            "task-missing-17",
		IssueID:       "iss-payload-2",
		AgentID:       "agent-qa",
		WorkflowID:    "wf-qa",
		RunID:         "run-deleted-17",
		Status:        "queued",
		DispatchMode:  "scheduled",
		ScheduleJobID: "sched-1",
		TriggerOrigin: "timer",
		Repository:    domain.RepositoryContext{RepositoryID: "repo-2", CloneURL: "https://git.example.com/org/qa.git"},
	}
	for _, task := range []domain.Task{taskSucceeded, taskMissingRun} {
		if err := s.PutTask(task); err != nil {
			t.Fatal(err)
		}
	}

	h := &tasksHandlers{deps: &deps{repo: s}}
	h.syncTasks()

	gotDone, ok := s.Task(taskSucceeded.ID)
	if !ok || gotDone.Status != "completed" {
		t.Fatalf("gotDone = (%+v, %v), want completed", gotDone, ok)
	}
	if gotDone.WorkflowID != "wf-delivery" || gotDone.AgentID != "agent-dev" || gotDone.Repository.CloneURL != "https://git.example.com/org/repo.git" || gotDone.DispatchMode != "primary" {
		t.Fatalf("taskSucceeded payload lost fields after syncTasks: %+v", gotDone)
	}

	gotMissing, ok := s.Task(taskMissingRun.ID)
	if !ok || gotMissing.Status != "cancelled" {
		t.Fatalf("gotMissing = (%+v, %v), want cancelled", gotMissing, ok)
	}
	if gotMissing.WorkflowID != "wf-qa" || gotMissing.AgentID != "agent-qa" || gotMissing.ScheduleJobID != "sched-1" || gotMissing.Repository.CloneURL != "https://git.example.com/org/qa.git" {
		t.Fatalf("taskMissingRun payload lost fields after syncTasks: %+v", gotMissing)
	}
}

func TestPhase5LF017SyncIssuesToLatestTaskEdgeCases(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	for _, issue := range []domain.Issue{
		{
			ID:        "iss-tracker-closed",
			ProjectID: "platform",
			Title:     "Tracker closed",
			Status:    "in_progress",
			Source:    "gongfeng",
			ExternalRef: &domain.ExternalRef{
				Source:        "gongfeng",
				ExternalID:    "101",
				ExternalState: "closed",
			},
		},
		{
			ID:            "iss-delivery-locked",
			ProjectID:     "platform",
			Title:         "Delivery locked",
			Status:        "in_progress",
			DeliveryState: "merged",
		},
		{
			ID:           "iss-already-closed",
			ProjectID:    "platform",
			Title:        "Already closed",
			Status:       "closed",
			LatestTaskID: "task-c",
		},
		{
			ID:           "iss-already-done",
			ProjectID:    "platform",
			Title:        "Already done",
			Status:       "done",
			LatestTaskID: "task-d",
		},
	} {
		if err := s.PutIssue(issue); err != nil {
			t.Fatal(err)
		}
	}

	if err := s.PutRun(domain.Run{ID: "run-done-edge", Status: "succeeded", Nodes: map[string]*domain.NodeRun{}}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutTask(domain.Task{ID: "task-d", IssueID: "iss-already-done", RunID: "run-done-edge", Status: "completed"}); err != nil {
		t.Fatal(err)
	}

	var issueUpdates atomic.Int64
	cbName := "test:phase5_lf017_updates"
	if err := s.DB.Callback().Update().After("gorm:update").Register(cbName, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "issues" {
			issueUpdates.Add(1)
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.DB.Callback().Update().Remove(cbName) }()

	h := &tasksHandlers{deps: &deps{repo: s}}
	h.syncIssuesToLatestTask(map[string]domain.Task{
		"iss-tracker-closed":  {ID: "task-a", IssueID: "iss-tracker-closed", Status: "running"},
		"iss-delivery-locked": {ID: "task-b", IssueID: "iss-delivery-locked", Status: "running"},
		"iss-already-closed":  {ID: "task-c", IssueID: "iss-already-closed", Status: "running"},
		"iss-already-done":    {ID: "task-d", IssueID: "iss-already-done", Status: "completed"},
		"iss-ghost":           {ID: "task-g", IssueID: "iss-ghost", Status: "running"},
	})

	if got := issueUpdates.Load(); got != 2 {
		t.Fatalf("expected exactly 2 issue updates (tracker-closed + delivery-locked), got %d", got)
	}
	if got, ok := s.Issue("iss-tracker-closed"); !ok || got.Status != "closed" || got.LatestTaskID != "task-a" {
		t.Fatalf("iss-tracker-closed = (%+v, %v)", got, ok)
	}
	if got, ok := s.Issue("iss-delivery-locked"); !ok || got.Status != "done" || got.LatestTaskID != "task-b" {
		t.Fatalf("iss-delivery-locked = (%+v, %v)", got, ok)
	}
	if _, ok := s.Issue("iss-ghost"); ok {
		t.Fatal("ghost issue should not be created")
	}

	// Second pass with identical state must perform zero updates and zero full-payload SELECTs.
	var payloadSelects atomic.Int64
	selCb := "test:phase5_lf017_selects"
	if err := s.DB.Callback().Query().After("gorm:query").Register(selCb, func(tx *gorm.DB) {
		if tx.Statement == nil || (tx.Statement.Table != "tasks" && tx.Statement.Table != "issues") {
			return
		}
		if len(tx.Statement.Selects) == 0 {
			payloadSelects.Add(1)
			return
		}
		for _, sel := range tx.Statement.Selects {
			trimmed := strings.TrimSpace(strings.ToLower(sel))
			if trimmed == "payload" || trimmed == "`payload`" || trimmed == "*" {
				payloadSelects.Add(1)
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.DB.Callback().Query().Remove(selCb) }()

	beforeUpdates := issueUpdates.Load()
	h.syncTasks()
	if issueUpdates.Load() != beforeUpdates {
		t.Fatalf("expected 0 updates on settled syncTasks pass")
	}
	if got := payloadSelects.Load(); got != 0 {
		t.Fatalf("expected 0 full-payload SELECTs on tasks/issues during syncTasks, got %d", got)
	}
}

func BenchmarkSyncTasks300Issues600Tasks(b *testing.B) {
	s, err := repo.OpenTest()
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()

	largeDesc := strings.Repeat("requirement detail line for benchmark payload size ", 320) // ~16KB
	for i := 0; i < 300; i++ {
		issueID := fmt.Sprintf("bench-iss-%03d", i)
		latestTaskID := fmt.Sprintf("bench-task-%03d-1", i)
		if err := s.PutIssue(domain.Issue{
			ID:           issueID,
			ProjectID:    "platform",
			Number:       i + 1,
			Title:        "Benchmark issue",
			Description:  largeDesc,
			Status:       "in_review",
			LatestTaskID: latestTaskID,
			Clarification: domain.ClarificationAssessment{
				Summary: "clarified",
				History: []domain.ClarificationMessage{
					{Role: "user", Content: "details"},
					{Role: "assistant", Content: "confirmed"},
				},
			},
			Operations: []domain.IssueOperation{{Action: "create", Detail: "seeded"}},
		}); err != nil {
			b.Fatal(err)
		}
		for k := 0; k < 2; k++ {
			runID := fmt.Sprintf("bench-run-%03d-%d", i, k)
			if err := s.PutRun(domain.Run{
				ID:     runID,
				Status: "succeeded",
				Nodes:  map[string]*domain.NodeRun{},
			}); err != nil {
				b.Fatal(err)
			}
			if err := s.PutTask(domain.Task{
				ID:         fmt.Sprintf("bench-task-%03d-%d", i, k),
				IssueID:    issueID,
				RunID:      runID,
				WorkflowID: "wf-bench",
				Status:     "completed",
				Repository: domain.RepositoryContext{RepositoryID: "repo-bench", CloneURL: "https://git.example.com/org/bench.git"},
			}); err != nil {
				b.Fatal(err)
			}
		}
	}

	h := &tasksHandlers{deps: &deps{repo: s}}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		h.syncTasksAt = time.Time{}
		h.syncTasks()
	}
}
