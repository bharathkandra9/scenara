package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/jackc/pgx/v5"

	"github.com/bharathkandra9/scenara/internal/auth"
	"github.com/bharathkandra9/scenara/internal/auth/oidctest"
)

// This is an end-to-end test of the hosted service against a real
// PostgreSQL server (SCENARA_TEST_DATABASE_URL; skipped without it) and the
// test identity provider.

const testURLVar = "SCENARA_TEST_DATABASE_URL"

// plainClient opens a connection per request. A pooled transport can dial
// a spare connection it never uses, and Shutdown waits up to five seconds
// for such a connection before treating it as idle.
var plainClient = &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}

// testDatabase returns a connection string for a fresh schema.
func testDatabase(t *testing.T) string {
	t.Helper()
	base := os.Getenv(testURLVar)
	if base == "" {
		t.Skipf("set %s to run the end-to-end test", testURLVar)
	}
	admin, err := pgx.Connect(t.Context(), base)
	if err != nil {
		t.Fatal(err)
	}
	schema := "test_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(t.Context(), "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx := context.Background()
		if _, err := admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
		if err := admin.Close(ctx); err != nil {
			t.Error(err)
		}
	})
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	return u.String()
}

type deployment struct {
	url string

	mu     sync.Mutex
	signAs oidctest.Claims
	stop   func() error
}

