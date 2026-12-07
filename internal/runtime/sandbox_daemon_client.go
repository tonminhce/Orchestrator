package runtime

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"agentflow/internal/domain"
)

// SandboxDaemonClient connects a Manager to an out-of-process SandboxDaemon
// over Unix domain socket or HTTP.
type SandboxDaemonClient struct {
	baseURL    string
	token      string
	httpClient *http.Client
}

// NewSandboxDaemonClient constructs an RPC client targeting addr (unix:///path,
// /path.sock, or http://host:port) with optional bearer token.
func NewSandboxDaemonClient(addr, token string) (*SandboxDaemonClient, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, fmt.Errorf("sandbox daemon address is required")
	}
	var transport *http.Transport
	baseURL := strings.TrimRight(addr, "/")
	if strings.HasPrefix(addr, "unix://") || strings.HasPrefix(addr, "/") {
		sockPath := strings.TrimPrefix(addr, "unix://")
		baseURL = "http://sandboxd"
		dialer := &net.Dialer{Timeout: 5 * time.Second}
		transport = &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dialer.DialContext(ctx, "unix", sockPath)
			},
		}
	} else {
		if !strings.HasPrefix(baseURL, "http://") && !strings.HasPrefix(baseURL, "https://") {
			baseURL = "http://" + baseURL
		}
		transport = &http.Transport{
			DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
		}
	}
	return &SandboxDaemonClient{
		baseURL:    baseURL,
		token:      strings.TrimSpace(token),
		httpClient: &http.Client{Transport: transport},
	}, nil
}

func (c *SandboxDaemonClient) doJSON(ctx context.Context, method, path string, reqBody, respBody any) error {
	var bodyReader io.Reader
	if reqBody != nil {
		raw, err := json.Marshal(reqBody)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(raw)
	}
	if ctx == nil {
		ctx = context.Background()
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bodyReader)
	if err != nil {
		return err
	}
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		var errResp struct {
			Error string `json:"error"`
		}
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 16*1024))
		if json.Unmarshal(raw, &errResp) == nil && errResp.Error != "" {
			return fmt.Errorf("sandbox daemon %s: %s", path, errResp.Error)
		}
		return fmt.Errorf("sandbox daemon %s: HTTP %d", path, resp.StatusCode)
	}
	if respBody != nil {
		return json.NewDecoder(resp.Body).Decode(respBody)
	}
	return nil
}

func (c *SandboxDaemonClient) Info(ctx context.Context) (daemonInfoResp, error) {
	var resp daemonInfoResp
	err := c.doJSON(ctx, http.MethodGet, "/v1/info", nil, &resp)
	return resp, err
}

func (c *SandboxDaemonClient) AcquireRunIn(ctx context.Context, runID, workspaceRunID string, profile domain.SandboxProfile, requirements SandboxRequirements, credentials RunCredentials, resources SandboxResources) (Sandbox, error) {
	var resp daemonSessionResp
	err := c.doJSON(ctx, http.MethodPost, "/v1/sessions/acquire-run", daemonAcquireRunReq{
		RunID:          runID,
		WorkspaceRunID: workspaceRunID,
		Profile:        profile,
		Requirements:   toWireRequirements(requirements),
		Credentials:    toWireCredentials(credentials),
		Resources:      resources,
	}, &resp)
	if err != nil {
		return nil, err
	}
	return &daemonSandbox{
		client:      c,
		sessionKey:  resp.SessionKey,
		id:          resp.ID,
		workspace:   resp.Workspace,
		driver:      resp.Driver,
		credentials: credentials,
	}, nil
}

func (c *SandboxDaemonClient) Create(ctx context.Context, runID, nodeID string, profile domain.SandboxProfile) (Sandbox, error) {
	var resp daemonSessionResp
	err := c.doJSON(ctx, http.MethodPost, "/v1/sessions/create", daemonCreateReq{
		RunID:   runID,
		NodeID:  nodeID,
		Profile: profile,
	}, &resp)
	if err != nil {
		return nil, err
	}
	return &daemonSandbox{
		client:     c,
		sessionKey: resp.SessionKey,
		id:         resp.ID,
		workspace:  resp.Workspace,
		driver:     resp.Driver,
	}, nil
}

