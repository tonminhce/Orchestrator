package engine

import (
	"agentflow/internal/domain"
	"agentflow/internal/factory"
	"agentflow/internal/gitwork"
	"agentflow/internal/holdout"
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// isDeliveryApprovalNode distinguishes terminal delivery/acceptance gates from
// mid-flow plan/spec approval gates. Mid-flow gates with downstream agent or
// sub-LOOP work must never be auto-approved as Ship or blocked by code holdouts.
func isDeliveryApprovalNode(wf domain.WorkflowDefinition, node domain.WorkflowNode) bool {
	switch strings.ToLower(strings.TrimSpace(node.GateRole)) {
	case domain.GateRoleManual:
		return false
	case domain.GateRoleDelivery:
		return true
	}
	hasUpstreamWork := false
	nodeByID := make(map[string]domain.WorkflowNode, len(wf.Nodes))
	for _, n := range wf.Nodes {
		nodeByID[n.ID] = n
	}
	for _, edge := range wf.Edges {
		if edge.Target == node.ID {
			if src, ok := nodeByID[edge.Source]; ok && (src.Type == "agent" || src.Type == "script" || src.Type == "command" || src.Type == "sop") {
				hasUpstreamWork = true
				break
			}
		}
	}
	if !hasUpstreamWork {
		return false
	}
	for id := range descendants(wf, node.ID) {
		if dn, ok := nodeByID[id]; ok && (dn.Type == "agent" || dn.Type == "sop") {
			return false
		}
	}
	return true
}

func approvalReworkTarget(wf domain.WorkflowDefinition, node domain.WorkflowNode) string {
	if t := strings.TrimSpace(node.RejectTo); t != "" {
		return t
	}
	incoming := map[string][]string{}
	nodeType := map[string]string{}
	for _, n := range wf.Nodes {
		nodeType[n.ID] = n.Type
	}
	for _, edge := range wf.Edges {
		incoming[edge.Target] = append(incoming[edge.Target], edge.Source)
	}
	queue := append([]string(nil), incoming[node.ID]...)
	seen := map[string]bool{node.ID: true}
	for len(queue) > 0 {
		curr := queue[0]
		queue = queue[1:]
		if seen[curr] {
			continue
		}
		seen[curr] = true
		if nodeType[curr] == "agent" || nodeType[curr] == "script" || nodeType[curr] == "command" {
			return curr
		}
		queue = append(queue, incoming[curr]...)
	}
	return ""
}

func randomHoldoutEvalID() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return "hev-" + hex.EncodeToString(b[:])
}

