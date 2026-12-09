package httpapi

import (
	"crypto/subtle"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"agentflow/internal/auth"

	"github.com/gin-gonic/gin"
)

const authCookieName = "agentflow_user"

// authSessionTTL is the maximum lifetime of a browser session. The cookie's
// MaxAge and requestUser's AuthTime check must share the same duration; if they
// diverge, the cookie keeps getting renewed while AuthTime is already expired,
// leaving /api/auth/current reporting signed in while protected endpoints return
// 401 so the user can neither enter nor re-authenticate automatically.
const authSessionTTL = 7 * 24 * time.Hour

// authSessionExpired reports whether a signed browser session has exceeded
// authSessionTTL. A zero AuthTime (legacy cookies or gateway-forwarded
// identities) is treated as non-expired to avoid false rejections.
func authSessionExpired(user *auth.User) bool {
	return user != nil && !user.AuthTime.IsZero() && time.Since(user.AuthTime) > authSessionTTL
}

type authHandlers struct {
	*deps
}

func trustGatewayIdentityHeaders() bool {
	enabled, err := strconv.ParseBool(strings.TrimSpace(os.Getenv("AGENTFLOW_TRUST_IDENTITY_HEADERS")))
	return err == nil && enabled
}

// gatewayIdentitySecretHeader carries AGENTFLOW_IDENTITY_HEADER_SECRET from
// the authenticating gateway.
const gatewayIdentitySecretHeader = "X-AgentFlow-Gateway-Secret"

// gatewayLoginName trusts identity headers only from the authenticating
// gateway. Loopback alone does not prove that: a reverse proxy on the same
// host also connects from loopback and may pass client headers through. With
// a configured secret the gateway must present it; without one, any forwarded
// request is refused, as authLocal does.
func gatewayLoginName(r *http.Request) string {
	if !trustGatewayIdentityHeaders() || !isLoopbackAddr(r.RemoteAddr) {
		return ""
	}
	if secret := strings.TrimSpace(os.Getenv("AGENTFLOW_IDENTITY_HEADER_SECRET")); secret != "" {
		if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(r.Header.Get(gatewayIdentitySecretHeader))), []byte(secret)) != 1 {
			return ""
		}
	} else if r.Header.Get("X-Forwarded-For") != "" || r.Header.Get("Forwarded") != "" || r.Header.Get("X-Real-IP") != "" {
		return ""
	}
	login := strings.TrimSpace(getHeaderCaseInsensitive(r, "Staffname"))
	if login == "" {
		login = strings.TrimSpace(getHeaderCaseInsensitive(r, "x-staff-name"))
	}
	return login
}

func secureRequest(r *http.Request) bool {
	if r.TLS != nil || strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https") {
		return true
	}
	enabled, err := strconv.ParseBool(strings.TrimSpace(os.Getenv("AGENTFLOW_SECURE_COOKIES")))
	return err == nil && enabled
}

// Local acceptance login is opt-in and restricted to direct loopback requests.
func (h *authHandlers) authLocal(c *gin.Context) {
	login := strings.TrimSpace(os.Getenv("AGENTFLOW_LOCAL_LOGIN_USER"))
	enabled := login != "" && isLoopbackAddr(c.Request.RemoteAddr) && c.GetHeader("X-Forwarded-For") == "" && c.GetHeader("Forwarded") == ""
	if c.Request.Method == http.MethodGet {
		c.JSON(http.StatusOK, map[string]bool{"enabled": enabled})
		return
	}
	origin, err := url.Parse(c.GetHeader("Origin"))
	if !enabled || err != nil || origin.Host != c.Request.Host || (origin.Scheme != "http" && origin.Scheme != "https") {
		c.JSON(http.StatusForbidden, map[string]string{"error": "Local acceptance login is disabled or request origin is not allowed"})
		return
	}
	u, ok := h.repo.UserByLoginName(login)
	if !ok {
		c.JSON(http.StatusNotFound, map[string]string{"error": "Local acceptance user does not exist"})
		return
	}
	if u.Disabled() {
		c.JSON(http.StatusForbidden, map[string]string{"error": accountDisabledMessage, "code": "account_disabled"})
		return
	}
	user := &auth.User{ID: u.ID, StaffID: u.StaffID, LoginName: u.LoginName, ChineseName: u.ChineseName, DeptID: u.DeptID, DeptName: u.DeptName, AuthTime: time.Now().UTC(), AvatarURL: auth.AvatarURL(u.LoginName, 100)}
	token, err := h.getAuthClient().SignUser(user)
	if err != nil {
		respond(c, err)
		return
	}
	h.setAuthCookie(c.Writer, c.Request, token)
	c.JSON(http.StatusOK, map[string]any{"user": h.annotateUser(user)})
}

