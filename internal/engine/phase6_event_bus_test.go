package engine

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"
)

func TestPhase6LF019MemoryEventBusZeroPollCrossInstancePush(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	const runID = "run-bus-mem"
	if err := s.PutRun(domain.Run{
		ID:     runID,
		Status: "running",
		Nodes:  map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running", Attempt: 1}},
	}); err != nil {
		t.Fatal(err)
	}

	bus := NewMemoryRunEventBus()
	defer bus.Close()

	ctx, cancelBus := context.WithCancel(context.Background())
	defer cancelBus()

	worker := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws-w")))
	worker.ConfigureExecution("instance-worker", "host-w", time.Minute, true)
	worker.ConfigureEventBus(ctx, bus)

	api := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws-a")))
	api.ConfigureExecution("instance-api", "host-a", time.Minute, false)
	api.ConfigureEventBus(ctx, bus)

	ch, cancelSub, err := api.Subscribe(runID)
	if err != nil {
		t.Fatal(err)
	}
	defer cancelSub()
	initial := <-ch

	qc := attachQueryCounter(t, s)
	qc.runsReads.Store(0)
	qc.childReads.Store(0)

	// With a healthy event bus, 1.2s of idle subscription must perform 0 DB poll reads.
	time.Sleep(1200 * time.Millisecond)
	if reads := qc.runsReads.Load(); reads != 0 {
		t.Fatalf("expected 0 idle DB runsReads with healthy RunEventBus, got %d", reads)
	}

	// Cross-instance push from worker -> api must deliver immediately without waiting 500ms.
	start := time.Now()
	worker.updateRun(runID, func(r *domain.Run) {
		r.Nodes["n1"].Activity = "pushed-via-bus"
	})
	select {
	case got := <-ch:
		if got.Revision <= initial.Revision || got.Nodes["n1"] == nil || got.Nodes["n1"].Activity != "pushed-via-bus" {
			t.Fatalf("unexpected pushed run: %+v", got)
		}
		t.Logf("memory_bus_cross_instance_push_latency=%s", time.Since(start))
	case <-time.After(1 * time.Second):
		t.Fatal("timed out waiting for cross-instance event bus push")
	}

	// Simulate bus partition: polling fallback (500ms) must pick up updates written while unhealthy.
	bus.SetHealthy(false)
	cur, _ := s.Run(runID)
	cur.Nodes["n1"].Activity = "fallback-poll-step"
	if err := s.PutRun(cur); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-ch:
		if got.Nodes["n1"] == nil || got.Nodes["n1"].Activity != "fallback-poll-step" {
			t.Fatalf("expected fallback-poll-step, got %+v", got.Nodes["n1"])
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for 500ms fallback poll while bus unhealthy")
	}

	// Recover bus health -> onReconnect catch-up and zero-poll resumed.
	cur, _ = s.Run(runID)
	cur.Nodes["n1"].Activity = "reconnect-catchup"
	if err := s.PutRun(cur); err != nil {
		t.Fatal(err)
	}
	bus.SetHealthy(true)
	select {
	case got := <-ch:
		if got.Nodes["n1"] == nil || got.Nodes["n1"].Activity != "reconnect-catchup" {
			t.Fatalf("expected reconnect-catchup, got %+v", got.Nodes["n1"])
		}
	case <-time.After(1 * time.Second):
		t.Fatal("timed out waiting for onReconnect catch-up")
	}

	qc.runsReads.Store(0)
	time.Sleep(1100 * time.Millisecond)
	if reads := qc.runsReads.Load(); reads != 0 {
		t.Fatalf("expected 0 idle DB runsReads after bus recovery, got %d", reads)
	}
}

type mockRESP2Broker struct {
	ln       net.Listener
	password string
	mu       sync.Mutex
	subs     map[string]map[net.Conn]*bufio.Writer
	conns    map[net.Conn]struct{}
	closed   bool
	pauseSub bool
}

func startMockRESP2Broker(t *testing.T, password string) *mockRESP2Broker {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	b := &mockRESP2Broker{
		ln:       ln,
		password: password,
		subs:     map[string]map[net.Conn]*bufio.Writer{},
		conns:    map[net.Conn]struct{}{},
	}
	go b.acceptLoop()
	t.Cleanup(b.close)
	return b
}

func (b *mockRESP2Broker) addr() string { return b.ln.Addr().String() }

func (b *mockRESP2Broker) close() {
	b.mu.Lock()
	b.closed = true
	for conn := range b.conns {
		_ = conn.Close()
	}
	b.mu.Unlock()
	_ = b.ln.Close()
}

func (b *mockRESP2Broker) setPauseSubscribe(paused bool) {
	b.mu.Lock()
	b.pauseSub = paused
	b.mu.Unlock()
}