func (c *SandboxDaemonClient) AcquirePersistent(ctx context.Context, persistID string, profile domain.SandboxProfile) (Sandbox, error) {
	var resp daemonSessionResp
	err := c.doJSON(ctx, http.MethodPost, "/v1/sessions/acquire-persistent", daemonPersistentReq{
		PersistID: persistID,
		Profile:   profile,
	}, &resp)
	if err != nil {
		return nil, err
	}
	return &daemonSandbox{
		client:     c,
		sessionKey: resp.SessionKey,
		id:         resp.ID,
		workspace:  resp.Workspace,
		driver:     resp.Driver,
	}, nil
}

func (c *SandboxDaemonClient) DestroyRun(runID string) error {
	return c.doJSON(context.Background(), http.MethodPost, "/v1/runs/destroy", daemonRunIDReq{RunID: runID}, nil)
}

func (c *SandboxDaemonClient) RecycleRun(runID string) error {
	return c.doJSON(context.Background(), http.MethodPost, "/v1/runs/recycle", daemonRunIDReq{RunID: runID}, nil)
}

func (c *SandboxDaemonClient) DiscardRunContainer(ctx context.Context, runID string) {
	_ = c.doJSON(ctx, http.MethodPost, "/v1/runs/discard-container", daemonRunIDReq{RunID: runID}, nil)
}

func (c *SandboxDaemonClient) DiscardIdleRunContainer(ctx context.Context, runID string) bool {
	var resp daemonBoolResp
	if err := c.doJSON(ctx, http.MethodPost, "/v1/runs/discard-idle-container", daemonRunIDReq{RunID: runID}, &resp); err != nil {
		return false
	}
	return resp.OK
}

func (c *SandboxDaemonClient) RunsWithIdleDockerSandbox(ctx context.Context, runIDs []string) ([]string, error) {
	var resp daemonIDsResp
	if err := c.doJSON(ctx, http.MethodPost, "/v1/runs/idle-docker", daemonRunIDsReq{RunIDs: runIDs}, &resp); err != nil {
		return nil, err
	}
	return resp.IDs, nil
}

func (c *SandboxDaemonClient) ReclaimDockerSandboxes(ctx context.Context, liveRunIDs []string) (int, error) {
	var resp daemonCountResp
	if err := c.doJSON(ctx, http.MethodPost, "/v1/reclaim/docker-sandboxes", daemonRunIDsReq{RunIDs: liveRunIDs}, &resp); err != nil {
		return 0, err
	}
	return resp.Count, nil
}

func (c *SandboxDaemonClient) ReclaimCachedDockerImages(ctx context.Context, dockerfiles []domain.DockerfileDefinition) (int, error) {
	var resp daemonCountResp
	if err := c.doJSON(ctx, http.MethodPost, "/v1/reclaim/docker-images", daemonReclaimImagesReq{Dockerfiles: dockerfiles}, &resp); err != nil {
		return 0, err
	}
	return resp.Count, nil
}

func (c *SandboxDaemonClient) ReclaimExcept(liveRunIDs []string) (int, error) {
	var resp daemonCountResp
	if err := c.doJSON(context.Background(), http.MethodPost, "/v1/reclaim/workspaces", daemonRunIDsReq{RunIDs: liveRunIDs}, &resp); err != nil {
		return 0, err
	}
	return resp.Count, nil
}

func (c *SandboxDaemonClient) ReclaimDependencyCaches(liveRunIDs []string, now time.Time) error {
	return c.doJSON(context.Background(), http.MethodPost, "/v1/reclaim/dep-caches", daemonReclaimDepCachesReq{LiveRunIDs: liveRunIDs, Now: now}, nil)
}

