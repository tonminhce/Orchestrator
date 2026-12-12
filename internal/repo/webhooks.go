package repo

import (
	"agentflow/internal/domain"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm/clause"
)

// WebhooksRepo owns per-project inbound GitLab webhook configuration and
// idempotent delivery audit records.
type WebhooksRepo struct {
	*deps
}

type gitlabWebhookConfigRow struct {
	ProjectID                string     `gorm:"column:project_id;primaryKey;size:64"`
	Enabled                  bool       `gorm:"column:enabled;not null;default:false"`
	SecretTokenHash          string     `gorm:"column:secret_token_hash;size:128;not null;default:''"`
	AutoReworkOnMention      bool       `gorm:"column:auto_rework_on_mention;not null;default:true"`
	AutoRepairOnPipelineFail bool       `gorm:"column:auto_repair_on_pipeline_fail;not null;default:true"`
	MaxPipelineRepairs       int        `gorm:"column:max_pipeline_repairs;not null;default:2"`
	AutoIntakeLabel          string     `gorm:"column:auto_intake_label;size:64;not null;default:'ai-factory'"`
	DefaultWorkflowID        string     `gorm:"column:default_workflow_id;size:128;not null;default:''"`
	AutonomyMode             string     `gorm:"column:autonomy_mode;size:16;not null;default:'show'"`
	UpdatedAt                *time.Time `gorm:"column:updated_at"`
}

func (gitlabWebhookConfigRow) TableName() string { return "gitlab_webhook_configs" }

type gitlabWebhookDeliveryRow struct {
	ID          string     `gorm:"column:id;primaryKey;size:64"`
	ProjectID   string     `gorm:"column:project_id;size:64;not null;uniqueIndex:idx_gitlab_webhook_delivery_key,priority:1;index:idx_gitlab_webhook_deliveries_project,priority:1"`
	DeliveryKey string     `gorm:"column:delivery_key;size:128;not null;uniqueIndex:idx_gitlab_webhook_delivery_key,priority:2"`
	EventType   string     `gorm:"column:event_type;size:64;not null;default:''"`
	Action      string     `gorm:"column:action;size:64;not null;default:''"`
	Status      string     `gorm:"column:status;size:32;not null;default:'received'"`
	Summary     string     `gorm:"column:summary;type:text"`
	IssueID     string     `gorm:"column:issue_id;size:64;not null;default:''"`
	RunID       string     `gorm:"column:run_id;size:64;not null;default:''"`
	MRURL       string     `gorm:"column:mr_url;size:512;not null;default:''"`
	CreatedAt   *time.Time `gorm:"column:created_at;index:idx_gitlab_webhook_deliveries_project,priority:2"`
}

func (gitlabWebhookDeliveryRow) TableName() string { return "gitlab_webhook_deliveries" }

func webhookTimeVal(t *time.Time) time.Time {
	if t == nil {
		return time.Time{}
	}
	return t.UTC()
}

func webhookSecretHash(token string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(token)))
	return hex.EncodeToString(sum[:])
}

func defaultGitLabWebhookConfig(projectID string) domain.GitLabWebhookConfig {
	return domain.GitLabWebhookConfig{
		ProjectID:                projectID,
		Enabled:                  false,
		SecretConfigured:         false,
		AutoReworkOnMention:      true,
		AutoRepairOnPipelineFail: true,
		MaxPipelineRepairs:       2,
		AutoIntakeLabel:          "ai-factory",
		AutonomyMode:             domain.AutonomyShow,
		WebhookPath:              "/api/webhooks/gitlab/" + projectID,
	}
}

