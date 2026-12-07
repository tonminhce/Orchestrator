package engine

import (
	"fmt"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
	"gorm.io/gorm"
)

func TestReconcileTerminalWorkspaceCleanupIgnoresHistoricalCleanedRuns(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	cleanedAt := time.Now().UTC().Add(-2 * time.Hour)
	for i := 0; i < 300; i++ {
		if err := s.PutRun(domain.Run{
			ID:                 fmt.Sprintf("hist-clean-%03d", i),
			Status:             "succeeded",
			AdmissionState:     "released",
			WorkspaceCleanedAt: cleanedAt,
			Nodes:              map[string]*domain.NodeRun{},
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.PutRun(domain.Run{
		ID:     "hist-need-clean",
		Status: "succeeded",
		Nodes:  map[string]*domain.NodeRun{},
	}); err != nil {
		t.Fatal(err)
	}

	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
	enablePreview(t, e, s)

	var selectQueries atomic.Int64
	if err := s.DB.Callback().Query().After("gorm:query").Register("lf005_reg_q", func(tx *gorm.DB) {
		selectQueries.Add(1)
	}); err != nil {
		t.Fatal(err)
	}

	e.recoverMissingPreviewFinalizers()
	e.reconcileTerminalWorkspaceCleanup()

	got, ok := s.RunState("hist-need-clean")
	if !ok || got.WorkspaceCleanedAt.IsZero() {
		t.Fatalf("expected hist-need-clean to be cleaned, got %+v (ok=%v)", got, ok)
	}
	if q := selectQueries.Load(); q > 40 {
		t.Fatalf("expected O(1) bounded sweep queries (<=40), got %d", q)
	}
}

func TestReconcileStillRecoversFailedRunnerCleanupAndMissingPreviewFinalizer(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
	enablePreview(t, e, s)

	// 1. Cleaned remote run whose runner cleanup task failed must be reset.
	if err := s.PutRunner(domain.Runner{ID: "r-clean", Name: "r-clean", Status: domain.RunnerStatusOnline}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutRun(domain.Run{
		ID:                 "remote-failed-cleanup",
		Status:             "succeeded",
		AdmissionState:     "released",
		WorkspaceCleanedAt: time.Now().UTC().Add(-time.Minute),
		ExecutionContext:   domain.TelemetryContext{ExecutionMode: domain.ExecutionModeRunner, ExecutionRunnerID: "r-clean"},
		Nodes:              map[string]*domain.NodeRun{},
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutRunnerTask(domain.RunnerTask{
		ID:       "rt-cleanup-remote-failed-cleanup",
		RunnerID: "r-clean",
		Provider: "terminal",
		Action:   domain.RunnerTaskActionCleanupRun,
		RunID:    "remote-failed-cleanup",
		Status:   domain.RunnerTaskFailed,
	}); err != nil {
		t.Fatal(err)
	}

	// 2. Cleaned remote run with registered runner and missing rt-cleanup task must be reset.
	if err := s.PutRun(domain.Run{
		ID:                 "remote-missing-cleanup",
		Status:             "cancelled",
		AdmissionState:     "released",
		WorkspaceCleanedAt: time.Now().UTC().Add(-time.Minute),
		ExecutionContext:   domain.TelemetryContext{ExecutionMode: domain.ExecutionModeRunner, ExecutionRunnerID: "r-clean"},
		Nodes:              map[string]*domain.NodeRun{},
	}); err != nil {
		t.Fatal(err)
	}

	e.reconcileTerminalWorkspaceCleanup()

	for _, id := range []string{"remote-failed-cleanup", "remote-missing-cleanup"} {
		got, ok := s.RunState(id)
		if !ok || !got.WorkspaceCleanedAt.IsZero() {
			t.Fatalf("expected %s WorkspaceCleanedAt reset for retry, got %+v (ok=%v)", id, got, ok)
		}
	}
}
