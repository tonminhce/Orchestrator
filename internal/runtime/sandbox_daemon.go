package runtime

import (
	"bufio"
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/gitwork"
)

type daemonSession struct {
	key         string
	runID       string
	ephemeral   bool
	detached    bool
	reattached  bool
	sandbox     Sandbox
	credentials RunCredentials
}

// SandboxDaemon exposes a local *Manager over Unix domain socket or HTTP RPC so
// worker processes can rolling-restart without tearing down active sandboxes.
type SandboxDaemon struct {
	local       *Manager
	token       string
	mu          sync.Mutex
	sessions    map[string]*daemonSession
	seq         atomic.Uint64
	acquireMu   sync.Mutex
	acquireKeys map[string]*sync.Mutex
}

// NewSandboxDaemon wraps local in an RPC server protected by optional bearer token.
func NewSandboxDaemon(local *Manager, token string) *SandboxDaemon {
	return &SandboxDaemon{
		local:       local,
		token:       strings.TrimSpace(token),
		sessions:    map[string]*daemonSession{},
		acquireKeys: map[string]*sync.Mutex{},
	}
}

func (d *SandboxDaemon) lockKey(key string) func() {
	d.acquireMu.Lock()
	m := d.acquireKeys[key]
	if m == nil {
		m = &sync.Mutex{}
		d.acquireKeys[key] = m
	}
	d.acquireMu.Unlock()
	m.Lock()
	return m.Unlock
}

// Close closes every sandbox session held by the daemon during shutdown.
func (d *SandboxDaemon) Close() error {
	d.mu.Lock()
	sessions := make([]*daemonSession, 0, len(d.sessions))
	for _, s := range d.sessions {
		sessions = append(sessions, s)
	}
	clear(d.sessions)
	d.mu.Unlock()

	var firstErr error
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for _, s := range sessions {
		if err := s.sandbox.Close(ctx); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// ValidateSandboxDaemonListen rejects TCP listeners without a bearer token
// while permitting private local Unix domain sockets without a token.
func ValidateSandboxDaemonListen(addr, token string) error {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return fmt.Errorf("sandbox daemon listen address is required")
	}
	if strings.HasPrefix(addr, "unix://") || strings.HasPrefix(addr, "/") {
		return nil
	}
	if strings.TrimSpace(token) == "" {
		return fmt.Errorf("sandbox daemon listening on TCP (%s) requires a non-empty bearer token (-token or AGENTFLOW_SANDBOX_DAEMON_TOKEN), or use a unix:// socket", addr)
	}
	return nil
}

// ListenSandboxDaemon opens a unix:// socket (or TCP address) for SandboxDaemon.
func ListenSandboxDaemon(addr string) (net.Listener, func(), error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, nil, fmt.Errorf("sandbox daemon listen address is required")
	}
	if strings.HasPrefix(addr, "unix://") || strings.HasPrefix(addr, "/") {
		sockPath := strings.TrimPrefix(addr, "unix://")
		if err := os.MkdirAll(filepath.Dir(sockPath), 0o700); err != nil {
			return nil, nil, err
		}
		_ = os.Remove(sockPath)
		ln, err := net.Listen("unix", sockPath)
		if err != nil {
			return nil, nil, err
		}
		_ = os.Chmod(sockPath, 0o600)
		return ln, func() {
			_ = ln.Close()
			_ = os.Remove(sockPath)
		}, nil
	}
	tcpAddr := strings.TrimPrefix(strings.TrimPrefix(addr, "http://"), "https://")
	ln, err := net.Listen("tcp", tcpAddr)
	if err != nil {
		return nil, nil, err
	}
	return ln, func() { _ = ln.Close() }, nil
}

