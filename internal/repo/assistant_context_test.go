package repo

import (
	"agentflow/internal/domain"
	"encoding/json"
	"testing"
	"time"
)

func TestAssistantParticipantsLegacyProjectionAndBranches(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	owner := int64(100)
	peer := int64(101)
	messages := []domain.AssistantMessage{{Role: "user", Content: "first", AuthorID: owner, AuthorName: "alice"}, {Role: "assistant", AuthorID: 900, Content: "AI"}, {Role: "user", Content: "second", AuthorID: peer, AuthorName: "bob"}, {Role: "user", Content: "follow up", AuthorID: owner}, {Role: "user", AuthorID: 102, Trigger: "group_followup", Content: "system continuation"}, {Role: "user", AuthorID: 103, Content: "Confirmed and executed issues_save. Please verify the save receipt for this draft and continue the original request; auto-confirmed"}, {Role: "user", Content: "unknown history"}}
	s := domain.AssistantSession{ID: RunAssistantSessionID("participants"), Shared: true, RunID: "participants", ProjectID: "p", Messages: messages}
	if err := st.PutAssistantSession(owner, s); err != nil {
		t.Fatal(err)
	}
	got, _ := st.AssistantSession(owner, s.ID)
	if len(got.Participants) != 2 || !got.UnknownParticipants {
		t.Fatalf("bad participants: %+v", got)
	}
	// Simulate a pre-summary payload without changing history or running a migration.
	payload := map[string]any{}
	raw, _ := json.Marshal(got)
	_ = json.Unmarshal(raw, &payload)
	delete(payload, "participants")
	delete(payload, "participantsVersion")
	delete(payload, "unknownParticipants")
	if err := st.DB.Table("assistant_sessions").Where("id = ?", s.ID).Update("payload", mustJSON(payload)).Error; err != nil {
		t.Fatal(err)
	}
	listed := st.ListSharedAssistantSessions()
	if len(listed) != 1 || len(listed[0].Participants) != 2 || !listed[0].UnknownParticipants || listed[0].Messages != nil {
		t.Fatalf("legacy summary wrong: %+v", listed)
	}
	branch := domain.AssistantSession{ID: "sop-branch-people", Shared: true, RunID: s.RunID, ProjectID: "p", UserID: owner, ParentSessionID: s.ID, RootSessionID: s.ID, Messages: messages[:2]}
	source, _ := st.AssistantSession(owner, s.ID)
	if err := st.CreateAssistantSessionBranch(source, branch); err != nil {
		t.Fatal(err)
	}
	saved, _ := st.AssistantSession(owner, branch.ID)
	if len(saved.Participants) != 1 || saved.Participants[0].ID != owner {
		t.Fatal("branch inherited later participants", saved.Participants)
	}
	// An empty chat has no participants, including its creator.
	_ = st.PutAssistantSession(owner, domain.AssistantSession{ID: "empty"})
	empty, _ := st.AssistantSession(owner, "empty")
	if len(empty.Participants) != 0 {
		t.Fatal(empty.Participants)
	}
}
func TestAssistantIssueBindingSerializesWithGeneration(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	_ = st.PutAssistantSession(10, domain.AssistantSession{ID: "issue-lock", ProjectID: "p"})
	old, _ := st.AssistantSession(10, "issue-lock")
	saved, err := st.SetAssistantSessionIssue(10, old.ID, "issue", old.UpdatedAt)
	if err != nil || saved.IssueID != "issue" {
		t.Fatal(err, saved)
	}
	if _, err := st.SetAssistantSessionIssue(10, old.ID, "", old.UpdatedAt); err == nil {
		t.Fatal("stale update accepted")
	}
	if err := st.BeginAssistantGeneration(domain.AssistantGeneration{ID: "new-issue-g", SessionID: old.ID, UserID: 10, Status: "running", StartedAt: time.Now()}, saved); err != nil {
		t.Fatal(err)
	}
	current, _ := st.AssistantSession(10, old.ID)
	if _, err := st.SetAssistantSessionIssue(10, old.ID, "", current.UpdatedAt); err == nil {
		t.Fatal("changed active context")
	}
}
