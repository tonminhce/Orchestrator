package repo

import (
	"agentflow/internal/domain"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm/clause"
)

// HoldoutsRepo owns project-scoped In-Platform Holdout Verification scenarios
// and evaluation history.
type HoldoutsRepo struct {
	*deps
}

type holdoutScenarioRow struct {
	ID               string     `gorm:"column:id;primaryKey;size:64"`
	ProjectID        string     `gorm:"column:project_id;size:64;not null;index:idx_holdout_scenarios_project,priority:1"`
	Title            string     `gorm:"column:title;size:255;not null"`
	Description      string     `gorm:"column:description;type:text"`
	Source           string     `gorm:"column:source;size:32;not null;default:'manual'"`
	SourceRef        string     `gorm:"column:source_ref;size:128;not null;default:''"`
	CheckType        string     `gorm:"column:check_type;size:32;not null;default:'assertion'"`
	TargetURL        string     `gorm:"column:target_url;size:512;not null;default:''"`
	HTTPMethod       string     `gorm:"column:http_method;size:16;not null;default:'GET'"`
	ExpectedStatus   int        `gorm:"column:expected_status;not null;default:200"`
	ExpectedContains string     `gorm:"column:expected_contains;type:text"`
	Script           string     `gorm:"column:script;type:text"`
	Blind            bool       `gorm:"column:blind;not null;default:true"`
	Enabled          bool       `gorm:"column:enabled;not null;default:true;index:idx_holdout_scenarios_project,priority:2"`
	AutonomyTier     string     `gorm:"column:autonomy_tier;size:16;not null;default:'show'"`
	CreatedBy        int64      `gorm:"column:created_by;not null;default:0"`
	CreatedAt        *time.Time `gorm:"column:created_at"`
	UpdatedAt        *time.Time `gorm:"column:updated_at;index:idx_holdout_scenarios_project,priority:3"`
}

func (holdoutScenarioRow) TableName() string { return "holdout_scenarios" }

type holdoutEvaluationRow struct {
	ID          string     `gorm:"column:id;primaryKey;size:64"`
	ProjectID   string     `gorm:"column:project_id;size:64;not null;index:idx_holdout_evaluations_project,priority:1"`
	RunID       string     `gorm:"column:run_id;size:64;not null;default:'';index:idx_holdout_evaluations_run,priority:1"`
	Status      string     `gorm:"column:status;size:32;not null;default:'passed'"`
	Total       int        `gorm:"column:total;not null;default:0"`
	Passed      int        `gorm:"column:passed;not null;default:0"`
	Failed      int        `gorm:"column:failed;not null;default:0"`
	ResultsJSON string     `gorm:"column:results_json;type:longtext"`
	TriggeredBy int64      `gorm:"column:triggered_by;not null;default:0"`
	CreatedAt   *time.Time `gorm:"column:created_at;index:idx_holdout_evaluations_project,priority:2;index:idx_holdout_evaluations_run,priority:2"`
}

func (holdoutEvaluationRow) TableName() string { return "holdout_evaluations" }

func holdoutScenarioFromRow(row holdoutScenarioRow) domain.HoldoutScenario {
	return domain.HoldoutScenario{
		ID:               row.ID,
		ProjectID:        row.ProjectID,
		Title:            row.Title,
		Description:      row.Description,
		Source:           row.Source,
		SourceRef:        row.SourceRef,
		CheckType:        row.CheckType,
		TargetURL:        row.TargetURL,
		HTTPMethod:       row.HTTPMethod,
		ExpectedStatus:   row.ExpectedStatus,
		ExpectedContains: row.ExpectedContains,
		Script:           row.Script,
		Blind:            row.Blind,
		Enabled:          row.Enabled,
		AutonomyTier:     domain.NormalizeAutonomyMode(row.AutonomyTier),
		CreatedBy:        row.CreatedBy,
		CreatedAt:        webhookTimeVal(row.CreatedAt),
		UpdatedAt:        webhookTimeVal(row.UpdatedAt),
	}
}

func normalizeHoldoutSource(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case domain.HoldoutSourceSpec, domain.HoldoutSourceReview, domain.HoldoutSourceBug, domain.HoldoutSourceManual:
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return domain.HoldoutSourceManual
	}
}

func normalizeHoldoutCheckType(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case domain.HoldoutCheckHTTP, domain.HoldoutCheckCommand, domain.HoldoutCheckAssertion:
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return domain.HoldoutCheckAssertion
	}
}

// HoldoutScenarios returns all holdout scenarios belonging to projectID.
func (r *HoldoutsRepo) HoldoutScenarios(projectID string, enabledOnly bool) []domain.HoldoutScenario {
	q := r.DB.Where("project_id = ?", strings.TrimSpace(projectID))
	if enabledOnly {
		q = q.Where("enabled = ?", true)
	}
	var rows []holdoutScenarioRow
	if err := q.Order("updated_at DESC, id DESC").Find(&rows).Error; err != nil {
		return nil
	}
	out := make([]domain.HoldoutScenario, 0, len(rows))
	for _, row := range rows {
		out = append(out, holdoutScenarioFromRow(row))
	}
	return out
}