// Handler returns the authenticated HTTP handler serving SandboxDaemon RPC routes.
func (d *SandboxDaemon) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/info", d.handleInfo)
	mux.HandleFunc("POST /v1/sessions/acquire-run", d.handleAcquireRun)
	mux.HandleFunc("POST /v1/sessions/create", d.handleCreate)
	mux.HandleFunc("POST /v1/sessions/acquire-persistent", d.handleAcquirePersistent)
	mux.HandleFunc("POST /v1/sessions/exec", d.handleExec)
	mux.HandleFunc("POST /v1/sessions/close", d.handleCloseSession)
	mux.HandleFunc("POST /v1/sessions/detach", d.handleDetachSession)
	mux.HandleFunc("POST /v1/sessions/recreate", d.handleRecreateSession)
	mux.HandleFunc("POST /v1/sessions/bind-workspace", d.handleBindWorkspaceSession)
	mux.HandleFunc("POST /v1/sessions/set-credentials", d.handleSetCredentials)
	mux.HandleFunc("POST /v1/sessions/reclaim-orphaned", d.handleReclaimOrphaned)
	mux.HandleFunc("POST /v1/sessions/configure-conversation", d.handleConfigureConversation)
	mux.HandleFunc("POST /v1/sessions/preview-service", d.handlePreviewService)
	mux.HandleFunc("POST /v1/sessions/probe-cli-version", d.handleProbeCLIVersion)
	mux.HandleFunc("POST /v1/sessions/ensure-browser", d.handleEnsureBrowser)
	mux.HandleFunc("POST /v1/sessions/git-exec", d.handleGitExec)
	mux.HandleFunc("POST /v1/runs/destroy", d.handleDestroyRun)
	mux.HandleFunc("POST /v1/runs/recycle", d.handleRecycleRun)
	mux.HandleFunc("POST /v1/runs/discard-container", d.handleDiscardContainer)
	mux.HandleFunc("POST /v1/runs/discard-idle-container", d.handleDiscardIdleContainer)
	mux.HandleFunc("POST /v1/runs/idle-docker", d.handleRunsWithIdleDocker)
	mux.HandleFunc("POST /v1/reclaim/docker-sandboxes", d.handleReclaimDockerSandboxes)
	mux.HandleFunc("POST /v1/reclaim/docker-images", d.handleReclaimDockerImages)
	mux.HandleFunc("POST /v1/reclaim/workspaces", d.handleReclaimWorkspaces)
	mux.HandleFunc("POST /v1/reclaim/dep-caches", d.handleReclaimDepCaches)
	mux.HandleFunc("GET /v1/dep-caches/list", d.handleDepCacheList)
	mux.HandleFunc("POST /v1/dep-caches/discard", d.handleDepCacheDiscard)
	mux.HandleFunc("POST /v1/docker/image-cached", d.handleDockerImageCached)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if d.token != "" {
			const prefix = "Bearer "
			auth := r.Header.Get("Authorization")
			if !strings.HasPrefix(auth, prefix) ||
				subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(auth, prefix)), []byte(d.token)) != 1 {
				writeDaemonError(w, http.StatusUnauthorized, "unauthorized")
				return
			}
		}
		if r.URL.Path != "/v1/sessions/exec" && r.URL.Path != "/v1/sessions/git-exec" {
			r.Body = http.MaxBytesReader(w, r.Body, 32<<20)
		}
		mux.ServeHTTP(w, r)
	})
}

type daemonInfoResp struct {
	Root string `json:"root"`
}

type daemonAcquireRunReq struct {
	RunID          string                  `json:"runId"`
	WorkspaceRunID string                  `json:"workspaceRunId"`
	Profile        domain.SandboxProfile   `json:"profile"`
	Requirements   wireSandboxRequirements `json:"requirements"`
	Credentials    wireRunCredentials      `json:"credentials"`
	Resources      SandboxResources        `json:"resources"`
}

type daemonCreateReq struct {
	RunID   string                `json:"runId"`
	NodeID  string                `json:"nodeId"`
	Profile domain.SandboxProfile `json:"profile"`
}

type daemonPersistentReq struct {
	PersistID string                `json:"persistId"`
	Profile   domain.SandboxProfile `json:"profile"`
}

type daemonSessionResp struct {
	SessionKey string `json:"sessionKey"`
	ID         string `json:"id"`
	Workspace  string `json:"workspace"`
	Driver     string `json:"driver,omitempty"`
	Reattached bool   `json:"reattached,omitempty"`
}

type daemonSessionKeyReq struct {
	SessionKey string `json:"sessionKey"`
}

type daemonSetCredsReq struct {
	SessionKey  string             `json:"sessionKey"`
	Credentials wireRunCredentials `json:"credentials"`
}

type daemonExecReq struct {
	SessionKey string          `json:"sessionKey"`
	Command    wireCommandSpec `json:"command"`
}

type daemonConfigureConversationReq struct {
	SessionKey string `json:"sessionKey"`
	Root       string `json:"root"`
}

type daemonPreviewServiceReq struct {
	SessionKey string                              `json:"sessionKey"`
	Request    domain.WorkspacePreviewServiceRequest `json:"request"`
}

type daemonProbeCLIVersionReq struct {
	SessionKey string `json:"sessionKey"`
	Provider   string `json:"provider"`
	Binary     string `json:"binary"`
}

type daemonProbeCLIVersionResp struct {
	Version string `json:"version,omitempty"`
	Source  string `json:"source,omitempty"`
}

