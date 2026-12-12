package httpapi

import (
	"agentflow/internal/botinteraction"
	"agentflow/internal/domain"
	"agentflow/internal/locale"
	"agentflow/internal/notification"
	"agentflow/internal/repo"
	"errors"
	"fmt"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"net/http"
	"strings"
	"time"
)

type notificationHandlers struct {
	*deps
	service *notification.Service
}

func (h *notificationHandlers) access(c *gin.Context, projectID string, write bool) bool {
	project, ok := h.repo.Project(projectID)
	if !ok {
		c.JSON(404, gin.H{"error": "Project not found"})
		return false
	}
	user, authenticated := h.requestUser(c.Request, true)
	if !authenticated || user == nil {
		if !authRequired() {
			return true
		}
		c.JSON(401, gin.H{"error": "Please sign in first"})
		return false
	}
	if h.isPlatformAdmin(c.Request) || project.OwnerID == user.ID {
		return true
	}
	for _, member := range project.Members {
		if member.UserID == user.ID && (!write || !strings.EqualFold(strings.TrimSpace(member.Role), "viewer")) {
			return true
		}
	}
	c.JSON(403, gin.H{"error": "You do not have notification management permission for this project"})
	return false
}
func (h *notificationHandlers) managed(c *gin.Context, bot domain.NotificationBot) bool {
	if !h.access(c, bot.ProjectID, true) {
		return false
	}
	if !authRequired() || h.isPlatformAdmin(c.Request) {
		return true
	}
	user, ok := h.requestUser(c.Request, true)
	if !ok || user == nil {
		return false
	}
	project, _ := h.repo.Project(bot.ProjectID)
	if bot.OwnerID == user.ID || project.OwnerID == user.ID {
		return true
	}
	for _, m := range project.Members {
		if m.UserID == user.ID && strings.EqualFold(strings.TrimSpace(m.Role), "maintainer") {
			return true
		}
	}
	c.JSON(403, gin.H{"error": "Only the creator or a project maintainer can modify bots and send test notifications"})
	return false
}
func (h *notificationHandlers) find(c *gin.Context, write bool) (domain.NotificationBot, bool) {
	bot, err := h.repo.NotificationBot(c.Param("id"))
	if err != nil {
		c.JSON(404, gin.H{"error": "Bot not found"})
		return bot, false
	}
	if write {
		return bot, h.managed(c, bot)
	}
	return bot, h.access(c, bot.ProjectID, false)
}
func (h *notificationHandlers) bots(c *gin.Context) {
	switch c.Request.Method {
	case http.MethodGet:
		projectID := strings.TrimSpace(c.Query("projectId"))
		if !h.access(c, projectID, false) {
			return
		}
		bots, err := h.repo.NotificationBots(projectID)
		if err != nil {
			respond(c, err)
			return
		}
		c.JSON(200, bots)
	case http.MethodPost:
		h.save(c, nil)
	default:
		c.JSON(405, gin.H{"error": "method not allowed"})
	}
}
func (h *notificationHandlers) bot(c *gin.Context) {
	switch c.Request.Method {
	case http.MethodPut:
		bot, ok := h.find(c, true)
		if ok {
			h.save(c, &bot)
		}
	case http.MethodDelete:
		bot, ok := h.find(c, true)
		if !ok {
			return
		}
		if !notification.BotWorkersEnabled() {
			c.JSON(503, gin.H{"error": "Bot configuration is under maintenance; try again later", "code": "bot_maintenance"})
			return
		}
		respond(c, h.repo.DeleteNotificationBot(bot.ID))
	default:
		c.JSON(405, gin.H{"error": "method not allowed"})
	}
}
func (h *notificationHandlers) save(c *gin.Context, old *domain.NotificationBot) {
	if !notification.BotWorkersEnabled() {
		c.JSON(503, gin.H{"error": "Bot configuration is under maintenance; try again later", "code": "bot_maintenance"})
		return
	}
	var req struct {
		ProjectID          string  `json:"projectId"`
		Name               string  `json:"name"`
		Channel            string  `json:"channel"`
		BotID              string  `json:"botId"`
		Secret             string  `json:"secret"`
		Enabled            bool    `json:"enabled"`
		Model              *string `json:"model"`
		InteractionEnabled *bool   `json:"interactionEnabled"`
		TargetID           *string `json:"targetId"`
		WriteApproval      *string `json:"writeApproval"`
		ConfigVersion      *int64  `json:"configVersion"`
		// TenantKey is the DingTalk CorpId entered by the administrator.
		TenantKey *string `json:"tenantKey"`
		// CardTemplateID is the DingTalk interactive card template for
		// action cards; empty sends plain-text notifications.
		CardTemplateID *string `json:"cardTemplateId"`
		// PendingTargetAction decides what happens to queued Feishu/DingTalk
		// notifications of the previous target: "cancel" or "migrate".
		PendingTargetAction string `json:"pendingTargetAction"`
	}
	if !decode(c, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.BotID = strings.TrimSpace(req.BotID)
	req.Secret = strings.TrimSpace(req.Secret)
	if req.Name == "" || len([]rune(req.Name)) > 80 || req.BotID == "" || len(req.BotID) > 191 || len(req.Secret) > 512 {
		c.JSON(400, gin.H{"error": "Enter a valid name, app ID, and secret"})
		return
	}
	// Clients without a channel field only ever managed WeCom Bots.
	channel := domain.NotificationBot{Channel: strings.TrimSpace(req.Channel)}.ChannelKind()
	if req.Channel != "" && req.Channel != channel {
		c.JSON(400, gin.H{"error": "Unsupported channel"})
		return
	}
	bot := domain.NotificationBot{ID: "bot-" + randomID(), ProjectID: strings.TrimSpace(req.ProjectID), Name: req.Name, Channel: channel, BotID: req.BotID, Enabled: req.Enabled, Health: "unchecked", WriteApproval: domain.BotWriteReadOnly}
	if old != nil {
		bot = *old
		bot.Name = req.Name
		bot.Enabled = req.Enabled
		if req.Channel != "" && channel != old.ChannelKind() {
			c.JSON(400, gin.H{"error": repo.ErrBotImmutableField.Error(), "code": "immutable_field"})
			return
		}
		channel = old.ChannelKind()
		if old.BotID != req.BotID {
			if channel != domain.BotChannelWeCom {
				c.JSON(400, gin.H{"error": repo.ErrBotImmutableField.Error(), "code": "immutable_field"})
				return
			}
			if req.Secret == "" {
				c.JSON(400, gin.H{"error": "A new Secret is required when changing the Bot ID"})
				return
			}
			bot.BotID = req.BotID
			bot.Target = nil
			bot.Health = "unchecked"
			bot.LastCheckedAt = nil
		}
	}
	if !botChannelOpen(channel) {
		c.JSON(409, gin.H{"error": "This channel is not available yet", "code": "channel_not_ready"})
		return
	}
	if req.WriteApproval != nil {
		switch mode := strings.TrimSpace(*req.WriteApproval); {
		case mode == domain.BotWriteReadOnly, mode == domain.BotWriteConfirm:
			// Web confirmation works on every channel: drafts run only
			// after the bound user confirms them on the platform page.
			bot.WriteApproval = mode
		case mode == domain.BotWriteAuto && channel == domain.BotChannelWeCom:
			bot.WriteApproval = mode
		default:
			c.JSON(400, gin.H{"error": "This channel only supports read-only queries or web confirmation"})
			return
		}
	}
	if req.InteractionEnabled != nil {
		bot.InteractionEnabled = *req.InteractionEnabled
	}
	if channel == domain.BotChannelDingTalk {
		corp := ""
		if req.TenantKey != nil {
			corp = strings.TrimSpace(*req.TenantKey)
		}
		switch {
		case corp == "" && old == nil:
			c.JSON(400, gin.H{"error": "Enter the DingTalk enterprise CorpId", "code": "tenant_required"})
			return
		case len(corp) > 191 || strings.ContainsAny(corp, " \t\r\n"):
			c.JSON(400, gin.H{"error": "Invalid DingTalk enterprise CorpId format"})
			return
		case corp != "" && old != nil && old.TenantState == domain.BotTenantLocked && corp != old.TenantKey:
			c.JSON(400, gin.H{"error": "Enterprise is already confirmed; create a new configuration to switch enterprises", "code": "immutable_field"})
			return
		case corp != "":
			bot.TenantExpected = corp
			if user, ok := h.requestUser(c.Request, true); ok && user != nil {
				bot.TenantExpectedBy = user.ID
			}
		}
		if req.CardTemplateID != nil {
			tpl := strings.TrimSpace(*req.CardTemplateID)
			if len(tpl) > 128 || strings.ContainsAny(tpl, " \t\r\n/?#") {
				c.JSON(400, gin.H{"error": "Invalid DingTalk interactive card template ID format"})
				return
			}
			bot.CardTemplateID = tpl
		}
	}
	if req.Model != nil {
		model, err := normalizeFeatureModel(*req.Model)
		if err != nil {
			c.JSON(400, gin.H{"error": err.Error()})
			return
		}
		// Preserve validation on the legacy, unqualified CodeBuddy field.
		// Explicit CLI IDs are checked by their own model service at runtime.
		if !assistantModelHasEnginePrefix(model) && !codeBuddyIsDefaultModel(model) &&
			(old == nil || old.Model != model) && !assistantCatalogLists(assistantKnownCatalog(), model) {
			c.JSON(400, gin.H{"error": errFeatureModel.Error()})
			return
		}
		bot.Model = model
	}
	if bot.Model == "" {
		bot.Model = domain.DefaultNotificationReportModel
	}
	if !h.access(c, bot.ProjectID, true) {
		return
	}
	if old == nil {
		if user, ok := h.requestUser(c.Request, true); ok && user != nil {
			bot.OwnerID = user.ID
		}
		if req.Secret == "" {
			c.JSON(400, gin.H{"error": "Secret is required when creating a bot"})
			return
		}
	}
	if req.Secret != "" {
		bot.SecretConfigured = true
		bot.Health = "unchecked"
		bot.LastCheckedAt = nil
		// New channels verify the credential before anything is stored, outside
		// the database transaction; a failure keeps the previous configuration.
		if channel != domain.BotChannelWeCom {
			adapter, err := h.service.Interactions.Channel(bot)
			if err != nil {
				c.JSON(409, gin.H{"error": "This channel is not available yet", "code": "channel_not_ready"})
				return
			}
			verified, err := adapter.Verify(c.Request.Context(), bot, botinteraction.Credential{Secret: req.Secret})
			if err != nil {
				c.JSON(400, gin.H{"error": "Credential verification failed: " + err.Error(), "code": "credential_invalid"})
				return
			}
			bot.Health = "ready"
			now := time.Now().UTC()
			bot.LastCheckedAt = &now
			if verified.TenantName != "" {
				bot.TenantName = verified.TenantName
			}
			if channel == domain.BotChannelTelegram {
				bot.TenantKey = verified.TenantKey
				bot.TenantState = domain.BotTenantLocked
				bot.TenantConfirmedAt = &now
			}
		}
	}
	// A target is accepted only after refreshing the real provider list. Never trust a posted name/type.
	if bot.InteractionEnabled {
		if bot.OwnerID == 0 {
			c.JSON(400, gin.H{"error": "Sign in to create an interactive bot; the platform records the creator's execution identity"})
			return
		}
	}
	var switchedTarget *domain.BotChat
	if req.TargetID != nil {
		if *req.TargetID == "" {
			bot.Target = nil
		} else if channel == domain.BotChannelTelegram {
			targetID := strings.TrimSpace(*req.TargetID)
			now := time.Now().UTC()
			chatType := "single"
			if strings.HasPrefix(targetID, "-") {
				chatType = "group"
			}
			chatName := "Telegram " + targetID
			if secret, err := h.repo.BotCredential(bot.ID); err == nil && secret != "" {
				if discovered, err := botinteraction.DiscoverTelegramChats(c.Request.Context(), secret); err == nil {
					for _, ch := range discovered {
						if ch.ID == targetID {
							chatType = ch.Type
							chatName = ch.Name
							break
						}
					}
				}
			}
			bot.Target = &domain.BotChat{
				ID:         targetID,
				Type:       chatType,
				Name:       chatName,
				VerifiedAt: &now,
			}
			bot.Health = "ready"
			bot.LastCheckedAt = &now
		} else if channel != domain.BotChannelWeCom {
			// Feishu/DingTalk: a bound private-chat sender of this
			// configuration, accepted only after a trial send succeeded.
			if old == nil || req.Secret != "" {
				c.JSON(400, gin.H{"error": "Save credentials before selecting a notification recipient"})
				return
			}
			unchanged := old.Target != nil && old.Target.ID == *req.TargetID && old.Target.VerifiedAt != nil
			if !unchanged {
				if !bot.Enabled {
					c.JSON(409, gin.H{"error": "Enable this bot before running a trial send and selecting a notification recipient"})
					return
				}
				if pending, err := h.repo.PendingNotificationsForOtherTargets(bot.ID, *req.TargetID); err != nil {
					respond(c, err)
					return
				} else if pending > 0 && req.PendingTargetAction != "cancel" && req.PendingTargetAction != "migrate" {
					c.JSON(409, gin.H{"error": fmt.Sprintf("The previous recipient still has %d pending notifications; choose cancel or migrate to the new recipient", pending), "code": "pending_deliveries", "pending": pending})
					return
				}
				target, err := h.service.VerifyPushTarget(c.Request.Context(), bot, *req.TargetID)
				if err != nil {
					var failed *notification.PushTargetError
					switch {
					case errors.As(err, &failed):
						c.JSON(502, gin.H{"error": "Trial send failed; recipient was not saved: " + failed.Error(), "code": "push_trial_failed", "outcome": failed.Result.Outcome})
					case errors.Is(err, notification.ErrPushTargetUnverified):
						c.JSON(409, gin.H{"error": "You can only select members who have linked their platform account in a direct chat with this bot", "code": "push_target_unverified"})
					default:
						c.JSON(409, gin.H{"error": err.Error(), "code": "push_target_unavailable"})
					}
					return
				}
				bot.Target = &target
				switchedTarget = &target
			}
		} else {
			if old == nil || req.Secret != "" || old.BotID != req.BotID {
				c.JSON(400, gin.H{"error": "Save credentials before refreshing and selecting a target chat"})
				return
			}
			chats, err := h.service.Sessions(c.Request.Context(), bot)
			if err != nil {
				h.providerError(c, err)
				return
			}
			found := false
			for _, chat := range chats {
				if chat.ID == *req.TargetID {
					target := chat
					bot.Target = &target
					found = true
					break
				}
			}
			if !found {
				c.JSON(409, gin.H{"error": "Target chat is no longer available; refresh the list"})
				return
			}
			bot.Health = "ready"
			now := time.Now().UTC()
			bot.LastCheckedAt = &now
		}
	}
	saved, err := h.repo.SaveNotificationBotChecked(bot, req.Secret, req.ConfigVersion)
	if err != nil {
		botSaveError(c, err)
		return
	}
	if switchedTarget != nil && (req.PendingTargetAction == "cancel" || req.PendingTargetAction == "migrate") {
		if _, err := h.repo.SwitchNotificationTarget(saved.ID, *switchedTarget, req.PendingTargetAction); err != nil {
			respond(c, err)
			return
		}
	}
	stored, err := h.repo.NotificationBot(saved.ID)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(200, stored)
}

// botChannelOpen reports the channels configurable in this release.
func botChannelOpen(channel string) bool {
	return channel == domain.BotChannelWeCom || channel == domain.BotChannelFeishu || channel == domain.BotChannelDingTalk || channel == domain.BotChannelTelegram
}

func botSaveError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, repo.ErrInteractiveBotAlreadyExists):
		c.JSON(409, gin.H{"error": "This app already has chat enabled in another configuration; reuse that configuration", "code": "receive_slot_taken"})
	case errors.Is(err, repo.ErrBotConfigChanged):
		c.JSON(409, gin.H{"error": "Configuration was modified by someone else; refresh and retry", "code": "config_changed"})
	case errors.Is(err, repo.ErrBotImmutableField):
		c.JSON(400, gin.H{"error": err.Error(), "code": "immutable_field"})
	case errors.Is(err, repo.ErrCredentialKeyMissing):
		c.JSON(503, gin.H{"error": "Platform credential encryption key is not configured; cannot save Secret yet, contact an administrator", "code": "credential_key_missing"})
	default:
		respond(c, err)
	}
}

