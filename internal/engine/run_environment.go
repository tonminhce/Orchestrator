package engine

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
)

// runEnvironment owns the single sandbox/workspace assigned to a workflow run.
// LOOP nodes and group tasks hold nodeMu only while preparing the shared
// environment (checkout, preparation scripts, inputs); parallel branches then
// execute concurrently and are counted in activeExecutions.
type runEnvironment struct {
	sandbox              runtime.Sandbox
	nodeMu               sync.Mutex
	credentials          runtime.RunCredentials
	credentialsMu        sync.RWMutex
	repositoriesPrepared bool
	preparing            atomic.Bool
	activeExecutions     atomic.Int64

	outputsMu sync.Mutex
	// reported holds, per node, what the execution machine reports when it
	// supports RunnerTask.Outputs; absent nodes use the sandbox workspace.
	reported map[string]*reportedOutputs
}

func (r *runEnvironment) beginReportedOutputs(nodeID string, inputs []domain.RunnerInputFile) *reportedOutputs {
	r.outputsMu.Lock()
	defer r.outputsMu.Unlock()
	if r.reported == nil {
		r.reported = map[string]*reportedOutputs{}
	}
	outputs := newReportedOutputs(inputs)
	r.reported[nodeID] = outputs
	return outputs
}

func (r *runEnvironment) reportedOutputs(nodeID string) *reportedOutputs {
	r.outputsMu.Lock()
	defer r.outputsMu.Unlock()
	return r.reported[nodeID]
}

func (r *runEnvironment) endReportedOutputs(nodeID string) {
	r.outputsMu.Lock()
	defer r.outputsMu.Unlock()
	delete(r.reported, nodeID)
}

// prepareRepositoriesOnce keeps repository checkout at the run-environment
// lifecycle. nodeMu serializes callers, and a reconstructed environment starts
// with repositoriesPrepared=false so process restarts and lease takeovers
// still revalidate the persisted workspace once before executing a node.
func (r *runEnvironment) prepareRepositoriesOnce(prepare func() error) error {
	if r.repositoriesPrepared {
		return nil
	}
	if err := prepare(); err != nil {
		return err
	}
	r.repositoriesPrepared = true
	return nil
}

func (r *runEnvironment) ID() string        { return r.sandbox.ID() }
func (r *runEnvironment) Workspace() string { return r.sandbox.Workspace() }
func (r *runEnvironment) Unwrap() runtime.Sandbox {
	if r == nil {
		return nil
	}
	return r.sandbox
}
func (r *runEnvironment) Driver() string {
	if value, ok := r.sandbox.(interface{ Driver() string }); ok {
		return value.Driver()
	}
	return ""
}
func (r *runEnvironment) Exec(ctx context.Context, command runtime.CommandSpec, sink runtime.EventSink) (string, error) {
	return r.sandbox.Exec(ctx, command, sink)
}
func (r *runEnvironment) Recreate(ctx context.Context) error {
	if rec, ok := r.sandbox.(interface{ Recreate(context.Context) error }); ok {
		return rec.Recreate(ctx)
	}
	return nil
}

func (r *runEnvironment) BindWorkspace(ctx context.Context) error {
	if bind, ok := r.sandbox.(interface{ BindWorkspace(context.Context) error }); ok {
		return bind.BindWorkspace(ctx)
	}
	return r.Recreate(ctx)
}
func (r *runEnvironment) Close(ctx context.Context) error { return r.sandbox.Close(ctx) }

func (r *runEnvironment) Detach() error {
	if detach, ok := r.sandbox.(interface{ Detach() error }); ok {
		return detach.Detach()
	}
	return nil
}

// resolveSandbox is the runner spec a stored profile runs as. A docker
// sandbox cannot run without its Dockerfile.
func resolveSandbox(profile domain.SandboxProfile) (*domain.RunnerSandboxSpec, error) {
	if strings.TrimSpace(profile.Driver) == domain.SandboxDriverDocker && (profile.Dockerfile == nil || strings.TrimSpace(profile.Dockerfile.Content) == "") {
		return nil, fmt.Errorf("docker sandbox %q has no Dockerfile", profile.ID)
	}
	return domain.RunnerSandbox(profile), nil
}

func resolvedSandboxSnapshot(profile domain.SandboxProfile, resources runtime.SandboxResources) *domain.RunnerSandboxSpec {
	snapshot := &domain.RunnerSandboxSpec{Profile: profile}
	if strings.TrimSpace(resources.Dockerfile.ID) != "" {
		dockerfile := resources.Dockerfile
		snapshot.Dockerfile = &dockerfile
	}
	return snapshot
}

func sandboxResourcesFromSnapshot(snapshot *domain.RunnerSandboxSpec) runtime.SandboxResources {
	var resources runtime.SandboxResources
	if snapshot == nil {
		return resources
	}
	if snapshot.Dockerfile != nil {
		resources.Dockerfile = *snapshot.Dockerfile
	}
	return resources
}

