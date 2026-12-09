package httpapi

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

func TestProbeCLIModelsUsesOfficialEndpointWithoutBaseURL(t *testing.T) {
	h, owner := workbenchFixture(t)
	original := assistantEngineDiscover
	t.Cleanup(func() { assistantEngineDiscover = original })
	handlers := &usersHandlers{deps: h.deps}
	for _, check := range []struct {
		engine, url string
		anthropic   bool
	}{
		{"codex", "https://api.openai.com/v1", false},
		{"claude-code", "https://api.anthropic.com", true},
		{"kimi", "https://api.kimi.com/coding/v1", false},
		{"dsh", "https://api.deepseek.com", false},
		{"zcode", "https://open.bigmodel.cn/api/coding/paas/v4", false},
	} {
		t.Run(check.engine, func(t *testing.T) {
			called := false
			assistantEngineDiscover = func(_ context.Context, engine string, anthropic bool, key, endpoint string) ([]assistantDiscoveredModel, error) {
				called = true
				if engine != check.engine || anthropic != check.anthropic || endpoint != check.url || key != "fixture-key" {
					t.Fatalf("unexpected probe: Anthropic=%v endpoint=%s", anthropic, endpoint)
				}
				return []assistantDiscoveredModel{{ID: "official-model"}}, nil
			}
			input := bytes.NewBufferString(`{"engine":"` + check.engine + `","apiKey":"fixture-key","baseUrl":""}`)
			c, w := workbenchContext(owner, http.MethodPost, "/", input)
			c.Params = gin.Params{{Key: "id", Value: strconv.FormatInt(owner.ID, 10)}}
			handlers.probeCLIModels(c)
			if !called || w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"source":"official"`) ||
				!strings.Contains(w.Body.String(), `"id":"official-model"`) || !strings.Contains(w.Body.String(), `"connected":true`) {
				t.Fatalf("result %d %s", w.Code, w.Body.String())
			}
		})
	}
}

func TestClaudeCodeCredentialModeDiscoversModels(t *testing.T) {
	h, owner := workbenchFixture(t)
	var requests atomic.Int32
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.URL.Path != "/anthropic/v1/models" || r.Header.Get("anthropic-version") == "" {
			t.Error("gateway did not receive an Anthropic model discovery request")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch {
		case r.Header.Get("Authorization") == "Bearer fixture-gateway-token" && r.Header.Get("X-Api-Key") == "":
			_, _ = io.WriteString(w, `{"data":[{"id":"bearer-model"}]}`)
		case r.Header.Get("X-Api-Key") == "fixture-gateway-token" && r.Header.Get("Authorization") == "":
			_, _ = io.WriteString(w, `{"data":[{"id":"api-key-model"}]}`)
		default:
			t.Error("gateway received unexpected credential headers")
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	defer gateway.Close()
	baseURL := gateway.URL + "/anthropic"
	user, err := h.repo.UpdateUserCredentials(owner.ID, repo.UserCredentialUpdate{
		ClaudeCodeAPIKey: "Bearer fixture-gateway-token", ClaudeCodeBaseURL: &baseURL,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { invalidateAssistantEngineDiscoveryCache(user) })
	for _, tc := range []struct{ request, model string }{
		{`{"engine":"claude-code"}`, `"id":"bearer-model"`},
		{`{"engine":"claude-code","claudeCodeAuthMode":"api-key"}`, `"id":"api-key-model"`},
		{`{"engine":"claude-code","claudeCodeAuthMode":"bearer","apiKey":"fixture-gateway-token"}`, `"id":"bearer-model"`},
	} {
		c, response := workbenchContext(owner, http.MethodPost, "/", bytes.NewBufferString(tc.request))
		c.Params = gin.Params{{Key: "id", Value: strconv.FormatInt(owner.ID, 10)}}
		(&usersHandlers{deps: h.deps}).probeCLIModels(c)
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), tc.model) {
			t.Fatalf("probe did not discover %s: %d %s", tc.model, response.Code, response.Body.String())
		}
	}
	stored, _ := h.repo.User(owner.ID)
	if stored.ClaudeCodeAPIKey != user.ClaudeCodeAPIKey {
		t.Fatal("a credential probe changed the saved token")
	}
	models, _ := assistantDiscoveredModelsFor(t.Context(), stored, assistantEngineClaude)
	if len(models) != 1 || models[0].ID != "bearer-model" || requests.Load() != 4 {
		t.Fatal("composer discovery did not use the saved token exactly once")
	}
}

func TestProbeCodeBuddyIOAModelsReportsMissingCLI(t *testing.T) {
	h, owner := workbenchFixture(t)
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	t.Setenv("HOME", t.TempDir())
	t.Setenv("AGENTFLOW_CODEBUDDY_BIN", "")
	t.Setenv("AGENTFLOW_MANAGED_CLI_ROOT", "")
	t.Setenv("AGENTFLOW_RUNTIME_CLI_DIR", t.TempDir())
	original := assistantCLIGlobalDirs
	assistantCLIGlobalDirs = []string{bin}
	t.Cleanup(func() { assistantCLIGlobalDirs = original })

	payload := bytes.NewBufferString(`{"engine":"codebuddy","environment":"ioa"}`)
	c, w := workbenchContext(owner, http.MethodPost, "/", payload)
	c.Params = gin.Params{{Key: "id", Value: strconv.FormatInt(owner.ID, 10)}}
	(&usersHandlers{deps: h.deps}).probeCLIModels(c)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "not installed") {
		t.Fatalf("missing CodeBuddy CLI: %d %s", w.Code, w.Body.String())
	}
}

func TestProbeOfficialCodeBuddyConnectionUsesSelectedSite(t *testing.T) {
	h, owner := workbenchFixture(t)
	bin := filepath.Join(t.TempDir(), "codebuddy")
	const fixture = `#!/bin/sh
if [ "$CODEBUDDY_API_KEY" != "ck_fixture" ]; then exit 3; fi
case "$CODEBUDDY_INTERNET_ENVIRONMENT" in
  internal) printf '%s\n' '{"type":"result","is_error":true,"result":"401 Unauthorized"}' ;;
  ioa) printf '%s\n' '{"type":"result","is_error":true,"result":"403 Forbidden"}' ;;
  '') printf '%s\n' '{"type":"result","result":"OK"}' ;;
esac
`
	if err := os.WriteFile(bin, []byte(fixture), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGENTFLOW_CODEBUDDY_BIN", bin)
	for _, test := range []struct{ environment, message string }{
		{"internal", "authentication failed on China (HTTP 401)"}, {"ioa", "on iOA (HTTP 403)"}, {"", ""},
	} {
		body := bytes.NewBufferString(`{"engine":"codebuddy","apiKey":"ck_fixture","baseUrl":"","environment":"` + test.environment + `","connectOnly":true}`)
		c, response := workbenchContext(owner, http.MethodPost, "/", body)
		c.Params = gin.Params{{Key: "id", Value: strconv.FormatInt(owner.ID, 10)}}
		(&usersHandlers{deps: h.deps}).probeCLIModels(c)
		if response.Code != http.StatusOK || strings.Contains(response.Body.String(), "ck_fixture") {
			t.Fatalf("invalid probe result: %d %s", response.Code, response.Body.String())
		}
		if test.message == "" {
			if !strings.Contains(response.Body.String(), `"connected":true`) {
				t.Fatalf("expected connection on International: %s", response.Body.String())
			}
		} else if !strings.Contains(response.Body.String(), test.message) || !strings.Contains(response.Body.String(), "credential_rejected") {
			t.Fatalf("wrong-site rejection did not surface its scope: %s", response.Body.String())
		}
	}
}

func TestDiscoverGeminiModelsKeepsGenerativeIDs(t *testing.T) {
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/v1beta/models" || r.Header.Get("x-goog-api-key") != "fixture-key" {
			http.Error(w, "unexpected model-list request", http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, `{"models":[
			{"name":"models/embedding","supportedGenerationMethods":["embedContent"]},
			{"name":"models/gemini-fixture","displayName":"Gemini Fixture","supportedGenerationMethods":["generateContent"]}
		]}`)
	}))
	t.Cleanup(service.Close)
	models, err := discoverGeminiModels(context.Background(), "fixture-key", service.URL+"/v1beta")
	if err != nil || !reflect.DeepEqual(models, []assistantDiscoveredModel{{ID: "gemini-fixture", Name: "Gemini Fixture"}}) {
		t.Fatalf("models=%+v error=%v", models, err)
	}
}

func TestAntigravityCatalogFollowsCredentialSource(t *testing.T) {
	ctx := context.Background()
	user := domain.User{AgentCLICredentials: map[string]domain.AgentCLICredential{
		"agy": {APIKey: "fixture-key", Protocol: domain.AgentCLIProtocolGemini},
	}}
	builtin, _ := assistantEngineModels(ctx, user, nil)
	for id, efforts := range map[string][]string{
		"gemini-4-neon-high":     {"low", "medium", "high", "xhigh"},
		"gemini-4-carbon-medium": {"low", "medium", "high"},
		"gemini-4-argon-medium":  {"low", "medium", "high"},
		"gemini-4-hydrogen-high": {"low", "medium", "high", "xhigh"},
	} {
		var found []string
		for _, model := range builtin {
			if model.ID == "agy:"+id {
				found = model.Efforts
				break
			}
		}
		if !reflect.DeepEqual(found, efforts) {
			t.Errorf("built-in %s efforts = %v, want %v", id, found, efforts)
		}
	}

	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v1beta/models" && r.Header.Get("x-goog-api-key") == "fixture-key":
			_, _ = io.WriteString(w, `{"models":[{"name":"models/gemini-gateway","displayName":"Gateway Gemini","supportedGenerationMethods":["generateContent"]}]}`)
		case (r.URL.Path == "/models" || r.URL.Path == "/v1/models") && r.Header.Get("Authorization") == "Bearer fixture-key":
			_, _ = io.WriteString(w, `{"data":[]}`)
		default:
			t.Errorf("unexpected Gemini catalog request: %s", r.URL.Path)
		}
	}))
	t.Cleanup(service.Close)
	cred := user.AgentCLICredentials["agy"]
	cred.BaseURL = service.URL
	user.AgentCLICredentials["agy"] = cred
	custom, _ := assistantEngineModels(ctx, user, nil)
	if len(custom) != 1 || custom[0].ID != "agy:gemini-gateway" {
		t.Fatalf("custom endpoint models = %+v", custom)
	}
	cred.Protocol = domain.AgentCLIProtocolChat
	user.AgentCLICredentials["agy"] = cred
	if fallback, _ := assistantEngineModels(ctx, user, nil); len(fallback) != 0 {
		t.Fatalf("an unavailable gateway offered native models: %+v", fallback)
	}
}

func TestCursorModelFamiliesFoldGemini4(t *testing.T) {
	output := `
gemini-4-neon-low - Gemini 4 Neon Low
gemini-4-neon-medium - Gemini 4 Neon Medium
gemini-4-neon-high - Gemini 4 Neon High
gemini-4-neon-xhigh - Gemini 4 Neon Extra High
gemini-4-carbon-low - Gemini 4 Carbon Low
gemini-4-carbon-medium - Gemini 4 Carbon Medium
gemini-4-carbon-high - Gemini 4 Carbon High
gemini-4-hydrogen-low - Gemini 4 Hydrogen Low
gemini-4-hydrogen-medium - Gemini 4 Hydrogen Medium
gemini-4-hydrogen-high - Gemini 4 Hydrogen High
gemini-4-hydrogen-xhigh - Gemini 4 Hydrogen Extra High
gemini-4-argon-low - Gemini 4 Argon Low
gemini-4-argon-medium - Gemini 4 Argon Medium (default)
gemini-4-argon-high - Gemini 4 Argon High
`
	got := cursorModelFamilies(parseCursorModels(output))
	want := []domain.CLIModel{
		{ID: "gemini-4-neon", Name: "Gemini 4 Neon"},
		{ID: "gemini-4-carbon", Name: "Gemini 4 Carbon"},
		{ID: "gemini-4-hydrogen", Name: "Gemini 4 Hydrogen"},
		{ID: "gemini-4-argon", Name: "Gemini 4 Argon"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("families:\n got %v\nwant %v", got, want)
	}
}

func TestProbePiQoderModelsAndCatalog(t *testing.T) {
	h, owner := workbenchFixture(t)
	originalExchange := qoderPATExchangeURL
	t.Cleanup(func() { qoderPATExchangeURL = originalExchange })

	var lastPath, lastToken string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lastPath = r.URL.Path
		if r.Method != http.MethodPost || r.Header.Get("Cosy-Version") != "1.0.1" || r.Header.Get("Cosy-ClientType") != "5" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		lastToken = string(raw)
		if strings.Contains(lastToken, "pt-bad") {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = io.WriteString(w, `{"token":"jt-session-ok"}`)
	}))
	t.Cleanup(server.Close)

	qoderPATExchangeURL = func(protocol string) string {
		if protocol == domain.AgentCLIProtocolQoderCN {
			return server.URL + "/cn/api/v1/jobToken/exchange"
		}
		return server.URL + "/global/api/v1/jobToken/exchange"
	}

	handlers := &usersHandlers{deps: h.deps}
	for _, tc := range []struct {
		protocol  string
		wantPath  string
		wantModel string
	}{
		{domain.AgentCLIProtocolQoder, "/global/api/v1/jobToken/exchange", `"id":"Qwen3.8-Max"`},
		{domain.AgentCLIProtocolQoderCN, "/cn/api/v1/jobToken/exchange", `"id":"Qwen3.7-Plus"`},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			input := bytes.NewBufferString(`{"engine":"pi","apiKey":"pt-valid","baseUrl":"","protocol":"` + tc.protocol + `"}`)
			c, w := workbenchContext(owner, http.MethodPost, "/", input)
			c.Params = gin.Params{{Key: "id", Value: strconv.FormatInt(owner.ID, 10)}}
			handlers.probeCLIModels(c)
			if w.Code != http.StatusOK || lastPath != tc.wantPath || !strings.Contains(lastToken, `"personal_token":"pt-valid"`) {
				t.Fatalf("unexpected probe: status=%d path=%s body=%s req=%s", w.Code, lastPath, w.Body.String(), lastToken)
			}
			if !strings.Contains(w.Body.String(), `"source":"official"`) || !strings.Contains(w.Body.String(), `"connected":true`) || !strings.Contains(w.Body.String(), tc.wantModel) {
				t.Fatalf("probe body missing expected Qoder fields: %s", w.Body.String())
			}
		})
	}

	badInput := bytes.NewBufferString(`{"engine":"pi","apiKey":"pt-bad","baseUrl":"","protocol":"qoder"}`)
	c, w := workbenchContext(owner, http.MethodPost, "/", badInput)
	c.Params = gin.Params{{Key: "id", Value: strconv.FormatInt(owner.ID, 10)}}
	handlers.probeCLIModels(c)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "HTTP 401") || strings.Contains(w.Body.String(), `"connected":true`) {
		t.Fatalf("unauthorized probe should return clean error: %d %s", w.Code, w.Body.String())
	}

	// Configured user with Pi Qoder protocol gets built-in Qoder models without BaseURL;
	// standard Pi chat protocol without BaseURL does not invent built-in models.
	owner.AgentCLICredentials = map[string]domain.AgentCLICredential{
		"pi": {APIKey: "pt-valid", Protocol: domain.AgentCLIProtocolQoder},
	}
	if _, err := h.repo.UpdateUserCredentials(owner.ID, repo.UserCredentialUpdate{
		AgentCLICredentials: map[string]repo.AgentCLICredentialUpdate{
			"pi": {APIKey: "pt-valid", Protocol: strPtr(domain.AgentCLIProtocolQoder)},
		},
	}); err != nil {
		t.Fatalf("UpdateUserCredentials: %v", err)
	}
	stored, _ := h.repo.User(owner.ID)
	listed, _ := assistantEngineModels(context.Background(), stored, nil)
	foundQoder := false
	for _, m := range listed {
		if m.ID == "pi:Qwen3.8-Max" {
			foundQoder = true
			break
		}
	}
	if !foundQoder {
		t.Fatalf("assistantEngineModels missing pi:Qwen3.8-Max: %+v", listed)
	}
	c, w = workbenchContext(owner, http.MethodGet, "/api/executor-models", &bytes.Buffer{})
	(&catalogHandlers{deps: h.deps}).executorModels(c)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"Qwen3.8-Max"`) {
		t.Fatalf("executorModels missing Qoder catalog: %d %s", w.Code, w.Body.String())
	}

	if _, err := h.repo.UpdateUserCredentials(owner.ID, repo.UserCredentialUpdate{
		AgentCLICredentials: map[string]repo.AgentCLICredentialUpdate{
			"pi": {Protocol: strPtr(domain.AgentCLIProtocolChat)},
		},
	}); err != nil {
		t.Fatalf("UpdateUserCredentials chat: %v", err)
	}
	stored, _ = h.repo.User(owner.ID)
	if chatModels, _ := assistantEngineModels(context.Background(), stored, nil); len(chatModels) != 0 {
		t.Fatalf("standard Pi without BaseURL should not return built-in models: %+v", chatModels)
	}
}

func strPtr(v string) *string { return &v }
