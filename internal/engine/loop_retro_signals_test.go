package engine

import (
	"errors"
	"reflect"
	"strings"
	"testing"

	"agentflow/internal/domain"
)

func loopRetroSignalRun() domain.Run {
	executor := domain.TelemetrySource{Layer: "executor"}
	return domain.Run{Telemetry: []domain.TelemetryEvent{
		{NodeID: "node", Category: "process", Name: "process.finished", Source: executor, Message: "ok"},
		{NodeID: "node", Category: "process", Name: "process.finished", Source: executor, Message: "execution failed"},
		{NodeID: "node", Name: "agent.loop", Message: "round 1"},
		{NodeID: "node", Category: "tool", Name: "tool.call", Phase: "finish"},
		{NodeID: "node", Category: "tool", Name: "tool.call", Phase: "start"},
		{NodeID: "node", Category: "verification", Name: "process.finished", Level: "error"},
		{NodeID: "node", Name: "agent.completed"},
		{NodeID: "node", Category: "process", Name: "process.finished", Source: executor, Message: "ok"},
		{NodeID: "node", Category: "verification", Name: "process.finished", Level: "info"},
		{NodeID: "node", Name: "agent.loop", Message: "round 2"},
		{NodeID: "other", Name: "agent.completed"},
		{NodeID: "other", Name: "agent.loop", Message: "other node"},
		{NodeID: "other", Category: "tool", Name: "tool.call", Phase: "finish"},
	}}
}

func TestCollectLoopRetroSignalsCountsOnlyTheNode(t *testing.T) {
	got := collectLoopRetroSignals(loopRetroSignalRun(), "node")
	want := loopRetroSignals{
		completed:     1,
		missingResult: 1, // the executor finish after agent.completed no longer counts
		gatePass:      1,
		gateFail:      1,
		loopStarts:    2,
		toolFinishes:  1,
		loopIssues:    []string{"- Loop: round 1", "- Loop: round 2"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("signals = %+v, want %+v", got, want)
	}
	if empty := collectLoopRetroSignals(loopRetroSignalRun(), "missing"); !reflect.DeepEqual(empty, loopRetroSignals{}) {
		t.Fatalf("unknown node signals = %+v, want zero", empty)
	}
}

func TestBuildLoopRetroRendersCollectedSignals(t *testing.T) {
	body := buildLoopRetro(loopRetroSignalRun(), "node", 2, errors.New("gate failed"), "loop")
	for _, want := range []string{
		"- agent.completed: 1\n- Gate pass / fail: 1 / 1\n- Tool calls (finish): 1\n- Self-correction entries: 2\n",
		"## Issues\n\n- Loop: round 1\n- Loop: round 2\n- Executor exited 0 without `agent.completed` (possible max-turns hit or protocol interruption)\n",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("retro missing %q:\n%s", want, body)
		}
	}
}
