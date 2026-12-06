package auth

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/auth/oidctest"
	"github.com/bharathkandra9/scenara/internal/httpapi"
	"github.com/bharathkandra9/scenara/internal/workspace"
)

// memStore is an in-memory Store. The PostgreSQL store is tested against
// a real database in its own package.
type memStore struct {
	mu       sync.Mutex
	users    map[string]User    // by subject
	sessions map[string]Session // by token hash
	logins   map[string]Login   // by state hash
	grants   map[string]DesktopGrant
	subjects map[string]Identity // by subject, for checks
}

func newMemStore() *memStore {
	return &memStore{
		users: map[string]User{}, sessions: map[string]Session{}, logins: map[string]Login{},
		grants: map[string]DesktopGrant{}, subjects: map[string]Identity{},
	}
}

func (m *memStore) CreateDesktopGrant(_ context.Context, g DesktopGrant) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.grants[string(g.CodeHash)] = g
	return nil
}

func (m *memStore) TakeDesktopGrant(_ context.Context, codeHash []byte, now time.Time) (DesktopGrant, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	g, ok := m.grants[string(codeHash)]
	delete(m.grants, string(codeHash))
	if !ok || !g.ExpiresAt.After(now) {
		return DesktopGrant{}, ErrNotFound
	}
	return g, nil
}

func (m *memStore) UpsertUser(_ context.Context, id Identity, _ time.Time) (User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for subject, u := range m.users {
		if subject != id.Subject && strings.EqualFold(u.Email, id.Email) {
			return User{}, ErrEmailTaken
		}
	}
	u, ok := m.users[id.Subject]
	if !ok {
		u.ID = "0190f3c4-0000-7000-8000-" + strings.Repeat("0", 12-len(id.Subject)) + id.Subject
	}
	u.Email, u.Name = id.Email, id.Name
	m.users[id.Subject] = u
	m.subjects[id.Subject] = id
	return u, nil
}

func (m *memStore) CreateSession(_ context.Context, s Session) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sessions[string(s.TokenHash)] = s
	return nil
}

func (m *memStore) SessionUser(_ context.Context, tokenHash []byte, now time.Time) (User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessions[string(tokenHash)]
	if !ok || !s.ExpiresAt.After(now) {
		return User{}, ErrNotFound
	}
	for _, u := range m.users {
		if u.ID == s.UserID {
			return u, nil
		}
	}
	return User{}, ErrNotFound
}

func (m *memStore) DeleteSession(_ context.Context, tokenHash []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.sessions, string(tokenHash))
	return nil
}

func (m *memStore) CreateLogin(_ context.Context, l Login) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.logins[string(l.StateHash)] = l
	return nil
}

func (m *memStore) TakeLogin(_ context.Context, stateHash []byte, now time.Time) (Login, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	l, ok := m.logins[string(stateHash)]
	delete(m.logins, string(stateHash))
	if !ok || !l.ExpiresAt.After(now) {
		return Login{}, ErrNotFound
	}
	return l, nil
}

func (m *memStore) DeleteExpired(_ context.Context, now time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for k, s := range m.sessions {
		if !s.ExpiresAt.After(now) {
			delete(m.sessions, k)
		}
	}
	return nil
}

// site is a test deployment: the provider, and a site with the sign-in
// endpoints and a guarded API that reports who is calling.
type site struct {
	url    string
	store  *memStore
	svc    *Service
	now    time.Time
	claims oidctest.Claims
}

