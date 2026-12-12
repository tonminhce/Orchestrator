package repo

import (
	"agentflow/internal/domain"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm/clause"
)

// SpecKitRepo owns Project Constitutions (constitution.md) and per-requirement
// Spec-Kit structured artifacts (spec.md, clarifications, plan.md, tasks.md).
type SpecKitRepo struct {
	*deps
}

type projectConstitutionRow struct {
	ProjectID                    string     `gorm:"column:project_id;primaryKey;size:64"`
	Title                        string     `gorm:"column:title;size:160;not null;default:'Project Constitution'"`
	Content                      string     `gorm:"column:content;type:mediumtext"`
	RequireSignedSpecForDispatch bool       `gorm:"column:require_signed_spec_for_dispatch;not null;default:false"`
	Version                      int        `gorm:"column:version;not null;default:1"`
	UpdatedBy                    int64      `gorm:"column:updated_by;not null;default:0"`
	UpdatedAt                    *time.Time `gorm:"column:updated_at"`
}

func (projectConstitutionRow) TableName() string { return "project_constitutions" }

func (r projectConstitutionRow) toDomain() domain.ProjectConstitution {
	v := r.Version
	if v <= 0 {
		v = 1
	}
	var updated time.Time
	if r.UpdatedAt != nil {
		updated = r.UpdatedAt.UTC()
	}
	return domain.ProjectConstitution{
		ProjectID:                    r.ProjectID,
		Title:                        r.Title,
		Content:                      r.Content,
		RequireSignedSpecForDispatch: r.RequireSignedSpecForDispatch,
		Version:                      v,
		UpdatedBy:                    r.UpdatedBy,
		UpdatedAt:                    updated,
	}
}

type issueSpecKitRow struct {
	IssueID              string     `gorm:"column:issue_id;primaryKey;size:64"`
	ProjectID            string     `gorm:"column:project_id;index:idx_issue_spec_kits_project_status;size:64;not null"`
	Phase                string     `gorm:"column:phase;size:24;not null;default:'specify'"`
	Status               string     `gorm:"column:status;index:idx_issue_spec_kits_project_status;size:24;not null;default:'draft'"`
	AutonomyMode         string     `gorm:"column:autonomy_mode;size:16;not null;default:'show'"`
	DiffBudgetFiles      int        `gorm:"column:diff_budget_files;not null;default:15"`
	DiffBudgetLOC        int        `gorm:"column:diff_budget_loc;not null;default:500"`
	SpecMD               string     `gorm:"column:spec_md;type:mediumtext"`
	ClarificationsJSON   string     `gorm:"column:clarifications_json;type:text"`
	PlanMD               string     `gorm:"column:plan_md;type:mediumtext"`
	TasksMD              string     `gorm:"column:tasks_md;type:mediumtext"`
	ConstitutionVersion  int        `gorm:"column:constitution_version;not null;default:0"`
	LockedHoldoutIDsJSON string     `gorm:"column:locked_holdout_ids_json;type:text"`
	ChatHistoryJSON      string     `gorm:"column:chat_history_json;type:mediumtext"`
	SignedOffBy          int64      `gorm:"column:signed_off_by;not null;default:0"`
	SignedOffByName      string     `gorm:"column:signed_off_by_name;size:128;not null;default:''"`
	SignedOffAt          *time.Time `gorm:"column:signed_off_at"`
	UpdatedBy            int64      `gorm:"column:updated_by;not null;default:0"`
	UpdatedAt            *time.Time `gorm:"column:updated_at"`
}

func (issueSpecKitRow) TableName() string { return "issue_spec_kits" }

