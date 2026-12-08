package repo

import (
	"database/sql"
	"errors"
	"sort"
	"strings"
	"time"

	"agentflow/internal/domain"

	"gorm.io/gorm"
)

// ---------- Issues ----------

// IssueAnalyticsViews loads the columns analytics needs without hydrating the
// full issue payload (clarification, comments, and delivery lock blobs).
func (r *IssuesRepo) IssueAnalyticsViews() []domain.Issue {
	type liteRow struct {
		ID                     string    `gorm:"column:id"`
		ProjectID              string    `gorm:"column:project_id"`
		Title                  string    `gorm:"column:title"`
		Status                 string    `gorm:"column:status"`
		Kind                   string    `gorm:"column:kind"`
		Source                 string    `gorm:"column:source"`
		WorkflowID             string    `gorm:"column:workflow_id"`
		AssigneeUserID         *int64    `gorm:"column:assignee_user_id"`
		ExternalID             string    `gorm:"column:external_id"`
		ExternalURL            string    `gorm:"column:external_url"`
		TapdID                 string    `gorm:"column:tapd_id"`
		ClarificationStartedAt string    `gorm:"column:clarification_started_at"`
		DeliveryState          string    `gorm:"column:delivery_state"`
		CreatedAt              time.Time `gorm:"column:created_at"`
		DeliveryMRURL          string    `gorm:"column:delivery_mr_url"`
		DeliveryMRState        string    `gorm:"column:delivery_mr_state"`
		DeliveryMRs            string    `gorm:"column:delivery_mrs"`
	}
	var rows []liteRow
	if err := r.DB.Table("issues").Select(
		"id", "project_id", "title", "status", "kind", "source", "workflow_id", "assignee_user_id", "external_id", "created_at",
		r.sqlPayloadJSONText("externalRef.externalUrl")+" AS external_url",
		r.sqlPayloadJSONText("tapdId")+" AS tapd_id",
		r.sqlPayloadJSONText("clarification.startedAt")+" AS clarification_started_at",
		r.sqlPayloadJSONText("deliveryState")+" AS delivery_state",
		r.sqlPayloadJSONText("deliveryMrUrl")+" AS delivery_mr_url",
		r.sqlPayloadJSONText("deliveryMrState")+" AS delivery_mr_state",
		r.sqlPayloadJSONText("deliveryMrs")+" AS delivery_mrs",
	).Find(&rows).Error; err != nil {
		return []domain.Issue{}
	}
	out := make([]domain.Issue, 0, len(rows))
	for _, row := range rows {
		issue := domain.Issue{
			ID:              row.ID,
			ProjectID:       row.ProjectID,
			Title:           row.Title,
			Status:          row.Status,
			Kind:            row.Kind,
			Source:          row.Source,
			TapdID:          strings.TrimSpace(row.TapdID),
			WorkflowID:      row.WorkflowID,
			DeliveryState:   strings.TrimSpace(row.DeliveryState),
			DeliveryMRURL:   strings.TrimSpace(row.DeliveryMRURL),
			DeliveryMRState: strings.TrimSpace(row.DeliveryMRState),
			CreatedAt:       row.CreatedAt,
		}
		if row.DeliveryMRs != "" {
			_ = jsonUnmarshal([]byte(row.DeliveryMRs), &issue.DeliveryMRs)
		}
		if started, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(row.ClarificationStartedAt)); err == nil {
			issue.Clarification.StartedAt = started
		}
		if row.AssigneeUserID != nil {
			issue.AssigneeUserID = *row.AssigneeUserID
		}
		extID := strings.TrimSpace(row.ExternalID)
		extURL := strings.TrimSpace(row.ExternalURL)
		if extID != "" || extURL != "" {
			issue.ExternalRef = &domain.ExternalRef{Source: issue.Source, ExternalID: extID, ExternalURL: extURL}
		}
		out = append(out, issue)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func decodeIssueRows(rows []issueRow) []domain.Issue {
	out := make([]domain.Issue, 0, len(rows))
	for _, row := range rows {
		var issue domain.Issue
		if jsonUnmarshal(row.Payload, &issue) != nil {
			continue
		}
		if row.AssigneeUserID != nil {
			issue.AssigneeUserID = *row.AssigneeUserID
		} else {
			issue.AssigneeUserID = 0
		}
		out = append(out, issue)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ProjectID == out[j].ProjectID {
			return out[i].Number > out[j].Number
		}
		return out[i].ProjectID < out[j].ProjectID
	})
	if len(out) == 0 {
		// Match master's wire behavior: serialize an empty result as null instead of [].
		return nil
	}
	return out
}