type daemonEnsureBrowserReq struct {
	SessionKey string `json:"sessionKey"`
	RunID      string `json:"runId"`
}

type daemonGitExecReq struct {
	SessionKey    string             `json:"sessionKey"`
	Dir           string             `json:"dir"`
	Args          []string           `json:"args"`
	StdoutOnly    bool               `json:"stdoutOnly,omitempty"`
	HasStdin      bool               `json:"hasStdin,omitempty"`
	UsesSSH       bool               `json:"usesSsh,omitempty"`
	WantRawOutput bool               `json:"wantRawOutput,omitempty"`
	Credentials   wireRunCredentials `json:"credentials"`
}

type daemonStreamFrame struct {
	Type      string                      `json:"type"`
	Event     *domain.TelemetryEvent      `json:"event,omitempty"`
	Stream    string                      `json:"stream,omitempty"`
	Data      []byte                      `json:"data,omitempty"`
	Output    string                      `json:"output,omitempty"`
	MCPServer *domain.MCPServerDefinition `json:"mcpServer,omitempty"`
	Error     string                      `json:"error,omitempty"`
}

type daemonRunIDReq struct {
	RunID string `json:"runId"`
}

type daemonRunIDsReq struct {
	RunIDs []string `json:"runIds"`
}

type daemonReclaimImagesReq struct {
	Dockerfiles []domain.DockerfileDefinition `json:"dockerfiles"`
}

type daemonReclaimDepCachesReq struct {
	LiveRunIDs []string  `json:"liveRunIds"`
	Now        time.Time `json:"now"`
}

type daemonDockerImageCachedReq struct {
	Dockerfile domain.DockerfileDefinition `json:"dockerfile"`
}

type daemonBoolResp struct {
	OK bool `json:"ok"`
}

type daemonCountResp struct {
	Count int `json:"count"`
}

type daemonIDsResp struct {
	IDs []string `json:"ids"`
}

// wireSandboxRequirements preserves unexported dependencyCacheRoot across RPC if needed.
type wireSandboxRequirements struct {
	ConversationRoot    string                `json:"conversationRoot,omitempty"`
	CLIStates           []CLIStateRequirement `json:"cliStates,omitempty"`
	PrivateHome         bool                  `json:"privateHome,omitempty"`
	BunFS               bool                  `json:"bunFs,omitempty"`
	RunnerLoginRelay    bool                  `json:"runnerLoginRelay,omitempty"`
	DependencyCacheRoot string                `json:"dependencyCacheRoot,omitempty"`
}

func toWireRequirements(r SandboxRequirements) wireSandboxRequirements {
	return wireSandboxRequirements{
		ConversationRoot:    r.ConversationRoot,
		CLIStates:           r.CLIStates,
		PrivateHome:         r.PrivateHome,
		BunFS:               r.BunFS,
		RunnerLoginRelay:    r.RunnerLoginRelay,
		DependencyCacheRoot: r.dependencyCacheRoot,
	}
}

func (w wireSandboxRequirements) toRuntime() SandboxRequirements {
	return SandboxRequirements{
		ConversationRoot:    w.ConversationRoot,
		CLIStates:           w.CLIStates,
		PrivateHome:         w.PrivateHome,
		BunFS:               w.BunFS,
		RunnerLoginRelay:    w.RunnerLoginRelay,
		dependencyCacheRoot: w.DependencyCacheRoot,
	}
}

// wireRunCredentials includes fields tagged json:"-" on RunCredentials for same-host daemon RPC.
type wireRunCredentials struct {
	CodeBuddy          CodeBuddyCredential                    `json:"codeBuddy"`
	Codex              ProviderCredential                     `json:"codex"`
	ClaudeCode         ProviderCredential                     `json:"claudeCode"`
	AgentCLI           map[string]ProviderCredential          `json:"agentCli,omitempty"`
	GitSSHKeys         map[string]string                      `json:"gitSshKeys,omitempty"`
	GitSSHHostKeys     map[string]string                      `json:"gitSshHostKeys,omitempty"`
	GitHTTPHosts       map[string]string                      `json:"gitHttpHosts,omitempty"`
	GitHTTPCredentials map[string]domain.GitHTTPExecutionCredential `json:"gitHttpCredentials,omitempty"`
	GitUserName        string                                 `json:"gitUserName,omitempty"`
	GitUserEmail       string                                 `json:"gitUserEmail,omitempty"`
	MCPServers         []domain.MCPServerDefinition           `json:"mcpServers,omitempty"`
	Extra              map[string]string                      `json:"extra,omitempty"`
}