// tenant reads the enterprise information the channel reports for the
// stored credential, shown next to the candidate on the confirmation page.
func (h *notificationHandlers) tenant(c *gin.Context) {
	bot, ok := h.find(c, true)
	if !ok {
		return
	}
	adapter, err := h.service.Interactions.Channel(bot)
	if err != nil || bot.ChannelKind() == domain.BotChannelWeCom {
		c.JSON(409, gin.H{"error": "This channel does not require enterprise confirmation", "code": "channel_not_ready"})
		return
	}
	secret, err := h.repo.BotCredential(bot.ID)
	if err != nil {
		c.JSON(409, gin.H{"error": "Bot credentials are unavailable"})
		return
	}
	info := gin.H{"tenantState": bot.TenantState, "candidate": bot.TenantCandidate, "tenantKey": bot.TenantKey, "configVersion": bot.ConfigVersion}
	if verified, err := adapter.Verify(c.Request.Context(), bot, botinteraction.Credential{Secret: secret}); err == nil {
		info["queried"] = gin.H{"tenantKey": verified.TenantKey, "tenantName": verified.TenantName}
		if verified.TenantName != "" && verified.TenantName != bot.TenantName {
			_ = h.repo.SetBotTenantName(bot.ID, verified.TenantName)
		}
	} else {
		info["queryError"] = err.Error()
	}
	c.JSON(200, info)
}