func (r issueSpecKitRow) toDomain() domain.IssueSpecKit {
	clarifications := []domain.SpecClarificationItem{}
	if strings.TrimSpace(r.ClarificationsJSON) != "" {
		_ = json.Unmarshal([]byte(r.ClarificationsJSON), &clarifications)
	}
	lockedIDs := []string{}
	if strings.TrimSpace(r.LockedHoldoutIDsJSON) != "" {
		_ = json.Unmarshal([]byte(r.LockedHoldoutIDsJSON), &lockedIDs)
	}
	chatHistory := []domain.SpecKitChatMessage{}
	if strings.TrimSpace(r.ChatHistoryJSON) != "" {
		_ = json.Unmarshal([]byte(r.ChatHistoryJSON), &chatHistory)
	}
	out := domain.IssueSpecKit{
		IssueID:             r.IssueID,
		ProjectID:           r.ProjectID,
		Phase:               normalizeSpecKitPhase(r.Phase),
		Status:              normalizeSpecKitStatus(r.Status),
		AutonomyMode:        normalizeSpecKitAutonomy(r.AutonomyMode),
		DiffBudgetFiles:     r.DiffBudgetFiles,
		DiffBudgetLOC:       r.DiffBudgetLOC,
		SpecMD:              r.SpecMD,
		Clarifications:      clarifications,
		PlanMD:              r.PlanMD,
		TasksMD:             r.TasksMD,
		ConstitutionVersion: r.ConstitutionVersion,
		LockedHoldoutIDs:    lockedIDs,
		ChatHistory:         chatHistory,
		SignedOffBy:         r.SignedOffBy,
		SignedOffByName:     r.SignedOffByName,
		UpdatedBy:           r.UpdatedBy,
	}
	if r.SignedOffAt != nil {
		out.SignedOffAt = r.SignedOffAt.UTC()
	}
	if r.UpdatedAt != nil {
		out.UpdatedAt = r.UpdatedAt.UTC()
	}
	return out
}

func normalizeSpecKitPhase(p string) string {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case domain.SpecKitPhaseClarify, domain.SpecKitPhasePlan, domain.SpecKitPhaseTasks, domain.SpecKitPhaseImplement:
		return strings.ToLower(strings.TrimSpace(p))
	default:
		return domain.SpecKitPhaseSpecify
	}
}

func normalizeSpecKitStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case domain.SpecKitStatusInReview, domain.SpecKitStatusSignedOff:
		return strings.ToLower(strings.TrimSpace(s))
	default:
		return domain.SpecKitStatusDraft
	}
}

func normalizeSpecKitAutonomy(m string) string {
	switch strings.ToLower(strings.TrimSpace(m)) {
	case domain.AutonomyShip, domain.AutonomyAsk:
		return strings.ToLower(strings.TrimSpace(m))
	default:
		return domain.AutonomyShow
	}
}

// ProjectConstitution loads the project's constitution.md (or starter defaults).
func (r *SpecKitRepo) ProjectConstitution(projectID string) (domain.ProjectConstitution, bool) {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return domain.DefaultProjectConstitution(""), false
	}
	var row projectConstitutionRow
	if err := r.DB.Where("project_id = ?", projectID).Take(&row).Error; err != nil {
		return domain.DefaultProjectConstitution(projectID), false
	}
	return row.toDomain(), true
}

// SaveProjectConstitution persists the project's constitution.md and bumps version on change.
func (r *SpecKitRepo) SaveProjectConstitution(c domain.ProjectConstitution) (domain.ProjectConstitution, error) {
	pid := strings.TrimSpace(c.ProjectID)
	if pid == "" {
		return domain.ProjectConstitution{}, errors.New("projectId is required")
	}
	existing, found := r.ProjectConstitution(pid)
	version := 1
	if found {
		version = existing.Version
		if strings.TrimSpace(existing.Content) != strings.TrimSpace(c.Content) {
			version++
		}
	}
	title := strings.TrimSpace(c.Title)
	if title == "" {
		title = "Project Constitution"
	}
	now := time.Now().UTC()
	row := projectConstitutionRow{
		ProjectID:                    pid,
		Title:                        title,
		Content:                      c.Content,
		RequireSignedSpecForDispatch: c.RequireSignedSpecForDispatch,
		Version:                      version,
		UpdatedBy:                    c.UpdatedBy,
		UpdatedAt:                    &now,
	}
	if err := r.DB.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error; err != nil {
		return domain.ProjectConstitution{}, err
	}
	return row.toDomain(), nil
}

