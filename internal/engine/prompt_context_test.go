package engine

import (
	"agentflow/internal/domain"
	"strings"
	"testing"
)

// A role node's brief comes from the role prompt alone: the node's taskPrompt
// (an approval node's "What needs confirmation") never reaches it, while the
// run input and upstream output always do, exactly once.
func TestRunContextReachesRolesAndNodeTaskPromptDoesNot(t *testing.T) {
	t.Parallel()
	wf := domain.WorkflowDefinition{Edges: []domain.WorkflowEdge{{Source: "source", Target: "report"}}}
	node := domain.WorkflowNode{ID: "report", TaskPrompt: "Write English briefing"}
	run := domain.Run{Input: "Verify images, slides, and web pages", Nodes: map[string]*domain.NodeRun{"source": {Output: "Completed upstream research"}}}
	for _, role := range []*domain.AgentDefinition{nil, {Name: "Analyst"}, {Prompt: "Complete analysis"}, {Prompt: "{{input}}\n{{upstream}}"}} {
		got := applyPromptPlaceholders(nil, wf, node, role, run)
		if strings.Contains(got, node.TaskPrompt) || strings.Contains(got, "Instructions for this node") {
			t.Fatalf("node taskPrompt must not reach a role node: %s", got)
		}
		for _, content := range []string{run.Input, "Completed upstream research"} {
			if strings.Count(got, content) != 1 {
				t.Fatalf("run context must appear exactly once (%q): %s", content, got)
			}
		}
	}
}

func TestNodePromptAppendsOnlyToAgentTaskbook(t *testing.T) {
	t.Parallel()
	role := &domain.AgentDefinition{Name: "Shared role", Prompt: "Run general checks"}
	run := domain.Run{}
	first := applyPromptPlaceholders(nil, domain.WorkflowDefinition{}, domain.WorkflowNode{ID: "small", Type: "agent", NodePrompt: "Check small-traffic config only"}, role, run)
	second := applyPromptPlaceholders(nil, domain.WorkflowDefinition{}, domain.WorkflowNode{ID: "large", Type: "agent", NodePrompt: "Check large-traffic config only"}, role, run)
	if !strings.Contains(first, "## Additional instructions for this node\n\nCheck small-traffic config only") || strings.Contains(first, "Check large-traffic config only") {
		t.Fatalf("first node prompt was not isolated: %s", first)
	}
	if !strings.Contains(second, "## Additional instructions for this node\n\nCheck large-traffic config only") || strings.Contains(second, "Check small-traffic config only") {
		t.Fatalf("second node prompt was not isolated: %s", second)
	}
	approval := applyPromptPlaceholders(nil, domain.WorkflowDefinition{}, domain.WorkflowNode{ID: "review", Type: "approval", TaskPrompt: "Confirm results", NodePrompt: "Must not inject"}, role, run)
	if strings.Contains(approval, "Must not inject") {
		t.Fatalf("approval node received execution prompt: %s", approval)
	}
}

func TestPromptArtifactPlaceholderIgnoresStaleArtifacts(t *testing.T) {
	t.Parallel()
	for _, edge := range []domain.WorkflowEdge{
		{Source: "source", Target: "report"},
		{Source: "source", Target: "report", Condition: &domain.WorkflowCondition{Type: "route", Values: []string{"small"}}},
	} {
		wf := domain.WorkflowDefinition{Edges: []domain.WorkflowEdge{edge}}
		node := domain.WorkflowNode{ID: "report"}
		run := domain.Run{WorkflowSnapshot: wf, Nodes: map[string]*domain.NodeRun{
			"source": {Status: "succeeded", Attempt: 2},
		}, Artifacts: []domain.Artifact{
			{NodeID: "source", Attempt: 1, Name: "classification", Content: "old report"},
			{NodeID: "source", Attempt: 2, Name: "classification", Content: "new report"},
		}}
		role := &domain.AgentDefinition{Prompt: "{{artifact.source.classification}}"}
		got := applyPromptPlaceholders(nil, wf, node, role, run)
		if strings.Contains(got, "old report") || !strings.Contains(got, "new report") {
			t.Fatalf("conditional=%t prompt artifact selection = %q", edge.Condition != nil, got)
		}
	}
}
