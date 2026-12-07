package repo

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

// ---------- Tasks ----------

func (r *TasksRepo) Tasks() []domain.Task {
	out := payloadList[domain.Task](r.DB, "tasks", "")
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out
}

// TasksByIssueID loads tasks for issueID using the indexed issue_id column,
// ordered newest first.
func (r *TasksRepo) TasksByIssueID(issueID string) []domain.Task {
	issueID = strings.TrimSpace(issueID)
	if issueID == "" {
		return nil
	}
	out := payloadList[domain.Task](r.DB, "tasks", "issue_id = ?", issueID)
	if len(out) == 0 {
		return nil
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out
}

// TasksByRunID loads tasks linked to runID using the indexed run_id column,
// ordered newest first.
func (r *TasksRepo) TasksByRunID(runID string) []domain.Task {
	runID = strings.TrimSpace(runID)
	if runID == "" {
		return nil
	}
	out := payloadList[domain.Task](r.DB, "tasks", "run_id = ?", runID)
	if len(out) == 0 {
		return nil
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out
}

func (r *TasksRepo) Task(id string) (domain.Task, bool) {
	return payloadOne[domain.Task](r.DB, "tasks", id)
}

// TaskSyncViews returns lightweight task headers (id, issueId, runId, status,
// createdAt) without reading or decoding full payload blobs, for periodic sync.
func (r *TasksRepo) TaskSyncViews() []domain.Task {
	type liteRow struct {
		ID               string     `gorm:"column:id"`
		IssueID          string     `gorm:"column:issue_id"`
		RunID            string     `gorm:"column:run_id"`
		Status           string     `gorm:"column:status"`
		Created          *time.Time `gorm:"column:created_at"`
		PayloadCreatedAt string     `gorm:"column:payload_created_at"`
	}
	var rows []liteRow
	if err := r.DB.Table("tasks").Select(
		"id", "issue_id", "run_id", "status", "created_at",
		r.sqlPayloadJSONText("createdAt")+" AS payload_created_at",
	).Find(&rows).Error; err != nil {
		return nil
	}
	out := make([]domain.Task, 0, len(rows))
	for _, row := range rows {
		var createdAt time.Time
		if ts := strings.TrimSpace(row.PayloadCreatedAt); ts != "" {
			if parsed, err := time.Parse(time.RFC3339Nano, ts); err == nil {
				createdAt = parsed
			}
		}
		if createdAt.IsZero() && row.Created != nil {
			createdAt = row.Created.UTC()
		}
		out = append(out, domain.Task{
			ID:        row.ID,
			IssueID:   row.IssueID,
			RunID:     row.RunID,
			Status:    row.Status,
			CreatedAt: createdAt,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out
}

// TaskByRunID looks up the task linked to runID using the indexed run_id column.
func (r *TasksRepo) TaskByRunID(runID string) (domain.Task, bool) {
	runID = strings.TrimSpace(runID)
	if runID == "" {
		return domain.Task{}, false
	}
	var row taskRow
	if err := r.DB.Select("payload").Where("run_id = ?", runID).Order("created_at DESC").Take(&row).Error; err != nil {
		return domain.Task{}, false
	}
	var out domain.Task
	if json.Unmarshal(row.Payload, &out) != nil {
		return domain.Task{}, false
	}
	return out, true
}

// ReleaseTaskReservation removes an unstarted dispatch so it can be retried.
func (r *TasksRepo) ReleaseTaskReservation(id string) error {
	return r.DB.Where("id = ? AND status = ? AND COALESCE(run_id, '') = ''", id, "queued").Delete(&taskRow{}).Error
}

func (r *TasksRepo) PutTask(v domain.Task) error {
	now := time.Now().UTC()
	if old, ok := r.Task(v.ID); ok {
		v.CreatedAt = old.CreatedAt
	} else {
		v.CreatedAt = now
	}
	v.UpdatedAt = now
	return upsert(r.DB, "tasks", map[string]any{
		"id": v.ID, "issue_id": v.IssueID, "run_id": v.RunID, "status": v.Status,
		"payload": mustJSON(v), "created_at": timePtr(v.CreatedAt), "updated_at": timePtr(v.UpdatedAt),
	})
}

// UpdateTaskStatus reconciles an existing task without re-creating it if its
// issue and execution history were deleted in the meantime.
func (r *TasksRepo) UpdateTaskStatus(v domain.Task, status string) error {
	v.Status, v.UpdatedAt = status, time.Now().UTC()
	return r.DB.Model(&taskRow{}).Where("id = ? AND issue_id = ? AND COALESCE(run_id, '') = ?", v.ID, v.IssueID, v.RunID).
		Updates(map[string]any{"status": v.Status, "payload": mustJSON(v), "updated_at": timePtr(v.UpdatedAt)}).Error
}

// createTask uses the task's primary key as the cross-instance idempotency key.
func (r *TasksRepo) createTask(tx *gorm.DB, v domain.Task) (domain.Task, bool, error) {
	if strings.TrimSpace(v.ID) == "" || strings.TrimSpace(v.IssueID) == "" {
		return domain.Task{}, false, fmt.Errorf("task id and issue id are required")
	}
	now := time.Now().UTC()
	v.CreatedAt, v.UpdatedAt = now, now
	created, err := insertIgnore(tx, "tasks", map[string]any{
		"id": v.ID, "issue_id": v.IssueID, "run_id": v.RunID, "status": v.Status,
		"payload": mustJSON(v), "created_at": timePtr(v.CreatedAt), "updated_at": timePtr(v.UpdatedAt),
	})
	if err == nil && created {
		return v, true, nil
	}
	if err != nil && !errors.Is(err, gorm.ErrDuplicatedKey) {
		return domain.Task{}, false, err
	}
	existing, ok := payloadOne[domain.Task](tx, "tasks", v.ID)
	if !ok {
		return domain.Task{}, false, fmt.Errorf("task reservation was not persisted")
	}
	return existing, false, nil
}

// deleteIssueTasks participates in the issue deletion transaction.
func (r *TasksRepo) deleteIssueTasks(tx *gorm.DB, issueID string) error {
	return tx.Where("issue_id = ?", issueID).Delete(&taskRow{}).Error
}

// IssueHasTasks reports whether the issue was ever dispatched: every LOOP
// dispatch reserves a Task first, and nothing else creates one.
func (r *TasksRepo) IssueHasTasks(issueID string) (bool, error) {
	var n int64
	if err := r.DB.Model(&taskRow{}).Where("issue_id = ?", issueID).Limit(1).Count(&n).Error; err != nil {
		return false, err
	}
	return n > 0, nil
}
