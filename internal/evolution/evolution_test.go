package evolution

import (
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
)

func testWorkflow() domain.WorkflowDefinition {
	return domain.WorkflowDefinition{ID: "wf", Nodes: []domain.WorkflowNode{
		{ID: "plan", AgentID: "planner"},
		{ID: "code", AgentID: "coder"},
		{ID: "gate", Type: "approval"},
		{ID: "build", AgentID: "preview-build"},
	}}
}

func testRun(id, status string, nodes map[string]*domain.NodeRun) domain.Run {
	return domain.Run{ID: id, WorkflowID: "wf", Status: status, WorkflowSnapshot: testWorkflow(), Nodes: nodes, UpdatedAt: time.Now()}
}

func testInput(runs []domain.Run) DiagnoseInput {
	agents := map[string]domain.AgentDefinition{
		"planner": {ID: "planner", Name: "Planner", Rules: []string{"r1"}},
		"coder":   {ID: "coder", Name: "Developer"},
	}
	return DiagnoseInput{
		ProjectID: "p1",
		Runs:      runs,
		Agent: func(_ domain.WorkflowDefinition, id string) (domain.AgentDefinition, bool) {
			a, ok := agents[id]
			return a, ok
		},
		Rule: func(id string) (domain.RuleDefinition, bool) {
			if id == "r1" {
				return domain.RuleDefinition{ID: "r1", Name: "Commit conventions"}, true
			}
			return domain.RuleDefinition{}, false
		},
		Level: func(string, string) int { return domain.EvoLevelPropose },
	}
}

func TestDiagnoseAttributesFailuresToAgents(t *testing.T) {
	runs := []domain.Run{
		testRun("r-a", "failed", map[string]*domain.NodeRun{"plan": {Status: "succeeded"}, "code": {Status: "failed", Error: "Compile failed"}}),
		testRun("r-b", "failed", map[string]*domain.NodeRun{"plan": {Status: "succeeded"}, "code": {Status: "failed", Error: "Tests failed"}}),
		testRun("r-c", "succeeded", map[string]*domain.NodeRun{"plan": {Status: "succeeded", ReworkCount: 1, Feedback: "Plan too coarse"}, "code": {Status: "succeeded"}}),
	}
	found := Diagnose(testInput(runs))
	if len(found) != 1 {
		t.Fatalf("want 1 finding (coder failed twice; planner single rework dropped), got %d: %+v", len(found), found)
	}
	f := found[0]
	if f.AssetKind != domain.EvoAssetAgent || f.AssetID != "coder" || f.Status != domain.EvoFindingOpen || f.ProjectID != "p1" {
		t.Fatalf("unexpected finding %+v", f)
	}
	if f.Severity != "medium" || len(f.SampleRunIDs) != 2 || !strings.Contains(f.Title, "2 node failures") {
		t.Fatalf("unexpected severity/samples/title %+v", f)
	}
	if !strings.Contains(f.Summary, "Compile failed") {
		t.Fatalf("summary should quote details: %q", f.Summary)
	}
}

func TestDiagnoseEvalAndFeedbackSignals(t *testing.T) {
	run := testRun("r-a", "succeeded", map[string]*domain.NodeRun{
		"plan": {Status: "succeeded", FinishedAt: time.Now().Add(-time.Hour)},
		"code": {Status: "succeeded", FinishedAt: time.Now()},
	})
	in := testInput([]domain.Run{run})
	in.Evals = map[string]domain.RunEvalRecord{"r-a": {Status: domain.RunEvalSucceeded, Passed: false, Result: domain.RunEvalResult{Findings: []domain.RunEvalFinding{
		{Severity: "high", RuleID: "r1", Message: "Commit message violates convention"},
		{Severity: "medium", RuleID: "r1", Message: "Missing issue ID"},
		{Severity: "info", NodeID: "plan", Message: "Ignore"},
	}}}}
	in.Feedback = []domain.EvoSignal{
		{RunID: "r-a", Detail: "Poor code style"},
		{RunID: "r-a", NodeID: "code", Detail: "No tests written"},
		{RunID: "other", Detail: "Outside window"},
	}
	found := Diagnose(in)
	byID := map[string]domain.EvoFinding{}
	for _, f := range found {
		byID[f.AssetKind+":"+f.AssetID] = f
	}
	rule, ok := byID[domain.EvoAssetRule+":r1"]
	if !ok || len(rule.Signals) != 2 || rule.Signals[0].Kind != SignalEvalLow {
		t.Fatalf("rule finding missing or wrong: %+v", found)
	}
	coder, ok := byID[domain.EvoAssetAgent+":coder"]
	if !ok || len(coder.Signals) != 2 {
		t.Fatalf("feedback without node should fall back to last finished agent: %+v", found)
	}
	if _, ok := byID[domain.EvoAssetAgent+":planner"]; ok {
		t.Fatalf("info finding must be ignored: %+v", found)
	}
}

