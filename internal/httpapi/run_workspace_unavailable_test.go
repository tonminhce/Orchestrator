package httpapi

import (
	"testing"

	"agentflow/internal/domain"
)

// The panel uses these four fields to detect "Workspace unavailable" and show a
// read-only notice; they were previously duplicated across 5 inline gin.H literals
// and must keep identical values after extracting the helper.
func TestWorkspaceUnavailablePayloadKeepsShape(t *testing.T) {
	run := domain.Run{
		ID:     "run-1",
		Status: "succeeded",
		Repositories: []domain.RepositoryContext{{
			Name:       "orqestra",
			CloneURL:   "https://user:secret-token@example.com/orqestra.git",
			BaseBranch: "main",
			WorkBranch: "feat/x",
		}},
	}
	payload := workspaceUnavailablePayload(run, "Workspace has not been created yet or has been cleaned up")

	if payload["available"] != false {
		t.Fatalf("available = %v, want false", payload["available"])
	}
	if payload["readOnly"] != true {
		t.Fatalf("readOnly = %v, want true", payload["readOnly"])
	}
	if payload["reason"] != "Workspace has not been created yet or has been cleaned up" {
		t.Fatalf("reason = %v", payload["reason"])
	}
	if payload["runStatus"] != "succeeded" {
		t.Fatalf("runStatus = %v, want succeeded", payload["runStatus"])
	}
	details, ok := payload["repositoryDetails"].([]workspaceRepositoryDetail)
	if !ok || len(details) != 1 {
		t.Fatalf("repositoryDetails = %#v", payload["repositoryDetails"])
	}
	if details[0].Name != "orqestra" || details[0].WorkBranch != "feat/x" || details[0].BaseBranch != "main" {
		t.Fatalf("repository detail = %#v", details[0])
	}
	// Consistent with workspaceRepositoryDetails: credentials must not appear in the panel response.
	if details[0].CloneURL != "https://example.com/orqestra.git" {
		t.Fatalf("cloneUrl leaked credentials: %q", details[0].CloneURL)
	}
	if len(payload) != 5 {
		t.Fatalf("unexpected field count %d: %#v", len(payload), payload)
	}
}