func deploy(t *testing.T) *deployment {
	t.Helper()
	d := &deployment{}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	d.url = "http://" + listener.Addr().String()

	idp := httptest.NewUnstartedServer(nil)
	issuer := "http://" + idp.Listener.Addr().String()
	provider, err := oidctest.New(oidctest.Options{
		Issuer: issuer, ClientID: "scenara", ClientSecret: "secret", RedirectURIs: []string{d.url + auth.CallbackPath},
		SignIn: func(*http.Request) oidctest.Claims {
			d.mu.Lock()
			defer d.mu.Unlock()
			return d.signAs
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	idp.Config.Handler = provider
	idp.Start()
	t.Cleanup(idp.Close)

	web := t.TempDir()
	if err := os.MkdirAll(filepath.Join(web, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{"index.html": "<!doctype html><title>SCENARA</title>", "assets/app-1a2b.js": "console.log(1)"} {
		if err := os.WriteFile(filepath.Join(web, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	env := map[string]string{
		EnvPublicURL: d.url, EnvDatabaseURL: testDatabase(t), EnvOIDCIssuer: issuer,
		EnvOIDCClientID: "scenara", EnvOIDCClientSecret: "secret", EnvWebDir: web,
		EnvLivePingInterval: "1s",
	}
	cfg, err := LoadConfig(func(k string) string { return env[k] }, os.ReadFile)
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- Run(ctx, cfg, slog.New(slog.DiscardHandler), listener) }()
	var once sync.Once
	var runErr error
	d.stop = func() error {
		once.Do(func() { cancel(); runErr = <-done })
		return runErr
	}
	t.Cleanup(func() {
		if err := d.stop(); err != nil {
			t.Errorf("server stopped with %v", err)
		}
	})

	deadline := time.Now().Add(10 * time.Second)
	for {
		resp, err := plainClient.Get(d.url + ReadyPath)
		if err == nil {
			_ = resp.Body.Close() // only the status matters
			if resp.StatusCode == http.StatusOK {
				return d
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("server not ready: %v", err)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// person is a browser signed in to the deployment.
type person struct {
	d      *deployment
	client *http.Client
}

func (d *deployment) signIn(t *testing.T, email, name string) *person {
	t.Helper()
	d.mu.Lock()
	d.signAs = oidctest.Claims{Subject: email, Email: email, EmailVerified: true, Name: name}
	d.mu.Unlock()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	// Follow every redirect: login, provider, callback, back to the app.
	client := &http.Client{Jar: jar, Timeout: 10 * time.Second, Transport: plainClient.Transport}
	resp, err := client.Get(d.url + auth.LoginPath + "?returnTo=/projects")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.Request.URL.Path != "/projects" || !strings.Contains(string(body), "<title>SCENARA") {
		t.Fatalf("sign-in ended at %s with %d", resp.Request.URL, resp.StatusCode)
	}
	return &person{d: d, client: client}
}

func (p *person) call(t *testing.T, method, path, contentType string, body []byte) (int, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, p.d.url+path, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", p.d.url) // as the browser does for the site's own requests
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := p.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }() // read below; nothing to do on error
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode, data
}

func (p *person) json(t *testing.T, method, path, body string, want int, out any) {
	t.Helper()
	status, data := p.call(t, method, path, "application/json", []byte(body))
	if status != want {
		t.Fatalf("%s %s: %d %s, want %d", method, path, status, data, want)
	}
	if out != nil {
		if err := json.Unmarshal(data, out); err != nil {
			t.Fatal(err)
		}
	}
}

func (p *person) watch(t *testing.T, documentID string) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	ws := "ws" + strings.TrimPrefix(p.d.url, "http") + "/api/v1/documents/" + documentID + "/live"
	conn, resp, err := websocket.Dial(ctx, ws, &websocket.DialOptions{
		HTTPClient: p.client, HTTPHeader: http.Header{"Origin": {p.d.url}},
	})
	if err != nil {
		t.Fatalf("watch: %v (%+v)", err, resp)
	}
	t.Cleanup(func() { _ = conn.CloseNow() }) // the server may have closed it already
	return conn
}

func TestSharedProjectEndToEnd(t *testing.T) {
	d := deploy(t)
	anonymous := &person{d: d, client: plainClient}
	if status, _ := anonymous.call(t, http.MethodGet, "/api/v1/projects", "", nil); status != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", status)
	}

	ana := d.signIn(t, "ana@example.com", "Ana")
	ben := d.signIn(t, "ben@example.com", "Ben")

	var me struct {
		User     *struct{ Email string } `json:"user"`
		Accounts bool                    `json:"accounts"`
		Live     bool                    `json:"live"`
	}
	ben.json(t, http.MethodGet, "/api/v1/me", "", http.StatusOK, &me)
	if me.User == nil || me.User.Email != "ben@example.com" || !me.Accounts || !me.Live {
		t.Errorf("me = %+v", me)
	}

	var project struct{ ID, Role string }
	ana.json(t, http.MethodPost, "/api/v1/projects", `{"title":"The Last Reel"}`, http.StatusCreated, &project)
	var doc struct{ ID string }
	ana.json(t, http.MethodPost, "/api/v1/projects/"+project.ID+"/documents", `{"title":"Draft 1"}`, http.StatusCreated, &doc)
	if status, _ := ben.call(t, http.MethodGet, "/api/v1/documents/"+doc.ID, "", nil); status != http.StatusNotFound {
		t.Errorf("before sharing, ben sees the document: %d", status)
	}

	ana.json(t, http.MethodPost, "/api/v1/projects/"+project.ID+"/members", `{"email":"Ben@Example.com","role":"viewer"}`, http.StatusOK, nil)
	var projects struct{ Projects []struct{ ID, Role string } }
	ben.json(t, http.MethodGet, "/api/v1/projects", "", http.StatusOK, &projects)
	if len(projects.Projects) != 1 || projects.Projects[0].Role != "viewer" {
		t.Fatalf("ben's projects = %+v", projects)
	}

	// Ben watches; Ana's edit reaches him through PostgreSQL's notifications.
	conn := ben.watch(t, doc.ID)
	var appended struct{ Seq int64 }
	deadline := time.Now().Add(5 * time.Second)
	for {
		status, data := ana.call(t, http.MethodPost, "/api/v1/documents/"+doc.ID+"/updates", "application/octet-stream", []byte{1, 2, 3})
		if status != http.StatusCreated {
			t.Fatalf("append: %d %s", status, data)
		}
		if err := json.Unmarshal(data, &appended); err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
		var m struct {
			Type      string
			LatestSeq int64
		}
		err := wsjson.Read(ctx, conn, &m)
		cancel()
		if err == nil {
			if m.Type != "updated" || m.LatestSeq != appended.Seq {
				t.Errorf("announcement %+v, want seq %d", m, appended.Seq)
			}
			break
		}
		// The listener may not have been listening yet; try again.
		if time.Now().After(deadline) {
			t.Fatalf("no announcement: %v", err)
		}
		conn = ben.watch(t, doc.ID)
	}

	if status, _ := ben.call(t, http.MethodPost, "/api/v1/documents/"+doc.ID+"/updates", "application/octet-stream", []byte{9}); status != http.StatusForbidden {
		t.Errorf("viewer appends: %d", status)
	}
	ana.json(t, http.MethodPost, "/api/v1/projects/"+project.ID+"/members", `{"email":"ben@example.com","role":"editor"}`, http.StatusOK, nil)
	if status, _ := ben.call(t, http.MethodPost, "/api/v1/documents/"+doc.ID+"/updates", "application/octet-stream", []byte{9}); status != http.StatusCreated {
		t.Errorf("editor appends: %d", status)
	}

	// Requests that change data from another site are refused, cookie or not.
	req, _ := http.NewRequestWithContext(t.Context(), http.MethodDelete, d.url+"/api/v1/projects/"+project.ID, nil)
	req.Header.Set("Origin", "https://evil.example")
	resp, err := ana.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Errorf("cross-site delete: %d", resp.StatusCode)
	}

	// Shutting down ends live connections instead of waiting for them.
	if err := d.stop(); err != nil {
		t.Fatalf("shutdown: %v", err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := conn.Read(ctx); err != nil {
			if status := websocket.CloseStatus(err); status != websocket.StatusServiceRestart {
				t.Errorf("live connection ended with %v, want a restart close", err)
			}
			break
		}
	}
}

func TestWebApp(t *testing.T) {
	d := deploy(t)
	for _, c := range []struct {
		path, wantCache string
		wantStatus      int
	}{
		{"/", "no-cache", http.StatusOK},
		{"/projects/123", "no-cache", http.StatusOK},
		{"/assets/app-1a2b.js", "public, max-age=31536000, immutable", http.StatusOK},
		{"/assets/missing.js", "", http.StatusNotFound},
	} {
		resp, err := plainClient.Get(d.url + c.path)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != c.wantStatus || resp.Header.Get("Cache-Control") != c.wantCache {
			t.Errorf("%s: %d, Cache-Control %q", c.path, resp.StatusCode, resp.Header.Get("Cache-Control"))
		}
		csp := resp.Header.Get("Content-Security-Policy")
		if !strings.Contains(csp, "script-src 'self'") || !strings.Contains(csp, "connect-src 'self' ws://") || !strings.Contains(csp, "img-src 'self' data: blob:") {
			t.Errorf("%s: CSP %q", c.path, csp)
		}
	}
}
