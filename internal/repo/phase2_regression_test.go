package repo

import (
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

func TestPutRunSkipsUnchangedNodesAndBatchesTelemetryAndLogs(t *testing.T) {
	t.Parallel()
	s, run := seedPhase2PutRunFixture(t)

	// Seed initial telemetry & logs so we also verify existing sequences are skipped.
	now := time.Now().UTC()
	run.TelemetrySequence = 2
	run.Telemetry = []domain.TelemetryEvent{
		{ID: "obs-init-1", RunID: run.ID, NodeID: "node-9", Sequence: 1, Timestamp: now, Category: "tool", Name: "tool.call", Message: "init1"},
		{ID: "obs-init-2", RunID: run.ID, NodeID: "node-9", Sequence: 2, Timestamp: now, Category: "tool", Name: "tool.call", Message: "init2"},
	}
	run.LogSequence = 1
	run.Logs = []domain.LogRecord{
		{ID: "log-init-1", Sequence: 1, Timestamp: now, Level: "info", Stream: "worker", Body: "init"},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}
	run, _ = s.Run(run.ID)

	var nodeWrites, telWrites, logWrites atomic.Int64
	if err := s.DB.Callback().Create().After("gorm:create").Register("lf002_reg_c", func(tx *gorm.DB) {
		switch tx.Statement.Table {
		case "run_nodes":
			nodeWrites.Add(1)
		case "run_telemetry":
			telWrites.Add(1)
		case "run_logs":
			logWrites.Add(1)
		}
	}); err != nil {
		t.Fatal(err)
	}

	// Mutate only node-9 and append 16 telemetry + 8 logs.
	for i := 0; i < 16; i++ {
		run.TelemetrySequence++
		run.Telemetry = append(run.Telemetry, domain.TelemetryEvent{
			ID:        fmt.Sprintf("obs-new-%d", i),
			RunID:     run.ID,
			NodeID:    "node-9",
			Sequence:  run.TelemetrySequence,
			Timestamp: now,
			Category:  "tool",
			Name:      "tool.call",
			Message:   "Read",
		})
	}
	for i := 0; i < 8; i++ {
		run.LogSequence++
		run.Logs = append(run.Logs, domain.LogRecord{
			ID:        fmt.Sprintf("log-new-%d", i),
			Sequence:  run.LogSequence,
			Timestamp: now,
			Level:     "info",
			Stream:    "worker",
			Body:      "line",
		})
	}
	run.ToolCalls += 8
	run.Nodes["node-9"].ToolCalls += 8

	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}

	if got := nodeWrites.Load(); got != 1 {
		t.Fatalf("expected 1 dirty run_nodes write, got %d", got)
	}
	if got := telWrites.Load(); got != 1 {
		t.Fatalf("expected 1 batched run_telemetry write, got %d", got)
	}
	if got := logWrites.Load(); got != 1 {
		t.Fatalf("expected 1 batched run_logs write, got %d", got)
	}

	reloaded, ok := s.Run(run.ID)
	if !ok {
		t.Fatal("failed to reload run")
	}
	if len(reloaded.Telemetry) != 18 || len(reloaded.Logs) != 9 || reloaded.Nodes["node-9"].ToolCalls != 8 {
		t.Fatalf("unexpected reloaded run: tel=%d logs=%d node9.ToolCalls=%d",
			len(reloaded.Telemetry), len(reloaded.Logs), reloaded.Nodes["node-9"].ToolCalls)
	}
}
