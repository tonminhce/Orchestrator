package engine

import (
	"fmt"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/preview"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
	"gorm.io/gorm"
)

func TestPhase2LF005BaselineMeasurements(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	cleanedAt := time.Now().UTC().Add(-2 * time.Hour)
	for i := 0; i < 500; i++ {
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
		ID:     "hist-uncleaned",
		Status: "succeeded",
		Nodes:  map[string]*domain.NodeRun{},
	}); err != nil {
		t.Fatal(err)
	}

	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
	enablePreview(t, e, s)

	var totalQueries atomic.Int64
	if err := s.DB.Callback().Query().After("gorm:query").Register("lf005_baseline_q", func(tx *gorm.DB) {
		totalQueries.Add(1)
	}); err != nil {
		t.Fatal(err)
	}

	start := time.Now()
	e.recoverMissingPreviewFinalizers()
	e.reconcileTerminalWorkspaceCleanup()
	elapsed := time.Since(start)

	got, ok := s.RunState("hist-uncleaned")
	if !ok || got.WorkspaceCleanedAt.IsZero() {
		t.Fatalf("expected hist-uncleaned to be cleaned, got %+v (ok=%v)", got, ok)
	}
	t.Logf("METRIC LF-005 (500 cleaned + 1 uncleaned): totalSelectQueries=%d elapsed=%s", totalQueries.Load(), elapsed)
}

func BenchmarkReconcileTerminalWorkspaceCleanup500Cleaned(b *testing.B) {
	s, err := repo.OpenTest()
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	cleanedAt := time.Now().UTC().Add(-2 * time.Hour)
	for i := 0; i < 500; i++ {
		if err := s.PutRun(domain.Run{
			ID:                 fmt.Sprintf("bench-clean-%03d", i),
			Status:             "succeeded",
			AdmissionState:     "released",
			WorkspaceCleanedAt: cleanedAt,
			Nodes:              map[string]*domain.NodeRun{},
		}); err != nil {
			b.Fatal(err)
		}
	}
	e := New(s, rt.NewManager(filepath.Join(b.TempDir(), "ws")))
	e.SetPreview(preview.NewService(s, preview.NewDBStore(s), preview.Config{}))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		e.recoverMissingPreviewFinalizers()
		e.reconcileTerminalWorkspaceCleanup()
	}
}
