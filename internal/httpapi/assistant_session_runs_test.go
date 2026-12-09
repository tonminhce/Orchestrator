package httpapi

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
)

func TestRunSessionDisplayTitleSaysWhatTheRunDoes(t *testing.T) {
	started := time.Date(2026, 10, 22, 9, 36, 0, 0, time.UTC)
	backend := repo.SidebarRunMeta{WorkflowName: "Generic backend delivery LOOP (Orqestra)", CreatedAt: started}
	withInput := backend
	withInput.Input = "\n## **Append a line** to the end of README.md in the root of agent-test repo\n\nDo not modify other files"
	cases := []struct {
		name  string
		meta  repo.SidebarRunMeta
		issue repo.SidebarIssue
		want  string
	}{
		{"requirement", withInput, repo.SidebarIssue{Number: 12, Title: "Fix login failure"}, "#12 Fix login failure"},
		{"requirement without number", backend, repo.SidebarIssue{Title: "Fix login failure"}, "Fix login failure"},
		{"multi-line requirement title", backend, repo.SidebarIssue{Number: 1, Title: "[Explicit branch check] test-branch\r\nOnly in agent-test repo"}, "#1 [Explicit branch check] test-branch"},
		{"task text", withInput, repo.SidebarIssue{}, "Append a line to the end of README.md in the root of agent-t…"},
		{"long task text", repo.SidebarRunMeta{Input: strings.Repeat("x", 70)}, repo.SidebarIssue{}, strings.Repeat("x", runHeadlineRunes) + "…"},
		{"nothing but the LOOP", backend, repo.SidebarIssue{}, "Generic backend delivery · Oct 22 17:36"},
		{"no start time", repo.SidebarRunMeta{WorkflowName: "MCP Test"}, repo.SidebarIssue{}, "MCP Test"},
		{"no name at all", repo.SidebarRunMeta{}, repo.SidebarIssue{}, "LOOP Run"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := runSessionDisplayTitle(tc.meta, tc.issue)
			if got != tc.want {
				t.Fatalf("title=%q want %q", got, tc.want)
			}
		})
	}
}

// One requirement sent through two LOOPs, or twice through the same one, must
// not produce identical rows.
func TestRunSessionTitlesStayDistinct(t *testing.T) {
	first := time.Date(2026, 11, 3, 2, 5, 0, 0, time.UTC)
	metas := map[string]repo.SidebarRunMeta{
		"run-product":  {WorkflowName: "Generic product delivery LOOP (Orqestra)", CreatedAt: first},
		"run-backend":  {WorkflowName: "Generic backend delivery LOOP (Orqestra)", CreatedAt: first.Add(time.Hour)},
		"run-backend2": {WorkflowName: "Generic backend delivery LOOP (Orqestra)", CreatedAt: first.Add(2 * time.Hour)},
		"run-other":    {WorkflowName: "Generic backend delivery LOOP (Orqestra)"},
	}
	view := func(runID, title string, edited bool) runSessionView {
		return runSessionView{assistantConversation: domain.AssistantSession{RunID: runID, TitleEdited: edited}, DisplayTitle: title}
	}
	views := []runSessionView{
		view("run-product", "#24 Login redesign", false),
		view("run-backend", "#24 Login redesign", false),
		view("run-backend2", "#24 Login redesign", false),
		view("run-other", "#25 Export report", false),
		view("run-renamed", "", true),
	}
	disambiguateRunTitles(views, metas)
	got := []string{}
	for _, v := range views {
		got = append(got, v.DisplayTitle)
	}
	want := []string{
		"#24 Login redesign · Generic product delivery",
		"#24 Login redesign · Generic backend delivery · Nov 3 11:05",
		"#24 Login redesign · Generic backend delivery · Nov 3 12:05",
		"#25 Export report",
		"",
	}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("titles:\n got %q\nwant %q", got, want)
	}

	// Test runs of one LOOP started within the same minute show the second.
	gate := time.Date(2026, 10, 13, 2, 15, 7, 0, time.UTC)
	metas = map[string]repo.SidebarRunMeta{
		"run-g1": {WorkflowName: "AI gate test LOOP", CreatedAt: gate},
		"run-g2": {WorkflowName: "AI gate test LOOP", CreatedAt: gate.Add(31 * time.Second)},
		"run-g3": {WorkflowName: "AI gate test LOOP", CreatedAt: gate.Add(time.Hour)},
	}
	views = []runSessionView{
		view("run-g1", runSessionDisplayTitle(metas["run-g1"], repo.SidebarIssue{}), false),
		view("run-g2", runSessionDisplayTitle(metas["run-g2"], repo.SidebarIssue{}), false),
		view("run-g3", runSessionDisplayTitle(metas["run-g3"], repo.SidebarIssue{}), false),
	}
	disambiguateRunTitles(views, metas)
	got = got[:0]
	for _, v := range views {
		got = append(got, v.DisplayTitle)
	}
	want = []string{"AI gate test · Oct 13 10:15:07", "AI gate test · Oct 13 10:15:38", "AI gate test · Oct 13 11:15"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("same-minute titles:\n got %q\nwant %q", got, want)
	}
}