// evaluateApprovalFactoryGate executes the In-Platform Holdout Verification
// Suite and deterministic Ship / Show / Ask risk routing at a Delivery Approval
// Gate. Returns true when this method handled the node transition (auto-rework,
// auto-approve Ship, or wait_human with attached GateDecision).
func (e *Engine) evaluateApprovalFactoryGate(ctx context.Context, runID string, wf domain.WorkflowDefinition, node domain.WorkflowNode) bool {
	if !isDeliveryApprovalNode(wf, node) {
		return false
	}
	run, ok := e.repo.RunView(runID)
	if !ok {
		return false
	}
	var issue domain.Issue
	issueProject := ""
	if run.ExecutionContext.IssueID != "" {
		if found, has := e.repo.Issue(run.ExecutionContext.IssueID); has {
			issue = found
			issueProject = found.ProjectID
		}
	}
	projectID := domain.RunProjectID(run, issueProject)
	if projectID == "" {
		return false
	}
	policy := e.repo.FactoryPolicy(projectID)
	if !policy.Enabled {
		return false
	}

	remoteRunner := e.defaultExecutionRunner(run) != ""
	wsDir := e.primaryHoldoutWorkspaceDir(run)
	previewURL := e.runPreviewBaseURL(runID)
	corpus := e.collectHoldoutArtifactCorpus(ctx, run)

	// 1. Run enabled In-Platform Holdout Scenarios (isolated from Coder agent).
	var eval *domain.HoldoutEvaluation
	remoteHoldoutSkipped := false
	holdoutExhausted := false
	if !node.SkipHoldout {
		scenarios := e.repo.HoldoutScenarios(projectID, true)
		var runnable []domain.HoldoutScenario
		for _, sc := range scenarios {
			if remoteRunner && sc.CheckType == domain.HoldoutCheckCommand {
				remoteHoldoutSkipped = true
				continue
			}
			runnable = append(runnable, sc)
		}
		if len(runnable) > 0 {
			results, passed, failed := holdout.Evaluate(ctx, runnable, holdout.Options{
				Corpus:          corpus,
				WorkspaceDir:    wsDir,
				RemoteWorkspace: remoteRunner,
				PreviewURL:      previewURL,
			})
			status := "passed"
			if failed > 0 {
				status = "failed"
			}
			ev := domain.HoldoutEvaluation{
				ID:        randomHoldoutEvalID(),
				ProjectID: projectID,
				RunID:     runID,
				Status:    status,
				Total:     len(results),
				Passed:    passed,
				Failed:    failed,
				Results:   results,
				CreatedAt: time.Now().UTC(),
			}
			// Check previous evaluation BEFORE persisting so we can detect
			// identical repeated holdout failures and stop burning tokens early.
			prevEvals := e.repo.HoldoutEvaluationsByRun(runID, 3)
			if err := e.repo.PutHoldoutEvaluation(ev); err != nil {
				log.Printf("persist holdout evaluation for run %s: %v", runID, err)
			}
			eval = &ev

			if ev.Failed > 0 {
				curFailed := holdout.FailedScenarioIDs(ev)
				repeatedSame := len(prevEvals) > 0 && prevEvals[0].Failed > 0 && sameStringSet(holdout.FailedScenarioIDs(prevEvals[0]), curFailed)
				target := approvalReworkTarget(wf, node)
				maxReworks := policy.MaxHoldoutReworks
				if node.MaxReworks > 0 && node.MaxReworks < maxReworks {
					maxReworks = node.MaxReworks
				}
				canRework := target != "" && run.Nodes[target] != nil && run.Nodes[target].ReworkCount < maxReworks && !repeatedSame
				if canRework {
					blindFeedback := holdout.BlindFeedback(ev)
					reworkDecision := domain.FactoryGateDecision{
						EffectiveTier:       domain.AutonomyAsk,
						Outcome:             domain.GateOutcomeAutoRework,
						Reasons:             []string{fmt.Sprintf("Holdout Verification failed (%d/%d passed); auto-reworking upstream step %q with blind diagnostics", ev.Passed, ev.Total, target)},
						HoldoutEvaluationID: ev.ID,
						HoldoutTotal:        ev.Total,
						HoldoutPassed:       ev.Passed,
						HoldoutFailed:       ev.Failed,
						HoldoutFailedIDs:    curFailed,
						EvaluatedAt:         time.Now().UTC(),
					}
					e.updateRun(runID, func(r *domain.Run) {
						if nr := r.Nodes[node.ID]; nr != nil {
							nr.GateDecision = &reworkDecision
						}
						e.event(r, node.ID, "holdout.rework", fmt.Sprintf("Holdout Verification failed (%d/%d passed); sending blind feedback to %s", ev.Passed, ev.Total, target))
					})
					req := domain.RejectRequest{
						NodeID:   node.ID,
						TargetID: target,
						Reason:   blindFeedback,
						Context:  blindFeedback,
					}
					if err := e.Reject(runID, req); err == nil {
						return true
					} else {
						log.Printf("holdout auto-rework reject run %s node %s: %v", runID, node.ID, err)
					}
				}
				holdoutExhausted = true
			}
		}
	}

	// 2. Inspect deterministic git diff & .gitlab/CODEOWNERS.
	diff := e.collectRunFactoryDiff(ctx, run, policy.AskPathPatterns)
	codeOwners := e.collectRunCodeOwners(run, diff.TouchedPaths)
	opts := factory.ClassifyOptions{
		IssueLabels:          issueLabelsFromDescriptionOrMeta(issue),
		UpstreamStruggled:    upstreamNodesStruggled(wf, run, node.ID),
		HoldoutExhausted:     holdoutExhausted,
		RemoteHoldoutSkipped: remoteHoldoutSkipped,
	}
	decision := factory.ClassifyGate(policy, diff, eval, codeOwners, opts)
	if holdoutExhausted {
		decision.Reasons = append(decision.Reasons, "Escalated to Ask: Holdout rework budget exhausted or identical failure repeated")
	}

	// 3. Execute Ship Auto-Approve (+ optional opt-in GitLab MWPS auto-merge).
	if decision.Outcome == domain.GateOutcomeAutoApproved && decision.EffectiveTier == domain.AutonomyShip {
		if policy.AutoMergeOnShip {
			if e.AutoMergeShipMR != nil {
				status, detail, err := e.AutoMergeShipMR(ctx, run)
				if err != nil {
					// Fail safe: downgrade from Ship to Show so a human handles the merge error.
					decision.AutoMergeStatus = "failed"
					decision.AutoMergeDetail = err.Error()
					decision.EffectiveTier = domain.AutonomyShow
					decision.Outcome = domain.GateOutcomeWaitHuman
					decision.Reasons = append(decision.Reasons, "GitLab Auto-Merge (MWPS) failed: "+err.Error())
				} else {
					decision.AutoMergeStatus = status
					decision.AutoMergeDetail = detail
				}
			} else {
				decision.AutoMergeStatus = "skipped"
				decision.AutoMergeDetail = "Auto-merge handler not wired"
			}
		}
		if decision.Outcome == domain.GateOutcomeAutoApproved {
			e.updateRun(runID, func(r *domain.Run) {
				nr := r.Nodes[node.ID]
				if nr == nil {
					return
				}
				nr.Status = "succeeded"
				nr.RecoveryState = domain.RunRecoveryNone
				nr.GateDecision = &decision
				nr.FinishedAt = time.Now().UTC()
				msg := fmt.Sprintf("[SHIP] Auto-approved (%d/%d holdouts passed)", decision.HoldoutPassed, decision.HoldoutTotal)
				if decision.Diff != nil && decision.Diff.Available {
					msg += fmt.Sprintf(" · %d files (+%d/-%d LOC)", decision.Diff.FilesChanged, decision.Diff.LinesAdded, decision.Diff.LinesDeleted)
				}
				if decision.AutoMergeStatus == "mwps_set" || decision.AutoMergeStatus == "merged" {
					msg += " · GitLab Auto-Merge scheduled"
				}
				e.event(r, node.ID, "gate.auto_approved", msg)
			})
			if e.OnShipAutoApproved != nil {
				go e.OnShipAutoApproved(run, node, decision)
			}
			return true
		}
	}

	// 4. Park at Human Approval Gate (Show / Ask) with full Evidence Bundle attached.
	tierTag := strings.ToUpper(decision.EffectiveTier)
	reason := fmt.Sprintf("[%s] Waiting for approval", tierTag)
	if len(decision.Reasons) > 0 {
		reason += ": " + decision.Reasons[0]
	} else if why := domain.ApprovalWaitReason(run, node.ID); why != "" {
		reason += ": " + why
	}
	e.updateRun(runID, func(r *domain.Run) {
		nr := r.Nodes[node.ID]
		if nr == nil {
			return
		}
		nr.Status = "waiting_approval"
		nr.RecoveryState = domain.RunRecoveryNone
		nr.GateDecision = &decision
		nr.FinishedAt = time.Now().UTC()
		if holdoutExhausted {
			e.event(r, node.ID, "holdout.escalated", reason)
		}
		e.event(r, node.ID, "gate.waiting", reason)
	})
	if e.OnGateWaitingHuman != nil {
		go e.OnGateWaitingHuman(run, node, decision)
	}
	return true
}

