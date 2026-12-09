package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/locale"
	"agentflow/internal/runtime"
)

var errAssistantMissingResult = errors.New("CLI did not return a non-empty answer in type=result")
var errAssistantExecutionUnavailable = errors.New("conversation execution machine unavailable")
var errAssistantRunnerAccessRevoked = errors.New("The runner bound to this conversation is no longer accessible. Start a new conversation or ask its owner to restore sharing.")

func assistantCLIMaxTurns(text string) bool {
	text = strings.ToLower(strings.TrimSpace(text))
	return strings.HasPrefix(text, "max turns (") && strings.HasSuffix(text, ") exceeded")
}

// Some CLI failures are emitted as assistant text instead of type=result.
// Keep their terminal cause even when the process itself exits successfully.
func assistantCLIStreamFailure(line string) error {
	var event struct {
		Type    string          `json:"type"`
		Error   json.RawMessage `json:"error"`
		Message struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(line), &event) != nil {
		return nil
	}
	if event.Type == "assistant" {
		for _, block := range event.Message.Content {
			if assistantCLIMaxTurns(block.Text) {
				return runtime.ErrMaxTurns
			}
		}
	}
	if event.Type == "error" {
		var message string
		if json.Unmarshal(event.Error, &message) != nil {
			var detail struct {
				Message string `json:"message"`
			}
			_ = json.Unmarshal(event.Error, &detail)
			message = detail.Message
		}
		if assistantCLIMaxTurns(message) {
			return runtime.ErrMaxTurns
		}
		if strings.TrimSpace(message) != "" {
			return errors.New(message)
		}
	}
	return nil
}

// Summaries use fixed wording; sanitized provider details are available in the
// diagnostic report instead of interpolating arbitrary stderr into the UI.
func assistantGenerationFailure(ctx context.Context, err error) (int, string) {
	failure := classifyAssistantFailure(ctx, err)
	status := http.StatusBadGateway
	switch failure.Code {
	case "EXECUTION_MACHINE_ACCESS_REVOKED":
		status = http.StatusForbidden
	case "SHARED_SESSION_BUSY":
		status = http.StatusConflict
	case "CONVERSATION_STATE_ERROR":
		status = http.StatusInternalServerError
	case "EXECUTION_MACHINE_UNAVAILABLE", "WORKSPACE_BOUND_ELSEWHERE", "WORKSPACE_REBOUND":
		status = http.StatusServiceUnavailable
	case "EXECUTION_CANCELLED", "EXECUTION_TIMEOUT":
		status = http.StatusGatewayTimeout
	}
	return status, failure.Message
}