func newSite(t *testing.T, edit func(*Config)) *site {
	t.Helper()
	s := &site{
		store:  newMemStore(),
		now:    time.Now(),
		claims: oidctest.Claims{Subject: "ana", Email: "ana@example.com", EmailVerified: true, Name: "Ana"},
	}
	app := httptest.NewUnstartedServer(nil)
	s.url = "http://" + app.Listener.Addr().String()

	idp := httptest.NewUnstartedServer(nil)
	issuer := "http://" + idp.Listener.Addr().String()
	provider, err := oidctest.New(oidctest.Options{
		Issuer: issuer, ClientID: "scenara", ClientSecret: "secret",
		RedirectURIs: []string{s.url + CallbackPath},
		SignIn:       func(*http.Request) oidctest.Claims { return s.claims },
	})
	if err != nil {
		t.Fatal(err)
	}
	idp.Config.Handler = provider
	idp.Start()
	t.Cleanup(idp.Close)

	public, _ := url.Parse(s.url)
	cfg := Config{
		PublicURL: public, Issuer: issuer, ClientID: "scenara", ClientSecret: "secret",
		Scopes: []string{"openid", "email", "profile"}, SessionTTL: time.Hour, LoginTTL: 10 * time.Minute,
		DesktopSessionTTL: 24 * time.Hour, RequireVerifiedEmail: true, HTTPClient: &http.Client{Timeout: 5 * time.Second},
		Now: func() time.Time { return s.now },
	}
	if edit != nil {
		edit(&cfg)
	}
	s.svc, err = New(t.Context(), cfg, s.store, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}

	whoami := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		actor, _ := workspace.ActorFrom(r.Context())
		user, _ := UserFrom(r.Context())
		_ = json.NewEncoder(w).Encode(map[string]string{"actor": actor.UserID, "email": user.Email}) // test response
	})
	mux := http.NewServeMux()
	mux.Handle("/auth/", s.svc.Handler())
	mux.Handle("/api/", s.svc.Guard(httpapi.AllowsAnonymous)(whoami))
	app.Config.Handler = mux
	app.Start()
	t.Cleanup(app.Close)
	return s
}

