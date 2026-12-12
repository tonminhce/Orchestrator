package holdout

import (
	"agentflow/internal/domain"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEvaluatorCommandWorkspacePreviewAndSSRFGuard(t *testing.T) {
	// 1. Command check runs read-only script against actual workspace dir.
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "result.txt"), []byte("JPY=1500\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cmdSc := domain.HoldoutScenario{
		ID:               "ho-cmd",
		Title:            "Workspace JPY output",
		CheckType:        domain.HoldoutCheckCommand,
		Script:           `test "$HOLDOUT_READONLY" = "1" && cat "$HOLDOUT_WORKSPACE/result.txt"`,
		ExpectedContains: "JPY=1500\n!1500.00",
		Blind:            true,
	}
	res := ExecuteScenario(context.Background(), cmdSc, Options{WorkspaceDir: ws})
	if !res.Passed {
		t.Fatalf("expected command holdout pass, got %+v", res)
	}

	// 2. HTTP check substitutes {{preview_url}}.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()
	httpSc := domain.HoldoutScenario{
		ID:               "ho-http",
		Title:            "Preview health",
		CheckType:        domain.HoldoutCheckHTTP,
		TargetURL:        "{{preview_url}}/healthz",
		ExpectedStatus:   200,
		ExpectedContains: `"ok":true`,
		Blind:            true,
	}
	hRes := ExecuteScenario(context.Background(), httpSc, Options{PreviewURL: srv.URL})
	if !hRes.Passed {
		t.Fatalf("expected preview HTTP holdout pass, got %+v", hRes)
	}

	// 3. SSRF guard blocks link-local cloud metadata IP.
	ssrfSc := domain.HoldoutScenario{
		ID:        "ho-ssrf",
		Title:     "Metadata blocked",
		CheckType: domain.HoldoutCheckHTTP,
		TargetURL: "http://169.254.169.254/latest/meta-data/",
		Blind:     true,
	}
	sRes := ExecuteScenario(context.Background(), ssrfSc, Options{})
	if sRes.Passed || !strings.Contains(sRes.Diagnostic, "blocked") {
		t.Fatalf("expected SSRF metadata block, got %+v", sRes)
	}

	// 4. BlindFeedback masks raw assertion rules.
	failSc := domain.HoldoutScenario{
		ID:               "ho-blind",
		Title:            "Decimal rounding",
		CheckType:        domain.HoldoutCheckAssertion,
		ExpectedContains: "SECRET_INTERNAL_TOKEN\n!float64",
		Blind:            true,
	}
	results, p, f := Evaluate(context.Background(), []domain.HoldoutScenario{failSc}, Options{Corpus: "float64"})
	if p != 0 || f != 1 {
		t.Fatalf("expected 0/1, got %d/%d", p, f)
	}
	fb := BlindFeedback(domain.HoldoutEvaluation{Total: 1, Passed: p, Failed: f, Results: results})
	if strings.Contains(fb, "SECRET_INTERNAL_TOKEN") || strings.Contains(fb, "float64") {
		t.Fatalf("BlindFeedback leaked secret rule: %q", fb)
	}
}