// tenantConfirm locks the candidate enterprise scope (Bot managers only).
func (h *notificationHandlers) tenantConfirm(c *gin.Context) {
	bot, ok := h.find(c, true)
	if !ok {
		return
	}
	if !botBindingSameOrigin(c) {
		c.JSON(403, gin.H{"error": "Operate from the platform page"})
		return
	}
	var req struct {
		TenantKey     string `json:"tenantKey"`
		ConfigVersion int64  `json:"configVersion"`
		Rediscover    bool   `json:"rediscover"`
	}
	if !decode(c, &req) {
		return
	}
	var saved domain.NotificationBot
	var err error
	if req.Rediscover {
		saved, err = h.repo.RediscoverBotTenant(bot.ID, req.ConfigVersion)
	} else {
		actor := int64(0)
		if user, ok := h.requestUser(c.Request, true); ok && user != nil {
			actor = user.ID
		}
		saved, err = h.repo.ConfirmBotTenant(bot.ID, strings.TrimSpace(req.TenantKey), req.ConfigVersion, actor)
	}
	switch {
	case errors.Is(err, repo.ErrBotTenantCandidate):
		c.JSON(409, gin.H{"error": "Enterprise candidate changed or no longer matches the current credentials; refresh and confirm again", "code": "tenant_candidate_mismatch"})
		return
	case err != nil:
		botSaveError(c, err)
		return
	}
	stored, err := h.repo.NotificationBot(saved.ID)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(200, stored)
}

