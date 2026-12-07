package runtime

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"agentflow/internal/domain"
)

func TestSandboxDaemonUnixSocketExecStreamingAuthAndCancel(t *testing.T) {
	sockDir, err := os.MkdirTemp("/tmp", "af-sd-*")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
	sockAddr := "unix://" + filepath.Join(sockDir, "sd.sock")

	wsRoot := t.TempDir()
	localMgr := NewManagerWithLimit(wsRoot, 4)
	daemon := NewSandboxDaemon(localMgr, "secret-token")
	ln, closeLn, err := ListenSandboxDaemon(sockAddr)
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

	// 1. Wrong token must fail closed with unauthorized.
	badMgr := NewManager("")
	if err := badMgr.ConfigureDaemon(sockAddr, "wrong-token"); err == nil || !strings.Contains(err.Error(), "unauthorized") {
		t.Fatalf("expected unauthorized error for bad token, got %v", err)
	}

	// 2. Valid token configures daemon manager and resolves root.
	mgr := NewManager("")
	if err := mgr.ConfigureDaemon(sockAddr, "secret-token"); err != nil {
		t.Fatalf("ConfigureDaemon: %v", err)
	}
	if !mgr.UsingDaemon() || mgr.Root() != wsRoot {
		t.Fatalf("UsingDaemon=%v Root=%q, want (true, %q)", mgr.UsingDaemon(), mgr.Root(), wsRoot)
	}

	ctx := context.Background()
	sb, err := mgr.AcquireRunIn(ctx, "run-sd-1", "run-sd-1", domain.SandboxProfile{
		ID:     "local-prof",
		Driver: "local",
	}, SandboxRequirements{}, RunCredentials{}, SandboxResources{})
	if err != nil {
		t.Fatalf("AcquireRunIn: %v", err)
	}

	// 3. Stdin + observeOutput + EventSink telemetry streaming.
	var mu sync.Mutex
	var rawChunks []string
	var telemetryEvents []domain.TelemetryEvent
	out, err := sb.Exec(ctx, CommandSpec{
		Argv:  []string{"sh", "-c", "cat"},
		Stdin: strings.NewReader("hello-daemon-stream\n"),
		observeOutput: func(stream string, data []byte) {
			mu.Lock()
			rawChunks = append(rawChunks, stream+":"+string(data))
			mu.Unlock()
		},
	}, func(ev domain.TelemetryEvent) {
		mu.Lock()
		telemetryEvents = append(telemetryEvents, ev)
		mu.Unlock()
	})
	if err != nil {
		t.Fatalf("Exec cat: %v", err)
	}
	if !strings.Contains(out, "hello-daemon-stream") {
		t.Fatalf("Exec output = %q, want hello-daemon-stream", out)
	}
	mu.Lock()
	joinedRaw := strings.Join(rawChunks, "")
	evCount := len(telemetryEvents)
	mu.Unlock()
	if !strings.Contains(joinedRaw, "stdout:hello-daemon-stream") {
		t.Fatalf("expected streamed stdout frame, got %q", joinedRaw)
	}
	if evCount == 0 {
		t.Fatal("expected streamed telemetry events from daemon Exec")
	}

	// 4. Context cancellation stops long-running subprocess promptly.
	cancelCtx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()
	startCancel := time.Now()
	_, err = sb.Exec(cancelCtx, CommandSpec{
		Argv: []string{"sh", "-c", "sleep 30"},
	}, nil)
	elapsed := time.Since(startCancel)
	if err == nil {
		t.Fatal("expected error from cancelled sleep command")
	}
	if elapsed > 3*time.Second {
		t.Fatalf("cancelled Exec took too long: %s", elapsed)
	}

	// 5. DestroyRun removes workspace and closes daemon session.
	if err := mgr.DestroyRun("run-sd-1"); err != nil {
		t.Fatalf("DestroyRun: %v", err)
	}
	if _, statErr := os.Stat(sb.Workspace()); !os.IsNotExist(statErr) {
		t.Fatalf("expected workspace %s removed after DestroyRun, statErr=%v", sb.Workspace(), statErr)
	}
}
