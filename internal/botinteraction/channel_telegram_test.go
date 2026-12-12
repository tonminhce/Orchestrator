package botinteraction

import (
	"agentflow/internal/domain"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestTelegramChannelVerifyAndPushCard(t *testing.T) {
	var mu sync.Mutex
	var lastSend map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/botgood-token/getMe"):
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":     true,
				"result": map[string]any{"id": 7001, "is_bot": true, "username": "orqestra_bot", "first_name": "Orqestra"},
			})
		case strings.HasSuffix(r.URL.Path, "/botbad-token/getMe"):
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error_code": 401, "description": "Unauthorized"})
		case strings.HasSuffix(r.URL.Path, "/botgood-token/sendMessage"):
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			lastSend = body
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":     true,
				"result": map[string]any{"message_id": 901, "chat": map[string]any{"id": -100123456, "type": "supergroup"}},
			})
		case strings.HasSuffix(r.URL.Path, "/botrate-token/sendMessage"):
			w.WriteHeader(http.StatusTooManyRequests)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error_code": 429, "description": "Too Many Requests"})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	ch := newTelegramChannel()
	ch.base = srv.URL
	bot := domain.NotificationBot{ID: "cfg-tg", Channel: domain.BotChannelTelegram, BotID: "orqestra_bot"}

	v, err := ch.Verify(context.Background(), bot, Credential{Secret: "good-token"})
	if err != nil {
		t.Fatalf("verify good token: %v", err)
	}
	if v.TenantKey != "7001" || v.TenantName != "@orqestra_bot" {
		t.Fatalf("unexpected verification: %+v", v)
	}
	if _, err := ch.Verify(context.Background(), bot, Credential{Secret: "bad-token"}); err == nil {
		t.Fatal("expected error for bad token")
	}

	// Push an interactive approval card into a Telegram Forum Topic (-100123456:42).
	card := &PushCard{
		DeliveryID: "del-pay-103",
		Title:      "PAY-103 Currency rounding",
		Tag:        "Human approval",
		Reason:     "Confirm JPY zero-decimal rounding policy",
		Rows:       [][2]string{{"LOOP", "Full-Stack Feature Factory"}},
		DetailsURL: "http://localhost:8090/#/approvals",
		Actions: []PushCardAction{
			{Key: "approve", Text: "Approve"},
			{Key: "reject", Text: "Send back", Danger: true},
		},
	}
	res := ch.Push(context.Background(), bot, Credential{Secret: "good-token"}, OutboundMessage{
		ChatID:   "-100123456:42",
		ChatType: "group",
		Card:     card,
		Text:     "fallback",
	})
	if res.Outcome != Delivered || res.PlatformMessageID != "901" {
		t.Fatalf("unexpected push result: %+v", res)
	}
	mu.Lock()
	defer mu.Unlock()
	if lastSend["chat_id"] != "-100123456" {
		t.Fatalf("chat_id = %v, want -100123456", lastSend["chat_id"])
	}
	if int(lastSend["message_thread_id"].(float64)) != 42 {
		t.Fatalf("message_thread_id = %v, want 42", lastSend["message_thread_id"])
	}
	if !strings.Contains(lastSend["text"].(string), "PAY-103 Currency rounding") {
		t.Fatalf("missing title in rendered card: %v", lastSend["text"])
	}
	if lastSend["reply_markup"] == nil {
		t.Fatal("expected inline_keyboard reply_markup")
	}

	// Rate-limited send must be classified as retryable NotDelivered.
	rl := ch.Push(context.Background(), bot, Credential{Secret: "rate-token"}, OutboundMessage{ChatID: "123", Text: "hi"})
	if rl.Outcome != NotDelivered || !rl.Retryable {
		t.Fatalf("expected retryable NotDelivered on 429, got %+v", rl)
	}
}