func dedupeTrimmedIDs(ids []string) []string {
	cleanIDs := make([]string, 0, len(ids))
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		cleanIDs = append(cleanIDs, id)
	}
	return cleanIDs
}

func (r *IssuesRepo) Issues() []domain.Issue {
	var rows []issueRow
	if err := r.DB.Find(&rows).Error; err != nil {
		return []domain.Issue{}
	}
	return decodeIssueRows(rows)
}

// IssueListFilter specifies SQL pushdown filters for IssuesRepo.ListIssues.
type IssueListFilter struct {
	ProjectID        string
	StatusesLower    []string
	SourcesLower     []string
	RestrictProjects bool
	AllowedProjects  []string
}

// ListIssues loads issues matching filter using indexed SQL predicates where
// available, preserving the same ordering and nil-on-empty behavior as Issues().
func (r *IssuesRepo) ListIssues(filter IssueListFilter) []domain.Issue {
	q := r.DB.Model(&issueRow{})
	if p := strings.TrimSpace(filter.ProjectID); p != "" {
		q = q.Where("project_id = ?", p)
	}
	if len(filter.StatusesLower) > 0 {
		q = q.Where("LOWER(COALESCE(status, '')) IN ?", filter.StatusesLower)
	}
	if len(filter.SourcesLower) > 0 {
		q = q.Where("LOWER(COALESCE(source, '')) IN ?", filter.SourcesLower)
	}
	if filter.RestrictProjects {
		if len(filter.AllowedProjects) == 0 {
			q = q.Where("COALESCE(project_id, '') = ''")
		} else {
			q = q.Where("(COALESCE(project_id, '') = '' OR project_id IN ?)", filter.AllowedProjects)
		}
	}
	var rows []issueRow
	if err := q.Find(&rows).Error; err != nil {
		return nil
	}
	return decodeIssueRows(rows)
}

// IssuesByProject returns all issues belonging to projectID using idx_issues_project_status.
func (r *IssuesRepo) IssuesByProject(projectID string) []domain.Issue {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil
	}
	var rows []issueRow
	if err := r.DB.Where("project_id = ?", projectID).Find(&rows).Error; err != nil {
		return nil
	}
	return decodeIssueRows(rows)
}

// IssueProjectIDs returns a map of issue ID -> project ID for the given IDs
// without reading issue payloads.
func (r *IssuesRepo) IssueProjectIDs(ids []string) map[string]string {
	cleanIDs := dedupeTrimmedIDs(ids)
	if len(cleanIDs) == 0 {
		return map[string]string{}
	}
	type liteRow struct {
		ID        string `gorm:"column:id"`
		ProjectID string `gorm:"column:project_id"`
	}
	const chunkSize = 500
	out := make(map[string]string, len(cleanIDs))
	for start := 0; start < len(cleanIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(cleanIDs) {
			end = len(cleanIDs)
		}
		var rows []liteRow
		if err := r.DB.Table("issues").Select("id", "project_id").
			Where("id IN ?", cleanIDs[start:end]).Find(&rows).Error; err != nil {
			continue
		}
		for _, row := range rows {
			out[row.ID] = row.ProjectID
		}
	}
	return out
}

// IssueReferenceViews returns lightweight issue metadata (id, project_id, number,
// title) without reading payload blobs, optionally scoped to projectID.
func (r *IssuesRepo) IssueReferenceViews(projectID string) []domain.Issue {
	type liteRow struct {
		ID        string `gorm:"column:id"`
		ProjectID string `gorm:"column:project_id"`
		Number    int    `gorm:"column:number"`
		Title     string `gorm:"column:title"`
	}
	q := r.DB.Table("issues").Select("id", "project_id", "number", "title")
	if p := strings.TrimSpace(projectID); p != "" {
		q = q.Where("project_id = ?", p)
	}
	var rows []liteRow
	if err := q.Order("project_id ASC, number DESC").Find(&rows).Error; err != nil {
		return nil
	}
	out := make([]domain.Issue, 0, len(rows))
	for _, row := range rows {
		out = append(out, domain.Issue{
			ID:        row.ID,
			ProjectID: row.ProjectID,
			Number:    row.Number,
			Title:     row.Title,
		})
	}
	return out
}