func (b *mockRESP2Broker) dropSubscribers() {
	b.mu.Lock()
	var targets []net.Conn
	for _, m := range b.subs {
		for conn := range m {
			targets = append(targets, conn)
		}
	}
	b.mu.Unlock()
	for _, conn := range targets {
		_ = conn.Close()
	}
}

func (b *mockRESP2Broker) acceptLoop() {
	for {
		conn, err := b.ln.Accept()
		if err != nil {
			return
		}
		b.mu.Lock()
		if b.closed {
			b.mu.Unlock()
			_ = conn.Close()
			return
		}
		b.conns[conn] = struct{}{}
		b.mu.Unlock()
		go b.serveConn(conn)
	}
}

func (b *mockRESP2Broker) serveConn(conn net.Conn) {
	defer func() {
		b.mu.Lock()
		delete(b.conns, conn)
		for _, m := range b.subs {
			delete(m, conn)
		}
		b.mu.Unlock()
		_ = conn.Close()
	}()
	br := bufio.NewReader(conn)
	bw := bufio.NewWriter(conn)
	authed := b.password == ""
	for {
		val, err := readRESPValue(br)
		if err != nil {
			return
		}
		arr, ok := val.([]any)
		if !ok || len(arr) == 0 {
			continue
		}
		cmd := strings.ToUpper(fmt.Sprint(arr[0]))
		switch cmd {
		case "AUTH":
			pass := ""
			if len(arr) >= 3 {
				pass = fmt.Sprint(arr[2])
			} else if len(arr) == 2 {
				pass = fmt.Sprint(arr[1])
			}
			if pass != b.password {
				_, _ = bw.WriteString("-ERR invalid password\r\n")
				_ = bw.Flush()
				return
			}
			authed = true
			_, _ = bw.WriteString("+OK\r\n")
			_ = bw.Flush()
		case "SELECT":
			_, _ = bw.WriteString("+OK\r\n")
			_ = bw.Flush()
		case "SUBSCRIBE":
			if !authed || len(arr) < 2 {
				_, _ = bw.WriteString("-NOAUTH Authentication required\r\n")
				_ = bw.Flush()
				return
			}
			chName := fmt.Sprint(arr[1])
			b.mu.Lock()
			if b.pauseSub {
				b.mu.Unlock()
				_, _ = bw.WriteString("-ERR subscribe paused\r\n")
				_ = bw.Flush()
				return
			}
			if b.subs[chName] == nil {
				b.subs[chName] = map[net.Conn]*bufio.Writer{}
			}
			b.subs[chName][conn] = bw
			count := len(b.subs[chName])
			_, _ = fmt.Fprintf(bw, "*3\r\n$9\r\nsubscribe\r\n$%d\r\n%s\r\n:%d\r\n", len(chName), chName, count)
			_ = bw.Flush()
			b.mu.Unlock()
		case "PUBLISH":
			if !authed || len(arr) < 3 {
				_, _ = bw.WriteString("-NOAUTH Authentication required\r\n")
				_ = bw.Flush()
				return
			}
			chName := fmt.Sprint(arr[1])
			msg := fmt.Sprint(arr[2])
			b.mu.Lock()
			delivered := 0
			for subConn, subBW := range b.subs[chName] {
				if _, err := fmt.Fprintf(subBW, "*3\r\n$7\r\nmessage\r\n$%d\r\n%s\r\n$%d\r\n%s\r\n", len(chName), chName, len(msg), msg); err == nil && subBW.Flush() == nil {
					delivered++
				} else {
					_ = subConn.Close()
				}
			}
			b.mu.Unlock()
			_, _ = fmt.Fprintf(bw, ":%d\r\n", delivered)
			_ = bw.Flush()
		default:
			_, _ = bw.WriteString("-ERR unknown command\r\n")
			_ = bw.Flush()
		}
	}
}

