package factory

import (
	"agentflow/internal/domain"
	"agentflow/internal/gitwork"
	"fmt"
	"path"
	"slices"
	"strings"
	"time"
)

// ClassifyOptions carries non-diff signals for Ship / Show / Ask routing.
type ClassifyOptions struct {
	IssueLabels          []string
	UpstreamStruggled    bool // true when upstream agent hit retries/reworks/turn limits
	HoldoutExhausted     bool // true when Holdout failed and cannot auto-rework further
	RemoteHoldoutSkipped bool // true when command holdouts could not run on a remote runner
}

// MatchGlob reports whether slash-normalized filePath matches pattern.
// Supports "**" across path segments, "*", and "?".
func MatchGlob(pattern, filePath string) bool {
	p := strings.TrimPrefix(strings.ReplaceAll(strings.TrimSpace(pattern), "\\", "/"), "/")
	f := strings.TrimPrefix(strings.ReplaceAll(strings.TrimSpace(filePath), "\\", "/"), "/")
	if p == "" || f == "" {
		return false
	}
	// Pattern ending with "/" matches everything beneath that directory.
	if strings.HasSuffix(p, "/") {
		p += "**"
	}
	pSegs := strings.Split(p, "/")
	fSegs := strings.Split(f, "/")
	// A bare pattern without "/" (e.g. "Dockerfile*" or "go.mod") matches
	// either the root file or any file with that basename (GitLab CODEOWNERS / gitignore convention).
	if len(pSegs) == 1 && !strings.Contains(p, "**") {
		if ok, _ := path.Match(p, f); ok {
			return true
		}
		if ok, _ := path.Match(p, fSegs[len(fSegs)-1]); ok {
			return true
		}
		return false
	}
	return matchSegments(pSegs, fSegs)
}

func matchSegments(pSegs, fSegs []string) bool {
	if len(pSegs) == 0 {
		return len(fSegs) == 0
	}
	if pSegs[0] == "**" {
		// "**" matches zero or more path segments.
		for i := 0; i <= len(fSegs); i++ {
			if matchSegments(pSegs[1:], fSegs[i:]) {
				return true
			}
		}
		return false
	}
	if len(fSegs) == 0 {
		return false
	}
	ok, err := path.Match(pSegs[0], fSegs[0])
	if err != nil || !ok {
		return false
	}
	return matchSegments(pSegs[1:], fSegs[1:])
}

// IsTestFilePath reports whether filePath looks like a unit/integration/E2E test file.
func IsTestFilePath(filePath string) bool {
	lower := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(filePath), "\\", "/"))
	base := path.Base(lower)
	switch {
	case strings.HasSuffix(base, "_test.go"),
		strings.HasSuffix(base, "_test.py"),
		strings.HasPrefix(base, "test_"),
		strings.Contains(base, ".test."),
		strings.Contains(base, ".spec."),
		strings.Contains(lower, "/__tests__/"),
		strings.Contains(lower, "/tests/"),
		strings.HasPrefix(lower, "tests/"),
		strings.HasPrefix(lower, "e2e/"):
		return true
	default:
		return false
	}
}

// SummarizePatchFiles aggregates deterministic diff metrics and flags sensitive
// paths and test-line deletions.
func SummarizePatchFiles(files []gitwork.PatchFileSummary, askPatterns []string) domain.FactoryDiffSummary {
	summary := domain.FactoryDiffSummary{Available: true}
	for _, f := range files {
		p := strings.TrimPrefix(strings.ReplaceAll(strings.TrimSpace(f.Path), "\\", "/"), "/")
		if p == "" {
			continue
		}
		summary.FilesChanged++
		summary.LinesAdded += f.Added
		summary.LinesDeleted += f.Deleted
		summary.TotalLOC += f.Added + f.Deleted
		summary.TouchedPaths = append(summary.TouchedPaths, p)
		if f.Binary {
			summary.BinaryFiles++
		}
		if IsTestFilePath(p) {
			summary.AddedTestLines += f.Added
			summary.DeletedTestLines += f.Deleted
		}
		for _, pat := range askPatterns {
			if MatchGlob(pat, p) {
				summary.SensitivePaths = append(summary.SensitivePaths, p)
				break
			}
		}
	}
	return summary
}