func (e *Engine) primaryHoldoutWorkspaceDir(run domain.Run) string {
	root := e.RunWorkspace(run.ID)
	if root == "" {
		return ""
	}
	for _, rc := range run.RepositoryContexts() {
		if strings.TrimSpace(rc.LocalPath) != "" {
			if info, err := os.Stat(rc.LocalPath); err == nil && info.IsDir() {
				return rc.LocalPath
			}
		}
		sub := filepath.Join(root, "repos", safeDirName(rc.Name))
		if info, err := os.Stat(sub); err == nil && info.IsDir() {
			return sub
		}
	}
	repoSub := filepath.Join(root, "repo")
	if info, err := os.Stat(repoSub); err == nil && info.IsDir() {
		return repoSub
	}
	if info, err := os.Stat(root); err == nil && info.IsDir() {
		return root
	}
	return ""
}

func (e *Engine) runPreviewBaseURL(runID string) string {
	if prev, ok := e.repo.PreviewByRun(runID); ok {
		if u := strings.TrimSpace(prev.BackendURL); u != "" {
			return u
		}
	}
	return ""
}

func (e *Engine) readRunArtifactText(ctx context.Context, runID string, art domain.Artifact) string {
	if strings.TrimSpace(art.Content) != "" {
		return art.Content
	}
	if strings.TrimSpace(art.ID) == "" {
		return ""
	}
	_, body, err := e.repo.OpenArtifactContent(ctx, runID, art.ID)
	if err != nil || body == nil {
		return ""
	}
	defer body.Close()
	data, _ := io.ReadAll(io.LimitReader(body, 512<<10))
	return string(data)
}

