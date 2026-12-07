package auth

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/auth/oidctest"
)

const desktopRedirect = "http://127.0.0.1:53682/callback"

func challengeFor(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// desktopSignIn runs a desktop sign-in through the provider and returns
// where the server sent the browser back to the app.
func (s *site) desktopSignIn(t *testing.T, verifier string) *url.URL {
	t.Helper()
	q := url.Values{
		"client": {"desktop"}, "redirect_uri": {desktopRedirect}, "state": {"app-state"},
		"code_challenge": {challengeFor(verifier)}, "code_challenge_method": {"S256"},
	}
	c := browser(t)
	resp := get(t, c, s.url+LoginPath+"?"+q.Encode())
	if resp.StatusCode != http.StatusFound {
		t.Fatalf("login: status %d", resp.StatusCode)
	}
	resp = get(t, c, get(t, c, resp.Header.Get("Location")).Header.Get("Location"))
	for _, cookie := range resp.Cookies() {
		if cookie.Name == "scenara_session" && cookie.Value != "" {
			t.Error("a desktop sign-in set a browser session cookie")
		}
	}
	back, err := url.Parse(resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusSeeOther || err != nil || !strings.HasPrefix(back.String(), desktopRedirect+"?") {
		t.Fatalf("callback: %d to %q, want the app's redirect URI", resp.StatusCode, resp.Header.Get("Location"))
	}
	if back.Query().Get("state") != "app-state" {
		t.Errorf("state = %q", back.Query().Get("state"))
	}
	return back
}

func (s *site) exchange(t *testing.T, code, verifier string) (int, TokenResponse) {
	t.Helper()
	body, _ := json.Marshal(tokenRequest{Code: code, CodeVerifier: verifier})
	resp, err := http.Post(s.url+TokenPath, "application/json", strings.NewReader(string(body)))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }() // read below; nothing to do on error
	var tr TokenResponse
	if resp.StatusCode == http.StatusOK {
		if err := json.NewDecoder(resp.Body).Decode(&tr); err != nil {
			t.Fatal(err)
		}
	}
	return resp.StatusCode, tr
}

func bearerRequest(t *testing.T, method, target, token string) int {
	t.Helper()
	req, _ := http.NewRequestWithContext(t.Context(), method, target, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close() // status only
	return resp.StatusCode
}

func TestDesktopSignIn(t *testing.T) {
	s := newSite(t, nil)
	verifier := "a-verifier-that-is-long-enough-for-pkce-0123456789"
	code := s.desktopSignIn(t, verifier).Query().Get("code")

	if status, _ := s.exchange(t, code, "the-wrong-verifier-0123456789-0123456789-0123"); status != http.StatusUnauthorized {
		t.Errorf("wrong verifier: %d", status)
	}
	// The wrong verifier used the code up.
	if status, _ := s.exchange(t, code, verifier); status != http.StatusUnauthorized {
		t.Errorf("code reused: %d", status)
	}

	code = s.desktopSignIn(t, verifier).Query().Get("code")
	status, tr := s.exchange(t, code, verifier)
	if status != http.StatusOK || tr.Token == "" || tr.User.Email != "ana@example.com" || !tr.ExpiresAt.Equal(s.now.Add(24*time.Hour)) {
		t.Fatalf("exchange: %d %+v", status, tr)
	}
	if status, _ := s.exchange(t, code, verifier); status != http.StatusUnauthorized {
		t.Errorf("code reused: %d", status)
	}

	// The token works for reads and writes; a bearer request needs no Origin.
	if got := bearerRequest(t, http.MethodGet, s.url+"/api/v1/projects", tr.Token); got != http.StatusOK {
		t.Errorf("GET with token: %d", got)
	}
	if got := bearerRequest(t, http.MethodPost, s.url+"/api/v1/projects", tr.Token); got != http.StatusOK {
		t.Errorf("POST with token: %d", got)
	}
	if got := bearerRequest(t, http.MethodGet, s.url+"/api/v1/projects", "not-a-token"); got != http.StatusUnauthorized {
		t.Errorf("bad token: %d", got)
	}

	if got := bearerRequest(t, http.MethodPost, s.url+LogoutPath, tr.Token); got != http.StatusNoContent {
		t.Errorf("logout: %d", got)
	}
	if got := bearerRequest(t, http.MethodGet, s.url+"/api/v1/projects", tr.Token); got != http.StatusUnauthorized {
		t.Errorf("after logout: %d", got)
	}
}

func TestDesktopCodeExpires(t *testing.T) {
	s := newSite(t, nil)
	verifier := "a-verifier-that-is-long-enough-for-pkce-0123456789"
	code := s.desktopSignIn(t, verifier).Query().Get("code")
	s.now = s.now.Add(desktopGrantTTL + time.Second)
	if status, _ := s.exchange(t, code, verifier); status != http.StatusUnauthorized {
		t.Errorf("expired code: %d", status)
	}
}

func TestDesktopRefusalGoesToTheApp(t *testing.T) {
	s := newSite(t, func(c *Config) { c.AllowedEmailDomains = []string{"studio.example"} })
	s.claims = oidctest.Claims{Subject: "e", Email: "eve@example.com", EmailVerified: true, Name: "Eve"}
	back := s.desktopSignIn(t, "a-verifier-that-is-long-enough-for-pkce-0123456789")
	if back.Query().Get("error") != ErrorDomain || back.Query().Get("code") != "" {
		t.Errorf("app got %q, want error=%s", back.RawQuery, ErrorDomain)
	}
}

func TestDesktopLoginIsValidated(t *testing.T) {
	s := newSite(t, nil)
	good := url.Values{
		"client": {"desktop"}, "redirect_uri": {desktopRedirect}, "state": {"s"},
		"code_challenge": {challengeFor("v")}, "code_challenge_method": {"S256"},
	}
	for name, edit := range map[string]func(url.Values){
		"host name":   func(q url.Values) { q.Set("redirect_uri", "http://localhost:53682/callback") },
		"remote host": func(q url.Values) { q.Set("redirect_uri", "http://192.0.2.1:53682/callback") },
		"https":       func(q url.Values) { q.Set("redirect_uri", "https://127.0.0.1:53682/callback") },
		"no port":     func(q url.Values) { q.Set("redirect_uri", "http://127.0.0.1/callback") },
		"port zero":   func(q url.Values) { q.Set("redirect_uri", "http://127.0.0.1:0/callback") },
		"huge port":   func(q url.Values) { q.Set("redirect_uri", "http://127.0.0.1:"+strings.Repeat("9", 5000)+"/callback") },
		"other path":  func(q url.Values) { q.Set("redirect_uri", "http://127.0.0.1:53682/elsewhere") },
		"no state":    func(q url.Values) { q.Del("state") },
		"plain PKCE":  func(q url.Values) { q.Set("code_challenge_method", "plain") },
		"short PKCE":  func(q url.Values) { q.Set("code_challenge", "abc") },
	} {
		q := url.Values{}
		for k, v := range good {
			q[k] = v
		}
		edit(q)
		if resp := get(t, browser(t), s.url+LoginPath+"?"+q.Encode()); resp.StatusCode != http.StatusBadRequest {
			t.Errorf("%s: status %d", name, resp.StatusCode)
		}
	}
	if resp := get(t, browser(t), s.url+LoginPath+"?"+good.Encode()); resp.StatusCode != http.StatusFound {
		t.Errorf("valid request: status %d", resp.StatusCode)
	}
	if !loopbackRedirect("http://[::1]:53682/callback") {
		t.Error("IPv6 loopback refused")
	}
}