func (e *Engine) acquireRunEnvironment(ctx context.Context, run domain.Run, profile domain.SandboxProfile, requirements runtime.SandboxRequirements, onWorkspaceBusy ...func()) (*runEnvironment, bool, error) {
	needsRestore := !run.WorkspaceCleanedAt.IsZero()
	if !needsRestore && !sharesWorkspace(run) && e.defaultExecutionRunner(run) == "" {
		if _, saved := e.repo.WorkspaceCheckpoint(run.ID); saved {
			_, err := os.Stat(e.sandboxes.RunWorkspace(run.ID))
			needsRestore = os.IsNotExist(err)
		}
	}
	if needsRestore {
		var onBusy func()
		if len(onWorkspaceBusy) > 0 {
			onBusy = onWorkspaceBusy[0]
		}
		if err := e.restoreCheckpointForExecution(ctx, run, onBusy); err != nil {
			return nil, false, err
		}
	}
	current, ok := e.repo.RunProgress(run.ID)
	if !ok || current.Generation != run.Generation || !e.ownsRun(current) {
		return nil, false, repo.ErrRunLeaseLost
	}
	if err := e.adoptForeignWorkspace(current); err != nil {
		return nil, false, err
	}
	// Recording a run event takes lockRunState, which idle reclamation holds while
	// it takes runEnvMu; write it after lockRunEnv and runEnvMu are released.
	var reclaimed string
	defer func() {
		if reclaimed != "" {
			e.AppendRunEvent(run.ID, "sandbox.orphans_reclaimed", reclaimed)
			e.observe(run.ID, "", domain.TelemetryEvent{Category: "sandbox", Name: "sandbox.orphans_reclaimed", Phase: "finish", Level: "warn", Message: reclaimed})
		}
	}()
	unlockEnv := e.lockRunEnv(run.ID)
	defer unlockEnv()
	// Credentials are resolved from the responsible user on every entry. The
	// sandbox directory stays; only the in-memory handle is refreshed. A retry
	// otherwise keeps the token captured at the first acquire, including an
	// empty token from a run that had no responsible user yet.
	credentials := e.resolveRunCredentials(current)
	if existing := e.getRunEnvironment(run.ID); existing != nil {
		existing.setCredentials(credentials)
		return existing, false, nil
	}
	resources := sandboxResourcesFromSnapshot(run.WorkflowSnapshot.SandboxSnapshot)
	if run.WorkflowSnapshot.SandboxSnapshot == nil {
		spec, err := resolveSandbox(profile)
		if err != nil {
			return nil, false, err
		}
		profile, resources = spec.Profile, sandboxResourcesFromSnapshot(spec)
	}
	ctx = runtime.WithPrivilegedSandboxSetting(ctx, e.repo.PlatformRunnerPrivilegedSandbox)
	sandbox, err := e.sandboxes.AcquireRunIn(ctx, run.ID, workspaceRunID(current), profile, requirements, credentials, resources)
	if err != nil {
		return nil, false, err
	}
	env := &runEnvironment{
		sandbox:     sandbox,
		credentials: credentials,
	}
	first, err := e.repo.BindRunWorkspace(run.ID, e.instanceID, run.Generation, e.workspaceHost, e.sandboxes.Root())
	if errors.Is(err, repo.ErrRunWorkspaceBound) && sharesWorkspace(current) {
		// The owner may have restored its checkout on this worker. A child
		// or borrowed LOOP follows the binding checked during startup.
		err = e.repo.RebindRunWorkspace(run.ID, e.instanceID, run.Generation, e.workspaceHost, e.sandboxes.Root())
	}
	if err == nil && !current.WorkspaceCleanedAt.IsZero() {
		// Legacy runs without an archive are rebuilt by normal execution, not
		// restored by the preflight. Once a real sandbox exists, clear the old
		// cleanup marker so follow-up writes and checkpoint capture can use it.
		err = e.repo.ResetRunWorkspaceCleanup(run.ID)
	}
	if err == nil {
		reclaimed, err = reclaimOrphanedWorkload(ctx, sandbox)
	}
	if err != nil {
		_ = env.Close(context.Background())
		return nil, false, err
	}
	e.putRunEnvironment(run.ID, env)
	return env, first, nil
}

// reclaimOrphanedWorkload makes sure no agent of an earlier owner of this
// sandbox (a worker that crashed, drained or lost its lease) still writes the
// workspace or uses the same CLI session before this owner continues. It
// returns the run event to record once runEnvMu is released.
func reclaimOrphanedWorkload(ctx context.Context, sandbox runtime.Sandbox) (string, error) {
	leftovers, err := runtime.ReclaimOrphanedWorkload(ctx, sandbox)
	switch {
	case err != nil:
		return "", err
	case leftovers > 0:
		return fmt.Sprintf("%d leftover process(es) from a previous execution instance were still in the sandbox; stopped the sandbox container before continuing to prevent concurrent workspace writes", leftovers), nil
	case leftovers < 0:
		return "could not verify whether processes from a previous execution instance remained in the sandbox; stopped the sandbox container before continuing", nil
	}
	return "", nil
}

