package tracker

import (
	"agentflow/internal/domain"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGitLabRefineryStatusRebaseMergeAndTrain(t *testing.T) {
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.Method+" "+r.URL.Path)
		switch {
		case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/merge_requests/42"):
			_ = json.NewEncoder(w).Encode(map[string]any{
				"state":                 "opened",
				"title":                 "Add JPY rounding guard",
				"web_url":               "https://gitlab.corp.local/novapay/checkout/-/merge_requests/42",
				"source_branch":         "feat/jpy-guard",
				"target_branch":         "main",
				"sha":                   "abc123def",
				"has_conflicts":         false,
				"detailed_merge_status": "mergeable",
				"head_pipeline":         map[string]any{"status": "success"},
			})
		case r.Method == http.MethodPut && strings.HasSuffix(r.URL.Path, "/merge_requests/42/rebase"):
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"rebase_in_progress":true}`))
		case r.Method == http.MethodPut && strings.HasSuffix(r.URL.Path, "/merge_requests/42/merge"):
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"state":"merged"}`))
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/merge_trains/merge_requests/42"):
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"id":99}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := &Service{gitHostAPIBase: srv.URL}
	cred := domain.GitHTTPCredentialSecret{
		GitHTTPCredential: domain.GitHTTPCredential{Platform: domain.GitPlatformGitLab, Host: "gitlab.corp.local"},
		Token:             "glpat-service-token",
	}
	mrURL := "https://gitlab.corp.local/novapay/checkout/-/merge_requests/42"

	st, err := svc.GetGitLabMRStatus(context.Background(), nil, cred, mrURL)
	if err != nil || st.SHA != "abc123def" || st.PipelineStatus != "success" || st.HasConflicts {
		t.Fatalf("unexpected MR status: st=%+v err=%v", st, err)
	}
	ok, _, err := svc.RebaseGitLabMR(context.Background(), nil, cred, mrURL)
	if err != nil || !ok {
		t.Fatalf("rebase failed: ok=%v err=%v", ok, err)
	}
	mStatus, _, err := svc.MergeGitLabMR(context.Background(), nil, cred, mrURL, st.SHA, false)
	if err != nil || mStatus != "merged" {
		t.Fatalf("merge failed: status=%s err=%v", mStatus, err)
	}
	tStatus, _, err := svc.AddGitLabMRToMergeTrain(context.Background(), nil, cred, mrURL, st.SHA)
	if err != nil || tStatus != "queued_train" {
		t.Fatalf("merge train failed: status=%s err=%v", tStatus, err)
	}
	if len(seen) != 4 {
		t.Fatalf("expected 4 GitLab API calls, got %v", seen)
	}
}
