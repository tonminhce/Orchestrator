package evolution

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
)

// Evidence is one diagnosis sample shown to the improver. Holdout,
// regression and pinned samples are never passed here.
type Evidence struct {
	RunID       string            `json:"runId"`
	WorkflowID  string            `json:"workflowId,omitempty"`
	Status      string            `json:"status"`
	NodeID      string            `json:"nodeId,omitempty"`
	Tokens      int64             `json:"tokens,omitempty"`
	ToolCalls   int               `json:"toolCalls,omitempty"`
	DurationSec float64           `json:"durationSec,omitempty"`
	Input       string            `json:"input,omitempty"`
	Error       string            `json:"error,omitempty"`
	Feedback    string            `json:"feedback,omitempty"`
	Output      string            `json:"output,omitempty"`
	ToolTrace   *ToolTraceSummary `json:"toolTrace,omitempty"`
}

// MaxRefineRounds caps automatic reflection-and-refinement retries after an
// initial candidate fails replay validation.
const MaxRefineRounds = 1

// ReplayCritique summarizes one diagnosis replay outcome for reflection so the
// improver can see why the previous draft failed and fix it directly.
// Holdout, regression and pinned sample details must never be passed here.
type ReplayCritique struct {
	SourceRunID  string            `json:"sourceRunId"`
	ReplayRunID  string            `json:"replayRunId,omitempty"`
	SourceStatus string            `json:"sourceStatus,omitempty"`
	ReplayStatus string            `json:"replayStatus,omitempty"`
	Outcome      string            `json:"outcome"`
	Error        string            `json:"error,omitempty"`
	SourceTokens int64             `json:"sourceTokens,omitempty"`
	ReplayTokens int64             `json:"replayTokens,omitempty"`
	SourceTools  int               `json:"sourceTools,omitempty"`
	ReplayTools  int               `json:"replayTools,omitempty"`
	SourceDurSec float64           `json:"sourceDurSec,omitempty"`
	ReplayDurSec float64           `json:"replayDurSec,omitempty"`
	ToolTrace    *ToolTraceSummary `json:"toolTrace,omitempty"`
}

// Candidate is the improver's proposed body.
type Candidate struct {
	Title     string                  `json:"title"`
	Rationale string                  `json:"rationale"`
	Content   string                  `json:"content"`
	Review    *domain.EvoChangeReview `json:"review,omitempty"`
}

const maxCandidateBytes = 60000

// BuildEvidence extracts what the improver may see from a diagnosis run.
func BuildEvidence(run domain.Run, finding domain.EvoFinding) Evidence {
	ev := Evidence{
		RunID:       run.ID,
		WorkflowID:  run.WorkflowID,
		Status:      run.Status,
		Tokens:      RunTokens(run),
		ToolCalls:   RunToolCalls(run),
		DurationSec: round1(float64(RunDurationMs(run)) / 1000.0),
		Input:       domain.TrimEvoText(run.Input, 1200),
	}
	for _, sig := range finding.Signals {
		if sig.RunID != run.ID {
			continue
		}
		ev.NodeID = sig.NodeID
		switch sig.Kind {
		case SignalNodeFailed:
			ev.Error = domain.TrimEvoText(sig.Detail, 800)
		default:
			if ev.Feedback == "" {
				ev.Feedback = domain.TrimEvoText(sig.Detail, 800)
			}
		}
		break
	}
	if nr := run.Nodes[ev.NodeID]; nr != nil {
		if ev.Error == "" {
			ev.Error = domain.TrimEvoText(nr.Error, 800)
		}
		if ev.Feedback == "" {
			ev.Feedback = domain.TrimEvoText(nr.Feedback, 800)
		}
		ev.Output = domain.TrimEvoText(nr.Output, 1500)
	}
	return ev
}

// BuildEvidenceWithTools enriches BuildEvidence with a compact tool-trace
// hotspot summary so the improver sees duplicate calls, tool failures, and
// heavy payloads instead of only high-level counts.
func BuildEvidenceWithTools(run domain.Run, finding domain.EvoFinding, tools []domain.TelemetryEvent) Evidence {
	ev := BuildEvidence(run, finding)
	if len(tools) == 0 && len(run.Telemetry) > 0 {
		tools = run.Telemetry
	}
	ev.ToolTrace = BuildToolTraceSummary(tools, ev.NodeID)
	return ev
}

