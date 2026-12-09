package httpapi

import (
	"agentflow/internal/domain"
	"reflect"
	"strings"
	"testing"
)

func TestIsBotBindingExchange(t *testing.T) {
	cases := []struct {
		name  string
		entry domain.BotInteraction
		want  bool
	}{
		{"bind command", domain.BotInteraction{Content: "/bind abc"}, true},
		{"bind with mention", domain.BotInteraction{Content: "@bot /bind"}, true},
		{"unbind command", domain.BotInteraction{Content: " /unbind "}, true},
		{"chinese unbind", domain.BotInteraction{Content: "@bot \u89e3\u9664\u7ed1\u5b9a"}, true},
		{"binding link reply", domain.BotInteraction{Content: "hello", Reply: "Open https://x/bot-bind.html#token to bind"}, true},
		{"unbind with suffix", domain.BotInteraction{Content: "/unbind now"}, false},
		{"ordinary message", domain.BotInteraction{Content: "Check requirements", Reply: "Okay"}, false},
	}
	for _, tc := range cases {
		if got := isBotBindingExchange(tc.entry); got != tc.want {
			t.Errorf("%s: isBotBindingExchange = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestBotReplyMessagesSkipsBindingAndPairsHistory(t *testing.T) {
	history := []domain.BotInteraction{
		{SenderID: "alice", Content: "/bind", Reply: "Open /bot-bind.html#t"},
		{SenderID: "alice", Content: "Recent requirements", Reply: "There are 3"},
		{SenderID: "bob", Content: "@bot \u89e3\u9664\u7ed1\u5b9a", Reply: "Unbound"},
		{SenderID: "bob", Content: strings.Repeat("x", 2500), Reply: "Received"},
	}
	item := domain.BotInteraction{SenderID: "carol", Content: "Continue"}
	got := botReplyMessages(history, item)
	want := []assistantMessage{
		{Role: "user", Content: "Sender alice: Recent requirements"},
		{Role: "assistant", Content: "There are 3"},
		{Role: "user", Content: "Sender bob: " + domain.NotificationText(strings.Repeat("x", 2500), 2000)},
		{Role: "assistant", Content: "Received"},
		{Role: "user", Content: "Sender carol: Continue"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("botReplyMessages = %#v, want %#v", got, want)
	}
	if !strings.HasSuffix(got[2].Content, "…") {
		t.Fatalf("long history content should be truncated: %q", got[2].Content)
	}
}

func TestBotReplyMessagesAppendsQuote(t *testing.T) {
	got := botReplyMessages(nil, domain.BotInteraction{SenderID: "alice", Content: "Explain this", Quote: "Original message"})
	want := []assistantMessage{{Role: "user", Content: "Sender alice: Explain this\nQuoted message (reference):\nOriginal message"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("botReplyMessages = %#v, want %#v", got, want)
	}
}
