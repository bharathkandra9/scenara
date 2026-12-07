package remote

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeServer plays the SCENARA server's side of a desktop sign-in and API.
type fakeServer struct {
	*httptest.Server
	mu         sync.Mutex
	challenge  string
	refuseWith string // an error code to send back instead of a code
	revoked    bool
	loggedOut  bool
	seen       http.Header // headers of the last API request
}

func newFakeServer(t *testing.T) *fakeServer {
	f := &fakeServer{}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/me", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"user":null,"accounts":true,"live":true}`)
	})
	mux.HandleFunc("GET /auth/login", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		f.mu.Lock()
		f.challenge = q.Get("code_challenge")
		refuse := f.refuseWith
		f.mu.Unlock()
		back := url.Values{"state": {q.Get("state")}}
		if refuse != "" {
			back.Set("error", refuse)
		} else {
			back.Set("code", "one-time-code")
		}
		http.Redirect(w, r, q.Get("redirect_uri")+"?"+back.Encode(), http.StatusSeeOther)
	})
	mux.HandleFunc("POST /auth/token", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Code, CodeVerifier string }
		_ = json.NewDecoder(r.Body).Decode(&req) // a bad body fails the check below
		sum := sha256.Sum256([]byte(req.CodeVerifier))
		f.mu.Lock()
		ok := req.Code == "one-time-code" && base64.RawURLEncoding.EncodeToString(sum[:]) == f.challenge
		f.mu.Unlock()
		if !ok {
			http.Error(w, "bad grant", http.StatusUnauthorized)
			return
		}
		_, _ = io.WriteString(w, `{"token":"server-token","expiresAt":"2099-01-01T00:00:00Z","user":{"id":"u1","email":"ana@example.com","name":"Ana"}}`)
	})
	mux.HandleFunc("POST /auth/logout", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.loggedOut = r.Header.Get("Authorization") == "Bearer server-token"
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/api/v1/projects", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.seen = r.Header.Clone()
		revoked := f.revoked
		f.mu.Unlock()
		if revoked {
			http.Error(w, `{"error":{"code":"unauthorized","message":"sign in required"}}`, http.StatusUnauthorized)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "scenara_session", Value: "nope"})
		_, _ = io.WriteString(w, `{"projects":[]}`)
	})
	f.Server = httptest.NewServer(mux)
	t.Cleanup(f.Close)
	return f
}

// browserVisit stands in for the system browser: it opens the sign-in URL
// and follows the server's redirect back to the sidecar's loopback port.
func browserVisit(t *testing.T) func(string) error {
	return func(target string) error {
		go func() {
			resp, err := http.Get(target)
			if err != nil {
				t.Errorf("browser: %v", err)
				return
			}
			_ = resp.Body.Close() // the page itself does not matter here
		}()
		return nil
	}
}

