package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

// Approval modes for platform writes and out-of-sandbox writes (external MCP,
// git push, etc.); development operations inside a workspace sandbox run directly.
// confirm  Ask approval: platform drafts execute after user confirmation (default).
// assisted Assist approve: pure AI final review via rule fast-path or an
// independent review model, without creating manual confirmation cards.
// auto     Full access: all drafts execute directly on the platform without approval cards.
const (
	AssistantApprovalConfirm  = "confirm"
	AssistantApprovalAssisted = "assisted"
	AssistantApprovalAuto     = "auto"
)

func normalizeAssistantApprovalMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case AssistantApprovalAssisted:
		return AssistantApprovalAssisted
	case AssistantApprovalAuto:
		return AssistantApprovalAuto
	default:
		return AssistantApprovalConfirm
	}
}

// Check the account attached by the browser against the account that
// authenticated this request. Existing API clients may omit the field.
func requireAssistantApprovalUser(c *gin.Context, currentID, approvalUserID int64) bool {
	if approvalUserID != 0 && approvalUserID != currentID {
		c.JSON(http.StatusConflict, gin.H{"error": "Signed-in account changed; refresh the page and retry"})
		return false
	}
	return true
}

var assistantRiskyToolPattern = regexp.MustCompile(`(_delete|_publish|_dispatch|_start|_cancel|_reject|_run|_restore|_pass|_retry|_pause|_resume|_reopen)$`)

// assistantRiskyToolName reports whether a platform write tool is a dangerous
// operation (delete/publish/dispatch/start). In assisted mode, such tools are
// intercepted at the gateway and converted into drafts.
func assistantRiskyToolName(tool string) bool {
	tool = strings.TrimSpace(tool)
	if tool == "sync_start" {
		return true
	}
	return assistantRiskyToolPattern.MatchString(tool)
}

// assistantDraftRisky retains the legacy tool-name classification. Assisted
// approval uses the independent reviewer instead.
func assistantDraftRisky(d assistantDraft) bool {
	return assistantRiskyToolName(d.Tool)
}

// resolveAssistantDrafts performs two tasks before returning a reply:
//  1. Run dependency prechecks (assistantDraftWarnings) on each draft so reasons
//     guaranteed to fail are shown to the user upfront instead of failing with 409 on save.
//  2. Route by approval mode: confirm keeps all drafts for human confirmation;
//     assisted lets AI/rules make the final decision (approved drafts execute
//     automatically; rejected or conflicting drafts are marked AI-rejected without
//     showing a manual approval card); auto executes automatically. Auto-handled
//     drafts are marked Auto so the frontend renders a read-only execution receipt
//     instead of a pending approval card.
func (h *assistantHandlers) resolveAssistantDrafts(ctx context.Context, user domain.User, projectID string, drafts []assistantDraft, mode string) []assistantDraft {
	out := make([]assistantDraft, 0, len(drafts))
	auto := make([]assistantDraft, 0, len(drafts))
	for _, draft := range drafts {
		// Review receipts are host-generated, never accepted from model output.
		draft.Review = nil
		draft.Decision = ""
		draft.Body = injectAssistantDraftProjectID(draft.Tool, draft.Body, projectID)
		draft.Warnings = h.assistantDraftWarnings(draft)
		if mode == AssistantApprovalAssisted {
			draft.Auto = true
			if len(draft.Warnings) > 0 {
				draft.Review = &assistantApprovalReview{
					Outcome:           "deny",
					RiskLevel:         "medium",
					UserAuthorization: "unknown",
					Model:             assistantApprovalRuleModel,
					Rationale:         truncateRunes(strings.Join(draft.Warnings, "; "), 120),
				}
				draft.Decision = domain.AssistantDraftRejected
				out = append(out, draft)
				continue
			}
			args := map[string]any{"path": draft.Path, "query": draft.Query}
			if len(draft.Body) > 0 {
				var body any
				_ = json.Unmarshal(draft.Body, &body)
				args["body"] = body
			}
			review := reviewAssistantAction(withApprovalActionSource(ctx, approvalSourceBuiltinPlatform), draft.Tool, assistantPublicOperations[draft.Tool].Description, args)
			draft.Review = &review
			if review.allows() {
				auto = append(auto, draft)
				continue
			}
			draft.Decision = domain.AssistantDraftRejected
			out = append(out, draft)
			continue
		}
		// Drafts with warnings (dependency conflicts, unbound agent nodes, etc.
		// that are guaranteed to fail or are incomplete) are downgraded to
		// confirmation cards with warnings even in auto mode.
		if len(draft.Warnings) == 0 && mode == AssistantApprovalAuto {
			draft.Auto = true
			auto = append(auto, draft)
			continue
		}
		out = append(out, draft)
	}
	if len(auto) > 0 {
		applied := h.applyAssistantDrafts(withAssistantExecMode(ctx, assistantExecMode{AutoWrite: true}), user, projectID, auto)
		out = append(out, applied...)
	}
	return out
}

