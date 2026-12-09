package httpapi

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/runtime"
)

func TestHandoffPromptsAskForAShortAckInsteadOfSilence(t *testing.T) {
	for name, prompt := range map[string]string{
		"workspace system": assistantWorkspaceSystemPrompt,
		"platform":         assistantPlatformExecutionReminder,
		"tool result":      assistantHandoffNotice,
	} {
		// A phase with reasoning only (no text, no tool call) is replayed on
		// resume and rejected by providers, so no prompt may ask for silence.
		if strings.Contains(prompt, "silent") || strings.Contains(prompt, "silence") || !strings.Contains(prompt, assistantHandoffAck) {
			t.Fatalf("%s prompt does not ask for the handoff ack: %s", name, prompt)
		}
	}
}

// A fallback after a handoff runs in the new mode's tool set, so the replayed
// context must describe that mode, not the one the turn started in.
func TestFreshPhasePromptFollowsCurrentMode(t *testing.T) {
	h := &assistantHandlers{}
	req := assistantRequest{Messages: []assistantMessage{{Role: "user", Content: "Update the copy"}}}
	platform := h.freshPhasePrompt(req, t.TempDir(), 0)
	req.workspaceMode = true
	workspace := h.freshPhasePrompt(req, t.TempDir(), 1)
	if !strings.Contains(platform, assistantPlatformExecutionReminder) || strings.Contains(platform, assistantWorkspaceSystemPrompt) {
		t.Fatal("platform phase prompt does not describe platform mode")
	}
	if strings.Contains(workspace, assistantPlatformExecutionReminder) || !strings.Contains(workspace, assistantWorkspaceSystemPrompt) {
		t.Fatal("workspace phase prompt still describes platform mode")
	}
	for _, prompt := range []string{platform, workspace} {
		if !strings.Contains(prompt, "Update the copy") {
			t.Fatal("fresh phase prompt lost the transcript")
		}
	}
	if strings.Contains(platform, "Earlier phases may have taken actions.") || !strings.Contains(workspace, "Earlier phases may have taken actions.") {
		t.Fatal("prior-phase note does not follow the handoff count")
	}
	// A fresh session after a switch must not switch again to redo it.
	if !strings.Contains(workspace, "You are now in the workspace.") || strings.Contains(platform, "You are now in the workspace.") {
		t.Fatal("fresh workspace phase does not say it already entered the workspace")
	}
	req.workspaceMode = false
	if back := h.freshPhasePrompt(req, t.TempDir(), 2); !strings.Contains(back, "The turn has returned to platform mode.") {
		t.Fatal("fresh platform phase after a switch does not say it is back in platform mode")
	}
}