func (e *Engine) resolveRunCredentials(run domain.Run) runtime.RunCredentials {
	userID := run.ExecutionContext.ResponsibleUserID
	credentials := runtime.RunCredentials{
		CodeBuddy: resolveCodeBuddyCredential(e.repo, userID),
	}
	if user, ok := e.repo.User(userID); ok {
		credentials.Codex = runtime.ProviderCredential{APIKey: user.CodexAPIKey, BaseURL: user.CodexBaseURL, Models: user.CodexModels}
		credentials.ClaudeCode = runtime.ProviderCredential{APIKey: user.ClaudeCodeAPIKey, BaseURL: user.ClaudeCodeBaseURL}
		credentials.AgentCLI = runtime.AgentCLIUserCredentials(user)
	}
	// Replay only receives the model credentials required to produce output.
	// Do not resolve deployment extras, Git credentials or project/personal MCPs.
	if run.ExecutionContext.IsEvolutionReplay() {
		return credentials
	}
	credentials.GitHTTPCredentials = e.repo.GitHTTPCredentialSecrets(context.Background(), userID)
	credentials.Extra = runtime.ExtraRunCredentials(userID)
	credentials.GitSSHKeys = e.repo.GitSSHKeysForRemotes(userID, sshRepositoryURLs(run.RepositoryContexts()))
	identity := e.resolveGitIdentityForRun(run, credentials.GitHTTPCredentials)
	credentials.GitUserName = identity.name
	credentials.GitUserEmail = identity.email
	scriptAssets, _, _ := runtime.PrepareMCPServers(e.resolveRunScriptMCPAssets(run), runtime.MCPTarget{
		GitHTTPCredentials: credentials.GitHTTPCredentials,
		ExtraCredentials:   credentials.Extra,
	})
	credentials.MCPServers = scriptAssets.MCPServers
	return credentials
}

func (env *runEnvironment) credentialSnapshot() runtime.RunCredentials {
	env.credentialsMu.RLock()
	defer env.credentialsMu.RUnlock()
	return env.credentials
}

func (env *runEnvironment) setCredentials(credentials runtime.RunCredentials) {
	env.credentialsMu.Lock()
	env.credentials = credentials
	env.credentialsMu.Unlock()
	if sink, ok := env.sandbox.(interface {
		SetCredentials(runtime.RunCredentials)
	}); ok {
		sink.SetCredentials(credentials)
	}
}

// adoptForeignWorkspace handles a run whose bound host is gone. A workspace
// without code changes is simply moved to this instance. One that held code
// changes lost them with the host: the bind is still moved so a rerun starts
// from a fresh checkout here, but the current attempt fails instead of
// silently continuing without the earlier nodes' work.
func (e *Engine) adoptForeignWorkspace(run domain.Run) error {
	if !e.foreignWorkspaceBind(run) {
		return nil
	}
	if e.workspaceBlocked(run) {
		return repo.ErrRunWorkspaceBound
	}
	lost := hasCodeWorkspace(run)
	message := e.workspaceLostMessage(run)
	if sharesWorkspace(run) {
		// The checkout belongs to the parent; only its rerun may rebuild it.
		return errors.New(message)
	}
	if err := e.rebindWorkspaceHere(run, lost); err != nil {
		return err
	}
	if lost {
		return errors.New(message)
	}
	return nil
}

// rebindWorkspaceHere moves a run's workspace bind from a host that is gone
// to this instance. Whatever this host still has under the run ID is a
// leftover of an earlier stay and is discarded, so the next node starts from
// a fresh checkout.
func (e *Engine) rebindWorkspaceHere(run domain.Run, lost bool) error {
	if err := e.releaseRunEnvironment(run.ID, true); err != nil {
		return fmt.Errorf("discard stale local workspace: %w", err)
	}
	if err := e.repo.RebindRunWorkspace(run.ID, e.instanceID, run.Generation, e.workspaceHost, e.sandboxes.Root()); err != nil {
		return err
	}
	message := fmt.Sprintf("Previously bound workspace %s:%s is offline; re-cloning code on %s", run.WorkspaceHost, run.WorkspaceRoot, e.workspaceHost)
	if lost {
		message += "; unpushed code changes from earlier nodes were lost with the original machine"
	}
	e.updateRun(run.ID, func(r *domain.Run) {
		r.WorkspaceHost, r.WorkspaceRoot = e.workspaceHost, e.sandboxes.Root()
		e.event(r, "", "workspace.rebound", message)
	})
	return nil
}