func classifyAssistantFailure(ctx context.Context, err error) domain.AssistantFailure {
	lang := locale.FromContext(ctx)
	f := domain.AssistantFailure{
		Code:       "GENERATION_FAILED",
		Phase:      "execution",
		Message:    "AI assistant generation failed. Check the diagnostics for details.",
		Suggestion: "Download the diagnostics for an administrator to review, and check completed actions before retrying.",
	}
	if err == nil {
		return f
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		f.Code, f.Message = "EXECUTION_TIMEOUT", "Generation was canceled or timed out. Try again."
		return f
	}
	if ctx.Err() != nil || errors.Is(err, context.Canceled) {
		f.Code, f.Message = "EXECUTION_CANCELLED", "Generation was canceled or timed out. Try again."
		return f
	}
	if errors.Is(err, runtime.ErrMaxTurns) || assistantCLIMaxTurns(err.Error()) {
		f.Code, f.Message = "EXECUTION_LIMIT", "The AI assistant reached the maximum number of turns without completing the answer. Try again."
		return f
	}
	if errors.Is(err, errAssistantNativeBusy) {
		f.Code, f.Phase = "SHARED_SESSION_BUSY", "setup"
		f.Message = lang.Text(errAssistantNativeBusy.Error(), "Another request is already running in this conversation.")
		f.Suggestion = "Wait for the active request to finish before sending another message."
		return f
	}
	var stateErr *runtime.ConversationStateError
	if errors.As(err, &stateErr) {
		f.Code, f.Phase, f.Message = "CONVERSATION_STATE_ERROR", "setup", stateErr.Error()
		f.Suggestion = "Ask an administrator to check the conversation path reported in the error."
		return f
	}
	if errors.Is(err, errAssistantRunnerAccessRevoked) {
		f.Code, f.Phase, f.Suggestion = "EXECUTION_MACHINE_ACCESS_REVOKED", "setup", ""
		f.Message = lang.Text(errAssistantRunnerAccessRevoked.Error(), "The runner bound to this conversation is no longer accessible. Start a new conversation or ask its owner to restore sharing.")
		return f
	}
	if errors.Is(err, errAssistantExecutionUnavailable) {
		f.Code, f.Phase = "EXECUTION_MACHINE_UNAVAILABLE", "setup"
		f.Message = "The runner bound to this conversation is temporarily unavailable. Wait for it to come back online and retry."
		f.Suggestion = "This conversation is pinned to its original runner. Make sure the runner is online before retrying."
		return f
	}
	if errors.Is(err, engine.ErrConversationWorkspaceBound) {
		f.Code, f.Phase = "WORKSPACE_BOUND_ELSEWHERE", "setup"
		f.Message = "This workspace is still bound to another Orqestra instance. Wait for that instance to recover and retry."
		f.Suggestion = "Verify the instance holding this workspace is online; if it is offline, retrying lets the current instance take over."
		return f
	}
	if errors.Is(err, engine.ErrConversationWorkspaceLost) {
		f.Code, f.Phase = "WORKSPACE_REBOUND", "setup"
		f.Message = lang.Text(engine.ErrConversationWorkspaceLost.Error(), "The conversation workspace changed and needs to be reinitialized.")
		f.Suggestion = "Send your last message again."
		return f
	}
	var missing assistantCLIMissingError
	if errors.As(err, &missing) {
		f.Code, f.Phase, f.Message = "CLI_NOT_INSTALLED", "setup", lang.Text(missing.Error(), missing.english())
		if runtime.OnDemandInstallable(missing.engine) {
			f.Suggestion = "Install this executor from the conversation, then resend your message."
		}
		return f
	}
	// The process error usually carries the CLI's stderr tail. Classify the
	// error itself first so unrelated stderr words (an earlier retry warning,
	// sandbox notices) cannot outrank the real cause; stderr is the fallback.
	f, _ = classifyAssistantFailureParts(f, err, lang)
	var credential assistantCredentialError
	if lang == locale.English && errors.As(err, &credential) && (f.Code == "AUTHENTICATION_FAILED" || f.Code == "PERMISSION_DENIED") {
		f.Message = credential.english()
		f.Suggestion = "Check the CLI's authentication settings and provider access."
	}
	var compacted assistantContextCompactedError
	if f.Code == "CONTEXT_LIMIT_EXCEEDED" && errors.As(err, &compacted) {
		f.Suggestion = "Earlier conversation history was compacted, but the context limit was still exceeded. Shorten your message, choose a model with a larger context window, or start a new conversation."
	}
	return f
}

// assistantFailureGeneric reports codes that only say "the CLI failed" and
// leave room for a more specific cause from stderr or structured events.
func assistantFailureGeneric(code string) bool {
	return code == "GENERATION_FAILED" || code == "CLI_EXIT_NONZERO" || code == "MISSING_RESULT"
}

// classifyAssistantFailureParts classifies the error text before its stderr
// tail first; specific reports whether that part alone named the cause.
func classifyAssistantFailureParts(f domain.AssistantFailure, err error, languages ...locale.Language) (domain.AssistantFailure, bool) {
	head, tail, _ := strings.Cut(err.Error(), "; stderr=")
	c := classifyAssistantFailureText(f, err, head, languages...)
	if !assistantFailureGeneric(c.Code) || tail == "" {
		return c, !assistantFailureGeneric(c.Code)
	}
	if t := classifyAssistantFailureText(f, err, tail, languages...); !assistantFailureGeneric(t.Code) {
		return t, false
	}
	return c, false
}

// assistantQuotaWording names an exhausted balance or quota in the
// provider's own words.
var assistantQuotaWording = []string{"insufficient_quota", "quota exceeded", "credit balance", "insufficient balance", "insufficient credits", "insufficient account balance", "insufficient_balance", "billing", "\u989d\u5ea6\u4e0d\u8db3", "\u4f59\u989d\u4e0d\u8db3"}

