package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
)

func benchmarkStreamRunFixture() domain.Run {
	now := time.Now().UTC()
	nodes := make(map[string]*domain.NodeRun, 8)
	wfNodes := make([]domain.WorkflowNode, 0, 8)
	for i := 0; i < 8; i++ {
		id := fmt.Sprintf("n-%d", i)
		wfNodes = append(wfNodes, domain.WorkflowNode{
			ID:      id,
			Name:    "Node " + id,
			Type:    "agent",
			Command: "echo hi",
		})
		nodes[id] = &domain.NodeRun{
			NodeID:     id,
			Status:     "succeeded",
			Attempt:    1,
			Output:     strings.Repeat("line\n", 100),
			Activity:   "done",
			StartedAt:  now.Add(-time.Minute),
			FinishedAt: now,
		}
	}
	tel := make([]domain.TelemetryEvent, 0, 20)
	logs := make([]domain.LogRecord, 0, 20)
	for i := 1; i <= 20; i++ {
		tel = append(tel, domain.TelemetryEvent{
			ID:        fmt.Sprintf("t-%d", i),
			RunID:     "stream-bench",
			NodeID:    "n-7",
			Sequence:  int64(i),
			Timestamp: now,
			Category:  "tool",
			Name:      "tool.call",
			Message:   "Running go test ./internal/engine",
		})
		logs = append(logs, domain.LogRecord{
			ID:        fmt.Sprintf("l-%d", i),
			Sequence:  int64(i),
			Timestamp: now,
			Level:     "info",
			Stream:    "worker",
			Body:      "Running step output line",
		})
	}
	return domain.Run{
		ID:                "stream-bench",
		WorkflowID:        "wf-stream",
		Status:            "running",
		Revision:          42,
		Input:             "Implement feature X",
		WorkflowSnapshot:  domain.WorkflowDefinition{ID: "wf-stream", Name: "Stream", Nodes: wfNodes},
		Nodes:             nodes,
		Telemetry:         tel,
		TelemetrySequence: 20,
		Logs:              logs,
		LogSequence:       20,
	}
}

func BenchmarkStreamRunFrameEncoding20Subscribers(b *testing.B) {
	run := benchmarkStreamRunFixture()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for sub := 0; sub < 20; sub++ {
			after := int64(15)
			logsAfter := int64(15)
			delta := make([]domain.TelemetryEvent, 0)
			logDelta := make([]domain.LogRecord, 0)
			for _, event := range run.Telemetry {
				if event.Sequence > after {
					delta = append(delta, slimTelemetryEvent(event))
				}
			}
			for _, record := range run.Logs {
				if record.Sequence > logsAfter {
					logDelta = append(logDelta, slimLogRecord(record))
				}
			}
			live := publicLiveRun(run)
			raw, _ := json.Marshal(map[string]any{"run": live, "telemetryDelta": delta, "logDelta": logDelta})
			_, _ = fmt.Fprintf(io.Discard, "id: %d\nevent: run\ndata: %s\n\n", live.Revision, raw)
		}
	}
}

func BenchmarkClipRunTextShortStrings(b *testing.B) {
	sample := "Short status message without truncation needed"
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		_ = clipRunText(sample, 300)
	}
}
