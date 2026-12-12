package domain

import "time"

const (
	GateRoleAuto     = ""
	GateRoleDelivery = "delivery"
	GateRoleManual   = "manual"

	GateOutcomeAutoApproved = "auto_approved"
	GateOutcomeAutoRework   = "auto_rework"
	GateOutcomeWaitHuman    = "wait_human"
)

// DefaultAskPathPatterns are sensitive code/infra paths that always escalate a
// delivery gate to the Ask tier (mandatory CODEOWNERS / human sign-off).
var DefaultAskPathPatterns = []string{
	"migrations/**",
	"**/*.sql",
	"**/auth/**",
	"**/ledger/**",
	"**/billing/**",
	"**/security/**",
	".gitlab-ci.yml",
	"Dockerfile*",
	"docker-compose*.yml",
	"go.mod",
	"package.json",
}

// FactoryPolicy defines per-project Ship / Show / Ask risk thresholds and
// Holdout Verification Gate rules.
type FactoryPolicy struct {
	ProjectID                      string    `json:"projectId"`
	Enabled                        bool      `json:"enabled"`
	MaxAutonomyMode                string    `json:"maxAutonomyMode"` // ship, show, ask
	ShipMaxFiles                   int       `json:"shipMaxFiles"`
	ShipMaxLOC                     int       `json:"shipMaxLoc"`
	ShowMaxFiles                   int       `json:"showMaxFiles"`
	ShowMaxLOC                     int       `json:"showMaxLoc"`
	AskPathPatterns                []string  `json:"askPathPatterns"`
	RequireHoldoutForShip          bool      `json:"requireHoldoutForShip"`
	RequireZeroDeletedTestsForShip bool      `json:"requireZeroDeletedTestsForShip"`
	MaxHoldoutReworks              int       `json:"maxHoldoutReworks"`
	AutoMergeOnShip                bool      `json:"autoMergeOnShip"`
	UpdatedAt                      time.Time `json:"updatedAt,omitempty"`
}

// DefaultFactoryPolicy returns safe, fail-closed defaults for a project:
// Ship is permitted up to 5 files / 150 LOC on non-sensitive paths once the
// project has passing Holdout scenarios; projects with 0 holdouts safely stay
// in Show until holdouts are added or RequireHoldoutForShip is disabled.
func DefaultFactoryPolicy(projectID string) FactoryPolicy {
	patterns := make([]string, len(DefaultAskPathPatterns))
	copy(patterns, DefaultAskPathPatterns)
	return FactoryPolicy{
		ProjectID:                      projectID,
		Enabled:                        true,
		MaxAutonomyMode:                AutonomyShip,
		ShipMaxFiles:                   5,
		ShipMaxLOC:                     150,
		ShowMaxFiles:                   20,
		ShowMaxLOC:                     600,
		AskPathPatterns:                patterns,
		RequireHoldoutForShip:          true,
		RequireZeroDeletedTestsForShip: true,
		MaxHoldoutReworks:              2,
		AutoMergeOnShip:                false,
	}
}

// FactoryDiffSummary captures deterministic git diff stats inspected at a
// Delivery Gate.
type FactoryDiffSummary struct {
	Available        bool     `json:"available"`
	FilesChanged     int      `json:"filesChanged"`
	LinesAdded       int      `json:"linesAdded"`
	LinesDeleted     int      `json:"linesDeleted"`
	TotalLOC         int      `json:"totalLoc"`
	TouchedPaths     []string `json:"touchedPaths,omitempty"`
	SensitivePaths   []string `json:"sensitivePaths,omitempty"`
	DeletedTestLines int      `json:"deletedTestLines,omitempty"`
	AddedTestLines   int      `json:"addedTestLines,omitempty"`
	BinaryFiles      int      `json:"binaryFiles,omitempty"`
}

// FactoryGateDecision records the auditable Holdout + Ship/Show/Ask outcome
// attached to an approval NodeRun.
type FactoryGateDecision struct {
	EffectiveTier       string              `json:"effectiveTier"` // ship, show, ask
	Outcome             string              `json:"outcome"`       // auto_approved, auto_rework, wait_human
	Reasons             []string            `json:"reasons,omitempty"`
	Diff                *FactoryDiffSummary `json:"diff,omitempty"`
	CodeOwners          []string            `json:"codeOwners,omitempty"`
	HoldoutEvaluationID string              `json:"holdoutEvaluationId,omitempty"`
	HoldoutTotal        int                 `json:"holdoutTotal,omitempty"`
	HoldoutPassed       int                 `json:"holdoutPassed,omitempty"`
	HoldoutFailed       int                 `json:"holdoutFailed,omitempty"`
	HoldoutFailedIDs    []string            `json:"holdoutFailedIds,omitempty"`
	AutoMergeStatus     string              `json:"autoMergeStatus,omitempty"` // merged, mwps_set, skipped, failed
	AutoMergeDetail     string              `json:"autoMergeDetail,omitempty"`
	EvaluatedAt         time.Time           `json:"evaluatedAt,omitempty"`
}
