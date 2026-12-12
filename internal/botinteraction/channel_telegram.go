package botinteraction

import (
	"agentflow/internal/domain"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultTelegramAPIBase = "https://api.telegram.org"
	telegramMaxMessageLen  = 4000
	telegramDefaultPollSec = 25
)

// telegramChannel integrates with the Telegram Bot API using long-polling
// (getUpdates), so self-hosted deployments behind private corporate networks
// or NAT work without exposing a public webhook endpoint.
//
// Forum Topics are supported seamlessly: inbound message_thread_id is carried
// in ReplyRoute.MessageID ("msgId:threadId"), and proactive pushes support
// "chatId:threadId" targets (e.g. "-100123456789:42").
type telegramChannel struct {
	base        string
	http        *http.Client
	pollClient  *http.Client
	pollSeconds int
	retryDelay  time.Duration
}

func newTelegramChannel() *telegramChannel {
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("AGENTFLOW_TELEGRAM_API_BASE")), "/")
	if base == "" {
		base = defaultTelegramAPIBase
	}
	return &telegramChannel{
		base:        base,
		http:        &http.Client{Timeout: sendTimeout},
		pollClient:  &http.Client{Timeout: 35 * time.Second},
		pollSeconds: telegramDefaultPollSec,
		retryDelay:  1500 * time.Millisecond,
	}
}

func (t *telegramChannel) Kind() string { return ChannelTelegram }

type telegramAPIResponse struct {
	OK          bool            `json:"ok"`
	ErrorCode   int             `json:"error_code"`
	Description string          `json:"description"`
	Result      json.RawMessage `json:"result"`
}

type telegramUser struct {
	ID        int64  `json:"id"`
	IsBot     bool   `json:"is_bot"`
	FirstName string `json:"first_name"`
	LastName  string `json:"last_name"`
	Username  string `json:"username"`
}

func (u telegramUser) displayName() string {
	full := strings.TrimSpace(strings.TrimSpace(u.FirstName) + " " + strings.TrimSpace(u.LastName))
	if full != "" {
		return full
	}
	if u.Username != "" {
		return "@" + u.Username
	}
	if u.ID != 0 {
		return strconv.FormatInt(u.ID, 10)
	}
	return ""
}

type telegramChat struct {
	ID    int64  `json:"id"`
	Type  string `json:"type"` // private, group, supergroup, channel
	Title string `json:"title"`
}

type telegramEntity struct {
	Type   string `json:"type"`
	Offset int    `json:"offset"`
	Length int    `json:"length"`
}

type telegramMessage struct {
	MessageID       int64            `json:"message_id"`
	MessageThreadID int64            `json:"message_thread_id"`
	From            *telegramUser    `json:"from"`
	Chat            telegramChat     `json:"chat"`
	Text            string           `json:"text"`
	Caption         string           `json:"caption"`
	Entities        []telegramEntity `json:"entities"`
	ReplyToMessage  *telegramMessage `json:"reply_to_message"`
}

type telegramCallbackQuery struct {
	ID      string           `json:"id"`
	From    telegramUser     `json:"from"`
	Message *telegramMessage `json:"message"`
	Data    string           `json:"data"`
}

type telegramUpdate struct {
	UpdateID      int64                  `json:"update_id"`
	Message       *telegramMessage       `json:"message"`
	CallbackQuery *telegramCallbackQuery `json:"callback_query"`
}

type telegramInlineButton struct {
	Text         string `json:"text"`
	CallbackData string `json:"callback_data,omitempty"`
	URL          string `json:"url,omitempty"`
}

type telegramInlineKeyboard struct {
	InlineKeyboard [][]telegramInlineButton `json:"inline_keyboard"`
}

func (t *telegramChannel) apiURL(token, method string) string {
	return t.base + "/bot" + strings.TrimSpace(token) + "/" + method
}

func (t *telegramChannel) call(ctx context.Context, client *http.Client, token, method string, payload any) (telegramAPIResponse, int, error) {
	if strings.TrimSpace(token) == "" {
		return telegramAPIResponse{}, 0, errors.New("telegram bot token is empty")
	}
	var body io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return telegramAPIResponse{}, 0, err
		}
		body = bytes.NewReader(raw)
	}
	httpMethod := http.MethodPost
	if payload == nil {
		httpMethod = http.MethodGet
	}
	req, err := http.NewRequestWithContext(ctx, httpMethod, t.apiURL(token, method), body)
	if err != nil {
		return telegramAPIResponse{}, 0, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return telegramAPIResponse{}, 0, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return telegramAPIResponse{}, resp.StatusCode, err
	}
	var out telegramAPIResponse
	if err := json.Unmarshal(data, &out); err != nil {
		return telegramAPIResponse{}, resp.StatusCode, fmt.Errorf("invalid telegram response (HTTP %d)", resp.StatusCode)
	}
	return out, resp.StatusCode, nil
}

