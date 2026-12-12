package domain

import "time"

const (
	MergeQueueModeOrqestra    = "orqestra"
	MergeQueueModeGitLabTrain = "gitlab_train"
)

const (
	MergeQueueStatusQueued    = "queued"
	MergeQueueStatusRebasing  = "rebasing"
	MergeQueueStatusVerifying = "verifying"
	MergeQueueStatusMerging   = "merging"
	MergeQueueStatusConflict  = "conflict"
	MergeQueueStatusResolving = "resolving"
	MergeQueueStatusMerged    = "merged"
	MergeQueueStatusFailed    = "failed"
	MergeQueueStatusCancelled = "cancelled"
)

const (
	MergeQueueCIUnknown = "unknown"
	MergeQueueCIRunning = "running"
	MergeQueueCIPassed  = "passed"
	MergeQueueCIFailed  = "failed"
)

const (
	MergeQueueHoldoutPending = "pending"
	MergeQueueHoldoutPassed  = "passed"
	MergeQueueHoldoutFailed  = "failed"
	MergeQueueHoldoutSkipped = "skipped"
)

// MergeQueueConfig governs how the project's GitLab Speculative Merge Queue
// ("Refinery") sequences approved MRs, runs Holdout verification, and triggers
// Spec-Aware Semantic Conflict Resolution.
type MergeQueueConfig struct {
	ProjectID                string    `json:"projectId"`
	Enabled                  bool      `json:"enabled"`
	Mode                     string    `json:"mode"` // orqestra | gitlab_train
	TargetBranch             string    `json:"targetBranch"`
	AutoEnqueueOnShip        bool      `json:"autoEnqueueOnShip"`
	AutoEnqueueOnApprove     bool      `json:"autoEnqueueOnApprove"`
	RequireHoldoutGreen      bool      `json:"requireHoldoutGreen"`
	RequireCIGreen           bool      `json:"requireCIGreen"`
	SpecAwareConflictResolve bool      `json:"specAwareConflictResolve"`
	MaxConflictRetries       int       `json:"maxConflictRetries"`
	SpeculativeBatchSize     int       `json:"speculativeBatchSize"`
	NotifyTelegram           bool      `json:"notifyTelegram"`
	UpdatedBy                int64     `json:"updatedBy,omitempty"`
	UpdatedAt                time.Time `json:"updatedAt,omitempty"`
}

// DefaultMergeQueueConfig returns safe project defaults (opt-in enabled=false,
// built-in Orqestra queue suitable for GitLab CE/Free, holdout+CI required).
func DefaultMergeQueueConfig(projectID string) MergeQueueConfig {
	return MergeQueueConfig{
		ProjectID:                projectID,
		Enabled:                  false,
		Mode:                     MergeQueueModeOrqestra,
		TargetBranch:             "main",
		AutoEnqueueOnShip:        true,
		AutoEnqueueOnApprove:     false,
		RequireHoldoutGreen:      true,
		RequireCIGreen:           true,
		SpecAwareConflictResolve: true,
		MaxConflictRetries:       2,
		SpeculativeBatchSize:     2,
		NotifyTelegram:           true,
	}
}

// MergeQueueItem represents one Merge Request managed by the Refinery Merge Queue.
type MergeQueueItem struct {
	ID               string    `json:"id"`
	ProjectID        string    `json:"projectId"`
	RepositoryID     string    `json:"repositoryId,omitempty"`
	TargetBranch     string    `json:"targetBranch"`
	IssueID          string    `json:"issueId,omitempty"`
	RunID            string    `json:"runId,omitempty"`
	MRURL            string    `json:"mrUrl"`
	MRProject        string    `json:"mrProject,omitempty"`
	MRIID            int       `json:"mrIid,omitempty"`
	SourceBranch     string    `json:"sourceBranch,omitempty"`
	Title            string    `json:"title"`
	AutonomyTier     string    `json:"autonomyTier"`
	Priority         int       `json:"priority"`
	Position         int       `json:"position"`
	Status           string    `json:"status"`
	CIStatus         string    `json:"ciStatus"`
	HoldoutStatus    string    `json:"holdoutStatus"`
	ConflictFiles    []string  `json:"conflictFiles,omitempty"`
	SpecContext      string    `json:"specContext,omitempty"`
	ConflictAttempts int       `json:"conflictAttempts"`
	LastError        string    `json:"lastError,omitempty"`
	EnqueuedBy       int64     `json:"enqueuedBy,omitempty"`
	EnqueuedAt       time.Time `json:"enqueuedAt"`
	StartedAt        time.Time `json:"startedAt,omitempty"`
	MergedAt         time.Time `json:"mergedAt,omitempty"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

// IsActive reports whether the merge queue item is still in flight.
func (m MergeQueueItem) IsActive() bool {
	switch m.Status {
	case MergeQueueStatusQueued, MergeQueueStatusRebasing, MergeQueueStatusVerifying,
		MergeQueueStatusMerging, MergeQueueStatusConflict, MergeQueueStatusResolving:
		return true
	default:
		return false
	}
}

// MergeQueueSummary aggregates live Refinery queue health for Mission Control
// and project Factory views.
type MergeQueueSummary struct {
	Enabled    bool   `json:"enabled"`
	Mode       string `json:"mode"`
	Queued     int    `json:"queued"`
	Verifying  int    `json:"verifying"`
	Conflict   int    `json:"conflict"`
	Resolving  int    `json:"resolving"`
	Merged24h  int    `json:"merged24h"`
	Failed24h  int    `json:"failed24h"`
	ActiveTotal int   `json:"activeTotal"`
}
