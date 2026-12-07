package engine

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
)

func TestPhase6LF021WorkerRollingRestartReattachesActiveSandboxDaemon(t *testing.T) {
	sockDir, err := os.MkdirTemp("/tmp", "af-sd-*")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
	sockAddr := "unix://" + filepath.Join(sockDir, "engine-sd.sock")

	wsRoot := t.TempDir()
	daemonMgr := rt.NewManagerWithLimit(wsRoot, 4)
	daemon := rt.NewSandboxDaemon(daemonMgr, "tok-lf021")
	ln, closeLn, err := rt.ListenSandboxDaemon(sockAddr)
	if err != nil {
		t.Fatal(err)
	}
	defer closeLn()

	srv := &http.Server{Handler: daemon.Handler(), ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = srv.Serve(ln) }()
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
		_ = daemon.Close()
	})

	store, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	if _, err := store.UpdateUserCredentials(1, repo.UserCredentialUpdate{
		CodeBuddyAPIKey: "cb-key-v1",
	}); err != nil {
		t.Fatal(err)
	}
	profile := domain.SandboxProfile{ID: "prof-native-21", Name: "Native 21", Driver: domain.SandboxDriverNative}
	if err := store.PutSandbox(profile); err != nil {
		t.Fatal(err)
	}

	const runID = "run-sd-21"
	leaseUntil := time.Now().UTC().Add(10 * time.Minute)
	run := domain.Run{
		ID:               runID,
		Status:           "running",
		OwnerInstanceID:  "worker-1",
		Generation:       1,
		LeaseUntil:       leaseUntil,
		WorkflowSnapshot: domain.WorkflowDefinition{ID: "wf-21", SandboxProfileID: profile.ID},
		ExecutionContext: domain.TelemetryContext{ResponsibleUserID: 1},
		Nodes:            map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running", Attempt: 1}},
	}
	if err := store.PutRun(run); err != nil {
		t.Fatal(err)
	}

	// Worker 1 acquires environment via sandbox daemon and writes a marker file.
	mgr1 := rt.NewManager("")
	if err := mgr1.ConfigureDaemon(sockAddr, "tok-lf021"); err != nil {
		t.Fatal(err)
	}
	engine1 := New(store, mgr1)
	engine1.ConfigureExecution("worker-1", "shared-host", time.Minute, true)
	if !engine1.UsingSandboxDaemon() {
		t.Fatal("expected engine1.UsingSandboxDaemon() == true")
	}

	ctx := context.Background()
	env1, _, err := engine1.acquireRunEnvironment(ctx, run, profile, rt.SandboxRequirements{})
	if err != nil {
		t.Fatalf("worker-1 acquireRunEnvironment: %v", err)
	}
	if env1.credentialSnapshot().CodeBuddy.APIKey != "cb-key-v1" {
		t.Fatalf("worker-1 key = %q, want cb-key-v1", env1.credentialSnapshot().CodeBuddy.APIKey)
	}
	if _, err := env1.Exec(ctx, rt.CommandSpec{
		Argv: []string{"sh", "-c", "printf 'preserved-across-restart' > marker.txt"},
	}, nil); err != nil {
		t.Fatalf("worker-1 Exec write marker: %v", err)
	}

	// Rolling restart of Worker 1: DetachAllEnvironments parks daemon sessions without destroying them.
	engine1.DetachAllEnvironments()
	if ids := engine1.activeRunEnvironmentIDs(); len(ids) != 0 {
		t.Fatalf("expected 0 local active environments after DetachAllEnvironments, got %v", ids)
	}
	if _, statErr := os.Stat(filepath.Join(env1.Workspace(), "marker.txt")); statErr != nil {
		t.Fatalf("expected marker.txt preserved on daemon after worker-1 detach: %v", statErr)
	}

	// Update user credentials and transfer run lease to Worker 2.
	if _, err := store.UpdateUserCredentials(1, repo.UserCredentialUpdate{CodeBuddyAPIKey: "cb-key-v2"}); err != nil {
		t.Fatal(err)
	}
	if err := store.DB.Table("runs").Where("id = ?", runID).Update("lease_until", time.Now().UTC().Add(-time.Second)).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.TryAcquireRunLease(runID, "worker-2", 1, 10*time.Minute); err != nil {
		t.Fatalf("TryAcquireRunLease worker-2: %v", err)
	}
	stored, _ := store.Run(runID)

	// Worker 2 connects to the same SandboxDaemon, reattaches the warm session, and sees updated credentials + marker.
	mgr2 := rt.NewManager("")
	if err := mgr2.ConfigureDaemon(sockAddr, "tok-lf021"); err != nil {
		t.Fatal(err)
	}
	engine2 := New(store, mgr2)
	engine2.ConfigureExecution("worker-2", "shared-host", time.Minute, true)

	env2, _, err := engine2.acquireRunEnvironment(ctx, stored, profile, rt.SandboxRequirements{})
	if err != nil {
		t.Fatalf("worker-2 acquireRunEnvironment: %v", err)
	}
	if env2.credentialSnapshot().CodeBuddy.APIKey != "cb-key-v2" {
		t.Fatalf("worker-2 refreshed key = %q, want cb-key-v2", env2.credentialSnapshot().CodeBuddy.APIKey)
	}
	out, err := env2.Exec(ctx, rt.CommandSpec{
		Argv: []string{"cat", "marker.txt"},
	}, nil)
	if err != nil {
		t.Fatalf("worker-2 Exec read marker: %v", err)
	}
	if !strings.Contains(out, "preserved-across-restart") {
		t.Fatalf("worker-2 marker output = %q, want preserved-across-restart", out)
	}

	// Full destroy releases session and deletes workspace.
	if err := engine2.releaseRunEnvironment(runID, true); err != nil {
		t.Fatalf("releaseRunEnvironment destroy: %v", err)
	}
	if _, statErr := os.Stat(env2.Workspace()); !os.IsNotExist(statErr) {
		t.Fatalf("expected workspace removed after releaseRunEnvironment(destroy=true), got %v", statErr)
	}
}
