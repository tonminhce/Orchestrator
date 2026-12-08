package domain

import (
	"agentflow/internal/locale"
	"fmt"
	"strings"
)

// AnalyzeAssistantDiagnostics is deterministic and works on an exported file
// without database access. It separates terminal facts from unknown causes.
func AnalyzeAssistantDiagnostics(d *AssistantDiagnostics, languages ...locale.Language) {
	lang := locale.Chinese
	if len(languages) > 0 {
		lang = languages[0]
	}
	if d == nil || d.Version < 2 {
		return
	}
	a := &AssistantDiagnosticAssessment{Outcome: "undetermined", Summary: "The available evidence does not establish the cause."}
	d.Assessment = a
	d.Coverage = []string{
		"Evidence includes platform lifecycle, CLI process state, native error metadata, and tool status. Excerpts are limited and sanitized.",
		"The report omits prompts, reasoning, tool arguments, successful tool output, full stdout, environment variables, and credentials.",
		"The report cannot establish internal network waits, deadlocks, or provider account status withheld by the CLI.",
	}
	requestIDs := map[string]bool{}
	traceIDs := map[string]bool{}
	pending := analyzeDiagnosticTools(d, a, requestIDs, traceIDs, lang)
	hasEarlyError := false
	for i := range d.Attempts {
		attempt := &d.Attempts[i]
		if attempt.CLIVersion == "" {
			a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The CLI version was not recorded.")
		}
		if attempt.ExitCode != nil {
			a.Evidence = append(a.Evidence, fmt.Sprintf("Attempt %s exited with code %d. Protocol result: %s.", attempt.ID, *attempt.ExitCode, attempt.Status))
		}
		if attempt.FirstError != nil {
			hasEarlyError = true
			desc := attempt.FirstError.Kind
			if attempt.FirstError.StatusCode > 0 {
				desc = fmt.Sprintf("%s (HTTP %d)", desc, attempt.FirstError.StatusCode)
			}
			if attempt.FirstError.RequestID != "" {
				requestIDs[attempt.FirstError.RequestID] = true
			}
			if attempt.FirstError.TraceID != "" {
				traceIDs[attempt.FirstError.TraceID] = true
			}
			a.Evidence = append(a.Evidence, fmt.Sprintf("First captured error event in attempt %s: %s", attempt.ID, desc))
		}
		if p := attempt.Process; p != nil {
			if p.State == "start_failed" {
				a.Evidence = append(a.Evidence, fmt.Sprintf("The CLI process failed to start for attempt %s.", attempt.ID))
			}
			if p.Signal != "" {
				a.Evidence = append(a.Evidence, "Attempt "+attempt.ID+" received process signal "+p.Signal)
				a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "A process signal alone does not establish an out-of-memory condition, administrator action, or host failure.")
			}
			if (p.State == "running" || p.State == "unknown_after_interruption") && d.Status != "running" {
				p.State = "unknown_after_interruption"
				a.Evidence = append(a.Evidence, fmt.Sprintf("Attempt %s was still running when platform records stopped. There was no exit event.", attempt.ID))
			}
			if (d.Status == "running" || d.Status == "cancelled" || d.Status == "interrupted") && p.State != "start_failed" && p.StdoutLines == 0 && p.StderrLines == 0 {
				a.Evidence = append(a.Evidence, fmt.Sprintf("The CLI started for attempt %s (PID %d) with no stdout or stderr yet.", attempt.ID, p.PID))
			}
		}
		for _, e := range attempt.Events {
			if e.RequestID != "" {
				requestIDs[e.RequestID] = true
			}
			if e.TraceID != "" {
				traceIDs[e.TraceID] = true
			}
		}
	}
	if d.Termination != nil {
		switch d.Termination.Code {
		case "USER_CANCELLED":
			a.Outcome = "cancelled_by_user"
			if hasEarlyError {
				a.Evidence = append(a.Evidence, "A CLI or provider error was recorded before the user stopped the turn. See firstError for a possible cause of the delay.")
			}
		case "USER_STEER":
			a.Outcome = "redirected_by_user"
		default:
			a.Outcome = "termination_recorded"
		}
		a.Summary = d.Termination.Message
		a.Evidence = append(a.Evidence, "Termination code: "+d.Termination.Code)
		if d.Termination.Code == "CHECKPOINT_LOST" {
			if d.LastCheckpointAt != nil {
				a.Evidence = append(a.Evidence, "Last instance heartbeat: "+d.LastCheckpointAt.UTC().Format("2006-01-02T15:04:05Z"))
			}
			a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The platform stopped saving execution state. This report cannot distinguish a crash, restart, out-of-memory condition, or interrupted database write.")
			a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "Search platform and host logs using environment.instanceId, generationId, and lastCheckpointAt.")
		}
	} else {
		switch d.Status {
		case "completed":
			a.Outcome, a.Summary = "completed", "The turn completed. CLI warnings and recovered tool errors are available for investigation."
		case "running":
			a.Outcome, a.Summary = "pending", "The turn is still in progress. This report is a snapshot."
			if pending == 0 {
				a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "No tools were observed running. Lack of output cannot distinguish model inference, network waits, or a stalled CLI.")
			}
		case "failed":
			if d.Failure != nil {
				a.Summary = d.Failure.Message
				a.Evidence = append(a.Evidence, "Failure phase: "+d.Failure.Phase+"; code: "+d.Failure.Code)
				if d.Failure.Code != "GENERATION_FAILED" && d.Failure.Code != "CLI_EXIT_NONZERO" && d.Failure.Code != "MISSING_RESULT" {
					a.Outcome = "failure_observed"
				}
				switch d.Failure.Code {
				case "AUTHENTICATION_FAILED", "PERMISSION_DENIED", "RATE_LIMITED", "QUOTA_EXCEEDED", "UPSTREAM_UNAVAILABLE":
					a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "A provider rejection or error was observed. Check provider logs for account settings, rate limits, or service details.")
				case "NETWORK_ERROR":
					a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The CLI did not identify the network component or proxy that caused the connection failure.")
				case "CLI_EXIT_NONZERO", "MISSING_RESULT", "GENERATION_FAILED":
					a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The error confirms the execution failed but does not establish the cause inside the CLI.")
				}
			}
		case "interrupted", "cancelled":
			a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The record does not identify what stopped the execution.")
		}
	}
	if len(requestIDs) > 0 {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "Use requestId to correlate provider or gateway logs.")
	}
	if len(traceIDs) > 0 {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "Use traceId to correlate distributed tracing logs.")
	}
	if d.Status != "completed" && d.Environment != nil && d.Environment.InstanceID != "" {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, fmt.Sprintf("Search platform logs for diagnostic=%s and instance=%s to find the full server record.", d.GenerationID, d.Environment.InstanceID))
	}
	if d.Truncated {
		a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "Some evidence was truncated. Initial excerpts, recent events, and the first error are retained. See dropped for counts.")
	}
	if len(a.Unknowns) > 0 && d.Status != "completed" {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "Start with firstError, failed or unfinished tools, termination, and timeline. See unknowns for unresolved details.")
	}
}