func (h *notificationHandlers) sessions(c *gin.Context) {
	bot, ok := h.find(c, true)
	if !ok {
		return
	}
	if bot.ChannelKind() == domain.BotChannelTelegram {
		var chats []domain.BotChat
		seen := map[string]bool{}
		if bot.Target != nil && strings.TrimSpace(bot.Target.ID) != "" {
			seen[bot.Target.ID] = true
			chats = append(chats, *bot.Target)
		}
		if secret, err := h.repo.BotCredential(bot.ID); err == nil && secret != "" {
			if discovered, err := botinteraction.DiscoverTelegramChats(c.Request.Context(), secret); err == nil {
				for _, ch := range discovered {
					if !seen[ch.ID] {
						seen[ch.ID] = true
						chats = append(chats, ch)
					}
				}
			}
		}
		if convs, err := h.repo.BotConversations(bot.ID); err == nil {
			for _, conv := range convs {
				id := strings.TrimSpace(conv.ChatID)
				if id == "" || seen[id] {
					continue
				}
				seen[id] = true
				kind := conv.ChatType
				if kind == "" {
					kind = "single"
					if strings.HasPrefix(id, "-") {
						kind = "group"
					}
				}
				chats = append(chats, domain.BotChat{ID: id, Type: kind, Name: "Telegram " + id})
			}
		}
		query := strings.ToLower(strings.TrimSpace(c.Query("q")))
		filtered := make([]domain.BotChat, 0, len(chats))
		for _, chat := range chats {
			if query == "" || strings.Contains(strings.ToLower(chat.Name), query) || strings.Contains(strings.ToLower(chat.ID), query) {
				filtered = append(filtered, chat)
			}
		}
		c.JSON(200, gin.H{"sessions": filtered, "total": len(chats), "checkedAt": time.Now().UTC()})
		return
	}
	chats, err := h.service.Sessions(c.Request.Context(), bot)
	if err != nil && bot.ChannelKind() != domain.BotChannelWeCom {
		c.JSON(409, gin.H{"error": err.Error(), "code": "push_target_unavailable"})
		return
	}
	if err != nil {
		h.providerError(c, err)
		return
	}
	query := strings.ToLower(strings.TrimSpace(c.Query("q")))
	filtered := make([]domain.BotChat, 0, len(chats))
	for _, chat := range chats {
		if query == "" || strings.Contains(strings.ToLower(chat.Name), query) {
			filtered = append(filtered, chat)
		}
	}
	c.JSON(200, gin.H{"sessions": filtered, "total": len(chats), "checkedAt": time.Now().UTC()})
}
func (h *notificationHandlers) test(c *gin.Context) {
	bot, ok := h.find(c, true)
	if !ok {
		return
	}
	if bot.ChannelKind() == domain.BotChannelTelegram {
		h.testTelegram(c, bot)
		return
	}
	if bot.Target == nil {
		c.JSON(400, gin.H{"error": "Choose and save a target chat first"})
		return
	}
	if bot.ChannelKind() != domain.BotChannelWeCom {
		// The test re-runs the trial send and refreshes the verification.
		target, err := h.service.VerifyPushTarget(c.Request.Context(), bot, bot.Target.ID)
		var failed *notification.PushTargetError
		switch {
		case errors.As(err, &failed):
			c.JSON(502, gin.H{"error": failed.Error(), "code": "push_trial_failed", "outcome": failed.Result.Outcome})
		case err != nil:
			c.JSON(409, gin.H{"error": err.Error(), "code": "push_target_unavailable"})
		default:
			c.JSON(200, gin.H{"success": true, "targetName": target.Name})
		}
		return
	}
	content := "### Platform Notification Test\nBot: " + bot.Name + "\nThis is a test notification and does not reflect actual task status."
	now := time.Now().UTC()
	item := domain.NotificationDelivery{ID: "test-" + randomID(), ProjectID: bot.ProjectID, BotID: bot.ID, EventType: "test", TargetID: bot.Target.ID, TargetName: bot.Target.Name, Content: content, Status: "sending", Attempts: 1, LeaseToken: randomID(), CreatedAt: now, NextAttemptAt: now}
	until := now.Add(2 * time.Minute)
	item.LeaseUntil = &until
	if err := h.repo.CreateNotificationDelivery(item); err != nil {
		respond(c, err)
		return
	}
	if err := h.service.Send(c.Request.Context(), bot, bot.Target.ID, content); err != nil {
		status := "failed"
		var pe *notification.ProviderError
		if errors.As(err, &pe) {
			switch pe.Code {
			case 850003, 853004:
				status = "awaiting_authorization"
			case 404:
				status = "target_unavailable"
			}
		}
		_ = h.repo.FinishNotification(item, status, err.Error(), now)
		h.providerError(c, err)
		return
	}
	if err := h.repo.FinishNotification(item, "sent", "", now); err != nil {
		respond(c, err)
		return
	}
	c.JSON(200, gin.H{"success": true, "targetName": bot.Target.Name})
}

