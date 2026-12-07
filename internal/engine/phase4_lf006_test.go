package engine

import (
	"context"
	"path/filepath"
	"sort"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
)

func TestPhase4LF006ConversationAcquireDoesNotHoldGlobalRunEnvMu(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	if err := s.PutUser(domain.User{ID: 41, LoginName: "conv-user"}); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveGitHTTPCredential(41, "", domain.GitHTTPCredentialSecret{
		GitHTTPCredential: domain.GitHTTPCredential{Name: "GitHub", Platform: domain.GitPlatformGitHub, Host: "github.com"},
		Token:             "tok-conv",
	}); err != nil {
		t.Fatal(err)
	}

	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
	e.ConfigureExecution("worker-conv", "host-conv", time.Minute, true)

	profile := domain.SandboxProfile{ID: "conv-native", Name: "Native", Driver: domain.SandboxDriverNative}
	if err := s.PutSandbox(profile); err != nil {
		t.Fatal(err)
	}
	snap := domain.WorkflowDefinition{
		ID:               "wf-conv",
		SandboxProfileID: profile.ID,
		SandboxSnapshot:  &domain.RunnerSandboxSpec{Profile: profile},
		Nodes: []domain.WorkflowNode{{
			ID: "n1", Type: "agent",
		}},
	}

	for _, id := range []string{"conv-a", "conv-b"} {
		ec := domain.TelemetryContext{}
		if id == "conv-a" {
			ec.ResponsibleUserID = 41
		}
		if err := s.PutRun(domain.Run{
			ID:               id,
			Kind:             domain.RunKindWorkspace,
			Status:           "running",
			ExecutionContext: ec,
			WorkflowSnapshot: snap,
			Nodes:            map[string]*domain.NodeRun{},
		}); err != nil {
			t.Fatal(err)
		}
	}

	inResolveA := make(chan struct{})
	releaseA := make(chan struct{})
	var pausedOnce atomic.Bool
	e.ResolveGitCommitIdentity = func(_ context.Context, _ int64, _ domain.GitHTTPCredentialSecret) (string, string) {
		if !pausedOnce.Swap(true) {
			close(inResolveA)
			<-releaseA
		}
		return "Conv Bot", "conv@example.com"
	}

	runA, _ := s.RunState("conv-a")
	runB, _ := s.RunState("conv-b")

	errA := make(chan error, 1)
	go func() {
		_, err := e.acquireConversationEnvironment(context.Background(), runA)
		errA <- err
	}()

	select {
	case <-inResolveA:
	case <-time.After(3 * time.Second):
		close(releaseA)
		t.Fatal("conv-a never reached ResolveGitCommitIdentity")
	}

	doneB := make(chan error, 1)
	go func() {
		_, _ = e.RunWorkspaceFacts("conv-b")
		_, err := e.acquireConversationEnvironment(context.Background(), runB)
		doneB <- err
	}()

	select {
	case err := <-doneB:
		if err != nil {
			close(releaseA)
			<-errA
			t.Fatalf("acquireConversationEnvironment(conv-b) failed: %v", err)
		}
	case <-time.After(3 * time.Second):
		close(releaseA)
		<-errA
		t.Fatal("acquireConversationEnvironment(conv-b) blocked on global runEnvMu while conv-a was acquiring")
	}

	close(releaseA)
	if err := <-errA; err != nil {
		t.Fatalf("acquireConversationEnvironment(conv-a) failed: %v", err)
	}
	_ = e.releaseRunEnvironment("conv-a", true)
	_ = e.releaseRunEnvironment("conv-b", true)
}

func TestPhase4LF006EnvironmentRegistryLifecycle(t *testing.T) {
	e := New(nil, rt.NewManager(t.TempDir()))
	env1 := &runEnvironment{sandbox: stubWorkspaceSandbox{workspace: t.TempDir()}}
	env2 := &runEnvironment{sandbox: stubWorkspaceSandbox{workspace: t.TempDir()}}

	e.putRunEnvironment("run-1", env1)
	e.putRunEnvironment("run-2", env2)
	e.recordWorkspaceFacts("run-1", &domain.RunnerTaskOutputs{Facts: &domain.RunnerWorkspaceFacts{Frontend: true}})
	e.recordWorkspaceFacts("run-2", &domain.RunnerTaskOutputs{Facts: &domain.RunnerWorkspaceFacts{Frontend: true}})

	if !e.hasRunEnvironment("run-1") || e.getRunEnvironment("run-1") != env1 {
		t.Fatal("expected run-1 registered")
	}
	ids := e.activeRunEnvironmentIDs()
	sort.Strings(ids)
	if len(ids) != 2 || ids[0] != "run-1" || ids[1] != "run-2" {
		t.Fatalf("activeRunEnvironmentIDs = %v", ids)
	}

	// Detach semantics (clearFacts=false) must preserve workspaceFacts.
	if got := e.takeRunEnvironment("run-1", false); got != env1 {
		t.Fatalf("takeRunEnvironment(run-1, false) = %v, want env1", got)
	}
	if e.hasRunEnvironment("run-1") {
		t.Fatal("run-1 still present after take")
	}
	if facts, ok := e.RunWorkspaceFacts("run-1"); !ok || !facts.Frontend {
		t.Fatalf("expected run-1 workspaceFacts preserved on detach, got ok=%v facts=%+v", ok, facts)
	}

	// Destroy semantics (clearFacts=true) must clear workspaceFacts.
	if got := e.takeRunEnvironment("run-2", true); got != env2 {
		t.Fatalf("takeRunEnvironment(run-2, true) = %v, want env2", got)
	}
	if _, ok := e.RunWorkspaceFacts("run-2"); ok {
		t.Fatal("expected run-2 workspaceFacts cleared on destroy")
	}
}