// IssueIDsByClarificationStatus returns issue IDs whose clarification.status
// matches status, ordered by project_id ASC, number DESC without full payload decode.
func (r *IssuesRepo) IssueIDsByClarificationStatus(status string) []string {
	status = strings.TrimSpace(status)
	if status == "" {
		return nil
	}
	var ids []string
	if err := r.DB.Model(&issueRow{}).
		Where(r.sqlPayloadJSONText("clarification.status")+" = ?", status).
		Order("project_id ASC, number DESC").
		Pluck("id", &ids).Error; err != nil {
		return nil
	}
	return ids
}

// HasOpenIssueUsingWorkflow reports whether any non-closed issue references
// workflowID directly via workflow_id or via sopBindings in payload.
func (r *IssuesRepo) HasOpenIssueUsingWorkflow(workflowID string) bool {
	workflowID = strings.TrimSpace(workflowID)
	if workflowID == "" {
		return false
	}
	var count int64
	if err := r.DB.Model(&issueRow{}).
		Where("status <> ? AND workflow_id = ?", "closed", workflowID).
		Limit(1).Count(&count).Error; err == nil && count > 0 {
		return true
	}
	expr := "instr(CAST(payload AS TEXT), ?) > 0"
	if r.isMySQL() {
		expr = "INSTR(CAST(payload AS CHAR), ?) > 0"
	}
	var rows []issueRow
	if err := r.DB.Select("payload").
		Where("status <> ? AND "+expr, "closed", "\"sopBindings\"").
		Find(&rows).Error; err != nil {
		return false
	}
	for _, row := range rows {
		var issue domain.Issue
		if jsonUnmarshal(row.Payload, &issue) != nil {
			continue
		}
		for _, binding := range issue.SOPBindings {
			if binding.WorkflowID == workflowID {
				return true
			}
		}
	}
	return false
}

// OpenIssueIDsByWorkflow returns the IDs of non-closed issues bound to
// workflowID ordered by project_id ASC, number DESC without decoding payloads.
func (r *IssuesRepo) OpenIssueIDsByWorkflow(workflowID string) []string {
	if strings.TrimSpace(workflowID) == "" {
		return nil
	}
	var ids []string
	if err := r.DB.Model(&issueRow{}).
		Where("workflow_id = ? AND status <> ?", workflowID, "closed").
		Order("project_id ASC, number DESC").
		Pluck("id", &ids).Error; err != nil {
		return nil
	}
	return ids
}

// IssueSyncViewsByIDs returns lightweight issue headers for syncIssuesToLatestTask
// without hydrating full issue payloads.
func (r *IssuesRepo) IssueSyncViewsByIDs(ids []string) []domain.Issue {
	cleanIDs := dedupeTrimmedIDs(ids)
	if len(cleanIDs) == 0 {
		return nil
	}
	type liteRow struct {
		ID            string `gorm:"column:id"`
		Status        string `gorm:"column:status"`
		Source        string `gorm:"column:source"`
		LatestTaskID  string `gorm:"column:latest_task_id"`
		DeliveryState string `gorm:"column:delivery_state"`
		ExternalState string `gorm:"column:external_state"`
	}
	const chunkSize = 500
	out := make([]domain.Issue, 0, len(cleanIDs))
	for start := 0; start < len(cleanIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(cleanIDs) {
			end = len(cleanIDs)
		}
		var rows []liteRow
		if err := r.DB.Table("issues").Select(
			"id", "status", "source",
			r.sqlPayloadJSONText("latestTaskId")+" AS latest_task_id",
			r.sqlPayloadJSONText("deliveryState")+" AS delivery_state",
			r.sqlPayloadJSONText("externalRef.externalState")+" AS external_state",
		).Where("id IN ?", cleanIDs[start:end]).Find(&rows).Error; err != nil {
			continue
		}
		for _, row := range rows {
			issue := domain.Issue{
				ID:            row.ID,
				Status:        row.Status,
				Source:        row.Source,
				LatestTaskID:  strings.TrimSpace(row.LatestTaskID),
				DeliveryState: strings.TrimSpace(row.DeliveryState),
			}
			if extState := strings.TrimSpace(row.ExternalState); extState != "" {
				issue.ExternalRef = &domain.ExternalRef{
					Source:        row.Source,
					ExternalState: extState,
				}
			}
			out = append(out, issue)
		}
	}
	return out
}