// browser follows no redirects by itself, so tests can step through them.
func browser(t *testing.T) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return &http.Client{
		Jar:           jar,
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func get(t *testing.T, c *http.Client, target string) *http.Response {
	t.Helper()
	resp, err := c.Get(target)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(io.Discard, resp.Body); err != nil {
		t.Fatal(err)
	}
	if err := resp.Body.Close(); err != nil {
		t.Fatal(err)
	}
	return resp
}

// startSignIn follows the redirects up to, but not into, the callback.
func (s *site) startSignIn(t *testing.T, c *http.Client, returnTo string) string {
	t.Helper()
	resp := get(t, c, s.url+LoginPath+"?returnTo="+url.QueryEscape(returnTo))
	if resp.StatusCode != http.StatusFound {
		t.Fatalf("login: status %d", resp.StatusCode)
	}
	resp = get(t, c, resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusFound {
		t.Fatalf("authorize: status %d", resp.StatusCode)
	}
	callback := resp.Header.Get("Location")
	if !strings.HasPrefix(callback, s.url+CallbackPath) {
		t.Fatalf("provider redirected to %q", callback)
	}
	return callback
}

func (s *site) signIn(t *testing.T, c *http.Client, returnTo string) *http.Response {
	t.Helper()
	return get(t, c, s.startSignIn(t, c, returnTo))
}

// failedWith checks that a sign-in went back to the sign-in page with the
// given reason, and returns that page's returnTo.
func failedWith(t *testing.T, resp *http.Response, code string) string {
	t.Helper()
	loc, err := url.Parse(resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusSeeOther || err != nil || loc.Path != SignInPath || loc.Query().Get("error") != code {
		t.Errorf("got %d to %q, want the sign-in page with error=%s", resp.StatusCode, resp.Header.Get("Location"), code)
		return ""
	}
	return loc.Query().Get("returnTo")
}

func (s *site) whoami(t *testing.T, c *http.Client) (int, map[string]string) {
	t.Helper()
	resp, err := c.Get(s.url + "/api/v1/projects")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }() // the body has been read; nothing to do on error
	var body map[string]string
	if resp.StatusCode == http.StatusOK {
		if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
	}
	return resp.StatusCode, body
}

func TestSignIn(t *testing.T) {
	s := newSite(t, nil)
	c := browser(t)
	if status, _ := s.whoami(t, c); status != http.StatusUnauthorized {
		t.Fatalf("before signing in: %d", status)
	}

	resp := s.signIn(t, c, "/projects/42?tab=docs")
	if resp.StatusCode != http.StatusSeeOther || resp.Header.Get("Location") != "/projects/42?tab=docs" {
		t.Fatalf("callback: %d to %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	var session *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == "scenara_session" {
			session = c
		}
	}
	if session == nil || !session.HttpOnly || session.SameSite != http.SameSiteLaxMode || session.Path != "/" || session.MaxAge != 3600 {
		t.Fatalf("session cookie = %+v", session)
	}
	for hash := range s.store.sessions {
		if hash == session.Value {
			t.Error("the store holds the session token itself, not its hash")
		}
	}

	status, who := s.whoami(t, c)
	if status != http.StatusOK || who["email"] != "ana@example.com" || who["actor"] == "" {
		t.Errorf("after signing in: %d %v", status, who)
	}

	// Signing in again updates the profile and keeps the account.
	s.claims.Name, s.claims.Email = "Ana B", "ana.b@example.com"
	s.signIn(t, browser(t), "/")
	if u := s.store.users["ana"]; u.Name != "Ana B" || u.Email != "ana.b@example.com" || u.ID != who["actor"] {
		t.Errorf("after a second sign-in: %+v", u)
	}

	s.now = s.now.Add(2 * time.Hour)
	if status, _ := s.whoami(t, c); status != http.StatusUnauthorized {
		t.Errorf("after the session expired: %d", status)
	}
}

func TestCallbackOnlyCompletesInTheStartingBrowser(t *testing.T) {
	s := newSite(t, nil)
	callback := s.startSignIn(t, browser(t), "/")
	failedWith(t, get(t, browser(t), callback), ErrorExpired)
}

func TestCallbackCannotBeReplayed(t *testing.T) {
	s := newSite(t, nil)
	c := browser(t)
	callback := s.startSignIn(t, c, "/")
	site, _ := url.Parse(s.url)
	loginCookies := c.Jar.Cookies(site)
	if resp := get(t, c, callback); resp.StatusCode != http.StatusSeeOther {
		t.Fatalf("first callback: %d", resp.StatusCode)
	}
	replay := browser(t)
	replay.Jar.SetCookies(site, loginCookies)
	failedWith(t, get(t, replay, callback), ErrorExpired)
}

func TestSignInsThatAreRefused(t *testing.T) {
	tests := []struct {
		name   string
		claims oidctest.Claims
		want   string
	}{
		{"unverified email", oidctest.Claims{Subject: "b", Email: "b@example.com", Name: "B"}, ErrorUnverified},
		{"no email", oidctest.Claims{Subject: "c", EmailVerified: true, Name: "C"}, ErrorNoEmail},
		{"email of another account", oidctest.Claims{Subject: "d", Email: "ANA@example.com", EmailVerified: true}, ErrorEmailTaken},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := newSite(t, nil)
			s.signIn(t, browser(t), "/") // ana@example.com exists
			s.claims = tt.claims
			c := browser(t)
			if returnTo := failedWith(t, s.signIn(t, c, "/projects/7"), tt.want); returnTo != "/projects/7" {
				t.Errorf("returnTo = %q, want it kept for trying again", returnTo)
			}
			if status, _ := s.whoami(t, c); status != http.StatusUnauthorized {
				t.Errorf("signed in anyway: %d", status)
			}
		})
	}
}

func TestProviderRefusal(t *testing.T) {
	s := newSite(t, nil)
	c := browser(t)
	callback := s.startSignIn(t, c, "/")
	u, _ := url.Parse(callback)
	q := u.Query()
	q.Del("code")
	q.Set("error", "access_denied")
	u.RawQuery = q.Encode()
	failedWith(t, get(t, c, u.String()), ErrorCancelled)
}

func TestAllowedEmailDomains(t *testing.T) {
	s := newSite(t, func(c *Config) { c.AllowedEmailDomains = []string{"studio.example", "example.com"} })
	if resp := s.signIn(t, browser(t), "/"); resp.StatusCode != http.StatusSeeOther {
		t.Errorf("allowed domain: status %d", resp.StatusCode) // ana@example.com
	}
	s.claims = oidctest.Claims{Subject: "e", Email: "Eve@Gmail.com", EmailVerified: true, Name: "Eve"}
	c := browser(t)
	failedWith(t, s.signIn(t, c, "/"), ErrorDomain)
	if status, _ := s.whoami(t, c); status != http.StatusUnauthorized {
		t.Errorf("other domain signed in anyway: %d", status)
	}
	s.claims = oidctest.Claims{Subject: "f", Email: "Fay@STUDIO.example", EmailVerified: true, Name: "Fay"}
	if resp := s.signIn(t, browser(t), "/"); resp.StatusCode != http.StatusSeeOther {
		t.Errorf("domain in another case: status %d", resp.StatusCode)
	}
}