// ParseCodeOwners parses standard GitLab .gitlab/CODEOWNERS (or CODEOWNERS)
// content and returns the deduplicated set of owners matching touchedPaths.
// Follows GitLab's last-matching-rule-wins semantics per section.
func ParseCodeOwners(content string, touchedPaths []string) []string {
	if strings.TrimSpace(content) == "" || len(touchedPaths) == 0 {
		return nil
	}
	type rule struct {
		section string
		pattern string
		owners  []string
	}
	var rules []rule
	currentSection := "default"
	for _, rawLine := range strings.Split(content, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		// Section headers in GitLab CODEOWNERS look like `[Security]` or `^[Ledger][2]`.
		if strings.HasPrefix(line, "[") || strings.HasPrefix(line, "^[") {
			currentSection = strings.TrimLeft(line, "^")
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		pattern := fields[0]
		var owners []string
		for _, tok := range fields[1:] {
			if strings.HasPrefix(tok, "#") {
				break
			}
			if strings.HasPrefix(tok, "@") || strings.Contains(tok, "@") {
				owners = append(owners, tok)
			}
		}
		if len(owners) > 0 {
			rules = append(rules, rule{section: currentSection, pattern: pattern, owners: owners})
		}
	}
	if len(rules) == 0 {
		return nil
	}
	ownerSet := map[string]bool{}
	var out []string
	for _, filePath := range touchedPaths {
		// Last matching rule wins per section.
		matchedBySection := map[string][]string{}
		for _, r := range rules {
			if MatchGlob(r.pattern, filePath) {
				matchedBySection[r.section] = r.owners
			}
		}
		for _, owners := range matchedBySection {
			for _, o := range owners {
				if !ownerSet[o] {
					ownerSet[o] = true
					out = append(out, o)
				}
			}
		}
	}
	slices.Sort(out)
	return out
}

func tierRank(tier string) int {
	switch domain.NormalizeAutonomyMode(tier) {
	case domain.AutonomyShip:
		return 0
	case domain.AutonomyShow:
		return 1
	default:
		return 2
	}
}

func maxTier(a, b string) string {
	if tierRank(a) >= tierRank(b) {
		return domain.NormalizeAutonomyMode(a)
	}
	return domain.NormalizeAutonomyMode(b)
}

// ClassifyGate deterministically computes the effective Ship / Show / Ask tier
// and auditable reasons for a Delivery Approval Gate.
func ClassifyGate(policy domain.FactoryPolicy, diff domain.FactoryDiffSummary, eval *domain.HoldoutEvaluation, codeOwners []string, opts ClassifyOptions) domain.FactoryGateDecision {
	tier := domain.AutonomyShip
	var reasons []string

	// Project ceiling (e.g. core ledger pins MaxAutonomyMode=ask so nothing auto-ships).
	ceiling := domain.NormalizeAutonomyMode(policy.MaxAutonomyMode)
	if tierRank(ceiling) > tierRank(tier) {
		tier = ceiling
		reasons = append(reasons, fmt.Sprintf("Project autonomy ceiling is %s", strings.ToUpper(ceiling)))
	}

	// Explicit issue labels override safely upward.
	for _, raw := range opts.IssueLabels {
		lbl := strings.ToLower(strings.TrimSpace(raw))
		switch lbl {
		case "risk:ask", "tier:ask", "require-ask":
			tier = maxTier(tier, domain.AutonomyAsk)
			reasons = append(reasons, fmt.Sprintf("Requirement label %q forces Ask review", raw))
		case "risk:show", "no-auto-ship":
			tier = maxTier(tier, domain.AutonomyShow)
			reasons = append(reasons, fmt.Sprintf("Requirement label %q prevents auto-Ship", raw))
		}
	}

	// Holdout verification outcomes.
	var evalID string
	var hoTotal, hoPassed, hoFailed int
	var hoFailedIDs []string
	if eval != nil {
		evalID = eval.ID
		hoTotal, hoPassed, hoFailed = eval.Total, eval.Passed, eval.Failed
		for _, r := range eval.Results {
			if !r.Passed && r.ScenarioID != "" {
				hoFailedIDs = append(hoFailedIDs, r.ScenarioID)
			}
		}
	}
	if opts.HoldoutExhausted || hoFailed > 0 {
		tier = maxTier(tier, domain.AutonomyAsk)
		reasons = append(reasons, fmt.Sprintf("Holdout Verification failed (%d/%d passed)", hoPassed, hoTotal))
	} else if opts.RemoteHoldoutSkipped {
		tier = maxTier(tier, domain.AutonomyShow)
		reasons = append(reasons, "Command holdout skipped on remote runner; escalated from Ship to Show")
	} else if hoTotal == 0 && policy.RequireHoldoutForShip {
		tier = maxTier(tier, domain.AutonomyShow)
		reasons = append(reasons, "Project has 0 enabled holdout scenarios (Require Holdout for Ship is on)")
	} else if hoTotal > 0 {
		reasons = append(reasons, fmt.Sprintf("Holdout Verification passed (%d/%d scenarios)", hoPassed, hoTotal))
	}

	// Diff-based deterministic risk checks (fail-closed when diff is unavailable).
	if !diff.Available {
		tier = maxTier(tier, domain.AutonomyShow)
		reasons = append(reasons, "Git diff inventory unavailable; escalated from Ship to Show")
	} else {
		if len(diff.SensitivePaths) > 0 {
			tier = maxTier(tier, domain.AutonomyAsk)
			sample := diff.SensitivePaths
			if len(sample) > 3 {
				sample = sample[:3]
			}
			reasons = append(reasons, fmt.Sprintf("Touched sensitive path(s): %s", strings.Join(sample, ", ")))
		}
		if policy.RequireZeroDeletedTestsForShip && diff.DeletedTestLines > diff.AddedTestLines {
			tier = maxTier(tier, domain.AutonomyAsk)
			reasons = append(reasons, fmt.Sprintf("Deleted test coverage detected (-%d / +%d test lines)", diff.DeletedTestLines, diff.AddedTestLines))
		}
		showMaxFiles := policy.ShowMaxFiles
		if showMaxFiles <= 0 {
			showMaxFiles = 20
		}
		showMaxLOC := policy.ShowMaxLOC
		if showMaxLOC <= 0 {
			showMaxLOC = 600
		}
		shipMaxFiles := policy.ShipMaxFiles
		if shipMaxFiles <= 0 {
			shipMaxFiles = 5
		}
		shipMaxLOC := policy.ShipMaxLOC
		if shipMaxLOC <= 0 {
			shipMaxLOC = 150
		}
		switch {
		case diff.FilesChanged > showMaxFiles || diff.TotalLOC > showMaxLOC:
			tier = maxTier(tier, domain.AutonomyAsk)
			reasons = append(reasons, fmt.Sprintf("Diff size (%d files, %d LOC) exceeds Show budget (%d files / %d LOC)", diff.FilesChanged, diff.TotalLOC, showMaxFiles, showMaxLOC))
		case diff.FilesChanged > shipMaxFiles || diff.TotalLOC > shipMaxLOC:
			tier = maxTier(tier, domain.AutonomyShow)
			reasons = append(reasons, fmt.Sprintf("Diff size (%d files, %d LOC) exceeds Ship budget (%d files / %d LOC)", diff.FilesChanged, diff.TotalLOC, shipMaxFiles, shipMaxLOC))
		default:
			reasons = append(reasons, fmt.Sprintf("Diff within Ship budget (%d files, +%d/-%d LOC)", diff.FilesChanged, diff.LinesAdded, diff.LinesDeleted))
		}
	}

	if opts.UpstreamStruggled {
		tier = maxTier(tier, domain.AutonomyShow)
		reasons = append(reasons, "Upstream agent needed rework or retry; escalated to Show for human verification")
	}

	if len(codeOwners) > 0 && tier == domain.AutonomyAsk {
		reasons = append(reasons, fmt.Sprintf("CODEOWNERS matched: %s", strings.Join(codeOwners, ", ")))
	}

	outcome := domain.GateOutcomeWaitHuman
	if tier == domain.AutonomyShip && hoFailed == 0 && !opts.HoldoutExhausted {
		outcome = domain.GateOutcomeAutoApproved
	}
	diffCopy := diff
	return domain.FactoryGateDecision{
		EffectiveTier:       tier,
		Outcome:             outcome,
		Reasons:             reasons,
		Diff:                &diffCopy,
		CodeOwners:          codeOwners,
		HoldoutEvaluationID: evalID,
		HoldoutTotal:        hoTotal,
		HoldoutPassed:       hoPassed,
		HoldoutFailed:       hoFailed,
		HoldoutFailedIDs:    hoFailedIDs,
		EvaluatedAt:         time.Now().UTC(),
	}
}