// RunEnvironmentLifecycle defines the cohesive boundary separating workflow
// orchestration from sandbox/workspace runtime ownership (acquire, lookup,
// close/destroy, detach, and execution-machine workspace facts). Engine
// implements this contract while guarding internal registry maps behind leaf
// runEnvMu so orchestration never holds global locks across sandbox I/O.
type RunEnvironmentLifecycle interface {
	RunWorkspace(runID string) string
	RunWorkspaceFacts(runID string) (domain.RunnerWorkspaceFacts, bool)
	LocalRunWorkspace(run domain.Run) (string, string)
	RunExecutionRunner(run domain.Run) string
	DetachAllEnvironments()
	UsingSandboxDaemon() bool
}

var _ RunEnvironmentLifecycle = (*Engine)(nil)

func (e *Engine) getRunEnvironment(runID string) *runEnvironment {
	e.runEnvMu.Lock()
	env := e.runEnvs[runID]
	e.runEnvMu.Unlock()
	return env
}

func (e *Engine) putRunEnvironment(runID string, env *runEnvironment) {
	e.runEnvMu.Lock()
	if e.runEnvs == nil {
		e.runEnvs = map[string]*runEnvironment{}
	}
	e.runEnvs[runID] = env
	e.runEnvMu.Unlock()
}

func (e *Engine) hasRunEnvironment(runID string) bool {
	e.runEnvMu.Lock()
	_, ok := e.runEnvs[runID]
	e.runEnvMu.Unlock()
	return ok
}

func (e *Engine) takeRunEnvironment(runID string, clearFacts bool) *runEnvironment {
	e.runEnvMu.Lock()
	env := e.runEnvs[runID]
	delete(e.runEnvs, runID)
	if clearFacts {
		delete(e.workspaceFacts, runID)
	}
	e.runEnvMu.Unlock()
	return env
}

func (e *Engine) activeRunEnvironmentIDs() []string {
	e.runEnvMu.Lock()
	ids := make([]string, 0, len(e.runEnvs))
	for id := range e.runEnvs {
		ids = append(ids, id)
	}
	e.runEnvMu.Unlock()
	return ids
}

func (e *Engine) releaseRunEnvironment(runID string, destroy bool) error {
	if destroy {
		return e.closeRunEnvironment(runID, e.sandboxes.DestroyRun)
	}
	return e.closeRunEnvironment(runID, nil)
}

func (e *Engine) closeRunEnvironment(runID string, removeWorkspace func(string) error) error {
	env := e.takeRunEnvironment(runID, removeWorkspace != nil)

	var closeErr error
	if env != nil {
		closeErr = env.Close(context.Background())
	}
	if removeWorkspace != nil {
		if err := removeWorkspace(runID); err != nil {
			if closeErr != nil {
				return fmt.Errorf("close run sandbox: %v; destroy workspace: %w", closeErr, err)
			}
			return err
		}
	}
	return closeErr
}

func (e *Engine) detachRunEnvironment(runID string) {
	if env := e.takeRunEnvironment(runID, false); env != nil {
		_ = env.Detach()
	}
}

func (e *Engine) detachAllRunEnvironments() {
	for _, id := range e.activeRunEnvironmentIDs() {
		e.detachRunEnvironment(id)
	}
}

// DetachAllEnvironments parks every active run environment (releasing worker
// references without destroying daemon-hosted sandboxes) before rolling shutdown.
func (e *Engine) DetachAllEnvironments() {
	e.detachAllRunEnvironments()
}

// UsingSandboxDaemon reports whether this Engine delegates sandbox execution to
// an out-of-process SandboxDaemon.
func (e *Engine) UsingSandboxDaemon() bool {
	return e != nil && e.sandboxes != nil && e.sandboxes.UsingDaemon()
}

// LocalRunWorkspace resolves a control-plane workspace only when this process
// can read the authoritative checkout. Runner-owned workspaces use the
// bounded read-only channel maintained by the HTTP layer.
func (e *Engine) LocalRunWorkspace(run domain.Run) (string, string) {
	if e.defaultExecutionRunner(run) != "" {
		return "", "workspace is on a remote runner; remote browsing is not supported in this version"
	}
	if e.foreignWorkspaceBind(run) {
		return "", "workspace is bound to another Orqestra instance"
	}
	workspace := e.sandboxes.RunWorkspace(workspaceRunID(run))
	if strings.TrimSpace(workspace) == "" {
		return "", "no workspace directory is configured on this instance"
	}
	return workspace, ""
}

// RunExecutionRunner returns the execution machine frozen into the run.
// Empty means that the authoritative workspace belongs to the control plane.
func (e *Engine) RunExecutionRunner(run domain.Run) string {
	return e.defaultExecutionRunner(run)
}
