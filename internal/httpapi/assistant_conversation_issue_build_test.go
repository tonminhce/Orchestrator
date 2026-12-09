package httpapi

import (
	"slices"
	"strings"
	"testing"

	"agentflow/internal/domain"
)

func TestConversationRequirementIssueDefaults(t *testing.T) {
	s := &AgentToolSession{ProjectID: "p", UserID: 7, User: domain.User{LoginName: "alice", ChineseName: " Alice "}, ChatSessionID: "chat-1"}
	run := domain.Run{ID: "ws-1", Repositories: []domain.RepositoryContext{{RepositoryID: "repo-web"}, {Name: "no-id"}, {RepositoryID: "repo-api"}}}
	issue := conversationRequirementIssue(s, run, domain.AssistantSession{Title: "Fix login page"}, conversationRequirement{Title: "Fix login page copy", Description: "Button copy is wrong"})

	if !strings.HasPrefix(issue.ID, "issue-") || issue.ProjectID != "p" || issue.Title != "Fix login page copy" || issue.Description != "Button copy is wrong" {
		t.Fatalf("identity fields = %+v", issue)
	}
	if issue.Status != "in_progress" || issue.Priority != "medium" || issue.Kind != "requirement" || issue.Source != "local" || issue.AutomationState != "ignored" {
		t.Fatalf("default fields = %+v", issue)
	}
	if issue.AssigneeUserID != 7 || issue.ConversationSessionID != "chat-1" {
		t.Fatalf("owner fields = %+v", issue)
	}
	if !slices.Equal(issue.RepositoryIDs, []string{"repo-web", "repo-api"}) || issue.RepositoryID != "repo-web" {
		t.Fatalf("repositories = %v / %q", issue.RepositoryIDs, issue.RepositoryID)
	}
	if len(issue.Operations) != 1 {
		t.Fatalf("operations = %+v", issue.Operations)
	}
	op := issue.Operations[0]
	if op.Actor != "Alice" || op.ActorUserID != 7 || op.Action != "create" || op.At.IsZero() {
		t.Fatalf("operation = %+v", op)
	}
	if !strings.Contains(op.Detail, "Fix login page") || !strings.Contains(op.Detail, "ws-1") {
		t.Fatalf("detail = %q", op.Detail)
	}
}

func TestConversationRequirementIssueFallbacks(t *testing.T) {
	s := &AgentToolSession{ProjectID: "p", UserID: 7, User: domain.User{LoginName: "alice", ChineseName: "  "}}
	long := strings.Repeat("é", 250)
	issue := conversationRequirementIssue(s, domain.Run{ID: "ws-2"}, domain.AssistantSession{Title: "  "}, conversationRequirement{Title: long})

	if issue.Title != truncateRunes(long, 200) {
		t.Fatalf("title must be truncated to 200 runes, got %d", len([]rune(issue.Title)))
	}
	if issue.RepositoryIDs != nil || issue.RepositoryID != "" {
		t.Fatalf("a run without repositories must not set any: %v / %q", issue.RepositoryIDs, issue.RepositoryID)
	}
	op := issue.Operations[0]
	if op.Actor != "alice" {
		t.Fatalf("actor must fall back to the login name, got %q", op.Actor)
	}
	if op.Detail == "" || !strings.Contains(op.Detail, "ws-2") {
		t.Fatalf("detail = %q", op.Detail)
	}

	titled := conversationRequirementIssue(s, domain.Run{ID: "ws-3"}, domain.AssistantSession{Title: strings.Repeat("é", 50)}, conversationRequirement{Title: "t"})
	trunc := truncateRunes(strings.Repeat("é", 50), 40)
	if got := titled.Operations[0].Detail; !strings.Contains(got, trunc) || strings.Contains(got, strings.Repeat("é", 41)) || !strings.Contains(got, "ws-3") {
		t.Fatalf("detail = %q, want truncated title %q and ws-3", got, trunc)
	}
}