func (r *IssuesRepo) Issue(id string) (domain.Issue, bool) {
	var row issueRow
	if err := r.DB.Where("id = ?", id).Take(&row).Error; err != nil {
		return domain.Issue{}, false
	}
	var issue domain.Issue
	if jsonUnmarshal(row.Payload, &issue) != nil {
		return domain.Issue{}, false
	}
	if row.AssigneeUserID != nil {
		issue.AssigneeUserID = *row.AssigneeUserID
	} else {
		issue.AssigneeUserID = 0
	}
	return issue, true
}

// preserveIssueDeliveryFields keeps delivery lock metadata when Gongfeng/TAPD sync
// writes an issue snapshot that omitted those fields (race with MR reconcile).
func preserveIssueDeliveryFields(v *domain.Issue, old domain.Issue) {
	if strings.TrimSpace(old.DeliveryState) == "" {
		return
	}
	if strings.TrimSpace(v.DeliveryState) == "" {
		v.DeliveryState = old.DeliveryState
	}
	if strings.TrimSpace(v.DeliveryMRURL) == "" {
		v.DeliveryMRURL = old.DeliveryMRURL
	}
	if strings.TrimSpace(v.DeliveryMRState) == "" {
		v.DeliveryMRState = old.DeliveryMRState
	}
	if len(v.DeliveryMRs) == 0 && domain.SameGongfengMR(v.DeliveryMRURL, old.DeliveryMRURL) {
		v.DeliveryMRs = old.DeliveryMRs
	}
	if v.DeliveryUpdatedAt.IsZero() {
		v.DeliveryUpdatedAt = old.DeliveryUpdatedAt
	}
}

func (r *IssuesRepo) PutIssue(v domain.Issue) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.putIssueLocked(v)
}

// ReserveIssueDispatch holds the issue row lock through task reservation so
// dispatch and the final delete cannot both succeed.
func (r *IssuesRepo) ReserveIssueDispatch(task domain.Task) (domain.Task, bool, error) {
	var stored domain.Task
	var created bool
	err := r.DB.Transaction(func(tx *gorm.DB) error {
		var issue issueRow
		err := r.locking(tx).Select("id").Where("id = ?", task.IssueID).Take(&issue).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrIssueNotFound
		}
		if err != nil {
			return err
		}
		stored, created, err = r.tasks.createTask(tx, task)
		return err
	})
	if err != nil {
		return domain.Task{}, false, err
	}
	return stored, created, nil
}

// PutSyncedIssue refreshes tracker data without changing an existing issue's
// local lifecycle. Reload under the write lock so an edit made after the
// tracker snapshot was read is preserved too.
func (r *IssuesRepo) PutSyncedIssue(v domain.Issue) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.saveIssueLocked(v, true, false)
}

// PatchIssue loads the current row, applies fn, and writes it back under the
// same lock as PutIssue so a clarification job cannot clobber a concurrent save.
func (r *IssuesRepo) PatchIssue(id string, fn func(*domain.Issue) error) (domain.Issue, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return domain.Issue{}, errors.New("issue id is required")
	}
	if fn == nil {
		return domain.Issue{}, errors.New("patch function is required")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	issue, ok := r.Issue(id)
	if !ok {
		return domain.Issue{}, ErrIssueNotFound
	}
	if err := fn(&issue); err != nil {
		return issue, err
	}
	if err := r.saveIssueLocked(issue, false, true); err != nil {
		return issue, err
	}
	stored, ok := r.Issue(id)
	if ok {
		return stored, nil
	}
	return issue, nil
}

func (r *IssuesRepo) putIssueLocked(v domain.Issue) error {
	return r.saveIssueLocked(v, false, false)
}