func toWireCredentials(c RunCredentials) wireRunCredentials {
	return wireRunCredentials{
		CodeBuddy:          c.CodeBuddy,
		Codex:              c.Codex,
		ClaudeCode:         c.ClaudeCode,
		AgentCLI:           c.AgentCLI,
		GitSSHKeys:         c.GitSSHKeys,
		GitSSHHostKeys:     c.GitSSHHostKeys,
		GitHTTPHosts:       c.GitHTTPHosts,
		GitHTTPCredentials: c.GitHTTPCredentials,
		GitUserName:        c.GitUserName,
		GitUserEmail:       c.GitUserEmail,
		MCPServers:         c.MCPServers,
		Extra:              c.Extra,
	}
}

func (w wireRunCredentials) toRuntime() RunCredentials {
	return RunCredentials{
		CodeBuddy:          w.CodeBuddy,
		Codex:              w.Codex,
		ClaudeCode:         w.ClaudeCode,
		AgentCLI:           w.AgentCLI,
		GitSSHKeys:         w.GitSSHKeys,
		GitSSHHostKeys:     w.GitSSHHostKeys,
		GitHTTPHosts:       w.GitHTTPHosts,
		GitHTTPCredentials: w.GitHTTPCredentials,
		GitUserName:        w.GitUserName,
		GitUserEmail:       w.GitUserEmail,
		MCPServers:         w.MCPServers,
		Extra:              w.Extra,
	}
}

type wireInvocationOptions struct {
	Language              string                       `json:"language,omitempty"`
	LocalizeBuiltinAssets bool                         `json:"localizeBuiltinAssets,omitempty"`
	RunID                 string                       `json:"runId,omitempty"`
	NodeID                string                       `json:"nodeId,omitempty"`
	ResumeSessionID       string                       `json:"resumeSessionId,omitempty"`
	GateResultPath        string                       `json:"gateResultPath,omitempty"`
	Repositories          []domain.RepositoryContext   `json:"repositories,omitempty"`
	RunnerLogin           bool                         `json:"runnerLogin,omitempty"`
	CodexContextWindow    int64                        `json:"codexContextWindow,omitempty"`
	BrowserMCP            *domain.MCPServerDefinition  `json:"browserMcp,omitempty"`
	DisableBrowser        bool                         `json:"disableBrowser,omitempty"`
}

type wireCodexSOP struct {
	Prompt          string         `json:"prompt,omitempty"`
	Resume          string         `json:"resume,omitempty"`
	Cwd             string         `json:"cwd,omitempty"`
	Profile         string         `json:"profile,omitempty"`
	Thread          map[string]any `json:"thread,omitempty"`
	Images          []string       `json:"images,omitempty"`
	AdditionalDirs  []string       `json:"additionalDirs,omitempty"`
	OutputSchema    string         `json:"outputSchema,omitempty"`
	OutputLast      string         `json:"outputLast,omitempty"`
	BypassHookTrust bool           `json:"bypassHookTrust,omitempty"`
	Trust           bool           `json:"trust,omitempty"`
}

type wireCommandSpec struct {
	WorkingDir           string                 `json:"workingDir,omitempty"`
	OwnProcessGroup      bool                   `json:"ownProcessGroup,omitempty"`
	NetworkIsolated      bool                   `json:"networkIsolated,omitempty"`
	Argv                 []string               `json:"argv,omitempty"`
	Provider             string                 `json:"provider,omitempty"`
	CredentialBindings   []CredentialBinding    `json:"credentialBindings,omitempty"`
	PrivateHome          bool                   `json:"privateHome,omitempty"`
	PrivateHomeKey       string                 `json:"privateHomeKey,omitempty"`
	AgentCLI             AgentCLIOptions        `json:"agentCli,omitempty"`
	HookOutput           string                 `json:"hookOutput,omitempty"`
	Telemetry            *wireInvocationOptions `json:"telemetry,omitempty"`
	ExtraCredentialEnv   map[string]string      `json:"extraCredentialEnv,omitempty"`
	CredentialEnvKeys    []string               `json:"credentialEnvKeys,omitempty"`
	ProjectCredentialEnv map[string]string      `json:"projectCredentialEnv,omitempty"`
	HasStdin             bool                   `json:"hasStdin,omitempty"`
	Environment          map[string]string      `json:"environment,omitempty"`
	CodeBuddySOPInput    []byte                 `json:"codeBuddySopInput,omitempty"`
	CodexSOP             *wireCodexSOP          `json:"codexSop,omitempty"`
	WantRawOutput        bool                   `json:"wantRawOutput,omitempty"`
	PrivateBinds         []string               `json:"privateBinds,omitempty"`
	ManagedCLIInstall    string                 `json:"managedCliInstall,omitempty"`
	BindingsPrepared     bool                   `json:"bindingsPrepared,omitempty"`
}

