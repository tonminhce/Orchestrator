package httpapi

import (
	"testing"

	"agentflow/internal/domain"
)

// A conversation workspace has no nodes. Before issue #124 a failed clone or
// image build therefore left problems empty and the run looked merely idle.
func TestAssistantRunProblemsReportWorkspacePreparationFailures(t *testing.T) {
	workspace := func(events ...domain.RunEvent) domain.Run {
		return domain.Run{ID: "chat", Kind: domain.RunKindWorkspace, Status: "waiting", Nodes: map[string]*domain.NodeRun{}, Events: events}
	}
	ev := func(typ, msg string) domain.RunEvent { return domain.RunEvent{Type: typ, Message: msg} }

	cloneFailed := workspace(
		ev("workspace.clone.started", "Cloning repository web"),
		ev("workspace.clone.progress", "Cloning repository web: Receiving objects: 27%"),
		ev("workspace.clone.failed", "Failed to clone repository web (took 5m0s): repository web clone produced no output for 5m0s, assumed stuck and stopped"),
	)
	got := assistantRunProblems(cloneFailed, "", 300)
	if len(got) != 1 || got[0].Kind != "failed" || got[0].NodeName != "Clone repository" || got[0].Reason != cloneFailed.Events[2].Message {
		t.Fatalf("clone failure = %+v", got)
	}

	// A retry that starts, or a later success, clears the earlier failure.
	retried := workspace(cloneFailed.Events...)
	retried.Events = append(retried.Events, ev("workspace.clone.started", "Cloning repository web"))
	if got := assistantRunProblems(retried, "", 300); len(got) != 0 {
		t.Fatalf("retrying clone still reported: %+v", got)
	}
	recovered := workspace(append(retried.Events, ev("workspace.clone.completed", "Repository web clone completed"))...)
	if got := assistantRunProblems(recovered, "", 300); len(got) != 0 {
		t.Fatalf("recovered clone still reported: %+v", got)
	}

	// Each stage is judged on its own; output follows the order they run in.
	both := workspace(
		ev("workspace.image.failed", "Failed to build sandbox image backend: docker build: signal: killed"),
		ev("workspace.clone.failed", "Failed to clone repository web"),
		ev("workspace.preparation.record_failed", "Not a failed stage"),
	)
	got = assistantRunProblems(both, "", 300)
	if len(got) != 2 || got[0].NodeName != "Clone repository" || got[1].NodeName != "Build sandbox image" {
		t.Fatalf("stage failures = %+v", got)
	}

	// LOOP runs already report through their failed node; the same events must
	// not add a second copy.
	sop := both
	sop.Kind = ""
	if got := assistantRunProblems(sop, "", 300); len(got) != 0 {
		t.Fatalf("LOOP run reported preparation events: %+v", got)
	}
}