func gitlabWebhookConfigFromRow(row gitlabWebhookConfigRow) domain.GitLabWebhookConfig {
	cfg := domain.GitLabWebhookConfig{
		ProjectID:                row.ProjectID,
		Enabled:                  row.Enabled,
		SecretConfigured:         strings.TrimSpace(row.SecretTokenHash) != "",
		AutoReworkOnMention:      row.AutoReworkOnMention,
		AutoRepairOnPipelineFail: row.AutoRepairOnPipelineFail,
		MaxPipelineRepairs:       row.MaxPipelineRepairs,
		AutoIntakeLabel:          strings.TrimSpace(row.AutoIntakeLabel),
		DefaultWorkflowID:        strings.TrimSpace(row.DefaultWorkflowID),
		AutonomyMode:             domain.NormalizeAutonomyMode(row.AutonomyMode),
		WebhookPath:              "/api/webhooks/gitlab/" + row.ProjectID,
		UpdatedAt:                webhookTimeVal(row.UpdatedAt),
	}
	if cfg.MaxPipelineRepairs <= 0 {
		cfg.MaxPipelineRepairs = 2
	}
	if cfg.AutoIntakeLabel == "" {
		cfg.AutoIntakeLabel = "ai-factory"
	}
	return cfg
}

// GitLabWebhookConfig returns the project's GitLab webhook configuration (or
// clean defaults if none has been saved yet).
func (r *WebhooksRepo) GitLabWebhookConfig(projectID string) domain.GitLabWebhookConfig {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return defaultGitLabWebhookConfig("")
	}
	var row gitlabWebhookConfigRow
	if err := r.DB.Where("project_id = ?", projectID).Take(&row).Error; err != nil {
		return defaultGitLabWebhookConfig(projectID)
	}
	return gitlabWebhookConfigFromRow(row)
}

// SaveGitLabWebhookConfig upserts per-project GitLab webhook settings. Passing
// an empty secretToken preserves the existing secret hash; passing clearSecret
// removes it.
func (r *WebhooksRepo) SaveGitLabWebhookConfig(cfg domain.GitLabWebhookConfig, secretToken string, clearSecret bool) (domain.GitLabWebhookConfig, error) {
	projectID := strings.TrimSpace(cfg.ProjectID)
	if projectID == "" {
		return domain.GitLabWebhookConfig{}, fmt.Errorf("projectId is required")
	}
	var existing gitlabWebhookConfigRow
	_ = r.DB.Where("project_id = ?", projectID).Take(&existing).Error
	hash := existing.SecretTokenHash
	if clearSecret {
		hash = ""
	}
	if trimmed := strings.TrimSpace(secretToken); trimmed != "" {
		hash = webhookSecretHash(trimmed)
	}
	maxRepairs := cfg.MaxPipelineRepairs
	if maxRepairs <= 0 {
		maxRepairs = 2
	}
	if maxRepairs > 10 {
		maxRepairs = 10
	}
	label := strings.TrimSpace(cfg.AutoIntakeLabel)
	if label == "" {
		label = "ai-factory"
	}
	now := time.Now().UTC()
	row := gitlabWebhookConfigRow{
		ProjectID:                projectID,
		Enabled:                  cfg.Enabled,
		SecretTokenHash:          hash,
		AutoReworkOnMention:      cfg.AutoReworkOnMention,
		AutoRepairOnPipelineFail: cfg.AutoRepairOnPipelineFail,
		MaxPipelineRepairs:       maxRepairs,
		AutoIntakeLabel:          label,
		DefaultWorkflowID:        strings.TrimSpace(cfg.DefaultWorkflowID),
		AutonomyMode:             domain.NormalizeAutonomyMode(cfg.AutonomyMode),
		UpdatedAt:                &now,
	}
	if err := r.DB.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error; err != nil {
		return domain.GitLabWebhookConfig{}, err
	}
	return gitlabWebhookConfigFromRow(row), nil
}

// VerifyGitLabWebhookToken validates an inbound X-Gitlab-Token header in
// constant time against the project's stored secret hash.
func (r *WebhooksRepo) VerifyGitLabWebhookToken(projectID, token string) (domain.GitLabWebhookConfig, bool) {
	projectID = strings.TrimSpace(projectID)
	token = strings.TrimSpace(token)
	if projectID == "" || token == "" {
		return domain.GitLabWebhookConfig{}, false
	}
	var row gitlabWebhookConfigRow
	if err := r.DB.Where("project_id = ?", projectID).Take(&row).Error; err != nil {
		return domain.GitLabWebhookConfig{}, false
	}
	if !row.Enabled || strings.TrimSpace(row.SecretTokenHash) == "" {
		return gitlabWebhookConfigFromRow(row), false
	}
	got := webhookSecretHash(token)
	if subtle.ConstantTimeCompare([]byte(got), []byte(row.SecretTokenHash)) != 1 {
		return gitlabWebhookConfigFromRow(row), false
	}
	return gitlabWebhookConfigFromRow(row), true
}