func getHeaderCaseInsensitive(r *http.Request, key string) string {
	if v := r.Header.Get(key); v != "" {
		return v
	}
	keyLower := strings.ToLower(key)
	for k, vals := range r.Header {
		if strings.ToLower(k) == keyLower && len(vals) > 0 {
			return vals[0]
		}
	}
	return ""
}

// getReturnURL computes the post-SSO redirect URL. return_url and Referer are
// client-controlled, so only http(s) URLs targeting this site (request Host or
// AppDomain and its subdomains) are accepted; otherwise it falls back to the
// site root to prevent open-redirect phishing.
func (h *authHandlers) getReturnURL(r *http.Request) string {
	proto := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		proto = "https"
	}
	host := r.Host
	if host == "" {
		host = h.getAuthClient().Config().AppDomain
	}
	origin := fmt.Sprintf("%s://%s", proto, host)
	for _, raw := range []string{r.URL.Query().Get("return_url"), r.Header.Get("Referer")} {
		if safe, ok := h.safeReturnURL(r, origin, raw); ok {
			return safe
		}
	}
	return origin + "/"
}

func (h *authHandlers) safeReturnURL(r *http.Request, origin, raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || strings.ContainsAny(raw, "\\\r\n\t") {
		return "", false
	}
	// Site-relative paths must begin with a single "/"; "//host" is protocol-relative external.
	if strings.HasPrefix(raw, "/") && !strings.HasPrefix(raw, "//") {
		raw = origin + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Opaque != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", false
	}
	if !h.allowedReturnHost(r, u.Hostname()) {
		return "", false
	}
	return u.String(), true
}

func (h *authHandlers) allowedReturnHost(r *http.Request, host string) bool {
	host = bareHostname(host)
	if host == "" {
		return false
	}
	if reqHost := bareHostname(r.Host); reqHost != "" && host == reqHost {
		return true
	}
	appDomain := strings.TrimPrefix(bareHostname(h.getAuthClient().Config().AppDomain), ".")
	return appDomain != "" && (host == appDomain || strings.HasSuffix(host, "."+appDomain))
}

func bareHostname(hostport string) string {
	hostport = strings.TrimSpace(hostport)
	if hn, _, err := net.SplitHostPort(hostport); err == nil {
		hostport = hn
	}
	return strings.ToLower(strings.TrimSuffix(strings.Trim(hostport, "[]"), "."))
}

// syncAuthUserRecord reconciles an authenticated user with the users table:
// an existing row supplies ID and non-empty profile fields (StaffID only when
// the caller has none); a missing row is persisted and its ID read back.
// source ("gateway" / "cookie") only labels the persist-failure log line.
func (h *authHandlers) syncAuthUserRecord(user *auth.User, source string) {
	if h.repo == nil {
		return
	}
	if existing, ok := h.repo.UserByLoginName(user.LoginName); ok {
		user.ID = existing.ID
		if existing.ChineseName != "" {
			user.ChineseName = existing.ChineseName
		}
		if existing.DeptName != "" {
			user.DeptName = existing.DeptName
		}
		if existing.DeptID > 0 {
			user.DeptID = existing.DeptID
		}
		if existing.StaffID > 0 && user.StaffID == 0 {
			user.StaffID = existing.StaffID
		}
		return
	}
	// User not found in DB, but the request is authenticated; backfill the table.
	if putErr := h.repo.PutUser(user.ToDomain()); putErr != nil {
		log.Printf("[auth] persist %s user %s failed: %v", source, user.LoginName, putErr)
	} else if saved, ok := h.repo.UserByLoginName(user.LoginName); ok {
		user.ID = saved.ID
	}
}

