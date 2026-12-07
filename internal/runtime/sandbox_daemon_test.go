package runtime

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/gitwork"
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

func TestSandboxDaemonTCPRequiresTokenAndUnixAllowsLocalSocket(t *testing.T) {
	if err := ValidateSandboxDaemonListen("127.0.0.1:18090", ""); err == nil {
		t.Fatal("expected error for TCP listener without bearer token")
	}
	if err := ValidateSandboxDaemonListen("http://127.0.0.1:18090", "   "); err == nil {
		t.Fatal("expected error for HTTP TCP listener with blank token")
	}
	if err := ValidateSandboxDaemonListen("127.0.0.1:18090", "tok-123"); err != nil {
		t.Fatalf("unexpected error for TCP listener with token: %v", err)
	}
	if err := ValidateSandboxDaemonListen("unix:///tmp/sd.sock", ""); err != nil {
		t.Fatalf("unexpected error for unix socket without token: %v", err)
	}
}

func TestSandboxDaemonStreamingBidirectionalStdinAndRuntimeHelpers(t *testing.T) {
	sockDir, err := os.MkdirTemp("/tmp", "af-sd-*")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
	sockAddr := "unix://" + filepath.Join(sockDir, "sd-bidir.sock")

	wsRoot := t.TempDir()
	localMgr := NewManagerWithLimit(wsRoot, 4)
	daemon := NewSandboxDaemon(localMgr, "tok-bidir")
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

	mgr := NewManager("")
	if err := mgr.ConfigureDaemon(sockAddr, "tok-bidir"); err != nil {
		t.Fatalf("ConfigureDaemon: %v", err)
	}

	ctx := context.Background()
	sb, err := mgr.AcquireRunIn(ctx, "run-sd-bidir", "run-sd-bidir", domain.SandboxProfile{
		ID:     "native-prof",
		Name:   "Native",
		Driver: domain.SandboxDriverNative,
	}, SandboxRequirements{}, RunCredentials{}, SandboxResources{})
	if err != nil {
		t.Fatalf("AcquireRunIn: %v", err)
	}
	defer func() { _ = mgr.DestroyRun("run-sd-bidir") }()

	// 1. Live bidirectional Stdin streaming via io.Pipe (must receive ack1 BEFORE stdinW closes).
	stdinR, stdinW := io.Pipe()
	ack1Ch := make(chan struct{})
	var ackOnce sync.Once
	var mu sync.Mutex
	var rawOut strings.Builder
	type execRes struct {
		out string
		err error
	}
	resCh := make(chan execRes, 1)
	go func() {
		out, execErr := sb.Exec(ctx, CommandSpec{
			Argv:  []string{"sh", "-c", `IFS= read -r a; printf 'ack1:%s\n' "$a"; IFS= read -r b; printf 'ack2:%s\n' "$b"`},
			Stdin: stdinR,
			observeOutput: func(_ string, data []byte) {
				mu.Lock()
				rawOut.Write(data)
				hasAck1 := strings.Contains(rawOut.String(), "ack1:hello")
				mu.Unlock()
				if hasAck1 {
					ackOnce.Do(func() { close(ack1Ch) })
				}
			},
		}, nil)
		resCh <- execRes{out: out, err: execErr}
	}()

	if _, err := io.WriteString(stdinW, "hello\n"); err != nil {
		t.Fatalf("write hello: %v", err)
	}
	select {
	case <-ack1Ch:
	case <-time.After(4 * time.Second):
		_ = stdinW.Close()
		t.Fatal("timed out waiting for streamed ack1 before closing stdin")
	}
	if _, err := io.WriteString(stdinW, "world\n"); err != nil {
		t.Fatalf("write world: %v", err)
	}
	_ = stdinW.Close()

	res := <-resCh
	if res.err != nil {
		t.Fatalf("bidirectional Exec error: %v (out=%q)", res.err, res.out)
	}
	if !strings.Contains(res.out, "ack1:hello") || !strings.Contains(res.out, "ack2:world") {
		t.Fatalf("unexpected bidirectional output = %q", res.out)
	}

	// 2. WithSandboxGit delegates git commands across SandboxDaemon.
	gitCtx := WithSandboxGit(ctx, sb, RunCredentials{})
	if _, err := gitwork.RunWorkspaceCommand(gitCtx, sb.Workspace(), gitwork.WorkspaceCommand{
		Args: []string{"init"},
	}); err != nil {
		t.Fatalf("WithSandboxGit init: %v", err)
	}
	if statusOut, err := gitwork.RunWorkspaceCommand(gitCtx, sb.Workspace(), gitwork.WorkspaceCommand{
		Args:       []string{"status", "--porcelain"},
		StdoutOnly: true,
	}); err != nil || strings.TrimSpace(statusOut) != "" {
		t.Fatalf("WithSandboxGit status = (%q, %v)", statusOut, err)
	}

	// 3. ConfigureConversationSandbox succeeds over daemon RPC.
	convRoot := filepath.Join(t.TempDir(), "conv")
	if err := ConfigureConversationSandbox(ctx, sb, convRoot); err != nil {
		t.Fatalf("ConfigureConversationSandbox: %v", err)
	}

	// 4. TerminalPool returns a clear error when given a daemonSandbox.
	var pool TerminalPool
	if _, err := pool.HandleSandbox(ctx, sb, "scope-1", domain.WorkspaceTerminalRequest{Operation: "open"}, nil); err == nil || !strings.Contains(err.Error(), "in-process sandbox mode") {
		t.Fatalf("expected clear in-process terminal error, got %v", err)
	}
}
