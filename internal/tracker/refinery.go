package tracker

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/gitegress"
)

// GitLabMRStatus captures the live Merge Request state returned by GitLab REST
// API v4 for Refinery rebase, conflict detection, CI gate, and merge execution.
type GitLabMRStatus struct {
	State               string `json:"state"`
	Title               string `json:"title"`
	WebURL              string `json:"webUrl"`
	SourceBranch        string `json:"sourceBranch"`
	TargetBranch        string `json:"targetBranch"`
	SHA                 string `json:"sha"`
	HasConflicts        bool   `json:"hasConflicts"`
	DetailedMergeStatus string `json:"detailedMergeStatus"`
	PipelineStatus      string `json:"pipelineStatus"`
}

// ResolveGitLabCredential selects the best GitLab API credential for mrHost,
// preferring the project's sealed Service Identity token over individual member tokens.
func (s *Service) ResolveGitLabCredential(ctx context.Context, mrHost, svcHost, svcToken string, fallbackUserID int64) (domain.GitHTTPCredentialSecret, string, bool) {
	mrHost = strings.ToLower(strings.TrimSpace(mrHost))
	if mrHost == "" {
		return domain.GitHTTPCredentialSecret{}, "", false
	}
	if tok := strings.TrimSpace(svcToken); tok != "" {
		normSvc := strings.ToLower(strings.TrimSpace(svcHost))
		if u, err := url.Parse(normSvc); err == nil && u.Host != "" {
			normSvc = strings.ToLower(u.Host)
		}
		if normSvc == "" || normSvc == mrHost {
			return domain.GitHTTPCredentialSecret{
				GitHTTPCredential: domain.GitHTTPCredential{Platform: domain.GitPlatformGitLab, Host: mrHost},
				Token:             tok,
			}, "Project Service Identity", true
		}
	}
	creds, _ := s.projectAuth.(GitHTTPCredentialStore)
	if creds != nil && fallbackUserID > 0 {
		if cred, ok := creds.GitHTTPCredentialForHost(ctx, fallbackUserID, mrHost); ok && cred.Token != "" && cred.Platform == domain.GitPlatformGitLab {
			return cred, "Member GitLab token", true
		}
	}
	return domain.GitHTTPCredentialSecret{}, "", false
}

func (s *Service) gitlabAPIBaseAndClient(lookup gitegress.HTTPSHostLookup, cred domain.GitHTTPCredentialSecret) (string, *http.Client) {
	base, client := cred.APIBase(), gitegress.Client(lookup)
	if s.gitHostAPIBase != "" {
		base, client = s.gitHostAPIBase, http.DefaultClient
	}
	return base, client
}

