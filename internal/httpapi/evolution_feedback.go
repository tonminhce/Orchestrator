package httpapi

import (
	"strconv"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/evolution"
	"agentflow/internal/locale"
)

// Feedback remains a reader action. It may materialize its own problem, but
// never generates a proposal, archives other assets, changes policy or runs a model.
type evoFeedbackResponse struct {
	domain.EvoSignal
	FindingID string `json:"findingId,omitempty"`
	ClusterID string `json:"clusterId,omitempty"`
	Message   string `json:"message"`
}

func (h *evolutionHandlers) feedbackFinding(run domain.Run, sig domain.EvoSignal) evoFeedbackResponse {
	out := evoFeedbackResponse{EvoSignal: sig}
	if run.IsWorkspace() {
		out.Message = "Feedback saved. Asset evolution is not supported for workspace chats yet; verify in a LOOP run bound to a saved role."
		return out
	}
	if !domain.TerminalRunStatus(run.Status) {
		out.Message = "Feedback saved. You can inspect recent runs in the RSI workbench after the run finishes."
		return out
	}
	node, ok := evolution.FeedbackNode(run, sig.NodeID)
	if !ok {
		out.Message = "Feedback saved. This run has no executed role nodes, so a role improvement finding cannot be generated yet."
		return out
	}
	agent, ok := h.evolvableAgent(run.WorkflowSnapshot, node.AgentID)
	if !ok {
		out.Message = "Feedback saved. This node is not bound to an evolvable saved role; bind a project role in the LOOP and start a new run."
		return out
	}
	if h.repo.EvoLevel(domain.EvoAssetAgent, agent.ID) == domain.EvoLevelOff {
		out.Message = "Feedback saved. Evolution is disabled for this role; enable it in evolution settings and inspect recent runs."
		return out
	}
	for _, pin := range h.repo.RunAssetPins(run.ID) {
		if pin.AssetKind == domain.EvoAssetAgent && pin.AssetID == agent.ID && pin.Hash != domain.ContentHash(domain.EvoAgentContent(agent)) {
			out.Message = "Feedback saved. This run used an older version of the role prompt; start a new run with the current version to verify."
			return out
		}
	}
	at := run.CreatedAt
	if at.IsZero() {
		at = run.UpdatedAt
	}
	if at.Before(time.Now().UTC().AddDate(0, 0, -evoDefaultWindowDays)) {
		out.Message = "Feedback saved. This run is outside the recent " + strconv.Itoa(evoDefaultWindowDays) + "-day inspection window; start a new run with the current role to verify."
		return out
	}
	h.findingsM.Lock()
	defer h.findingsM.Unlock()
	runs := h.loadWindowRuns(sig.ProjectID, evoDefaultWindowDays, evoMaxDiagnoseRuns)
	containsRun := false
	for _, item := range runs {
		containsRun = containsRun || item.ID == run.ID
	}
	if !containsRun {
		// Explicit feedback still gets examined when its recent run fell past
		// the bounded automatic scan; the rest of the window remains bounded.
		if len(runs) == evoMaxDiagnoseRuns {
			runs = runs[:len(runs)-1]
		}
		runs = append(runs, run)
	}
	in := h.diagnoseInput(sig.ProjectID, evoDefaultWindowDays, runs, h.repo.EvoLevel)
	in.Language = locale.Language(run.ExecutionContext.Language)
	for _, f := range evolution.Diagnose(in) {
		if f.AssetKind != domain.EvoAssetAgent || f.AssetID != agent.ID {
			continue
		}
		saved, err := h.saveDiagnosedFinding(f, h.repo.EvoFindings(sig.ProjectID, domain.EvoFindingOpen, domain.EvoFindingProposed), h.repo.EvoQueue(sig.ProjectID))
		if err != nil {
			out.Message = "Feedback saved, but problem grouping did not complete yet. Check recent runs in the RSI workbench later."
			return out
		}
		out.FindingID = saved.ID
		out.Message = "Feedback added to the RSI workbench."
		for _, cluster := range saved.Clusters {
			if cluster.Kind != evolution.SignalUserFeedback || cluster.NodeID != node.ID {
				continue
			}
			for _, occurrence := range cluster.Occurrences {
				if occurrence.RunID == run.ID && occurrence.Detail == domain.TrimEvoText(sig.Detail, 400) {
					out.ClusterID = cluster.ID
				}
			}
		}
		return out
	}
	out.Message = "Feedback saved, but it could not be linked to a current role problem yet. Check recent runs in the RSI workbench."
	return out
}

func (h *evolutionHandlers) saveDiagnosedFinding(f domain.EvoFinding, active []domain.EvoFinding, queued []domain.EvoQueueItem) (domain.EvoFinding, error) {
	matched := false
	for _, existing := range active {
		if existing.AssetKind != f.AssetKind || existing.AssetID != f.AssetID {
			continue
		}
		if existing.Status == domain.EvoFindingProposed || existing.ProposalID != "" || evoFindingQueued(queued, existing.ID) {
			if !sameEvoFindingIntent(f, existing) {
				continue
			}
			f = existing
		} else {
			f = mergeEvoFinding(f, existing)
		}
		matched = true
		break
	}
	if !matched {
		f.ID = "evf-" + randomID()
	}
	if p, open := h.repo.OpenEvoProposalForAsset(f.AssetKind, f.AssetID); open && p.ProjectID == f.ProjectID && p.FindingID == f.ID {
		f.ProposalID = p.ID
	}
	return f, h.repo.PutEvoFinding(f)
}
