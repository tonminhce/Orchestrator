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

// GitHTTPCredentialStore is implemented by a ProjectAuthStore that keeps
// users' per-host Git HTTP credentials.
type GitHTTPCredentialStore interface {
	GitHTTPCredentialForHost(ctx context.Context, userID int64, host string) (domain.GitHTTPCredentialSecret, bool)
}

// refreshExternalDelivery refreshes a GitHub Enterprise PR or GitLab MR with
// the Git HTTP credential of the user who registered it. Without one the row
// is left as is: ok is false and there is no error.
func (s *Service) refreshExternalDelivery(store MRDeliveryStore, row domain.MRDeliveryState) (ok bool, err error) {
	platform, host, path, valid := domain.ExternalMRProject(row.MRProject)
	if strings.HasPrefix(row.MRProject, "github:") {
		info, ok := domain.ParseRepositoryURL("https://github.com/" + strings.TrimPrefix(row.MRProject, "github:"))
		if ok && info.Project == row.MRProject {
			platform, host, path, valid = domain.GitPlatformGitHub, "github.com", strings.TrimPrefix(row.MRProject, "github:"), true
		}
	}
	if !valid || row.MRIID <= 0 {
		return false, fmt.Errorf("invalid MR project %q", row.MRProject)
	}
	creds, _ := s.projectAuth.(GitHTTPCredentialStore)
	if creds == nil || row.RegisteredBy <= 0 {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cred, found := creds.GitHTTPCredentialForHost(ctx, row.RegisteredBy, host)
	if !found || cred.Token == "" || cred.Platform != platform {
		return false, nil
	}
	var state, target string
	var mergedAt time.Time
	if platform == domain.GitPlatformGitLab {
		var mr struct {
			State        string     `json:"state"`
			TargetBranch string     `json:"target_branch"`
			MergedAt     *time.Time `json:"merged_at"`
		}
		if err := s.gitHostGet(ctx, store.PlatformGitHTTPSAddresses, cred, "/projects/"+url.PathEscape(path)+"/merge_requests/"+strconv.Itoa(row.MRIID), &mr); err != nil {
			return false, err
		}
		if mr.State == "locked" {
			mr.State = "opened"
		}
		state, target = normalizeMRState(mr.State), mr.TargetBranch
		if mr.MergedAt != nil && state == "merged" {
			mergedAt = mr.MergedAt.UTC()
		}
	} else {
		var p githubPull
		if err := s.gitHostGet(ctx, store.PlatformGitHTTPSAddresses, cred, "/repos/"+path+"/pulls/"+strconv.Itoa(row.MRIID), &p); err != nil {
			return false, err
		}
		d := p.delivery(row.MRProject)
		state, target, mergedAt = d.GongfengState, d.TargetBranch, p.mergedAt()
	}
	if state == "" {
		return false, fmt.Errorf("%s returned no state for %s!%d", host, row.MRProject, row.MRIID)
	}
	return true, store.UpdateMRDeliveryState(row.MRProject, row.MRIID, state, target, mergedAt, time.Now().UTC())
}

func (s *Service) gitHostGet(ctx context.Context, lookup gitegress.HTTPSHostLookup, cred domain.GitHTTPCredentialSecret, path string, out any) error {
	base, client := cred.APIBase(), gitegress.Client(lookup)
	if cred.Host == "github.com" && s.githubAPIBase != "" {
		base, client = s.githubAPIBase, http.DefaultClient
	}
	if s.gitHostAPIBase != "" {
		base, client = s.gitHostAPIBase, http.DefaultClient
	}
	if base == "" {
		return fmt.Errorf("%s has no API the platform can call", cred.Host)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set(cred.APIAuthHeader())
	if cred.Platform == domain.GitPlatformGitHub {
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("%s request failed: %w", cred.Host, err)
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("%s returned HTTP %d; check the registering user's Git access token for this host", cred.Host, res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(out)
}

// ParseGitLabMRURL extracts (host, projectPath, mrIID) from a self-hosted or
// gitlab.com Merge Request URL such as:
//
//	https://gitlab.company.local/group/sub/repo/-/merge_requests/42
func ParseGitLabMRURL(raw string) (host, projectPath string, iid int, ok bool) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return "", "", 0, false
	}
	p := strings.Trim(u.Path, "/")
	idx := strings.Index(p, "/-/merge_requests/")
	if idx <= 0 {
		return "", "", 0, false
	}
	projectPath = strings.Trim(p[:idx], "/")
	rest := p[idx+len("/-/merge_requests/"):]
	if slash := strings.IndexByte(rest, '/'); slash >= 0 {
		rest = rest[:slash]
	}
	n, err := strconv.Atoi(rest)
	if err != nil || n <= 0 || projectPath == "" {
		return "", "", 0, false
	}
	return strings.ToLower(u.Host), projectPath, n, true
}

// ScheduleGitLabAutoMerge invokes GitLab REST API v4 PUT /merge with
// merge_when_pipeline_succeeds=true so GitLab CI still enforces the final lock
// before merging a Ship-tier auto-approved MR.
func (s *Service) ScheduleGitLabAutoMerge(ctx context.Context, lookup gitegress.HTTPSHostLookup, userID int64, mrURL string) (status, detail string, err error) {
	host, _, _, ok := ParseGitLabMRURL(mrURL)
	if !ok {
		return "skipped", "No self-hosted GitLab MR URL linked to this run", nil
	}
	creds, _ := s.projectAuth.(GitHTTPCredentialStore)
	if creds == nil || userID <= 0 {
		return "skipped", "No GitLab credential store available for auto-merge", nil
	}
	cred, found := creds.GitHTTPCredentialForHost(ctx, userID, host)
	if !found || cred.Token == "" || cred.Platform != domain.GitPlatformGitLab {
		return "skipped", fmt.Sprintf("No GitLab access token configured for %s", host), nil
	}
	return s.ScheduleGitLabAutoMergeWithCred(ctx, lookup, cred, mrURL)
}

// ScheduleGitLabAutoMergeWithToken schedules MWPS using an explicit Project
// Service Identity GitLab token (independent of individual user accounts).
func (s *Service) ScheduleGitLabAutoMergeWithToken(ctx context.Context, lookup gitegress.HTTPSHostLookup, host, token, mrURL string) (status, detail string, err error) {
	mrHost, _, _, ok := ParseGitLabMRURL(mrURL)
	if !ok {
		return "skipped", "No self-hosted GitLab MR URL linked to this run", nil
	}
	if h := strings.ToLower(strings.TrimSpace(host)); h != "" && h != mrHost {
		return "skipped", fmt.Sprintf("Project service identity host %s does not match MR host %s", h, mrHost), nil
	}
	if strings.TrimSpace(token) == "" {
		return "skipped", "Project service identity GitLab token is empty", nil
	}
	cred := domain.GitHTTPCredentialSecret{
		GitHTTPCredential: domain.GitHTTPCredential{Platform: domain.GitPlatformGitLab, Host: mrHost},
		Token:             strings.TrimSpace(token),
	}
	return s.ScheduleGitLabAutoMergeWithCred(ctx, lookup, cred, mrURL)
}

// ScheduleGitLabAutoMergeWithCred performs the GitLab v4 MWPS merge API call.
func (s *Service) ScheduleGitLabAutoMergeWithCred(ctx context.Context, lookup gitegress.HTTPSHostLookup, cred domain.GitHTTPCredentialSecret, mrURL string) (status, detail string, err error) {
	host, projectPath, iid, ok := ParseGitLabMRURL(mrURL)
	if !ok {
		return "skipped", "No self-hosted GitLab MR URL linked to this run", nil
	}
	base, client := cred.APIBase(), gitegress.Client(lookup)
	if s.gitHostAPIBase != "" {
		base, client = s.gitHostAPIBase, http.DefaultClient
	}
	if base == "" {
		return "", "", fmt.Errorf("GitLab host %s has no API base URL", host)
	}
	endpoint := base + "/projects/" + url.PathEscape(projectPath) + "/merge_requests/" + strconv.Itoa(iid) + "/merge"
	body, _ := json.Marshal(map[string]any{
		"merge_when_pipeline_succeeds": true,
		"should_remove_source_branch":  false,
	})
	callCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(callCtx, http.MethodPut, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(cred.APIAuthHeader())
	resp, err := client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("GitLab auto-merge request failed: %w", err)
	}
	defer resp.Body.Close()
	rawResp, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := strings.TrimSpace(string(rawResp))
		if len(msg) > 200 {
			msg = msg[:200] + "…"
		}
		return "", "", fmt.Errorf("GitLab returned HTTP %d for MR !%d: %s", resp.StatusCode, iid, msg)
	}
	var out struct {
		State                    string `json:"state"`
		MergeWhenPipelineSucceed bool   `json:"merge_when_pipeline_succeeds"`
	}
	_ = json.Unmarshal(rawResp, &out)
	if strings.EqualFold(out.State, "merged") {
		return "merged", fmt.Sprintf("Merged GitLab MR !%d on %s", iid, projectPath), nil
	}
	return "mwps_set", fmt.Sprintf("Scheduled GitLab Merge When Pipeline Succeeds for MR !%d on %s", iid, projectPath), nil
}
