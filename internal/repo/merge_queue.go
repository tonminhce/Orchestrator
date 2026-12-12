package repo

import (
	"agentflow/internal/domain"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// MergeQueueRepo owns the GitLab Speculative Merge Queue ("Refinery")
// configuration and queued/historical Merge Request items.
type MergeQueueRepo struct {
	*deps
}

type mergeQueueConfigRow struct {
	ProjectID                string     `gorm:"column:project_id;primaryKey;size:64"`
	Enabled                  bool       `gorm:"column:enabled;not null;default:false"`
	Mode                     string     `gorm:"column:mode;size:24;not null;default:'orqestra'"`
	TargetBranch             string     `gorm:"column:target_branch;size:128;not null;default:'main'"`
	AutoEnqueueOnShip        bool       `gorm:"column:auto_enqueue_on_ship;not null;default:true"`
	AutoEnqueueOnApprove     bool       `gorm:"column:auto_enqueue_on_approve;not null;default:false"`
	RequireHoldoutGreen      bool       `gorm:"column:require_holdout_green;not null;default:true"`
	RequireCIGreen           bool       `gorm:"column:require_ci_green;not null;default:true"`
	SpecAwareConflictResolve bool       `gorm:"column:spec_aware_conflict_resolve;not null;default:true"`
	MaxConflictRetries       int        `gorm:"column:max_conflict_retries;not null;default:2"`
	SpeculativeBatchSize     int        `gorm:"column:speculative_batch_size;not null;default:2"`
	NotifyTelegram           bool       `gorm:"column:notify_telegram;not null;default:true"`
	UpdatedBy                int64      `gorm:"column:updated_by;not null;default:0"`
	UpdatedAt                *time.Time `gorm:"column:updated_at"`
}

func (mergeQueueConfigRow) TableName() string { return "merge_queue_configs" }

func (r mergeQueueConfigRow) toDomain() domain.MergeQueueConfig {
	mode := strings.ToLower(strings.TrimSpace(r.Mode))
	if mode != domain.MergeQueueModeGitLabTrain {
		mode = domain.MergeQueueModeOrqestra
	}
	target := strings.TrimSpace(r.TargetBranch)
	if target == "" {
		target = "main"
	}
	retries := r.MaxConflictRetries
	if retries < 0 {
		retries = 0
	}
	batch := r.SpeculativeBatchSize
	if batch <= 0 {
		batch = 1
	}
	var updated time.Time
	if r.UpdatedAt != nil {
		updated = r.UpdatedAt.UTC()
	}
	return domain.MergeQueueConfig{
		ProjectID:                r.ProjectID,
		Enabled:                  r.Enabled,
		Mode:                     mode,
		TargetBranch:             target,
		AutoEnqueueOnShip:        r.AutoEnqueueOnShip,
		AutoEnqueueOnApprove:     r.AutoEnqueueOnApprove,
		RequireHoldoutGreen:      r.RequireHoldoutGreen,
		RequireCIGreen:           r.RequireCIGreen,
		SpecAwareConflictResolve: r.SpecAwareConflictResolve,
		MaxConflictRetries:       retries,
		SpeculativeBatchSize:     batch,
		NotifyTelegram:           r.NotifyTelegram,
		UpdatedBy:                r.UpdatedBy,
		UpdatedAt:                updated,
	}
}

type mergeQueueItemRow struct {
	ID                string     `gorm:"column:id;primaryKey;size:64"`
	ProjectID         string     `gorm:"column:project_id;index:idx_merge_queue_project_status;index:idx_merge_queue_mr;size:64;not null"`
	RepositoryID      string     `gorm:"column:repository_id;size:128;not null;default:''"`
	TargetBranch      string     `gorm:"column:target_branch;size:128;not null;default:'main'"`
	IssueID           string     `gorm:"column:issue_id;size:64;not null;default:''"`
	RunID             string     `gorm:"column:run_id;size:64;not null;default:''"`
	MRURL             string     `gorm:"column:mr_url;size:512;not null;default:''"`
	MRProject         string     `gorm:"column:mr_project;index:idx_merge_queue_mr;size:255;not null;default:''"`
	MRIID             int        `gorm:"column:mr_iid;index:idx_merge_queue_mr;not null;default:0"`
	SourceBranch      string     `gorm:"column:source_branch;size:255;not null;default:''"`
	Title             string     `gorm:"column:title;size:255;not null;default:''"`
	AutonomyTier      string     `gorm:"column:autonomy_tier;size:16;not null;default:'show'"`
	Priority          int        `gorm:"column:priority;not null;default:0"`
	Position          int        `gorm:"column:position;index:idx_merge_queue_project_status;not null;default:0"`
	Status            string     `gorm:"column:status;index:idx_merge_queue_project_status;size:24;not null;default:'queued'"`
	CIStatus          string     `gorm:"column:ci_status;size:32;not null;default:'unknown'"`
	HoldoutStatus     string     `gorm:"column:holdout_status;size:32;not null;default:'pending'"`
	ConflictFilesJSON string     `gorm:"column:conflict_files_json;type:text"`
	SpecContext       string     `gorm:"column:spec_context;type:mediumtext"`
	ConflictAttempts  int        `gorm:"column:conflict_attempts;not null;default:0"`
	LastError         string     `gorm:"column:last_error;type:text"`
	EnqueuedBy        int64      `gorm:"column:enqueued_by;not null;default:0"`
	EnqueuedAt        *time.Time `gorm:"column:enqueued_at"`
	StartedAt         *time.Time `gorm:"column:started_at"`
	MergedAt          *time.Time `gorm:"column:merged_at"`
	UpdatedAt         *time.Time `gorm:"column:updated_at"`
}

func (mergeQueueItemRow) TableName() string { return "merge_queue_items" }

func (r mergeQueueItemRow) toDomain() domain.MergeQueueItem {
	var conflicts []string
	if strings.TrimSpace(r.ConflictFilesJSON) != "" {
		_ = json.Unmarshal([]byte(r.ConflictFilesJSON), &conflicts)
	}
	item := domain.MergeQueueItem{
		ID:               r.ID,
		ProjectID:        r.ProjectID,
		RepositoryID:     r.RepositoryID,
		TargetBranch:     r.TargetBranch,
		IssueID:          r.IssueID,
		RunID:            r.RunID,
		MRURL:            r.MRURL,
		MRProject:        r.MRProject,
		MRIID:            r.MRIID,
		SourceBranch:     r.SourceBranch,
		Title:            r.Title,
		AutonomyTier:     r.AutonomyTier,
		Priority:         r.Priority,
		Position:         r.Position,
		Status:           r.Status,
		CIStatus:         r.CIStatus,
		HoldoutStatus:    r.HoldoutStatus,
		ConflictFiles:    conflicts,
		SpecContext:      r.SpecContext,
		ConflictAttempts: r.ConflictAttempts,
		LastError:        r.LastError,
		EnqueuedBy:       r.EnqueuedBy,
	}
	if r.EnqueuedAt != nil {
		item.EnqueuedAt = r.EnqueuedAt.UTC()
	}
	if r.StartedAt != nil {
		item.StartedAt = r.StartedAt.UTC()
	}
	if r.MergedAt != nil {
		item.MergedAt = r.MergedAt.UTC()
	}
	if r.UpdatedAt != nil {
		item.UpdatedAt = r.UpdatedAt.UTC()
	}
	return item
}

func mergeQueueItemToRow(item domain.MergeQueueItem, now time.Time) mergeQueueItemRow {
	var conflictJSON string
	if len(item.ConflictFiles) > 0 {
		if b, err := json.Marshal(item.ConflictFiles); err == nil {
			conflictJSON = string(b)
		}
	}
	enq := item.EnqueuedAt
	if enq.IsZero() {
		enq = now
	}
	row := mergeQueueItemRow{
		ID:                item.ID,
		ProjectID:         strings.TrimSpace(item.ProjectID),
		RepositoryID:      strings.TrimSpace(item.RepositoryID),
		TargetBranch:      strings.TrimSpace(item.TargetBranch),
		IssueID:           strings.TrimSpace(item.IssueID),
		RunID:             strings.TrimSpace(item.RunID),
		MRURL:             strings.TrimSpace(item.MRURL),
		MRProject:         strings.TrimSpace(item.MRProject),
		MRIID:             item.MRIID,
		SourceBranch:      strings.TrimSpace(item.SourceBranch),
		Title:             strings.TrimSpace(item.Title),
		AutonomyTier:      strings.ToLower(strings.TrimSpace(item.AutonomyTier)),
		Priority:          item.Priority,
		Position:          item.Position,
		Status:            strings.ToLower(strings.TrimSpace(item.Status)),
		CIStatus:          strings.ToLower(strings.TrimSpace(item.CIStatus)),
		HoldoutStatus:     strings.ToLower(strings.TrimSpace(item.HoldoutStatus)),
		ConflictFilesJSON: conflictJSON,
		SpecContext:       item.SpecContext,
		ConflictAttempts:  item.ConflictAttempts,
		LastError:         strings.TrimSpace(item.LastError),
		EnqueuedBy:        item.EnqueuedBy,
		EnqueuedAt:        timePtr(enq),
		StartedAt:         timePtr(item.StartedAt),
		MergedAt:          timePtr(item.MergedAt),
		UpdatedAt:         timePtr(now),
	}
	if row.TargetBranch == "" {
		row.TargetBranch = "main"
	}
	if row.AutonomyTier == "" {
		row.AutonomyTier = domain.AutonomyShow
	}
	if row.Status == "" {
		row.Status = domain.MergeQueueStatusQueued
	}
	if row.CIStatus == "" {
		row.CIStatus = domain.MergeQueueCIUnknown
	}
	if row.HoldoutStatus == "" {
		row.HoldoutStatus = domain.MergeQueueHoldoutPending
	}
	return row
}

func randomMergeQueueID() string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return "mq-" + hex.EncodeToString(b[:])
}