func (h *notificationHandlers) testTelegram(c *gin.Context, bot domain.NotificationBot) {
	if !bot.Enabled {
		c.JSON(400, gin.H{"error": "Enable this Telegram bot before sending a test notification"})
		return
	}
	now := time.Now().UTC()
	target := bot.Target
	if target == nil || strings.TrimSpace(target.ID) == "" {
		// Auto-discover the latest chat that sent /start or messaged this bot.
		if secret, err := h.repo.BotCredential(bot.ID); err == nil && secret != "" {
			if discovered, err := botinteraction.DiscoverTelegramChats(c.Request.Context(), secret); err == nil && len(discovered) > 0 {
				ch := discovered[0]
				ch.VerifiedAt = &now
				target = &ch
				bot.Target = target
				bot.Health = "ready"
				bot.LastCheckedAt = &now
				_, _ = h.repo.SaveNotificationBotChecked(bot, "", nil)
			}
		}
	}
	if target == nil || strings.TrimSpace(target.ID) == "" {
		if convs, err := h.repo.BotConversations(bot.ID); err == nil && len(convs) > 0 {
			cid := strings.TrimSpace(convs[0].ChatID)
			if cid != "" {
				ctype := convs[0].ChatType
				if ctype == "" {
					ctype = "single"
					if strings.HasPrefix(cid, "-") {
						ctype = "group"
					}
				}
				target = &domain.BotChat{ID: cid, Type: ctype, Name: "Telegram " + cid, VerifiedAt: &now}
				bot.Target = target
				_, _ = h.repo.SaveNotificationBotChecked(bot, "", nil)
			}
		}
	}
	if target == nil || strings.TrimSpace(target.ID) == "" {
		handle := strings.TrimSpace(bot.TenantName)
		if handle == "" {
			handle = "@" + strings.TrimPrefix(strings.TrimSpace(bot.BotID), "@")
		}
		c.JSON(400, gin.H{
			"error": fmt.Sprintf("No Telegram chat linked yet. Open %s in Telegram and send /start (or add the bot to your team group and send any message), then click Test again.", handle),
			"code":  "telegram_chat_required",
		})
		return
	}
	projName := bot.ProjectID
	if p, ok := h.repo.Project(bot.ProjectID); ok && strings.TrimSpace(p.Name) != "" {
		projName = p.Name
	}
	summary := fmt.Sprintf("Orqestra Software Factory · Telegram Connected\nProject: %s\nServer Engine: Online (24/7)\nBot: %s", projName, bot.Name)
	item := domain.NotificationDelivery{
		ID:            "test-" + randomID(),
		ProjectID:     bot.ProjectID,
		BotID:         bot.ID,
		EventType:     "test",
		TargetID:      target.ID,
		TargetName:    target.Name,
		Content:       summary,
		Status:        "sending",
		Attempts:      1,
		LeaseToken:    randomID(),
		CreatedAt:     now,
		NextAttemptAt: now,
	}
	until := now.Add(2 * time.Minute)
	item.LeaseUntil = &until
	if err := h.repo.CreateNotificationDelivery(item); err != nil {
		respond(c, err)
		return
	}
	res := h.service.Interactions.Push(c.Request.Context(), bot, botinteraction.OutboundMessage{
		ChatID:   target.ID,
		ChatType: target.Type,
		Text:     summary,
		Card: &botinteraction.PushCard{
			DeliveryID: item.ID,
			Tag:        "FACTORY · CONNECTED",
			Title:      "Orqestra Software Factory · Telegram Ready",
			Body:       "Your 24/7 server-side Software Factory is now connected to this Telegram chat.",
			Rows: [][2]string{
				{"Project", projName},
				{"Execution", "Platform Server Engine (24/7)"},
				{"Review Gates", "Show / Ask approvals · Ship digests · Refinery conflicts"},
				{"Bot", bot.Name},
			},
			Hint: "When a LOOP needs human review, encounters a Holdout catch, or hits a Merge Queue conflict, alerts will arrive here immediately.",
		},
	})
	if res.Outcome != botinteraction.Delivered {
		errMsg := strings.TrimSpace(res.SafeDetail)
		if errMsg == "" {
			errMsg = "Telegram delivery failed (" + string(res.Outcome) + ")"
		}
		_ = h.repo.FinishNotification(item, "failed", errMsg, now)
		c.JSON(502, gin.H{"error": errMsg, "code": "telegram_send_failed"})
		return
	}
	_ = h.repo.FinishNotification(item, "sent", "", now)
	c.JSON(200, gin.H{"success": true, "targetId": target.ID, "targetName": target.Name})
}

