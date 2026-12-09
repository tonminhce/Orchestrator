package httpapi

import (
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/engine"

	"gorm.io/gorm"
)

func attachHTTPQueryCounter(t *testing.T, db *gorm.DB) *atomic.Int64 {
	t.Helper()
	var queries atomic.Int64
	name := "test:phase4_lf014:" + t.Name()
	if err := db.Callback().Query().Before("gorm:query").Register(name, func(tx *gorm.DB) {
		queries.Add(1)
	}); err != nil {
		t.Fatalf("register query callback: %v", err)
	}
	t.Cleanup(func() {
		_ = db.Callback().Query().Remove(name)
	})
	return &queries
}

func TestPhase4LF014EliminatesFullHistoryRunsAndIssuesScans(t *testing.T) {
	f := cvBNewHTTPFixture(t)
	if err := f.s.PutProject(domain.Project{ID: "p-lf014", Name: "LF-014"}); err != nil {
		t.Fatal(err)
	}
	const targetWF = "wf-lf014-target"
	const otherWF = "wf-lf014-other"
	if err := f.s.PutWorkflow(domain.WorkflowDefinition{ID: targetWF, Name: "Target WF", ProjectID: "p-lf014"}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutWorkflow(domain.WorkflowDefinition{ID: otherWF, Name: "Other WF", ProjectID: "p-lf014"}); err != nil {
		t.Fatal(err)
	}

	now := time.Now().UTC()
	for i := 0; i < 200; i++ {
		wf := otherWF
		if i%2 == 0 {
			wf = targetWF
		}
		if err := f.s.PutRun(domain.Run{
			ID:         fmt.Sprintf("hist-run-%03d", i),
			WorkflowID: wf,
			Status:     "succeeded",
			CreatedAt:  now.Add(-time.Duration(i+1) * time.Minute),
			Nodes: map[string]*domain.NodeRun{
				"n1": {NodeID: "n1", Status: "succeeded", Attempt: 1},
			},
		}); err != nil {
			t.Fatal(err)
		}
	}
	// Seed active runs for target, another workflow, and baseline align.
	for _, run := range []domain.Run{
		{
			ID:         "active-target-1",
			WorkflowID: targetWF,
			Status:     "running",
			CreatedAt:  now,
			Nodes:      map[string]*domain.NodeRun{},
		},
		{
			ID:         "active-other-1",
			WorkflowID: otherWF,
			Status:     "running",
			CreatedAt:  now,
			Nodes:      map[string]*domain.NodeRun{},
		},
		{
			ID:         "align-active-target",
			WorkflowID: engine.BaselineAlignWorkflowID,
			Status:     "waiting",
			Repository: domain.RepositoryContext{RepositoryID: "repo-lf014"},
			CreatedAt:  now,
			Nodes:      map[string]*domain.NodeRun{},
		},
		{
			ID:         "align-active-other-repo",
			WorkflowID: engine.BaselineAlignWorkflowID,
			Status:     "running",
			Repository: domain.RepositoryContext{RepositoryID: "repo-other"},
			CreatedAt:  now,
			Nodes:      map[string]*domain.NodeRun{},
		},
	} {
		if err := f.s.PutRun(run); err != nil {
			t.Fatal(err)
		}
	}

	// Seed 100 closed/unrelated issues + 2 open issues bound to targetWF.
	for i := 0; i < 100; i++ {
		wf := targetWF
		status := "closed"
		if i%3 == 0 {
			wf = otherWF
			status = "todo"
		}
		if err := f.s.PutIssue(domain.Issue{
			ID:         fmt.Sprintf("hist-issue-%03d", i),
			ProjectID:  "p-lf014",
			Number:     i + 1,
			Title:      "hist",
			Kind:       "requirement",
			Source:     "local",
			Status:     status,
			WorkflowID: wf,
		}); err != nil {
			t.Fatal(err)
		}
	}
	for idx, id := range []string{"open-bound-1", "open-bound-2"} {
		if err := f.s.PutIssue(domain.Issue{
			ID:         id,
			ProjectID:  "p-lf014",
			Number:     1000 + idx,
			Title:      "open bound",
			Kind:       "requirement",
			Source:     "local",
			Status:     "todo",
			WorkflowID: targetWF,
		}); err != nil {
			t.Fatal(err)
		}
	}

	queries := attachHTTPQueryCounter(t, f.s.DB)

	// 1. assistantHandlers.workflowDeleteWarnings must use O(1) queries.
	ah := &assistantHandlers{deps: &deps{repo: f.s}}
	before := queries.Load()
	warnings := ah.workflowDeleteWarnings(targetWF)
	delta := queries.Load() - before
	if delta > 5 {
		t.Fatalf("workflowDeleteWarnings executed %d SELECTs across 200+ runs and 100+ issues; want <= 5", delta)
	}
	if len(warnings) != 2 || !strings.Contains(warnings[0], "1 active run(s)") || !strings.Contains(warnings[1], "2 open Requirement(s) (open-bound-2, open-bound-1)") {
		t.Fatalf("unexpected warnings = %#v", warnings)
	}

	// 2. scheduleHandlers.activeAlignRunID + cancelStaleAlignRuns must use O(1) queries.
	sh := &scheduleHandlers{deps: &deps{repo: f.s, engine: f.e}}
	before = queries.Load()
	alignID, ok := sh.activeAlignRunID("repo-lf014")
	delta = queries.Load() - before
	if !ok || alignID != "align-active-target" {
		t.Fatalf("activeAlignRunID = (%q, %v), want (align-active-target, true)", alignID, ok)
	}
	if delta != 1 {
		t.Fatalf("activeAlignRunID executed %d SELECTs; want 1", delta)
	}

	before = queries.Load()
	sh.cancelStaleAlignRuns("repo-lf014")
	delta = queries.Load() - before
	// Note: Engine.Cancel executes ~35 targeted queries for the single canceled
	// run (lease check, cancel request, child/runner checks, workspace cleanup),
	// whereas pre-LF-014 h.repo.Runs() added 2N+1 = 409+ queries across 204 runs.
	if delta > 50 {
		t.Fatalf("cancelStaleAlignRuns executed %d SELECTs across 200+ historical runs; want <= 50", delta)
	}
	gotTargetAlign, _ := f.s.RunState("align-active-target")
	gotOtherAlign, _ := f.s.RunState("align-active-other-repo")
	if !gotTargetAlign.CancelRequested && gotTargetAlign.Status != "cancelled" {
		t.Fatalf("expected target align run cancelled/cancel_requested, got status=%s cancel=%v", gotTargetAlign.Status, gotTargetAlign.CancelRequested)
	}
	if gotOtherAlign.CancelRequested || gotOtherAlign.Status == "cancelled" {
		t.Fatalf("other repo align run should be untouched, got status=%s cancel=%v", gotOtherAlign.Status, gotOtherAlign.CancelRequested)
	}

	// 3. DELETE /api/workflows/:id checks active runs then bound issues in O(1) queries.
	before = queries.Load()
	rec := cvBRequest(t, f, http.MethodDelete, "/api/workflows/"+targetWF, nil, true)
	delta = queries.Load() - before
	if rec.Code != http.StatusConflict {
		t.Fatalf("DELETE active-run status = %d body=%s", rec.Code, rec.Body.String())
	}
	if delta > 10 {
		t.Fatalf("DELETE /api/workflows/:id executed %d SELECTs; want <= 10", delta)
	}

	// Finish active run; DELETE must now block on open bound issues in O(1) queries.
	activeRun, _ := f.s.RunState("active-target-1")
	activeRun.Status = "succeeded"
	if err := f.s.PutRun(activeRun); err != nil {
		t.Fatal(err)
	}
	before = queries.Load()
	rec = cvBRequest(t, f, http.MethodDelete, "/api/workflows/"+targetWF, nil, true)
	delta = queries.Load() - before
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "open-bound-2") {
		t.Fatalf("DELETE bound-issues status = %d body=%s", rec.Code, rec.Body.String())
	}
	if delta > 10 {
		t.Fatalf("DELETE /api/workflows/:id (issues check) executed %d SELECTs; want <= 10", delta)
	}

	// Close the bound issues; DELETE must succeed with 204.
	for _, id := range []string{"open-bound-1", "open-bound-2"} {
		issue, _ := f.s.Issue(id)
		issue.Status = "closed"
		if err := f.s.PutIssue(issue); err != nil {
			t.Fatal(err)
		}
	}
	rec = cvBRequest(t, f, http.MethodDelete, "/api/workflows/"+targetWF, nil, true)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE clean workflow status = %d body=%s", rec.Code, rec.Body.String())
	}
}
