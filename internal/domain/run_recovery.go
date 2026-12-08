package domain

import (
	"errors"
	"strings"
)

const (
	RunRecoveryNone               = "none"
	RunRecoveryMissingResult      = "missing_node_result"
	RunRecoveryRepositoryMismatch = "repository_snapshot_mismatch"
	RunRecoveryRetryDecision      = "retry_decision_required"
)

type runRecoveryError struct {
	error
	state string
}

func (e runRecoveryError) Unwrap() error { return e.error }

func WithRunRecovery(err error, state string) error {
	return runRecoveryError{error: err, state: state}
}

func RunRecoveryForError(err error) string {
	var recovery runRecoveryError
	if errors.As(err, &recovery) {
		return recovery.state
	}
	return RunRecoveryNone
}

// RecoveryKind identifies failures that need a fresh execution decision, even
// when a stored run parked them in the same state as a human gate.
func (n *NodeRun) RecoveryKind() string {
	switch state := n.EffectiveRecoveryState(); state {
	case RunRecoveryMissingResult, RunRecoveryRepositoryMismatch:
		return state
	default:
		return ""
	}
}

// An empty state belongs to an older run. Only those runs need the legacy
// diagnostic text to recover the original decision.
func (n *NodeRun) EffectiveRecoveryState() string {
	if n == nil || (n.Status != "failed" && n.Status != "waiting_approval") {
		return ""
	}
	if n.RecoveryState != "" {
		return n.RecoveryState
	}
	detail := strings.ToLower(n.Error)
	switch {
	case strings.Contains(detail, "origin differs from the frozen clone url"):
		return RunRecoveryRepositoryMismatch
	case n.GateResult == nil && (strings.Contains(detail, "\u672a\u6536\u5230 submit_gate_result") ||
		strings.Contains(detail, "\u672a\u8c03\u7528 submit_gate_result") ||
		strings.HasPrefix(detail, "submit_gate_result ") ||
		strings.Contains(detail, "clear submit_gate_result:") ||
		strings.Contains(detail, "without a terminal result")):
		return RunRecoveryMissingResult
	case n.Status == "waiting_approval" && (strings.Contains(n.Activity, "\u8f6e\u6b21\u7528\u5c3d") || strings.Contains(n.Activity, "\u662f\u5426\u91cd\u8bd5") || strings.Contains(detail, "max turns") || strings.Contains(n.Activity, "turns exhausted")):
		return RunRecoveryRetryDecision
	default:
		return RunRecoveryNone
	}
}

// RecoverySummary is the concise reason and next step for messages that
// cannot render the full run detail or its technical diagnostics.
func (n *NodeRun) RecoverySummary() (reason, next string) {
	switch n.RecoveryKind() {
	case RunRecoveryMissingResult:
		return "The executor exited without submitting a verifiable node result.", "Check the artifacts and Worker logs first, then retry the current step."
	case RunRecoveryRepositoryMismatch:
		return "The workspace repository URL differs from the URL saved when this run started.", "If project repository bindings changed, start a new run with the current configuration. Retrying this run still uses its saved repository."
	default:
		return "", ""
	}
}

func (n *NodeRun) AwaitingRetryDecision() bool {
	return n != nil && n.Status == "waiting_approval" && n.EffectiveRecoveryState() == RunRecoveryRetryDecision
}

// AcceptsApproval allows genuine waiting gates, including gates in a parallel
// run that's still active. Paused and terminal runs use recovery actions.
func (r Run) AcceptsApproval() bool {
	return (r.Status == "running" || r.Status == "waiting") && !r.PauseRequested && !r.CancelRequested
}
