package engine

import (
	"fmt"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
	"gorm.io/gorm"
)

type queryCounter struct {
	runsReads  atomic.Int64
	childReads atomic.Int64
	taskReads  atomic.Int64
	totalReads atomic.Int64
}

func attachQueryCounter(t testing.TB, s *repo.Store) *queryCounter {
	t.Helper()
	qc := &queryCounter{}
	name := fmt.Sprintf("phase1_qc_%d", time.Now().UnixNano())
	if err := s.DB.Callback().Query().After("gorm:query").Register(name, func(tx *gorm.DB) {
		qc.totalReads.Add(1)
		switch tx.Statement.Table {
		case "runs":
			qc.runsReads.Add(1)
		case "run_nodes", "run_artifacts", "run_logs", "run_telemetry", "run_events":
			qc.childReads.Add(1)
		case "tasks":
			qc.taskReads.Add(1)
		}
	}); err != nil {
		t.Fatal(err)
	}
	return qc
}

func TestPhase1BaselineMeasurements(t *testing.T) {
	// 1. LF-003: 20 subscribers across 10 runs over 1.2s
	{
		s, err := repo.OpenTest()
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		for i := 0; i < 10; i++ {
			id := fmt.Sprintf("sub-run-%d", i)
			if err := s.PutRun(domain.Run{ID: id, Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
				t.Fatal(err)
			}
		}
		e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
		qc := attachQueryCounter(t, s)

		baseGoroutines := runtime.NumGoroutine()
		var cancels []func()
		for i := 0; i < 20; i++ {
			id := fmt.Sprintf("sub-run-%d", i%10)
			ch, cancel, err := e.Subscribe(id)
			if err != nil {
				t.Fatal(err)
			}
			<-ch
			cancels = append(cancels, cancel)
		}
		peakDeltaGoroutines := runtime.NumGoroutine() - baseGoroutines
		qc.runsReads.Store(0)
		qc.childReads.Store(0)
		qc.totalReads.Store(0)

		time.Sleep(1200 * time.Millisecond)
		idleRunsReads := qc.runsReads.Load()
		idleChildReads := qc.childReads.Load()
		idleTotalReads := qc.totalReads.Load()

		// Trigger external update on 1 run (2 subscribers)
		qc.runsReads.Store(0)
		qc.childReads.Store(0)
		if err := s.DB.Exec("UPDATE runs SET revision=revision+1 WHERE id=?", "sub-run-0").Error; err != nil {
			t.Fatal(err)
		}
		time.Sleep(700 * time.Millisecond)
		extChildReads := qc.childReads.Load()

		// Trigger in-process updateRun on sub-run-1 (2 subscribers)
		qc.childReads.Store(0)
		e.updateRun("sub-run-1", func(r *domain.Run) {
			r.ToolCalls++
		})
		time.Sleep(750 * time.Millisecond)
		localUpdateChildReads := qc.childReads.Load()

		for _, c := range cancels {
			c()
		}
		time.Sleep(50 * time.Millisecond)
		leakedGoroutines := runtime.NumGoroutine() - baseGoroutines
		t.Logf("METRIC LF-003 (20 subs / 10 runs): peakGoroutineDelta=%d idleRunsReads=%d idleChildReads=%d idleTotalReads=%d extUpdateChildReads=%d localUpdate+750msChildReads=%d leakedGoroutines=%d",
			peakDeltaGoroutines, idleRunsReads, idleChildReads, idleTotalReads, extChildReads, localUpdateChildReads, leakedGoroutines)
	}

	// 2. LF-011: updateRun with 0 subscribers
	{
		s, err := repo.OpenTest()
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		if err := s.PutRun(domain.Run{ID: "nosub-run", Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
			t.Fatal(err)
		}
		e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
		qc := attachQueryCounter(t, s)
		e.updateRun("nosub-run", func(r *domain.Run) {
			r.ToolCalls++
		})
		t.Logf("METRIC LF-011 (0 subs updateRun): totalReads=%d runsReads=%d childReads=%d",
			qc.totalReads.Load(), qc.runsReads.Load(), qc.childReads.Load())
	}

	// 3. LF-001: Cross-run serialization check
	{
		s, err := repo.OpenTest()
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		for _, id := range []string{"run-a", "run-b"} {
			if err := s.PutRun(domain.Run{ID: id, Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
				t.Fatal(err)
			}
		}
		e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
		inMutate := make(chan struct{})
		releaseMutate := make(chan struct{})
		doneA := make(chan struct{})
		go func() {
			e.updateRun("run-a", func(r *domain.Run) {
				close(inMutate)
				<-releaseMutate
				r.ToolCalls++
			})
			close(doneA)
		}()
		<-inMutate
		doneB := make(chan struct{})
		startB := time.Now()
		go func() {
			e.updateRun("run-b", func(r *domain.Run) {
				r.ToolCalls++
			})
			close(doneB)
		}()
		blocked := false
		select {
		case <-doneB:
		case <-time.After(100 * time.Millisecond):
			blocked = true
		}
		close(releaseMutate)
		<-doneA
		<-doneB
		t.Logf("METRIC LF-001 (run-b while run-a in mutate): blocked=%v elapsedB=%s", blocked, time.Since(startB))
	}
}

func BenchmarkObservationContextWith500Tasks(b *testing.B) {
	s, err := repo.OpenTest()
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	if err := s.PutIssue(domain.Issue{ID: "iss-1", ProjectID: "proj-1", Title: "Issue"}); err != nil {
		b.Fatal(err)
	}
	for i := 0; i < 500; i++ {
		if err := s.PutTask(domain.Task{
			ID:      fmt.Sprintf("task-%03d", i),
			IssueID: "iss-1",
			RunID:   fmt.Sprintf("run-%03d", i),
			Status:  "running",
		}); err != nil {
			b.Fatal(err)
		}
	}
	run := domain.Run{
		ID:     "run-499",
		Status: "running",
		WorkflowSnapshot: domain.WorkflowDefinition{
			ID:      "wf-1",
			Version: 1,
			Nodes:   []domain.WorkflowNode{{ID: "n1", AgentID: "a1"}},
		},
		Nodes: map[string]*domain.NodeRun{"n1": {NodeID: "n1", Attempt: 1}},
	}
	e := New(s, rt.NewManager(filepath.Join(b.TempDir(), "ws")))
	ev := domain.TelemetryEvent{Name: "tool.call", Category: "tool"}
	nr := run.Nodes["n1"]
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		ctx := e.observationContext(run, "n1", nr, ev)
		if ctx.TaskID == "" {
			b.Fatal("expected TaskID")
		}
	}
}

func BenchmarkUpdateRunZeroSubscribers(b *testing.B) {
	s, err := repo.OpenTest()
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	if err := s.PutRun(domain.Run{ID: "bench-run", Status: "running", Nodes: map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running"}}}); err != nil {
		b.Fatal(err)
	}
	e := New(s, rt.NewManager(filepath.Join(b.TempDir(), "ws")))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		e.updateRun("bench-run", func(r *domain.Run) {
			r.ToolCalls++
		})
	}
}