func (h *authHandlers) authCurrent(c *gin.Context) {
	r := c.Request

	// 1. Check staff identity headers forwarded by the auth gateway first.
	staffName := gatewayLoginName(r)
	if staffName != "" {
		staffID, _ := strconv.Atoi(strings.TrimSpace(getHeaderCaseInsensitive(r, "Staffid")))
		if staffID == 0 {
			staffID, _ = strconv.Atoi(strings.TrimSpace(getHeaderCaseInsensitive(r, "x-staff-id")))
		}
		if h.loginDisabled(staffName) {
			h.clearAuthCookie(c.Writer, r)
			h.disabledGuest(c)
			return
		}
		user := &auth.User{
			StaffID:     staffID,
			LoginName:   staffName,
			ChineseName: staffName,
			IsGuest:     false,
			AuthTime:    time.Now().UTC(),
		}
		h.syncAuthUserRecord(user, "gateway")
		user.AvatarURL = auth.AvatarURL(user.LoginName, 100)
		if token, signErr := h.getAuthClient().SignUser(user); signErr == nil && token != "" {
			h.setAuthCookie(c.Writer, c.Request, token)
		}
		c.JSON(http.StatusOK, map[string]any{"user": h.annotateUser(user), "authRequired": authRequired(), "appDomain": h.getAuthClient().Config().AppDomain})
		return
	}

	// 2. Check the application cookie (agentflow_user).
	cookie, err := r.Cookie(authCookieName)
	if err == nil && cookie != nil && cookie.Value != "" {
		user, parseErr := h.getAuthClient().ParseSignedUser(cookie.Value)
		if parseErr == nil && user != nil && !user.IsGuest {
			// Session exceeded authSessionTTL: clear the expired cookie and fall
			// through to the guest branch. Otherwise this would re-sign a
			// cookie with the original AuthTime that looks signed in while
			// protected endpoints return 401, trapping the user.
			if authSessionExpired(user) {
				h.clearAuthCookie(c.Writer, r)
			} else if h.loginDisabled(user.LoginName) {
				// Disabling the account ends the session at once: drop the cookie and say why.
				h.clearAuthCookie(c.Writer, r)
				h.disabledGuest(c)
				return
			} else {
				if user.LoginName != "" {
					h.syncAuthUserRecord(user, "cookie")
					user.AvatarURL = auth.AvatarURL(user.LoginName, 100)
				}
				if token, signErr := h.getAuthClient().SignUser(user); signErr == nil && token != "" {
					h.setAuthCookie(c.Writer, c.Request, token)
				}
				c.JSON(http.StatusOK, map[string]any{"user": h.annotateUser(user), "authRequired": authRequired(), "appDomain": h.getAuthClient().Config().AppDomain})
				return
			}
		}
	}

	// Preview-only: this process is explicitly opted in, auth is off, and a
	// local acceptance user is configured. Sign that user in so the IP preview
	// does not sit on the guest session and nag the assistant.
	if user, ok := h.previewLocalAuthUser(); ok {
		if token, signErr := h.getAuthClient().SignUser(user); signErr == nil && token != "" {
			h.setAuthCookie(c.Writer, c.Request, token)
		}
		c.JSON(http.StatusOK, map[string]any{"user": h.annotateUser(user), "authRequired": false, "appDomain": h.getAuthClient().Config().AppDomain})
		return
	}

	// 3. Fall back to the guest identity with a login redirect URL (loginUrl).
	returnURL := h.getReturnURL(r)
	loginURL := h.getAuthClient().LoginURL(returnURL)
	c.JSON(http.StatusOK, map[string]any{
		"user":         auth.FallbackGuestUser(),
		"loginUrl":     loginURL,
		"authRequired": authRequired(),
		"appDomain":    h.getAuthClient().Config().AppDomain,
	})
}

// disabledGuest answers a sign-in of a disabled account: the guest identity plus
// the reason, so the login page can say the account is disabled.
func (h *authHandlers) disabledGuest(c *gin.Context) {
	c.JSON(http.StatusOK, map[string]any{
		"user":            auth.FallbackGuestUser(),
		"loginUrl":        h.getAuthClient().LoginURL(h.getReturnURL(c.Request)),
		"authRequired":    authRequired(),
		"appDomain":       h.getAuthClient().Config().AppDomain,
		"accountDisabled": true,
		"error":           accountDisabledMessage,
	})
}

