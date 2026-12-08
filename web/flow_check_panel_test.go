package web

import (
	"os"
	"strings"
	"testing"
)

// The check panel must yield to the properties drawer width when open and adapt columns to the remaining width.
func TestFlowCheckPanelYieldsToDrawer(t *testing.T) {
	b, err := os.ReadFile("app/flow-canvas.css")
	if err != nil {
		t.Fatal(err)
	}
	css := string(b)
	for _, want := range []string{
		"#flowView .fd-stagewrap.ai-open{--fd-drawer-width:min(368px,55%)}",
		"#flowView .fd-stagewrap.has-drawer .flow-check-panel{right:var(--fd-drawer-width)}",
		"#flowView .flow-check-grid{grid-template-columns:repeat(auto-fit,",
	} {
		if !strings.Contains(css, want) {
			t.Fatalf("flow-canvas.css missing %q", want)
		}
	}
}