func TestTelegramChannelConnectPollingTopicsAndCallbacks(t *testing.T) {
	var mu sync.Mutex
	pollCalls := 0
	var answeredCallback map[string]any
	var editedMsg map[string]any
	var repliedMsg map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":     true,
				"result": map[string]any{"id": 7001, "is_bot": true, "username": "orqestra_bot", "first_name": "Orqestra"},
			})
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			mu.Lock()
			pollCalls++
			call := pollCalls
			mu.Unlock()
			if call == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ok": true,
					"result": []map[string]any{
						{
							"update_id": 100,
							"message": map[string]any{
								"message_id":        55,
								"message_thread_id": 18,
								"from":              map[string]any{"id": 3001, "first_name": "Minh", "last_name": "Tran", "username": "minhtran"},
								"chat":              map[string]any{"id": -100555, "type": "supergroup", "title": "NovaPay Checkout"},
								"text":              "@orqestra_bot status PAY-101",
							},
						},
						{
							"update_id": 101,
							"callback_query": map[string]any{
								"id":   "cb-77",
								"from": map[string]any{"id": 3001, "first_name": "Minh", "username": "minhtran"},
								"data": encodeTelegramCallbackData("approve", "del-pay-101", ""),
								"message": map[string]any{
									"message_id":        90,
									"message_thread_id": 18,
									"chat":              map[string]any{"id": -100555, "type": "supergroup"},
								},
							},
						},
					},
				})
				return
			}
			time.Sleep(30 * time.Millisecond)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "result": []any{}})
		case strings.HasSuffix(r.URL.Path, "/answerCallbackQuery"):
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			answeredCallback = body
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "result": true})
		case strings.HasSuffix(r.URL.Path, "/editMessageText"):
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			editedMsg = body
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "result": true})
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			repliedMsg = body
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "result": map[string]any{"message_id": 999}})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	ch := newTelegramChannel()
	ch.base = srv.URL
	ch.pollSeconds = 1
	ch.retryDelay = 10 * time.Millisecond

	bot := domain.NotificationBot{ID: "cfg-tg", Channel: domain.BotChannelTelegram, BotID: "orqestra_bot"}
	events := make(chan InboundEvent, 4)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	conn, err := ch.Connect(ctx, bot, Credential{Secret: "tok"}, func(_ context.Context, ev InboundEvent) (InboundAck, error) {
		events <- ev
		if ev.MsgType == "card_action" {
			return InboundAck{
				Accepted: true,
				Toast:    "Approved by Minh Tran",
				Card:     &PushCard{Title: "PAY-101", Status: "Approved by Minh Tran"},
			}, nil
		}
		return InboundAck{Accepted: true}, nil
	})
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer conn.Close()

	// Expect first event: Forum Topic group message with mention stripped.
	var ev1, ev2 InboundEvent
	select {
	case ev1 = <-events:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for message event")
	}
	if ev1.Channel != ChannelTelegram || !ev1.Mentioned || ev1.Text != "status PAY-101" || ev1.Route.MessageID != "55:18" || ev1.SenderName != "Minh Tran" {
		t.Fatalf("unexpected message event: %+v", ev1)
	}
	// Replying using ev1.Route preserves both reply_to message_id 55 and Forum Topic thread 18!
	rep := conn.Reply(context.Background(), OutboundMessage{ChatID: ev1.ChatID, Text: "PAY-101 is awaiting acceptance", Route: ev1.Route})
	if rep.Outcome != Delivered {
		t.Fatalf("reply failed: %+v", rep)
	}
	mu.Lock()
	if int(repliedMsg["message_thread_id"].(float64)) != 18 {
		t.Fatalf("reply did not preserve message_thread_id 18: %+v", repliedMsg)
	}
	mu.Unlock()

	// Expect second event: Inline keyboard callback query.
	select {
	case ev2 = <-events:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for callback event")
	}
	if ev2.MsgType != "card_action" || ev2.Action != "approve" || ev2.DeliveryID != "del-pay-101" || ev2.CardChatID != "-100555" {
		t.Fatalf("unexpected callback event: %+v", ev2)
	}

	// Wait briefly for answerCallbackQuery and editMessageText to complete.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		done := answeredCallback != nil && editedMsg != nil
		mu.Unlock()
		if done {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	mu.Lock()
	defer mu.Unlock()
	if answeredCallback == nil || answeredCallback["callback_query_id"] != "cb-77" {
		t.Fatalf("missing answerCallbackQuery: %+v", answeredCallback)
	}
	if editedMsg == nil || !strings.Contains(editedMsg["text"].(string), "Approved by Minh Tran") {
		t.Fatalf("missing editMessageText status update: %+v", editedMsg)
	}
}
