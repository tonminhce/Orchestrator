package domain

import "time"

const (
	BudgetActionBlock = "block"
	BudgetActionWarn  = "warn"
)

// NormalizeBudgetAction returns a valid budget enforcement policy.
func NormalizeBudgetAction(raw string) string {
	if raw == BudgetActionWarn {
		return BudgetActionWarn
	}
	return BudgetActionBlock
}

// ProjectGovernance stores a project's GitLab Service Identity (Project/Group
// Access Token sealed at rest) and automation token budget caps.
type ProjectGovernance struct {
	ProjectID              string    `json:"projectId"`
	ServiceIdentityEnabled bool      `json:"serviceIdentityEnabled"`
	ServiceAccountName     string    `json:"serviceAccountName,omitempty"`
	GitLabHost             string    `json:"gitlabHost,omitempty"`
	GitLabTokenConfigured  bool      `json:"gitlabTokenConfigured"`
	AllowedScopes          string    `json:"allowedScopes,omitempty"`
	DailyTokenBudget       int64     `json:"dailyTokenBudget"`
	MonthlyTokenBudget     int64     `json:"monthlyTokenBudget"`
	BudgetAction           string    `json:"budgetAction"` // block | warn
	UpdatedBy              int64     `json:"updatedBy,omitempty"`
	UpdatedAt              time.Time `json:"updatedAt,omitempty"`
}

// DefaultProjectGovernance returns safe default governance settings for projectID.
func DefaultProjectGovernance(projectID string) ProjectGovernance {
	return ProjectGovernance{
		ProjectID:     projectID,
		AllowedScopes: "write_repository,api",
		BudgetAction:  BudgetActionBlock,
	}
}

// ProjectBudgetStatus reports real token consumption against daily/monthly caps.
type ProjectBudgetStatus struct {
	ProjectID          string  `json:"projectId"`
	DailyTokensUsed    int64   `json:"dailyTokensUsed"`
	MonthlyTokensUsed  int64   `json:"monthlyTokensUsed"`
	DailyTokenBudget   int64   `json:"dailyTokenBudget"`
	MonthlyTokenBudget int64   `json:"monthlyTokenBudget"`
	DailyPercent       float64 `json:"dailyPercent"`
	MonthlyPercent     float64 `json:"monthlyPercent"`
	Exceeded           bool    `json:"exceeded"`
	ExceedReason       string  `json:"exceedReason,omitempty"`
	BudgetAction       string  `json:"budgetAction"`
}

// MissionControlRunItem summarizes one live or waiting run on Mission Control.
type MissionControlRunItem struct {
	RunID         string               `json:"runId"`
	ProjectID     string               `json:"projectId"`
	IssueID       string               `json:"issueId,omitempty"`
	Title         string               `json:"title"`
	WorkflowName  string               `json:"workflowName"`
	Status        string               `json:"status"`
	Admission     string               `json:"admissionState,omitempty"`
	ActiveStep    string               `json:"activeStep,omitempty"`
	ReviewerName  string               `json:"reviewerName,omitempty"`
	Overdue       bool                 `json:"overdue,omitempty"`
	GateDecision  *FactoryGateDecision `json:"gateDecision,omitempty"`
	UpdatedAt     time.Time            `json:"updatedAt"`
}

// MissionControlAutonomyCounts tallies Ship / Show / Ask decisions across runs.
type MissionControlAutonomyCounts struct {
	Ship int `json:"ship"`
	Show int `json:"show"`
	Ask  int `json:"ask"`
}

// MissionControlSnapshot is the aggregated real-time payload for Mission Control.
type MissionControlSnapshot struct {
	ProjectID            string                       `json:"projectId,omitempty"`
	GeneratedAt          time.Time                    `json:"generatedAt"`
	PlatformLoad          RunnerLoad                   `json:"platformLoad"`
	PlatformRunLimit      int                          `json:"platformRunLimit"`
	PlatformServerOnline  bool                         `json:"platformServerOnline"`
	RunnersOnline         int                          `json:"runnersOnline"`
	RunnersTotal          int                          `json:"runnersTotal"`
	ActiveRuns            []MissionControlRunItem      `json:"activeRuns"`
	WaitingApprovals      []MissionControlRunItem      `json:"waitingApprovals"`
	OverdueApprovals      int                          `json:"overdueApprovals"`
	FailedRuns24h         int                          `json:"failedRuns24h"`
	BaselineBlockers      []ScheduleJobBlocker         `json:"baselineBlockers"`
	HoldoutScenarios      int                          `json:"holdoutScenarios"`
	HoldoutEvaluations    int                          `json:"holdoutEvaluations"`
	HoldoutPassed         int                          `json:"holdoutPassed"`
	HoldoutCaught         int                          `json:"holdoutCaught"`
	HoldoutCatchRate      float64                      `json:"holdoutCatchRate"`
	AutonomyBreakdown     MissionControlAutonomyCounts `json:"autonomyBreakdown"`
	SharedKnowledgeCount  int                          `json:"sharedKnowledgeCount"`
	WebhooksEnabled       bool                         `json:"webhooksEnabled"`
	RecentDeliveries      []GitLabWebhookDelivery      `json:"recentDeliveries"`
	Governance            ProjectGovernance            `json:"governance"`
	Budget                ProjectBudgetStatus          `json:"budget"`
	MergeQueueSummary     MergeQueueSummary            `json:"mergeQueueSummary"`
	MergeQueueItems       []MergeQueueItem             `json:"mergeQueueItems"`
	SpecKitSummary        SpecKitSummary               `json:"specKitSummary"`
	TelegramBotConfigured bool                         `json:"telegramBotConfigured"`
	TelegramBotID         string                       `json:"telegramBotId,omitempty"`
	TelegramBotName       string                       `json:"telegramBotName,omitempty"`
	TelegramBotHandle     string                       `json:"telegramBotHandle,omitempty"`
	TelegramTargetID      string                       `json:"telegramTargetId,omitempty"`
	TelegramTargetName    string                       `json:"telegramTargetName,omitempty"`
}