func (t *telegramChannel) getMe(ctx context.Context, token string) (telegramUser, error) {
	resp, status, err := t.call(ctx, t.http, token, "getMe", nil)
	if err != nil {
		return telegramUser{}, errors.New("Telegram Bot API is unreachable; check network or AGENTFLOW_TELEGRAM_API_BASE")
	}
	if !resp.OK || status == http.StatusUnauthorized || status == http.StatusNotFound {
		detail := strings.TrimSpace(resp.Description)
		if detail == "" {
			detail = fmt.Sprintf("HTTP %d", status)
		}
		return telegramUser{}, fmt.Errorf("Telegram rejected Bot Token (%s)", detail)
	}
	var me telegramUser
	if err := json.Unmarshal(resp.Result, &me); err != nil || me.ID == 0 {
		return telegramUser{}, errors.New("Telegram returned an unexpected getMe response")
	}
	return me, nil
}

// DiscoverTelegramChats inspects recent Telegram getUpdates payloads without
// advancing any offset, returning unique chats (DMs, groups, and Forum Topics)
// that have interacted with this bot so admins can bind a target chat in 1 click.
func DiscoverTelegramChats(ctx context.Context, token string) ([]domain.BotChat, error) {
	ch := newTelegramChannel()
	resp, status, err := ch.call(ctx, ch.http, token, "getUpdates", map[string]any{
		"limit":           50,
		"timeout":         0,
		"allowed_updates": []string{"message", "my_chat_member"},
	})
	if err != nil {
		return nil, err
	}
	if !resp.OK {
		return nil, fmt.Errorf("Telegram getUpdates failed (HTTP %d: %s)", status, strings.TrimSpace(resp.Description))
	}
	var updates []struct {
		Message      *telegramMessage `json:"message"`
		MyChatMember *struct {
			Chat telegramChat `json:"chat"`
		} `json:"my_chat_member"`
	}
	if err := json.Unmarshal(resp.Result, &updates); err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var out []domain.BotChat
	addChat := func(chat telegramChat, threadID int64, from *telegramUser) {
		if chat.ID == 0 {
			return
		}
		id := strconv.FormatInt(chat.ID, 10)
		if threadID > 0 {
			id = fmt.Sprintf("%d:%d", chat.ID, threadID)
		}
		if seen[id] {
			return
		}
		seen[id] = true
		kind := "group"
		if chat.Type == "private" {
			kind = "single"
		}
		name := strings.TrimSpace(chat.Title)
		if name == "" && from != nil {
			name = from.displayName()
			if from.Username != "" {
				name += " (@" + from.Username + ")"
			}
		}
		if name == "" {
			name = "Telegram chat " + id
		}
		if threadID > 0 {
			name = fmt.Sprintf("%s · Topic #%d", name, threadID)
		}
		out = append(out, domain.BotChat{
			ID:   id,
			Type: kind,
			Name: name,
		})
	}
	for i := len(updates) - 1; i >= 0; i-- {
		u := updates[i]
		if u.Message != nil {
			addChat(u.Message.Chat, u.Message.MessageThreadID, u.Message.From)
		} else if u.MyChatMember != nil {
			addChat(u.MyChatMember.Chat, 0, nil)
		}
	}
	return out, nil
}

// Verify checks the Telegram Bot Token via getMe without claiming getUpdates.
func (t *telegramChannel) Verify(ctx context.Context, bot domain.NotificationBot, cred Credential) (Verification, error) {
	me, err := t.getMe(ctx, cred.Secret)
	if err != nil {
		return Verification{}, err
	}
	name := me.Username
	if name != "" {
		name = "@" + name
	} else {
		name = me.displayName()
	}
	return Verification{
		TenantKey:  strconv.FormatInt(me.ID, 10),
		TenantName: name,
	}, nil
}