func (w wireCommandSpec) toRuntime(stdin io.Reader, onOutput func(string, []byte)) CommandSpec {
	spec := CommandSpec{
		WorkingDir:           w.WorkingDir,
		OwnProcessGroup:      w.OwnProcessGroup,
		NetworkIsolated:      w.NetworkIsolated,
		Argv:                 w.Argv,
		Provider:             w.Provider,
		CredentialBindings:   w.CredentialBindings,
		PrivateHome:          w.PrivateHome,
		PrivateHomeKey:       w.PrivateHomeKey,
		AgentCLI:             w.AgentCLI,
		HookOutput:           w.HookOutput,
		ExtraCredentialEnv:   w.ExtraCredentialEnv,
		credentialEnvKeys:    w.CredentialEnvKeys,
		projectCredentialEnv: w.ProjectCredentialEnv,
		Stdin:                stdin,
		environment:          w.Environment,
		codeBuddySOPInput:    w.CodeBuddySOPInput,
		privateBinds:         w.PrivateBinds,
		managedCLIInstall:    w.ManagedCLIInstall,
		bindingsPrepared:     w.BindingsPrepared,
	}
	if w.WantRawOutput && onOutput != nil {
		spec.observeOutput = onOutput
	}
	if w.Telemetry != nil {
		spec.Telemetry = &InvocationOptions{
			Language:              w.Telemetry.Language,
			LocalizeBuiltinAssets: w.Telemetry.LocalizeBuiltinAssets,
			RunID:                 w.Telemetry.RunID,
			NodeID:                w.Telemetry.NodeID,
			ResumeSessionID:       w.Telemetry.ResumeSessionID,
			GateResultPath:        w.Telemetry.GateResultPath,
			Repositories:          w.Telemetry.Repositories,
			RunnerLogin:           w.Telemetry.RunnerLogin,
			CodexContextWindow:    w.Telemetry.CodexContextWindow,
			BrowserMCP:            w.Telemetry.BrowserMCP,
			DisableBrowser:        w.Telemetry.DisableBrowser,
		}
	}
	if w.CodexSOP != nil {
		spec.codexSOP = &codexSOP{
			prompt:          w.CodexSOP.Prompt,
			resume:          w.CodexSOP.Resume,
			cwd:             w.CodexSOP.Cwd,
			profile:         w.CodexSOP.Profile,
			thread:          w.CodexSOP.Thread,
			images:          w.CodexSOP.Images,
			additionalDirs:  w.CodexSOP.AdditionalDirs,
			outputSchema:    w.CodexSOP.OutputSchema,
			outputLast:      w.CodexSOP.OutputLast,
			bypassHookTrust: w.CodexSOP.BypassHookTrust,
			trust:           w.CodexSOP.Trust,
		}
	}
	return spec
}

func writeDaemonJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeDaemonError(w http.ResponseWriter, status int, msg string) {
	writeDaemonJSON(w, status, map[string]string{"error": msg})
}

func (d *SandboxDaemon) getSession(key string) (*daemonSession, bool) {
	d.mu.Lock()
	sess, ok := d.sessions[key]
	d.mu.Unlock()
	return sess, ok
}

func (d *SandboxDaemon) takeSession(key string) *daemonSession {
	d.mu.Lock()
	sess := d.sessions[key]
	delete(d.sessions, key)
	d.mu.Unlock()
	return sess
}

func (d *SandboxDaemon) handleInfo(w http.ResponseWriter, r *http.Request) {
	writeDaemonJSON(w, http.StatusOK, daemonInfoResp{Root: d.local.Root()})
}

func (d *SandboxDaemon) handleAcquireRun(w http.ResponseWriter, r *http.Request) {
	var req daemonAcquireRunReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	key := "run:" + safeID(req.RunID)
	unlock := d.lockKey(key)
	defer unlock()

	creds := req.Credentials.toRuntime()
	if existing, ok := d.getSession(key); ok {
		d.mu.Lock()
		existing.detached = false
		existing.reattached = true
		existing.credentials = creds
		d.mu.Unlock()
		if setter, ok := existing.sandbox.(interface{ SetCredentials(RunCredentials) }); ok {
			setter.SetCredentials(creds)
		}
		writeDaemonJSON(w, http.StatusOK, daemonSessionResp{
			SessionKey: key,
			ID:         existing.sandbox.ID(),
			Workspace:  existing.sandbox.Workspace(),
			Driver:     sandboxDriver(existing.sandbox),
			Reattached: true,
		})
		return
	}

	sb, err := d.local.AcquireRunIn(r.Context(), req.RunID, req.WorkspaceRunID, req.Profile, req.Requirements.toRuntime(), creds, req.Resources)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	d.mu.Lock()
	d.sessions[key] = &daemonSession{
		key:         key,
		runID:       req.RunID,
		sandbox:     sb,
		credentials: creds,
	}
	d.mu.Unlock()
	writeDaemonJSON(w, http.StatusOK, daemonSessionResp{
		SessionKey: key,
		ID:         sb.ID(),
		Workspace:  sb.Workspace(),
		Driver:     sandboxDriver(sb),
	})
}

