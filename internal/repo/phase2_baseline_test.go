package repo

import (
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

func seedPhase2PutRunFixture(tb testing.TB) (*Store, domain.Run) {
	tb.Helper()
	s, err := OpenTest()
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { s.Close() })

	wfNodes := make([]domain.WorkflowNode, 0, 10)
	runNodes := make(map[string]*domain.NodeRun, 10)
	bigOut := strings.Repeat("output-line-0123456789abcdef\n", 140) // ~4KB
	prompt := strings.Repeat("instruction ", 150)                      // ~1.8KB each -> ~18KB snapshot
	for i := 0; i < 10; i++ {
		nid := fmt.Sprintf("node-%d", i)
		wfNodes = append(wfNodes, domain.WorkflowNode{
			ID:      nid,
			Name:    "Step " + nid,
			Type:    "agent",
			Command: prompt,
		})
		runNodes[nid] = &domain.NodeRun{
			NodeID:  nid,
			Status:  "succeeded",
			Attempt: 1,
			Output:  bigOut,
		}
	}
	runNodes["node-9"].Status = "running"
	run := domain.Run{
		ID:               "lf002-run",
		WorkflowID:       "wf-lf002",
		Status:           "running",
		WorkflowSnapshot: domain.WorkflowDefinition{ID: "wf-lf002", Name: "LF002", Nodes: wfNodes},
		Nodes:            runNodes,
		Artifacts: []domain.Artifact{{
			ID:        "art-1",
			RunID:     "lf002-run",
			NodeID:    "node-0",
			Attempt:   1,
			Name:      "plan.md",
			Path:      "plan.md",
			MediaType: "text/markdown",
			Content:   "# Plan\n",
			Size:      7,
		}},
	}
	if err := s.PutRun(run); err != nil {
		tb.Fatal(err)
	}
	loaded, ok := s.RunState(run.ID)
	if !ok {
		tb.Fatal("failed to load seeded run")
	}
	return s, loaded
}

func TestPhase2LF002BaselineMeasurements(t *testing.T) {
	s, run := seedPhase2PutRunFixture(t)

	var queries, creates, updates, raws atomic.Int64
	if err := s.DB.Callback().Query().After("gorm:query").Register("lf002_q", func(*gorm.DB) { queries.Add(1) }); err != nil {
		t.Fatal(err)
	}
	if err := s.DB.Callback().Create().After("gorm:create").Register("lf002_c", func(*gorm.DB) { creates.Add(1) }); err != nil {
		t.Fatal(err)
	}
	if err := s.DB.Callback().Update().After("gorm:update").Register("lf002_u", func(*gorm.DB) { updates.Add(1) }); err != nil {
		t.Fatal(err)
	}
	if err := s.DB.Callback().Raw().After("gorm:raw").Register("lf002_r", func(*gorm.DB) { raws.Add(1) }); err != nil {
		t.Fatal(err)
	}

	now := time.Now().UTC()
	for i := 1; i <= 16; i++ {
		run.TelemetrySequence++
		run.Telemetry = append(run.Telemetry, domain.TelemetryEvent{
			ID:        fmt.Sprintf("obs-%d", i),
			RunID:     run.ID,
			NodeID:    "node-9",
			Sequence:  run.TelemetrySequence,
			Timestamp: now,
			Category:  "tool",
			Name:      "tool.call",
			Message:   "Read file",
		})
	}
	for i := 1; i <= 8; i++ {
		run.LogSequence++
		run.Logs = append(run.Logs, domain.LogRecord{
			ID:        fmt.Sprintf("log-%d", i),
			Sequence:  run.LogSequence,
			Timestamp: now,
			Level:     "info",
			Stream:    "worker",
			Body:      "log line",
		})
	}
	run.ToolCalls += 8
	run.Nodes["node-9"].ToolCalls += 8

	queries.Store(0)
	creates.Store(0)
	updates.Store(0)
	raws.Store(0)

	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}
	total := queries.Load() + creates.Load() + updates.Load() + raws.Load()
	t.Logf("METRIC LF-002 (1 dirty node + 16 telemetry + 8 logs): totalStmts=%d queries=%d creates=%d updates=%d raws=%d",
		total, queries.Load(), creates.Load(), updates.Load(), raws.Load())
}

func BenchmarkPutRunObservationFlush(b *testing.B) {
	s, run := seedPhase2PutRunFixture(b)
	now := time.Now().UTC()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		run.TelemetrySequence++
		run.Telemetry = append(run.Telemetry, domain.TelemetryEvent{
			ID:        fmt.Sprintf("obs-b-%d", i),
			RunID:     run.ID,
			NodeID:    "node-9",
			Sequence:  run.TelemetrySequence,
			Timestamp: now,
			Category:  "tool",
			Name:      "tool.call",
			Message:   "Read file",
		})
		if len(run.Telemetry) > 80 {
			run.Telemetry = run.Telemetry[len(run.Telemetry)-80:]
		}
		run.LogSequence++
		run.Logs = append(run.Logs, domain.LogRecord{
			ID:        fmt.Sprintf("log-b-%d", i),
			Sequence:  run.LogSequence,
			Timestamp: now,
			Level:     "info",
			Stream:    "worker",
			Body:      "log line",
		})
		if len(run.Logs) > 80 {
			run.Logs = run.Logs[len(run.Logs)-80:]
		}
		run.ToolCalls++
		run.Nodes["node-9"].ToolCalls++
		if err := s.PutRun(run); err != nil {
			b.Fatal(err)
		}
		run.Revision++
	}
}
