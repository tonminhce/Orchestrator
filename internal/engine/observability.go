package engine

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"agentflow/internal/domain"
)

func clarifyProcessLog(event *domain.TelemetryEvent) {
	if event == nil {
		return
	}
	if event.Category == "verification" {
		return
	}
	if event.Category != "process" || event.Name != "process.finished" {
		return
	}
	if event.Level == "error" {
		event.Message = "Executor failed: " + event.Message
		return
	}
	if event.Message == "process exited successfully" {
		event.Message = "Executor exited 0"
	}
}

func messageUsageKey(sessionID, parentID string) string { return sessionID + "\x00" + parentID }

func applyMessageUsage(run *domain.Run, nr *domain.NodeRun, sessionID, parentID string, snap domain.TokenUsage) {
	if sessionID == "" {
		sessionID = nr.SessionID
	}
	if nr.UsageStreamCursors == nil {
		nr.UsageStreamCursors = map[string]domain.TokenUsage{}
	}
	if nr.UsagePending == nil {
		nr.UsagePending = map[string]domain.TokenUsage{}
	}
	key := messageUsageKey(sessionID, parentID)
	cursor := nr.UsageStreamCursors[key]
	delta := subUsage(snap, cursor)
	// Later message deltas may omit input/cache fields from message_start.
	// Retain each token counter's high-water mark until the next message.
	addUsage(&cursor, delta)
	nr.UsageStreamCursors[key] = cursor
	pending := nr.UsagePending[sessionID]
	addUsage(&pending, delta)
	nr.UsagePending[sessionID] = pending
	addUsage(&run.Usage, delta)
	addUsage(&nr.Usage, delta)
	run.Usage.TotalTokens, nr.Usage.TotalTokens = billedTokens(run.Usage), billedTokens(nr.Usage)
}

func applyFinalUsage(run *domain.Run, nr *domain.NodeRun, event domain.TelemetryEvent) {
	sessionID := event.SessionID
	if sessionID == "" {
		sessionID = nr.SessionID
	}
	if reported, present := event.Attributes["usageReported"].(bool); present && !reported {
		// A result without token usage is not an authoritative zero snapshot.
		// Keep observed tokens and advance only an explicitly reported cost.
		if event.Usage.CostStatus != "" {
			snap := nr.UsageCursor
			if sessionID != nr.UsageSessionID {
				snap = domain.TokenUsage{}
			}
			snap.CostUSD, snap.CostStatus = event.Usage.CostUSD, event.Usage.CostStatus
			applyUsage(run, nr, sessionID, snap)
		}
		return
	}
	// Some CLIs identify the session only in the terminal result.
	if sessionID != "" {
		settlePendingMessageUsage(run, nr, "")
	}
	settlePendingMessageUsage(run, nr, sessionID)
	applyUsage(run, nr, sessionID, *event.Usage)
}

func settlePendingMessageUsage(run *domain.Run, nr *domain.NodeRun, sessionID string) {
	pending, ok := nr.UsagePending[sessionID]
	if !ok {
		return
	}
	for _, usage := range []*domain.TokenUsage{&run.Usage, &nr.Usage} {
		status := usage.CostStatus
		*usage = subUsage(*usage, pending)
		usage.CostStatus, usage.TotalTokens = status, billedTokens(*usage)
	}
	delete(nr.UsagePending, sessionID)
	for key := range nr.UsageStreamCursors {
		if strings.HasPrefix(key, messageUsageKey(sessionID, "")) {
			delete(nr.UsageStreamCursors, key)
		}
	}
}

func applyUsage(run *domain.Run, nr *domain.NodeRun, sessionID string, snap domain.TokenUsage) {
	if run == nil || nr == nil {
		return
	}
	if sessionID == "" {
		sessionID = nr.SessionID
	}
	if sessionID != "" && nr.UsageSessionID != sessionID {
		nr.UsageSessionID = sessionID
		nr.UsageCursor = domain.TokenUsage{}
	}
	delta := subUsage(snap, nr.UsageCursor)
	// Decouple cost recognition status from token count changes: follow the
	// latest snapshot that carries a status so "true zero cost" and
	// "unrecognized cost" remain distinguishable at run-level aggregation.
	if snap.CostStatus != "" {
		run.Usage.CostStatus = snap.CostStatus
		nr.Usage.CostStatus = snap.CostStatus
	}
	if !usageHasValues(delta) {
		nr.UsageCursor = snap
		return
	}
	addUsage(&run.Usage, delta)
	addUsage(&nr.Usage, delta)
	nr.UsageCursor = snap
	run.Usage.TotalTokens = billedTokens(run.Usage)
	nr.Usage.TotalTokens = billedTokens(nr.Usage)
}