// BuildImproverPrompt asks for one improved body. The model first considers a
// minimal invariant fix and a domain-level rewrite, then outputs the smallest
// composition that addresses the evidence (Harness² INV/DOM idea, single call).
func BuildImproverPrompt(_ locale.Language, kind, name, content string, finding domain.EvoFinding, evidence []Evidence, experience []string) (system, prompt string) {
	label := "Role prompt"
	if kind == domain.EvoAssetRule {
		label = "Rule body"
	}
	var b strings.Builder
	b.WriteString(`You improve an Orqestra role prompt or rule using the supplied evidence while preserving behavior that already works.
Consider a minimal fix to missing constraints, steps, or checks and a broader rewrite of the domain procedure. Prefer the smallest effective change. Preserve structure, headings, placeholders such as {{input}} and {{repository}}, and requirements unrelated to the problem.
Use general rules that apply beyond the examples. Do not hard-code sample filenames, IDs, branches, or answers, reduce security, permission, approval, or gate requirements, fabricate outcomes, or direct external writes. When toolTrace is available, address duplicate, failed, slow, and heavy calls with specific strategies such as combining queries, narrowing the search first, and limiting output.
`)
	b.WriteString(englishImproverResult)

	var p strings.Builder
	fmt.Fprintf(&p, "Asset type: %s\nAsset name: %s\n\n## Current content\n\n%s\n\n", label, firstText(name, finding.AssetID), content)
	p.WriteString("## Finding\n\n" + finding.Title + "\n")
	if strings.TrimSpace(finding.Summary) != "" {
		p.WriteString(finding.Summary + "\n")
	}
	if len(experience) > 0 {
		p.WriteString("\n## Lessons from previous releases and failed proposals\n\n")
		for _, line := range experience {
			p.WriteString("- " + domain.TrimEvoText(line, 300) + "\n")
		}
	}
	raw, _ := json.Marshal(evidence)
	p.WriteString("\n## Failed samples\n\n" + string(raw) + "\n")
	return b.String(), p.String()
}

// BuildRefinePrompt asks the improver to reflect on a failed replay round and
// produce a targeted revision. Only diagnosis-group replay details are shown;
// hidden holdout/regression outcomes appear only as aggregate counts.
func BuildRefinePrompt(
	lang locale.Language,
	kind, name, baseContent, prevCandidate string,
	finding domain.EvoFinding,
	preferences []string,
	prevVerdict string,
	critiques []ReplayCritique,
	hiddenNote string,
	experience []string,
) (system, prompt string) {
	label := "Role prompt"
	if kind == domain.EvoAssetRule {
		label = "Rule body"
	}
	var b strings.Builder
	b.WriteString(`Revise an Orqestra role prompt or rule after a candidate failed replay validation. Identify the cause from the verdict, metrics, and tool traces. Make a targeted change starting from the current production baseline. Do not repeat the failed change or return the previous candidate or baseline verbatim.
For regressions and errors, look for over-aggressive rules or missing steps. If the outcome held steady but the highest efficiency goal was missed, use the trace to reduce redundant calls, output, or steps.
Preserve the baseline's structure, headings, placeholders such as {{input}} and {{repository}}, and requirements unrelated to the problem. Do not hard-code sample filenames or IDs or weaken security, approval, or gate requirements.
`)
	b.WriteString(englishImproverResult)

	var p strings.Builder
	fmt.Fprintf(&p, "Asset type: %s\nAsset name: %s\n\n## Current production baseline\n\n%s\n\n", label, firstText(name, finding.AssetID), baseContent)
	p.WriteString("## Original diagnosis\n\n" + finding.Title + "\n")
	if strings.TrimSpace(finding.Summary) != "" {
		p.WriteString(finding.Summary + "\n")
	}
	if len(preferences) > 0 {
		p.WriteString("Optimization priorities: " + SOPPreferencePriorityText(lang, preferences) + "\n")
		p.WriteString(SOPPreferencePromptGuidance(lang, preferences) + "\n")
	}
	p.WriteString("\n## Candidate that failed\n\n" + prevCandidate + "\n\n")
	p.WriteString("## Previous replay verdict\n\n" + prevVerdict + "\n")
	if strings.TrimSpace(hiddenNote) != "" {
		p.WriteString("\n## Holdout and regression aggregate results\n\n" + hiddenNote + "\n")
	}
	if len(experience) > 0 {
		p.WriteString("\n## Lessons from previous releases and failed proposals\n\n")
		for _, line := range experience {
			p.WriteString("- " + domain.TrimEvoText(line, 300) + "\n")
		}
	}
	raw, _ := json.Marshal(critiques)
	p.WriteString("\n## Diagnosis replays and tool traces\n\n" + string(raw) + "\n")
	return b.String(), p.String()
}

