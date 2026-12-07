package engine

import (
	"fmt"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
	"gorm.io/gorm"
)

func TestSubscriptionHubSharesSinglePollerAndBatchesRevisions(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i := 0; i < 10; i++ {
		id := fmt.Sprintf("hub-run-%d", i)
		if err := s.PutRun(domain.Run{ID: id, Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
			t.Fatal(err)
		}
	}
	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
	qc := attachQueryCounter(t, s)

	baseGoroutines := runtime.NumGoroutine()
	var subs []<-chan domain.Run
	var cancels []func()
	for i := 0; i < 20; i++ {
		id := fmt.Sprintf("hub-run-%d", i%10)
		ch, cancel, err := e.Subscribe(id)
		if err != nil {
			t.Fatal(err)
		}
		<-ch
		subs = append(subs, ch)
		cancels = append(cancels, cancel)
	}
	// Shared hub must spawn at most a single poller goroutine (+- small runtime variance).
	if delta := runtime.NumGoroutine() - baseGoroutines; delta > 2 {
		t.Fatalf("expected single shared poller goroutine, got delta=%d", delta)
	}

	qc.runsReads.Store(0)
	qc.childReads.Store(0)
	time.Sleep(1200 * time.Millisecond)
	if idleRuns := qc.runsReads.Load(); idleRuns > 4 {
		t.Fatalf("expected <=4 batched revision polls in 1.2s, got %d", idleRuns)
	}
	if idleChildren := qc.childReads.Load(); idleChildren != 0 {
		t.Fatalf("expected 0 child reads while idle, got %d", idleChildren)
	}

	// External update to hub-run-0 (which has subscribers 0 and 10) must trigger
	// at most 1 RunStreamView (5 child queries: nodes, artifacts, timing events, logs, telemetry)
	// and deliver to both subscribers.
	qc.childReads.Store(0)
	if err := s.DB.Exec("UPDATE runs SET revision=revision+1, status='succeeded' WHERE id=?", "hub-run-0").Error; err != nil {
		t.Fatal(err)
	}
	for _, idx := range []int{0, 10} {
		select {
		case got := <-subs[idx]:
			if got.Status != "succeeded" {
				t.Fatalf("sub %d status=%q, want succeeded", idx, got.Status)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("sub %d did not receive external update", idx)
		}
	}
	if extChildren := qc.childReads.Load(); extChildren > 6 {
		t.Fatalf("expected single RunStreamView fetch for external update, got %d child reads", extChildren)
	}

	for _, c := range cancels {
		c()
	}
	// Cancel is idempotent.
	cancels[0]()
	deadline := time.Now().Add(2 * time.Second)
	for runtime.NumGoroutine() > baseGoroutines && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	e.subMu.Lock()
	pollRunning := e.subPollRunning
	subCount := len(e.subs)
	e.subMu.Unlock()
	if pollRunning || subCount != 0 {
		t.Fatalf("hub not cleaned up after last cancel: pollRunning=%v subs=%d", pollRunning, subCount)
	}
}

func TestSubscriptionHubDoesNotRefetchLocalPublish(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutRun(domain.Run{ID: "local-pub", Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
		t.Fatal(err)
	}
	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))

	var chans []<-chan domain.Run
	for i := 0; i < 5; i++ {
		ch, cancel, err := e.Subscribe("local-pub")
		if err != nil {
			t.Fatal(err)
		}
		defer cancel()
		<-ch
		chans = append(chans, ch)
	}

	qc := attachQueryCounter(t, s)
	e.updateRun("local-pub", func(r *domain.Run) {
		r.ToolCalls = 7
	})
	for i, ch := range chans {
		select {
		case got := <-ch:
			if got.ToolCalls != 7 {
				t.Fatalf("sub %d ToolCalls=%d, want 7", i, got.ToolCalls)
			}
		case <-time.After(time.Second):
			t.Fatalf("sub %d missed local publish", i)
		}
	}

	// Subsequent poll ticks must not refetch RunStreamView or re-deliver.
	afterPublishChildren := qc.childReads.Load()
	time.Sleep(800 * time.Millisecond)
	if got := qc.childReads.Load(); got != afterPublishChildren {
		t.Fatalf("poll refetched child tables after local publish: before=%d after=%d", afterPublishChildren, got)
	}
	for i, ch := range chans {
		select {
		case extra := <-ch:
			t.Fatalf("sub %d received duplicate update rev=%d", i, extra.Revision)
		default:
		}
	}
}

func TestSubscriptionHubSlowClientIsolationAndStaleRevision(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutRun(domain.Run{ID: "slow-sub", Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
		t.Fatal(err)
	}
	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))

	slowCh, cancelSlow, err := e.Subscribe("slow-sub")
	if err != nil {
		t.Fatal(err)
	}
	defer cancelSlow()
	fastCh, cancelFast, err := e.Subscribe("slow-sub")
	if err != nil {
		t.Fatal(err)
	}
	defer cancelFast()
	<-fastCh // Intentionally do not drain slowCh yet.

	e.publishRun(domain.Run{ID: "slow-sub", Revision: 5})
	e.publishRun(domain.Run{ID: "slow-sub", Revision: 6})
	// Stale revision must be ignored and never regress.
	e.publishRun(domain.Run{ID: "slow-sub", Revision: 4})

	gotFast := <-fastCh
	if gotFast.Revision != 6 {
		t.Fatalf("fastCh got rev=%d, want 6", gotFast.Revision)
	}
	gotSlow := <-slowCh
	if gotSlow.Revision != 6 {
		t.Fatalf("slowCh got rev=%d, want 6", gotSlow.Revision)
	}
}