// GetGitLabMRStatus queries GitLab v4 GET /projects/:path/merge_requests/:iid
// to inspect mergeability, conflicts, HEAD SHA, and latest pipeline status.
func (s *Service) GetGitLabMRStatus(ctx context.Context, lookup gitegress.HTTPSHostLookup, cred domain.GitHTTPCredentialSecret, mrURL string) (GitLabMRStatus, error) {
	host, projectPath, iid, ok := ParseGitLabMRURL(mrURL)
	if !ok {
		return GitLabMRStatus{}, fmt.Errorf("invalid GitLab MR URL %q", mrURL)
	}
	base, client := s.gitlabAPIBaseAndClient(lookup, cred)
	if base == "" {
		return GitLabMRStatus{}, fmt.Errorf("GitLab host %s has no API base URL", host)
	}
	endpoint := base + "/projects/" + url.PathEscape(projectPath) + "/merge_requests/" + strconv.Itoa(iid)
	callCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(callCtx, http.MethodGet, endpoint, nil)
	if err != nil {
		return GitLabMRStatus{}, err
	}
	req.Header.Set(cred.APIAuthHeader())
	res, err := client.Do(req)
	if err != nil {
		return GitLabMRStatus{}, fmt.Errorf("GitLab MR status request failed: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return GitLabMRStatus{}, fmt.Errorf("GitLab MR status HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	var payload struct {
		State               string `json:"state"`
		Title               string `json:"title"`
		WebURL              string `json:"web_url"`
		SourceBranch        string `json:"source_branch"`
		TargetBranch        string `json:"target_branch"`
		SHA                 string `json:"sha"`
		HasConflicts        bool   `json:"has_conflicts"`
		DetailedMergeStatus string `json:"detailed_merge_status"`
		HeadPipeline        *struct {
			Status string `json:"status"`
		} `json:"head_pipeline"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(&payload); err != nil {
		return GitLabMRStatus{}, err
	}
	pipe := ""
	if payload.HeadPipeline != nil {
		pipe = strings.ToLower(strings.TrimSpace(payload.HeadPipeline.Status))
	}
	return GitLabMRStatus{
		State:               normalizeMRState(payload.State),
		Title:               payload.Title,
		WebURL:              payload.WebURL,
		SourceBranch:        payload.SourceBranch,
		TargetBranch:        payload.TargetBranch,
		SHA:                 payload.SHA,
		HasConflicts:        payload.HasConflicts || strings.EqualFold(payload.DetailedMergeStatus, "conflict"),
		DetailedMergeStatus: strings.ToLower(strings.TrimSpace(payload.DetailedMergeStatus)),
		PipelineStatus:      pipe,
	}, nil
}

// RebaseGitLabMR asks GitLab to rebase the MR onto the latest target branch
// (PUT /projects/:path/merge_requests/:iid/rebase).
func (s *Service) RebaseGitLabMR(ctx context.Context, lookup gitegress.HTTPSHostLookup, cred domain.GitHTTPCredentialSecret, mrURL string) (bool, string, error) {
	host, projectPath, iid, ok := ParseGitLabMRURL(mrURL)
	if !ok {
		return false, "", fmt.Errorf("invalid GitLab MR URL %q", mrURL)
	}
	base, client := s.gitlabAPIBaseAndClient(lookup, cred)
	if base == "" {
		return false, "", fmt.Errorf("GitLab host %s has no API base URL", host)
	}
	endpoint := base + "/projects/" + url.PathEscape(projectPath) + "/merge_requests/" + strconv.Itoa(iid) + "/rebase"
	callCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(callCtx, http.MethodPut, endpoint, nil)
	if err != nil {
		return false, "", err
	}
	req.Header.Set(cred.APIAuthHeader())
	res, err := client.Do(req)
	if err != nil {
		return false, "", fmt.Errorf("GitLab rebase request failed: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1024))
	if res.StatusCode == http.StatusConflict || res.StatusCode == http.StatusUnprocessableEntity {
		return false, strings.TrimSpace(string(raw)), nil
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return false, "", fmt.Errorf("GitLab rebase HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	return true, "Rebase scheduled on GitLab", nil
}

// MergeGitLabMR merges one MR on GitLab with optional SHA guard and MWPS mode.
func (s *Service) MergeGitLabMR(ctx context.Context, lookup gitegress.HTTPSHostLookup, cred domain.GitHTTPCredentialSecret, mrURL, expectedSHA string, mwps bool) (status, detail string, err error) {
	host, projectPath, iid, ok := ParseGitLabMRURL(mrURL)
	if !ok {
		return "skipped", "Invalid GitLab MR URL", nil
	}
	base, client := s.gitlabAPIBaseAndClient(lookup, cred)
	if base == "" {
		return "", "", fmt.Errorf("GitLab host %s has no API base URL", host)
	}
	endpoint := base + "/projects/" + url.PathEscape(projectPath) + "/merge_requests/" + strconv.Itoa(iid) + "/merge"
	payload := map[string]any{
		"merge_when_pipeline_succeeds": mwps,
		"should_remove_source_branch":  false,
	}
	if sha := strings.TrimSpace(expectedSHA); sha != "" {
		payload["sha"] = sha
	}
	body, _ := json.Marshal(payload)
	callCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(callCtx, http.MethodPut, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(cred.APIAuthHeader())
	res, err := client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("GitLab merge request failed: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1024))
	if res.StatusCode == http.StatusConflict || res.StatusCode == http.StatusMethodNotAllowed || res.StatusCode == http.StatusNotAcceptable || res.StatusCode == http.StatusUnprocessableEntity {
		return "conflict", strings.TrimSpace(string(raw)), nil
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", "", fmt.Errorf("GitLab merge HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	if mwps {
		return "scheduled", fmt.Sprintf("Scheduled MWPS merge on %s!%d", projectPath, iid), nil
	}
	return "merged", fmt.Sprintf("Merged %s!%d cleanly via Refinery", projectPath, iid), nil
}

// AddGitLabMRToMergeTrain enqueues an MR onto GitLab Premium/Ultimate Merge Trains.
func (s *Service) AddGitLabMRToMergeTrain(ctx context.Context, lookup gitegress.HTTPSHostLookup, cred domain.GitHTTPCredentialSecret, mrURL, expectedSHA string) (status, detail string, err error) {
	host, projectPath, iid, ok := ParseGitLabMRURL(mrURL)
	if !ok {
		return "skipped", "Invalid GitLab MR URL", nil
	}
	base, client := s.gitlabAPIBaseAndClient(lookup, cred)
	if base == "" {
		return "", "", fmt.Errorf("GitLab host %s has no API base URL", host)
	}
	endpoint := base + "/projects/" + url.PathEscape(projectPath) + "/merge_trains/merge_requests/" + strconv.Itoa(iid)
	payload := map[string]any{"when_pipeline_succeeds": true}
	if sha := strings.TrimSpace(expectedSHA); sha != "" {
		payload["sha"] = sha
	}
	body, _ := json.Marshal(payload)
	callCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(callCtx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(cred.APIAuthHeader())
	res, err := client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("GitLab merge train request failed: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1024))
	if res.StatusCode == http.StatusConflict || res.StatusCode == http.StatusUnprocessableEntity {
		return "conflict", strings.TrimSpace(string(raw)), nil
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", "", fmt.Errorf("GitLab merge train HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	return "queued_train", fmt.Sprintf("Added %s!%d to GitLab Merge Train", projectPath, iid), nil
}