var activeMergeQueueStatuses = []string{
	domain.MergeQueueStatusQueued,
	domain.MergeQueueStatusRebasing,
	domain.MergeQueueStatusVerifying,
	domain.MergeQueueStatusMerging,
	domain.MergeQueueStatusConflict,
	domain.MergeQueueStatusResolving,
}

// MergeQueueConfig returns the project's saved Refinery config or safe defaults.
func (r *MergeQueueRepo) MergeQueueConfig(projectID string) domain.MergeQueueConfig {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return domain.DefaultMergeQueueConfig("")
	}
	var row mergeQueueConfigRow
	if err := r.DB.Where("project_id = ?", projectID).Take(&row).Error; err != nil {
		return domain.DefaultMergeQueueConfig(projectID)
	}
	return row.toDomain()
}

// SaveMergeQueueConfig persists the project's Refinery configuration.
func (r *MergeQueueRepo) SaveMergeQueueConfig(cfg domain.MergeQueueConfig) (domain.MergeQueueConfig, error) {
	projectID := strings.TrimSpace(cfg.ProjectID)
	if projectID == "" {
		return domain.MergeQueueConfig{}, errors.New("projectId is required")
	}
	mode := strings.ToLower(strings.TrimSpace(cfg.Mode))
	if mode != domain.MergeQueueModeGitLabTrain {
		mode = domain.MergeQueueModeOrqestra
	}
	target := strings.TrimSpace(cfg.TargetBranch)
	if target == "" {
		target = "main"
	}
	retries := cfg.MaxConflictRetries
	if retries < 0 {
		retries = 0
	}
	if retries > 10 {
		retries = 10
	}
	batch := cfg.SpeculativeBatchSize
	if batch < 1 {
		batch = 1
	}
	if batch > 10 {
		batch = 10
	}
	now := time.Now().UTC()
	row := mergeQueueConfigRow{
		ProjectID:                projectID,
		Enabled:                  cfg.Enabled,
		Mode:                     mode,
		TargetBranch:             target,
		AutoEnqueueOnShip:        cfg.AutoEnqueueOnShip,
		AutoEnqueueOnApprove:     cfg.AutoEnqueueOnApprove,
		RequireHoldoutGreen:      cfg.RequireHoldoutGreen,
		RequireCIGreen:           cfg.RequireCIGreen,
		SpecAwareConflictResolve: cfg.SpecAwareConflictResolve,
		MaxConflictRetries:       retries,
		SpeculativeBatchSize:     batch,
		NotifyTelegram:           cfg.NotifyTelegram,
		UpdatedBy:                cfg.UpdatedBy,
		UpdatedAt:                &now,
	}
	if err := r.DB.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error; err != nil {
		return domain.MergeQueueConfig{}, err
	}
	return row.toDomain(), nil
}

