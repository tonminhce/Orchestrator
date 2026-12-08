package runeval

import (
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
)

func TestBuildEnglishPromptLocalizesDefaultDimensionsAndKeepsRunFacts(t *testing.T) {
	policy := domain.DefaultRunEvalPolicy()
	policy.Threshold = 83
	controlQuestion := policy.Dimensions[0].Question
	policy.Dimensions[1].Name = "Approval wait time"
	policy.Dimensions[2].Question = "Did repeated tool calls deliver verifiable files?"
	policy.Dimensions = append(policy.Dimensions, domain.RunEvalDimension{
		ID: "handoff", Name: "Handoff review", Weight: 5, Question: controlQuestion,
	})
	savedDimensions := slices.Clone(policy.Dimensions)
	facts := domain.RunEvalFacts{
		RunID:        "qa-run-17",
		WorkflowID:   "release-handoff",
		WorkflowName: "Release handoff",
		Status:       "failed",
		Input:        "Check \"approval gate\"\nKeep \"error code\" verbatim.",
		Nodes:        []domain.RunEvalNodeFact{{NodeID: "approve", Name: "Human acceptance", Status: "failed"}},
		Digest:       []domain.RunEvalDigestEvent{{Sequence: 4, NodeID: "approve", Message: "Acceptance screenshot required"}},
	}

	system, user := BuildPrompt(policy, facts, locale.English)
	for _, want := range []string{
		"Write the findings, summary and recommendations in English. Return a single JSON object",
		"The passing threshold is 83.",
		"- control (Control flow, weight 25): Did nodes loop or repeat rework?",
		"- latency (Approval wait time, weight 20): Did one node use most of the time?",
		"- tools (Tool efficiency, weight 20): Did repeated tool calls deliver verifiable files?",
		"- handoff (Handoff review, weight 5): " + controlQuestion,
	} {
		if !strings.Contains(system, want) {
			t.Errorf("English review instructions missing %q", want)
		}
	}
	if !reflect.DeepEqual(policy.Dimensions, savedDimensions) {
		t.Errorf("building the prompt changed the saved definitions: %+v", policy.Dimensions)
	}

	lines := strings.SplitN(system, "\n", 3)
	if len(lines) < 2 {
		t.Fatal("the English instructions did not include the result format")
	}
	var example struct {
		Dimensions map[string]int `json:"dimensions"`
	}
	if err := json.Unmarshal([]byte(lines[1]), &example); err != nil {
		t.Fatal(err)
	}
	if len(example.Dimensions) != len(policy.Dimensions) {
		t.Errorf("result format dimensions = %v, want %d entries", example.Dimensions, len(policy.Dimensions))
	}
	for _, dim := range policy.Dimensions {
		if _, ok := example.Dimensions[dim.ID]; !ok {
			t.Errorf("result format is missing dimension %q", dim.ID)
		}
	}
	rawFacts, ok := strings.CutPrefix(user, "Evaluate this LOOP run. facts=")
	if !ok {
		t.Fatalf("English request did not include the expected facts payload: %q", user)
	}
	var sentFacts domain.RunEvalFacts
	if err := json.Unmarshal([]byte(rawFacts), &sentFacts); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(sentFacts, facts) {
		t.Errorf("English request changed the run facts: %+v, want %+v", sentFacts, facts)
	}
}
