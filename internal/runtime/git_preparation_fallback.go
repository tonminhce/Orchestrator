package runtime

import (
	"context"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/gitwork"
	"agentflow/internal/locale"
)

// GitPreparationFallbackPrompt hands a failed platform checkout to the first
// Agent, without assuming a hosting API or an authentication convention.
func GitPreparationFallbackPrompt(lang locale.Language, repositories []domain.RepositoryContext, failure string) string {
	var b strings.Builder
	b.WriteString("Repository recovery is required before this node can start. The platform could not check out the code with its Git credential helper. As the first agent node, prepare the clones and work branches in the current workspace before doing the original task.\n")
	b.WriteString("Use the existing credential helper and check the host's official documentation if it uses a different Git authentication convention. Use git credential fill to access configured credentials in memory for the matching host. Never print or store tokens or use credentials for another host. If credentials or access are missing or recovery still fails, submit fail with the reason.\n")
	b.WriteString("Use each frozen repository, directory, base, and work branch below. Preserve changes and the current workspace. Check out the existing remote branch where required. The platform resumes its environment setup after validating the checkout.\n")
	for _, r := range repositories {
		base := r.BaseBranch
		if base == "" {
			base = r.DefaultBranch
		}
		workspaceDir := r.WorkspaceDir
		if strings.TrimSpace(workspaceDir) == "" {
			workspaceDir = "."
		}
		fmt.Fprintf(&b, "- Clone URL: %q, directory: %q, base: %q, work branch: %q, existing remote branch required: %t\n", r.CloneURL, workspaceDir, base, r.WorkBranch, r.RequireExistingWorkBranch)
		if r.CreateNewWorkBranch {
			b.WriteString("  Before creating a work branch, verify that the name is available on the remote. If it already exists or cannot be verified, submit fail with the reason.\n")
		}
	}
	if len(failure) > 4000 {
		failure = failure[:4000]
	}
	fmt.Fprintf(&b, "Platform error for diagnosis: %q\nThe platform will verify the actual Git repository, origin, and work branch before continuing.\n\n", failure)
	return b.String()
}

// VerifyGitPreparation checks the actual checkout before accepting the
// fallback Agent's result. It performs no fetch and cannot need the auth
// convention that the platform helper failed to provide.
func VerifyGitPreparation(ctx context.Context, workspace string, repositories []domain.RepositoryContext) error {
	for _, r := range repositories {
		if r.CloneURL == "" {
			continue
		}
		dir := filepath.Join(workspace, filepath.FromSlash(r.WorkspaceDir))
		rel, err := filepath.Rel(workspace, dir)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return fmt.Errorf("repository %s: invalid checkout directory", r.Name)
		}
		top, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "rev-parse", "--show-toplevel")
		if err != nil {
			return fmt.Errorf("repository %s: checkout is missing: %w", r.Name, err)
		}
		actual, _ := filepath.EvalSymlinks(strings.TrimSpace(top))
		expected, err := filepath.EvalSymlinks(dir)
		if err != nil || actual != expected {
			return fmt.Errorf("repository %s: Git checkout is outside the frozen directory", r.Name)
		}
		root, err := filepath.EvalSymlinks(workspace)
		if err != nil {
			return err
		}
		rel, err = filepath.Rel(root, expected)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return fmt.Errorf("repository %s: checkout escapes the workspace", r.Name)
		}
		origin, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "config", "--local", "--get", "remote.origin.url")
		if err != nil || domain.URLHasCredentials(origin) || canonicalGitRemote(origin) != canonicalGitRemote(r.CloneURL) {
			return domain.WithRunRecovery(fmt.Errorf("repository %s: origin differs from the frozen clone URL", r.Name), domain.RunRecoveryRepositoryMismatch)
		}
		branch := r.WorkBranch
		if branch == "" {
			branch = r.BaseBranch
		}
		if branch == "" {
			branch = r.DefaultBranch
		}
		if err := gitwork.RequireOnWorkBranch(ctx, dir, branch); err != nil {
			return fmt.Errorf("repository %s: %w", r.Name, err)
		}
		base := r.BaseBranch
		if base == "" {
			base = r.DefaultBranch
		}
		baseTip, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "rev-parse", "--verify", "refs/remotes/origin/"+base+"^{commit}")
		if err != nil {
			return fmt.Errorf("repository %s: frozen remote base branch is missing: %w", r.Name, err)
		}
		if r.RequireExistingWorkBranch {
			remoteTip, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "rev-parse", "--verify", "refs/remotes/origin/"+branch+"^{commit}")
			if err != nil {
				return fmt.Errorf("repository %s: required existing remote work branch is missing: %w", r.Name, err)
			}
			if _, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "merge-base", "--is-ancestor", remoteTip, "HEAD"); err != nil {
				return fmt.Errorf("repository %s: HEAD does not contain the required remote work branch origin/%s: %w", r.Name, branch, err)
			}
		} else if _, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "merge-base", "--is-ancestor", baseTip, "HEAD"); err != nil {
			return fmt.Errorf("repository %s: HEAD does not contain the frozen remote base branch origin/%s: %w", r.Name, base, err)
		}
		if err := gitwork.RecordBaselineContext(ctx, dir, base); err != nil {
			return err
		}
	}
	return nil
}

func canonicalGitRemote(raw string) string {
	raw = strings.TrimSpace(raw)
	if u, err := url.Parse(raw); err == nil && (u.Scheme == "http" || u.Scheme == "https") {
		if endpoint, ok := gitwork.GitHTTPRemoteEndpoint(raw); ok {
			u.Host = endpoint.Authority
		}
		u.Path = strings.TrimSuffix(strings.TrimSuffix(u.Path, "/"), ".git")
		return u.String()
	}
	return raw
}
