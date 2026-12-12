package domain

import "time"

const (
	SpecKitPhaseSpecify   = "specify"
	SpecKitPhaseClarify   = "clarify"
	SpecKitPhasePlan      = "plan"
	SpecKitPhaseTasks     = "tasks"
	SpecKitPhaseImplement = "implement"
)

const (
	SpecKitStatusDraft     = "draft"
	SpecKitStatusInReview  = "in_review"
	SpecKitStatusSignedOff = "signed_off"
)

// ProjectConstitution holds the immutable engineering principles (constitution.md)
// shared across every Spec Kit workflow in a project.
type ProjectConstitution struct {
	ProjectID                    string    `json:"projectId"`
	Title                        string    `json:"title"`
	Content                      string    `json:"content"`
	RequireSignedSpecForDispatch bool      `json:"requireSignedSpecForDispatch"`
	Version                      int       `json:"version"`
	UpdatedBy                    int64     `json:"updatedBy,omitempty"`
	UpdatedAt                    time.Time `json:"updatedAt,omitempty"`
}

// DefaultProjectConstitution returns a clean Spec-Kit starter constitution.
func DefaultProjectConstitution(projectID string) ProjectConstitution {
	return ProjectConstitution{
		ProjectID: projectID,
		Title:     "Project Constitution",
		Version:   1,
		Content: `# Project Constitution

## 1. Architecture & Boundaries
- Preserve domain repository and HTTP handler 1-to-1 separation; avoid circular dependencies.
- Keep schema migrations idempotent SQL scripts; never run destructive DDL at startup.

## 2. Correctness & Financial Safety
- Use exact decimal / integer minor-unit math for monetary values; never use float64 for currency amounts.
- Guard all mutation endpoints with idempotency keys and explicit permission checks.

## 3. Verification & Test Discipline
- Never delete or weaken existing unit/integration tests to make CI pass.
- Every user-facing requirement must define testable Acceptance Scenarios lockable as blind Holdout Scenarios.

## 4. Delivery & Autonomy Guardrails
- Keep PRs small and focused within the Spec Diff Budget (Ship <= 150 LOC, Show <= 600 LOC).
- Changes touching migrations, auth, billing, security, or CI/CD require strict Ask (CODEOWNERS) review.`,
	}
}

// SpecClarificationItem tracks one ambiguity resolved during the Clarify phase.
type SpecClarificationItem struct {
	ID       string `json:"id"`
	Question string `json:"question"`
	Answer   string `json:"answer,omitempty"`
	Resolved bool   `json:"resolved"`
}

// SpecKitChatMessage stores one turn in the AI Spec Architect conversation
// for a Requirement's Spec Kit workspace.
type SpecKitChatMessage struct {
	ID            string    `json:"id"`
	Role          string    `json:"role"` // user | assistant
	Content       string    `json:"content"`
	Phase         string    `json:"phase,omitempty"`
	Model         string    `json:"model,omitempty"`
	AppliedFields []string  `json:"appliedFields,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
}

// IssueSpecKit captures the full GitHub Spec-Kit lifecycle for one Requirement:
// spec.md -> clarifications -> plan.md -> tasks.md -> signed_off -> implement.
type IssueSpecKit struct {
	IssueID             string                  `json:"issueId"`
	ProjectID           string                  `json:"projectId"`
	Phase               string                  `json:"phase"`  // specify | clarify | plan | tasks | implement
	Status              string                  `json:"status"` // draft | in_review | signed_off
	AutonomyMode        string                  `json:"autonomyMode"`
	DiffBudgetFiles     int                     `json:"diffBudgetFiles"`
	DiffBudgetLOC       int                     `json:"diffBudgetLoc"`
	SpecMD              string                  `json:"specMd"`
	Clarifications      []SpecClarificationItem `json:"clarifications"`
	PlanMD              string                  `json:"planMd"`
	TasksMD             string                  `json:"tasksMd"`
	ConstitutionVersion int                     `json:"constitutionVersion"`
	LockedHoldoutIDs    []string                `json:"lockedHoldoutIds"`
	ChatHistory         []SpecKitChatMessage    `json:"chatHistory"`
	SignedOffBy         int64                   `json:"signedOffBy,omitempty"`
	SignedOffByName     string                  `json:"signedOffByName,omitempty"`
	SignedOffAt         time.Time               `json:"signedOffAt,omitempty"`
	UpdatedBy           int64                   `json:"updatedBy,omitempty"`
	UpdatedAt           time.Time               `json:"updatedAt,omitempty"`
}

// SpecHoldoutCandidate is a suggested blind Holdout Scenario parsed from spec.md
// Acceptance Scenarios for 30-second Tech Lead review & locking.
type SpecHoldoutCandidate struct {
	Key              string `json:"key"`
	Title            string `json:"title"`
	Description      string `json:"description"`
	CheckType        string `json:"checkType"`
	ExpectedContains string `json:"expectedContains"`
	AutonomyTier     string `json:"autonomyTier"`
	AlreadyLocked    bool   `json:"alreadyLocked,omitempty"`
}

// SpecKitSummary aggregates Spec-First readiness for Mission Control.
type SpecKitSummary struct {
	ConstitutionConfigured bool `json:"constitutionConfigured"`
	ConstitutionVersion    int  `json:"constitutionVersion"`
	StrictGateEnabled      bool `json:"strictGateEnabled"`
	TotalSpecs             int  `json:"totalSpecs"`
	SignedOff              int  `json:"signedOff"`
	InReview               int  `json:"inReview"`
	Draft                  int  `json:"draft"`
	LockedHoldouts         int  `json:"lockedHoldouts"`
}