// RecordGitLabWebhookDelivery inserts a webhook delivery idempotently. Returns
// inserted=false if (projectId, deliveryKey) was already recorded.
func (r *WebhooksRepo) RecordGitLabWebhookDelivery(d domain.GitLabWebhookDelivery) (bool, error) {
	now := d.CreatedAt
	if now.IsZero() {
		now = time.Now().UTC()
	}
	row := gitlabWebhookDeliveryRow{
		ID:          strings.TrimSpace(d.ID),
		ProjectID:   strings.TrimSpace(d.ProjectID),
		DeliveryKey: strings.TrimSpace(d.DeliveryKey),
		EventType:   strings.TrimSpace(d.EventType),
		Action:      strings.TrimSpace(d.Action),
		Status:      strings.TrimSpace(d.Status),
		Summary:     d.Summary,
		IssueID:     strings.TrimSpace(d.IssueID),
		RunID:       strings.TrimSpace(d.RunID),
		MRURL:       strings.TrimSpace(d.MRURL),
		CreatedAt:   &now,
	}
	if row.Status == "" {
		row.Status = "received"
	}
	res := r.DB.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "project_id"}, {Name: "delivery_key"}},
		DoNothing: true,
	}).Create(&row)
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected == 1, nil
}

// UpdateGitLabWebhookDelivery updates the outcome of a recorded delivery.
func (r *WebhooksRepo) UpdateGitLabWebhookDelivery(id, status, action, summary, issueID, runID, mrURL string) error {
	return r.DB.Model(&gitlabWebhookDeliveryRow{}).Where("id = ?", id).Updates(map[string]any{
		"status":   strings.TrimSpace(status),
		"action":   strings.TrimSpace(action),
		"summary":  summary,
		"issue_id": strings.TrimSpace(issueID),
		"run_id":   strings.TrimSpace(runID),
		"mr_url":   strings.TrimSpace(mrURL),
	}).Error
}

// CountGitLabPipelineRepairs counts prior pipeline-repair deliveries for a run
// so automated CI repair stays bounded.
func (r *WebhooksRepo) CountGitLabPipelineRepairs(projectID, runID string) int {
	var count int64
	_ = r.DB.Model(&gitlabWebhookDeliveryRow{}).
		Where("project_id = ? AND run_id = ? AND action = ?", projectID, runID, "pipeline_repair").
		Count(&count).Error
	return int(count)
}

// GitLabWebhookDeliveries lists the most recent webhook deliveries for a project.
func (r *WebhooksRepo) GitLabWebhookDeliveries(projectID string, limit int) []domain.GitLabWebhookDelivery {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	var rows []gitlabWebhookDeliveryRow
	if err := r.DB.Where("project_id = ?", strings.TrimSpace(projectID)).
		Order("created_at DESC").
		Limit(limit).
		Find(&rows).Error; err != nil {
		return nil
	}
	out := make([]domain.GitLabWebhookDelivery, 0, len(rows))
	for _, row := range rows {
		out = append(out, domain.GitLabWebhookDelivery{
			ID:          row.ID,
			ProjectID:   row.ProjectID,
			DeliveryKey: row.DeliveryKey,
			EventType:   row.EventType,
			Action:      row.Action,
			Status:      row.Status,
			Summary:     row.Summary,
			IssueID:     row.IssueID,
			RunID:       row.RunID,
			MRURL:       row.MRURL,
			CreatedAt:   webhookTimeVal(row.CreatedAt),
		})
	}
	return out
}