func TestGoogleWorkspaceDomains(t *testing.T) {
	s := newSite(t, func(c *Config) { c.Google, c.AllowedEmailDomains = true, []string{"studio.example"} })
	tests := []struct {
		name   string
		claims oidctest.Claims
		ok     bool
	}{
		{"workspace account", oidctest.Claims{Subject: "w", Email: "wes@studio.example", EmailVerified: true, HostedDomain: "studio.example"}, true},
		// A personal Google account can carry a work address; only hd shows
		// that the organisation manages it.
		{"personal account with a work email", oidctest.Claims{Subject: "p", Email: "pat@studio.example", EmailVerified: true}, false},
		{"another workspace", oidctest.Claims{Subject: "o", Email: "oli@other.example", EmailVerified: true, HostedDomain: "other.example"}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s.claims = tt.claims
			c := browser(t)
			resp := s.signIn(t, c, "/")
			if tt.ok && resp.StatusCode != http.StatusSeeOther {
				t.Errorf("status %d", resp.StatusCode)
			}
			if !tt.ok {
				failedWith(t, resp, ErrorDomain)
			}
		})
	}

	// With one domain, Google's account chooser is told to offer only it.
	resp := get(t, browser(t), s.url+LoginPath)
	u, _ := url.Parse(resp.Header.Get("Location"))
	if u.Query().Get("hd") != "studio.example" {
		t.Errorf("authorize URL %q has no hd hint", resp.Header.Get("Location"))
	}
}

func TestLoginAsksToChooseAnAccount(t *testing.T) {
	s := newSite(t, nil)
	resp := get(t, browser(t), s.url+LoginPath)
	u, err := url.Parse(resp.Header.Get("Location"))
	if err != nil || u.Query().Get("prompt") != "select_account" {
		t.Errorf("authorize URL %q has no prompt=select_account", resp.Header.Get("Location"))
	}
}

func TestUnverifiedEmailAllowedWhenConfigured(t *testing.T) {
	s := newSite(t, func(c *Config) { c.RequireVerifiedEmail = false })
	s.claims.EmailVerified = false
	if resp := s.signIn(t, browser(t), "/"); resp.StatusCode != http.StatusSeeOther {
		t.Errorf("status %d", resp.StatusCode)
	}
}

func request(t *testing.T, c *http.Client, method, target string, header map[string]string) int {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, target, nil)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range header {
		req.Header.Set(k, v)
	}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if err := resp.Body.Close(); err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode
}

func TestGuard(t *testing.T) {
	s := newSite(t, nil)
	c := browser(t)
	if got := request(t, c, http.MethodGet, s.url+"/api/v1/health", nil); got != http.StatusOK {
		t.Errorf("anonymous health check: %d", got)
	}
	s.signIn(t, c, "/")
	foreign := map[string]string{"Origin": "https://evil.example"}
	tests := []struct {
		name   string
		method string
		header map[string]string
		want   int
	}{
		{"read", http.MethodGet, nil, http.StatusOK},
		{"read from another site", http.MethodGet, foreign, http.StatusOK},
		{"change from this site", http.MethodPost, map[string]string{"Origin": s.url}, http.StatusOK},
		{"change from this site, no Origin", http.MethodPost, map[string]string{"Sec-Fetch-Site": "same-origin"}, http.StatusOK},
		{"change from another site", http.MethodPost, foreign, http.StatusForbidden},
		{"change with no origin information", http.MethodDelete, nil, http.StatusForbidden},
		{"WebSocket from another site", http.MethodGet, map[string]string{"Upgrade": "websocket", "Origin": "https://evil.example"}, http.StatusForbidden},
	}
	for _, tt := range tests {
		if got := request(t, c, tt.method, s.url+"/api/v1/projects", tt.header); got != tt.want {
			t.Errorf("%s: %d, want %d", tt.name, got, tt.want)
		}
	}
}

