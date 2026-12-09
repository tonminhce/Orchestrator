package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
)

func TestScheduleJobsPartialMissingReferencePreservesValidNames(t *testing.T) {
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "false")
	t.Setenv("AGENTFLOW_SCHEDULER_ENABLED", "false")
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	h := New(s, engine.New(s, runtime.NewManager(t.TempDir())), nil, "", "")

	if err := s.PutProject(domain.Project{ID: "proj-refs", Name: "Ref Project"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutAgent(domain.AgentDefinition{ID: "ag-keep", Name: "Kept Role", ProjectID: "proj-refs"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutSkill(domain.SkillDefinition{ID: "sk-del", Name: "Deleted Skill", ProjectID: "proj-refs"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutWorkflow(domain.WorkflowDefinition{ID: "wf-keep", Name: "Kept Workflow", ProjectID: "proj-refs", AutoSelectSandbox: true}); err != nil {
		t.Fatal(err)
	}
	job := domain.ScheduleJob{
		ID:              "job-3refs",
		ProjectID:       "proj-refs",
		Name:            "Three-Reference Job",
		SkipDispatch:    true,
		AssistantPrompt: "Inspect",
		IntervalSec:     3600,
		References: []domain.AssistantReference{
			{Type: "agent", ID: "ag-keep"},
			{Type: "skill", ID: "sk-del"},
			{Type: "sop", ID: "wf-keep"},
		},
	}
	if err := s.PutScheduleJob(job); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteSkill("sk-del"); err != nil {
		t.Fatal(err)
	}

	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/schedule-jobs", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/schedule-jobs = %d %s", w.Code, w.Body.String())
	}
	var jobs []domain.ScheduleJob
	if err := json.Unmarshal(w.Body.Bytes(), &jobs); err != nil {
		t.Fatal(err)
	}
	var got domain.ScheduleJob
	for _, item := range jobs {
		if item.ID == job.ID {
			got = item
			break
		}
	}
	if len(got.References) != 3 {
		t.Fatalf("expected 3 references, got %+v", got.References)
	}
	if got.References[0].Name != "Kept Role" || got.References[0].Missing {
		t.Fatalf("valid agent reference degraded: %+v", got.References[0])
	}
	if got.References[1].ID != "sk-del" || !got.References[1].Missing {
		t.Fatalf("deleted skill reference should be marked missing: %+v", got.References[1])
	}
	if got.References[2].Name != "Kept Workflow" || got.References[2].Missing {
		t.Fatalf("valid sop reference degraded: %+v", got.References[2])
	}
}

func TestSubscribedScheduleAndCatalogResolveLiveRenamedAssets(t *testing.T) {
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "false")
	t.Setenv("AGENTFLOW_SCHEDULER_ENABLED", "false")
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	h := New(s, engine.New(s, runtime.NewManager(t.TempDir())), nil, "", "")

	if err := s.PutProject(domain.Project{ID: "proj-src", Name: "Source Project"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutProject(domain.Project{ID: "proj-sub", Name: "Subscriber Project"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutSkill(domain.SkillDefinition{ID: "sk-rename", Name: "Old Skill Name", ProjectID: "proj-src"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutAgent(domain.AgentDefinition{ID: "ag-gone", Name: "To-Be-Deleted Role", ProjectID: "proj-src"}); err != nil {
		t.Fatal(err)
	}
	srcJob := domain.ScheduleJob{
		ID:              "job-src",
		ProjectID:       "proj-src",
		Name:            "Shared Inspection",
		SkipDispatch:    true,
		AssistantPrompt: "Inspect",
		IntervalSec:     3600,
		References: []domain.AssistantReference{
			{Type: "skill", ID: "sk-rename"},
			{Type: "agent", ID: "ag-gone"},
		},
	}
	if err := s.PutScheduleJob(srcJob); err != nil {
		t.Fatal(err)
	}
	published, err := s.PublishSharedSchedule(srcJob.ID, srcJob.ProjectID, domain.SharedScheduleVersion{
		Name:   "Shared Inspection",
		Prompt: "Inspect",
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	subJob := domain.ScheduleJob{
		ID:                "job-sub",
		ProjectID:         "proj-sub",
		Name:              "Subscribed Inspection",
		SkipDispatch:      true,
		SharedTaskID:      published.ID,
		SharedTaskVersion: published.Version,
		IntervalSec:       3600,
	}
	if err := s.PutScheduleJob(subJob); err != nil {
		t.Fatal(err)
	}

	// Rename the shared skill and delete the shared agent after publish.
	sk, _ := s.Skill("sk-rename")
	sk.Name = "Latest Skill Name"
	if err := s.PutSkill(sk); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteAgent("ag-gone"); err != nil {
		t.Fatal(err)
	}

	// 1. Subscribed job in GET /api/schedule-jobs must show live name + missing flag.
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/schedule-jobs", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/schedule-jobs = %d %s", w.Code, w.Body.String())
	}
	var jobs []domain.ScheduleJob
	if err := json.Unmarshal(w.Body.Bytes(), &jobs); err != nil {
		t.Fatal(err)
	}
	var gotSub domain.ScheduleJob
	for _, item := range jobs {
		if item.ID == subJob.ID {
			gotSub = item
			break
		}
	}
	if len(gotSub.References) != 2 {
		t.Fatalf("expected 2 subscribed references, got %+v", gotSub.References)
	}
	if gotSub.References[0].Name != "Latest Skill Name" || gotSub.References[0].Missing {
		t.Fatalf("subscribed job kept stale name: %+v", gotSub.References[0])
	}
	if gotSub.References[1].Name != "To-Be-Deleted Role" || !gotSub.References[1].Missing {
		t.Fatalf("deleted shared agent should keep snapshot name and set missing=true: %+v", gotSub.References[1])
	}

	// 2. GET /api/shared-schedule-tasks/:id/versions must also resolve live names + missing state.
	wv := httptest.NewRecorder()
	h.ServeHTTP(wv, httptest.NewRequest(http.MethodGet, "/api/shared-schedule-tasks/"+published.ID+"/versions", nil))
	if wv.Code != http.StatusOK {
		t.Fatalf("GET versions = %d %s", wv.Code, wv.Body.String())
	}
	var versions []domain.SharedScheduleVersion
	if err := json.Unmarshal(wv.Body.Bytes(), &versions); err != nil {
		t.Fatal(err)
	}
	if len(versions) != 1 || len(versions[0].References) != 2 {
		t.Fatalf("unexpected versions: %+v", versions)
	}
	if versions[0].References[0].Name != "Latest Skill Name" || versions[0].References[0].Missing {
		t.Fatalf("shared version kept stale name: %+v", versions[0].References[0])
	}
	if !versions[0].References[1].Missing {
		t.Fatalf("shared version did not flag deleted agent as missing: %+v", versions[0].References[1])
	}

	// 3. GET /api/shared-schedule-tasks must also resolve live names.
	wt := httptest.NewRecorder()
	h.ServeHTTP(wt, httptest.NewRequest(http.MethodGet, "/api/shared-schedule-tasks", nil))
	if wt.Code != http.StatusOK {
		t.Fatalf("GET shared tasks = %d %s", wt.Code, wt.Body.String())
	}
	var tasks []domain.SharedScheduleVersion
	if err := json.Unmarshal(wt.Body.Bytes(), &tasks); err != nil {
		t.Fatal(err)
	}
	if len(tasks) != 1 || tasks[0].References[0].Name != "Latest Skill Name" || !tasks[0].References[1].Missing {
		t.Fatalf("shared tasks catalog did not resolve live names/missing: %+v", tasks)
	}
}

func TestScheduleJobsEmptyProjectIDStillResolvesSharedAssets(t *testing.T) {
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "false")
	t.Setenv("AGENTFLOW_SCHEDULER_ENABLED", "false")
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	h := New(s, engine.New(s, runtime.NewManager(t.TempDir())), nil, "", "")

	if err := s.PutProject(domain.Project{ID: "proj-owner", Name: "Owner Project"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutAgent(domain.AgentDefinition{ID: "ag-shared", Name: "Platform Shared Role", ProjectID: "proj-owner", Shared: true}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutSkill(domain.SkillDefinition{ID: "sk-private", Name: "Project Private Skill", ProjectID: "proj-owner", Shared: false}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutWorkflow(domain.WorkflowDefinition{ID: "wf-shared", Name: "Platform Shared Workflow", ProjectID: "proj-owner", Shared: true, AutoSelectSandbox: true}); err != nil {
		t.Fatal(err)
	}
	job := domain.ScheduleJob{
		ID:              "job-no-project",
		ProjectID:       "",
		Name:            "No-Project Job",
		SkipDispatch:    true,
		AssistantPrompt: "Inspect",
		IntervalSec:     3600,
		References: []domain.AssistantReference{
			{Type: "agent", ID: "ag-shared"},
			{Type: "skill", ID: "sk-private"},
			{Type: "sop", ID: "wf-shared"},
		},
	}
	if err := s.PutScheduleJob(job); err != nil {
		t.Fatal(err)
	}

	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/schedule-jobs", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/schedule-jobs = %d %s", w.Code, w.Body.String())
	}
	var jobs []domain.ScheduleJob
	if err := json.Unmarshal(w.Body.Bytes(), &jobs); err != nil {
		t.Fatal(err)
	}
	var got domain.ScheduleJob
	for _, item := range jobs {
		if item.ID == job.ID {
			got = item
			break
		}
	}
	if len(got.References) != 3 {
		t.Fatalf("expected 3 references, got %+v", got.References)
	}
	if got.References[0].Name != "Platform Shared Role" || got.References[0].Missing || got.References[0].ProjectName != "Owner Project" {
		t.Fatalf("shared agent should resolve when job projectId is empty: %+v", got.References[0])
	}
	if !got.References[1].Missing {
		t.Fatalf("private skill should still be marked missing when job projectId is empty: %+v", got.References[1])
	}
	if got.References[2].Name != "Platform Shared Workflow" || got.References[2].Missing {
		t.Fatalf("shared workflow should resolve when job projectId is empty: %+v", got.References[2])
	}
}
