package domain

import (
	"strings"
	"testing"
)

func TestSOPReportIncludesAllNodeTypesAndAIContributions(t *testing.T) {
	run := Run{WorkflowSnapshot: WorkflowDefinition{Name: "Delivery", Nodes: []WorkflowNode{{ID: "a", Name: "Requirement analysis", Type: "agent"}, {ID: "s", Name: "Script verification", Type: "script"}, {ID: "g", Name: "Human approval", Type: "approval"}, {ID: "skip", Name: "Fallback plan", Type: "agent"}}}, Nodes: map[string]*NodeRun{"a": {Status: "succeeded", Output: "```notification\n{\"title\":\"Single node title\",\"summary\":\"Acceptance criteria clarified\",\"body\":\"Acceptance criteria clarified\"}\n```"}, "s": {Status: "succeeded", Output: "Tests passed"}, "g": {Status: "succeeded"}, "skip": {Status: "skipped"}}}
	result := BuildWorkflowNotificationResult(run)
	content, source, err := RenderNotification(NotificationBinding{Scope: "run", Events: []string{"succeeded"}, ContentMode: "ai"}, NotificationContext{SourceType: "run", Result: result, Values: map[string]string{"status": "LOOP completed"}})
	if err != nil || source != "ai" {
		t.Fatalf("%s %v", source, err)
	}
	for _, want := range []string{"Delivery · LOOP completed", "Requirement analysis (Completed)", "Acceptance criteria clarified", "Script verification (Completed)", "Tests passed", "Human approval (Completed)", "Fallback plan (Skipped)"} {
		if !strings.Contains(content, want) {
			t.Fatalf("missing %q: %s", want, content)
		}
	}
	if strings.Contains(content, "Single node title") {
		t.Fatal("report reused a single node title")
	}
}
func TestWorkflowReportLegacyBindingPrecedence(t *testing.T) {
	w := WorkflowDefinition{Notifications: []NotificationBinding{{BotID: "b", Scope: "run", Events: []string{"succeeded"}, Template: "new"}}, Nodes: []WorkflowNode{{Notifications: []NodeNotification{{BotID: "b", Scope: "run", Events: []string{"succeeded"}, Template: "old"}}}}}
	bindings := WorkflowNotifications(w)
	if len(bindings) != 1 || bindings[0].Template != "new" {
		t.Fatalf("%+v", bindings)
	}
}
