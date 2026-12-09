package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestExtractJSONObjectPrefersStreamResultOverToolDump(t *testing.T) {
	dump := `{"type":"conversation_record","id":"x","payload":{"comments":[{"body":"getDomainLastPackageInfo"}]}}`
	clarify := `{"summary":"Should not return invalid parameter when package is not found","questions":[{"id":"q1","question":"What should be returned when no package is found?","options":["Return empty data","Keep invalid parameter"]}],"ready":false}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, dump) + "}]}}\n" +
		"{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"tool_result\",\"content\":" + jsonQuote(t, dump) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":" + jsonQuote(t, clarify) + ",\"is_error\":false}"

	parsed, _ := extractClarifyResultJSON(raw)
	m, ok := parsed.(map[string]any)
	if !ok {
		t.Fatalf("parsed type %T", parsed)
	}
	if m["summary"] != "Should not return invalid parameter when package is not found" {
		t.Fatalf("picked %#v", parsed)
	}
	questions, _ := m["questions"].([]any)
	if len(questions) != 1 {
		t.Fatalf("questions=%v", m["questions"])
	}
}

func TestExtractJSONObjectRejectsDumpResult(t *testing.T) {
	dump := "Reading TAPD comments\n" + `{"type":"conversation_record","id":"x","payload":{"comments":[{"body":"blob"}]}}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, dump) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":" + jsonQuote(t, dump) + ",\"is_error\":false}"
	parsed, src := extractClarifyResultJSON(raw)
	if parsed != nil || src != "" {
		t.Fatalf("dump should not persist as summary: parsed=%#v src=%q", parsed, src)
	}
}

func TestExtractJSONObjectUnwrapsBareResultEnvelope(t *testing.T) {
	raw := `{"type":"result","result":"{\"summary\":\"enough\",\"questions\":[],\"ready\":true}"}`
	parsed, _ := extractClarifyResultJSON(raw)
	m, _ := parsed.(map[string]any)
	if m["summary"] != "enough" {
		t.Fatalf("parsed=%#v", parsed)
	}
}

func TestExtractClarifyResultJSONFromAssistantWhenResultIsChat(t *testing.T) {
	clarify := `{"summary":"Additional support needed for advanced routing CLB","questions":[{"id":"q1","question":"Which ingress path should be updated first?","options":["Deploy","Managed"]}],"ready":false}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, "Okay, I will continue confirming the scope.\n"+clarify) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"Okay, I will continue confirming the scope.\",\"is_error\":false}"
	parsed, _ := extractClarifyResultJSON(raw)
	m, ok := parsed.(map[string]any)
	if !ok {
		t.Fatalf("parsed type %T", parsed)
	}
	if m["summary"] != "Additional support needed for advanced routing CLB" {
		t.Fatalf("picked %#v", parsed)
	}
}

func TestExtractClarifyResultJSONPrefersProtocolOverDumpResult(t *testing.T) {
	dump := `{"type":"conversation_record","id":"x","payload":{"comments":[{"body":"blob"}]}}`
	clarify := `{"summary":"Align international retrieval with domestic site","questions":[{"id":"q1","question":"What if ownership transfer fails?","options":["Block","Alert"]}],"ready":false}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, clarify) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":" + jsonQuote(t, dump) + ",\"is_error\":false}"
	parsed, _ := extractClarifyResultJSON(raw)
	m, ok := parsed.(map[string]any)
	if !ok || m["summary"] != "Align international retrieval with domestic site" {
		t.Fatalf("picked %#v", parsed)
	}
}

func TestClarifyModelUserFacingOK(t *testing.T) {
	if err := parseClarifyModel(nil, "").userFacingOK(); err == nil {
		t.Fatal("empty payload should fail")
	}
	got := parseClarifyModel(map[string]any{
		"summary":   "Acceptance criteria still missing",
		"questions": []any{map[string]any{"question": "How should this be verified?", "options": []any{"API regression", "Manual verification"}}},
		"ready":     false,
	}, "")
	if err := got.userFacingOK(); err != nil {
		t.Fatal(err)
	}
	mcp := parseClarifyModel(map[string]any{
		"summary":  "Read original work item first",
		"mcpCalls": []any{map[string]any{"tool": "stories_get"}},
		"ready":    false,
	}, "")
	if err := mcp.userFacingOK(); err == nil {
		t.Fatal("mcp-only payload is not a user-facing clarification")
	}
}