// HoldoutScenario returns a single holdout scenario by ID.
func (r *HoldoutsRepo) HoldoutScenario(id string) (domain.HoldoutScenario, bool) {
	var row holdoutScenarioRow
	if err := r.DB.Where("id = ?", strings.TrimSpace(id)).Take(&row).Error; err != nil {
		return domain.HoldoutScenario{}, false
	}
	return holdoutScenarioFromRow(row), true
}

// PutHoldoutScenario creates or updates one holdout scenario.
func (r *HoldoutsRepo) PutHoldoutScenario(s domain.HoldoutScenario) (domain.HoldoutScenario, error) {
	if strings.TrimSpace(s.ID) == "" || strings.TrimSpace(s.ProjectID) == "" {
		return domain.HoldoutScenario{}, fmt.Errorf("id and projectId are required")
	}
	if strings.TrimSpace(s.Title) == "" {
		return domain.HoldoutScenario{}, fmt.Errorf("title is required")
	}
	now := time.Now().UTC()
	createdAt := s.CreatedAt
	if createdAt.IsZero() {
		createdAt = now
	}
	method := strings.ToUpper(strings.TrimSpace(s.HTTPMethod))
	if method == "" {
		method = "GET"
	}
	expStatus := s.ExpectedStatus
	if expStatus <= 0 {
		expStatus = 200
	}
	row := holdoutScenarioRow{
		ID:               strings.TrimSpace(s.ID),
		ProjectID:        strings.TrimSpace(s.ProjectID),
		Title:            strings.TrimSpace(s.Title),
		Description:      strings.TrimSpace(s.Description),
		Source:           normalizeHoldoutSource(s.Source),
		SourceRef:        strings.TrimSpace(s.SourceRef),
		CheckType:        normalizeHoldoutCheckType(s.CheckType),
		TargetURL:        strings.TrimSpace(s.TargetURL),
		HTTPMethod:       method,
		ExpectedStatus:   expStatus,
		ExpectedContains: s.ExpectedContains,
		Script:           s.Script,
		Blind:            s.Blind,
		Enabled:          s.Enabled,
		AutonomyTier:     domain.NormalizeAutonomyMode(s.AutonomyTier),
		CreatedBy:        s.CreatedBy,
		CreatedAt:        &createdAt,
		UpdatedAt:        &now,
	}
	if err := r.DB.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error; err != nil {
		return domain.HoldoutScenario{}, err
	}
	return holdoutScenarioFromRow(row), nil
}

// DeleteHoldoutScenario removes a scenario within projectID.
func (r *HoldoutsRepo) DeleteHoldoutScenario(projectID, id string) (bool, error) {
	res := r.DB.Where("project_id = ? AND id = ?", strings.TrimSpace(projectID), strings.TrimSpace(id)).Delete(&holdoutScenarioRow{})
	return res.RowsAffected > 0, res.Error
}

// PutHoldoutEvaluation persists an evaluation snapshot.
func (r *HoldoutsRepo) PutHoldoutEvaluation(ev domain.HoldoutEvaluation) error {
	now := ev.CreatedAt
	if now.IsZero() {
		now = time.Now().UTC()
	}
	raw, _ := json.Marshal(ev.Results)
	row := holdoutEvaluationRow{
		ID:          strings.TrimSpace(ev.ID),
		ProjectID:   strings.TrimSpace(ev.ProjectID),
		RunID:       strings.TrimSpace(ev.RunID),
		Status:      strings.TrimSpace(ev.Status),
		Total:       ev.Total,
		Passed:      ev.Passed,
		Failed:      ev.Failed,
		ResultsJSON: string(raw),
		TriggeredBy: ev.TriggeredBy,
		CreatedAt:   &now,
	}
	return r.DB.Create(&row).Error
}

// HoldoutEvaluations lists recent evaluations for a project.
func (r *HoldoutsRepo) HoldoutEvaluations(projectID string, limit int) []domain.HoldoutEvaluation {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	var rows []holdoutEvaluationRow
	if err := r.DB.Where("project_id = ?", strings.TrimSpace(projectID)).
		Order("created_at DESC").
		Limit(limit).
		Find(&rows).Error; err != nil {
		return nil
	}
	out := make([]domain.HoldoutEvaluation, 0, len(rows))
	for _, row := range rows {
		var results []domain.HoldoutCaseResult
		_ = json.Unmarshal([]byte(row.ResultsJSON), &results)
		out = append(out, domain.HoldoutEvaluation{
			ID:          row.ID,
			ProjectID:   row.ProjectID,
			RunID:       row.RunID,
			Status:      row.Status,
			Total:       row.Total,
			Passed:      row.Passed,
			Failed:      row.Failed,
			Results:     results,
			TriggeredBy: row.TriggeredBy,
			CreatedAt:   webhookTimeVal(row.CreatedAt),
		})
	}
	return out
}