func (h *authHandlers) authExchange(c *gin.Context) {
	r := c.Request
	code := strings.TrimSpace(c.Query("code"))
	if code == "" && r.Method == http.MethodPost {
		var req struct {
			Code string `json:"code"`
		}
		if decodeOptional(c, &req) {
			code = strings.TrimSpace(req.Code)
		}
	}
	if code == "" {
		c.JSON(http.StatusBadRequest, map[string]string{"error": "code is required"})
		return
	}
	user, err := h.getAuthClient().ExchangeCode(r.Context(), code)
	if err != nil || user == nil {
		user = auth.FallbackGuestUser()
	}
	// Persist a valid authenticated staff identity to the users table.
	if user != nil && !user.IsGuest && user.LoginName != "" && h.repo != nil {
		if putErr := h.repo.PutUser(user.ToDomain()); putErr != nil {
			log.Printf("[auth] persist user %s failed: %v", user.LoginName, putErr)
		} else if saved, ok := h.repo.UserByLoginName(user.LoginName); ok {
			user.ID = saved.ID
		}
	}
	if user != nil && !user.IsGuest && h.loginDisabled(user.LoginName) {
		h.disabledGuest(c)
		return
	}
	if user != nil && !user.IsGuest && user.LoginName != "" {
		user.AvatarURL = auth.AvatarURL(user.LoginName, 100)
	}
	token, signErr := h.getAuthClient().SignUser(user)
	if signErr == nil && token != "" {
		h.setAuthCookie(c.Writer, c.Request, token)
	}
	c.JSON(http.StatusOK, map[string]any{"user": h.annotateUser(user), "authRequired": authRequired(), "appDomain": h.getAuthClient().Config().AppDomain})
}

func (h *authHandlers) authLogout(c *gin.Context) {
	h.clearAuthCookie(c.Writer, c.Request)
	c.JSON(http.StatusOK, map[string]any{"user": auth.FallbackGuestUser()})
}

func (h *authHandlers) setAuthCookie(w http.ResponseWriter, r *http.Request, signedToken string) {
	cookie := &http.Cookie{
		Name:     authCookieName,
		Value:    signedToken,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secureRequest(r),
		MaxAge:   int(authSessionTTL.Seconds()),
	}
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	appDomain := h.getAuthClient().Config().AppDomain
	if appDomain != "" && (host == appDomain || strings.HasSuffix(host, "."+appDomain)) {
		cookie.Domain = appDomain
	}
	http.SetCookie(w, cookie)
}

func (h *authHandlers) clearAuthCookie(w http.ResponseWriter, r *http.Request) {
	cookie := &http.Cookie{
		Name:     authCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secureRequest(r),
		MaxAge:   -1,
		Expires:  time.Unix(0, 0),
	}
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	appDomain := h.getAuthClient().Config().AppDomain
	if appDomain != "" && (host == appDomain || strings.HasSuffix(host, "."+appDomain)) {
		cookie.Domain = appDomain
	}
	http.SetCookie(w, cookie)
}

func (h *authHandlers) authPhoto(c *gin.Context) {
	username := strings.TrimSpace(c.Param("username"))
	specStr := strings.TrimSpace(c.Param("spec"))

	if username == "" {
		username = strings.TrimSpace(c.Query("username"))
	}
	if specStr == "" {
		specStr = strings.TrimSpace(c.Query("spec"))
	}

	if username == "" {
		// When no username is specified, try fetching the signed-in user's avatar.
		if curUser, ok := h.requestUser(c.Request, false); ok && curUser != nil && !curUser.IsGuest && curUser.LoginName != "" {
			username = curUser.LoginName
		}
	}
	if username == "" {
		c.JSON(http.StatusBadRequest, map[string]string{"error": "username is required"})
		return
	}

	spec := 100
	if specStr != "" {
		if s, err := strconv.Atoi(specStr); err == nil && s > 0 {
			spec = s
		}
	}

	if h.getAuthClient().Config().AuthHost == "" {
		name, err := auth.SanitizeUsername(username)
		if err != nil {
			c.JSON(http.StatusBadRequest, map[string]string{"error": "invalid username"})
			return
		}
		c.Header("Cache-Control", "public, max-age=86400")
		c.Data(http.StatusOK, "image/svg+xml", initialsAvatar(name))
		return
	}
	data, contentType, err := h.getAuthClient().FetchPhoto(c.Request.Context(), username, spec)
	if err != nil {
		if errors.Is(err, auth.ErrPhotoNotFound) {
			c.JSON(http.StatusNotFound, map[string]string{"error": "photo not found"})
			return
		}
		if errors.Is(err, auth.ErrInvalidUsername) {
			c.JSON(http.StatusBadRequest, map[string]string{"error": "invalid username"})
			return
		}
		c.JSON(http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}

	c.Header("Content-Type", contentType)
	c.Header("Cache-Control", "public, max-age=86400")
	c.Data(http.StatusOK, contentType, data)
}