func (e *Engine) collectHoldoutArtifactCorpus(ctx context.Context, run domain.Run) string {
	var sb strings.Builder
	for _, nr := range run.Nodes {
		if nr != nil && strings.TrimSpace(nr.Output) != "" {
			sb.WriteString(nr.Output)
			sb.WriteString("\n")
		}
	}
	for _, art := range run.Artifacts {
		if content := strings.TrimSpace(e.readRunArtifactText(ctx, run.ID, art)); content != "" {
			sb.WriteString(content)
			sb.WriteString("\n")
		}
	}
	return sb.String()
}

func (e *Engine) collectRunFactoryDiff(ctx context.Context, run domain.Run, askPatterns []string) domain.FactoryDiffSummary {
	var allFiles []gitwork.PatchFileSummary
	foundWorkspaceBaseline := false

	// 1. Inspect live workspace repository checkout(s) against recorded baseline.
	candidateDirs := e.runGitRepoDirs(run)
	for _, dir := range candidateDirs {
		if files, ok, err := gitwork.PatchFiles(dir); err == nil && ok {
			foundWorkspaceBaseline = true
			allFiles = append(allFiles, files...)
		}
	}
	if foundWorkspaceBaseline {
		return factory.SummarizePatchFiles(allFiles, askPatterns)
	}

	// 2. Fall back to stored repository-patch artifacts (works for remote runners & tests).
	foundArtifact := false
	for _, art := range run.Artifacts {
		if art.Name != "repository-patch" && !strings.HasSuffix(art.Name, "/repository-patch") {
			continue
		}
		content := strings.TrimSpace(e.readRunArtifactText(ctx, run.ID, art))
		if content == "" {
			continue
		}
		foundArtifact = true
		if looksLikeGitDiff(content) {
			allFiles = append(allFiles, parseUnifiedDiffFiles([]byte(content))...)
		} else {
			allFiles = append(allFiles, parseRenderedPatchInventory(content)...)
		}
	}
	if foundArtifact {
		return factory.SummarizePatchFiles(allFiles, askPatterns)
	}
	return domain.FactoryDiffSummary{Available: false}
}

