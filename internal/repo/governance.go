package repo

import (
	"agentflow/internal/credcrypt"
	"agentflow/internal/domain"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm/clause"
)

// GovernanceRepo owns per-project GitLab Service Identities (sealed at rest)
// and automation token budget tracking/enforcement.
type GovernanceRepo struct {
	*deps
	users *UsersRepo
}

type projectGovernanceRow struct {
	ProjectID              string     `gorm:"column:project_id;primaryKey;size:64"`
	ServiceIdentityEnabled bool       `gorm:"column:service_identity_enabled;not null;default:false"`
	ServiceAccountName     string     `gorm:"column:service_account_name;size:128;not null;default:''"`
	GitLabHost             string     `gorm:"column:gitlab_host;size:255;not null;default:''"`
	GitLabTokenEnc         string     `gorm:"column:gitlab_token_enc;type:text"`
	AllowedScopes          string     `gorm:"column:allowed_scopes;size:255;not null;default:'write_repository,api'"`
	DailyTokenBudget       int64      `gorm:"column:daily_token_budget;not null;default:0"`
	MonthlyTokenBudget     int64      `gorm:"column:monthly_token_budget;not null;default:0"`
	BudgetAction           string     `gorm:"column:budget_action;size:16;not null;default:'block'"`
	UpdatedBy              int64      `gorm:"column:updated_by;not null;default:0"`
	UpdatedAt              *time.Time `gorm:"column:updated_at"`
}

func (projectGovernanceRow) TableName() string { return "project_governance" }

func governanceAAD(projectID string) string {
	return "project-service-gitlab:" + strings.TrimSpace(projectID)
}

func governanceFromRow(row projectGovernanceRow) domain.ProjectGovernance {
	scopes := strings.TrimSpace(row.AllowedScopes)
	if scopes == "" {
		scopes = "write_repository,api"
	}
	return domain.ProjectGovernance{
		ProjectID:              row.ProjectID,
		ServiceIdentityEnabled: row.ServiceIdentityEnabled,
		ServiceAccountName:     strings.TrimSpace(row.ServiceAccountName),
		GitLabHost:             strings.ToLower(strings.TrimSpace(row.GitLabHost)),
		GitLabTokenConfigured:  strings.TrimSpace(row.GitLabTokenEnc) != "",
		AllowedScopes:          scopes,
		DailyTokenBudget:       row.DailyTokenBudget,
		MonthlyTokenBudget:     row.MonthlyTokenBudget,
		BudgetAction:           domain.NormalizeBudgetAction(row.BudgetAction),
		UpdatedBy:              row.UpdatedBy,
		UpdatedAt:              webhookTimeVal(row.UpdatedAt),
	}
}

// ProjectGovernance returns the governance configuration for projectID (or clean
// defaults if none has been saved yet).
func (r *GovernanceRepo) ProjectGovernance(projectID string) domain.ProjectGovernance {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return domain.DefaultProjectGovernance("")
	}
	var row projectGovernanceRow
	if err := r.DB.Where("project_id = ?", projectID).Take(&row).Error; err != nil {
		return domain.DefaultProjectGovernance(projectID)
	}
	return governanceFromRow(row)
}

// SaveProjectGovernance upserts per-project GitLab Service Identity and token
// budget caps. Raw GitLab tokens are sealed with the platform credcrypt keyring.
func (r *GovernanceRepo) SaveProjectGovernance(g domain.ProjectGovernance, rawToken string, clearToken bool) (domain.ProjectGovernance, error) {
	projectID := strings.TrimSpace(g.ProjectID)
	if projectID == "" {
		return domain.ProjectGovernance{}, fmt.Errorf("projectId is required")
	}
	var existing projectGovernanceRow
	_ = r.DB.Where("project_id = ?", projectID).Take(&existing).Error
	enc := existing.GitLabTokenEnc
	if clearToken {
		enc = ""
	}
	if trimmed := strings.TrimSpace(rawToken); trimmed != "" {
		kr := r.users.credentialKeyring()
		if kr == nil {
			return domain.ProjectGovernance{}, ErrCredentialKeyMissing
		}
		sealed, err := kr.Seal([]byte(trimmed), governanceAAD(projectID))
		if err != nil {
			return domain.ProjectGovernance{}, err
		}
		enc = sealed
	}
	daily := g.DailyTokenBudget
	if daily < 0 {
		daily = 0
	}
	monthly := g.MonthlyTokenBudget
	if monthly < 0 {
		monthly = 0
	}
	scopes := strings.TrimSpace(g.AllowedScopes)
	if scopes == "" {
		scopes = "write_repository,api"
	}
	now := time.Now().UTC()
	row := projectGovernanceRow{
		ProjectID:              projectID,
		ServiceIdentityEnabled: g.ServiceIdentityEnabled,
		ServiceAccountName:     strings.TrimSpace(g.ServiceAccountName),
		GitLabHost:             strings.ToLower(strings.TrimSpace(g.GitLabHost)),
		GitLabTokenEnc:         enc,
		AllowedScopes:          scopes,
		DailyTokenBudget:       daily,
		MonthlyTokenBudget:     monthly,
		BudgetAction:           domain.NormalizeBudgetAction(g.BudgetAction),
		UpdatedBy:              g.UpdatedBy,
		UpdatedAt:              &now,
	}
	if err := r.DB.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error; err != nil {
		return domain.ProjectGovernance{}, err
	}
	return governanceFromRow(row), nil
}

