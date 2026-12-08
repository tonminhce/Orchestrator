package domain

import (
	"strings"
	"testing"
)

func TestValidateWorkflowRejectTargets(t *testing.T) {
	chain := func(rejectTo string) WorkflowDefinition {
		return WorkflowDefinition{
			Nodes: []WorkflowNode{{ID: "a", Name: "Implement"}, {ID: "g", Name: "Gate", RejectTo: rejectTo}, {ID: "b", Name: "Acceptance"}, {ID: "x", Name: "Bypass"}},
			Edges: []WorkflowEdge{{Source: "a", Target: "g"}, {Source: "g", Target: "b"}},
		}
	}
	if err := ValidateWorkflowRejectTargets(chain("a")); err != nil {
		t.Fatalf("upstream target must pass: %v", err)
	}
	if err := ValidateWorkflowRejectTargets(chain("")); err != nil {
		t.Fatalf("no target must pass: %v", err)
	}
	for target, want := range map[string]string{"b": "is not upstream", "g": "cannot reject back to itself", "x": "is not upstream", "ghost": "does not exist"} {
		err := ValidateWorkflowRejectTargets(chain(target))
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("rejectTo=%s: err=%v, want %q", target, err, want)
		}
	}
	// Ancestors across several hops and a diamond still count.
	wf := WorkflowDefinition{
		Nodes: []WorkflowNode{{ID: "s"}, {ID: "l"}, {ID: "r"}, {ID: "j", RejectTo: "s"}},
		Edges: []WorkflowEdge{{Source: "s", Target: "l"}, {Source: "s", Target: "r"}, {Source: "l", Target: "j"}, {Source: "r", Target: "j"}},
	}
	if err := ValidateWorkflowRejectTargets(wf); err != nil {
		t.Fatalf("multi-hop ancestor must pass: %v", err)
	}
}
