package engine

import (
	"strings"
	"testing"

	"agentflow/internal/domain"
)

// The web and chatbot send the retry label itself as the reason, and Retry
// falls back to it when the reason is empty, so the timeline and telemetry
// must not print the label twice ("Resume from failure: Resume from failure").
func TestRetryEventDoesNotRepeatRetryLabel(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, nodeID, reason, context string
		wantEvent, wantTelemetry      string
	}{
		{"resume with label as reason", "", "Resume from failure", "", "Resume from failure", "Resume from failure"},
		{"resume without reason", "", "", "", "Resume from failure", "Resume from failure"},
		{"resume with label and context", "", "Resume from failure", "dependencies installed", "Resume from failure\n\nHuman-supplied context:\ndependencies installed", "Resume from failure"},
		// The web's withHumanContext also folds the context into the reason.
		{"web resume with context folded into reason", "", "Resume from failure\n\nHuman-supplied context:\ndependencies installed", "dependencies installed", "Resume from failure\n\nHuman-supplied context:\ndependencies installed", "Resume from failure\n\nHuman-supplied context:\ndependencies installed"},
		{"web rerun with context folded into reason", "first", "Rerun from step\n\nHuman-supplied context:\ncheck upstream first", "check upstream first", "Rerun from step\n\nHuman-supplied context:\ncheck upstream first", "Rerun from step\n\nHuman-supplied context:\ncheck upstream first"},
		{"rerun chosen node with label as reason", "first", "Rerun from step", "", "Rerun from step", "Rerun from step"},
		{"resume with own reason", "", "environment fixed", "", "Resume from failure: environment fixed", "Resume from failure: environment fixed"},
		{"rerun chosen node with own reason", "first", "additional notes", "", "Rerun from step: additional notes", "Rerun from step: additional notes"},
		// The chatbot retry card sends only the failed node, no reason.
		{"chatbot retry of failed node without reason", "second", "", "", "Rerun from step", "Rerun from step"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			e, s := newRecoveryEngine(t)
			e.executeRuns = false
			wf := domain.WorkflowDefinition{ID: "retry-label", Nodes: []domain.WorkflowNode{{ID: "first"}, {ID: "second"}}, Edges: []domain.WorkflowEdge{{ID: "first-second", Source: "first", Target: "second", When: "success"}}}
			run := domain.Run{ID: "run-retry-label", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "failed", Nodes: map[string]*domain.NodeRun{
				"first":  {NodeID: "first", Status: "succeeded"},
				"second": {NodeID: "second", Status: "failed", Error: "boom"},
			}}
			if err := s.PutRun(run); err != nil {
				t.Fatal(err)
			}
			if err := e.Retry(run.ID, tc.nodeID, tc.reason, tc.context); err != nil {
				t.Fatalf("retry: %v", err)
			}
			got, _ := s.Run(run.ID)
			var event, telemetry string
			for _, ev := range got.Events {
				if ev.Type == "node.retry_requested" {
					event = ev.Message
				}
			}
			for _, item := range got.Telemetry {
				if item.Name == "node.retry_requested" {
					telemetry = item.Message
				}
			}
			if event != tc.wantEvent {
				t.Fatalf("retry event = %q, want %q", event, tc.wantEvent)
			}
			if telemetry != tc.wantTelemetry {
				t.Fatalf("retry telemetry = %q, want %q", telemetry, tc.wantTelemetry)
			}
			retried := tc.nodeID
			if retried == "" {
				retried = "second"
			}
			if feedback := got.Nodes[retried].Feedback; feedback != "" && strings.Count(feedback, "Human-supplied context:") > 1 {
				t.Fatalf("node feedback repeats the human context: %q", feedback)
			}
		})
	}
}

// Reject and retry from the web both send the context twice: folded into the
// reason by withHumanContext and on its own.
func TestComposeHumanFeedbackKeepsFoldedContextOnce(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ reason, context, want string }{
		{"verification failed\n\nHuman-supplied context:\nfix unit tests first", "fix unit tests first", "verification failed\n\nHuman-supplied context:\nfix unit tests first"},
		{"verification failed", "fix unit tests first", "verification failed\n\nHuman-supplied context:\nfix unit tests first"},
		{"", "fix unit tests first", "Human-supplied context:\nfix unit tests first"},
		{"verification failed", "", "verification failed"},
		// Only a block that ends the reason counts as already folded in.
		{"Human-supplied context:\nfix unit tests first\nsomething else", "fix unit tests first", "Human-supplied context:\nfix unit tests first\nsomething else\n\nHuman-supplied context:\nfix unit tests first"},
	} {
		if got := composeHumanFeedback(tc.reason, tc.context); got != tc.want {
			t.Errorf("composeHumanFeedback(%q, %q) = %q, want %q", tc.reason, tc.context, got, tc.want)
		}
	}
}
