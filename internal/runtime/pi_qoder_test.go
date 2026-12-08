package runtime

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestAgentCLINeedsBaseURLForPiQoder(t *testing.T) {
	if AgentCLINeedsBaseURL(AgentCLIPi, AgentCLIProtocolQoder) {
		t.Fatal("qoder protocol must not require a Base URL")
	}
	if AgentCLINeedsBaseURL(AgentCLIPi, AgentCLIProtocolQoderCN) {
		t.Fatal("qoder-cn protocol must not require a Base URL")
	}
	if !AgentCLINeedsBaseURL(AgentCLIPi, AgentCLIProtocolChat) {
		t.Fatal("standard chat protocol on Pi must require a Base URL")
	}
	if !AgentCLINeedsBaseURL(AgentCLIPi, "") {
		t.Fatal("default Pi protocol must require a Base URL")
	}
}

func TestApplyAgentCLICredentialPiQoderLifecycle(t *testing.T) {
	root := t.TempDir()
	homePath := filepath.Join(root, "home")
	home := HostAgentCLIHome(homePath)

	for _, tc := range []struct {
		protocol string
		modelIn  string
		wantArg  string
		wantEnv  string
		missEnv  string
	}{
		{
			protocol: AgentCLIProtocolQoder,
			modelIn:  "Qwen3.8-Max",
			wantArg:  "qoder/Qwen3.8-Max",
			wantEnv:  "QODER_API_KEY",
			missEnv:  "QODERCN_API_KEY",
		},
		{
			protocol: AgentCLIProtocolQoderCN,
			modelIn:  "qoder-cn/Qwen3.7-Plus",
			wantArg:  "qoder-cn/Qwen3.7-Plus",
			wantEnv:  "QODERCN_API_KEY",
			missEnv:  "QODER_API_KEY",
		},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			argv, env, err := ApplyAgentCLICredential(
				AgentCLIPi,
				ProviderCredential{APIKey: "pt-secret-token", Protocol: tc.protocol},
				AgentCLIOptions{Model: tc.modelIn},
				home,
				homePath,
				[]string{"pi", "--mode", "json", "--model", "agentflow/" + tc.modelIn, "-p", "hi"},
			)
			if err != nil {
				t.Fatalf("ApplyAgentCLICredential: %v", err)
			}
			idx := slices.Index(argv, "--model")
			if idx < 0 || idx+1 >= len(argv) || argv[idx+1] != tc.wantArg {
				t.Fatalf("argv = %q, want --model %s", argv, tc.wantArg)
			}
			if env["PI_CODING_AGENT_DIR"] != filepath.ToSlash(homePath)+"/.pi/agent" {
				t.Fatalf("PI_CODING_AGENT_DIR = %q", env["PI_CODING_AGENT_DIR"])
			}
			if env[tc.wantEnv] != "pt-secret-token" || env[tc.missEnv] != "" {
				t.Fatalf("env = %v, want %s only", env, tc.wantEnv)
			}
			if env["PI_PROVIDER_QODER_SKIP_UPDATE_CHECK"] != "1" {
				t.Fatalf("missing update check opt-out: %v", env)
			}
			if _, ok := env[agentCLIKeyEnv]; ok {
				t.Fatalf("Qoder mode must not expose %s: %v", agentCLIKeyEnv, env)
			}
			if pkg, err := os.ReadFile(filepath.Join(homePath, ".pi/agent/extensions/pi-provider-qoder/package.json")); err != nil || !strings.Contains(string(pkg), "pi-provider-qoder") {
				t.Fatalf("missing extension package.json: %v", err)
			}
			if entry, err := os.ReadFile(filepath.Join(homePath, ".pi/agent/extensions/pi-provider-qoder/dist/index.js")); err != nil || len(entry) == 0 {
				t.Fatalf("missing extension dist/index.js: %v", err)
			}
			modelsJSON, err := os.ReadFile(filepath.Join(homePath, ".pi/agent/models.json"))
			if err != nil || strings.Contains(string(modelsJSON), "agentflow") {
				t.Fatalf("models.json = %q (%v)", string(modelsJSON), err)
			}
		})
	}

	// Switching the same home back to a standard gateway protocol removes the Qoder extension.
	_, env, err := ApplyAgentCLICredential(
		AgentCLIPi,
		ProviderCredential{APIKey: "sk-gw", BaseURL: "https://gw.example/v1", Protocol: AgentCLIProtocolChat},
		AgentCLIOptions{Model: "gpt-test"},
		home,
		homePath,
		[]string{"pi", "--mode", "json", "--model", "agentflow/gpt-test", "-p", "hi"},
	)
	if err != nil {
		t.Fatalf("switch back to chat: %v", err)
	}
	if env[agentCLIKeyEnv] != "sk-gw" {
		t.Fatalf("missing %s in chat mode: %v", agentCLIKeyEnv, env)
	}
	if _, err := os.Stat(filepath.Join(homePath, ".pi/agent/extensions/pi-provider-qoder/dist/index.js")); !os.IsNotExist(err) {
		t.Fatalf("expected Qoder entry file to be removed, stat err = %v", err)
	}
	if _, err := os.Stat(filepath.Join(homePath, ".pi/agent/extensions/pi-provider-qoder/package.json")); !os.IsNotExist(err) {
		t.Fatalf("expected Qoder package.json to be removed, stat err = %v", err)
	}
	modelsJSON, err := os.ReadFile(filepath.Join(homePath, ".pi/agent/models.json"))
	if err != nil || !strings.Contains(string(modelsJSON), `"agentflow"`) {
		t.Fatalf("chat models.json = %q (%v)", string(modelsJSON), err)
	}
}

func TestApplyAgentCLICredentialPiQoderRejectsSymlinkedExtensionsDir(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	homePath := filepath.Join(root, "home")
	if err := os.MkdirAll(filepath.Join(homePath, ".pi/agent"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(homePath, ".pi/agent/extensions")); err != nil {
		t.Skip(err)
	}
	_, _, err := ApplyAgentCLICredential(
		AgentCLIPi,
		ProviderCredential{APIKey: "pt-secret", Protocol: AgentCLIProtocolQoder},
		AgentCLIOptions{Model: "Auto"},
		HostAgentCLIHome(homePath),
		homePath,
		[]string{"pi", "--model", "agentflow/Auto"},
	)
	if err == nil {
		t.Fatal("writing extension through symlinked directory must fail")
	}
	if got, _ := os.ReadDir(outside); len(got) != 0 {
		t.Fatalf("symlink write escaped to outside dir: %v", got)
	}
}