// assistantGlobalSaveTool reports whether the target is a platform-level
// resource not belonging to any project. Projects, business domains, and sync
// configurations do not have a projectId field.
func assistantGlobalSaveTool(tool string) bool {
	switch strings.TrimSpace(tool) {
	case "projects_save", "business_domains_save", "sync_config_save":
		return true
	default:
		return false
	}
}

// injectAssistantDraftProjectID backfills missing projectId and name on save
// drafts. Models sometimes omit these fields (validation only checks them when
// present), while platform save endpoints require them; injecting them before
// auto-execution prevents guaranteed failures. Platform-level resources do not
// belong to the conversation's project: do not inject projectId, and strip any
// projectId mistakenly supplied by the model so the confirmation card does not
// display a new project as "Project: <current project>".
func injectAssistantDraftProjectID(tool string, body json.RawMessage, projectID string) json.RawMessage {
	tool = strings.TrimSpace(tool)
	projectID = strings.TrimSpace(projectID)
	if tool == "assistant_tasks_save" || (!strings.HasSuffix(tool, "_save") && tool != "workflows_clone") || len(body) == 0 {
		return body
	}
	var obj map[string]any
	if json.Unmarshal(body, &obj) != nil || obj == nil {
		return body
	}
	changed := false
	if assistantGlobalSaveTool(tool) {
		if _, exists := obj["projectId"]; exists {
			delete(obj, "projectId")
			changed = true
		}
	} else if projectID != "" {
		if raw, exists := obj["projectId"]; !exists || func() bool { s, _ := raw.(string); return strings.TrimSpace(s) == "" }() {
			obj["projectId"] = projectID
			changed = true
		}
	}
	if raw, exists := obj["name"]; !exists || func() bool { s, _ := raw.(string); return strings.TrimSpace(s) == "" }() {
		if id, _ := obj["id"].(string); strings.TrimSpace(id) != "" {
			obj["name"] = id
			changed = true
		}
	}
	if !changed {
		return body
	}
	out, err := json.Marshal(obj)
	if err != nil {
		return body
	}
	return out
}