func newService(t *testing.T, dir string, open func(string) error) *Service {
	t.Helper()
	s, err := New(Config{DataDir: dir, SignInTimeout: time.Minute, RequestTimeout: 5 * time.Second, OpenBrowser: open}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}

func call(t *testing.T, h http.Handler, method, path, body string, header map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func account(t *testing.T, h http.Handler) accountResponse {
	t.Helper()
	var resp accountResponse
	if err := json.Unmarshal(call(t, h, http.MethodGet, Prefix+"account", "", nil).Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	return resp
}

func waitFor(t *testing.T, h http.Handler, done func(accountResponse) bool) accountResponse {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		a := account(t, h)
		if done(a) {
			return a
		}
		if time.Now().After(deadline) {
			t.Fatalf("gave up waiting; account is %+v", a)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func signedIn(a accountResponse) bool { return a.Account != nil && a.Account.SignedIn }

func TestSignInSyncAndSignOut(t *testing.T) {
	server := newFakeServer(t)
	dir := t.TempDir()
	h := newService(t, dir, browserVisit(t)).Handler()

	rec := call(t, h, http.MethodPost, Prefix+"account/sign-in", `{"server":"`+server.URL+`/"}`, nil)
	if rec.Code != http.StatusAccepted || !strings.Contains(rec.Body.String(), "client=desktop") {
		t.Fatalf("sign-in: %d %s", rec.Code, rec.Body)
	}
	a := waitFor(t, h, signedIn)
	if a.Account.User.Email != "ana@example.com" || a.Account.Server != server.URL || a.SignIn.Status != signInIdle {
		t.Errorf("account = %+v", a)
	}
	if info, err := os.Stat(filepath.Join(dir, stateFile)); err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("state file: %v, %v", info, err)
	}

	// The proxy sends only the server token: not the sidecar's, nor cookies or the origin.
	rec = call(t, h, http.MethodGet, Prefix+"remote/api/v1/projects", "", map[string]string{
		"Authorization": "Bearer sidecar-token", "Cookie": "a=b", "Origin": "tauri://localhost",
	})
	server.mu.Lock()
	seen := server.seen
	server.mu.Unlock()
	if rec.Code != http.StatusOK || seen.Get("Authorization") != "Bearer server-token" || seen.Get("Cookie") != "" || seen.Get("Origin") != "" {
		t.Errorf("proxy: %d, server saw %v", rec.Code, seen)
	}
	if rec.Header().Get("Set-Cookie") != "" {
		t.Error("the server's cookie reached the webview")
	}
	if rec := call(t, h, http.MethodGet, Prefix+"remote/auth/token", "", nil); rec.Code != http.StatusNotFound {
		t.Errorf("proxy outside the API: %d", rec.Code)
	}

	// Links.
	if rec := call(t, h, http.MethodPut, Prefix+"links/projects/local-1", `{"remoteId":"remote-1"}`, nil); rec.Code != http.StatusOK {
		t.Fatalf("link: %d %s", rec.Code, rec.Body)
	}
	call(t, h, http.MethodPut, Prefix+"links/documents/doc-1", `{"remoteId":"rdoc-1"}`, nil)
	var links Links
	_ = json.Unmarshal(call(t, h, http.MethodGet, Prefix+"links", "", nil).Body.Bytes(), &links)
	if links.Projects["local-1"] != "remote-1" || links.Documents["doc-1"] != "rdoc-1" {
		t.Errorf("links = %+v", links)
	}
	if rec := call(t, h, http.MethodPut, Prefix+"links/projects/x", `{"remoteId":"../etc"}`, nil); rec.Code != http.StatusBadRequest {
		t.Errorf("bad remote id: %d", rec.Code)
	}
	call(t, h, http.MethodDelete, Prefix+"links/projects/local-1", "", nil)
	links = Links{}
	_ = json.Unmarshal(call(t, h, http.MethodGet, Prefix+"links", "", nil).Body.Bytes(), &links)
	if _, ok := links.Projects["local-1"]; ok {
		t.Error("link not deleted")
	}

	// The state survives a restart.
	h2 := newService(t, dir, browserVisit(t)).Handler()
	if a := account(t, h2); !signedIn(a) {
		t.Errorf("after restart: %+v", a)
	}
	links = Links{}
	_ = json.Unmarshal(call(t, h2, http.MethodGet, Prefix+"links", "", nil).Body.Bytes(), &links)
	if links.Documents["doc-1"] != "rdoc-1" {
		t.Errorf("links after restart = %+v", links)
	}

	if rec := call(t, h, http.MethodPost, Prefix+"account/sign-out", "", nil); rec.Code != http.StatusNoContent {
		t.Fatalf("sign-out: %d", rec.Code)
	}
	server.mu.Lock()
	loggedOut := server.loggedOut
	server.mu.Unlock()
	if !loggedOut {
		t.Error("the server session was not ended")
	}
	if a := account(t, h); a.Account == nil || a.Account.SignedIn {
		t.Errorf("after sign-out: %+v", a)
	}
	if rec := call(t, h, http.MethodGet, Prefix+"remote/api/v1/projects", "", nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("proxy after sign-out: %d", rec.Code)
	}
}

func TestServerEndingTheSession(t *testing.T) {
	server := newFakeServer(t)
	h := newService(t, t.TempDir(), browserVisit(t)).Handler()
	call(t, h, http.MethodPost, Prefix+"account/sign-in", `{"server":"`+server.URL+`"}`, nil)
	waitFor(t, h, signedIn)
	server.mu.Lock()
	server.revoked = true
	server.mu.Unlock()
	if rec := call(t, h, http.MethodGet, Prefix+"remote/api/v1/projects", "", nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("revoked: %d", rec.Code)
	}
	if a := account(t, h); a.Account == nil || a.Account.SignedIn {
		t.Errorf("after the server ended the session: %+v", a)
	}
}

func TestRefusedSignIn(t *testing.T) {
	server := newFakeServer(t)
	server.refuseWith = "domain"
	h := newService(t, t.TempDir(), browserVisit(t)).Handler()
	call(t, h, http.MethodPost, Prefix+"account/sign-in", `{"server":"`+server.URL+`"}`, nil)
	a := waitFor(t, h, func(a accountResponse) bool { return a.SignIn.Status == signInFailed })
	if a.SignIn.Error != "domain" || a.Account != nil {
		t.Errorf("account = %+v", a)
	}
}

func TestCancelledSignIn(t *testing.T) {
	server := newFakeServer(t)
	h := newService(t, t.TempDir(), func(string) error { return nil }).Handler() // nobody visits
	call(t, h, http.MethodPost, Prefix+"account/sign-in", `{"server":"`+server.URL+`"}`, nil)
	if a := account(t, h); a.SignIn.Status != signInWaiting {
		t.Fatalf("status %+v", a.SignIn)
	}
	call(t, h, http.MethodDelete, Prefix+"account/sign-in", "", nil)
	if a := account(t, h); a.SignIn.Status != signInIdle {
		t.Errorf("after cancelling: %+v", a.SignIn)
	}
}

func TestSignInChecksTheServer(t *testing.T) {
	notScenara := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(notScenara.Close)
	h := newService(t, t.TempDir(), browserVisit(t)).Handler()
	rec := call(t, h, http.MethodPost, Prefix+"account/sign-in", `{"server":"`+notScenara.URL+`"}`, nil)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), codeNotAServer) {
		t.Errorf("not a server: %d %s", rec.Code, rec.Body)
	}
	if rec := call(t, h, http.MethodPost, Prefix+"account/sign-in", `{"server":"http://scenara.example.com"}`, nil); rec.Code != http.StatusBadRequest {
		t.Errorf("plain http to a remote host: %d", rec.Code)
	}
}

func TestNormalizeServer(t *testing.T) {
	for in, want := range map[string]string{
		"https://Scenara.Example.com/": "https://scenara.example.com",
		" https://s.example:8443 ":     "https://s.example:8443",
		"http://127.0.0.1:8787":        "http://127.0.0.1:8787",
		"http://localhost:1420":        "http://localhost:1420",
		"http://s.example":             "",
		"https://s.example/app":        "",
		"ftp://s.example":              "",
		"s.example":                    "",
		"https://u:p@s.example":        "",
	} {
		got, err := normalizeServer(in)
		if (want == "") != (err != nil) || got != want {
			t.Errorf("%q: %q, %v; want %q", in, got, err, want)
		}
	}
}

func TestTheServerCannotRedirectTheSignIn(t *testing.T) {
	var followed atomic.Bool
	elsewhere := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { followed.Store(true) }))
	t.Cleanup(elsewhere.Close)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL+r.URL.Path, http.StatusTemporaryRedirect)
	}))
	t.Cleanup(server.Close)
	h := newService(t, t.TempDir(), func(string) error { return nil }).Handler()

	rec := call(t, h, http.MethodPost, Prefix+"account/sign-in", `{"server":"`+server.URL+`"}`, nil)
	if rec.Code == http.StatusAccepted || followed.Load() {
		t.Errorf("sign-in followed a redirect: %d %s, followed %v", rec.Code, rec.Body, followed.Load())
	}
}