func (d *SandboxDaemon) handleCreate(w http.ResponseWriter, r *http.Request) {
	var req daemonCreateReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sb, err := d.local.Create(r.Context(), req.RunID, req.NodeID, req.Profile)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	key := fmt.Sprintf("ephemeral:%s:%d", safeID(req.RunID+"-"+req.NodeID), d.seq.Add(1))
	d.mu.Lock()
	d.sessions[key] = &daemonSession{
		key:       key,
		runID:     req.RunID,
		ephemeral: true,
		sandbox:   sb,
	}
	d.mu.Unlock()
	writeDaemonJSON(w, http.StatusOK, daemonSessionResp{
		SessionKey: key,
		ID:         sb.ID(),
		Workspace:  sb.Workspace(),
		Driver:     sandboxDriver(sb),
	})
}

func (d *SandboxDaemon) handleAcquirePersistent(w http.ResponseWriter, r *http.Request) {
	var req daemonPersistentReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	key := "persist:" + safeID(req.PersistID)
	unlock := d.lockKey(key)
	defer unlock()

	if existing, ok := d.getSession(key); ok {
		d.mu.Lock()
		existing.detached = false
		existing.reattached = true
		d.mu.Unlock()
		writeDaemonJSON(w, http.StatusOK, daemonSessionResp{
			SessionKey: key,
			ID:         existing.sandbox.ID(),
			Workspace:  existing.sandbox.Workspace(),
			Driver:     sandboxDriver(existing.sandbox),
			Reattached: true,
		})
		return
	}
	sb, err := d.local.AcquirePersistent(r.Context(), req.PersistID, req.Profile)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	d.mu.Lock()
	d.sessions[key] = &daemonSession{
		key:     key,
		sandbox: sb,
	}
	d.mu.Unlock()
	writeDaemonJSON(w, http.StatusOK, daemonSessionResp{
		SessionKey: key,
		ID:         sb.ID(),
		Workspace:  sb.Workspace(),
		Driver:     sandboxDriver(sb),
	})
}

