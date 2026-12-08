package locale

import (
	_ "embed"
	"encoding/json"
)

//go:embed messages.en.json
var englishJSON []byte

var englishMessages = loadEnglishMessages()

func loadEnglishMessages() map[string]string {
	var messages map[string]string
	if err := json.Unmarshal(englishJSON, &messages); err != nil {
		panic(err)
	}
	return messages
}

// EnglishMessage looks up a mapped message override, if configured.
func EnglishMessage(message string) (string, bool) {
	translated, ok := englishMessages[message]
	return translated, ok
}

// Message preserves the native-English platform message or returns a configured override.
func (l Language) Message(text string) string {
	if translated, ok := EnglishMessage(text); ok {
		return translated
	}
	return text
}
