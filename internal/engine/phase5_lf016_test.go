package engine

import (
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"

	"gorm.io/gorm"
)

func TestPhase5LF016SettleDeletedRunTasksUsesIndexedLookup(t *testing.T) {
	st, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	e := New(st, runtime.NewManager(t.TempDir()))

	for i := 0; i < 100; i++ {
		if err := st.PutTask(domain.Task{
			ID:      fmt.Sprintf("noise-%03d", i),
			IssueID: fmt.Sprintf("iss-%02d", i%10),
			RunID:   fmt.Sprintf("other-run-%02d", i%10),
			Status:  "running",
		}); err != nil {
			t.Fatal(err)
		}
	}

	run := domain.Run{
		ID:     "run-del-16",
		Status: "succeeded",
		ExecutionContext: domain.TelemetryContext{
			TaskID: "task-ctx-only",
		},
	}
	if err := st.PutTask(domain.Task{
		ID:      "task-by-runid",
		IssueID: "iss-target",
		RunID:   run.ID,
		Status:  "running",
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutTask(domain.Task{
		ID:      "task-ctx-only",
		IssueID: "iss-target",
		RunID:   "",
		Status:  "queued",
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutTask(domain.Task{
		ID:      "task-already-completed",
		IssueID: "iss-target",
		RunID:   run.ID,
		Status:  "completed",
	}); err != nil {
		t.Fatal(err)
	}

	var unfilteredTaskScans atomic.Int64
	cbName := "test:phase5_lf016_engine"
	if err := st.DB.Callback().Query().After("gorm:query").Register(cbName, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "tasks" {
			if !strings.Contains(strings.ToLower(tx.Statement.SQL.String()), "where") {
				unfilteredTaskScans.Add(1)
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.DB.Callback().Query().Remove(cbName) }()

	if err := e.settleDeletedRunTasks(run); err != nil {
		t.Fatalf("settleDeletedRunTasks: %v", err)
	}
	if got := unfilteredTaskScans.Load(); got != 0 {
		t.Fatalf("expected 0 unfiltered tasks scans, got %d", got)
	}

	if got, ok := st.Task("task-by-runid"); !ok || got.Status != "completed" {
		t.Fatalf("task-by-runid = (%+v, %v), want completed", got, ok)
	}
	if got, ok := st.Task("task-ctx-only"); !ok || got.Status != "completed" {
		t.Fatalf("task-ctx-only = (%+v, %v), want completed", got, ok)
	}
	if got, ok := st.Task("noise-000"); !ok || got.Status != "running" {
		t.Fatalf("unrelated task mutated: (%+v, %v)", got, ok)
	}
}
