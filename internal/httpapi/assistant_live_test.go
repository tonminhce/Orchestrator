package httpapi

import (
	"agentflow/internal/domain"
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestPersistedAssistantSSEPublishesWorkspaceChangesWithoutThoughts(t *testing.T) {
	response := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(response)
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	g := domain.AssistantGeneration{ID: "persisted-switch", Status: "running", RuntimeMode: domain.AssistantModeWorkspace, WorkspaceRunID: "prior-workspace"}
	calls := 0
	streamPersistedAssistantGeneration(c, g, func() (domain.AssistantGeneration, bool) {
		calls++
		next := g
		switch calls {
		case 1:
			next.WorkspaceRunID = "next-workspace"
		default:
			next.Status = "completed"
		}
		return next, true
	})
	if body := response.Body.String(); !strings.Contains(body, `"workspaceRunId":"next-workspace"`) {
		t.Fatalf("workspace switch missing from SSE: %s", body)
	}
}

func TestAssistantSSERecoversEvictedTokensAndDisconnectKeepsModelRunning(t *testing.T) {
	h, user := workbenchFixture(t)
	ready, next, finish, nextSent := make(chan struct{}), make(chan struct{}), make(chan struct{}), make(chan struct{})
	h.generate = func(ctx context.Context, _ string, _ domain.User) (string, error) {
		sink := ctx.Value(assistantGenerationSinkKey{}).(func(string, any))
		for i := 0; i < 700; i++ {
			sink("thought", assistantStreamEvent{Kind: "answer", Text: "a"})
		}
		close(ready)
		select {
		case <-next:
		case <-ctx.Done():
			return "", ctx.Err()
		}
		sink("thought", assistantStreamEvent{Kind: "answer", Text: "b"})
		close(nextSent)
		select {
		case <-finish:
		case <-ctx.Done():
			return "", ctx.Err()
		}
		return strings.Repeat("a", 700) + "b", nil
	}
	c, rec := workbenchContext(user, "POST", "/api/assistant/generations", bytes.NewBufferString(`{"sessionId":"sse-recovery","projectId":"workbench","messages":[{"role":"user","content":"Write a paragraph"}]}`))
	h.startGeneration(c)
	if rec.Code != 202 {
		t.Fatal(rec.Body.String())
	}
	select {
	case <-ready:
	case <-time.After(3 * time.Second):
		t.Fatal("model did not start")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, _ := gin.CreateTestContext(w)
		c.Request = r.WithContext(context.WithValue(r.Context(), requestUserContextKey{}, domainUserToAuth(user)))
		c.Params = gin.Params{{Key: "id", Value: "sse-recovery"}}
		h.generation(c)
	}))
	defer server.Close()
	client := server.Client()
	client.Timeout = 3 * time.Second
	response, err := client.Get(server.URL + "?stream=1")
	if err != nil {
		t.Fatal(err)
	}
	scanner := bufio.NewScanner(response.Body)
	scanner.Buffer(make([]byte, 4096), 2<<20)
	read := func() domain.AssistantGeneration {
		t.Helper()
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(line, "data: ") {
				var g domain.AssistantGeneration
				if err := json.Unmarshal([]byte(line[6:]), &g); err != nil {
					t.Fatal(err)
				}
				return g
			}
		}
		t.Fatal("missing SSE frame", scanner.Err())
		return domain.AssistantGeneration{}
	}
	first := read()
	if first.Stream == nil || first.Stream.Sequence < 700 || first.Stream.Answer != strings.Repeat("a", 700) || len(first.Events) != 0 {
		t.Fatal("reconnect lost prefix", first.Stream)
	}
	close(next)
	<-nextSent
	update := read()
	if update.Status != "running" || len(update.Events) != 1 || update.Events[0].Sequence != first.Stream.Sequence+1 {
		t.Fatalf("token was not delivered immediately: %+v", update)
	}
	response.Body.Close()
	close(finish)
	deadline := time.Now().Add(3 * time.Second)
	for {
		g, _ := h.repo.AssistantGeneration(user.ID, "sse-recovery")
		if g.Status == "completed" {
			if g.Stream == nil || g.Stream.Sequence != first.Stream.Sequence+1 || g.Stream.Answer != strings.Repeat("a", 700)+"b" {
				t.Fatal("persisted snapshot lost output")
			}
			break
		}
		if g.Status != "running" || time.Now().After(deadline) {
			t.Fatal("browser disconnect stopped model", g.Status, g.Error)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestAssistantProgressReplyContinuesAndHasBoundedFailure(t *testing.T) {
	for _, stuck := range []bool{false, true} {
		t.Run(map[bool]string{false: "continues", true: "bounded"}[stuck], func(t *testing.T) {
			h, user := workbenchFixture(t)
			calls := 0
			h.generate = func(_ context.Context, _ string, _ domain.User) (string, error) {
				calls++
				if stuck || calls == 1 {
					return "Let me first check the LOOPs in the project.", nil
				}
				return "The project already has a backend development LOOP with four nodes.", nil
			}
			c, rec := workbenchContext(user, "POST", "/api/assistant/chat", bytes.NewBufferString(`{"sessionId":"progress-check","projectId":"workbench","messages":[{"role":"user","content":"Check existing LOOPs and report the result"}]}`))
			h.chat(c)
			if stuck {
				if rec.Code != 502 || calls != 3 {
					t.Fatalf("unbounded/false completion: calls=%d %s", calls, rec.Body.String())
				}
			} else if rec.Code != 200 || calls != 2 || !strings.Contains(rec.Body.String(), "four nodes") {
				t.Fatal(calls, rec.Body.String())
			}
		})
	}
	for _, input := range []string{`{"message":"Line 1\nLine 2\u4f`, `{"drafts":[],"message":"Hello\\`, `{"message":"Hello"}`} {
		got := assistantDraftMessagePrefix(input)
		if strings.Contains(got, `\u4f`) {
			t.Fatal("partial JSON escape leaked", got)
		}
	}
	if _, err := decodeAssistantCLIResult("max turns reached", true, nil, nil); err == nil {
		t.Fatal("max turns became a successful answer")
	}
	if assistantProgressOnly("I'll first", []assistantMessage{{Role: "user", Content: "Repeat exactly: I'll first"}}) {
		t.Fatal("literal response retried")
	}
}

func TestPersistedGenerationStreamPublishesCancelWithoutNewTokens(t *testing.T) {
	var cancelled, finished atomic.Bool
	g := domain.AssistantGeneration{ID: "remote-cancel-only", Status: "running"}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, _ := gin.CreateTestContext(w)
		c.Request = r
		serveAssistantGenerationStream(c, g, func() (domain.AssistantGeneration, bool) {
			current := g
			current.CancelRequested = cancelled.Load()
			if finished.Load() {
				current.Status = "cancelled"
			}
			return current, true
		})
	}))
	defer server.Close()
	client := server.Client()
	client.Timeout = 3 * time.Second
	response, err := client.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	scanner := bufio.NewScanner(response.Body)
	read := func() domain.AssistantGeneration {
		t.Helper()
		for scanner.Scan() {
			if strings.HasPrefix(scanner.Text(), "data: ") {
				var current domain.AssistantGeneration
				if err := json.Unmarshal([]byte(strings.TrimPrefix(scanner.Text(), "data: ")), &current); err != nil {
					t.Fatal(err)
				}
				return current
			}
		}
		t.Fatal("missing state-only SSE update", scanner.Err())
		return domain.AssistantGeneration{}
	}
	if read().CancelRequested {
		t.Fatal("initial state unexpectedly stopping")
	}
	cancelled.Store(true)
	if current := read(); !current.CancelRequested || current.Status != "running" {
		t.Fatalf("missing stopping state: %+v", current)
	}
	finished.Store(true)
	if read().Status != "cancelled" {
		t.Fatal("missing actual stopped state")
	}
}