// verifyTarget sends a trial proactive message to a bound member without
// changing the notification target, so the member becomes a verified push
// target (for example before switching an expired DingTalk reply).
func (h *notificationHandlers) verifyTarget(c *gin.Context) {
	bot, ok := h.find(c, true)
	if !ok {
		return
	}
	if bot.ChannelKind() == domain.BotChannelWeCom {
		c.JSON(409, gin.H{"error": "WeCom does not require trial send verification", "code": "state_conflict"})
		return
	}
	if !botBindingSameOrigin(c) {
		c.JSON(403, gin.H{"error": "Operate from the platform page"})
		return
	}
	var req struct {
		TargetID string `json:"targetId"`
	}
	if !decode(c, &req) {
		return
	}
	target, err := h.service.VerifyPushTarget(c.Request.Context(), bot, strings.TrimSpace(req.TargetID))
	var failed *notification.PushTargetError
	switch {
	case errors.As(err, &failed):
		c.JSON(502, gin.H{"error": "Trial send failed: " + failed.Error(), "code": "push_trial_failed", "outcome": failed.Result.Outcome})
	case errors.Is(err, notification.ErrPushTargetUnverified):
		c.JSON(409, gin.H{"error": "Trial sends can only target members who have linked their platform account in a direct chat with this bot", "code": "push_target_unverified"})
	case err != nil:
		c.JSON(409, gin.H{"error": err.Error(), "code": "push_target_unavailable"})
	default:
		c.JSON(200, target)
	}
}

