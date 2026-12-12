package holdout

import (
	"agentflow/internal/domain"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Options supplies run/workspace context for deterministic Holdout evaluation.
type Options struct {
	Corpus          string
	WorkspaceDir    string
	RemoteWorkspace bool
	PreviewURL      string
	HTTPTimeout     time.Duration
	CommandTimeout  time.Duration
}

// Evaluate runs all supplied holdout scenarios sequentially and returns case
// results along with pass/fail counts.
func Evaluate(ctx context.Context, scenarios []domain.HoldoutScenario, opts Options) ([]domain.HoldoutCaseResult, int, int) {
	results := make([]domain.HoldoutCaseResult, 0, len(scenarios))
	passed, failed := 0, 0
	for _, sc := range scenarios {
		res := ExecuteScenario(ctx, sc, opts)
		if res.Passed {
			passed++
		} else {
			failed++
		}
		results = append(results, res)
	}
	return results, passed, failed
}

// ExecuteScenario evaluates one holdout scenario in isolation.
func ExecuteScenario(ctx context.Context, sc domain.HoldoutScenario, opts Options) domain.HoldoutCaseResult {
	start := time.Now()
	res := domain.HoldoutCaseResult{
		ScenarioID: sc.ID,
		Title:      sc.Title,
		CheckType:  sc.CheckType,
		Blind:      sc.Blind,
	}
	switch sc.CheckType {
	case domain.HoldoutCheckHTTP:
		ok, diag := runHTTPCheck(ctx, sc, opts)
		res.Passed, res.Diagnostic = ok, diag
	case domain.HoldoutCheckCommand:
		ok, diag := runCommandCheck(ctx, sc, opts)
		res.Passed, res.Diagnostic = ok, diag
	default:
		ok, diag := runAssertionCheck(sc.ExpectedContains, opts.Corpus)
		res.Passed, res.Diagnostic = ok, diag
	}
	res.DurationMS = time.Since(start).Milliseconds()
	if res.Passed {
		res.BlindDiagnostic = fmt.Sprintf("Holdout %q passed", sc.Title)
	} else {
		res.BlindDiagnostic = fmt.Sprintf("Holdout %q failed behavioral verification (details masked from Coder agent; verify edge cases against spec without modifying tests)", sc.Title)
	}
	return res
}

// BlindFeedback formats a safe rework prompt for Coder agents that masks raw
// assertion rules, scripts, and URLs for every scenario marked Blind=true.
func BlindFeedback(ev domain.HoldoutEvaluation) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Automated Holdout Verification failed (%d/%d passed). Fix the behavioral regression(s) below without weakening or deleting existing tests:", ev.Passed, ev.Total)
	for _, r := range ev.Results {
		if r.Passed {
			continue
		}
		msg := r.BlindDiagnostic
		if !r.Blind && strings.TrimSpace(r.Diagnostic) != "" {
			msg = fmt.Sprintf("%s: %s", r.Title, r.Diagnostic)
		}
		fmt.Fprintf(&b, "\n- %s", msg)
	}
	return b.String()
}

// FailedScenarioIDs returns the sorted-order IDs of failing scenarios in ev.
func FailedScenarioIDs(ev domain.HoldoutEvaluation) []string {
	var ids []string
	for _, r := range ev.Results {
		if !r.Passed && r.ScenarioID != "" {
			ids = append(ids, r.ScenarioID)
		}
	}
	return ids
}

func runAssertionCheck(expectedContains, corpus string) (bool, string) {
	lines := strings.Split(expectedContains, "\n")
	checked := 0
	for _, raw := range lines {
		rule := strings.TrimSpace(raw)
		if rule == "" {
			continue
		}
		checked++
		if forbidden, neg := strings.CutPrefix(rule, "!"); neg {
			forbidden = strings.TrimSpace(forbidden)
			if forbidden != "" && strings.Contains(corpus, forbidden) {
				return false, fmt.Sprintf("forbidden pattern %q appeared in output", forbidden)
			}
			continue
		}
		if !strings.Contains(corpus, rule) {
			return false, fmt.Sprintf("expected behavioral marker %q not found", rule)
		}
	}
	if checked == 0 {
		return true, "no assertion clauses configured"
	}
	return true, fmt.Sprintf("all %d behavioral assertion(s) satisfied", checked)
}