func TestDiagnoseKeepsOneExplicitFeedbackOnSuccessfulRun(t *testing.T) {
	run := testRun("feedback-once", "succeeded", map[string]*domain.NodeRun{"code": {Status: "succeeded"}})
	in := testInput([]domain.Run{run})
	in.Feedback = []domain.EvoSignal{{ID: "human", RunID: run.ID, NodeID: "code", Kind: SignalUserFeedback, Detail: "Expected line 4, actually picked line 1"}}
	found := Diagnose(in)
	if len(found) != 1 || found[0].AssetID != "coder" || len(found[0].Signals) != 1 || found[0].Signals[0].ID != "human" {
		t.Fatalf("one explicit feedback must form a visible finding: %+v", found)
	}
	run.Nodes["code"].ReworkCount = 1
	in = testInput([]domain.Run{run})
	if found := Diagnose(in); len(found) != 0 {
		t.Fatalf("one automatic rework signal still needs more evidence: %+v", found)
	}
}

func TestDiagnoseSkipsReplaysAndDisabledAssets(t *testing.T) {
	replay := testRun("r-replay", "failed", map[string]*domain.NodeRun{"code": {Status: "failed"}})
	replay.ExecutionContext.Purpose = domain.RunPurposeEvolutionReplay
	normal := testRun("r-a", "failed", map[string]*domain.NodeRun{"code": {Status: "failed"}, "build": {Status: "failed"}})
	in := testInput([]domain.Run{replay, normal})
	if got := Diagnose(in); len(got) != 1 || len(got[0].SampleRunIDs) != 1 || got[0].SampleRunIDs[0] != "r-a" {
		t.Fatalf("replay runs and preview-build must be ignored: %+v", got)
	}
	in.Level = func(string, string) int { return domain.EvoLevelOff }
	if got := Diagnose(in); len(got) != 0 {
		t.Fatalf("L0 assets must not produce findings: %+v", got)
	}
}

func TestRunScoreAndOutcome(t *testing.T) {
	cases := []struct {
		run  domain.Run
		want int
	}{
		{domain.Run{Status: "succeeded", Nodes: map[string]*domain.NodeRun{"a": {}}}, 2},
		{domain.Run{Status: "succeeded", Nodes: map[string]*domain.NodeRun{"a": {ReworkCount: 2}}}, 1},
		{domain.Run{Status: "failed"}, 0},
		{domain.Run{Status: "cancelled"}, 0},
		{domain.Run{Status: "running"}, -1},
	}
	for _, c := range cases {
		if got := RunScore(c.run); got != c.want {
			t.Fatalf("RunScore(%s)=%d want %d", c.run.Status, got, c.want)
		}
	}
	if Outcome(0, 2) != domain.EvoOutcomeFixed || Outcome(2, 1) != domain.EvoOutcomeRegressed || Outcome(1, 1) != domain.EvoOutcomeSame {
		t.Fatal("outcome mapping broken")
	}
	if !ReplayWaiting(domain.Run{Status: "running", Nodes: map[string]*domain.NodeRun{"g": {Status: "waiting_approval"}}}) {
		t.Fatal("approval wait must be detected")
	}
	if ReplayWaiting(domain.Run{Status: "running", Nodes: map[string]*domain.NodeRun{"g": {Status: "running"}}}) {
		t.Fatal("running node is not waiting")
	}
}