func (c *SandboxDaemonClient) DependencyCacheRunIDs() []string {
	var resp daemonIDsResp
	if err := c.doJSON(context.Background(), http.MethodGet, "/v1/dep-caches/list", nil, &resp); err != nil {
		return nil
	}
	return resp.IDs
}

func (c *SandboxDaemonClient) DiscardRunDependencyCache(runID string) error {
	return c.doJSON(context.Background(), http.MethodPost, "/v1/dep-caches/discard", daemonRunIDReq{RunID: runID}, nil)
}

func (c *SandboxDaemonClient) DockerImageCached(ctx context.Context, dockerfile domain.DockerfileDefinition) bool {
	var resp daemonBoolResp
	if err := c.doJSON(ctx, http.MethodPost, "/v1/docker/image-cached", daemonDockerImageCachedReq{Dockerfile: dockerfile}, &resp); err != nil {
		return false
	}
	return resp.OK
}

// daemonSandbox implements Sandbox and Engine's optional sandbox lifecycle hooks
// by delegating over RPC to a persistent session inside SandboxDaemon.
type daemonSandbox struct {
	client        *SandboxDaemonClient
	sessionKey    string
	id            string
	workspace     string
	driver        string
	credentialsMu sync.RWMutex
	credentials   RunCredentials
}

func (s *daemonSandbox) ID() string        { return s.id }
func (s *daemonSandbox) Workspace() string { return s.workspace }
func (s *daemonSandbox) Driver() string    { return s.driver }

func (s *daemonSandbox) SetCredentials(credentials RunCredentials) {
	s.credentialsMu.Lock()
	s.credentials = credentials
	s.credentialsMu.Unlock()
	_ = s.client.doJSON(context.Background(), http.MethodPost, "/v1/sessions/set-credentials", daemonSetCredsReq{
		SessionKey:  s.sessionKey,
		Credentials: toWireCredentials(credentials),
	}, nil)
}

func (s *daemonSandbox) CredentialSnapshot() RunCredentials {
	s.credentialsMu.RLock()
	defer s.credentialsMu.RUnlock()
	return s.credentials
}

func (s *daemonSandbox) Close(ctx context.Context) error {
	return s.client.doJSON(ctx, http.MethodPost, "/v1/sessions/close", daemonSessionKeyReq{SessionKey: s.sessionKey}, nil)
}

func (s *daemonSandbox) Detach() error {
	return s.client.doJSON(context.Background(), http.MethodPost, "/v1/sessions/detach", daemonSessionKeyReq{SessionKey: s.sessionKey}, nil)
}

func (s *daemonSandbox) Recreate(ctx context.Context) error {
	return s.client.doJSON(ctx, http.MethodPost, "/v1/sessions/recreate", daemonSessionKeyReq{SessionKey: s.sessionKey}, nil)
}

func (s *daemonSandbox) BindWorkspace(ctx context.Context) error {
	return s.client.doJSON(ctx, http.MethodPost, "/v1/sessions/bind-workspace", daemonSessionKeyReq{SessionKey: s.sessionKey}, nil)
}

func (s *daemonSandbox) ReclaimOrphanedWorkload(ctx context.Context) (int, error) {
	var resp daemonCountResp
	if err := s.client.doJSON(ctx, http.MethodPost, "/v1/sessions/reclaim-orphaned", daemonSessionKeyReq{SessionKey: s.sessionKey}, &resp); err != nil {
		return 0, err
	}
	return resp.Count, nil
}