// Connect starts a long-polling getUpdates loop for the Telegram bot.
func (t *telegramChannel) Connect(ctx context.Context, bot domain.NotificationBot, cred Credential, sink InboundSink) (Conn, error) {
	me, err := t.getMe(ctx, cred.Secret)
	if err != nil {
		return nil, err
	}
	runCtx, cancel := context.WithCancel(ctx)
	conn := &telegramConn{
		channel: t,
		bot:     bot,
		token:   cred.Secret,
		me:      me,
		cancel:  cancel,
		done:    make(chan struct{}),
	}
	go conn.pollLoop(runCtx, sink)
	return conn, nil
}

type telegramConn struct {
	channel *telegramChannel
	bot     domain.NotificationBot
	token   string
	me      telegramUser
	cancel  context.CancelFunc
	done    chan struct{}
	once    sync.Once
}

func (c *telegramConn) Done() <-chan struct{} { return c.done }

func (c *telegramConn) Close() error {
	c.once.Do(func() {
		if c.cancel != nil {
			c.cancel()
		}
	})
	return nil
}

func (c *telegramConn) pollLoop(ctx context.Context, sink InboundSink) {
	defer close(c.done)
	var offset int64
	for {
		if ctx.Err() != nil {
			return
		}
		payload := map[string]any{
			"offset":          offset,
			"timeout":         c.channel.pollSeconds,
			"allowed_updates": []string{"message", "callback_query"},
		}
		resp, status, err := c.channel.call(ctx, c.channel.pollClient, c.token, "getUpdates", payload)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(c.channel.retryDelay):
				continue
			}
		}
		if !resp.OK {
			// 401/409 (revoked token or competing getUpdates poller) stops the
			// connection so Service reconnects with backoff / refreshed secret.
			if status == http.StatusUnauthorized || status == http.StatusConflict || resp.ErrorCode == 401 || resp.ErrorCode == 409 {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(c.channel.retryDelay):
				continue
			}
		}
		var updates []telegramUpdate
		if err := json.Unmarshal(resp.Result, &updates); err != nil {
			continue
		}
		for _, upd := range updates {
			if err := c.handleUpdate(ctx, upd, sink); err != nil {
				// Persistence failed: stop advancing offset so Telegram
				// redelivers on the next poll pass.
				break
			}
			if upd.UpdateID >= offset {
				offset = upd.UpdateID + 1
			}
		}
	}
}

func (c *telegramConn) handleUpdate(ctx context.Context, upd telegramUpdate, sink InboundSink) error {
	tenantKey := strconv.FormatInt(c.me.ID, 10)
	if upd.CallbackQuery != nil {
		ev, ok := telegramCallbackEvent(c.bot, tenantKey, upd.UpdateID, upd.CallbackQuery)
		if !ok {
			c.answerCallback(ctx, upd.CallbackQuery.ID, "This action card has expired.")
			return nil
		}
		ack, err := sink(ctx, ev)
		if err != nil {
			c.answerCallback(ctx, upd.CallbackQuery.ID, "Temporarily unable to process; please try again.")
			return err
		}
		toast := strings.TrimSpace(ack.Toast)
		if toast == "" {
			toast = "Processed"
		}
		c.answerCallback(ctx, upd.CallbackQuery.ID, toast)
		if ack.Card != nil && upd.CallbackQuery.Message != nil {
			c.editCardMessage(ctx, upd.CallbackQuery.Message.Chat.ID, upd.CallbackQuery.Message.MessageID, ack.Card)
		}
		return nil
	}
	if upd.Message != nil {
		ev, ok := telegramMessageEvent(c.bot, c.me, tenantKey, upd.UpdateID, upd.Message)
		if !ok {
			return nil
		}
		_, err := sink(ctx, ev)
		return err
	}
	return nil
}

func (c *telegramConn) answerCallback(ctx context.Context, callbackID, text string) {
	if strings.TrimSpace(callbackID) == "" {
		return
	}
	callCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, _, _ = c.channel.call(callCtx, c.channel.http, c.token, "answerCallbackQuery", map[string]any{
		"callback_query_id": callbackID,
		"text":              truncate(text, 180),
	})
}

func (c *telegramConn) editCardMessage(ctx context.Context, chatID, messageID int64, card *PushCard) {
	callCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	text, markup := renderTelegramCard(card)
	payload := map[string]any{
		"chat_id":    chatID,
		"message_id": messageID,
		"text":       text,
		"parse_mode": "HTML",
	}
	if markup != nil {
		payload["reply_markup"] = markup
	}
	_, _, _ = c.channel.call(callCtx, c.channel.http, c.token, "editMessageText", payload)
}

