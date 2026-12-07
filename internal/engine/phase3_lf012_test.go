package engine

import (
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

func TestObserveDoesNotQueryDatabaseSynchronouslyAndDropsTerminalOnFlush(t *testing.T) {
	t.Parallel()
	e, s := newRecoveryEngine(t)
	now := time.Now().UTC()
	for _, r := range []domain.Run{
		{ID: "obs-live", WorkflowID: "wf", Status: "running", CreatedAt: now, UpdatedAt: now, Nodes: map[string]*domain.NodeRun{"a": {NodeID: "a", Status: "running"}}},
		{ID: "obs-dead", WorkflowID: "wf", Status: "failed", CreatedAt: now, UpdatedAt: now, Nodes: map[string]*domain.NodeRun{"a": {NodeID: "a", Status: "failed"}}},
	} {
		if err := s.PutRun(r); err != nil {
			t.Fatal(err)
		}
	}

	var queries atomic.Int64
	if err := s.DB.Callback().Query().After("gorm:query").Register("lf012_obs_q", func(*gorm.DB) {
		queries.Add(1)
	}); err != nil {
		t.Fatal(err)
	}

	for i := 0; i < 50; i++ {
		e.observe("obs-live", "a", domain.TelemetryEvent{Category: "tool", Name: "tool.call", Message: "Read"})
	}
	if q := queries.Load(); q != 0 {
		t.Fatalf("expected 0 synchronous DB queries in observe(), got %d", q)
	}

	// Terminal run observations are still dropped on flush, except sandbox.closed.
	e.observe("obs-dead", "a", domain.TelemetryEvent{Category: "tool", Name: "tool.call", Message: "ghost"})
	e.flushAllObservations()
	dead, _ := s.Run("obs-dead")
	if dead.TelemetrySequence != 0 {
		t.Fatalf("expected terminal observation to be dropped on flush, got seq=%d", dead.TelemetrySequence)
	}

	e.observe("obs-dead", "", domain.TelemetryEvent{Category: "sandbox", Name: "sandbox.closed", Message: "closed"})
	e.flushAllObservations()
	dead, _ = s.Run("obs-dead")
	if dead.TelemetrySequence != 1 {
		t.Fatalf("expected sandbox.closed to persist on terminal run, got seq=%d", dead.TelemetrySequence)
	}
}
