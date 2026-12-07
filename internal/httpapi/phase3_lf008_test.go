package httpapi

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"

	"github.com/gin-gonic/gin"
)

type syncRecorder struct {
	*httptest.ResponseRecorder
	mu sync.Mutex
}

func (r *syncRecorder) Write(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.ResponseRecorder.Write(p)
}

func (r *syncRecorder) BodyString() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.ResponseRecorder.Body.String()
}

type sseStreamFrame struct {
	Run            domain.Run        `json:"run"`
	EventDelta     []domain.RunEvent `json:"eventDelta"`
	EventSequence  *int64            `json:"eventSequence"`
}

func parseSSEFrames(t *testing.T, body string) []sseStreamFrame {
	t.Helper()
	var out []sseStreamFrame
	for _, block := range strings.Split(body, "\n\n") {
		for _, line := range strings.Split(block, "\n") {
			if strings.HasPrefix(line, "data: ") {
				var frame sseStreamFrame
				if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &frame); err != nil {
					t.Fatalf("unmarshal SSE frame %q: %v", line, err)
				}
				out = append(out, frame)
			}
		}
	}
	return out
}

func TestStreamRunReplaysApprovalAndCompletionEventsOnLastEventIDReconnect(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	now := time.Now().UTC()
	run := domain.Run{
		ID:     "sse-reconnect",
		Status: "succeeded",
		Nodes:  map[string]*domain.NodeRun{"gate": {NodeID: "gate", Status: "succeeded", Attempt: 1}},
		Events: []domain.RunEvent{
			{ID: "ev-0", RunID: "sse-reconnect", NodeID: "gate", Type: "gate.waiting", Message: "waiting", Timestamp: now},
			{ID: "ev-1", RunID: "sse-reconnect", NodeID: "gate", Type: "gate.approved", Message: "approved", Timestamp: now.Add(time.Millisecond)},
			{ID: "ev-2", RunID: "sse-reconnect", Type: "run.succeeded", Message: "done", Timestamp: now.Add(2 * time.Millisecond)},
		},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}

	e := engine.New(s, runtime.NewManager(filepath.Join(t.TempDir(), "ws")))
	srv := &Server{deps: &deps{repo: s, engine: e}}
	srv.stream = &streamHandlers{deps: srv.deps}
	g := gin.New()
	g.GET("/api/runs/:id/stream", srv.stream.streamRun)

	// Reconnect with Last-Event-ID header must replay durable events.
	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest("GET", "/api/runs/sse-reconnect/stream", nil).WithContext(ctx)
	req.Header.Set("Last-Event-ID", "1")
	rec := &syncRecorder{ResponseRecorder: httptest.NewRecorder()}
	done := make(chan struct{})
	go func() {
		g.ServeHTTP(rec, req)
		close(done)
	}()
	deadline := time.Now().Add(2 * time.Second)
	for len(parseSSEFrames(t, rec.BodyString())) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	<-done

	frames := parseSSEFrames(t, rec.BodyString())
	if len(frames) == 0 || len(frames[0].EventDelta) != 3 {
		t.Fatalf("expected 3 replayed durable events, got %+v", frames)
	}
	if frames[0].EventDelta[0].Type != "gate.waiting" || frames[0].EventDelta[1].Type != "gate.approved" || frames[0].EventDelta[2].Type != "run.succeeded" {
		t.Fatalf("unexpected event order: %+v", frames[0].EventDelta)
	}
	if frames[0].EventSequence == nil || *frames[0].EventSequence != 2 {
		t.Fatalf("expected eventSequence=2, got %v", frames[0].EventSequence)
	}

	// Explicit ?eventsAfter=0 replays strictly seq > 0.
	ctx2, cancel2 := context.WithCancel(context.Background())
	req2 := httptest.NewRequest("GET", "/api/runs/sse-reconnect/stream?eventsAfter=0", nil).WithContext(ctx2)
	rec2 := &syncRecorder{ResponseRecorder: httptest.NewRecorder()}
	done2 := make(chan struct{})
	go func() {
		g.ServeHTTP(rec2, req2)
		close(done2)
	}()
	deadline2 := time.Now().Add(2 * time.Second)
	for len(parseSSEFrames(t, rec2.BodyString())) == 0 && time.Now().Before(deadline2) {
		time.Sleep(10 * time.Millisecond)
	}
	cancel2()
	<-done2

	frames2 := parseSSEFrames(t, rec2.BodyString())
	if len(frames2) == 0 || len(frames2[0].EventDelta) != 2 || frames2[0].EventDelta[0].Type != "gate.approved" {
		t.Fatalf("expected [gate.approved, run.succeeded] after seq 0, got %+v", frames2)
	}
}

func TestStreamRunDeliversCoalescedIntermediateEventsLive(t *testing.T) {
	t.Parallel()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	now := time.Now().UTC()
	if err := s.PutRun(domain.Run{
		ID:     "sse-coalesce",
		Status: "running",
		Nodes:  map[string]*domain.NodeRun{"gate": {NodeID: "gate", Status: "running", Attempt: 1}},
		Events: []domain.RunEvent{{ID: "ev-0", RunID: "sse-coalesce", Type: "run.started", Message: "started", Timestamp: now}},
	}); err != nil {
		t.Fatal(err)
	}

	e := engine.New(s, runtime.NewManager(filepath.Join(t.TempDir(), "ws")))
	srv := &Server{deps: &deps{repo: s, engine: e}}
	srv.stream = &streamHandlers{deps: srv.deps}
	g := gin.New()
	g.GET("/api/runs/:id/stream", srv.stream.streamRun)

	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest("GET", "/api/runs/sse-coalesce/stream", nil).WithContext(ctx)
	rec := &syncRecorder{ResponseRecorder: httptest.NewRecorder()}
	done := make(chan struct{})
	go func() {
		g.ServeHTTP(rec, req)
		close(done)
	}()
	deadline := time.Now().Add(2 * time.Second)
	for len(parseSSEFrames(t, rec.BodyString())) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}

	// Simulate rapid transitions that coalesce into one polled snapshot.
	cur, _ := s.RunState("sse-coalesce")
	cur.Events = append(cur.Events,
		domain.RunEvent{ID: "ev-1", RunID: "sse-coalesce", NodeID: "gate", Type: "gate.waiting", Message: "waiting", Timestamp: now.Add(time.Millisecond)},
		domain.RunEvent{ID: "ev-2", RunID: "sse-coalesce", NodeID: "gate", Type: "gate.approved", Message: "approved", Timestamp: now.Add(2 * time.Millisecond)},
	)
	cur.Status = "succeeded"
	if err := s.PutRun(cur); err != nil {
		t.Fatal(err)
	}

	deadline = time.Now().Add(2 * time.Second)
	for len(parseSSEFrames(t, rec.BodyString())) < 2 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	cancel()
	<-done

	frames := parseSSEFrames(t, rec.BodyString())
	if len(frames) < 2 {
		t.Fatalf("expected live update frame, got %d frames", len(frames))
	}
	liveFrame := frames[len(frames)-1]
	if len(liveFrame.EventDelta) != 2 || liveFrame.EventDelta[0].Type != "gate.waiting" || liveFrame.EventDelta[1].Type != "gate.approved" {
		t.Fatalf("expected both coalesced intermediate transitions in eventDelta, got %+v", liveFrame.EventDelta)
	}
}