func (h *notificationHandlers) providerError(c *gin.Context, err error) {
	code := 0
	var pe *notification.ProviderError
	if errors.As(err, &pe) {
		code = pe.Code
	}
	c.JSON(502, gin.H{"error": err.Error(), "code": code})
}
func (h *notificationHandlers) deliveries(c *gin.Context) {
	projectID := strings.TrimSpace(c.Query("projectId"))
	if !h.access(c, projectID, false) {
		return
	}
	items, err := h.repo.NotificationDeliveries(projectID)
	if err != nil {
		respond(c, err)
		return
	}
	c.JSON(200, items)
}
func (h *notificationHandlers) retry(c *gin.Context) {
	projectID := strings.TrimSpace(c.Query("projectId"))
	if !h.access(c, projectID, true) {
		return
	}
	// Only a Bot manager may resend to its configured recipient.
	items, err := h.repo.NotificationDeliveries(projectID)
	if err != nil {
		respond(c, err)
		return
	}
	for _, item := range items {
		if item.ID == c.Param("deliveryId") {
			bot, err := h.repo.NotificationBot(item.BotID)
			if err != nil {
				c.JSON(404, gin.H{"error": "The bot was deleted"})
				return
			}
			if !h.managed(c, bot) {
				return
			}
			if c.Request.URL.Path == "/api/notification-deliveries/"+item.ID+"/confirm" {
				actor := int64(0)
				if user, ok := h.requestUser(c.Request, true); ok && user != nil {
					actor = user.ID
				}
				err = h.repo.ConfirmNotificationReceived(projectID, item.ID, actor)
				if errors.Is(err, gorm.ErrRecordNotFound) {
					c.JSON(409, gin.H{"error": "Only deliveries with unknown status can be confirmed as received"})
					return
				}
				respond(c, err)
				return
			}
			err = h.repo.RetryNotification(projectID, item.ID)
			if errors.Is(err, gorm.ErrRecordNotFound) {
				c.JSON(409, gin.H{"error": "This delivery cannot be retried"})
				return
			}
			respond(c, err)
			return
		}
	}
	c.JSON(404, gin.H{"error": "Delivery record not found"})
}