func replays(outcomes ...string) []domain.EvoReplay {
	out := make([]domain.EvoReplay, len(outcomes))
	for i, o := range outcomes {
		out[i] = domain.EvoReplay{Group: domain.EvoGroupDiagnosis, Outcome: o}
	}
	return out
}

func TestSummarizeFeedbackOnlyFinding(t *testing.T) {
	clean := func(group, outcome string) domain.EvoReplay {
		return domain.EvoReplay{Group: group, SourceScore: 2, Outcome: outcome}
	}
	s := Summarize([]domain.EvoReplay{clean(domain.EvoGroupDiagnosis, domain.EvoOutcomeSame), clean(domain.EvoGroupRegression, domain.EvoOutcomeSame)})
	if !s.Passed || !strings.Contains(s.Verdict, "Passed feedback replay") || !strings.Contains(s.Verdict, "no regressions or changes to the conclusions") {
		t.Fatalf("feedback-only finding without regressions should pass with a review hint: %+v", s)
	}
	s = Summarize([]domain.EvoReplay{clean(domain.EvoGroupDiagnosis, domain.EvoOutcomeChanged), clean(domain.EvoGroupRegression, domain.EvoOutcomeSame)})
	if !s.Passed || s.Changed != 1 || s.Unchanged != 1 || !strings.Contains(s.Verdict, "1 replay conclusions changed") {
		t.Fatalf("a changed verdict on a feedback sample should pass and be reported: %+v", s)
	}
	s = Summarize([]domain.EvoReplay{clean(domain.EvoGroupDiagnosis, domain.EvoOutcomeRegressed), clean(domain.EvoGroupRegression, domain.EvoOutcomeSame)})
	if s.Passed || !strings.Contains(s.Verdict, "1 regressions") {
		t.Fatalf("feedback-only regression must fail: %+v", s)
	}
	s = Summarize([]domain.EvoReplay{{Group: domain.EvoGroupDiagnosis, SourceScore: 0, Outcome: domain.EvoOutcomeSame}, clean(domain.EvoGroupDiagnosis, domain.EvoOutcomeSame)})
	if s.Passed {
		t.Fatalf("a real failing sample still has to be fixed: %+v", s)
	}
}

func TestFeedbackSample(t *testing.T) {
	ok := domain.Run{ID: "r1", Status: "succeeded"}
	finding := domain.EvoFinding{Signals: []domain.EvoSignal{{RunID: "r1", Kind: SignalUserFeedback}, {RunID: "r2", Kind: SignalNodeFailed}}}
	if !FeedbackSample(ok, finding) {
		t.Fatal("clean run with user feedback is a sample")
	}
	if FeedbackSample(domain.Run{ID: "r3", Status: "succeeded"}, finding) {
		t.Fatal("run without feedback is not a feedback sample")
	}
	if FeedbackSample(domain.Run{ID: "r1", Status: "running"}, finding) {
		t.Fatal("non-terminal run is not a sample")
	}
}

