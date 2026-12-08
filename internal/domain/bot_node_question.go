package domain

import "agentflow/internal/locale"

// NodeAnswerHint tells a chat how to answer a node question. DingTalk does
// not report which message a reply quotes, so it only offers the prefix.
func NodeAnswerHint(channel, chatType string, languages ...locale.Language) string {
	hint := `Send "Answer: your answer"`
	if chatType == "group" {
		hint = `Mention the bot and send "Answer: your answer"`
	}
	if channel != BotChannelDingTalk {
		hint += " or reply to this message"
	}
	return hint + ". The node will continue with your answer."
}
