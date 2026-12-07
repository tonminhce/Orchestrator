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

func seedHistoricalRunsForRecovery(tb testing.TB, count int) (*repo.Store, *Engine) {
	tb.Helper()
	s, err := repo.OpenTest()
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { s.Close() })

	for i := 0; i < count; i++ {
		id := fmt.Sprintf("hist-rec-%03d", i)
		if err := s.PutRun(domain.Run{
			ID:     id,
			Status: "succeeded",
			Nodes: map[string]*domain.NodeRun{
				"n1": {NodeID: "n1", Status: "succeeded", Attempt: 1},
				"n2": {NodeID: "n2", Status: "succeeded", Attempt: 1},
			},
			Artifacts: []domain.Artifact{{
				ID:      "art-" + id,
				RunID:   id,
				NodeID:  "n1",
				Attempt: 1,
				Name:    "out.md",
				Path:    "out.md",
				Content: "ok",
			}},
		}); err != nil {
			tb.Fatal(err)
		}
	}
	e := New(s, rt.NewManager(filepath.Join(tb.TempDir(), "ws")))
	e.ConfigureExecution("rec-worker", "rec-host", time.Minute, true)
	return s, e
}

func TestLF013ResumeInterruptedRunsQueryCount(t *testing.T) {
	s, e := seedHistoricalRunsForRecovery(t, 300)
	var queries atomic.Int64
	if err := s.DB.Callback().Query().After("gorm:query").Register("lf013_q", func(*gorm.DB) {
		queries.Add(1)
	}); err != nil {
		t.Fatal(err)
	}
	resumed := e.ResumeInterruptedRuns()
	if len(resumed) != 0 {
		t.Fatalf("expected 0 resumed runs, got %v", resumed)
	}
	t.Logf("METRIC LF-013 (300 historical runs, 0 live): totalSelectQueries=%d", queries.Load())
	if q := queries.Load(); q > 5 {
		t.Fatalf("expected <=5 queries with 0 live runs, got %d", q)
	}
}

func TestResumeInterruptedRunsRecoversLiveRunAmongHistorical(t *testing.T) {
	t.Parallel()
	s, e := seedHistoricalRunsForRecovery(t, 50)
	if err := s.PutWorkflow(domain.WorkflowDefinition{
		ID:               "wf-rec-live",
		Name:             "WF",
		SandboxProfileID: "test-native",
		Nodes:            []domain.WorkflowNode{{ID: "step", Name: "Step", Type: "approval", MaxAttempts: 1}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutRun(domain.Run{
		ID:         "live-rec",
		WorkflowID: "wf-rec-live",
		Status:     "running",
		Nodes:      map[string]*domain.NodeRun{"step": {NodeID: "step", Status: "running", Attempt: 1}},
	}); err != nil {
		t.Fatal(err)
	}
	resumed := e.ResumeInterruptedRuns()
	if len(resumed) != 1 || resumed[0] != "live-rec" {
		t.Fatalf("resumed=%v, want [live-rec]", resumed)
	}
	_ = e.Cancel("live-rec")
}

func BenchmarkResumeInterruptedRuns300Historical(b *testing.B) {
	_, e := seedHistoricalRunsForRecovery(b, 300)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = e.ResumeInterruptedRuns()
	}
}
