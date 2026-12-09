package httpapi

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"agentflow/internal/tracker"
)

func TestRoomDispatchesGenericTemplate(t *testing.T) {
	t.Setenv("AGENTFLOW_SESSION_SECRET", "room-test-session-secret")
	root := t.TempDir()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if err := s.PutGenericTemplate(repo.GenericTemplate{Workflow: domain.WorkflowDefinition{
		ID: "room-generic", Name: "General Confirmation", Version: 1, Status: "published", Generic: true,
		SandboxProfileID: "test-native",
		Nodes:            []domain.WorkflowNode{{ID: "approval", Name: "Manual Confirmation", Type: "approval", MaxAttempts: 1}},
	}}); err != nil {
		t.Fatal(err)
	}
	e := engine.New(s, runtime.NewManager(filepath.Join(root, "workspaces")))
	h := New(s, e, tracker.NewService(), "", "")
	owner, _ := s.User(1)
	room := requestJSONAuthed[domain.ChatRoomView](t, h, owner, http.MethodPost, "/api/rooms", map[string]any{
		"projectId": "platform", "name": "Generic Template Room",
	}, http.StatusCreated)

	got := requestJSONAuthed[roomIssueResult](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/issues", map[string]any{
		"title": "Run with generic template", "workflowId": "room-generic",
	}, http.StatusCreated)
	if got.Issue.WorkflowID != "room-generic" || got.Message.WorkflowID != "room-generic" {
		t.Fatalf("generic template should be accepted as the dispatch target: %+v", got)
	}
	if got.DispatchError != "" || got.Message.RunID == "" {
		t.Fatalf("generic dispatch without a repository should start: %+v", got)
	}
	_ = e.Cancel(got.Message.RunID)
}

