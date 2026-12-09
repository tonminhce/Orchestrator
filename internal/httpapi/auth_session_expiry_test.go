package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"agentflow/internal/auth"
	"agentflow/internal/domain"
)

// Regression test: once a browser session's AuthTime exceeds authSessionTTL,
// /api/auth/current must fall back to the guest identity and clear the expired
// cookie so the browser redirects the user back to the SSO login page.
// Before this fix, the cookie was re-signed with the original AuthTime, creating
// a half-expired state where the cookie kept renewing even though AuthTime was
// expired: /api/auth/current reported signed-in while protected APIs returned
// 401, leaving the user stuck on "Startup failed: authentication required".
func TestAuthCurrent_ExpiredSessionFallsBackToGuest(t *testing.T) {
	authClient := auth.NewClient(auth.Config{
		AppDomain:     "orqestra.example.com",
		SessionSecret: "secret-session-expiry",
	})
	handler, _ := newTestAuthServer(t, authClient)

	expired := &auth.User{
		StaffID:   1001,
		LoginName: "expired_user",
		IsGuest:   false,
		AuthTime:  time.Now().UTC().Add(-authSessionTTL - time.Hour),
	}
	token, err := authClient.SignUser(expired)
	if err != nil {
		t.Fatalf("sign user failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/auth/current", nil)
	req.AddCookie(&http.Cookie{Name: authCookieName, Value: token})
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var body struct {
		User     auth.User `json:"user"`
		LoginURL string    `json:"loginUrl"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal json: %v", err)
	}
	if !body.User.IsGuest {
		t.Fatalf("expected expired session to be reported as guest, got %+v", body.User)
	}
	if body.LoginURL == "" {
		t.Errorf("expected loginUrl so the Studio can bounce the user back to the SSO login page")
	}

	// Must clear the expired cookie, otherwise the browser keeps resending it and never reaches the guest branch.
	cleared := false
	for _, raw := range rec.Header().Values("Set-Cookie") {
		if !strings.Contains(raw, authCookieName+"=") {
			continue
		}
		if strings.Contains(raw, "Max-Age=0") || strings.Contains(raw, "MaxAge=0") {
			cleared = true
		}
	}
	if !cleared {
		t.Errorf("expected expired cookie to be cleared, got Set-Cookie: %v", rec.Header().Values("Set-Cookie"))
	}
}

// Fresh sessions must remain signed in and have their cookie renewed (guard against breaking valid sessions).
func TestAuthCurrent_FreshSessionStaysAuthenticated(t *testing.T) {
	authClient := auth.NewClient(auth.Config{
		AppDomain:     "orqestra.example.com",
		SessionSecret: "secret-session-expiry",
	})
	handler, st := newTestAuthServer(t, authClient)

	if err := st.PutUser(domain.User{LoginName: "fresh_user", ChineseName: "Fresh User"}); err != nil {
		t.Fatalf("seed user failed: %v", err)
	}

	token, err := authClient.SignUser(&auth.User{
		LoginName: "fresh_user",
		IsGuest:   false,
		AuthTime:  time.Now().UTC().Add(-authSessionTTL + time.Hour),
	})
	if err != nil {
		t.Fatalf("sign user failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/auth/current", nil)
	req.AddCookie(&http.Cookie{Name: authCookieName, Value: token})
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var body struct {
		User auth.User `json:"user"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal json: %v", err)
	}
	if body.User.IsGuest || body.User.LoginName != "fresh_user" {
		t.Fatalf("expected authenticated fresh_user, got %+v", body.User)
	}
}

// requestUser is the source of 401 decisions on protected endpoints and must use the same TTL as authCurrent.
func TestRequestUser_ExpiredSessionRejected(t *testing.T) {
	authClient := auth.NewClient(auth.Config{SessionSecret: "secret-session-expiry"})
	handler, st := newTestAuthServer(t, authClient)
	_ = handler

	if err := st.PutUser(domain.User{LoginName: "stale_user", ChineseName: "Stale User"}); err != nil {
		t.Fatalf("seed user failed: %v", err)
	}
	d := deps{repo: st, authClient: authClient}

	expiredToken, err := authClient.SignUser(&auth.User{
		LoginName: "stale_user",
		IsGuest:   false,
		AuthTime:  time.Now().UTC().Add(-authSessionTTL - time.Minute),
	})
	if err != nil {
		t.Fatalf("sign user failed: %v", err)
	}
	expiredReq := httptest.NewRequest(http.MethodGet, "/api/bootstrap", nil)
	expiredReq.AddCookie(&http.Cookie{Name: authCookieName, Value: expiredToken})
	if user, ok := d.requestUser(expiredReq, true); ok {
		t.Fatalf("expected expired session to be rejected, got user %+v", user)
	}

	freshToken, err := authClient.SignUser(&auth.User{
		LoginName: "stale_user",
		IsGuest:   false,
		AuthTime:  time.Now().UTC(),
	})
	if err != nil {
		t.Fatalf("sign user failed: %v", err)
	}
	freshReq := httptest.NewRequest(http.MethodGet, "/api/bootstrap", nil)
	freshReq.AddCookie(&http.Cookie{Name: authCookieName, Value: freshToken})
	if _, ok := d.requestUser(freshReq, true); !ok {
		t.Fatalf("expected fresh session to be accepted")
	}
}
