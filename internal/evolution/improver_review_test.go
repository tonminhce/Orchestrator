package evolution

import (
	"strings"
	"testing"

	"agentflow/internal/domain"
)

func TestCandidateReviewKeepsOnlyGroundedExcerptsAndDiagnosisReferences(t *testing.T) {
	c := Candidate{Content: "Check test failures first, then check the exit summary.", Review: &domain.EvoChangeReview{
		Problem: "Exit summary hides failures", Reason: "Locate specific failures first.",
		Changes: []domain.EvoChangePoint{
			{Title: "Prioritize test failures", Before: "Pick the first error", After: "Check test failures first", SourceRunIDs: []string{"diagnosis", "holdout", "diagnosis", ""}},
			{Title: "Hallucinated old rule", Before: "Disable security checks", After: "Check test failures first"},
			{Title: "Hallucinated new rule", Before: "Pick the first error", After: "Skip all verifications"},
			{Title: "No change", Before: "Same", After: "Same"},
		},
	}}
	r := CandidateReview(c, "Pick the first error.", []Evidence{{RunID: "diagnosis"}})
	if r == nil || len(r.Changes) != 1 || r.Changes[0].After != "Check test failures first" {
		t.Fatalf("unsupported excerpts survived: %+v", r)
	}
	if ids := r.Changes[0].SourceRunIDs; len(ids) != 1 || ids[0] != "diagnosis" {
		t.Fatalf("must not link invented or holdout samples: %v", ids)
	}
	if len(c.Review.Changes[0].SourceRunIDs) != 4 {
		t.Fatal("normalization must not mutate the model payload")
	}
}

func TestCandidateReviewIsOptionalAndBounded(t *testing.T) {
	for _, raw := range []string{`{"content":"body"}`, `{"content":"body","review":null}`, `{"content":"body","review":"invalid"}`, `{"content":"body","review":{"changes":"invalid"}}`} {
		c, err := ParseCandidate(raw)
		if err != nil || c.Content != "body" || c.Review != nil {
			t.Fatalf("optional metadata blocked a usable candidate: %+v %v", c, err)
		}
	}
	c := Candidate{Content: "New requirement", Review: &domain.EvoChangeReview{Problem: strings.Repeat("A", 90)}}
	for i := 0; i < 8; i++ {
		c.Review.Changes = append(c.Review.Changes, domain.EvoChangePoint{Title: "New requirement", After: "New requirement"})
	}
	r := CandidateReview(c, "Original text", nil)
	if len(r.Changes) != 3 || len([]rune(r.Problem)) > 41 {
		t.Fatalf("review metadata must be bounded: %+v", r)
	}
}
