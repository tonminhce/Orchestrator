package web

import (
	"slices"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

func TestHTMLPagesDefaultToEnglishWithoutLanguageSwitcher(t *testing.T) {
	attr := func(node *html.Node, key string) string {
		for _, a := range node.Attr {
			if a.Key == key {
				return a.Val
			}
		}
		return ""
	}
	for _, path := range []string{"index.html", "login.html"} {
		doc, err := html.Parse(strings.NewReader(readThemeSource(t, path)))
		if err != nil {
			t.Fatal(err)
		}
		lang := ""
		for node := range doc.Descendants() {
			if node.Data == "html" {
				lang = attr(node, "lang")
			}
			if slices.Contains(strings.Fields(attr(node, "class")), "lang-switch") {
				t.Errorf("%s should not expose a .lang-switch control", path)
			}
		}
		if lang != "en" {
			t.Errorf("%s <html lang> = %q; want en", path, lang)
		}
	}
}