func (c *telegramConn) Reply(ctx context.Context, msg OutboundMessage) SendResult {
	return c.channel.send(ctx, Credential{Secret: c.token}, msg)
}

// Push sends a proactive Telegram notification (plain text or PushCard with
// InlineKeyboardMarkup). msg.ChatID may optionally carry a Forum Topic suffix
// as "<chatId>:<messageThreadId>" (e.g. "-100123456789:42").
func (t *telegramChannel) Push(ctx context.Context, _ domain.NotificationBot, cred Credential, msg OutboundMessage) SendResult {
	return t.send(ctx, cred, msg)
}

func (t *telegramChannel) send(ctx context.Context, cred Credential, msg OutboundMessage) SendResult {
	chatID, threadID := splitTelegramTarget(msg.ChatID)
	if chatID == "" {
		return SendResult{Outcome: Rejected, Code: "target_missing", SafeDetail: "Missing Telegram chat ID"}
	}
	replyMsgID, routeThreadID := splitTelegramRoute(msg.Route.MessageID)
	if threadID == 0 && routeThreadID > 0 {
		threadID = routeThreadID
	}
	payload := map[string]any{
		"chat_id": chatID,
	}
	if threadID > 0 {
		payload["message_thread_id"] = threadID
	}
	if replyMsgID > 0 {
		payload["reply_parameters"] = map[string]any{
			"message_id":                replyMsgID,
			"allow_sending_without_reply": true,
		}
	}
	if msg.Card != nil {
		text, markup := renderTelegramCard(msg.Card)
		payload["text"] = text
		payload["parse_mode"] = "HTML"
		if markup != nil {
			payload["reply_markup"] = markup
		}
	} else {
		text := strings.TrimSpace(msg.Text)
		if text == "" {
			return SendResult{Outcome: Rejected, Code: "empty_text", SafeDetail: "Cannot send empty Telegram message"}
		}
		payload["text"] = truncateRunes(text, telegramMaxMessageLen)
	}
	resp, status, err := t.call(ctx, t.http, cred.Secret, "sendMessage", payload)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return SendResult{Outcome: Unknown, Code: "timeout", SafeDetail: "Timed out waiting for Telegram confirmation"}
		}
		return SendResult{Outcome: NotDelivered, Code: "network_error", Retryable: true, SafeDetail: "Telegram Bot API request failed"}
	}
	if !resp.OK {
		return classifyTelegramError(status, resp.ErrorCode, resp.Description)
	}
	out := SendResult{Outcome: Delivered}
	var sent telegramMessage
	if err := json.Unmarshal(resp.Result, &sent); err == nil && sent.MessageID > 0 {
		out.PlatformMessageID = strconv.FormatInt(sent.MessageID, 10)
	}
	return out
}

func classifyTelegramError(status, code int, description string) SendResult {
	detail := strings.TrimSpace(description)
	if detail == "" {
		detail = fmt.Sprintf("Telegram returned error %d", code)
	}
	if status == http.StatusTooManyRequests || code == 429 || status >= 500 || code >= 500 {
		return SendResult{Outcome: NotDelivered, Code: strconv.Itoa(code), Retryable: true, SafeDetail: detail}
	}
	return SendResult{Outcome: Rejected, Code: strconv.Itoa(code), Retryable: false, SafeDetail: detail}
}