// EnqueueMergeQueueItem adds a Merge Request to the project's Refinery queue
// idempotently. If an active item for the same MR URL or (mrProject, mrIID)
// already exists in the project, it returns that existing item unchanged.
func (r *MergeQueueRepo) EnqueueMergeQueueItem(item domain.MergeQueueItem) (domain.MergeQueueItem, bool, error) {
	projectID := strings.TrimSpace(item.ProjectID)
	if projectID == "" {
		return domain.MergeQueueItem{}, false, errors.New("projectId is required")
	}
	mrURL := strings.TrimSpace(item.MRURL)
	if mrURL == "" && (strings.TrimSpace(item.MRProject) == "" || item.MRIID <= 0) {
		return domain.MergeQueueItem{}, false, errors.New("mrUrl or mrProject + mrIid is required")
	}
	if strings.TrimSpace(item.Title) == "" {
		item.Title = fmt.Sprintf("MR !%d", item.MRIID)
		if item.MRIID <= 0 {
			item.Title = mrURL
		}
	}
	now := time.Now().UTC()
	var saved domain.MergeQueueItem
	var created bool
	err := r.DB.Transaction(func(tx *gorm.DB) error {
		var existing mergeQueueItemRow
		q := tx.Where("project_id = ? AND status IN ?", projectID, activeMergeQueueStatuses)
		if mrURL != "" {
			q = q.Where("mr_url = ?", mrURL)
		} else {
			q = q.Where("mr_project = ? AND mr_iid = ?", strings.TrimSpace(item.MRProject), item.MRIID)
		}
		if err := q.Take(&existing).Error; err == nil {
			saved = existing.toDomain()
			created = false
			return nil
		}
		var maxPos struct{ MaxPos int }
		_ = tx.Table("merge_queue_items").
			Select("COALESCE(MAX(position), 0) AS max_pos").
			Where("project_id = ? AND status IN ?", projectID, activeMergeQueueStatuses).
			Scan(&maxPos).Error
		if strings.TrimSpace(item.ID) == "" {
			item.ID = randomMergeQueueID()
		}
		item.Position = maxPos.MaxPos + 1
		if item.Status == "" {
			item.Status = domain.MergeQueueStatusQueued
		}
		row := mergeQueueItemToRow(item, now)
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		saved = row.toDomain()
		created = true
		return nil
	})
	return saved, created, err
}

