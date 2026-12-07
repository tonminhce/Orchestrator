package engine

import (
	"fmt"
	"path/filepath"
	goruntime "runtime"
	"sync"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
)

func setupCapacityRuns(tb testing.TB, count int) (*repo.Store, *Engine, []string) {
	tb.Helper()
	s, err := repo.OpenTest()
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(s.Close)

	e := New(s, rt.NewManager(filepath.Join(tb.TempDir(), "ws")))
	ids := make([]string, count)
	for i := 0; i < count; i++ {
		id := fmt.Sprintf("cap-run-%03d", i)
		ids[i] = id
		if err := s.PutRun(domain.Run{
			ID:       id,
			Status:   "running",
			Revision: 1,
			Nodes: map[string]*domain.NodeRun{
				"n1": {NodeID: "n1", Status: "running", Attempt: 1},
			},
		}); err != nil {
			tb.Fatal(err)
		}
	}
	return s, e, ids
}

func TestCapacitySharedSSEHub500Subscribers(t *testing.T) {
	s, e, ids := setupCapacityRuns(t, 100)
	qc := attachQueryCounter(t, s)

	baseGoroutines := goruntime.NumGoroutine()
	const subsPerRun = 5
	cancels := make([]func(), 0, len(ids)*subsPerRun)
	run0Chans := make([]<-chan domain.Run, 0, subsPerRun)
	for _, id := range ids {
		for k := 0; k < subsPerRun; k++ {
			ch, cancel, err := e.Subscribe(id)
			if err != nil {
				t.Fatalf("Subscribe(%s): %v", id, err)
			}
			<-ch // consume initial snapshot
			cancels = append(cancels, cancel)
			if id == ids[0] {
				run0Chans = append(run0Chans, ch)
			}
		}
	}
	defer func() {
		for _, c := range cancels {
			c()
		}
	}()

	deltaGoroutines := goruntime.NumGoroutine() - baseGoroutines
	if deltaGoroutines > 4 {
		t.Fatalf("expected O(1) hub goroutines for 500 subscribers across 100 runs, got delta=%d", deltaGoroutines)
	}

	qc.runsReads.Store(0)
	qc.childReads.Store(0)
	time.Sleep(1100 * time.Millisecond)
	idleRunsReads := qc.runsReads.Load()
	idleChildReads := qc.childReads.Load()
	if idleRunsReads > 4 || idleChildReads != 0 {
		t.Fatalf("expected batched idle RunRevisions polls (<= 4 runsReads, 0 childReads) across 500 subscribers, got runs=%d child=%d", idleRunsReads, idleChildReads)
	}

	start := time.Now()
	e.updateRun(ids[0], func(r *domain.Run) {
		r.Nodes["n1"].Activity = "streaming-step"
	})
	for idx, ch := range run0Chans {
		select {
		case got := <-ch:
			if got.Nodes["n1"] == nil || got.Nodes["n1"].Activity != "streaming-step" {
				t.Fatalf("subscriber %d got stale activity %+v", idx, got.Nodes["n1"])
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("subscriber %d timed out waiting for update", idx)
		}
	}
	broadcastLatency := time.Since(start)
	t.Logf("capacity_500_subs: goroutine_delta=%d idle_1.1s_runs_reads=%d idle_child_reads=%d broadcast_5subs_latency=%s",
		deltaGoroutines, idleRunsReads, idleChildReads, broadcastLatency)
}

func BenchmarkCapacityConcurrentRuns100(b *testing.B) {
	_, e, ids := setupCapacityRuns(b, 100)
	workers := make([]int, 10)
	for i := range workers {
		workers[i] = i
	}
	b.ReportAllocs()
	b.ResetTimer()
	for iter := 0; iter < b.N; iter++ {
		var wg sync.WaitGroup
		// Drive 100 independent runs concurrently across 10 worker goroutines (10 runs each).
		for _, w := range workers {
			wg.Add(1)
			go func(worker int) {
				defer wg.Done()
				start := worker * 10
				for _, id := range ids[start : start+10] {
					e.updateRun(id, func(r *domain.Run) {
						r.ToolCalls++
						r.Nodes["n1"].Activity = "working"
					})
				}
			}(w)
		}
		wg.Wait()
	}
}

func BenchmarkCapacityObservationPipeline100Runs(b *testing.B) {
	_, e, ids := setupCapacityRuns(b, 100)
	b.ReportAllocs()
	b.ResetTimer()
	for iter := 0; iter < b.N; iter++ {
		var wg sync.WaitGroup
		for i := 0; i < 10; i++ {
			wg.Add(1)
			go func(shard int) {
				defer wg.Done()
				for _, id := range ids[shard*10 : shard*10+10] {
					for k := 0; k < 5; k++ {
						e.enqueueObservation(id, "n1", domain.TelemetryEvent{
							Category: "tool",
							Name:     "tool.call",
							Phase:    "finish",
							Message:  "step done",
						})
					}
				}
			}(i)
		}
		wg.Wait()
		e.flushAllObservations()
	}
}

func BenchmarkCapacitySharedSSEHub500Subscribers(b *testing.B) {
	_, e, ids := setupCapacityRuns(b, 100)
	const subsPerRun = 5
	chans := make([]<-chan domain.Run, 0, len(ids)*subsPerRun)
	cancels := make([]func(), 0, len(ids)*subsPerRun)
	for _, id := range ids {
		for k := 0; k < subsPerRun; k++ {
			ch, cancel, err := e.Subscribe(id)
			if err != nil {
				b.Fatal(err)
			}
			<-ch
			chans = append(chans, ch)
			cancels = append(cancels, cancel)
		}
	}
	defer func() {
		for _, c := range cancels {
			c()
		}
	}()

	snap := domain.Run{
		ID:       ids[0],
		Status:   "running",
		Revision: 2,
		Nodes:    map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running", Activity: "fast"}},
	}
	b.ReportAllocs()
	b.ResetTimer()
	for iter := 0; iter < b.N; iter++ {
		for rIdx, id := range ids {
			snap.ID = id
			snap.Revision = iter + 2
			e.publishRun(snap)
			base := rIdx * subsPerRun
			for k := 0; k < subsPerRun; k++ {
				<-chans[base+k]
			}
		}
	}
}