func TestSummarizeVerdict(t *testing.T) {
	cases := []struct {
		name   string
		in     []domain.EvoReplay
		passed bool
		prefix string
	}{
		{"empty", nil, false, "No samples are available"},
		{"in progress", replays(domain.EvoOutcomeFixed, ""), false, "Replays in progress (1 of 2 complete)"},
		{"fixed", replays(domain.EvoOutcomeFixed, domain.EvoOutcomeSame), true, "Passed:"},
		{"fixed with one regression", replays(domain.EvoOutcomeFixed, domain.EvoOutcomeFixed, domain.EvoOutcomeRegressed), true, "Passed:"},
		{"tie", replays(domain.EvoOutcomeFixed, domain.EvoOutcomeRegressed), false, "Failed: 1 fixed"},
		{"two regressions", replays(domain.EvoOutcomeFixed, domain.EvoOutcomeFixed, domain.EvoOutcomeFixed, domain.EvoOutcomeRegressed, domain.EvoOutcomeRegressed), false, "Failed:"},
		{"nothing fixed", replays(domain.EvoOutcomeSame), false, "Failed to fix a failing sample"},
		{"all blocked", replays(domain.EvoOutcomeBlocked), false, "All replays were blocked"},
	}
	for _, c := range cases {
		s := Summarize(c.in)
		if s.Passed != c.passed || !strings.HasPrefix(s.Verdict, c.prefix) {
			t.Fatalf("%s: got passed=%v verdict=%q", c.name, s.Passed, s.Verdict)
		}
	}
	s := Summarize(replays(domain.EvoOutcomeFixed, domain.EvoOutcomeBlocked))
	if !s.Passed || s.Blocked != 1 || !strings.Contains(s.Verdict, "1 samples were blocked") {
		t.Fatalf("blocked samples should be reported but not fail: %+v", s)
	}
}

func TestPlanSamplesGroupsAndDedup(t *testing.T) {
	mk := func(ids ...string) []domain.Run {
		out := []domain.Run{}
		for _, id := range ids {
			out = append(out, domain.Run{ID: id, WorkflowID: "wf"})
		}
		return out
	}
	replay := domain.Run{ID: "x", WorkflowID: "wf"}
	replay.ExecutionContext.Purpose = domain.RunPurposeEvolutionReplay
	failing := append(mk("f1", "f2", "f3", "f4", "f5"), replay, domain.Run{ID: "noflow"})
	plans := PlanSamples(failing, mk("s1", "f1", "s2", "s3"), mk("s1", "p1"))
	got := map[string][]string{}
	for _, p := range plans {
		got[p.Group] = append(got[p.Group], p.Run.ID)
	}
	want := map[string]string{
		domain.EvoGroupDiagnosis:  "f1,f2",
		domain.EvoGroupHoldout:    "f3,f4",
		domain.EvoGroupPinned:     "s1,p1",
		domain.EvoGroupRegression: "s2,s3",
	}
	for group, ids := range want {
		if strings.Join(got[group], ",") != ids {
			t.Fatalf("group %s = %v, want %s (all: %v)", group, got[group], ids, got)
		}
	}
}

func TestReplayRepositoriesIsolatesBranches(t *testing.T) {
	source := domain.Run{Repositories: []domain.RepositoryContext{
		{RepositoryID: "app", WorkBranch: "feature/x", BaseBranch: "", DefaultBranch: "main", WorkspaceDir: "/tmp/ws", IntegrateBranch: "release", RequireExistingWorkBranch: true, CreateNewWorkBranch: true},
		{RepositoryID: "docs", ReadOnly: true, WorkBranch: "main", BaseBranch: "main"},
		{},
	}}
	out := ReplayRepositories(source, "evr-1")
	if len(out) != 2 {
		t.Fatalf("empty repository context must be dropped: %+v", out)
	}
	app := out[0]
	if app.WorkBranch != "evo/evr-1" || app.BaseBranch != "main" || app.WorkspaceDir != "" || app.IntegrateBranch != "" || app.RequireExistingWorkBranch || app.CreateNewWorkBranch {
		t.Fatalf("writable repo not isolated: %+v", app)
	}
	if out[1].WorkBranch != "" || out[1].BaseBranch != "main" {
		t.Fatalf("read-only repo should keep base and drop work branch: %+v", out[1])
	}
	if source.Repositories[0].WorkBranch != "feature/x" {
		t.Fatal("source run must not be mutated")
	}
}

