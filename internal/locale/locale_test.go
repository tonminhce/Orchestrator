package locale

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRequestLanguageAlwaysEnglish(t *testing.T) {
	tests := []struct {
		name, accept, preference, override string
	}{
		{name: "international browser", accept: "en-US,en;q=0.9"},
		{name: "other browser language", accept: "fr-CA,fr;q=0.9,zh;q=0.5"},
		{name: "legacy preference cookie", accept: "zh-CN", preference: "zh"},
		{name: "API override header", accept: "en-US", preference: "en", override: "zh"},
		{name: "wildcard header", accept: "*"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/bootstrap", nil)
			if tt.accept != "" {
				req.Header.Set("Accept-Language", tt.accept)
			}
			if tt.override != "" {
				req.Header.Set("X-Orqestra-Language", tt.override)
			}
			if tt.preference != "" {
				req.AddCookie(&http.Cookie{Name: Cookie, Value: tt.preference})
			}
			if got := Request(req); got != English {
				t.Fatalf("locale = %q, want %q", got, English)
			}
		})
	}
}

func TestHelpersAndContainsHan(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/assistant/chat", nil)
	if got := FromContext(WithContext(req.Context(), English)); got != English {
		t.Fatalf("FromContext = %q, want English", got)
	}
	if got := ForMessage("hello world"); got != English {
		t.Fatalf("ForMessage = %q, want English", got)
	}
	if got := English.Text("fallback", "English text"); got != "English text" {
		t.Fatalf("Text = %q, want English text", got)
	}
	if !ContainsHan("hello \u4e2d\u6587") {
		t.Fatal("ContainsHan should detect Han runes")
	}
	if ContainsHan("hello English") {
		t.Fatal("ContainsHan should return false for ASCII English")
	}
}