// ProjectServiceGitLabToken opens the sealed GitLab Project Access Token for
// server-side automation (e.g. Ship MWPS auto-merge or scheduled delivery).
func (r *GovernanceRepo) ProjectServiceGitLabToken(projectID string) (host, token string, ok bool) {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return "", "", false
	}
	var row projectGovernanceRow
	if err := r.DB.Where("project_id = ?", projectID).Take(&row).Error; err != nil {
		return "", "", false
	}
	if !row.ServiceIdentityEnabled || strings.TrimSpace(row.GitLabTokenEnc) == "" {
		return "", "", false
	}
	stored := strings.TrimSpace(row.GitLabTokenEnc)
	if credcrypt.IsSealed(stored) {
		kr := r.users.credentialKeyring()
		if kr == nil {
			return "", "", false
		}
		plain, err := kr.Open(stored, governanceAAD(projectID))
		if err != nil || len(plain) == 0 {
			return "", "", false
		}
		return strings.ToLower(strings.TrimSpace(row.GitLabHost)), string(plain), true
	}
	return strings.ToLower(strings.TrimSpace(row.GitLabHost)), stored, true
}

// ProjectTokenSpend aggregates today's (UTC) and this calendar month's (UTC)
// token usage across LOOP runs and scheduled automation stats for projectID.
func (r *GovernanceRepo) ProjectTokenSpend(projectID string, now time.Time) domain.ProjectBudgetStatus {
	projectID = strings.TrimSpace(projectID)
	gov := r.ProjectGovernance(projectID)
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)

	var dailyUsed, monthlyUsed int64

	// 1. Sum token usage from runs in this project since monthStart.
	var runRows []struct {
		UsageJSON []byte     `gorm:"column:usage_json"`
		Created   *time.Time `gorm:"column:created_at"`
		Updated   *time.Time `gorm:"column:updated_at"`
	}
	_ = r.DB.Model(&runRow{}).
		Select("usage_json", "created_at", "updated_at").
		Where("(quota_project_id = ? OR "+r.sqlExecutionContextJSONText("projectId")+" = ?)", projectID, projectID).
		Where("(updated_at >= ? OR created_at >= ?)", monthStart, monthStart).
		Find(&runRows).Error
	for _, rr := range runRows {
		if len(rr.UsageJSON) == 0 {
			continue
		}
		var u domain.TokenUsage
		if err := json.Unmarshal(rr.UsageJSON, &u); err != nil {
			continue
		}
		tot := int64(u.TotalTokens)
		if tot <= 0 {
			tot = int64(u.InputTokens + u.OutputTokens)
		}
		if tot <= 0 {
			continue
		}
		ts := webhookTimeVal(rr.Updated)
		if ts.IsZero() {
			ts = webhookTimeVal(rr.Created)
		}
		if !ts.Before(monthStart) {
			monthlyUsed += tot
		}
		if !ts.Before(dayStart) {
			dailyUsed += tot
		}
	}

	// 2. Include scheduled prompt job execution token stats for this project.
	var statRows []struct {
		TotalTokens int64      `gorm:"column:total_tokens"`
		StartedAt   *time.Time `gorm:"column:started_at"`
	}
	_ = r.DB.Model(&scheduleJobExecutionStatRow{}).
		Select("total_tokens", "started_at").
		Where("project_id = ? AND started_at >= ?", projectID, monthStart).
		Find(&statRows).Error
	for _, sr := range statRows {
		if sr.TotalTokens <= 0 {
			continue
		}
		ts := webhookTimeVal(sr.StartedAt)
		if !ts.Before(monthStart) {
			monthlyUsed += sr.TotalTokens
		}
		if !ts.Before(dayStart) {
			dailyUsed += sr.TotalTokens
		}
	}

	status := domain.ProjectBudgetStatus{
		ProjectID:          projectID,
		DailyTokensUsed:    dailyUsed,
		MonthlyTokensUsed:  monthlyUsed,
		DailyTokenBudget:   gov.DailyTokenBudget,
		MonthlyTokenBudget: gov.MonthlyTokenBudget,
		BudgetAction:       gov.BudgetAction,
	}
	if gov.DailyTokenBudget > 0 {
		status.DailyPercent = float64(dailyUsed) * 100 / float64(gov.DailyTokenBudget)
		if dailyUsed >= gov.DailyTokenBudget {
			status.Exceeded = true
			status.ExceedReason = fmt.Sprintf("Daily token budget exceeded (%d / %d tokens)", dailyUsed, gov.DailyTokenBudget)
		}
	}
	if gov.MonthlyTokenBudget > 0 {
		status.MonthlyPercent = float64(monthlyUsed) * 100 / float64(gov.MonthlyTokenBudget)
		if monthlyUsed >= gov.MonthlyTokenBudget {
			status.Exceeded = true
			if status.ExceedReason == "" {
				status.ExceedReason = fmt.Sprintf("Monthly token budget exceeded (%d / %d tokens)", monthlyUsed, gov.MonthlyTokenBudget)
			}
		}
	}
	return status
}

// CheckProjectAutomationBudget enforces daily/monthly token budget caps for
// automated dispatches when BudgetAction is "block".
func (r *GovernanceRepo) CheckProjectAutomationBudget(projectID string) (domain.ProjectBudgetStatus, error) {
	status := r.ProjectTokenSpend(projectID, time.Now().UTC())
	if status.Exceeded && status.BudgetAction == domain.BudgetActionBlock {
		return status, fmt.Errorf("automation blocked by project token budget: %s", status.ExceedReason)
	}
	return status, nil
}
