package httpapi

import (
	"fmt"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
)

// sopStopped mirrors the repo's workspace write rule for LOOP runs.
func sopStopped(run domain.Run) bool {
	if domain.TerminalRunStatus(run.Status) {
		return true
	}
	if run.Status != "waiting" || !run.PauseRequested || run.CancelRequested {
		return false
	}
	for _, node := range run.Nodes {
		if node != nil && node.Status == "running" {
			return false
		}
	}
	return true
}

// borrowedSOPNotice explains why a conversation bound to a LOOP workspace can
// or cannot write, and how to take the run over. Main Bot controls the run with
// the platform run tools; there is no separate LOOP tool.
func borrowedSOPNotice(run domain.Run, lang locale.Language) string {
	switch {
	case domain.TerminalRunStatus(run.Status):
		return fmt.Sprintf("LOOP run %s ended (%s). You can edit files and run commands. A reclaimed workspace is restored from its snapshot. Push your changes and open a PR. The platform links it to the requirement at the end of the turn.", run.ID, run.Status)
	case sopStopped(run):
		return fmt.Sprintf("LOOP run %s is paused. You can edit files and run commands. Call runs_resume to continue and let the LOOP deliver it, or call runs_cancel to take over and deliver it yourself.", run.ID)
	case run.CancelRequested:
		return fmt.Sprintf("LOOP run %s is cancelling. Wait for the current node to stop before editing files.", run.ID)
	case run.PauseRequested:
		return fmt.Sprintf("LOOP run %s is pausing. Wait for the current node to stop before editing files.", run.ID)
	default:
		return fmt.Sprintf("LOOP run %s (%s) is active and the workspace is read-only. To edit, call runs_pause first and then runs_resume when done, or call runs_cancel and take over.", run.ID, run.Status)
	}
}