// workflowDraftNodeWarnings checks node completeness on workflows_save drafts:
// agent nodes must bind an existing Role, and script nodes must have a script.
// Missing bindings prevent the LOOP from running after save and should be
// surfaced before confirmation instead of failing at runtime.
func (h *assistantHandlers) workflowDraftNodeWarnings(d assistantDraft) []string {
	if len(d.Body) == 0 {
		return nil
	}
	var wf struct {
		ProjectID string                `json:"projectId"`
		Nodes     []domain.WorkflowNode `json:"nodes"`
	}
	if json.Unmarshal(d.Body, &wf) != nil {
		return nil
	}
	var warns []string
	for _, node := range wf.Nodes {
		name := node.Name
		if name == "" {
			name = node.ID
		}
		switch strings.ToLower(strings.TrimSpace(node.Type)) {
		case "", "agent":
			if strings.TrimSpace(node.AgentID) == "" {
				warns = append(warns, fmt.Sprintf("Node %s is an agent node without a bound Role (missing agentId) and cannot run after saving", name))
				continue
			}
			// The static-site build node binds a platform role that has no
			// catalog row; the engine injects it when preview is enabled.
			if domain.IsPreviewBuildNode(node.ID) && domain.IsPreviewBuildAgent(node.AgentID) {
				continue
			}
			role, ok := h.repo.Agent(strings.TrimSpace(node.AgentID))
			if !ok {
				warns = append(warns, fmt.Sprintf("Role %s bound to node %s does not exist; create it first or choose an existing Role", node.AgentID, name))
			} else if strings.TrimSpace(wf.ProjectID) != "" && !workflowCanUseRole(role, wf.ProjectID) {
				warns = append(warns, fmt.Sprintf("Role %q bound to node %s does not belong to the current project and is not shared, so saving will fail; switch to a Role in this project or copy it here first", role.Name, name))
			}
		case "script":
			if strings.TrimSpace(node.Script) == "" {
				warns = append(warns, fmt.Sprintf("Node %s is a script node without script content and cannot run after saving", name))
			}
		case "sop":
			if strings.TrimSpace(node.SOPWorkflowID) == "" {
				warns = append(warns, fmt.Sprintf("Node %s is an sop node without a referenced workflow (missing sopWorkflowId)", name))
			}
		}
	}
	return warns
}