const englishImproverResult = `Return exactly one JSON object with no Markdown fences:
{"title":"Short description","rationale":"Reason and scope","content":"Complete replacement body","review":{"problem":"Short problem statement","reason":"Cause and purpose of the change","changes":[{"title":"Change","reason":"Reason for the change","before":"Exact excerpt from the current baseline","after":"Exact excerpt from the candidate","sourceRunIds":["An ID from the supplied failing samples"]}]}}
Use English for the title, rationale, review, and new instructions. Preserve existing asset text, exact excerpts, identifiers, and placeholders wherever required. Supply the full replacement body, not a diff. Report at most three review changes. Each before or after excerpt may be empty for a pure addition or deletion and otherwise must be a continuous verbatim excerpt of up to 160 characters. Cite only supplied sample IDs and do not claim an unverified outcome.
`

// ParseCandidate decodes the improver output.
func ParseCandidate(raw string) (Candidate, error) {
	body := extractJSONObject(raw)
	if body == "" {
		return Candidate{}, fmt.Errorf("improver did not return JSON")
	}
	var payload struct {
		Title     string          `json:"title"`
		Rationale string          `json:"rationale"`
		Content   string          `json:"content"`
		Review    json.RawMessage `json:"review"`
	}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		// Models often put literal newlines, tabs or unescaped quotes
		// (e.g. starting with "ERROR") inside the long "content" string; repair
		// them and try once more.
		if retryErr := json.Unmarshal([]byte(repairJSONStrings(body)), &payload); retryErr != nil {
			return Candidate{}, fmt.Errorf("failed to parse improver JSON: %w", err)
		}
	}
	c := Candidate{Title: payload.Title, Rationale: payload.Rationale, Content: payload.Content}
	var review domain.EvoChangeReview
	if len(payload.Review) > 0 && string(payload.Review) != "null" && json.Unmarshal(payload.Review, &review) == nil {
		c.Review = &review
	}
	c.Title = strings.TrimSpace(c.Title)
	c.Rationale = strings.TrimSpace(c.Rationale)
	c.Content = strings.TrimSpace(c.Content)
	if c.Content == "" {
		return Candidate{}, fmt.Errorf("improver returned empty content")
	}
	if c.Title == "" {
		c.Title = "Improved content"
	}
	return c, nil
}

// CandidateReview drops unsupported excerpts and foreign run references. Old
// improvers may omit review entirely; explanation metadata never blocks a fix.
func CandidateReview(c Candidate, base string, evidence []Evidence) *domain.EvoChangeReview {
	if c.Review == nil {
		return nil
	}
	allowed := make(map[string]bool, len(evidence))
	for _, ev := range evidence {
		allowed[ev.RunID] = ev.RunID != ""
	}
	review := &domain.EvoChangeReview{
		Problem: domain.TrimEvoText(c.Review.Problem, 40),
		Reason:  domain.TrimEvoText(c.Review.Reason, 100),
	}
	for _, change := range c.Review.Changes {
		before, after := strings.TrimSpace(change.Before), strings.TrimSpace(change.After)
		if before == after || len([]rune(before)) > 160 || len([]rune(after)) > 160 ||
			(before != "" && !strings.Contains(base, before)) || (after != "" && !strings.Contains(c.Content, after)) {
			continue
		}
		point := domain.EvoChangePoint{Title: domain.TrimEvoText(change.Title, 30), Reason: domain.TrimEvoText(change.Reason, 80), Before: before, After: after}
		if point.Title == "" {
			continue
		}
		seen := map[string]bool{}
		for _, id := range change.SourceRunIDs {
			if allowed[id] && !seen[id] {
				point.SourceRunIDs = append(point.SourceRunIDs, id)
				seen[id] = true
			}
		}
		review.Changes = append(review.Changes, point)
		if len(review.Changes) == 3 {
			break
		}
	}
	if review.Problem == "" && review.Reason == "" && len(review.Changes) == 0 {
		return nil
	}
	return review
}