func TestParseClarifyModelDropsJSONDumpOptions(t *testing.T) {
	dump := `{"type":"conversation_record","id":"tapd-chat","payload":{"comments":[{"body":"DescribeDomainLastPackageInfo"}]}}`
	parsed := map[string]any{
		"summary": "API returned invalid parameter when package is not found",
		"questions": []any{
			map[string]any{
				"id":       "q1",
				"question": "What should be returned when no package is found?",
				"options": []any{
					"Return empty data",
					map[string]any{"id": "keep", "label": "Keep invalid parameter error"},
					dump,
					map[string]any{"type": "conversation_record", "id": "blob", "payload": dump},
				},
			},
		},
		"ready": false,
	}
	got := parseClarifyModel(parsed, "")
	if len(got.Questions) != 1 {
		t.Fatalf("questions=%+v", got.Questions)
	}
	opts := got.Questions[0].Options
	if len(opts) != 2 || opts[0] != "Return empty data" || opts[1] != "Keep invalid parameter error" {
		t.Fatalf("options=%v", opts)
	}
	for _, opt := range opts {
		if strings.Contains(opt, "conversation_record") || strings.Contains(opt, "{") {
			t.Fatalf("json dump leaked into option %q", opt)
		}
	}
}

func TestParseClarifyModelParsesStringifiedOptionArray(t *testing.T) {
	parsed := map[string]any{
		"summary": "Acceptance criteria still missing",
		"questions": []any{
			map[string]any{
				"question": "How should this be verified?",
				"options":  `["API regression","Manual verification"]`,
			},
		},
	}
	got := parseClarifyModel(parsed, "")
	if len(got.Questions) != 1 {
		t.Fatalf("questions=%+v", got.Questions)
	}
	opts := got.Questions[0].Options
	if len(opts) != 2 || opts[0] != "API regression" || opts[1] != "Manual verification" {
		t.Fatalf("options=%v", opts)
	}
}

func TestParseClarifyModelExtractsQuestionsFromMixedDump(t *testing.T) {
	mixed := "Code verified: 4 retrieval intercept points\n" + `{"summary":"Align international retrieval with domestic site","questions":[{"id":"q4","question":"What if ownership transfer fails?","options":["Block transfer","Log alert"]}],"ready":false,"mcpCalls":[]}`
	got := parseClarifyModel(map[string]any{"summary": mixed, "questions": []any{}, "ready": false}, mixed)
	if got.Summary != "Align international retrieval with domestic site" {
		t.Fatalf("summary=%q", got.Summary)
	}
	if len(got.Questions) != 1 || got.Questions[0].Question != "What if ownership transfer fails?" {
		t.Fatalf("questions=%+v", got.Questions)
	}
	if len(got.Questions[0].Options) != 2 {
		t.Fatalf("options=%v", got.Questions[0].Options)
	}
}

func jsonQuote(t *testing.T, s string) string {
	t.Helper()
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestRecoverNativeClarificationRequiresAnswerableQuestions(t *testing.T) {
	for _, raw := range []string{
		`{"summary":"Business reason still needs confirmation","questions":[],"ready":false,"assessment":{"missing":["Business reason is unclear"]}}`,
		`{"summary":"Input method still needs confirmation","questions":[{"id":"q1","question":"How are IDs entered?","options":[]}],"ready":false}`,
		`{"summary":"Input method still needs confirmation","questions":[{"id":"q1","question":"How are IDs entered?","options":["File"]}],"ready":false}`,
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Code reviewed; need to confirm the specific business purpose and input method before implementing."}]}}`,
	} {
		if _, _, ok := recoverNativeClarification(raw); ok {
			t.Fatalf("unanswerable output must not bypass terminal validation: %s", raw)
		}
	}
	raw := `{"summary":"File path required","questions":[{"id":"q1","question":"Where is the ID file located?","options":[],"freeText":true}],"ready":false}`
	parsed, _, ok := recoverNativeClarification(raw)
	if !ok {
		t.Fatal("explicit free-text questions must recover")
	}
	got := parseClarifyModel(parsed, "")
	if len(got.Questions) != 1 || !got.Questions[0].FreeText {
		t.Fatalf("freeText lost during normalization: %+v", got.Questions)
	}
}

func TestClarifyOptionLabelKeepsFullText(t *testing.T) {
	long := strings.TrimSpace(strings.Repeat("International validation and quota ", 10))
	got := clarifyOptionLabel(long)
	if got != long || strings.Contains(got, "…") {
		t.Fatalf("option truncated to %d runes: %q", len([]rune(got)), got)
	}
}

func TestStripGitCLINoise(t *testing.T) {
	raw := "clone clarify workspace: exit status 128: \x1b[31mAuthentication failed\x1b[0m for 'https://git.example.com/a/b.git'"
	got := stripGitCLINoise(raw)
	if strings.Contains(got, "[31m") || strings.Contains(got, "\x1b") {
		t.Fatalf("ansi left in %q", got)
	}
	if !strings.Contains(got, "Authentication failed") {
		t.Fatalf("reason lost: %q", got)
	}
}