func (r *IssuesRepo) saveIssueLocked(v domain.Issue, fromSync, existingOnly bool) error {
	v, err := r.prepareIssueForSave(v, fromSync, existingOnly)
	if err != nil {
		return err
	}
	if existingOnly {
		result := r.DB.Model(&issueRow{}).Where("id = ?", v.ID).Updates(issueValues(v))
		if result.Error == nil && result.RowsAffected == 0 {
			return ErrIssueNotFound
		}
		return result.Error
	}
	return r.writeIssue(v)
}

func (r *IssuesRepo) prepareIssueForSave(v domain.Issue, fromSync, existingOnly bool) (domain.Issue, error) {
	now := time.Now().UTC()
	old, ok := r.Issue(v.ID)
	if existingOnly && !ok {
		return v, ErrIssueNotFound
	}
	preserveStatus := fromSync && ok
	if ok {
		if preserveStatus {
			v.Status = old.Status
			v.CloseSource = old.CloseSource
			v.AutomationState = old.AutomationState
		}
		v.CreatedAt = old.CreatedAt
		if v.Number == 0 {
			v.Number = old.Number
		}
		if strings.TrimSpace(v.AutomationState) == "" {
			v.AutomationState = old.AutomationState
			// sopMode=sop lifts the no-LOOP choice, and with it the "ignored"
			// that choice set, as binding or running a LOOP from the page does.
			if old.WithoutSOP() && strings.EqualFold(strings.TrimSpace(v.SOPMode), domain.IssueSOPUse) && v.AutomationState == "ignored" {
				v.AutomationState = "eligible"
			}
		}
		if len(v.Operations) == 0 && len(old.Operations) > 0 {
			v.Operations = old.Operations
		}
		if strings.TrimSpace(v.ConversationSessionID) == "" {
			v.ConversationSessionID = old.ConversationSessionID
		}
		if strings.TrimSpace(v.SOPMode) == "" {
			v.SOPMode = old.SOPMode
		}
		if !old.Clarification.StartedAt.IsZero() && (v.Clarification.StartedAt.IsZero() || v.Clarification.StartedAt.After(old.Clarification.StartedAt)) {
			v.Clarification.StartedAt = old.Clarification.StartedAt
		}
		preserveIssueDeliveryFields(&v, old)
	} else {
		v.CreatedAt = now
		if v.Number == 0 {
			v.Number = 1
			var maxNumber sql.NullInt64
			if err := r.DB.Raw(`SELECT MAX(number) FROM issues WHERE project_id=?`, v.ProjectID).Scan(&maxNumber).Error; err != nil {
				return v, err
			}
			if maxNumber.Valid {
				v.Number = int(maxNumber.Int64) + 1
			}
		}
	}
	if !preserveStatus {
		if v.TrackerClosed() && v.Status != "closed" {
			v.Status = "closed"
			v.CloseSource = "external"
		}
		if v.Status == "closed" {
			if v.CloseSource == "" {
				if ok && old.Status == "closed" {
					v.CloseSource = old.CloseSource
					if v.CloseSource == "" {
						v.CloseSource = "manual" // pre-CloseSource manual close
					}
				} else if v.TrackerClosed() {
					v.CloseSource = "external"
				} else {
					v.CloseSource = "manual"
				}
			}
		} else {
			v.CloseSource = ""
		}
		if v.Status == "done" || v.Status == "closed" || v.Status == "cancelled" || v.GongfengClosed() {
			v.AutomationState = "ignored"
		}
	}
	if v.AssigneeUserID == 0 {
		if project, found := r.projects.Project(v.ProjectID); found {
			v.AssigneeUserID = project.OwnerID
		}
	}
	// Completion is a lifecycle event, not an editable client timestamp. Keep
	// legacy unknown times unknown on ordinary edits, and clear on reopening.
	v.CompletedAt = time.Time{}
	if ok && v.Completed() {
		if old.Completed() {
			v.CompletedAt = old.CompletedAt
		} else {
			v.CompletedAt = now
		}
	}
	if v.WithoutSOP() {
		v.SOPMode = domain.IssueSOPNone
		v.WorkflowID, v.PlaybookID, v.SOPBindings = "", "", nil
		v.AutomationState = "ignored"
	} else {
		v.SOPMode = ""
		bindDefaultWorkflow(&v, r.projectWorkflowID(v.ProjectID), r.projectIssueWorkflowID(v.ProjectID))
	}
	v.UpdatedAt = now
	return v, nil
}

