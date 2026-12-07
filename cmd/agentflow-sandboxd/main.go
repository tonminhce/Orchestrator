package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"agentflow/internal/runtime"
)

func main() {
	listenAddr := flag.String("listen", strings.TrimSpace(os.Getenv("AGENTFLOW_SANDBOX_DAEMON_ADDR")), "listen address (unix:///path/to/sock or host:port)")
	workspaces := flag.String("workspaces", strings.TrimSpace(os.Getenv("AGENTFLOW_WORKSPACES")), "sandbox workspace root")
	concurrency := flag.Int("concurrency", 8, "maximum concurrent sandbox executions")
	token := flag.String("token", strings.TrimSpace(os.Getenv("AGENTFLOW_SANDBOX_DAEMON_TOKEN")), "optional bearer authentication token")
	dbCacheKey := flag.String("db-cache-key", strings.TrimSpace(os.Getenv("AGENTFLOW_SANDBOX_DB_CACHE_KEY")), "optional Docker image cache namespace key")
	flag.Parse()

	addr := strings.TrimSpace(*listenAddr)
	if addr == "" {
		addr = "unix:///tmp/agentflow-sandboxd.sock"
	}
	if err := runtime.ValidateSandboxDaemonListen(addr, *token); err != nil {
		log.Fatalf("invalid sandbox daemon configuration: %v", err)
	}
	root := strings.TrimSpace(*workspaces)
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil || strings.TrimSpace(home) == "" {
			log.Fatalf("resolve default sandbox workspace root: %v", err)
		}
		root = filepath.Join(home, ".agentflow", "workspace")
	}

	mgr := runtime.NewManagerWithLimit(root, *concurrency)
	if strings.TrimSpace(*dbCacheKey) != "" {
		mgr.ConfigureDockerImageCache(strings.TrimSpace(*dbCacheKey))
	}
	daemon := runtime.NewSandboxDaemon(mgr, *token)
	ln, closeLn, err := runtime.ListenSandboxDaemon(addr)
	if err != nil {
		log.Fatalf("listen sandbox daemon %s: %v", addr, err)
	}
	defer closeLn()

	srv := &http.Server{
		Handler:           daemon.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("agentflow-sandboxd listening on %s (workspaces=%s concurrency=%d)", addr, root, *concurrency)

	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
		received := <-sig
		log.Printf("agentflow-sandboxd shutting down on %s", received)
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
		_ = daemon.Close()
	}()

	if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
		_ = daemon.Close()
		log.Fatal(fmt.Sprintf("sandbox daemon serve: %v", err))
	}
}