func TestUpdateRunWithNoSubscribersSkipsRunStreamView(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutRun(domain.Run{ID: "zero-sub", Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
		t.Fatal(err)
	}
	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))

	var logOrTelemetryReads atomic.Int64
	if err := s.DB.Callback().Query().After("gorm:query").Register("zero_sub_reads", func(tx *gorm.DB) {
		if tx.Statement.Table == "run_logs" || tx.Statement.Table == "run_telemetry" {
			logOrTelemetryReads.Add(1)
		}
	}); err != nil {
		t.Fatal(err)
	}

	e.updateRun("zero-sub", func(r *domain.Run) {
		r.ToolCalls++
	})
	if reads := logOrTelemetryReads.Load(); reads != 0 {
		t.Fatalf("expected 0 RunStreamView log/telemetry reads with zero subscribers, got %d", reads)
	}
}

func TestPerRunStateLocksDoNotSerializeIndependentRuns(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, id := range []string{"ind-a", "ind-b"} {
		if err := s.PutRun(domain.Run{ID: id, Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
			t.Fatal(err)
		}
	}
	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))

	inMutateA := make(chan struct{})
	releaseA := make(chan struct{})
	doneA := make(chan struct{})
	go func() {
		e.updateRun("ind-a", func(r *domain.Run) {
			close(inMutateA)
			<-releaseA
			r.ToolCalls = 11
		})
		close(doneA)
	}()

	<-inMutateA
	doneB := make(chan struct{})
	go func() {
		e.updateRun("ind-b", func(r *domain.Run) {
			r.ToolCalls = 22
		})
		close(doneB)
	}()

	select {
	case <-doneB:
	case <-time.After(2 * time.Second):
		close(releaseA)
		<-doneA
		t.Fatal("updateRun on ind-b blocked while ind-a held its per-run lock")
	}
	close(releaseA)
	<-doneA

	gotA, _ := s.RunState("ind-a")
	gotB, _ := s.RunState("ind-b")
	if gotA.ToolCalls != 11 || gotB.ToolCalls != 22 {
		t.Fatalf("unexpected ToolCalls: a=%d b=%d", gotA.ToolCalls, gotB.ToolCalls)
	}
}

func TestPerRunStateLocksSerializeSameRunConcurrently(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutRun(domain.Run{ID: "same-run", Status: "running", Nodes: map[string]*domain.NodeRun{}}); err != nil {
		t.Fatal(err)
	}
	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))

	const workers = 12
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			e.updateRun("same-run", func(r *domain.Run) {
				r.ToolCalls++
			})
		}()
	}
	wg.Wait()

	got, ok := s.RunState("same-run")
	if !ok {
		t.Fatal("missing run")
	}
	if got.ToolCalls != workers {
		t.Fatalf("ToolCalls=%d, want %d (lost update)", got.ToolCalls, workers)
	}
}

func TestObservationContextUsesIndexedTaskLookup(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutIssue(domain.Issue{ID: "iss-ctx", ProjectID: "proj-ctx", Title: "Context"}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10; i++ {
		if err := s.PutTask(domain.Task{
			ID:      fmt.Sprintf("task-%d", i),
			IssueID: "iss-ctx",
			RunID:   fmt.Sprintf("run-%d", i),
			Status:  "running",
		}); err != nil {
			t.Fatal(err)
		}
	}
	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
	qc := attachQueryCounter(t, s)

	run := domain.Run{
		ID:     "run-7",
		Status: "running",
		Nodes:  map[string]*domain.NodeRun{"n1": {NodeID: "n1", Attempt: 1}},
	}
	ctx := e.observationContext(run, "n1", run.Nodes["n1"], domain.TelemetryEvent{Name: "tool.call"})
	if ctx.TaskID != "task-7" || ctx.IssueID != "iss-ctx" || ctx.ProjectID != "proj-ctx" {
		t.Fatalf("unexpected observationContext: %+v", ctx)
	}
	if qc.taskReads.Load() != 1 {
		t.Fatalf("expected 1 indexed task query, got %d", qc.taskReads.Load())
	}
}