func (h *notificationHandlers) preview(c *gin.Context) {
	var req struct {
		ProjectID  string                     `json:"projectId"`
		Binding    domain.NotificationBinding `json:"binding"`
		SourceType string                     `json:"sourceType"`
	}
	if !decode(c, &req) {
		return
	}
	if !h.access(c, req.ProjectID, false) {
		return
	}
	project, _ := h.repo.Project(req.ProjectID)
	lang := locale.Request(c.Request)
	values := map[string]string{"project": project.Name, "workflow": "Requirement delivery", "node": "Implement feature", "status": "Node completed", "issue.title": "Improve sign-in validation", "issue.id": "example-1", "task.name": "Daily progress summary", "input": "Improve and verify sign-in validation", "error": "Example failure detail"}
	if req.Binding.Scope == "run" {
		values["status"] = "LOOP completed"
		values["node"] = "All nodes"
	}
	if req.SourceType == "schedule_job" || req.SourceType == "assistant_task" {
		values["status"] = "Task completed"
	}
	result := "Sign-in validation was improved and verified.\n\n```notification\n{\"title\":\"Sign-in validation progress\",\"summary\":\"Validation updated and tested.\",\"body\":\"The implementation is ready for acceptance.\"}\n```"
	if req.Binding.Scope == "run" {
		result = domain.BuildWorkflowNotificationResult(domain.Run{ExecutionContext: domain.TelemetryContext{Language: string(lang)}, WorkflowSnapshot: domain.WorkflowDefinition{Name: "Requirement delivery", Nodes: []domain.WorkflowNode{{ID: "plan", Name: "Analyze requirement"}, {ID: "impl", Name: "Implement and verify"}}}, Nodes: map[string]*domain.NodeRun{"plan": {Status: "succeeded", Output: "Acceptance criteria confirmed"}, "impl": {Status: "succeeded", Output: result}}})
	}
	content, source, err := domain.RenderNotification(req.Binding, domain.NotificationContext{Language: lang, Values: values, Result: result, Fallback: "Example execution completed", SourceType: req.SourceType})
	if err != nil {
		c.JSON(400, gin.H{"error": err.Error()})
		return
	}
	link := h.service.PublicAddress() + "/#/runs/example"
	content = strings.ReplaceAll(content, domain.NotificationURLMarker, link)
	c.JSON(200, gin.H{"content": content, "contentSource": source, "note": "Sample preview only; no message is sent. AI content is generated during actual execution."})
}
