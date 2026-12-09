package httpapi

import (
	"net/http"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
)

// apiTrailingSlash405 lists the HTTP methods for which legacy net/http subtree
// handlers return 405 when a path matches the /api/<entity>/ subtree (because
// those subtree handlers only support a subset of methods: method(w)->405 JSON
// runs before empty/multi-segment ID 404 handling). Unlisted subtrees always
// return http.NotFound (404 text).
var apiTrailingSlash405 = map[string][]string{
	"users":        {"GET", "POST", "PUT", "DELETE", "PATCH"},
	"repositories": {"POST", "PUT", "DELETE", "PATCH"},
	"projects":     {"POST", "PUT", "DELETE", "PATCH"},
	"tasks":        {"POST", "PUT", "DELETE", "PATCH"},
	"auth/tokens":  {"GET", "POST", "PUT", "PATCH"},
	"otel":         {"GET", "PUT", "DELETE", "PATCH"},
}

// masterTrailingSlashCompat replicates legacy subtree handler behavior for
// trailing-slash /api requests so net/http prefix mounting and gin exact
// routing return identical responses on edge paths. Returns true if handled.
func masterTrailingSlashCompat(c *gin.Context, s *Server) bool {
	p := c.Request.URL.Path
	if !strings.HasPrefix(p, "/api/") || !strings.HasSuffix(p, "/") {
		return false
	}
	entity := trailingSlashEntity(strings.TrimPrefix(p, "/api/"))
	// Legacy authToken handler: non-DELETE returns 405; DELETE checks login after
	// method validation (401 if unauthenticated; 400 "Token ID is required." if signed in).
	if entity == "auth/tokens" {
		if c.Request.Method != http.MethodDelete {
			c.JSON(http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		} else if _, logged := s.requestUser(c.Request, false); logged {
			c.JSON(http.StatusBadRequest, map[string]string{"error": "Token ID is required."})
		} else {
			c.JSON(http.StatusUnauthorized, map[string]string{"error": "Sign in to manage personal API tokens."})
		}
		return true
	}
	methods, ok := apiTrailingSlash405[entity]
	if ok && slices.Contains(methods, c.Request.Method) {
		c.JSON(http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return true
	}
	// Remaining cases (supported method with empty/multi-segment ID, or entity without 405
	// semantics): legacy subtree handlers return http.NotFound (404 text/plain), e.g.,
	// POST /api/otel/ (non-/v1/traces path) -> 404 text.
	http.NotFound(c.Writer, c.Request)
	return true
}

// trailingSlashEntity extracts the compatibility map key from the path after "/api/":
// it defaults to the first segment, and only uses a two-segment key (like "auth/tokens",
// since /api/auth/ has no subtree handler) when that two-segment key exists in apiTrailingSlash405.
func trailingSlashEntity(rest string) string {
	entity, tail, found := strings.Cut(rest, "/")
	if !found || tail == "" {
		return entity
	}
	second, _, _ := strings.Cut(tail, "/")
	if _, ok := apiTrailingSlash405[entity+"/"+second]; ok {
		return entity + "/" + second
	}
	return entity
}