func TestPhase6LF019RedisRESP2EventBusAndReconnect(t *testing.T) {
	broker := startMockRESP2Broker(t, "secret")
	redisURL := "redis://:secret@" + broker.addr() + "/0"

	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	const runID = "run-bus-redis"
	if err := s.PutRun(domain.Run{
		ID:     runID,
		Status: "running",
		Nodes:  map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running", Attempt: 1}},
	}); err != nil {
		t.Fatal(err)
	}

	workerBus, err := NewRedisRunEventBus(redisURL, "agentflow:test_updates")
	if err != nil {
		t.Fatal(err)
	}
	defer workerBus.Close()

	apiBus, err := NewRedisRunEventBus(redisURL, "agentflow:test_updates")
	if err != nil {
		t.Fatal(err)
	}
	defer apiBus.Close()

	ctx, cancelBus := context.WithCancel(context.Background())
	defer cancelBus()

	worker := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws-rw")))
	worker.ConfigureExecution("redis-worker", "host-rw", time.Minute, true)
	worker.ConfigureEventBus(ctx, workerBus)

	api := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws-ra")))
	api.ConfigureExecution("redis-api", "host-ra", time.Minute, false)
	api.ConfigureEventBus(ctx, apiBus)

	// Wait until apiBus finishes SUBSCRIBE handshake.
	deadline := time.Now().Add(2 * time.Second)
	for !apiBus.Healthy() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !apiBus.Healthy() {
		t.Fatal("apiBus did not become healthy")
	}

	ch, cancelSub, err := api.Subscribe(runID)
	if err != nil {
		t.Fatal(err)
	}
	defer cancelSub()
	<-ch

	qc := attachQueryCounter(t, s)
	qc.runsReads.Store(0)
	time.Sleep(1100 * time.Millisecond)
	if reads := qc.runsReads.Load(); reads != 0 {
		t.Fatalf("expected 0 idle DB runsReads with RedisRunEventBus, got %d", reads)
	}

	start := time.Now()
	worker.updateRun(runID, func(r *domain.Run) {
		r.Nodes["n1"].Activity = "redis-step-1"
	})
	select {
	case got := <-ch:
		if got.Nodes["n1"] == nil || got.Nodes["n1"].Activity != "redis-step-1" {
			t.Fatalf("unexpected update after Redis push: %+v", got.Nodes["n1"])
		}
		t.Logf("redis_resp2_cross_instance_push_latency=%s", time.Since(start))
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for Redis RESP2 SSE push")
	}

	// Pause new subscriptions, drop active subscriber TCP sockets, write a DB update
	// while disconnected, then unpause to verify auto-reconnect + onReconnect catch-up.
	broker.setPauseSubscribe(true)
	broker.dropSubscribers()
	deadline = time.Now().Add(2 * time.Second)
	for apiBus.Healthy() && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	cur, _ := s.Run(runID)
	cur.Nodes["n1"].Activity = "redis-after-drop"
	if err := s.PutRun(cur); err != nil {
		t.Fatal(err)
	}
	broker.setPauseSubscribe(false)
	select {
	case got := <-ch:
		if got.Nodes["n1"] == nil || got.Nodes["n1"].Activity != "redis-after-drop" {
			t.Fatalf("expected redis-after-drop, got %+v", got.Nodes["n1"])
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for reconnect catch-up")
	}

	// Ensure apiBus re-subscribed cleanly and delivers subsequent live publishes.
	deadline = time.Now().Add(2 * time.Second)
	for !apiBus.Healthy() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !apiBus.Healthy() {
		t.Fatal("apiBus did not recover healthy state after socket drop")
	}
	worker.updateRun(runID, func(r *domain.Run) {
		r.Nodes["n1"].Activity = "redis-step-2"
	})
	select {
	case got := <-ch:
		if got.Nodes["n1"] == nil || got.Nodes["n1"].Activity != "redis-step-2" {
			t.Fatalf("unexpected update after Redis reconnect: %+v", got.Nodes["n1"])
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for Redis RESP2 SSE push after reconnect")
	}
}

func TestPhase7LF022RedisPublishNeverBlocksUpdateRunOnStalledBroker(t *testing.T) {
	// Blackhole TCP server accepts connections and never responds.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var conns []net.Conn
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			mu.Lock()
			conns = append(conns, c)
			mu.Unlock()
		}
	}()
	t.Cleanup(func() {
		_ = ln.Close()
		mu.Lock()
		for _, c := range conns {
			_ = c.Close()
		}
		mu.Unlock()
	})

	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	const runID = "run-stalled-redis"
	if err := s.PutRun(domain.Run{
		ID:     runID,
		Status: "running",
		Nodes:  map[string]*domain.NodeRun{"n1": {NodeID: "n1", Status: "running", Attempt: 1}},
	}); err != nil {
		t.Fatal(err)
	}

	bus, err := NewRedisRunEventBus("redis://"+ln.Addr().String(), "")
	if err != nil {
		t.Fatal(err)
	}
	defer bus.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	worker := New(s, rt.NewManager(filepath.Join(t.TempDir(), "ws-stalled")))
	worker.ConfigureExecution("stalled-worker", "host-stalled", time.Minute, true)
	worker.ConfigureEventBus(ctx, bus)

	start := time.Now()
	for i := 0; i < 20; i++ {
		worker.updateRun(runID, func(r *domain.Run) {
			r.ToolCalls++
		})
	}
	elapsed := time.Since(start)
	if elapsed >= 750*time.Millisecond {
		t.Fatalf("20 updateRun commits blocked on stalled Redis broker: elapsed=%s (want < 750ms)", elapsed)
	}
	t.Logf("20_updates_against_stalled_redis_elapsed=%s", elapsed)
}
