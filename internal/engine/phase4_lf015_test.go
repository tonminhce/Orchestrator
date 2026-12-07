package engine

import (
	"fmt"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
)

func TestPhase4LF015FlushRunObservationsIsolatesUnrelatedRuns(t *testing.T) {
	st, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	e := New(st, runtime.NewManager(t.TempDir()))

	for _, id := range []string{"run-iso-a", "run-iso-b"} {
		if err := st.PutRun(domain.Run{
			ID:     id,
			Status: "running",
			Nodes:  map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running", Attempt: 1}},
		}); err != nil {
			t.Fatal(err)
		}
	}

	e.enqueueObservation("run-iso-a", "n1", domain.TelemetryEvent{Category: "tool", Name: "tool.call", Message: "a-1"})
	e.enqueueObservation("run-iso-b", "n1", domain.TelemetryEvent{Category: "tool", Name: "tool.call", Message: "b-1"})

	e.flushRunObservations("run-iso-a")

	gotA, ok := st.RunState("run-iso-a")
	if !ok || gotA.TelemetrySequence != 1 {
		t.Fatalf("run-iso-a not flushed cleanly: ok=%v seq=%d", ok, gotA.TelemetrySequence)
	}
	gotB, ok := st.RunState("run-iso-b")
	if !ok || gotB.TelemetrySequence != 0 {
		t.Fatalf("run-iso-b should not be flushed by flushRunObservations(run-iso-a): ok=%v seq=%d", ok, gotB.TelemetrySequence)
	}
	ids := e.pendingObservationRunIDs()
	if len(ids) != 1 || ids[0] != "run-iso-b" {
		t.Fatalf("pendingObservationRunIDs = %v, want [run-iso-b]", ids)
	}
	e.flushAllObservations()
	gotB, _ = st.RunState("run-iso-b")
	if gotB.TelemetrySequence != 1 {
		t.Fatalf("run-iso-b telemetry seq after flushAll = %d, want 1", gotB.TelemetrySequence)
	}
}

func TestPhase4LF015RestorePendingObservationsPreservesFIFOOrder(t *testing.T) {
	e := &Engine{}
	e.enqueueObservation("r1", "n1", domain.TelemetryEvent{Message: "first"})
	e.enqueueObservation("r1", "n1", domain.TelemetryEvent{Message: "second"})
	taken := e.takePendingObservations("r1")
	if len(taken) != 2 || e.obsPendingTotal != 0 {
		t.Fatalf("taken=%d total=%d", len(taken), e.obsPendingTotal)
	}
	e.enqueueObservation("r1", "n1", domain.TelemetryEvent{Message: "third"})
	e.restorePendingObservations("r1", taken)
	if e.obsPendingTotal != 3 {
		t.Fatalf("obsPendingTotal = %d, want 3", e.obsPendingTotal)
	}
	merged := e.takePendingObservations("r1")
	if len(merged) != 3 || merged[0].event.Message != "first" || merged[1].event.Message != "second" || merged[2].event.Message != "third" {
		t.Fatalf("merged order unexpected: %+v", merged)
	}
	if e.obsPendingTotal != 0 {
		t.Fatalf("obsPendingTotal after drain = %d, want 0", e.obsPendingTotal)
	}
}

func TestPhase4LF015FlushAllMultiRunBoundedConcurrency(t *testing.T) {
	st, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	e := New(st, runtime.NewManager(t.TempDir()))

	const numRuns = 12
	for i := 0; i < numRuns; i++ {
		id := fmt.Sprintf("multi-run-%02d", i)
		if err := st.PutRun(domain.Run{
			ID:     id,
			Status: "running",
			Nodes:  map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running", Attempt: 1}},
		}); err != nil {
			t.Fatal(err)
		}
		e.enqueueObservation(id, "n1", domain.TelemetryEvent{Category: "tool", Name: "tool.call", Message: "ev-1"})
		e.enqueueObservation(id, "n1", domain.TelemetryEvent{Category: "tool", Name: "tool.call", Message: "ev-2"})
	}
	e.flushAllObservations()
	for i := 0; i < numRuns; i++ {
		id := fmt.Sprintf("multi-run-%02d", i)
		got, ok := st.RunState(id)
		if !ok || got.TelemetrySequence != 2 {
			t.Fatalf("%s seq = %d (ok=%v), want 2", id, got.TelemetrySequence, ok)
		}
	}
	if len(e.pendingObservationRunIDs()) != 0 || e.obsPendingTotal != 0 {
		t.Fatalf("pending queue not empty after flushAll: total=%d ids=%v", e.obsPendingTotal, e.pendingObservationRunIDs())
	}
}

func BenchmarkTakePendingObservations200Runs(b *testing.B) {
	runIDs := make([]string, 200)
	for i := range runIDs {
		runIDs[i] = fmt.Sprintf("bench-run-%03d", i)
	}
	e := &Engine{obsPending: make(map[string][]pendingObservation, 200)}
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		for _, id := range runIDs {
			for k := 0; k < 20; k++ {
				e.enqueueObservation(id, "n1", domain.TelemetryEvent{Message: "delta"})
			}
		}
		for _, id := range runIDs {
			_ = e.takePendingObservations(id)
		}
	}
}
