package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

type mcpHandlers struct {
	*deps
}

func (h *mcpHandlers) mcpServers(c *gin.Context) {
	switch c.Request.Method {
	case http.MethodGet:
		items := h.repo.MCPServers()
		if current, ok := h.requestUser(c.Request, true); ok {
			items = visibleMCPServersForUser(items, current.ID)
		} else {
			items = visibleMCPServersForUser(items, 0)
		}
		c.JSON(200, domain.PublicMCPServers(items))
	case http.MethodDelete:
		id := strings.TrimSpace(c.Query("id"))
		server, ok := h.repo.MCPServer(id)
		if !ok {
			c.JSON(http.StatusNotFound, map[string]string{"error": "MCP server not found"})
			return
		}
		if !h.allowMCPServerWrite(c, server) {
			return
		}
		respond(c, h.repo.DeleteMCPServer(id))
	case http.MethodPut:
		var v domain.MCPServerDefinition
		if !decode(c, &v) {
			return
		}
		existing, found := h.repo.MCPServer(v.ID)
		if found {
			if !h.allowMCPServerWrite(c, existing) {
				return
			}
			if existing.MarketID != "" {
				c.JSON(http.StatusBadRequest, map[string]string{"error": "marketplace MCP servers cannot be edited directly; remove and re-add it instead"})
				return
			}
			v.Scope, v.ProjectID, v.OwnerUserID = existing.Scope, existing.ProjectID, existing.OwnerUserID
			v.MarketID, v.IconURL = "", ""
		} else if !h.authorizeMCPDestination(c, &v) {
			return
		}
		saved, err := h.repo.SaveMCPServers(repo.MCPServerChange{Definition: v, Previous: existing})
		if err != nil {
			respondMCPWriteError(c, err)
			return
		}
		h.configureSync(h.repo.SyncConfig())
		c.JSON(http.StatusOK, domain.PublicMCPServer(saved[0]))
	}
}

// allowMCPServerWrite checks the scope of a stored definition.
func (d deps) allowMCPServerWrite(c *gin.Context, server domain.MCPServerDefinition) bool {
	if server.Scope == "personal" {
		user, ok := d.requestUser(c.Request, true)
		if ok && user.ID > 0 && user.ID == server.OwnerUserID {
			return true
		}
		c.JSON(http.StatusForbidden, gin.H{"error": "cannot modify another user's personal MCP server"})
		return false
	}
	if project := strings.TrimSpace(server.ProjectID); project != "" {
		return d.requireProjectWriter(c, project)
	}
	return d.requirePlatformAdmin(c)
}

func (h *mcpHandlers) authorizeMCPDestination(c *gin.Context, server *domain.MCPServerDefinition) bool {
	server.Scope = strings.TrimSpace(server.Scope)
	if server.Scope != "personal" {
		return h.allowMCPServerWrite(c, *server)
	}
	user, ok := h.requestUser(c.Request, true)
	if !ok || user.ID <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "sign in before adding a personal MCP server"})
		return false
	}
	server.OwnerUserID = user.ID
	return true
}

func (h *mcpHandlers) mcpImport(c *gin.Context) {
	var raw json.RawMessage
	if !decode(c, &raw) {
		return
	}
	imported, err := domain.ParseMCPImport(raw)
	if err != nil {
		c.JSON(400, map[string]string{"error": err.Error()})
		return
	}
	// One import is one transaction, so a repeated ID would either let the
	// later entry silently overwrite the earlier one (existing ID) or fail
	// with a misleading "changed, refresh" conflict (new ID). The stored ID
	// column compares case-insensitively, so "Demo" and "demo" collide too.
	seen := make(map[string]int, len(imported))
	for i, item := range imported {
		key := strings.ToLower(strings.TrimSpace(item.ID))
		if key == "" {
			continue
		}
		if first, dup := seen[key]; dup {
			c.JSON(400, map[string]string{"error": fmt.Sprintf("item %d duplicates id %q from item %d; ids cannot repeat within one import (case-insensitive)", i+1, strings.TrimSpace(item.ID), first+1)})
			return
		}
		seen[key] = i
	}
	changes := make([]repo.MCPServerChange, 0, len(imported))
	for i, item := range imported {
		item.Scope = strings.TrimSpace(item.Scope)
		existing, found := h.repo.MCPServer(item.ID)
		if found {
			if !h.allowMCPServerWrite(c, existing) {
				return
			}
			if (existing.Scope == "personal") != (item.Scope == "personal") {
				c.JSON(http.StatusConflict, gin.H{"error": "cannot change the scope of a personal MCP server via import"})
				return
			}
		}
		if !h.authorizeMCPDestination(c, &item) {
			return
		}
		if err := domain.ValidateMCPServer(item); err != nil {
			c.JSON(400, map[string]string{"error": fmt.Sprintf("item %d is invalid: %v", i+1, err)})
			return
		}
		changes = append(changes, repo.MCPServerChange{Definition: item, Previous: existing})
	}
	saved, err := h.repo.SaveMCPServers(changes...)
	if err != nil {
		respondMCPWriteError(c, err)
		return
	}
	h.configureSync(h.repo.SyncConfig())
	c.JSON(200, map[string]any{"imported": len(saved), "servers": domain.PublicMCPServers(saved)})
}

func respondMCPWriteError(c *gin.Context, err error) {
	if errors.Is(err, repo.ErrMCPImportDuplicateID) {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if errors.Is(err, repo.ErrMCPServerChanged) {
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
		return
	}
	respond(c, err)
}