func assistantQuotaExceeded(f domain.AssistantFailure, lang locale.Language) domain.AssistantFailure {
	f.Code, f.Phase = "QUOTA_EXCEEDED", "provider"
	f.Message = "Model provider quota is exhausted; generation cannot continue."
	f.Suggestion = "Check your model provider balance or quota."
	return f
}

var assistantModelMissingRe = regexp.MustCompile("(?i)\\bmodel\\s+[`'\"]?[^\\s`'\"]*[`'\"]?\\s*(?:does not exist|not found|is not available)")

func classifyAssistantFailureText(f domain.AssistantFailure, err error, text string, languages ...locale.Language) domain.AssistantFailure {
	var lang locale.Language
	if len(languages) > 0 {
		lang = languages[0]
	}
	var credential assistantCredentialError
	if errors.As(err, &credential) {
		f.Code, f.Phase, f.Message = "AUTHENTICATION_FAILED", "provider", lang.Text(credential.Error(), credential.english())
		f.StatusCode = credential.status
		f.Suggestion = "Check the CLI's API key and Base URL."
		if credential.status == http.StatusForbidden {
			f.Code = "PERMISSION_DENIED"
			f.Suggestion = "Confirm project and model permissions for this account with your model provider administrator."
		}
		return f
	}
	status := assistantHTTPStatus(text)
	var credentialFailure assistantCredentialError
	codeBuddyCredential := errors.As(err, &credentialFailure) && credentialFailure.engine == assistantEngineCodeBuddy
	message := strings.ToLower(text)
	has := func(parts ...string) bool {
		for _, p := range parts {
			if strings.Contains(message, p) {
				return true
			}
		}
		return false
	}
	switch {
	case status == http.StatusPaymentRequired:
		f.Code, f.Phase = "QUOTA_EXCEEDED", "provider"
		f.Message = "Model provider requires payment (HTTP 402)."
		f.Suggestion = "Check your model provider account balance and billing status."
		if has("insufficient balance", "insufficient_balance", "\u4f59\u989d\u4e0d\u8db3") {
			f.Message = "Model provider account balance is insufficient (HTTP 402)."
		}
	case has("local cli sign-in", "cli sign-in", "\u672c\u673a\u767b\u5f55\u6001"):
		f.Code, f.Phase = "RUNNER_LOGIN_REQUIRED", "setup"
		f.Message = "The CLI sign-in on the runner is unavailable. Check the CLI sign-in on that runner."
		f.Suggestion = "Check the CLI sign-in under the runner's system user, or switch to personal credentials."
	case has("runner must be upgraded", "upgrade the runner", "upgrade runner", "\u6267\u884c\u673a\u5668\u9700\u5347\u7ea7\u81f3"):
		f.Code, f.Phase = "EXECUTION_MACHINE_UPDATE_REQUIRED", "setup"
		f.Message = "The runner version is too old. Upgrade the runner and retry."
		f.Suggestion = "Upgrade the runner on the machine and retry."
	case has("is not installed on this runner", "is not installed on the runner", "runner does not have", "cli not installed on runner", "\u6267\u884c\u673a\u5668\u672a\u5b89\u88c5 cli"):
		// Reported by the runner (internal/runner, internal/runtime) when the
		// session's CLI is not on that machine; installing it on the platform
		// server would not help, so this is not CLI_NOT_INSTALLED.
		f.Code, f.Phase = "EXECUTION_MACHINE_CLI_MISSING", "setup"
		f.Message = "The runner does not have the selected CLI installed."
		f.Suggestion = "Install the CLI on the runner and restart it, switch to an executor installed on that machine, or pick another runner."
	case has(assistantQuotaWording...):
		// Quota wording outranks the status it arrives with: OpenAI reports
		// an exhausted quota as HTTP 429 insufficient_quota.
		f = assistantQuotaExceeded(f, lang)
	case has("rate limit", "rate_limit", "too many requests", "http 429", "status 429", "status code 429", "status=429"):
		f.Code, f.Phase = "RATE_LIMITED", "provider"
		f.Message = "Model provider rate limit reached (HTTP 429)."
		f.Suggestion = "Try again later or check your model provider's rate limits."
	case status == http.StatusForbidden:
		f.Code, f.Phase = "PERMISSION_DENIED", "provider"
		f.Message = "Model provider denied access (HTTP 403)."
		f.Suggestion = "Check the API key's permissions and allowed models."
		if codeBuddyCredential {
			f.Message = lang.Text(credentialFailure.Error(), credentialFailure.english())
		}
	case errors.Is(err, errAssistantCredentialRejected), status == http.StatusUnauthorized, has("unauthorized", "invalid api key", "invalid_api_key", "invalid token", "api key expired", "invalid credential", "authentication_error"):
		f.Code, f.Phase = "AUTHENTICATION_FAILED", "provider"
		f.Message = "Model provider credentials are invalid or expired. Check your settings and retry."
		f.Suggestion = "Check the CLI's API key and Base URL."
		if err == errAssistantCredentialRejected {
			f.Message = lang.Text(err.Error(), "Model provider rejected the credentials. Check your settings and retry.")
		} else if codeBuddyCredential {
			f.Message = lang.Text(credentialFailure.Error(), credentialFailure.english())
		}
	case has("payment required"):
		f = assistantQuotaExceeded(f, lang)
	case has("forbidden"):
		f.Code, f.Phase = "PERMISSION_DENIED", "provider"
		f.Message = "Model provider denied access."
		f.Suggestion = "Check the API key's permissions and allowed models."
	case has("context_length", "context window", "context_window_exceeded", "maximum context", "prompt is too long", "prompt exceeds max length", "too many tokens"):
		f.Code, f.Phase = "CONTEXT_LIMIT_EXCEEDED", "provider"
		f.Message = "The conversation exceeded the model's context window."
		f.Suggestion = "Shorten your message, start a new conversation, or switch to a model with a larger context window."
	case has("model_not_found", "model not found", "unknown model", "model does not exist") || assistantModelMissingRe.MatchString(text):
		f.Code, f.Phase = "MODEL_UNAVAILABLE", "provider"
		f.Message = "The selected model does not exist or this account cannot access it."
		f.Suggestion = "Verify the model name and permissions, or switch to another model."
	case has("upstream unavailable", "service unavailable", "bad gateway", "gateway timeout", "http 502", "http 503", "http 504", "status 502", "status 503", "status 504", "status code 502", "status code 503", "status code 504", "overloaded", "servers are currently busy"):
		f.Code, f.Phase = "UPSTREAM_UNAVAILABLE", "provider"
		f.Message = "The model provider is temporarily unavailable."
		f.Suggestion = "Try again later or switch to another model provider."
	case has("connection refused", "connection reset", "connection closed", "network interrupted", "network error", "network_error", "no such host", "dial tcp", "tls handshake", "tls: ", "i/o timeout", "broken pipe", "stream disconnected", "econnreset", "econnrefused", "unexpected eof"):
		f.Code, f.Phase = "NETWORK_ERROR", "connection"
		f.Message = "The CLI could not connect to the model provider or the connection dropped."
		f.Suggestion = "Check the provider endpoint URL, network, and proxy settings."
	default:
		var exit *exec.ExitError
		var path *os.PathError
		switch {
		case errors.As(err, &path), errors.Is(err, exec.ErrNotFound):
			f.Code, f.Phase = "CLI_START_FAILED", "setup"
			f.Message = "Could not start or initialize the CLI."
			f.Suggestion = "Ask an administrator to check the CLI installation, directory, and file permissions."
		case errors.Is(err, errAssistantMissingResult):
			f.Code, f.Phase = "MISSING_RESULT", "protocol"
			f.Message = "AI assistant generation was interrupted before returning a complete response. Try again."
		case errors.As(err, &exit), has("exit status"):
			f.Code = "CLI_EXIT_NONZERO"
			f.Message = "The CLI exited unexpectedly before finishing the reply."
		}
	}
	if f.Phase == "provider" && status >= 400 && status <= 599 {
		f.StatusCode = status
	}
	return f
}

// assistantGenerationFailedMessage is the generic generation failure. A CLI
// that was missing is reported separately, and a finished install replaces
// both that report and this generic text.
const assistantGenerationFailedMessage = "AI assistant generation failed. Check the diagnostics for details."