func TestShortWorkflowNameDropsPlatformSuffix(t *testing.T) {
	for name, want := range map[string]string{
		"Generic backend delivery LOOP \uff08Orqestra\uff09": "Generic backend delivery",
		"Generic frontend delivery LOOP (Orqestra)":          "Generic frontend delivery",
		"Product delivery LOOP":                              "Product delivery",
		"Product delivery SOP (LoopForge)":                   "Product delivery",
		"LOOP":                                               "LOOP",
		"":                                                   "",
	} {
		if got := shortWorkflowName(name); got != want {
			t.Fatalf("shortWorkflowName(%q)=%q want %q", name, got, want)
		}
	}
}

func TestRunSessionStatusLabelStaysNeutralForWaiting(t *testing.T) {
	for status, want := range map[string]string{
		"running": "Running", "waiting": "Pending", "succeeded": "Completed",
		"failed": "Failed", "cancelled": "Canceled", "queued": "Queued", "odd": "",
	} {
		if got := runSessionStatusLabel(status); got != want {
			t.Fatalf("label(%q)=%q want %q", status, got, want)
		}
	}
}

func TestAssistantSessionListDecoratesRunSessions(t *testing.T) {
	h, owner, viewer, prefix := sessionListFixture(t)
	putSessionListProject(t, h, domain.Project{ID: prefix, OwnerID: owner.ID, Members: []domain.ProjectMember{{UserID: viewer.ID, Role: "member"}}})
	issue := domain.Issue{ID: prefix + "issue", ProjectID: prefix, Number: 7, Title: "Fix login failure"}
	if err := h.repo.PutIssue(issue); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.repo.DB.Exec("DELETE FROM issues WHERE id=?", issue.ID) })

	empty := domain.Run{ID: prefix + "run-empty", Status: "waiting",
		WorkflowSnapshot: domain.WorkflowDefinition{ID: "generic-backend-delivery", Name: "Generic backend delivery LOOP (Orqestra)"},
		ExecutionContext: domain.TelemetryContext{ProjectID: prefix, IssueID: issue.ID, IssueNumber: 7, ResponsibleUserID: 555}}
	putSessionListRun(t, h, empty)
	putSessionListConversation(t, h, owner.ID, domain.AssistantSession{ID: repo.RunAssistantSessionID(empty.ID), RunID: empty.ID, ProjectID: prefix, Shared: true, Title: "Generic backend delivery LOOP (Orqestra)", UserID: owner.ID})

	used := domain.Run{ID: prefix + "run-used", Status: "running", WorkflowID: "generic-backend-delivery",
		Input:            "Append a line to README.md in the root of agent-test repo\nDo not modify other files",
		WorkflowSnapshot: domain.WorkflowDefinition{ID: "generic-backend-delivery", Name: "Generic backend delivery LOOP (Orqestra)"},
		ExecutionContext: domain.TelemetryContext{ProjectID: prefix}}

	// Retired free-collaboration runs never finish and have no nodes: named by their
	// task, with no LOOP name and no Pending chip.
	free := domain.Run{ID: prefix + "run-free", Status: "waiting", WorkflowID: domain.FreeCollaborationWorkflowID,
		Input:            "Fix login page styling",
		WorkflowSnapshot: domain.WorkflowDefinition{ID: domain.FreeCollaborationWorkflowID, Name: "Free collaboration"},
		ExecutionContext: domain.TelemetryContext{ProjectID: prefix}}
	putSessionListRun(t, h, free)
	putSessionListConversation(t, h, owner.ID, domain.AssistantSession{ID: repo.RunAssistantSessionID(free.ID), RunID: free.ID, ProjectID: prefix, Shared: true, Title: "Free collaboration", UserID: owner.ID,
		Messages: []domain.AssistantMessage{{Role: "user", Content: "Fix login page styling"}}})
	freeBare := domain.Run{ID: prefix + "run-free-bare", Status: "waiting", WorkflowID: domain.FreeCollaborationWorkflowID,
		WorkflowSnapshot: domain.WorkflowDefinition{ID: domain.FreeCollaborationWorkflowID, Name: "Free collaboration"},
		ExecutionContext: domain.TelemetryContext{ProjectID: prefix}}
	putSessionListRun(t, h, freeBare)
	putSessionListConversation(t, h, owner.ID, domain.AssistantSession{ID: repo.RunAssistantSessionID(freeBare.ID), RunID: freeBare.ID, ProjectID: prefix, Shared: true, Title: "Test team collaboration", UserID: owner.ID})
	putSessionListRun(t, h, used)
	putSessionListConversation(t, h, owner.ID, domain.AssistantSession{ID: repo.RunAssistantSessionID(used.ID), RunID: used.ID, ProjectID: prefix, Shared: true, Title: "Free collaboration", UserID: owner.ID,
		Messages: []domain.AssistantMessage{{Role: "assistant", Content: "Received"}}})

	// Neither a requirement nor a task text: the LOOP and its start time, read
	// back from the run row.
	bare := domain.Run{ID: prefix + "run-bare", Status: "succeeded",
		CreatedAt:        time.Date(2026, 10, 14, 7, 11, 0, 0, time.UTC),
		WorkflowSnapshot: domain.WorkflowDefinition{ID: "sop-90s", Name: "Simulated 90s LOOP"},
		ExecutionContext: domain.TelemetryContext{ProjectID: prefix}}
	putSessionListRun(t, h, bare)
	putSessionListConversation(t, h, owner.ID, domain.AssistantSession{ID: repo.RunAssistantSessionID(bare.ID), RunID: bare.ID, ProjectID: prefix, Shared: true, Title: "Simulated 90s LOOP", UserID: owner.ID})

	renamed := domain.Run{ID: prefix + "run-renamed", Status: "succeeded",
		WorkflowSnapshot: domain.WorkflowDefinition{ID: "generic-backend-delivery", Name: "Generic backend delivery LOOP (Orqestra)"},
		ExecutionContext: domain.TelemetryContext{ProjectID: prefix}}
	putSessionListRun(t, h, renamed)
	putSessionListConversation(t, h, owner.ID, domain.AssistantSession{ID: repo.RunAssistantSessionID(renamed.ID), RunID: renamed.ID, ProjectID: prefix, Shared: true, Title: "My delivery", TitleEdited: true, UserID: owner.ID})

	c, rec := workbenchContext(viewer, "GET", "/api/assistant/sessions", bytes.NewBuffer(nil))
	h.listSessions(c)
	if rec.Code != 200 {
		t.Fatalf("list status %d: %s", rec.Code, rec.Body)
	}
	var list []struct {
		ID             string                        `json:"id"`
		DisplayTitle   string                        `json:"displayTitle"`
		RunStatus      string                        `json:"runStatus"`
		RunStatusLabel string                        `json:"runStatusLabel"`
		SOPName        string                        `json:"sopName"`
		MessageCount   int                           `json:"messageCount"`
		Participants   []domain.AssistantParticipant `json:"participants"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	byID := map[string]struct {
		title  string
		status string
		label  string
		sop    string
		count  int
		owners []domain.AssistantParticipant
	}{}
	for _, item := range list {
		byID[item.ID] = struct {
			title  string
			status string
			label  string
			sop    string
			count  int
			owners []domain.AssistantParticipant
		}{item.DisplayTitle, item.RunStatus, item.RunStatusLabel, item.SOPName, item.MessageCount, item.Participants}
	}

	untouched, ok := byID[repo.RunAssistantSessionID(empty.ID)]
	if !ok {
		t.Fatal("empty run session missing from list")
	}
	if untouched.title != "#7 Fix login failure" || untouched.sop != "Generic backend delivery" || untouched.status != "waiting" || untouched.label != "Pending" {
		t.Fatalf("unexpected decoration: %+v", untouched)
	}
	if untouched.count != 0 {
		t.Fatalf("empty run must report no messages: %+v", untouched)
	}
	if len(untouched.owners) != 1 || untouched.owners[0].ID != 555 {
		t.Fatalf("empty run must fall back to the responsible user: %+v", untouched.owners)
	}

	if got := byID[repo.RunAssistantSessionID(free.ID)]; got.title != "Fix login page styling" || got.status != "" || got.label != "" || got.sop != "" {
		t.Fatalf("free collaboration decorated as a LOOP: %+v", got)
	}
	if got := byID[repo.RunAssistantSessionID(freeBare.ID)]; got.title != "" || got.status != "" || got.sop != "" {
		t.Fatalf("free collaboration without a task must keep its own title: %+v", got)
	}

	discussed := byID[repo.RunAssistantSessionID(used.ID)]
	if discussed.count != 1 || discussed.status != "running" || discussed.title != "Append a line to README.md in the root of agent-test repo" {
		t.Fatalf("discussed run decoration: %+v", discussed)
	}

	if got := byID[repo.RunAssistantSessionID(bare.ID)].title; got != "Simulated 90s · Oct 14 15:11" {
		t.Fatalf("LOOP-only run title=%q", got)
	}

	renamedRun := byID[repo.RunAssistantSessionID(renamed.ID)]
	if renamedRun.title != "" {
		t.Fatalf("a member rename must win: %+v", renamedRun)
	}
}

// A count that could not be read is left out rather than reported as zero, so
// the sidebar never folds a discussed run as untouched.
func TestRunSessionMessageCountOmittedWhenUnread(t *testing.T) {
	view := runSessionView{assistantConversation: domain.AssistantSession{ID: "sop-x", RunID: "run-x", Shared: true}}
	applyRunSessionMeta(&view, repo.SidebarRunMeta{Status: "running"}, repo.SidebarIssue{}, 0, false)
	raw, _ := json.Marshal(view)
	if strings.Contains(string(raw), "messageCount") {
		t.Fatalf("unread count serialized: %s", raw)
	}
	applyRunSessionMeta(&view, repo.SidebarRunMeta{Status: "running"}, repo.SidebarIssue{}, 0, true)
	if raw, _ = json.Marshal(view); !strings.Contains(string(raw), `"messageCount":0`) {
		t.Fatalf("empty run count missing: %s", raw)
	}
}