func runHTTPCheck(ctx context.Context, sc domain.HoldoutScenario, opts Options) (bool, string) {
	rawURL := strings.TrimSpace(sc.TargetURL)
	if strings.Contains(rawURL, "{{preview_url}}") {
		preview := strings.TrimRight(strings.TrimSpace(opts.PreviewURL), "/")
		if preview == "" {
			return false, "holdout target uses {{preview_url}} but no run preview is available"
		}
		rawURL = strings.ReplaceAll(rawURL, "{{preview_url}}", preview)
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return false, "invalid holdout HTTP target URL"
	}
	if blockedReason := checkHoldoutURLSafety(parsed); blockedReason != "" {
		return false, blockedReason
	}
	method := strings.ToUpper(strings.TrimSpace(sc.HTTPMethod))
	if method == "" {
		method = http.MethodGet
	}
	timeout := opts.HTTPTimeout
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(callCtx, method, parsed.String(), nil)
	if err != nil {
		return false, err.Error()
	}
	resp, err := (&http.Client{Timeout: timeout}).Do(req)
	if err != nil {
		return false, fmt.Sprintf("HTTP request failed: %v", err)
	}
	defer resp.Body.Close()
	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
	wantStatus := sc.ExpectedStatus
	if wantStatus <= 0 {
		wantStatus = http.StatusOK
	}
	if resp.StatusCode != wantStatus {
		return false, fmt.Sprintf("HTTP %s %s returned %d, expected %d", method, parsed.Path, resp.StatusCode, wantStatus)
	}
	if strings.TrimSpace(sc.ExpectedContains) != "" {
		return runAssertionCheck(sc.ExpectedContains, string(bodyBytes))
	}
	return true, fmt.Sprintf("HTTP %d matched expected status", resp.StatusCode)
}

// checkHoldoutURLSafety blocks cloud metadata and link-local addresses (SSRF
// guard) while still permitting localhost/loopback dev & preview servers.
func checkHoldoutURLSafety(u *url.URL) string {
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" {
		return "missing host in holdout URL"
	}
	if host == "metadata.google.internal" || host == "metadata" {
		return "blocked cloud metadata host in holdout HTTP check"
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
			return fmt.Sprintf("blocked link-local/metadata IP %s in holdout HTTP check", host)
		}
	}
	return ""
}

func runCommandCheck(ctx context.Context, sc domain.HoldoutScenario, opts Options) (bool, string) {
	script := strings.TrimSpace(sc.Script)
	if script == "" {
		return false, "empty holdout script"
	}
	if opts.RemoteWorkspace {
		return false, "command holdout cannot run locally against a remote runner workspace"
	}
	scriptDir, err := os.MkdirTemp("", "orqestra-holdout-*")
	if err != nil {
		return false, err.Error()
	}
	defer os.RemoveAll(scriptDir)
	scriptPath := filepath.Join(scriptDir, "check.sh")
	if err := os.WriteFile(scriptPath, []byte("#!/bin/sh\nset -e\n"+script+"\n"), 0o500); err != nil {
		return false, err.Error()
	}
	workDir := scriptDir
	if ws := strings.TrimSpace(opts.WorkspaceDir); ws != "" {
		if info, statErr := os.Stat(ws); statErr == nil && info.IsDir() {
			workDir = ws
		}
	}
	timeout := opts.CommandTimeout
	if timeout <= 0 {
		timeout = 20 * time.Second
	}
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(callCtx, "/bin/sh", scriptPath)
	cmd.Dir = workDir
	cmd.Env = []string{
		"PATH=/usr/local/bin:/usr/bin:/bin",
		"HOLDOUT_READONLY=1",
		"HOLDOUT_WORKSPACE=" + workDir,
	}
	out, err := cmd.CombinedOutput()
	outText := strings.TrimSpace(string(out))
	if err != nil {
		if len(outText) > 400 {
			outText = outText[:400] + "…"
		}
		return false, fmt.Sprintf("command exited with error (%v): %s", err, outText)
	}
	if strings.TrimSpace(sc.ExpectedContains) != "" {
		return runAssertionCheck(sc.ExpectedContains, outText)
	}
	return true, "holdout command exited 0"
}