func TestLogout(t *testing.T) {
	s := newSite(t, nil)
	c := browser(t)
	s.signIn(t, c, "/")
	if got := request(t, c, http.MethodPost, s.url+LogoutPath, map[string]string{"Origin": "https://evil.example"}); got != http.StatusForbidden {
		t.Errorf("sign-out from another site: %d", got)
	}
	if status, _ := s.whoami(t, c); status != http.StatusOK {
		t.Fatalf("still signed in after a refused sign-out: %d", status)
	}
	if got := request(t, c, http.MethodPost, s.url+LogoutPath, map[string]string{"Origin": s.url}); got != http.StatusNoContent {
		t.Errorf("sign-out: %d", got)
	}
	if len(s.store.sessions) != 0 {
		t.Error("session not deleted")
	}
	if status, _ := s.whoami(t, c); status != http.StatusUnauthorized {
		t.Errorf("after signing out: %d", status)
	}
}

func TestCookiesOverHTTPS(t *testing.T) {
	s := newSite(t, func(c *Config) { c.PublicURL, _ = url.Parse("https://scenara.example") })
	rec := httptest.NewRecorder()
	s.svc.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, LoginPath, nil))
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != "__Host-scenara_login" || !cookies[0].Secure {
		t.Errorf("cookies = %+v", cookies)
	}
	if loc := rec.Header().Get("Location"); !strings.Contains(loc, url.QueryEscape("https://scenara.example"+CallbackPath)) ||
		!strings.Contains(loc, "code_challenge_method=S256") || !strings.Contains(loc, "nonce=") {
		t.Errorf("authorize URL %q", loc)
	}
}

func TestSafeReturnTo(t *testing.T) {
	for in, want := range map[string]string{
		"":                                     "/",
		"/projects/1?x=2#y":                    "/projects/1?x=2#y",
		"//evil.example/":                      "/",
		"/\\evil.example":                      "/",
		"https://evil.example/":                "/",
		"projects":                             "/",
		"/a\nb":                                "/",
		"/" + strings.Repeat("a", maxReturnTo): "/",
	} {
		if got := safeReturnTo(in); got != want {
			t.Errorf("safeReturnTo(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestDisplayName(t *testing.T) {
	for _, tt := range []struct {
		c    claims
		want string
	}{
		{claims{Name: " Ana\x00 "}, "Ana"},
		{claims{PreferredUsername: "ana99"}, "ana99"},
		{claims{}, "ana"},
		{claims{Name: strings.Repeat("é", maxNameLength+5)}, strings.Repeat("é", maxNameLength)},
	} {
		if got := displayName(tt.c, "ana@example.com"); got != tt.want {
			t.Errorf("displayName(%+v) = %q, want %q", tt.c, got, tt.want)
		}
	}
}

func TestConfigIsValidated(t *testing.T) {
	public, _ := url.Parse("https://scenara.example")
	valid := Config{
		PublicURL: public, Issuer: "https://idp", ClientID: "c", ClientSecret: "s",
		Scopes: []string{"openid", "email"}, SessionTTL: time.Hour, LoginTTL: time.Minute, DesktopSessionTTL: time.Hour,
		HTTPClient: &http.Client{Timeout: time.Second}, Now: time.Now,
	}
	if err := valid.validate(); err != nil {
		t.Fatalf("valid config: %v", err)
	}
	withPath, _ := url.Parse("https://scenara.example/app")
	for name, edit := range map[string]func(*Config){
		"no public URL":     func(c *Config) { c.PublicURL = nil },
		"public URL path":   func(c *Config) { c.PublicURL = withPath },
		"no secret":         func(c *Config) { c.ClientSecret = "" },
		"no email scope":    func(c *Config) { c.Scopes = []string{"openid"} },
		"no session TTL":    func(c *Config) { c.SessionTTL = 0 },
		"client no timeout": func(c *Config) { c.HTTPClient = &http.Client{} },
		"no clock":          func(c *Config) { c.Now = nil },
		"bad domain":        func(c *Config) { c.AllowedEmailDomains = []string{"@example.com"} },
		"upper-case domain": func(c *Config) { c.AllowedEmailDomains = []string{"Example.com"} },
		"bare name":         func(c *Config) { c.AllowedEmailDomains = []string{"localhost"} },
	} {
		c := valid
		edit(&c)
		if c.validate() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
