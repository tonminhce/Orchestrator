package locale

import (
	"context"
	"net/http"
	"unicode"
)

type Language string

const (
	English Language = "en"
	Chinese Language = "zh"
	Cookie           = "orqestra_lang"
)

type contextKey struct{}

// Request always resolves to English now that the platform runs natively in English.
func Request(_ *http.Request) Language {
	return English
}

// WithContext returns a copy of ctx carrying lang.
func WithContext(ctx context.Context, lang Language) context.Context {
	return context.WithValue(ctx, contextKey{}, lang)
}

// FromContext always resolves to English.
func FromContext(_ context.Context) Language {
	return English
}

// Text returns the English text when provided, falling back to the primary string otherwise.
func (l Language) Text(zh, en string) string {
	if en != "" {
		return en
	}
	return zh
}

// ForMessage resolves the reply language for an incoming message to English.
func ForMessage(_ string) Language {
	return English
}

// ContainsHan reports whether text contains any Han ideograph runes.
func ContainsHan(text string) bool {
	for _, r := range text {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}