func TestParseCandidate(t *testing.T) {
	c, err := ParseCandidate("Sure, here is the result:\n```json\n{\"title\":\" Add test requirements \",\"rationale\":\"r\",\"content\":\" New body \"}\n```")
	if err != nil || c.Title != "Add test requirements" || c.Content != "New body" {
		t.Fatalf("fenced JSON: %+v %v", c, err)
	}
	if c, err := ParseCandidate(`{"content":"x"}`); err != nil || c.Title != "Improved content" {
		t.Fatalf("default title: %+v %v", c, err)
	}
	raw := "{\"title\":\"Add e2e\",\"rationale\":\"Line 1\nLine 2\",\"content\":\"Domain: review.\n\t- Must check \\\"end-to-end\\\" cases\r\n- Missing means REJECT\"}"
	if c, err := ParseCandidate(raw); err != nil || c.Content != "Domain: review.\n\t- Must check \"end-to-end\" cases\r\n- Missing means REJECT" || c.Rationale != "Line 1\nLine 2" {
		t.Fatalf("raw newlines inside strings should be tolerated: %+v %v", c, err)
	}
	raw = `{"title":"Fix log lookup strategy","rationale":"Picking the first line starting with "ERROR/FAIL" causes false positives","content":"Pick the last "FAIL:" line, then check "ERROR".","review":{"problem":"Wrong line matched","changes":[{"title":"Pick last match","before":"","after":"Pick the last "FAIL:" line"}]}}`
	if c, err := ParseCandidate(raw); err != nil || c.Content != `Pick the last "FAIL:" line, then check "ERROR".` ||
		c.Rationale != `Picking the first line starting with "ERROR/FAIL" causes false positives` || c.Review == nil || c.Review.Changes[0].After != `Pick the last "FAIL:" line` {
		t.Fatalf("unescaped quotes inside strings should be tolerated: %+v %v", c, err)
	}
	for _, raw := range []string{"", "no json", `{"title":"t","content":"  "}`, `{"title":`} {
		if _, err := ParseCandidate(raw); err == nil {
			t.Fatalf("expected error for %q", raw)
		}
	}
}

func TestStaticCheck(t *testing.T) {
	base := "Complete the task according to {{input}}." + strings.Repeat("Preserve all existing requirements.", 10)
	if err := StaticCheck(base, base+"\nNote: unit tests are required."); err != nil {
		t.Fatalf("valid candidate rejected: %v", err)
	}
	bad := map[string]string{
		"empty":       "  ",
		"unchanged":   " " + base + " ",
		"oversized":   base + strings.Repeat("x", maxCandidateBytes),
		"stub":        "Complete the task according to {{input}}.",
		"placeholder": strings.ReplaceAll(base, "{{input}}", "input") + " extra",
	}
	for name, candidate := range bad {
		if err := StaticCheck(base, candidate); err == nil {
			t.Fatalf("%s: expected rejection", name)
		}
	}
}

func TestBuildEvidenceAndPrompt(t *testing.T) {
	run := testRun("r-a", "failed", map[string]*domain.NodeRun{"code": {Status: "failed", Error: "node error", Output: "output"}})
	run.Input = "Build a login page"
	finding := domain.EvoFinding{AssetID: "coder", Title: "Developer role failed", Signals: []domain.EvoSignal{{RunID: "r-a", NodeID: "code", Kind: SignalNodeFailed, Detail: "Compile failed"}}}
	ev := BuildEvidence(run, finding)
	if ev.NodeID != "code" || ev.Error != "Compile failed" || ev.Output != "output" || ev.Input != "Build a login page" {
		t.Fatalf("evidence: %+v", ev)
	}
	system, prompt := BuildImproverPrompt(locale.English, domain.EvoAssetRule, "Commit conventions", "Old body", finding, []Evidence{ev}, []string{"Added self-check list previously"})
	if !strings.Contains(system, "Rule body") && !strings.Contains(system, "rule") || !strings.Contains(system, `"content"`) {
		t.Fatalf("system prompt: %s", system)
	}
	for _, want := range []string{"Old body", "Developer role failed", "Added self-check list previously", "Compile failed"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("prompt missing %q:\n%s", want, prompt)
		}
	}
}