// assistantDraftRefID extracts the target resource id from path, query, or body.
func assistantDraftRefID(d assistantDraft) string {
	for _, value := range []string{
		assistantPathValue(d.Path, "id"),
		assistantPathValue(d.Query, "id"),
		assistantPathValue(d.Path, "workflowId"),
		assistantPathValue(d.Query, "workflowId"),
	} {
		if value != "" {
			return value
		}
	}
	if len(d.Body) == 0 {
		return ""
	}
	var obj map[string]any
	if json.Unmarshal(d.Body, &obj) != nil {
		return ""
	}
	for _, key := range []string{"id", "workflowId"} {
		if v, ok := obj[key].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// assistantDraftWarnings mirrors catalog delete-endpoint reference checks to
// surface dependency conflicts before user confirmation. An empty slice means
// no known conflicts.
func (h *assistantHandlers) assistantDraftWarnings(d assistantDraft) []string {
	if h == nil || h.repo == nil {
		return nil
	}
	if tool := strings.TrimSpace(d.Tool); tool == "workflows_save" {
		if warns := append(h.workflowDraftNodeWarnings(d), workflowDraftGraphWarnings(d.Body)...); len(warns) > 0 {
			return warns
		}
	}
	id := assistantDraftRefID(d)
	if id == "" {
		if strings.HasSuffix(strings.TrimSpace(d.Tool), "_delete") {
			return []string{"Draft is missing target resource id; execution will fail"}
		}
		return nil
	}
	switch strings.TrimSpace(d.Tool) {
	case "projects_delete":
		project, ok := h.repo.Project(id)
		if !ok || project.ArchivedAt != nil {
			return []string{fmt.Sprintf("Project %s does not exist or has already been deleted; execution will fail", id)}
		}
		ph := &projectsHandlers{deps: h.deps}
		if blockers := ph.projectDeleteBlockers(id); len(blockers) > 0 {
			return []string{"Project still has " + strings.Join(blockers, ", ") + "; stop them first or execution will fail"}
		}
		return []string{"Deleting removes the project from the list while preserving requirements, runs, and settings; it can be restored"}
	case "agents_delete":
		agent, ok := h.repo.Agent(id)
		if !ok {
			return []string{fmt.Sprintf("Role %s does not exist; execution will fail", id)}
		}
		out := []string{}
		if agent.Shared {
			out = append(out, "Shared Roles can't be deleted. Unshare it first")
		}
		if names := h.repo.WorkflowNamesUsingAgent(agent); len(names) > 0 {
			out = append(out, fmt.Sprintf("Role is still referenced by %d LOOP(s) (%s); remove those references first", len(names), strings.Join(names, ", ")))
		}
		return out
	case "rules_delete":
		rule, ok := h.repo.Rule(id)
		if !ok {
			return []string{fmt.Sprintf("Rule %s does not exist; execution will fail", id)}
		}
		return sharedAssetWarnings("Rule", rule.Shared, h.agentNamesReferencing("rule", id), "Role")
	case "skills_delete":
		skill, ok := h.repo.Skill(id)
		if !ok {
			return []string{fmt.Sprintf("Skill %s does not exist; execution will fail", id)}
		}
		return sharedAssetWarnings("Skill", skill.Shared, h.agentNamesReferencing("skill", id), "Role")
	case "sandboxes_delete":
		if strings.EqualFold(id, "local") || strings.EqualFold(id, repo.GenericDockerSandboxID) {
			return []string{fmt.Sprintf("Built-in Sandbox %s cannot be deleted", id)}
		}
		item, ok := h.repo.Sandbox(id)
		if !ok {
			return []string{fmt.Sprintf("Sandbox %s does not exist; execution will fail", id)}
		}
		return sharedAssetWarnings("Sandbox", item.Shared, h.workflowNamesReferencingSandbox(id), "LOOP")
	case "workflows_delete":
		return h.workflowDeleteWarnings(id)
	default:
		return nil
	}
}

// workflowDeleteWarnings summarizes conflicts before deleting a LOOP: built-in
// generic templates cannot be deleted, active runs exist, or open issues still
// bind to it.
func (h *assistantHandlers) workflowDeleteWarnings(id string) []string {
	workflow, ok := h.repo.Workflow(id)
	if !ok {
		return []string{fmt.Sprintf("LOOP %s does not exist; execution will fail", id)}
	}
	out := []string{}
	if workflow.Generic {
		out = append(out, "Built-in generic templates cannot be deleted; save a new version directly to customize")
	}
	if running, err := h.repo.ActiveWorkflowRunCount(id); err == nil && running > 0 {
		out = append(out, fmt.Sprintf("This LOOP still has %d active run(s); stop them before deleting", running))
	}
	if boundIssues := h.repo.OpenIssueIDsByWorkflow(id); len(boundIssues) > 0 {
		out = append(out, fmt.Sprintf("This LOOP is still bound to %d open Requirement(s) (%s); rebind them first", len(boundIssues), strings.Join(boundIssues, ", ")))
	}
	return out
}

func sharedAssetWarnings(kind string, shared bool, refNames []string, refKind string) []string {
	out := []string{}
	if shared {
		out = append(out, fmt.Sprintf("Shared %s cannot be deleted; unshare it first", kind))
	}
	if len(refNames) > 0 {
		out = append(out, fmt.Sprintf("%s is still referenced by %d %s(s) (%s); remove those references first", kind, len(refNames), refKind, strings.Join(refNames, ", ")))
	}
	return out
}

func (h *assistantHandlers) agentNamesReferencing(kind, id string) []string {
	var names []string
	for _, agent := range h.repo.Agents() {
		refs := agent.Rules
		if kind == "skill" {
			refs = agent.Skills
		}
		for _, ref := range refs {
			if ref == id {
				names = append(names, agent.Name)
				break
			}
		}
	}
	return names
}

func (h *assistantHandlers) workflowNamesReferencingSandbox(id string) []string {
	id = strings.TrimSpace(id)
	canonicalID := id
	if profile, ok := h.repo.Sandbox(id); ok && strings.TrimSpace(profile.ID) != "" {
		canonicalID = strings.TrimSpace(profile.ID)
	}
	var names []string
	for _, workflow := range h.repo.Workflows() {
		if workflow.AutoSelectSandbox {
			continue
		}
		ref := strings.TrimSpace(workflow.SandboxProfileID)
		if strings.EqualFold(ref, id) || strings.EqualFold(ref, canonicalID) {
			names = append(names, workflow.Name)
		}
	}
	return names
}
