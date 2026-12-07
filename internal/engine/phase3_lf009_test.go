package engine

import (
	"context"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
)

func TestRunEnvMuNotHeldDuringAcquireAndConcurrentIndependentRuns(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	if err := s.PutUser(domain.User{ID: 31, LoginName: "alice"}); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveGitHTTPCredential(31, "", domain.GitHTTPCredentialSecret{
		GitHTTPCredential: domain.GitHTTPCredential{Name: "GitHub", Platform: domain.GitPlatformGitHub, Host: "github.com"},
		Token:             "tok-gh",
	}); err != nil {
		t.Fatal(err)
	}

	e := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws")))
	e.ConfigureExecution("worker-env", "host-env", time.Minute, true)

	for _, id := range []string{"env-a", "env-b"} {
		ec := domain.TelemetryContext{}
		if id == "env-a" {
			ec.ResponsibleUserID = 31
		}
		if err := s.PutRun(domain.Run{
			ID:               id,
			Status:           "running",
			ExecutionContext: ec,
			Nodes:            map[string]*domain.NodeRun{},
		}); err != nil {
			t.Fatal(err)
		}
		if err := s.TryAcquireRunLease(id, e.instanceID, 1, time.Minute); err != nil {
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
		return "Bot", "bot@example.com"
	}

	profile := domain.SandboxProfile{ID: "native", Driver: domain.SandboxDriverLocal}
	runA, _ := s.RunProgress("env-a")
	runB, _ := s.RunProgress("env-b")

	errA := make(chan error, 1)
	go func() {
		_, _, err := e.acquireRunEnvironment(context.Background(), runA, profile, rt.SandboxRequirements{})
		errA <- err
	}()

	select {
	case <-inResolveA:
	case <-time.After(3 * time.Second):
		close(releaseA)
		t.Fatal("env-a never reached ResolveGitCommitIdentity")
	}

	// Run B must acquire its environment and RunWorkspaceFacts must return without
	// blocking on global runEnvMu while Run A is resolving credentials/acquiring.
	doneB := make(chan error, 1)
	go func() {
		_, _ = e.RunWorkspaceFacts("env-b")
		_, _, err := e.acquireRunEnvironment(context.Background(), runB, profile, rt.SandboxRequirements{})
		doneB <- err
	}()

	select {
	case err := <-doneB:
		if err != nil {
			close(releaseA)
			<-errA
			t.Fatalf("acquireRunEnvironment(env-b) failed: %v", err)
		}
	case <-time.After(3 * time.Second):
		close(releaseA)
		<-errA
		t.Fatal("acquireRunEnvironment(env-b) blocked while env-a was acquiring")
	}

	close(releaseA)
	if err := <-errA; err != nil {
		t.Fatalf("acquireRunEnvironment(env-a) failed: %v", err)
	}
	_ = e.releaseRunEnvironment("env-a", true)
	_ = e.releaseRunEnvironment("env-b", true)
}