func (s *daemonSandbox) Exec(ctx context.Context, command CommandSpec, sink EventSink) (string, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	wireCmd := wireCommandSpec{
		WorkingDir:           command.WorkingDir,
		OwnProcessGroup:      command.OwnProcessGroup,
		NetworkIsolated:      command.NetworkIsolated,
		Argv:                 command.Argv,
		Provider:             command.Provider,
		CredentialBindings:   command.CredentialBindings,
		PrivateHome:          command.PrivateHome,
		PrivateHomeKey:       command.PrivateHomeKey,
		AgentCLI:             command.AgentCLI,
		HookOutput:           command.HookOutput,
		ExtraCredentialEnv:   command.ExtraCredentialEnv,
		CredentialEnvKeys:    command.credentialEnvKeys,
		ProjectCredentialEnv: command.projectCredentialEnv,
		Environment:          command.environment,
		CodeBuddySOPInput:    command.codeBuddySOPInput,
		WantRawOutput:        command.observeOutput != nil,
		PrivateBinds:         command.privateBinds,
		ManagedCLIInstall:    command.managedCLIInstall,
		BindingsPrepared:     command.bindingsPrepared,
	}
	if command.Stdin != nil {
		raw, err := io.ReadAll(command.Stdin)
		if err != nil {
			return "", err
		}
		wireCmd.HasStdin = true
		wireCmd.Stdin = raw
	}
	if command.Telemetry != nil {
		wireCmd.Telemetry = &wireInvocationOptions{
			Language:              command.Telemetry.Language,
			LocalizeBuiltinAssets: command.Telemetry.LocalizeBuiltinAssets,
			RunID:                 command.Telemetry.RunID,
			NodeID:                command.Telemetry.NodeID,
			ResumeSessionID:       command.Telemetry.ResumeSessionID,
			GateResultPath:        command.Telemetry.GateResultPath,
			Repositories:          command.Telemetry.Repositories,
			RunnerLogin:           command.Telemetry.RunnerLogin,
			CodexContextWindow:    command.Telemetry.CodexContextWindow,
			BrowserMCP:            command.Telemetry.BrowserMCP,
			DisableBrowser:        command.Telemetry.DisableBrowser,
		}
	}
	if command.codexSOP != nil {
		wireCmd.CodexSOP = &wireCodexSOP{
			Prompt:          command.codexSOP.prompt,
			Resume:          command.codexSOP.resume,
			Cwd:             command.codexSOP.cwd,
			Profile:         command.codexSOP.profile,
			Thread:          command.codexSOP.thread,
			Images:          command.codexSOP.images,
			AdditionalDirs:  command.codexSOP.additionalDirs,
			OutputSchema:    command.codexSOP.outputSchema,
			OutputLast:      command.codexSOP.outputLast,
			BypassHookTrust: command.codexSOP.bypassHookTrust,
			Trust:           command.codexSOP.trust,
		}
	}

	rawReq, err := json.Marshal(daemonExecReq{SessionKey: s.sessionKey, Command: wireCmd})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.client.baseURL+"/v1/sessions/exec", bytes.NewReader(rawReq))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	if s.client.token != "" {
		req.Header.Set("Authorization", "Bearer "+s.client.token)
	}
	resp, err := s.client.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		rawErr, _ := io.ReadAll(io.LimitReader(resp.Body, 16*1024))
		return "", fmt.Errorf("sandbox daemon exec HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(rawErr)))
	}

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	var finalOutput string
	var finalErr error
	sawDone := false
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var frame daemonStreamFrame
		if err := json.Unmarshal([]byte(line), &frame); err != nil {
			continue
		}
		switch frame.Type {
		case "telemetry":
			if sink != nil && frame.Event != nil {
				sink(*frame.Event)
			}
		case "output":
			if command.observeOutput != nil {
				command.observeOutput(frame.Stream, frame.Data)
			}
		case "done":
			sawDone = true
			finalOutput = frame.Output
			if frame.Error != "" {
				finalErr = errors.New(frame.Error)
			}
		}
	}
	if scanErr := scanner.Err(); scanErr != nil {
		if ctx.Err() != nil {
			return finalOutput, ctx.Err()
		}
		if finalErr != nil {
			return finalOutput, finalErr
		}
		return finalOutput, scanErr
	}
	if !sawDone && ctx.Err() != nil {
		return finalOutput, ctx.Err()
	}
	return finalOutput, finalErr
}
