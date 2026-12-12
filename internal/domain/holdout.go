package domain

import "time"

const (
	HoldoutSourceManual = "manual"
	HoldoutSourceSpec   = "spec"
	HoldoutSourceReview = "review"
	HoldoutSourceBug    = "bug"

	HoldoutCheckAssertion = "assertion"
	HoldoutCheckHTTP      = "http"
	HoldoutCheckCommand   = "command"
)

// HoldoutScenario is one behavioral verification check stored inside Orqestra
// and isolated from Coder agents during implementation steps.
type HoldoutScenario struct {
	ID               string    `json:"id"`
	ProjectID        string    `json:"projectId"`
	Title            string    `json:"title"`
	Description      string    `json:"description,omitempty"`
	Source           string    `json:"source"` // manual, spec, review, bug
	SourceRef        string    `json:"sourceRef,omitempty"`
	CheckType        string    `json:"checkType"` // assertion, http, command
	TargetURL        string    `json:"targetUrl,omitempty"`
	HTTPMethod       string    `json:"httpMethod,omitempty"`
	ExpectedStatus   int       `json:"expectedStatus,omitempty"`
	ExpectedContains string    `json:"expectedContains,omitempty"`
	Script           string    `json:"script,omitempty"`
	Blind            bool      `json:"blind"`
	Enabled          bool      `json:"enabled"`
	AutonomyTier     string    `json:"autonomyTier,omitempty"` // ship, show, ask
	CreatedBy        int64     `json:"createdBy,omitempty"`
	CreatedAt        time.Time `json:"createdAt"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

// HoldoutCaseResult holds the execution outcome of one holdout scenario.
type HoldoutCaseResult struct {
	ScenarioID      string `json:"scenarioId"`
	Title           string `json:"title"`
	CheckType       string `json:"checkType"`
	Blind           bool   `json:"blind"`
	Passed          bool   `json:"passed"`
	Diagnostic      string `json:"diagnostic,omitempty"`
	BlindDiagnostic string `json:"blindDiagnostic,omitempty"`
	DurationMS      int64  `json:"durationMs"`
}

// HoldoutEvaluation persists one isolated holdout verification run.
type HoldoutEvaluation struct {
	ID          string              `json:"id"`
	ProjectID   string              `json:"projectId"`
	RunID       string              `json:"runId,omitempty"`
	Status      string              `json:"status"` // passed, failed
	Total       int                 `json:"total"`
	Passed      int                 `json:"passed"`
	Failed      int                 `json:"failed"`
	Results     []HoldoutCaseResult `json:"results"`
	TriggeredBy int64               `json:"triggeredBy,omitempty"`
	CreatedAt   time.Time           `json:"createdAt"`
}