func (d *SandboxDaemon) handleExec(w http.ResponseWriter, r *http.Request) {
	br := bufio.NewReader(r.Body)
	headerLine, err := br.ReadBytes('\n')
	if err != nil && len(headerLine) == 0 {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	var req daemonExecReq
	if err := json.Unmarshal(headerLine, &req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}

	_ = http.NewResponseController(w).EnableFullDuplex()
	w.Header().Set("Content-Type", "application/x-ndjson")
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	if flusher != nil {
		flusher.Flush()
	}
	var writeMu sync.Mutex
	writeFrame := func(frame daemonStreamFrame) {
		raw, err := json.Marshal(frame)
		if err != nil {
			return
		}
		writeMu.Lock()
		_, _ = w.Write(append(raw, '\n'))
		if flusher != nil {
			flusher.Flush()
		}
		writeMu.Unlock()
	}

	var sink EventSink
	sink = func(ev domain.TelemetryEvent) {
		copyEv := ev
		writeFrame(daemonStreamFrame{Type: "telemetry", Event: &copyEv})
	}
	var onOutput func(string, []byte)
	if req.Command.WantRawOutput {
		onOutput = func(stream string, data []byte) {
			writeFrame(daemonStreamFrame{Type: "output", Stream: stream, Data: append([]byte(nil), data...)})
		}
	}
	var stdin io.Reader
	if req.Command.HasStdin {
		stdin = br
	}

	spec := req.Command.toRuntime(stdin, onOutput)
	out, err := sess.sandbox.Exec(r.Context(), spec, sink)
	done := daemonStreamFrame{Type: "done", Output: out}
	if err != nil {
		done.Error = err.Error()
	}
	writeFrame(done)
}

func (d *SandboxDaemon) handleConfigureConversation(w http.ResponseWriter, r *http.Request) {
	var req daemonConfigureConversationReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	if err := ConfigureConversationSandbox(r.Context(), sess.sandbox, req.Root); err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handlePreviewService(w http.ResponseWriter, r *http.Request) {
	var req daemonPreviewServiceReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	state, err := WorkspacePreviewService(r.Context(), sess.sandbox, req.Request)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, state)
}

func (d *SandboxDaemon) handleProbeCLIVersion(w http.ResponseWriter, r *http.Request) {
	var req daemonProbeCLIVersionReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	version, source := probeSandboxCLIVersion(r.Context(), sess.sandbox, req.Provider, req.Binary)
	writeDaemonJSON(w, http.StatusOK, daemonProbeCLIVersionResp{Version: version, Source: source})
}

func (d *SandboxDaemon) handleEnsureBrowser(w http.ResponseWriter, r *http.Request) {
	var req daemonEnsureBrowserReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	_ = http.NewResponseController(w).EnableFullDuplex()
	w.Header().Set("Content-Type", "application/x-ndjson")
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	if flusher != nil {
		flusher.Flush()
	}
	var writeMu sync.Mutex
	writeFrame := func(frame daemonStreamFrame) {
		raw, err := json.Marshal(frame)
		if err != nil {
			return
		}
		writeMu.Lock()
		_, _ = w.Write(append(raw, '\n'))
		if flusher != nil {
			flusher.Flush()
		}
		writeMu.Unlock()
	}
	srv := EnsureSandboxBrowser(r.Context(), sess.sandbox, sess.sandbox.Workspace(), req.RunID, func(ev domain.TelemetryEvent) {
		copyEv := ev
		writeFrame(daemonStreamFrame{Type: "telemetry", Event: &copyEv})
	})
	writeFrame(daemonStreamFrame{Type: "done", MCPServer: srv})
}

func (d *SandboxDaemon) handleGitExec(w http.ResponseWriter, r *http.Request) {
	br := bufio.NewReader(r.Body)
	headerLine, err := br.ReadBytes('\n')
	if err != nil && len(headerLine) == 0 {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	var req daemonGitExecReq
	if err := json.Unmarshal(headerLine, &req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}

	_ = http.NewResponseController(w).EnableFullDuplex()
	w.Header().Set("Content-Type", "application/x-ndjson")
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	if flusher != nil {
		flusher.Flush()
	}
	var writeMu sync.Mutex
	writeFrame := func(frame daemonStreamFrame) {
		raw, err := json.Marshal(frame)
		if err != nil {
			return
		}
		writeMu.Lock()
		_, _ = w.Write(append(raw, '\n'))
		if flusher != nil {
			flusher.Flush()
		}
		writeMu.Unlock()
	}

	gitCtx := WithSandboxGit(r.Context(), sess.sandbox, req.Credentials.toRuntime())
	if req.UsesSSH {
		gitCtx = gitwork.WithSSHRemote(gitCtx, "ssh")
	}
	if req.WantRawOutput {
		gitCtx = withSandboxGitRawOutput(gitCtx, func(stream string, data []byte) {
			writeFrame(daemonStreamFrame{Type: "output", Stream: stream, Data: append([]byte(nil), data...)})
		})
	}
	var stdin io.Reader
	if req.HasStdin {
		stdin = br
	}
	out, execErr := gitwork.RunWorkspaceCommand(gitCtx, req.Dir, gitwork.WorkspaceCommand{
		Args:       req.Args,
		Stdin:      stdin,
		StdoutOnly: req.StdoutOnly,
	})
	done := daemonStreamFrame{Type: "done", Output: out}
	if execErr != nil {
		done.Error = execErr.Error()
	}
	writeFrame(done)
}

func (d *SandboxDaemon) handleCloseSession(w http.ResponseWriter, r *http.Request) {
	var req daemonSessionKeyReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := d.takeSession(req.SessionKey)
	if sess != nil {
		if err := sess.sandbox.Close(r.Context()); err != nil {
			writeDaemonError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleDetachSession(w http.ResponseWriter, r *http.Request) {
	var req daemonSessionKeyReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	d.mu.Lock()
	if sess := d.sessions[req.SessionKey]; sess != nil {
		sess.detached = true
	}
	d.mu.Unlock()
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleRecreateSession(w http.ResponseWriter, r *http.Request) {
	var req daemonSessionKeyReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	if rec, ok := sess.sandbox.(interface{ Recreate(context.Context) error }); ok {
		if err := rec.Recreate(r.Context()); err != nil {
			writeDaemonError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleBindWorkspaceSession(w http.ResponseWriter, r *http.Request) {
	var req daemonSessionKeyReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	if bind, ok := sess.sandbox.(interface{ BindWorkspace(context.Context) error }); ok {
		if err := bind.BindWorkspace(r.Context()); err != nil {
			writeDaemonError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleSetCredentials(w http.ResponseWriter, r *http.Request) {
	var req daemonSetCredsReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	creds := req.Credentials.toRuntime()
	d.mu.Lock()
	sess.credentials = creds
	d.mu.Unlock()
	if setter, ok := sess.sandbox.(interface{ SetCredentials(RunCredentials) }); ok {
		setter.SetCredentials(creds)
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleReclaimOrphaned(w http.ResponseWriter, r *http.Request) {
	var req daemonSessionKeyReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess, ok := d.getSession(req.SessionKey)
	if !ok {
		writeDaemonError(w, http.StatusNotFound, "sandbox session not found")
		return
	}
	n, err := ReclaimOrphanedWorkload(r.Context(), sess.sandbox)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonCountResp{Count: n})
}

func (d *SandboxDaemon) handleDestroyRun(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	if sess := d.takeSession("run:" + safeID(req.RunID)); sess != nil {
		_ = sess.sandbox.Close(r.Context())
	}
	if err := d.local.DestroyRun(req.RunID); err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleRecycleRun(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	if sess := d.takeSession("run:" + safeID(req.RunID)); sess != nil {
		_ = sess.sandbox.Close(r.Context())
	}
	if err := d.local.RecycleRun(req.RunID); err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleDiscardContainer(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	d.local.DiscardRunContainer(r.Context(), req.RunID)
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleDiscardIdleContainer(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	key := "run:" + safeID(req.RunID)
	d.mu.Lock()
	sess := d.sessions[key]
	active := sess != nil && !sess.detached
	if sess != nil && sess.detached {
		delete(d.sessions, key)
	}
	d.mu.Unlock()
	if active {
		writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: false})
		return
	}
	if sess != nil {
		_ = sess.sandbox.Close(r.Context())
	}
	ok := d.local.DiscardIdleRunContainer(r.Context(), req.RunID)
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: ok})
}

func (d *SandboxDaemon) handleRunsWithIdleDocker(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDsReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	ids, err := d.local.RunsWithIdleDockerSandbox(r.Context(), req.RunIDs)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonIDsResp{IDs: ids})
}

func (d *SandboxDaemon) handleReclaimDockerSandboxes(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDsReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	n, err := d.local.ReclaimDockerSandboxes(r.Context(), req.RunIDs)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonCountResp{Count: n})
}

func (d *SandboxDaemon) handleReclaimDockerImages(w http.ResponseWriter, r *http.Request) {
	var req daemonReclaimImagesReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	n, err := d.local.ReclaimCachedDockerImages(r.Context(), req.Dockerfiles)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonCountResp{Count: n})
}

func (d *SandboxDaemon) handleReclaimWorkspaces(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDsReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	keep := make(map[string]bool, len(req.RunIDs))
	for _, id := range req.RunIDs {
		if s := safeID(id); s != "" {
			keep[s] = true
		}
	}
	var stale []*daemonSession
	d.mu.Lock()
	for k, sess := range d.sessions {
		if sess.detached && sess.runID != "" && !keep[safeID(sess.runID)] {
			stale = append(stale, sess)
			delete(d.sessions, k)
		}
	}
	d.mu.Unlock()
	for _, sess := range stale {
		_ = sess.sandbox.Close(r.Context())
	}
	n, err := d.local.ReclaimExcept(req.RunIDs)
	if err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonCountResp{Count: n})
}

func (d *SandboxDaemon) handleReclaimDepCaches(w http.ResponseWriter, r *http.Request) {
	var req daemonReclaimDepCachesReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := d.local.ReclaimDependencyCaches(req.LiveRunIDs, req.Now); err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleDepCacheList(w http.ResponseWriter, r *http.Request) {
	writeDaemonJSON(w, http.StatusOK, daemonIDsResp{IDs: d.local.DependencyCacheRunIDs()})
}

func (d *SandboxDaemon) handleDepCacheDiscard(w http.ResponseWriter, r *http.Request) {
	var req daemonRunIDReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := d.local.DiscardRunDependencyCache(req.RunID); err != nil {
		writeDaemonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: true})
}

func (d *SandboxDaemon) handleDockerImageCached(w http.ResponseWriter, r *http.Request) {
	var req daemonDockerImageCachedReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDaemonError(w, http.StatusBadRequest, err.Error())
		return
	}
	ok := d.local.DockerImageCached(r.Context(), req.Dockerfile)
	writeDaemonJSON(w, http.StatusOK, daemonBoolResp{OK: ok})
}