// IssueSpecKit loads the saved Spec Kit for issueID.
func (r *SpecKitRepo) IssueSpecKit(issueID string) (domain.IssueSpecKit, bool) {
	var row issueSpecKitRow
	if err := r.DB.Where("issue_id = ?", strings.TrimSpace(issueID)).Take(&row).Error; err != nil {
		return domain.IssueSpecKit{}, false
	}
	return row.toDomain(), true
}

// SaveIssueSpecKit creates or updates the Spec Kit state for one requirement.
func (r *SpecKitRepo) SaveIssueSpecKit(sk domain.IssueSpecKit) (domain.IssueSpecKit, error) {
	issueID := strings.TrimSpace(sk.IssueID)
	projectID := strings.TrimSpace(sk.ProjectID)
	if issueID == "" || projectID == "" {
		return domain.IssueSpecKit{}, errors.New("issueId and projectId are required")
	}
	clarJSON, _ := json.Marshal(sk.Clarifications)
	lockJSON, _ := json.Marshal(sk.LockedHoldoutIDs)
	history := sk.ChatHistory
	if len(history) > 60 {
		history = history[len(history)-60:]
	}
	chatJSON, _ := json.Marshal(history)
	files := sk.DiffBudgetFiles
	if files <= 0 {
		files = 15
	}
	loc := sk.DiffBudgetLOC
	if loc <= 0 {
		loc = 500
	}
	now := time.Now().UTC()
	row := issueSpecKitRow{
		IssueID:              issueID,
		ProjectID:            projectID,
		Phase:                normalizeSpecKitPhase(sk.Phase),
		Status:               normalizeSpecKitStatus(sk.Status),
		AutonomyMode:         normalizeSpecKitAutonomy(sk.AutonomyMode),
		DiffBudgetFiles:      files,
		DiffBudgetLOC:        loc,
		SpecMD:               sk.SpecMD,
		ClarificationsJSON:   string(clarJSON),
		PlanMD:               sk.PlanMD,
		TasksMD:              sk.TasksMD,
		ConstitutionVersion:  sk.ConstitutionVersion,
		LockedHoldoutIDsJSON: string(lockJSON),
		ChatHistoryJSON:      string(chatJSON),
		SignedOffBy:          sk.SignedOffBy,
		SignedOffByName:      strings.TrimSpace(sk.SignedOffByName),
		SignedOffAt:          timePtr(sk.SignedOffAt),
		UpdatedBy:            sk.UpdatedBy,
		UpdatedAt:            &now,
	}
	if err := r.DB.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error; err != nil {
		return domain.IssueSpecKit{}, err
	}
	return row.toDomain(), nil
}

// SpecKitSummary aggregates Constitution & Spec-Kit status across projectIDs.
func (r *SpecKitRepo) SpecKitSummary(projectIDs []string) domain.SpecKitSummary {
	var sum domain.SpecKitSummary
	for _, pid := range projectIDs {
		c, found := r.ProjectConstitution(pid)
		if found {
			sum.ConstitutionConfigured = true
			if c.Version > sum.ConstitutionVersion {
				sum.ConstitutionVersion = c.Version
			}
			if c.RequireSignedSpecForDispatch {
				sum.StrictGateEnabled = true
			}
		}
	}
	var rows []issueSpecKitRow
	q := r.DB.Model(&issueSpecKitRow{})
	if len(projectIDs) == 1 {
		q = q.Where("project_id = ?", projectIDs[0])
	} else if len(projectIDs) > 1 {
		q = q.Where("project_id IN ?", projectIDs)
	}
	_ = q.Find(&rows).Error
	for _, row := range rows {
		sum.TotalSpecs++
		switch normalizeSpecKitStatus(row.Status) {
		case domain.SpecKitStatusSignedOff:
			sum.SignedOff++
		case domain.SpecKitStatusInReview:
			sum.InReview++
		default:
			sum.Draft++
		}
		if strings.TrimSpace(row.LockedHoldoutIDsJSON) != "" {
			var ids []string
			if err := json.Unmarshal([]byte(row.LockedHoldoutIDsJSON), &ids); err == nil {
				sum.LockedHoldouts += len(ids)
			}
		}
	}
	return sum
}