// MergeQueueItems lists Refinery queue items for projectID ordered with active
// items first (by priority DESC, position ASC, enqueued_at ASC) followed by
// recent completed/failed items (by updated_at DESC).
func (r *MergeQueueRepo) MergeQueueItems(projectID string, activeOnly bool, limit int) []domain.MergeQueueItem {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var activeRows []mergeQueueItemRow
	q := r.DB.Where("status IN ?", activeMergeQueueStatuses)
	if pid := strings.TrimSpace(projectID); pid != "" {
		q = q.Where("project_id = ?", pid)
	}
	_ = q.Order("priority DESC, position ASC, enqueued_at ASC").Limit(limit).Find(&activeRows).Error
	out := make([]domain.MergeQueueItem, 0, len(activeRows))
	for _, row := range activeRows {
		out = append(out, row.toDomain())
	}
	if activeOnly || len(out) >= limit {
		return out
	}
	var doneRows []mergeQueueItemRow
	dq := r.DB.Where("status NOT IN ?", activeMergeQueueStatuses)
	if pid := strings.TrimSpace(projectID); pid != "" {
		dq = dq.Where("project_id = ?", pid)
	}
	_ = dq.Order("updated_at DESC").Limit(limit - len(out)).Find(&doneRows).Error
	for _, row := range doneRows {
		out = append(out, row.toDomain())
	}
	return out
}

// MergeQueueItem returns a single merge queue item by ID.
func (r *MergeQueueRepo) MergeQueueItem(id string) (domain.MergeQueueItem, bool) {
	var row mergeQueueItemRow
	if err := r.DB.Where("id = ?", strings.TrimSpace(id)).Take(&row).Error; err != nil {
		return domain.MergeQueueItem{}, false
	}
	return row.toDomain(), true
}

// ActiveMergeQueueItemByMR locates the active Refinery entry matching a GitLab MR.
func (r *MergeQueueRepo) ActiveMergeQueueItemByMR(projectID, mrProject string, mrIID int) (domain.MergeQueueItem, bool) {
	if mrIID <= 0 {
		return domain.MergeQueueItem{}, false
	}
	var row mergeQueueItemRow
	q := r.DB.Where("status IN ? AND mr_iid = ?", activeMergeQueueStatuses, mrIID)
	if pid := strings.TrimSpace(projectID); pid != "" {
		q = q.Where("project_id = ?", pid)
	}
	if mp := strings.TrimSpace(mrProject); mp != "" {
		q = q.Where("mr_project = ?", mp)
	}
	if err := q.Order("updated_at DESC").Take(&row).Error; err != nil {
		return domain.MergeQueueItem{}, false
	}
	return row.toDomain(), true
}

