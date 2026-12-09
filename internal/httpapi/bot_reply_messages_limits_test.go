package httpapi

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"agentflow/internal/domain"
)

// History replies are replayed through NotificationText just like history
// content: capped at 2000 bytes and with credentials redacted.
func TestBotReplyMessagesTruncatesAndRedactsHistoryReply(t *testing.T) {
	longReply := strings.Repeat("\u7b54", 1000)
	history := []domain.BotInteraction{
		{SenderID: "alice", Content: "Long reply", Reply: longReply},
		{SenderID: "bob", Content: "Config is api_key=sk-content-1", Reply: "Set token: sk-reply-2"},
	}
	got := botReplyMessages(history, domain.BotInteraction{SenderID: "carol", Content: "Continue"})
	want := []assistantMessage{
		{Role: "user", Content: "Sender alice: Long reply"},
		{Role: "assistant", Content: domain.NotificationText(longReply, 2000)},
		{Role: "user", Content: "Sender bob: Config is api_key=[redacted]"},
		{Role: "assistant", Content: "Set token=[redacted]"},
		{Role: "user", Content: "Sender carol: Continue"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("botReplyMessages = %#v, want %#v", got, want)
	}
	if len(got[1].Content) > 2000 || !strings.HasSuffix(got[1].Content, "…") {
		t.Fatalf("long history reply should be truncated to 2000 bytes: len=%d", len(got[1].Content))
	}
	for _, message := range got {
		if strings.Contains(message.Content, "sk-content-1") || strings.Contains(message.Content, "sk-reply-2") {
			t.Fatalf("history credential replayed to model: %q", message.Content)
		}
	}
}

// Only history is capped; the current message and its quote reach the model
// in full so the request being answered is never cut short.
func TestBotReplyMessagesKeepsCurrentMessageAndQuoteInFull(t *testing.T) {
	content := strings.Repeat("\u95ee", 1000)
	quote := strings.Repeat("\u5f15", 1000)
	got := botReplyMessages([]domain.BotInteraction{{SenderID: "alice", Content: "Earlier", Reply: "OK"}}, domain.BotInteraction{SenderID: "bob", Content: content, Quote: quote})
	if len(got) != 3 {
		t.Fatalf("botReplyMessages returned %d messages, want 3", len(got))
	}
	want := assistantMessage{Role: "user", Content: "Sender bob: " + content + "\nQuoted message (reference):\n" + quote}
	if !reflect.DeepEqual(got[2], want) {
		t.Fatalf("current message altered: len=%d, want len=%d", len(got[2].Content), len(want.Content))
	}
}

// generateBotReply must use the filtered history: binding links and unbind
// exchanges never reach the model prompt, ordinary history still does.
func TestGenerateBotReplyOmitsBindingExchangesFromPrompt(t *testing.T) {
	_, h, bot := botFixture(t)
	var prompt string
	h.generate = func(ctx context.Context, p string, user domain.User) (string, error) {
		prompt = p
		agentToolSessions.mu.Lock()
		var session *AgentToolSession
		for _, candidate := range agentToolSessions.sessions {
			if candidate.Mode == AgentToolAssistant && candidate.UserID == user.ID {
				session = candidate
			}
		}
		agentToolSessions.mu.Unlock()
		if session == nil {
			t.Fatal("assistant session not opened")
		}
		session.commitFinal(AgentTerminalResult{Kind: AgentTerminalAssistant, Assistant: &assistantReply{Message: "Replied"}})
		return "", context.Canceled
	}
	history := []domain.BotInteraction{
		{SenderID: "new-wecom-user", Content: "/bind", Reply: "Open http://platform.example/bot-bind.html#request=BIND-LINK-MARK to complete linking"},
		{SenderID: "first-member", Content: "Normal history question", Reply: "Normal history reply"},
		{SenderID: "bound-member", Content: "@bot \u89e3\u9664\u7ed1\u5b9a", Reply: "UNBIND-REPLY-MARK unlinked"},
		{SenderID: "bound-member", Content: "/unbind", Reply: "UNBIND-CMD-MARK unlinked"},
	}
	reply, err := h.generateBotReply(context.Background(), bot, domain.BotConversation{SessionID: "bind-history", ChatID: "group", ChatType: "group"}, history, domain.BotInteraction{SenderID: "new-wecom-user", Content: "CURRENT_QUESTION_MARKER"})
	if err != nil || reply != "Replied" {
		t.Fatal(reply, err)
	}
	for _, needle := range []string{"Normal history question", "Normal history reply", "CURRENT_QUESTION_MARKER"} {
		if !strings.Contains(prompt, needle) {
			t.Fatalf("prompt missing %q", needle)
		}
	}
	for _, leaked := range []string{"BIND-LINK-MARK", "UNBIND-REPLY-MARK", "UNBIND-CMD-MARK"} {
		if strings.Contains(prompt, leaked) {
			t.Fatalf("binding exchange %q replayed to model", leaked)
		}
	}
}
