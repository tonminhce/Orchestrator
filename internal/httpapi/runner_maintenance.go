package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"agentflow/internal/domain"

	"github.com/gin-gonic/gin"
)

func (h *runnersHandlers) runnerMaintenance(c *gin.Context) {
	user, authenticated := h.requestUser(c.Request, true)
	if !authenticated {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "please sign in first to manage runners"})
		return
	}
	runner, found := h.repo.Runner(strings.TrimSpace(c.Param("id")))
	if !found {
		c.JSON(http.StatusNotFound, gin.H{"error": "runner not found"})
		return
	}
	if runner.OwnerUserID != user.ID {
		c.JSON(http.StatusForbidden, gin.H{"error": "you can only update runners linked to your account"})
		return
	}
	if runner.Status != domain.RunnerStatusOnline || h.runnerControls == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "runner is not connected yet; please try again later"})
		return
	}
	if !runner.SupportsCLISettings() {
		c.JSON(http.StatusConflict, gin.H{"error": fmt.Sprintf("web updates require Runner %s or later; please upgrade on the runner machine first", domain.RunnerVersionCLISettings)})
		return
	}
	input := domain.RunnerMaintenanceRequest{
		Provider: strings.TrimSpace(c.Query("provider")), Apply: c.Request.Method == http.MethodPost,
		StatusOnly: c.Query("status") == "1",
	}
	if input.Provider != "" {
		canUpdate := slices.ContainsFunc(runner.Runtimes, func(rt domain.RunnerRuntime) bool {
			return rt.Provider == input.Provider && (rt.SupportsCLIUpdate() || input.StatusOnly)
		})
		if !canUpdate {
			c.JSON(http.StatusConflict, gin.H{"error": "please update on the runner machine using the original installation method for this CLI"})
			return
		}
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	response, err := h.runnerControls.requestWorkspace(ctx, runner.ID, domain.RunnerWorkspaceRequest{
		Operation: domain.RunnerWorkspaceOperationMaintenance, Maintenance: &input,
	})
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "temporarily unable to connect to the runner; please try again later"})
		return
	}
	if response.Error != "" {
		status := response.Status
		if status < http.StatusBadRequest || status > 599 {
			status = http.StatusBadGateway
		}
		c.JSON(status, gin.H{"error": response.Error})
		return
	}
	status := http.StatusOK
	if input.Apply {
		status = http.StatusAccepted
	}
	c.Header("Cache-Control", "no-store")
	c.Data(status, "application/json", response.Payload)
}