// UpdateMergeQueueItem saves updated state/status/diagnostics for one queue item.
func (r *MergeQueueRepo) UpdateMergeQueueItem(item domain.MergeQueueItem) (domain.MergeQueueItem, error) {
	if strings.TrimSpace(item.ID) == "" {
		return domain.MergeQueueItem{}, errors.New("merge queue item id is required")
	}
	now := time.Now().UTC()
	row := mergeQueueItemToRow(item, now)
	if err := r.DB.Save(&row).Error; err != nil {
		return domain.MergeQueueItem{}, err
	}
	return row.toDomain(), nil
}

// PromoteMergeQueueItem bumps an active item to the front of its project's queue.
func (r *MergeQueueRepo) PromoteMergeQueueItem(id string) (domain.MergeQueueItem, error) {
	var updated domain.MergeQueueItem
	err := r.DB.Transaction(func(tx *gorm.DB) error {
		var row mergeQueueItemRow
		if err := tx.Where("id = ?", strings.TrimSpace(id)).Take(&row).Error; err != nil {
			return err
		}
		var maxPrio struct{ MaxPrio int }
		_ = tx.Table("merge_queue_items").
			Select("COALESCE(MAX(priority), 0) AS max_prio").
			Where("project_id = ? AND status IN ?", row.ProjectID, activeMergeQueueStatuses).
			Scan(&maxPrio).Error
		now := time.Now().UTC()
		row.Priority = maxPrio.MaxPrio + 1
		row.Position = 1
		row.UpdatedAt = &now
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
		updated = row.toDomain()
		return nil
	})
	return updated, err
}

// CancelMergeQueueItem transitions an active queue item to cancelled.
func (r *MergeQueueRepo) CancelMergeQueueItem(id string) (domain.MergeQueueItem, error) {
	item, ok := r.MergeQueueItem(id)
	if !ok {
		return domain.MergeQueueItem{}, gorm.ErrRecordNotFound
	}
	item.Status = domain.MergeQueueStatusCancelled
	return r.UpdateMergeQueueItem(item)
}

// RecentMergedQueueItems returns the latest merged items for a project so
// Spec-Aware Conflict Resolution can reference recently landed baseline specs.
func (r *MergeQueueRepo) RecentMergedQueueItems(projectID string, limit int) []domain.MergeQueueItem {
	if limit <= 0 || limit > 20 {
		limit = 5
	}
	var rows []mergeQueueItemRow
	_ = r.DB.Where("project_id = ? AND status = ?", strings.TrimSpace(projectID), domain.MergeQueueStatusMerged).
		Order("merged_at DESC, updated_at DESC").
		Limit(limit).
		Find(&rows).Error
	out := make([]domain.MergeQueueItem, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.toDomain())
	}
	return out
}

// MergeQueueSummary computes live Refinery queue counts across projectIDs.
func (r *MergeQueueRepo) MergeQueueSummary(projectIDs []string, now time.Time) domain.MergeQueueSummary {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	cutoff24h := now.Add(-24 * time.Hour)
	summary := domain.MergeQueueSummary{Mode: domain.MergeQueueModeOrqestra}

	for _, pid := range projectIDs {
		cfg := r.MergeQueueConfig(pid)
		if cfg.Enabled {
			summary.Enabled = true
			summary.Mode = cfg.Mode
		}
	}

	var rows []mergeQueueItemRow
	q := r.DB.Model(&mergeQueueItemRow{})
	if len(projectIDs) == 1 {
		q = q.Where("project_id = ?", projectIDs[0])
	} else if len(projectIDs) > 1 {
		q = q.Where("project_id IN ?", projectIDs)
	}
	_ = q.Find(&rows).Error
	for _, row := range rows {
		switch row.Status {
		case domain.MergeQueueStatusQueued:
			summary.Queued++
			summary.ActiveTotal++
		case domain.MergeQueueStatusRebasing, domain.MergeQueueStatusVerifying, domain.MergeQueueStatusMerging:
			summary.Verifying++
			summary.ActiveTotal++
		case domain.MergeQueueStatusConflict:
			summary.Conflict++
			summary.ActiveTotal++
		case domain.MergeQueueStatusResolving:
			summary.Resolving++
			summary.ActiveTotal++
		case domain.MergeQueueStatusMerged:
			if row.MergedAt != nil && !row.MergedAt.Before(cutoff24h) {
				summary.Merged24h++
			}
		case domain.MergeQueueStatusFailed:
			if row.UpdatedAt != nil && !row.UpdatedAt.Before(cutoff24h) {
				summary.Failed24h++
			}
		}
	}
	return summary
}