func (r *IssuesRepo) writeIssue(v domain.Issue) error {
	return upsert(r.DB, "issues", issueValues(v))
}

func issueValues(v domain.Issue) map[string]any {
	ext := ""
	if v.ExternalRef != nil {
		ext = v.ExternalRef.ExternalID
	}
	var assignee any
	if v.AssigneeUserID > 0 {
		assignee = v.AssigneeUserID
	}
	return map[string]any{
		"id": v.ID, "project_id": v.ProjectID, "number": v.Number, "title": v.Title,
		"status": v.Status, "kind": v.Kind, "source": v.Source, "workflow_id": v.WorkflowID,
		"assignee_user_id": assignee, "external_id": ext, "payload": mustJSON(v),
		"created_at": timePtr(v.CreatedAt), "updated_at": timePtr(v.UpdatedAt),
	}
}

// ResponsibleUser resolves the explicit issue responsibility first and falls
// back to the project's separately configured owner.
func (r *IssuesRepo) ResponsibleUser(issue domain.Issue) (domain.User, error) {
	userID := issue.AssigneeUserID
	if userID == 0 {
		project, ok := r.projects.Project(issue.ProjectID)
		if !ok || project.OwnerID == 0 {
			return domain.User{}, errors.New("neither the project owner nor a requirement assignee is configured")
		}
		userID = project.OwnerID
	}
	user, ok := r.users.User(userID)
	if !ok {
		return domain.User{}, errors.New("requirement assignee or project owner is not linked to a valid user")
	}
	return user, nil
}

// projectWorkflowID returns the project's configured default LOOP.
// DefaultIssueWorkflow returns the LOOP a new issue of the project would be
// bound to when it is saved without one (see bindDefaultWorkflow).
func (r *IssuesRepo) DefaultIssueWorkflow(projectID, source, kind string) string {
	v := domain.Issue{ProjectID: projectID, Source: source, Kind: kind}
	bindDefaultWorkflow(&v, r.projectWorkflowID(projectID), r.projectIssueWorkflowID(projectID))
	return v.WorkflowID
}

func (r *IssuesRepo) projectWorkflowID(projectID string) string {
	if strings.TrimSpace(projectID) == "" {
		return ""
	}
	if p, ok := payloadOne[domain.Project](r.DB, "projects", projectID); ok {
		return strings.TrimSpace(p.WorkflowID)
	}
	return ""
}

func (r *IssuesRepo) projectIssueWorkflowID(projectID string) string {
	id := ProjectIssueWorkflowID(projectID)
	if id == "" {
		return ""
	}
	if _, ok := payloadOne[domain.WorkflowDefinition](r.DB, "workflows", id); ok {
		return id
	}
	return ""
}

func (r *IssuesRepo) IssueHasTask(issueID string) bool {
	return r.IssueHasTaskForWorkflow(issueID, "")
}

func (r *IssuesRepo) IssueHasTaskForWorkflow(issueID, workflowID string) bool {
	issueID = strings.TrimSpace(issueID)
	if issueID == "" {
		return false
	}
	workflowID = strings.TrimSpace(workflowID)
	for _, task := range r.tasks.TasksByIssueID(issueID) {
		taskWF := strings.TrimSpace(task.WorkflowID)
		// Legacy tasks may not have a workflowId; treat them as already run for this requirement to avoid duplicate scheduled dispatches.
		if workflowID == "" || taskWF == "" || taskWF == workflowID {
			return true
		}
	}
	if workflowID != "" {
		return false
	}
	if issue, ok := r.Issue(issueID); ok && strings.TrimSpace(issue.LatestTaskID) != "" {
		return true
	}
	return false
}

// ---------- Issue comments ----------

func (r *IssuesRepo) Comments(issueID string) []domain.IssueComment {
	out := payloadList[domain.IssueComment](r.DB, "issue_comments", "issue_id = ?", issueID)
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.Before(out[j].CreatedAt) })
	return out
}

func (r *IssuesRepo) PutComment(v domain.IssueComment) error {
	if v.CreatedAt.IsZero() {
		v.CreatedAt = time.Now().UTC()
	}
	return upsert(r.DB, "issue_comments", map[string]any{
		"id": v.ID, "issue_id": v.IssueID, "payload": mustJSON(v), "created_at": timePtr(v.CreatedAt),
	})
}
