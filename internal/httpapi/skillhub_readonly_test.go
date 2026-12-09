package httpapi

import (
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"agentflow/internal/tracker"
)

// Issue #10: an installed SkillHub skill keeps the name and description of its
// version; sharing it still works, and project-made skills stay editable.
func TestSkillHubSkillMetadataIsReadOnly(t *testing.T) {
	st, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	h := New(st, engine.New(st, runtime.NewManager(filepath.Join(t.TempDir(), "workspaces"))), tracker.NewService(), "", "")
	installed := domain.SkillDefinition{ID: "dev-god", Name: "Code Wizard", Description: "From marketplace", ProjectID: "platform",
		Source: &domain.SkillSource{Provider: "skillhub", Namespace: "ake", Slug: "dev-god", Version: "1.2.4"}}
	if err := st.PutSkill(installed); err != nil {
		t.Fatal(err)
	}
	for _, edit := range []domain.SkillDefinition{
		{ID: "dev-god", Name: "Renamed", Description: "From marketplace", ProjectID: "platform"},
		{ID: "dev-god", Name: "Code Wizard", Description: "Updated description", ProjectID: "platform"},
	} {
		got := requestJSON[map[string]string](t, h, http.MethodPut, "/api/skills", edit, http.StatusConflict)
		if !strings.Contains(got["error"], "SkillHub") {
			t.Fatalf("error = %q", got["error"])
		}
	}
	requestJSON[map[string]any](t, h, http.MethodPut, "/api/skills", domain.SkillDefinition{
		ID: "dev-god", Name: "Code Wizard", Description: "From marketplace", ProjectID: "platform", Shared: true,
	}, http.StatusOK)
	stored, _ := st.Skill("dev-god")
	if !stored.Shared || stored.Name != "Code Wizard" || stored.Source == nil || stored.Source.Version != "1.2.4" {
		t.Fatalf("stored = %+v", stored)
	}

	if err := st.PutSkill(domain.SkillDefinition{ID: "own", Name: "Custom", ProjectID: "platform"}); err != nil {
		t.Fatal(err)
	}
	requestJSON[map[string]any](t, h, http.MethodPut, "/api/skills", domain.SkillDefinition{ID: "own", Name: "Custom v2", ProjectID: "platform"}, http.StatusOK)
	if own, _ := st.Skill("own"); own.Name != "Custom v2" {
		t.Fatalf("own skill not renamed: %+v", own)
	}
}