// repairJSONStrings escapes control characters and stray quotes that appear
// inside JSON string literals, leaving structure and existing escapes
// untouched. A quote inside a string only terminates it when the following
// text looks like JSON structure.
func repairJSONStrings(body string) string {
	var b strings.Builder
	b.Grow(len(body) + 16)
	inString, escaped := false, false
	for i, r := range body {
		if !inString {
			if r == '"' {
				inString = true
			}
			b.WriteRune(r)
			continue
		}
		switch {
		case escaped:
			escaped = false
			b.WriteRune(r)
		case r == '\\':
			escaped = true
			b.WriteRune(r)
		case r == '"' && closesJSONString(body[i+1:]):
			inString = false
			b.WriteRune(r)
		case r == '"':
			b.WriteString(`\"`)
		case r == '\n':
			b.WriteString(`\n`)
		case r == '\r':
			b.WriteString(`\r`)
		case r == '\t':
			b.WriteString(`\t`)
		case r < 0x20:
			fmt.Fprintf(&b, `\u%04x`, r)
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

func closesJSONString(rest string) bool {
	rest = strings.TrimLeft(rest, " \t\r\n")
	if rest == "" {
		return true
	}
	switch rest[0] {
	case ':':
		return true
	case ',':
		next := strings.TrimLeft(rest[1:], " \t\r\n")
		return next != "" && strings.ContainsRune(`"{[`, rune(next[0]))
	case '}', ']':
		next := strings.TrimLeft(rest[1:], " \t\r\n")
		return next == "" || strings.ContainsRune(`,}]`, rune(next[0]))
	}
	return false
}

var placeholderPattern = regexp.MustCompile(`\{\{[a-zA-Z_]+\}\}`)

// StaticCheck rejects candidates that cannot be correct regardless of replay:
// unchanged, empty, oversized, shrunk to a stub, or missing placeholders the
// current body relies on.
func StaticCheck(base, candidate string) error {
	base, candidate = strings.TrimSpace(base), strings.TrimSpace(candidate)
	if candidate == "" {
		return fmt.Errorf("new content is empty")
	}
	if candidate == base {
		return fmt.Errorf("new content is identical to current version")
	}
	if len(candidate) > maxCandidateBytes {
		return fmt.Errorf("new content exceeds %d bytes", maxCandidateBytes)
	}
	if len([]rune(base)) >= 200 && len([]rune(candidate))*3 < len([]rune(base)) {
		return fmt.Errorf("new content is more than two-thirds shorter than the current version; content may have been dropped")
	}
	for _, ph := range placeholderPattern.FindAllString(base, -1) {
		if !strings.Contains(candidate, ph) {
			return fmt.Errorf("new content is missing placeholder %s", ph)
		}
	}
	return nil
}

func extractJSONObject(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "```") {
		raw = strings.TrimPrefix(raw, "```json")
		raw = strings.TrimPrefix(raw, "```JSON")
		raw = strings.TrimPrefix(raw, "```")
		if i := strings.LastIndex(raw, "```"); i >= 0 {
			raw = raw[:i]
		}
		raw = strings.TrimSpace(raw)
	}
	start := strings.Index(raw, "{")
	end := strings.LastIndex(raw, "}")
	if start < 0 || end <= start {
		return ""
	}
	return raw[start : end+1]
}