func TestHandoffOutlivesOldPhaseError(t *testing.T) {
	s := &AgentToolSession{}
	ctx := context.Background()
	if assistantHandoffOutlivesPhaseError(ctx, s, errAssistantMissingResult) {
		t.Fatal("error without a handoff was ignored")
	}
	s.requestMode(domain.AssistantModeWorkspace)
	if !assistantHandoffOutlivesPhaseError(ctx, s, errAssistantMissingResult) {
		t.Fatal("missing result after a successful handoff failed the turn")
	}
	if !assistantHandoffOutlivesPhaseError(ctx, s, fmt.Errorf("exit status 1; stderr=boom")) {
		t.Fatal("non-zero exit after a successful handoff failed the turn")
	}
	if assistantHandoffOutlivesPhaseError(ctx, s, fmt.Errorf("%w: x", runtime.ErrConversationNotStarted)) {
		t.Fatal("a process that never started cannot have handed off")
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if assistantHandoffOutlivesPhaseError(cancelled, s, context.Canceled) {
		t.Fatal("cancellation must still stop the turn")
	}
}

func TestResumeRecoverableOnlyForUnusableJournals(t *testing.T) {
	ctx := context.Background()
	for _, err := range []error{
		errAssistantSessionMissing,
		errors.New("exit status 1; stderr=API Error: 400 the request parameters were rejected by the model provider"),
		errors.New("API Error: 400 {\"error\":\"the conversation must end with a user message\"}"),
		errors.New("API Error: 400 tool_use ids were found without tool_result blocks immediately after"),
		errors.New("API Error: 400 prompt is too long: 210000 tokens > 200000 maximum"),
		errors.New("exit status 1; stderr=maximum context length exceeded"),
		errAssistantMissingResult,
		errors.New("exit status 1"),
	} {
		if !assistantResumeRecoverable(ctx, err) {
			t.Fatalf("unusable journal not recovered: %v", err)
		}
	}
	for _, err := range []error{
		nil,
		errors.New("exit status 1; stderr=network interrupted"),
		errors.New("status code 429: rate limit exceeded"),
		errors.New("status 401 unauthorized"),
		errors.New("insufficient_quota"),
		errAssistantCredentialRejected,
		errAssistantCLIMissing,
		assistantCredentialError{engine: "codex"},
		fmt.Errorf("%w: offline", errAssistantExecutionUnavailable),
		fmt.Errorf("%w: sandbox", runtime.ErrConversationNotStarted),
		runtime.ErrMaxTurns,
		context.Canceled,
	} {
		if assistantResumeRecoverable(ctx, err) {
			t.Fatalf("restarted the native session for %v", err)
		}
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if assistantResumeRecoverable(cancelled, errAssistantSessionMissing) {
		t.Fatal("restarted after cancellation")
	}
}

func TestFitAssistantHistoryForPromptBoundsLongConversations(t *testing.T) {
	short := []assistantMessage{
		{Role: "user", Content: "hello"},
		{Role: "assistant", Content: "Hello, how can I help you?"},
		{Role: "user", Content: "Check the logs for me"},
	}
	kept, omitted := fitAssistantHistoryForPrompt(short, assistantHistoryMaxRunes, assistantHistoryMessageMaxRunes)
	if omitted != 0 || len(kept) != len(short) {
		t.Fatalf("short history altered: omitted=%d len=%d", omitted, len(kept))
	}
	if formatted := formatAssistantHistoryForPrompt(short, assistantHistoryMaxRunes, assistantHistoryMessageMaxRunes); strings.Contains(formatted, "Earlier messages omitted") {
		t.Fatalf("short history unexpectedly added omission notice: %s", formatted)
	}

	// An oversized single older message must NOT be truncated when the overall
	// transcript still fits within the budget.
	longDoc := strings.Repeat("contract text ", 900) + " Contract ID HT-7788-ZX Signing City Ningbo"
	underBudget := []assistantMessage{
		{Role: "user", Content: longDoc},
		{Role: "assistant", Content: "Received"},
		{Role: "user", Content: "What are the contract ID and signing city?"},
	}
	kept, omitted = fitAssistantHistoryForPrompt(underBudget, assistantHistoryMaxRunes, assistantHistoryMessageMaxRunes)
	if omitted != 0 || len(kept) != len(underBudget) || !strings.Contains(kept[0].Content, "HT-7788-ZX") || strings.Contains(kept[0].Content, "earlier message too long, truncated") {
		t.Fatalf("single long message under total budget was truncated: omitted=%d len=%d", omitted, len(kept))
	}

	var long []assistantMessage
	long = append(long, assistantMessage{Role: "user", Content: "Project codename OLD-ALPHA-1"})
	for i := 0; i < 40; i++ {
		long = append(long,
			assistantMessage{Role: "user", Content: fmt.Sprintf("Round %d question: %s", i, strings.Repeat("q", 2000))},
			assistantMessage{Role: "assistant", Content: fmt.Sprintf("Round %d answer: %s", i, strings.Repeat("a", 4000))},
		)
	}
	long = append(long, assistantMessage{Role: "user", Content: "LATEST-QUESTION-MUST-SURVIVE"})

	h := &assistantHandlers{}
	req := assistantRequest{Messages: long}

	// Fresh prompts default to full history so large-context models do not lose
	// early context unless CONTEXT_LIMIT_EXCEEDED actually occurs.
	full := h.freshPhasePrompt(req, t.TempDir(), 0)
	if !strings.Contains(full, "OLD-ALPHA-1") || !strings.Contains(full, "LATEST-QUESTION-MUST-SURVIVE") {
		t.Fatal("default fresh phase prompt dropped history before any context limit")
	}
	if strings.Contains(full, "Earlier messages omitted") {
		t.Fatal("default fresh phase prompt unexpectedly compacted history")
	}

	// Progressive compaction: full (0) -> 60k (1) -> 16k (2).
	level1, ok := nextAssistantCompactLevel(long, 0, false)
	if !ok || level1 != 1 {
		t.Fatalf("expected tier 1 compaction, got level=%d ok=%v", level1, ok)
	}
	level2, ok := nextAssistantCompactLevel(long, level1, false)
	if !ok || level2 != 2 {
		t.Fatalf("expected tier 2 compaction, got level=%d ok=%v", level2, ok)
	}
	if _, ok := nextAssistantCompactLevel(long, level2, false); ok {
		t.Fatal("expected no further compaction tier after tier 2")
	}
	// A fresh transcript between 16k and 60k skips tier 1 directly to tier 2.
	midBudget := []assistantMessage{
		{Role: "user", Content: strings.Repeat("medium history ", 1600)},
		{Role: "assistant", Content: "Received"},
		{Role: "user", Content: "Continue"},
	}
	if skipped, ok := nextAssistantCompactLevel(midBudget, 0, false); !ok || skipped != 2 {
		t.Fatalf("expected under-60k transcript to jump to tier 2, got level=%d ok=%v", skipped, ok)
	}
	// Single-message turns cannot compact earlier history.
	if _, ok := nextAssistantCompactLevel([]assistantMessage{{Role: "user", Content: "only one"}}, 0, false); ok {
		t.Fatal("single-message turn should not report a fresh compaction tier")
	}

	tier1 := h.freshPhasePromptWithCompactLevel(req, t.TempDir(), 0, 1)
	tier2 := h.freshPhasePromptWithCompactLevel(req, t.TempDir(), 0, 2)
	for _, p := range []string{tier1, tier2} {
		if !strings.Contains(p, "LATEST-QUESTION-MUST-SURVIVE") {
			t.Fatal("compacted prompt dropped the latest user message")
		}
		if !strings.Contains(p, "Earlier messages omitted") || !strings.Contains(p, "The original session exceeded its context window and was condensed.") {
			t.Fatalf("compacted prompt missing compaction notices: %.300s", p)
		}
	}
	if !(len(tier2) < len(tier1) && len(tier1) < len(full)) {
		t.Fatalf("expected strict size reduction full(%d) > tier1(%d) > tier2(%d)", len(full), len(tier1), len(tier2))
	}
}

func TestContextLimitSuggestionDistinguishesCompactedTurns(t *testing.T) {
	ctx := context.Background()
	rawErr := errors.New("API Error: 400 prompt is too long")
	plain := classifyAssistantFailure(ctx, rawErr)
	if plain.Code != "CONTEXT_LIMIT_EXCEEDED" || strings.Contains(plain.Suggestion, "compacted") {
		t.Fatalf("uncompacted context limit should not claim compaction: %+v", plain)
	}
	compacted := classifyAssistantFailure(ctx, assistantContextCompactedError{err: rawErr})
	if compacted.Code != "CONTEXT_LIMIT_EXCEEDED" || !strings.Contains(compacted.Suggestion, "compacted") {
		t.Fatalf("compacted context limit should mention attempted compaction: %+v", compacted)
	}
}

func TestHarnessContextLimitAllowsCompactingHistory(t *testing.T) {
	for _, message := range []string{
		"dsh: CONTEXT_WINDOW_EXCEEDED: 400",
		`400: {"code":"1261","message":"Prompt exceeds max length"}`,
	} {
		err := errors.New(message)
		if !assistantContextLimitExceeded(context.Background(), err) {
			t.Errorf("expected context limit for %q", message)
		}
	}
}

func TestPhaseProgressIgnoresStatusOnly(t *testing.T) {
	if assistantPhaseProgress(assistantStreamEvent{Kind: "status"}) {
		t.Fatal("status counted as progress")
	}
	for _, kind := range []string{"tool", "text", "answer", "thinking"} {
		if !assistantPhaseProgress(assistantStreamEvent{Kind: kind}) {
			t.Fatalf("%s not counted as progress", kind)
		}
	}
}

func TestWorkspaceFallbackRequiresConfirmedStartFailure(t *testing.T) {
	ctx := context.Background()
	timeout := conversationNotStarted(context.DeadlineExceeded, true)
	if !assistantWorkspaceStartupFailed(ctx, timeout) {
		t.Fatal("a CLI setup deadline must allow recovery while the turn is live")
	}
	for _, err := range []error{
		context.DeadlineExceeded,
		&runtime.ConversationWorkspaceSetupError{Cause: context.DeadlineExceeded},
		conversationNotStarted(context.DeadlineExceeded, false),
		conversationNotStarted(&runtime.ConversationStateError{Message: "shared conversation state"}, true),
		conversationNotStarted(errAssistantExecutionUnavailable, true),
		conversationNotStarted(errAssistantRunnerAccessRevoked, true),
		conversationNotStarted(errRunnerWorkspaceUnavailable, true),
	} {
		if assistantWorkspaceStartupFailed(ctx, err) {
			t.Fatalf("attempted fallback for %v", err)
		}
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if assistantWorkspaceStartupFailed(canceled, timeout) {
		t.Fatal("a stopped turn must not launch a platform CLI")
	}
}