func telegramMessageEvent(bot domain.NotificationBot, me telegramUser, tenantKey string, updateID int64, m *telegramMessage) (InboundEvent, bool) {
	if m == nil || m.From == nil || m.From.IsBot || m.Chat.ID == 0 {
		return InboundEvent{}, false
	}
	chatType := "group"
	if m.Chat.Type == "private" {
		chatType = "single"
	} else if m.Chat.Type != "group" && m.Chat.Type != "supergroup" {
		return InboundEvent{}, false
	}
	rawText := m.Text
	msgType := "text"
	if rawText == "" && m.Caption != "" {
		rawText = m.Caption
		msgType = "media"
	} else if rawText == "" {
		msgType = "unsupported"
	}
	mentioned := chatType == "single"
	if !mentioned {
		if m.ReplyToMessage != nil && m.ReplyToMessage.From != nil && m.ReplyToMessage.From.ID == me.ID {
			mentioned = true
		}
		if !mentioned && me.Username != "" {
			needle := "@" + strings.ToLower(me.Username)
			if strings.Contains(strings.ToLower(rawText), needle) {
				mentioned = true
			}
		}
		if !mentioned {
			for _, ent := range m.Entities {
				if ent.Type == "bot_command" && ent.Offset == 0 {
					mentioned = true
					break
				}
			}
		}
	}
	cleanedText := stripTelegramMention(rawText, me.Username)
	quote, parentID := "", ""
	if m.ReplyToMessage != nil {
		parentID = strconv.FormatInt(m.ReplyToMessage.MessageID, 10)
		quote = strings.TrimSpace(m.ReplyToMessage.Text)
		if quote == "" {
			quote = strings.TrimSpace(m.ReplyToMessage.Caption)
		}
	}
	routeID := strconv.FormatInt(m.MessageID, 10)
	if m.MessageThreadID > 0 {
		routeID += ":" + strconv.FormatInt(m.MessageThreadID, 10)
	}
	return InboundEvent{
		Channel:    ChannelTelegram,
		AppID:      bot.BotID,
		TenantKey:  tenantKey,
		EventID:    "tg-upd-" + strconv.FormatInt(updateID, 10),
		MessageID:  fmt.Sprintf("%d:%d", m.Chat.ID, m.MessageID),
		SenderID:   strconv.FormatInt(m.From.ID, 10),
		SenderName: m.From.displayName(),
		ChatID:     strconv.FormatInt(m.Chat.ID, 10),
		ChatType:   chatType,
		MsgType:    msgType,
		Text:       cleanedText,
		Quote:      quote,
		Mentioned:  mentioned,
		ParentID:   parentID,
		Route:      ReplyRoute{MessageID: routeID},
	}, true
}

func telegramCallbackEvent(bot domain.NotificationBot, tenantKey string, updateID int64, cb *telegramCallbackQuery) (InboundEvent, bool) {
	if cb == nil || cb.From.IsBot || cb.Message == nil {
		return InboundEvent{}, false
	}
	action, targetID, option, ok := parseTelegramCallbackData(cb.Data)
	if !ok {
		return InboundEvent{}, false
	}
	chatID := strconv.FormatInt(cb.Message.Chat.ID, 10)
	chatType := "group"
	if cb.Message.Chat.Type == "private" {
		chatType = "single"
	}
	routeID := strconv.FormatInt(cb.Message.MessageID, 10)
	if cb.Message.MessageThreadID > 0 {
		routeID += ":" + strconv.FormatInt(cb.Message.MessageThreadID, 10)
	}
	return InboundEvent{
		Channel:    ChannelTelegram,
		AppID:      bot.BotID,
		TenantKey:  tenantKey,
		EventID:    "tg-cb-" + strconv.FormatInt(updateID, 10),
		MessageID:  "card:" + cb.ID,
		SenderID:   strconv.FormatInt(cb.From.ID, 10),
		SenderName: cb.From.displayName(),
		ChatID:     strconv.FormatInt(cb.From.ID, 10),
		ChatType:   chatType,
		MsgType:    "card_action",
		Action:     action,
		DeliveryID: targetID,
		Option:     option,
		CardChatID: chatID,
		Route:      ReplyRoute{MessageID: routeID},
	}, true
}

// encodeTelegramCallbackData packs action + target + optional ref inside
// Telegram's strict 64-byte callback_data limit.
func encodeTelegramCallbackData(action, targetID, option string) string {
	data := "c|" + action + "|" + targetID
	if option != "" {
		data += "|" + option
	}
	if len(data) <= 64 {
		return data
	}
	return data[:64]
}

func parseTelegramCallbackData(raw string) (action, targetID, option string, ok bool) {
	parts := strings.SplitN(strings.TrimSpace(raw), "|", 4)
	if len(parts) < 3 || parts[0] != "c" {
		return "", "", "", false
	}
	action = strings.TrimSpace(parts[1])
	targetID = strings.TrimSpace(parts[2])
	if len(parts) == 4 {
		option = strings.TrimSpace(parts[3])
	}
	if action == "" || targetID == "" || !pushCardKey(action) {
		return "", "", "", false
	}
	return action, targetID, option, true
}

