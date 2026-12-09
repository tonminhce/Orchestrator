package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"agentflow/internal/domain"

	"github.com/gin-gonic/gin"
)

func (h *runnersHandlers) runnerWorkspaceRoot(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	user, authenticated := h.requestUser(c.Request, true)
	if !authenticated {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Please sign in to manage Runners"})
		return
	}
	runner, found := h.repo.Runner(strings.TrimSpace(c.Param("id")))
	if !found {
		c.JSON(http.StatusNotFound, gin.H{"error": "Runner does not exist"})
		return
	}
	if runner.OwnerUserID == 0 || runner.OwnerUserID != user.ID {
		c.JSON(http.StatusForbidden, gin.H{"error": "You can only manage the workspace root directory for your own bound Runners"})
		return
	}
	if !runner.SupportsWorkspaceRootSettings() {
		c.JSON(http.StatusConflict, gin.H{"error": "Configuring the workspace root directory online requires Runner " + domain.RunnerVersionWorkspaceRootSettings + " or later", "code": "runner_workspace_root_upgrade_required"})
		return
	}
	if runner.Status != domain.RunnerStatusOnline || h.runnerControls == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Runner is currently disconnected; please try again later"})
		return
	}

	request := domain.RunnerWorkspaceRequest{
		Operation:            domain.RunnerWorkspaceOperationRootSettings,
		WorkspaceRootOwnerID: user.ID,
	}
	if c.Request.Method == http.MethodPut {
		settings := new(domain.RunnerWorkspaceRootSettings)
		if !decode(c, settings) {
			return
		}
		request.WorkspaceRootSettings = settings
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Second)
	defer cancel()
	response, err := h.runnerControls.requestWorkspace(ctx, runner.ID, request)
	if errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, errRunnerWorkspaceUnavailable) {
		c.JSON(http.StatusGatewayTimeout, gin.H{"error": "Runner timed out while setting the workspace root directory"})
		return
	}
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Temporarily unable to connect to the Runner; please try again later"})
		return
	}
	if response.Error != "" {
		c.JSON(runnerWorkspaceErrorStatus(response.Status), gin.H{"error": response.Error})
		return
	}
	var settings domain.RunnerWorkspaceRootSettings
	if response.Status != http.StatusOK || json.Unmarshal(response.Payload, &settings) != nil || !filepath.IsAbs(settings.Path) {
		c.JSON(http.StatusBadGateway, gin.H{"error": "Runner returned an invalid workspace root directory"})
		return
	}
	c.JSON(http.StatusOK, settings)
}