// analyzeDiagnosticTools records tool failure and unfinished-tool evidence,
// collects tool request/trace IDs and returns the number of pending tools.
// Tools still running after the generation stopped are marked unfinished.
func analyzeDiagnosticTools(d *AssistantDiagnostics, a *AssistantDiagnosticAssessment, requestIDs, traceIDs map[string]bool, languages ...locale.Language) int {
	toolFailures, pending := 0, 0
	firstFailedTool := ""
	for i := range d.Tools {
		t := &d.Tools[i]
		if t.Status == "failed" {
			toolFailures++
			if firstFailedTool == "" {
				firstFailedTool = fmt.Sprintf("%s (source: %s)", t.Name, t.Source)
			}
		}
		if t.Status == "running" || t.Status == "unfinished" {
			if d.Status != "running" {
				t.Status = "unfinished"
			}
			pending++
			a.Evidence = append(a.Evidence, fmt.Sprintf("Tool %s (%s, source: %s) started with no completion record.", t.Name, t.ID, t.Source))
		}
		if t.RequestID != "" {
			requestIDs[t.RequestID] = true
		}
		if t.TraceID != "" {
			traceIDs[t.TraceID] = true
		}
	}
	if toolFailures > 0 {
		a.Evidence = append(a.Evidence, fmt.Sprintf("Recorded %d failed tool calls (first: %s). A tool failure may be recovered before the turn ends.", toolFailures, firstFailedTool))
	}
	return pending
}

func appendUniqueDiagnostic(items []string, value string) []string {
	for _, item := range items {
		if strings.EqualFold(item, value) {
			return items
		}
	}
	return append(items, value)
}