func billedTokens(usage domain.TokenUsage) int64 {
	return usage.InputTokens + usage.OutputTokens
}

func usageHasValues(usage domain.TokenUsage) bool {
	return usage.InputTokens > 0 || usage.OutputTokens > 0 || usage.CacheReadTokens > 0 || usage.CacheWriteTokens > 0 || usage.ReasoningTokens > 0 || usage.CostUSD != 0
}

func addUsage(dst *domain.TokenUsage, src domain.TokenUsage) {
	dst.InputTokens += src.InputTokens
	dst.OutputTokens += src.OutputTokens
	dst.CacheReadTokens += src.CacheReadTokens
	dst.CacheWriteTokens += src.CacheWriteTokens
	dst.ReasoningTokens += src.ReasoningTokens
	dst.CostUSD += src.CostUSD
}

func subUsage(cur, prev domain.TokenUsage) domain.TokenUsage {
	return domain.TokenUsage{
		InputTokens:      clampNonNeg(cur.InputTokens - prev.InputTokens),
		OutputTokens:     clampNonNeg(cur.OutputTokens - prev.OutputTokens),
		CacheReadTokens:  clampNonNeg(cur.CacheReadTokens - prev.CacheReadTokens),
		CacheWriteTokens: clampNonNeg(cur.CacheWriteTokens - prev.CacheWriteTokens),
		ReasoningTokens:  clampNonNeg(cur.ReasoningTokens - prev.ReasoningTokens),
		CostUSD:          cur.CostUSD - prev.CostUSD,
	}
}

func clampNonNeg(v int64) int64 {
	if v < 0 {
		return 0
	}
	return v
}

func shouldSelfCorrect(onFailure string) bool {
	return resolveGateOnFailure(onFailure, "") == "loop"
}

// loopRetroSignals counts one node's telemetry for the loop retro.
type loopRetroSignals struct {
	completed, missingResult, gatePass, gateFail, loopStarts, toolFinishes int
	// loopIssues holds one "- Loop: " line per agent.loop event, in order.
	loopIssues []string
}

func collectLoopRetroSignals(run domain.Run, nodeID string) loopRetroSignals {
	var s loopRetroSignals
	for _, event := range run.Telemetry {
		if event.NodeID != nodeID {
			continue
		}
		switch {
		case event.Name == "agent.completed":
			s.completed++
		case event.Category == "process" && event.Name == "process.finished" && event.Source.Layer == "executor" && !strings.Contains(strings.ToLower(event.Message), "fail"):
			if s.completed == 0 {
				s.missingResult++
			}
		case event.Category == "verification" && event.Name == "process.finished" && event.Level != "error":
			s.gatePass++
		case event.Category == "verification" && event.Name == "process.finished" && event.Level == "error":
			s.gateFail++
		case event.Name == "agent.loop":
			s.loopStarts++
			s.loopIssues = append(s.loopIssues, "- Loop: "+event.Message)
		case event.Category == "tool" && event.Name == "tool.call" && event.Phase == "finish":
			s.toolFinishes++
		}
	}
	return s
}