func (e *Engine) runGitRepoDirs(run domain.Run) []string {
	var dirs []string
	seen := map[string]bool{}
	add := func(d string) {
		d = strings.TrimSpace(d)
		if d == "" || seen[d] {
			return
		}
		if info, err := os.Stat(d); err == nil && info.IsDir() {
			seen[d] = true
			dirs = append(dirs, d)
		}
	}
	root := e.RunWorkspace(run.ID)
	for _, rc := range run.RepositoryContexts() {
		add(rc.LocalPath)
		if root != "" {
			if rc.Name != "" {
				add(filepath.Join(root, "repos", safeDirName(rc.Name)))
			}
			if rc.RepositoryID != "" {
				add(filepath.Join(root, "repos", safeDirName(rc.RepositoryID)))
			}
		}
	}
	if root != "" {
		add(filepath.Join(root, "repo"))
		add(root)
	}
	return dirs
}

func (e *Engine) collectRunCodeOwners(run domain.Run, touchedPaths []string) []string {
	if len(touchedPaths) == 0 {
		return nil
	}
	var merged []string
	seen := map[string]bool{}
	for _, dir := range e.runGitRepoDirs(run) {
		for _, rel := range []string{filepath.Join(".gitlab", "CODEOWNERS"), "CODEOWNERS", filepath.Join("docs", "CODEOWNERS")} {
			data, err := os.ReadFile(filepath.Join(dir, rel))
			if err != nil {
				continue
			}
			for _, owner := range factory.ParseCodeOwners(string(data), touchedPaths) {
				if !seen[owner] {
					seen[owner] = true
					merged = append(merged, owner)
				}
			}
			break
		}
	}
	slices.Sort(merged)
	return merged
}

func upstreamNodesStruggled(wf domain.WorkflowDefinition, run domain.Run, approvalNodeID string) bool {
	for _, n := range wf.Nodes {
		if n.ID == approvalNodeID || n.Type == "approval" {
			continue
		}
		nr := run.Nodes[n.ID]
		if nr == nil {
			continue
		}
		if nr.ReworkCount > 0 || nr.RecoveryState != "" {
			return true
		}
	}
	return false
}

func issueLabelsFromDescriptionOrMeta(issue domain.Issue) []string {
	var labels []string
	text := strings.ToLower(issue.Title + "\n" + issue.Description)
	for _, tag := range []string{"risk:ask", "tier:ask", "require-ask", "risk:show", "no-auto-ship"} {
		if strings.Contains(text, tag) {
			labels = append(labels, tag)
		}
	}
	return labels
}

func sameStringSet(a, b []string) bool {
	if len(a) != len(b) || len(a) == 0 {
		return false
	}
	sa := append([]string(nil), a...)
	sb := append([]string(nil), b...)
	slices.Sort(sa)
	slices.Sort(sb)
	return slices.Equal(sa, sb)
}

func safeDirName(name string) string {
	name = strings.TrimSpace(name)
	name = strings.ReplaceAll(name, "/", "_")
	name = strings.ReplaceAll(name, "..", "_")
	return name
}

// parseRenderedPatchInventory parses RenderPatchInventory lines such as:
//
//	M  internal/checkout/cart.go (+12 -4)
//	A  internal/checkout/cart_test.go (+20 -0)
func parseRenderedPatchInventory(text string) []gitwork.PatchFileSummary {
	var out []gitwork.PatchFileSummary
	for _, raw := range strings.Split(text, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "full unified diff") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		status := fields[0]
		if status != "A" && status != "M" && status != "D" && status != "R" && status != "B" {
			continue
		}
		item := gitwork.PatchFileSummary{Status: status, Path: fields[1]}
		if status == "B" {
			item.Binary = true
		}
		if idx := strings.LastIndex(line, "(+"); idx > 0 {
			statPart := strings.TrimSuffix(line[idx+1:], ")")
			parts := strings.Fields(statPart)
			for _, p := range parts {
				if v, ok := strings.CutPrefix(p, "+"); ok {
					item.Added, _ = strconv.Atoi(v)
				} else if v, ok := strings.CutPrefix(p, "-"); ok {
					item.Deleted, _ = strconv.Atoi(v)
				}
			}
		}
		out = append(out, item)
	}
	return out
}
