package httpapi

import (
	"context"
	"errors"
	"strings"
	"testing"

	"agentflow/internal/locale"
)

func TestNativePromptsAreToolFirst(t *testing.T) {
	prompts := []string{
		assistantSystemPromptText(),
		scheduledAssistantPrompt(assistantTask{Name: "n", Prompt: "p", ProjectID: "platform"}, assistantExecMode{AutoWrite: true}),
		clarifySystemPrompt(locale.English, "intro", "mcp-step", "focus"),
		clarifyNativeRetryPrompt(locale.English),
		assistantNativeRetryPrompt(),
		agentToolInstructions(AgentToolClarify, locale.English),
		agentToolInstructions(AgentToolAssistant, locale.English),
		agentToolInstructions(AgentToolScheduled, locale.English),
		clarifyResumeTurnPrompt(locale.English, "Title", "hello", 4),
	}
	forbidden := []string{
		"do not print again",
		"do not output json",
		"mcpCalls",
		"return only json",
		"return only protocol json",
		"do not use drafts",
		"do not use mcpcalls",
		"use mcpcalls",
		`{"message"`,
		`"drafts":`,
		"Dockerfile body",
		"arguments:",
		"parameter: message",
		"parameter: summary",
	}
	for i, prompt := range prompts {
		lower := strings.ToLower(prompt)
		for _, phrase := range forbidden {
			if strings.Contains(prompt, phrase) || strings.Contains(lower, strings.ToLower(phrase)) {
				t.Fatalf("native prompt %d contains patch language %q:\n%s", i, phrase, prompt)
			}
		}
	}
	if !strings.Contains(assistantSystemPromptText(), "submit_assistant_reply") {
		t.Fatal("native assistant prompt must require submit_assistant_reply")
	}
	if prompt := assistantSystemPromptText(); !strings.Contains(prompt, "register it on the requirement automatically") || strings.Contains(prompt, "workbench_delivery_register") || !strings.Contains(prompt, "only when the user explicitly asks") || strings.Contains(prompt, "workbench_github_") || strings.Contains(prompt, "submit_mr") {
		t.Fatalf("native assistant prompt must teach own-git delivery with explicit consent for shared branches:\n%s", prompt)
	}
	if !strings.Contains(clarifySystemPrompt(locale.English, "i", "m", "f"), "submit_clarification") {
		t.Fatal("native clarify prompt must require submit_clarification")
	}
}

func TestClarifyPromptsAnchorScopeWithoutScoring(t *testing.T) {
	system := clarifySystemPrompt(locale.English, "i", "m", "f")
	for _, want := range []string{"Scope rules", "define the scope", "Leave neighboring features, unrelated defects, improvements, and future extensions out of your questions and options", "Out of scope", "Set ready=true when nothing blocks implementation"} {
		if !strings.Contains(system, want) {
			t.Fatalf("system prompt missing %q:\n%s", want, system)
		}
	}
	for _, banned := range []string{"assessment", "score", "0-100", "which file"} {
		if strings.Contains(system, banned) || strings.Contains(clarifyNativeRetryPrompt(locale.English), banned) {
			t.Fatalf("clarify prompts must not mention %q", banned)
		}
	}
	resume := clarifyResumeTurnPrompt(locale.English, "International site binding alignment", "Update the domestic site too", 1)
	if !strings.Contains(resume, `"International site binding alignment"`) || !strings.Contains(resume, "Out of scope") || strings.Contains(resume, "clarification rounds") {
		t.Fatalf("resume prompt must re-anchor on the title:\n%s", resume)
	}
	if late := clarifyResumeTurnPrompt(locale.English, "x", "y", 3); !strings.Contains(late, "3 clarification rounds") || !strings.Contains(late, "ready=true") {
		t.Fatalf("resume prompt must push for a conclusion after several rounds:\n%s", late)
	}
}

func TestEnglishClarificationPromptsAndValidation(t *testing.T) {
	prompts := []string{
		clarifySystemPrompt(locale.English, "Analyze this requirement", "Read linked comments", "implementation blockers"),
		clarifyResumeTurnPrompt(locale.English, "CSV export", "Keep the existing permissions.", 3),
		clarifyNativeRetryPrompt(locale.English),
	}
	for _, prompt := range prompts {
		if locale.ContainsHan(prompt) || !strings.Contains(prompt, "submit_clarification") || !strings.Contains(prompt, "English") {
			t.Fatalf("invalid English prompt: %s", prompt)
		}
	}
	_, err := parseSubmitClarificationArgs(locale.English, []byte(`{"ready":false,"summary":"More detail is needed"}`))
	if err == nil || locale.ContainsHan(err.Error()) || !strings.Contains(err.Error(), "question") {
		t.Fatalf("validation feedback = %v", err)
	}
}