func buildLoopRetro(run domain.Run, nodeID string, iterations int, lastErr error, onFailure string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Loop Retro — `%s`\n\n", nodeID)
	fmt.Fprintf(&b, "- Self-correction rounds: %d\n", iterations)
	if lastErr != nil {
		fmt.Fprintf(&b, "- Final result: failed\n- Last error: `%s`\n\n", strings.ReplaceAll(lastErr.Error(), "\n", " "))
	} else {
		b.WriteString("- Final result: passed\n\n")
	}
	signals := collectLoopRetroSignals(run, nodeID)
	issues := signals.loopIssues
	if signals.missingResult > 0 {
		if lastErr != nil && strings.Contains(lastErr.Error(), "without a terminal result") {
			issues = append(issues, "- Executor exited 0, but stream-json had no `type:result` / `agent.completed` (protocol interruption, not a gate failure; do not blame max-turns first)")
		} else {
			issues = append(issues, "- Executor exited 0 without `agent.completed` (possible max-turns hit or protocol interruption)")
		}
	}
	if lastErr != nil && onFailure == "reject" {
		issues = append(issues, "- Per gate onFailure=reject: sent back upstream without self-correction on this node")
	} else if lastErr != nil && onFailure == "fail" {
		issues = append(issues, "- Per gate onFailure=fail: node marked failed")
	} else if lastErr != nil && onFailure == "human" {
		issues = append(issues, "- Per gate onFailure=human: escalated for human confirmation")
	}
	if lastErr != nil && strings.Contains(lastErr.Error(), "without a terminal result") {
		issues = append(issues, "- A report may already exist in the sandbox, but the node failed before registering deliverables, leaving only loop-retro visible")
	} else if lastErr != nil && strings.Contains(lastErr.Error(), "No such file") {
		issues = append(issues, "- Deliverables were not written or session ended prematurely")
	}
	fmt.Fprintf(&b, "## Signals\n\n- agent.completed: %d\n- Gate pass / fail: %d / %d\n- Tool calls (finish): %d\n- Self-correction entries: %d\n\n", signals.completed, signals.gatePass, signals.gateFail, signals.toolFinishes, signals.loopStarts)
	b.WriteString("## Issues\n\n")
	if len(issues) == 0 {
		b.WriteString("- No Loop configuration issues detected on this node.\n")
	} else {
		b.WriteString(strings.Join(issues, "\n") + "\n")
	}
	b.WriteString("\n## Recommendations\n\n")
	switch {
	case lastErr != nil && onFailure == "reject":
		b.WriteString("- Follow the configured upstream rejection path instead of enabling self-correction.\n")
	case lastErr != nil && onFailure == "fail":
		b.WriteString("- Follow the configured behavior and mark this node failed.\n")
	case lastErr != nil && onFailure == "human":
		b.WriteString("- Follow the configured behavior and escalate for human confirmation.\n")
	case lastErr != nil && onFailure == "loop":
		b.WriteString("- Self-correction rounds exhausted. To reject upstream or fail immediately instead, update this gate's onFailure policy in Studio.\n")
	case lastErr != nil && strings.Contains(lastErr.Error(), "without a terminal result"):
		b.WriteString("- When `type:result` is missing, let verification gates check deliverables rather than rejecting the whole chain as a node failure; do not blame max-turns when tool call count is far below `--max-turns`.\n")
	default:
		b.WriteString("- Failure behavior is governed solely by the gate's onFailure setting (loop / reject / fail / human); update it in Studio (saved directly to DB).\n")
	}
	return b.String()
}

func (e *Engine) attachLoopRetro(runID, nodeID, workspace string, iterations int, lastErr error, onFailure string) {
	if lastErr == nil && iterations <= 1 {
		return
	}
	live, ok := e.repo.Run(runID)
	if !ok {
		return
	}
	attempt := 0
	if nr := live.Nodes[nodeID]; nr != nil {
		attempt = nr.Attempt
	}
	body := []byte(buildLoopRetro(live, nodeID, iterations, lastErr, onFailure))
	rel := filepath.ToSlash(filepath.Join(".agentflow", "loop-retro-"+nodeID+".md"))
	if workspace != "" {
		_ = os.MkdirAll(filepath.Join(workspace, ".agentflow"), 0o755)
		_ = os.WriteFile(filepath.Join(workspace, rel), body, 0o644)
	}
	artifact := newArtifact(runID, nodeID, attempt, "loop-retro", rel, "text/markdown", body)
	if !e.updateRunAt(runID, false, func(r *domain.Run) {
		r.Artifacts = append(r.Artifacts, artifact)
	}) {
		return
	}
	e.observe(runID, nodeID, domain.TelemetryEvent{Category: "artifact", Name: "artifact.published", Phase: "finish", Message: "loop-retro",
		Attributes: map[string]any{"artifactId": artifact.ID, "path": rel, "mediaType": artifact.MediaType, "size": artifact.Size}})
}