func TestRoomCreatesIssueAndDispatchesSOP(t *testing.T) {
	t.Setenv("AGENTFLOW_SESSION_SECRET", "room-test-session-secret")
	root := t.TempDir()
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if err := s.PutWorkflow(domain.WorkflowDefinition{
		ID: "room-sop", Name: "Chat Delivery", Version: 1, ProjectID: "platform", Status: "published",
		SandboxProfileID: "test-native",
		Nodes:            []domain.WorkflowNode{{ID: "approval", Name: "Manual Confirmation", Type: "approval", MaxAttempts: 1}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutWorkflow(domain.WorkflowDefinition{
		ID: "room-sop-2", Name: "Chat Review", Version: 1, ProjectID: "platform", Status: "published",
		SandboxProfileID: "test-native",
		Nodes:            []domain.WorkflowNode{{ID: "review", Name: "Manual Review", Type: "approval", MaxAttempts: 1}},
	}); err != nil {
		t.Fatal(err)
	}
	e := engine.New(s, runtime.NewManager(filepath.Join(root, "workspaces")))
	h := New(s, e, tracker.NewService(), "", "")
	owner, _ := s.User(1)

	room := requestJSONAuthed[domain.ChatRoomView](t, h, owner, http.MethodPost, "/api/rooms", map[string]any{
		"projectId": "platform", "name": "Experience Space",
	}, http.StatusCreated)
	if room.ID == "" || room.ProjectID != "platform" || room.Name != "Experience Space" || len(room.Members) == 0 {
		t.Fatalf("unexpected room: %+v", room)
	}

	msg := requestJSONAuthed[domain.ChatMessage](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/messages", map[string]any{
		"body": "This requirement needs to be scheduled today",
	}, http.StatusCreated)
	if msg.Kind != "text" || msg.Author == "" || msg.Body == "" || msg.CreatedAt.IsZero() {
		t.Fatalf("unexpected message: %+v", msg)
	}

	renamed := requestJSONAuthed[domain.ChatRoomView](t, h, owner, http.MethodPatch, "/api/rooms/"+room.ID, map[string]any{
		"name": "On-call Room",
	}, http.StatusOK)
	if renamed.Name != "On-call Room" || renamed.ID != room.ID {
		t.Fatalf("rename: %+v", renamed)
	}
	requestJSONAuthed[map[string]any](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/issues", map[string]any{
		"title": "Assign to reviewer role", "description": "Review the proposal first", "agentId": "reviewer",
	}, http.StatusBadRequest)

	dispatched := requestJSONAuthed[roomIssueResult](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/issues", map[string]any{
		"title": "Deliver by LOOP", "description": "Dispatch from chat room", "workflowId": "room-sop", "agentId": "developer",
	}, http.StatusCreated)
	if dispatched.Task == nil || dispatched.Task.RunID == "" || dispatched.Task.IssueID != dispatched.Issue.ID {
		t.Fatalf("sop dispatch: %+v", dispatched)
	}
	if dispatched.Issue.WorkflowID != "room-sop" || dispatched.Issue.AssigneeType == "agent" || dispatched.Issue.AssigneeID != "" {
		t.Fatalf("issue binding should ignore a chat-supplied role: %+v", dispatched.Issue)
	}
	if dispatched.Message.TargetType != "sop" || dispatched.Message.AgentID != "" || dispatched.Message.RunID == "" {
		t.Fatalf("dispatch card: %+v", dispatched.Message)
	}

	// The approval card is written when the run goroutine reaches the waiting
	// node. Dispatch returns as soon as the run row exists, so poll for it.
	var messages []domain.ChatMessage
	deadline := time.Now().Add(3 * time.Second)
	for {
		messages = requestJSONAuthed[[]domain.ChatMessage](t, h, owner, http.MethodGet, "/api/rooms/"+room.ID+"/messages", nil, http.StatusOK)
		if len(messages) == 3 && messages[2].Kind == domain.ChatKindApproval {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("messages: %+v", messages)
		}
		time.Sleep(20 * time.Millisecond)
	}
	card, approval := messages[1], messages[2]
	if card.Kind != domain.ChatKindDispatch || card.RunStatus == "" || card.RunTotal != 1 || len(card.RunCurrent) != 1 {
		t.Fatalf("dispatch card should carry live run progress: %+v", card)
	}
	if approval.Kind != domain.ChatKindApproval || approval.NodeID != "approval" || approval.RunID != dispatched.Task.RunID || approval.Resolved {
		t.Fatalf("waiting step should post an actionable approval card after the dispatch: %+v", approval)
	}
	if approval.CanReject {
		t.Fatalf("the only step has nowhere to send work back, so reject must not be offered: %+v", approval)
	}
	requestJSONAuthed[map[string]any](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/decisions", map[string]any{
		"runId": dispatched.Task.RunID, "nodeId": "approval", "action": "reject",
	}, http.StatusBadRequest)
	again := requestJSONAuthed[[]domain.ChatMessage](t, h, owner, http.MethodGet, "/api/rooms/"+room.ID+"/messages", nil, http.StatusOK)
	if len(again) != 3 {
		t.Fatalf("re-reading must not duplicate progress: %d", len(again))
	}
	requestJSONAuthed[map[string]any](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/decisions", map[string]any{
		"runId": "run-not-from-room", "nodeId": "approval", "action": "approve",
	}, http.StatusForbidden)
	decision := requestJSONAuthed[domain.ChatMessage](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/decisions", map[string]any{
		"runId": dispatched.Task.RunID, "nodeId": "approval", "action": "approve", "reason": "Proposal looks good",
	}, http.StatusOK)
	if decision.Kind != domain.ChatKindDecision || decision.NodeName != "Manual Confirmation" {
		t.Fatalf("decision: %+v", decision)
	}
	var final []domain.ChatMessage
	for i := 0; i < 50; i++ {
		final = requestJSONAuthed[[]domain.ChatMessage](t, h, owner, http.MethodGet, "/api/rooms/"+room.ID+"/messages", nil, http.StatusOK)
		if last := final[len(final)-1]; last.Kind == domain.ChatKindProgress && last.NodeStatus == "succeeded" && last.NodeID == "" {
			break
		}
		time.Sleep(40 * time.Millisecond)
	}
	var resolved, finished bool
	for _, m := range final {
		if m.ID == approval.ID && m.Resolved {
			resolved = true
		}
		if m.Kind == domain.ChatKindProgress && m.NodeID == "" && m.NodeStatus == "succeeded" {
			finished = true
		}
	}
	if !resolved || !finished {
		t.Fatalf("after approval the card should resolve and the run result should be posted: %+v", final)
	}
	// Settled cards keep their final progress in storage, so later polls
	// render them without loading the run again.
	var settled domain.ChatMessage
	for _, m := range s.Messages(room.ID, 200) {
		if m.ID == card.ID {
			settled = m
		}
	}
	if settled.RunFinal != "succeeded" || settled.RunTotal != 1 || settled.RunCompleted != 1 {
		t.Fatalf("settled dispatch card should persist its final progress: %+v", settled)
	}
	for _, m := range s.Messages(room.ID, 200) {
		if m.ID == approval.ID && !m.Resolved {
			t.Fatalf("resolved approval should be persisted: %+v", m)
		}
	}
	if revs := s.RunRevisions([]string{dispatched.Task.RunID, "missing-run"}); revs[dispatched.Task.RunID] == 0 || len(revs) != 1 {
		t.Fatalf("RunRevisions: %+v", revs)
	}
	if found, ok := s.DispatchMessage(room.ID, dispatched.Task.RunID); !ok || found.ID != card.ID {
		t.Fatalf("DispatchMessage should find the card that started the run: %+v %v", found, ok)
	}
	if _, ok := s.DispatchMessage(room.ID, "missing-run"); ok {
		t.Fatal("DispatchMessage must not match other runs")
	}

	multi := requestJSONAuthed[roomIssueResult](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/issues", map[string]any{
		"title": "Two parallel workflows", "workflowIds": []string{"room-sop", "room-sop-2"},
	}, http.StatusCreated)
	if len(multi.Messages) != 2 || len(multi.Tasks) != 2 || multi.Messages[1].Lane != 1 || multi.Message.TargetType != "multi" {
		t.Fatalf("multi-LOOP dispatch: %+v", multi)
	}
	for _, task := range multi.Tasks {
		runID := task.RunID
		t.Cleanup(func() { _ = e.Cancel(runID) })
	}
	requestJSONAuthed[map[string]any](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/issues", map[string]any{
		"title": "No dispatch target",
	}, http.StatusBadRequest)
	requestJSONAuthed[map[string]any](t, h, owner, http.MethodPost, "/api/rooms/"+room.ID+"/issues", map[string]any{
		"title": "Role from another project", "agentId": "missing-role",
	}, http.StatusBadRequest)

	if err := s.PutProject(domain.Project{ID: "closed", Name: "Closed", OwnerID: owner.ID}); err != nil {
		t.Fatal(err)
	}
	closed := requestJSONAuthed[domain.ChatRoomView](t, h, owner, http.MethodPost, "/api/rooms", map[string]any{
		"projectId": "closed", "name": "Closed Room",
	}, http.StatusCreated)
	if err := s.PutUser(domain.User{LoginName: "room-outsider"}); err != nil {
		t.Fatal(err)
	}
	outsider, ok := s.UserByLoginName("room-outsider")
	if !ok {
		t.Fatal("seed outsider")
	}
	requestJSONAuthed[map[string]any](t, h, outsider, http.MethodGet, "/api/rooms/"+closed.ID+"/messages", nil, http.StatusForbidden)
	requestJSONAuthed[map[string]any](t, h, outsider, http.MethodPost, "/api/rooms/"+closed.ID+"/messages", map[string]any{"body": "hi"}, http.StatusForbidden)
	requestJSONAuthed[map[string]any](t, h, outsider, http.MethodGet, "/api/rooms?projectId=closed", nil, http.StatusForbidden)
}