func TestNativeShouldRetryTerminal(t *testing.T) {
	if !nativeShouldRetryTerminal(context.Background(), nil) {
		t.Fatal("missing tool should retry")
	}
	if !nativeShouldRetryTerminal(context.Background(), errors.New("max turns reached")) {
		t.Fatal("max-turns without submit should retry")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if nativeShouldRetryTerminal(ctx, errors.New("canceled")) {
		t.Fatal("canceled context must not retry")
	}
	if nativeShouldRetryTerminal(context.Background(), errors.New("Please configure a CodeBuddy API Key first")) {
		t.Fatal("credential errors must not retry")
	}
}

func TestRecoverNativeAssistantReply(t *testing.T) {
	if reply, ok := recoverNativeAssistantReply("submit_assistant_reply is used to submit drafts awaiting confirmation.", ""); !ok || reply.Message == "" {
		t.Fatal("tool explanations are ordinary answers")
	}
	reply, ok := recoverNativeAssistantReply("A role is an executor, and a LOOP is an execution playbook.", "")
	if !ok || !strings.Contains(reply.Message, "LOOP") {
		t.Fatalf("recover text: %+v %v", reply, ok)
	}
	if _, ok := recoverNativeAssistantReply("submit_assistant_reply was called with arguments:", ""); ok {
		t.Fatal("tool-call dump must not be recovered as the user answer")
	}
	reply, ok = recoverNativeAssistantReply(`{"message":"Found pending tasks","drafts":[]}`, "")
	if !ok || reply.Message != "Found pending tasks" || strings.Contains(reply.Message, `"drafts"`) {
		t.Fatalf("recover structured: %+v %v", reply, ok)
	}
	raw := "Read-only tools are unavailable this turn\n```json\n{\"message\":\"Generated role draft\",\"drafts\":[{\"tool\":\"agents_save\",\"body\":{\"id\":\"p-role\",\"name\":\"Reviewer\",\"projectId\":\"p\"}}]}\n```"
	reply, ok = recoverNativeAssistantReply(raw, "p")
	if !ok || reply.Message != "Generated role draft" || len(reply.Drafts) != 1 || reply.Drafts[0].Tool != "agents_save" {
		t.Fatalf("recover drafts from fence: %+v %v", reply, ok)
	}
	if strings.Contains(reply.Message, "```") || strings.Contains(reply.Message, `"drafts"`) {
		t.Fatalf("must not show protocol JSON: %+v", reply)
	}
}

func TestRecoverNativeClarification(t *testing.T) {
	raw := `{"summary":"Acceptance criteria needed","questions":[{"id":"q1","question":"How should we verify?","options":["API regression","Manual QA"],"multiSelect":false}],"ready":false}`
	parsed, _, ok := recoverNativeClarification(raw)
	if !ok {
		t.Fatal("expected recovered clarification")
	}
	m, _ := parsed.(map[string]any)
	if m["summary"] != "Acceptance criteria needed" {
		t.Fatalf("parsed=%v", parsed)
	}
}

func TestTakeNativeClarification(t *testing.T) {
	raw, got, ok := takeNativeClarification(nil, "x")
	if ok || raw != nil || got != "x" {
		t.Fatalf("nil session: %v %v %v", raw, got, ok)
	}
	session := &AgentToolSession{Final: make(chan AgentTerminalResult, 1)}
	if _, _, ok := takeNativeClarification(session, "x"); ok {
		t.Fatal("empty channel should miss")
	}
	session.Final <- AgentTerminalResult{Clarification: &clarifyModelResult{raw: map[string]any{"summary": "s", "ready": true}}}
	parsed, _, ok := takeNativeClarification(session, "raw")
	if !ok {
		t.Fatal("expected captured clarification")
	}
	m, _ := parsed.(map[string]any)
	if m["summary"] != "s" {
		t.Fatalf("parsed=%v", parsed)
	}
}
