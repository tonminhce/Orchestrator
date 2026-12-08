package repo

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
)

func TestProjectConversationReplyKeepsTitle(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	const owner = int64(91)
	id := fmt.Sprintf("project-title-%d", time.Now().UnixNano())
	// The browser creates the conversation with the first message as its title.
	if err := st.PutAssistantSession(owner, domain.AssistantSession{ID: id, ProjectID: "project-a", Title: "Help me organize loyalty mall requirements"}); err != nil {
		t.Fatal(err)
	}
	pending := domain.AssistantSession{ID: id, ProjectID: "project-a", Title: "Help me organize loyalty mall requirements", Messages: []domain.AssistantMessage{{Role: "user", Content: "Help me organize loyalty mall requirements"}}}
	g := domain.AssistantGeneration{ID: "writer", SessionID: id, UserID: owner, ActorID: owner, Status: "running"}
	if err := st.BeginAssistantGeneration(g, pending); err != nil {
		t.Fatal(err)
	}
	// Shared project replies are saved without a title.
	reply := domain.AssistantSession{ID: id, ProjectID: "project-a", Messages: append(append([]domain.AssistantMessage(nil), pending.Messages...), domain.AssistantMessage{Role: "assistant", Content: "Sounds good"})}
	if err := st.PutAssistantGenerationReply(owner, g.ID, reply); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.AssistantSession(owner, id); got.Title != "Help me organize loyalty mall requirements" {
		t.Fatalf("reply blanked the title: %q", got.Title)
	}
	for _, item := range st.ListAssistantSessions(owner) {
		if item.ID == id && item.Title != "Help me organize loyalty mall requirements" {
			t.Fatalf("history list title = %q", item.Title)
		}
	}
}

func TestAssistantSessionListBackfillsBlankTitles(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	const owner = int64(92)
	prefix := fmt.Sprintf("blank-title-%d", time.Now().UnixNano())
	long := strings.Repeat("a", 40)
	cases := map[string]struct {
		messages []domain.AssistantMessage
		want     string
	}{
		prefix + "-first-user": {[]domain.AssistantMessage{{Role: "assistant", Content: "Welcome"}, {Role: "user", Content: "  Which requirements are in progress?\n"}}, "Which requirements are in progress?"},
		prefix + "-long":       {[]domain.AssistantMessage{{Role: "user", Content: long}}, strings.Repeat("a", 36) + "…"},
		prefix + "-empty":      {nil, "New chat"},
	}
	updated := map[string]time.Time{}
	for id, tc := range cases {
		if err := st.PutAssistantSession(owner, domain.AssistantSession{ID: id, ProjectID: "project-b", Title: "Placeholder", Messages: tc.messages}); err != nil {
			t.Fatal(err)
		}
		// Simulate rows whose title was blanked by an earlier shared reply.
		item, _ := st.AssistantSession(owner, id)
		item.Title = ""
		if err := st.DB.Model(&assistantSessionRow{}).Where("id = ?", id).Updates(map[string]any{"title": "", "payload": mustJSON(item)}).Error; err != nil {
			t.Fatal(err)
		}
		updated[id] = item.UpdatedAt
	}
	seen := 0
	for _, item := range st.ListAssistantSessions(owner) {
		tc, ok := cases[item.ID]
		if !ok {
			continue
		}
		seen++
		if item.Title != tc.want {
			t.Fatalf("%s listed title = %q, want %q", item.ID, item.Title, tc.want)
		}
		stored, _ := st.AssistantSession(owner, item.ID)
		if stored.Title != tc.want {
			t.Fatalf("%s stored title = %q, want %q", item.ID, stored.Title, tc.want)
		}
		if !stored.UpdatedAt.Equal(updated[item.ID]) {
			t.Fatalf("%s backfill changed updated_at: %s -> %s", item.ID, updated[item.ID], stored.UpdatedAt)
		}
	}
	if seen != len(cases) {
		t.Fatalf("listed %d of %d sessions", seen, len(cases))
	}
}

