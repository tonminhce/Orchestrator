package preview

import (
	"bytes"
	"crypto/rand"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
	"agentflow/web/previewui"
)

var ErrNoFrontendRepositories = errors.New("no buildable frontend projects in bound repositories")

type repositorySite struct {
	Name         string
	WorkspaceDir string
	OutputDir    string
	Href         string
}

type RepositoryBuild struct {
	workspace string
	source    string
	indexFile string
	sites     []repositorySite
}

// InspectRepositoryBuild runs on the machine holding the workspace. Each
// checkout gets its own detection budget. Nested checkouts belong to their
// own repository, including when one repository is at the workspace root.
func InspectRepositoryBuild(workspace string, plan *domain.RepositoryPreviewBuild) (*RepositoryBuild, error) {
	source, err := SanitizeRelPath(plan.SourcePath)
	if err != nil {
		return nil, err
	}
	index, err := SanitizeRelPath(plan.IndexFile)
	if err != nil {
		return nil, err
	}
	if source != plan.SourcePath || index != plan.IndexFile || strings.SplitN(index, "/", 2)[0] == domain.RepositoryPreviewSitesDir {
		return nil, fmt.Errorf("invalid multi-repository preview paths: %q / %q", plan.SourcePath, plan.IndexFile)
	}
	root, err := os.OpenRoot(workspace)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	dirs := make([]string, len(plan.Repositories))
	for i, repo := range plan.Repositories {
		dir := repo.WorkspaceDir
		if dir == "" {
			dir = "."
		}
		if dir != "." && !domain.SafeWorkspaceRelPath(dir) {
			return nil, fmt.Errorf("invalid checkout path for repository %q: %q", repo.Name, dir)
		}
		info, err := root.Lstat(dir)
		if err != nil || !info.IsDir() {
			return nil, fmt.Errorf("unable to read checkout directory %q for repository %q", dir, repo.Name)
		}
		dirs[i] = filepath.Join(workspace, filepath.FromSlash(dir))
	}
	build := &RepositoryBuild{workspace: workspace, source: source, indexFile: index}
	for i, repo := range plan.Repositories {
		if found, _ := domain.DetectFrontendProject(dirs[i], dirs...); !found {
			continue
		}
		siteDir := domain.RepositoryPreviewSiteDir(i)
		href := url.URL{Path: strings.Repeat("../", strings.Count(index, "/")) + path.Join(siteDir, index)}
		build.sites = append(build.sites, repositorySite{
			Name:         repo.Name,
			WorkspaceDir: repo.WorkspaceDir,
			OutputDir:    path.Join(source, siteDir),
			Href:         href.EscapedPath(),
		})
	}
	if len(build.sites) == 0 {
		return nil, ErrNoFrontendRepositories
	}
	return build, nil
}

func RepositoryBuildPrompt(_ locale.Language, plan *domain.RepositoryPreviewBuild) string {
	var prompt strings.Builder
	prompt.WriteString("## Frontend previews for multiple repositories\n\nCheck each repository. If it has a frontend, install dependencies, run a production build or static export, and write the static files to the listed directory.\n\n")
	for i, repo := range plan.Repositories {
		dir := repo.WorkspaceDir
		if dir == "" {
			dir = "."
		}
		out := path.Join(plan.SourcePath, domain.RepositoryPreviewSiteDir(i))
		fmt.Fprintf(&prompt, "- Repository %q (checkout %q), static output %q, entry %q.\n", repo.Name, dir, out, path.Join(out, plan.IndexFile))
	}
	prompt.WriteString("\nUse a relative asset base, such as Vite `base: './'` or webpack/rspack `publicPath: 'auto'`. Keep the JS, CSS, and assets referenced by each entry. The preview gateway sends fetch/XHR requests to the configured backend.\n\n")
	prompt.WriteString("Skip repositories without a frontend. Use existing code. Do not invent pages, start development servers, edit Git remotes, or copy source code, node_modules, or .git into the output. Report each build, skip, or error in English. The platform generates the site list.\n")
	return prompt.String()
}

// PublishIndex verifies every planned entry before making the site list
// available to the ordinary artifact collector and preview finalizer.
func (b *RepositoryBuild) PublishIndex() error {
	root, err := os.OpenRoot(b.workspace)
	if err != nil {
		return err
	}
	defer root.Close()
	var missing []string
	for _, site := range b.sites {
		entry := path.Join(site.OutputDir, b.indexFile)
		info, err := root.Lstat(entry)
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			missing = append(missing, fmt.Sprintf("%s (%s)", site.Name, entry))
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("the following repositories are missing a valid preview entry: %s", strings.Join(missing, ", "))
	}
	var html bytes.Buffer
	if err := previewui.WriteIndex(&html, b.sites); err != nil {
		return err
	}
	entry := path.Join(b.source, b.indexFile)
	if err := root.MkdirAll(path.Dir(entry), 0o755); err != nil {
		return err
	}
	tmp := path.Join(path.Dir(entry), ".preview-index-"+rand.Text())
	file, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	_, writeErr := html.WriteTo(file)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	return root.Rename(tmp, entry)
}