func renderTelegramCard(card *PushCard) (string, *telegramInlineKeyboard) {
	if card == nil {
		return "", nil
	}
	var b strings.Builder
	if card.Tag != "" {
		fmt.Fprintf(&b, "<b>[%s]</b> ", html.EscapeString(card.Tag))
	}
	if card.Title != "" {
		fmt.Fprintf(&b, "<b>%s</b>\n", html.EscapeString(card.Title))
	}
	if card.Body != "" {
		fmt.Fprintf(&b, "\n%s\n", html.EscapeString(card.Body))
	}
	if len(card.Rows) > 0 {
		b.WriteString("\n")
		for _, row := range card.Rows {
			if row[0] == "" && row[1] == "" {
				continue
			}
			fmt.Fprintf(&b, "• <b>%s:</b> %s\n", html.EscapeString(row[0]), html.EscapeString(row[1]))
		}
	}
	if card.Reason != "" {
		fmt.Fprintf(&b, "\n<b>Context:</b> %s\n", html.EscapeString(card.Reason))
	}
	if card.Required != "" {
		label := card.RequiredLabel
		if label == "" {
			label = "Action needed"
		}
		fmt.Fprintf(&b, "\n<b>%s:</b> %s\n", html.EscapeString(label), html.EscapeString(card.Required))
	}
	if card.Hint != "" {
		fmt.Fprintf(&b, "\n<i>%s</i>\n", html.EscapeString(card.Hint))
	}
	if card.Status != "" {
		fmt.Fprintf(&b, "\n✓ <b>%s</b>\n", html.EscapeString(card.Status))
	}
	targetID := card.DeliveryID
	if targetID == "" {
		targetID = card.DraftID
	}
	if targetID == "" {
		targetID = card.ClarifyID
	}
	var rows [][]telegramInlineButton
	if card.Status == "" && len(card.Actions) > 0 && targetID != "" {
		var actionRow []telegramInlineButton
		for _, act := range card.Actions {
			if act.Key == "" || act.Key == "answer" {
				continue
			}
			actionRow = append(actionRow, telegramInlineButton{
				Text:         act.Text,
				CallbackData: encodeTelegramCallbackData(act.Key, targetID, act.Ref),
			})
			if len(actionRow) == 2 {
				rows = append(rows, actionRow)
				actionRow = nil
			}
		}
		if len(actionRow) > 0 {
			rows = append(rows, actionRow)
		}
	}
	if strings.HasPrefix(card.DetailsURL, "http://") || strings.HasPrefix(card.DetailsURL, "https://") {
		label := card.DetailsLabel
		if label == "" {
			label = "Open in Orqestra"
		}
		rows = append(rows, []telegramInlineButton{{Text: label, URL: card.DetailsURL}})
	}
	var markup *telegramInlineKeyboard
	if len(rows) > 0 {
		markup = &telegramInlineKeyboard{InlineKeyboard: rows}
	}
	return truncateRunes(strings.TrimSpace(b.String()), telegramMaxMessageLen), markup
}

func splitTelegramTarget(raw string) (chatID string, threadID int64) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", 0
	}
	if idx := strings.LastIndex(raw, ":"); idx > 0 {
		if parsed, err := strconv.ParseInt(strings.TrimSpace(raw[idx+1:]), 10, 64); err == nil && parsed > 0 {
			return strings.TrimSpace(raw[:idx]), parsed
		}
	}
	return raw, 0
}

func splitTelegramRoute(raw string) (msgID, threadID int64) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, 0
	}
	if left, right, ok := strings.Cut(raw, ":"); ok {
		msgID, _ = strconv.ParseInt(strings.TrimSpace(left), 10, 64)
		threadID, _ = strconv.ParseInt(strings.TrimSpace(right), 10, 64)
		return msgID, threadID
	}
	msgID, _ = strconv.ParseInt(raw, 10, 64)
	return msgID, 0
}

func stripTelegramMention(text, username string) string {
	text = strings.TrimSpace(text)
	if text == "" || strings.TrimSpace(username) == "" {
		return text
	}
	needle := "@" + strings.ToLower(strings.TrimPrefix(strings.TrimSpace(username), "@"))
	lower := strings.ToLower(text)
	idx := strings.Index(lower, needle)
	if idx < 0 {
		return text
	}
	out := strings.TrimSpace(text[:idx] + " " + text[idx+len(needle):])
	return strings.TrimSpace(out)
}

func truncateRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max-1]) + "…"
}