func TestGeneratedTitleSurvivesPromptRewrite(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	const owner = int64(93)
	id := fmt.Sprintf("generated-title-%d", time.Now().UnixNano())
	prompt := strings.Repeat("r", 20)
	if err := st.PutAssistantSession(owner, domain.AssistantSession{ID: id, Title: prompt}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssistantSessionGeneratedTitle(owner, id, "Loyalty mall review"); err != nil {
		t.Fatal(err)
	}
	if err := st.PutAssistantSession(owner, domain.AssistantSession{ID: id, Title: prompt, Messages: []domain.AssistantMessage{{Role: "user", Content: prompt + ", list gaps by module"}}}); err != nil {
		t.Fatal(err)
	}
	got, ok := st.AssistantSession(owner, id)
	if !ok || got.Title != "Loyalty mall review" || !got.TitleGenerated || got.TitleEdited {
		t.Fatalf("summary lost: %+v ok=%v", got, ok)
	}
	edited := got
	edited.Title = "My title"
	edited.TitleEdited = true
	if err := st.PutAssistantSession(owner, edited); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssistantSessionGeneratedTitle(owner, id, "Another summary"); err != nil {
		t.Fatal(err)
	}
	got, _ = st.AssistantSession(owner, id)
	if got.Title != "My title" || !got.TitleEdited || got.TitleGenerated {
		t.Fatalf("rename lost: %+v", got)
	}
}

func TestGenerationWritesKeepTheLatestManualTitle(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	const owner = int64(93)
	const id = "title-racing-with-turn"
	if err := st.PutAssistantSession(owner, domain.AssistantSession{ID: id, Title: "Question"}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssistantSessionGeneratedTitle(owner, id, "Auto-generated title"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssistantSessionTitle(owner, id, "", "First manual title"); err != nil {
		t.Fatal(err)
	}
	pending, _ := st.AssistantSession(owner, id)
	if !pending.TitleEdited || pending.TitleGenerated {
		t.Fatalf("title flags after rename: edited=%v generated=%v", pending.TitleEdited, pending.TitleGenerated)
	}
	pending.Messages = []domain.AssistantMessage{{Role: "user", Content: "Question"}}

	if err := st.SetAssistantSessionTitle(owner, id, "", "Second manual title"); err != nil {
		t.Fatal(err)
	}
	turn := domain.AssistantGeneration{ID: "turn", SessionID: id, UserID: owner, Status: "running"}
	if err := st.BeginAssistantGeneration(turn, pending); err != nil {
		t.Fatal(err)
	}
	reply, _ := st.AssistantSession(owner, id)
	if reply.Title != "Second manual title" {
		t.Fatalf("starting the turn restored an older title: %q", reply.Title)
	}
	reply.Messages = append(reply.Messages, domain.AssistantMessage{Role: "assistant", Content: "Answer"})

	if err := st.SetAssistantSessionTitle(owner, id, "", "Third manual title"); err != nil {
		t.Fatal(err)
	}
	if err := st.PutAssistantGenerationReply(owner, turn.ID, reply); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssistantSessionGeneratedTitle(owner, id, "Late auto title"); err != nil {
		t.Fatal(err)
	}
	stored, _ := st.AssistantSession(owner, id)
	if stored.Title != "Third manual title" || len(stored.Messages) != 2 {
		t.Fatalf("generation did not preserve the latest title and reply: %+v", stored)
	}
}

func TestRenameAssistantSessionKeepsLegacyScheduledSource(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	const owner = int64(93)
	const id = "legacy-scheduled-title"
	title := scheduledAssistantTitlePrefix + "Scheduled inspection"
	if err := st.DB.Create(&assistantSessionRow{
		ID: id, UserID: owner, Title: title, Payload: mustJSON(domain.AssistantSession{Title: title}),
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssistantSessionTitle(owner, id, "", "New inspection name"); err != nil {
		t.Fatal(err)
	}
	scheduled := st.ListAssistantSessionsBySource(domain.AssistantSourceScheduled)
	if len(scheduled) != 1 || scheduled[0].ID != id || scheduled[0].Title != "New inspection name" {
		t.Fatalf("renaming changed the conversation's legacy origin: %+v", scheduled)
	}
}

// A rename keeps updated_at, so a proposal write read before it still passes
// the unchanged check; it must not put the earlier manual title back.
func TestProposalWriteKeepsConcurrentRename(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	const owner = int64(94)
	const id = "proposal-title-race"
	if err := st.PutAssistantSession(owner, domain.AssistantSession{ID: id, Title: "Question", Messages: []domain.AssistantMessage{
		{Role: "user", Content: "Question"}, {Role: "assistant", Content: `{"message":"Suggestion","drafts":[]}`},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssistantSessionTitle(owner, id, "", "First manual title"); err != nil {
		t.Fatal(err)
	}
	read, _ := st.AssistantSession(owner, id)
	renamed := strings.Repeat("new-name", 8)
	if err := st.SetAssistantSessionTitle(owner, id, "", renamed); err != nil {
		t.Fatal(err)
	}
	next := read
	next.Messages = append([]domain.AssistantMessage(nil), read.Messages...)
	next.Messages[1].Content = `{"message":"Suggestion","drafts":[{"decision":"accepted"}]}`
	if err := st.PutAssistantSessionIfUnchanged(owner, next, read); err != nil {
		t.Fatal(err)
	}
	stored, _ := st.AssistantSession(owner, id)
	if stored.Title != renamed || !stored.TitleEdited || stored.Messages[1].Content != next.Messages[1].Content {
		t.Fatalf("proposal write restored an earlier title: %q edited=%v", stored.Title, stored.TitleEdited)
	}
}
