package httpapi

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"agentflow/internal/domain"
)

func TestStreamRunFrameWireCompatibilityAndSharedCache(t *testing.T) {
	t.Parallel()
	run := benchmarkStreamRunFixture()
	h := &streamHandlers{}

	var buf1, buf2 bytes.Buffer
	after1, logs1, err := h.writeRunStreamFrame(&buf1, run, 18, 19)
	if err != nil {
		t.Fatal(err)
	}
	if after1 != 20 || logs1 != 20 {
		t.Fatalf("unexpected cursors after=%d logsAfter=%d", after1, logs1)
	}
	frame1 := buf1.String()
	if !strings.HasPrefix(frame1, "id: 42\nevent: run\ndata: ") || !strings.HasSuffix(frame1, "\n\n") {
		t.Fatalf("unexpected SSE wire framing: %q", frame1)
	}
	jsonLine := strings.TrimSuffix(strings.TrimPrefix(frame1, "id: 42\nevent: run\ndata: "), "\n\n")
	var decoded struct {
		Run            domain.Run              `json:"run"`
		TelemetryDelta []domain.TelemetryEvent `json:"telemetryDelta"`
		LogDelta       []domain.LogRecord      `json:"logDelta"`
	}
	if err := json.Unmarshal([]byte(jsonLine), &decoded); err != nil {
		t.Fatalf("invalid frame JSON: %v", err)
	}
	if decoded.Run.ID != run.ID || decoded.Run.Revision != 42 || len(decoded.TelemetryDelta) != 2 || len(decoded.LogDelta) != 1 {
		t.Fatalf("unexpected decoded payload: rev=%d tel=%d logs=%d", decoded.Run.Revision, len(decoded.TelemetryDelta), len(decoded.LogDelta))
	}

	// Second subscriber with caught-up cursors reuses cached encoded run JSON and emits empty [] arrays.
	rawBefore := h.liveRunCache[run.ID].raw
	_, _, err = h.writeRunStreamFrame(&buf2, run, 20, 20)
	if err != nil {
		t.Fatal(err)
	}
	if &h.liveRunCache[run.ID].raw[0] != &rawBefore[0] {
		t.Fatal("expected cached liveRun JSON bytes to be reused")
	}
	frame2 := buf2.String()
	if !strings.Contains(frame2, `"telemetryDelta":[]`) || !strings.Contains(frame2, `"logDelta":[]`) {
		t.Fatalf("expected non-null empty arrays in frame2: %s", frame2)
	}

	// Revision bump invalidates cache entry.
	run.Revision = 43
	var buf3 bytes.Buffer
	if _, _, err := h.writeRunStreamFrame(&buf3, run, 20, 20); err != nil {
		t.Fatal(err)
	}
	if h.liveRunCache[run.ID].revision != 43 || !strings.HasPrefix(buf3.String(), "id: 43\n") {
		t.Fatalf("cache did not advance to revision 43: %+v", h.liveRunCache[run.ID])
	}
}

func TestClipRunTextUTF8AndKnowledgeMarker(t *testing.T) {
	t.Parallel()
	if got := clipRunText("abc", 0); got != "" {
		t.Fatalf("n=0 got %q", got)
	}
	if got := clipRunText("hello", 5); got != "hello" {
		t.Fatalf("exact len got %q", got)
	}
	if got := clipRunText("\u4f60\u597d\u4e16\u754c", 4); got != "\u4f60\u597d\u4e16\u754c" {
		t.Fatalf("utf8 exact rune count got %q", got)
	}
	if got := clipRunText("\u4f60\u597d\u4e16\u754c!", 3); got != "\u4f60\u597d\u4e16\u2026" {
		t.Fatalf("utf8 clip got %q", got)
	}
	if got := clipRunText("prefix [[knowledge:12345]] suffix", 20); got != "prefix…" {
		t.Fatalf("partial knowledge marker clip got %q", got)
	}
}
