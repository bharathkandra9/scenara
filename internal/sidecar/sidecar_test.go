package sidecar

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/httpapi"
	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/spec"
)

const testOrigin = "tauri://localhost"

// testDataDir is an absolute path for config tests that never open it.
var testDataDir = filepath.Join(os.TempDir(), "scenara-config-test")

// env returns a getenv over values, with a data directory unless values
// sets one (to "" to test that it is required).
func env(values map[string]string) func(string) string {
	return func(name string) string {
		if v, ok := values[name]; ok {
			return v
		}
		if name == EnvDataDir {
			return testDataDir
		}
		return ""
	}
}

func TestLoadConfigDefaults(t *testing.T) {
	cfg, err := LoadConfig(env(map[string]string{EnvAllowedOrigins: " Tauri://LocalHost , http://tauri.localhost "}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ListenAddr != "127.0.0.1:0" || !cfg.ExitOnStdinClose || cfg.MaxBodyBytes <= 0 || cfg.LogLevel != slog.LevelInfo {
		t.Errorf("defaults = %+v", cfg)
	}
	if want := []string{"tauri://localhost", "http://tauri.localhost"}; strings.Join(cfg.AllowedOrigins, " ") != strings.Join(want, " ") {
		t.Errorf("origins = %q, want %q", cfg.AllowedOrigins, want)
	}
}

func TestLoadConfigRejects(t *testing.T) {
	origins := map[string]string{EnvAllowedOrigins: testOrigin}
	with := func(name, value string) map[string]string {
		m := map[string]string{EnvAllowedOrigins: testOrigin, name: value}
		return m
	}
	tests := map[string]map[string]string{
		"no origins":           {},
		"wildcard origin":      {EnvAllowedOrigins: "*"},
		"origin with path":     {EnvAllowedOrigins: "http://localhost:1420/app"},
		"public listen addr":   with(EnvListenAddr, "0.0.0.0:0"),
		"host name listen":     with(EnvListenAddr, "localhost:0"),
		"no port":              with(EnvListenAddr, "127.0.0.1"),
		"bad body limit":       with(EnvMaxBodyBytes, "lots"),
		"zero body limit":      with(EnvMaxBodyBytes, "0"),
		"bad duration":         with(EnvReadTimeout, "30"),
		"negative duration":    with(EnvShutdownTimeout, "-1s"),
		"bad bool":             with(EnvExitOnStdinClose, "sometimes"),
		"bad log level":        with(EnvLogLevel, "loud"),
		"ipv6 non-loopback":    with(EnvListenAddr, "[::]:0"),
		"origins still needed": with(EnvAllowedOrigins, ""),
		"no data dir":          with(EnvDataDir, ""),
		"relative data dir":    with(EnvDataDir, "data"),
		"bad busy timeout":     with(EnvDBBusyTimeout, "0s"),
	}
	for name, values := range tests {
		if _, err := LoadConfig(env(values)); !errors.Is(err, ErrInvalidConfig) {
			t.Errorf("%s: err = %v, want ErrInvalidConfig", name, err)
		}
	}
	if _, err := LoadConfig(env(with(EnvListenAddr, "[::1]:0"))); err != nil {
		t.Errorf("IPv6 loopback refused: %v", err)
	}
	if _, err := LoadConfig(env(origins)); err != nil {
		t.Errorf("minimal config refused: %v", err)
	}
}

func TestGuard(t *testing.T) {
	const token = "s3cret-token-value"
	store, err := openStore(t.Context(), Config{DataDir: t.TempDir(), DBBusyTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Error(err)
		}
	})
	h, err := httpapi.New(httpapi.Options{
		Logger:       slog.New(slog.DiscardHandler),
		MaxBodyBytes: 1 << 20,
		Workspace:    workspace.NewService(store, workspace.Options{FormatVersions: spec.ScreenplayFormatVersions(), Now: time.Now}),
		Guard:        guard(token, []string{testOrigin}, slog.New(slog.DiscardHandler)),
	})
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name, method, host, origin, auth, preflight string
		status                                      int
		allowOrigin                                 bool
	}{
		{"valid, no origin", "GET", "127.0.0.1:5000", "", "Bearer " + token, "", 200, false},
		{"valid, allowed origin", "GET", "127.0.0.1:5000", testOrigin, "Bearer " + token, "", 200, true},
		{"scheme is case-insensitive", "GET", "127.0.0.1:5000", "", "bearer " + token, "", 200, false},
		{"localhost host", "GET", "localhost:5000", "", "Bearer " + token, "", 200, false},
		{"IPv6 loopback host", "GET", "[::1]:5000", "", "Bearer " + token, "", 200, false},
		{"no token", "GET", "127.0.0.1:5000", testOrigin, "", "", 401, true},
		{"wrong token", "GET", "127.0.0.1:5000", "", "Bearer nope", "", 401, false},
		{"token prefix only", "GET", "127.0.0.1:5000", "", "Bearer " + token[:5], "", 401, false},
		{"basic auth", "GET", "127.0.0.1:5000", "", "Basic " + token, "", 401, false},
		{"other origin", "GET", "127.0.0.1:5000", "https://evil.example", "Bearer " + token, "", 403, false},
		{"null origin", "GET", "127.0.0.1:5000", "null", "Bearer " + token, "", 403, false},
		{"rebinding host", "GET", "evil.example:5000", testOrigin, "Bearer " + token, "", 403, false},
		{"preflight, allowed origin", "OPTIONS", "127.0.0.1:5000", testOrigin, "", "POST", 204, true},
		{"preflight, other origin", "OPTIONS", "127.0.0.1:5000", "https://evil.example", "", "POST", 403, false},
		{"OPTIONS without preflight header", "OPTIONS", "127.0.0.1:5000", testOrigin, "", "", 401, true},
		{"token in the query of a plain request", "GET", "127.0.0.1:5000", "", "", "", 401, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, "/api/v1/health?access_token="+token, nil)
			req.Host = tt.host
			if tt.origin != "" {
				req.Header.Set("Origin", tt.origin)
			}
			if tt.auth != "" {
				req.Header.Set("Authorization", tt.auth)
			}
			if tt.preflight != "" {
				req.Header.Set("Access-Control-Request-Method", tt.preflight)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != tt.status {
				t.Errorf("status %d, want %d: %s", rec.Code, tt.status, rec.Body)
			}
			got := rec.Header().Get("Access-Control-Allow-Origin")
			if want := map[bool]string{true: tt.origin, false: ""}[tt.allowOrigin]; got != want {
				t.Errorf("Access-Control-Allow-Origin = %q, want %q", got, want)
			}
			if strings.Contains(rec.Body.String(), token) {
				t.Error("response leaks the token")
			}
		})
	}
}

func TestGuardTakesTheWebSocketTokenFromTheQuery(t *testing.T) {
	const token = "s3cret-token-value"
	var seenQuery string
	h := guard(token, []string{testOrigin}, slog.New(slog.DiscardHandler))(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenQuery = r.URL.RawQuery
	}))
	for query, want := range map[string]int{"access_token=" + token + "&after=3": 200, "access_token=nope": 401, "": 401} {
		req := httptest.NewRequest(http.MethodGet, "/sync/v1/remote/api/v1/documents/d/live?"+query, nil)
		req.Host = "127.0.0.1:5000"
		req.Header.Set("Origin", testOrigin)
		req.Header.Set("Upgrade", "websocket")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Errorf("%q: status %d, want %d", query, rec.Code, want)
		}
	}
	if seenQuery != "after=3" {
		t.Errorf("the token went further: %q", seenQuery)
	}
}

// startSidecar runs the sidecar on a free loopback port and returns its
// handshake, the shell's end of stdin, and a channel with Run's result.
func startSidecar(t *testing.T, ctx context.Context, logs io.Writer) (Handshake, *io.PipeWriter, <-chan error) {
	t.Helper()
	cfg, err := LoadConfig(env(map[string]string{EnvAllowedOrigins: testOrigin, EnvDataDir: t.TempDir()}))
	if err != nil {
		t.Fatal(err)
	}
	stdinReader, stdinWriter := io.Pipe()
	stdoutReader, stdoutWriter := io.Pipe()
	done := make(chan error, 1)
	logger := slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	go func() { done <- Run(ctx, cfg, logger, stdoutWriter, stdinReader) }()

	line, err := bufio.NewReader(stdoutReader).ReadBytes('\n')
	if err != nil {
		t.Fatalf("read handshake: %v", err)
	}
	var h Handshake
	if err := json.Unmarshal(line, &h); err != nil {
		t.Fatalf("decode handshake %q: %v", line, err)
	}
	if h.Protocol != HandshakeProtocol || !strings.HasPrefix(h.URL, "http://127.0.0.1:") || len(h.Token) < 20 {
		t.Fatalf("handshake = %+v", h)
	}
	return h, stdinWriter, done
}

func get(t *testing.T, url, token string) int {
	t.Helper()
	return getPath(t, url+"/api/v1/health", token)
}

func getPath(t *testing.T, target, token string) int {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, target, nil)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	// No keep-alives: net/http's Shutdown waits up to 5s for a connection the
	// client dialled but never used, which would only slow the test down.
	resp, err := (&http.Client{Transport: &http.Transport{DisableKeepAlives: true}}).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if err := resp.Body.Close(); err != nil {
		t.Error(err)
	}
	return resp.StatusCode
}

func waitFor(t *testing.T, done <-chan error) error {
	t.Helper()
	select {
	case err := <-done:
		return err
	case <-time.After(10 * time.Second):
		t.Fatal("sidecar did not stop")
		return nil
	}
}

func TestRunServesUntilStdinCloses(t *testing.T) {
	logs := &syncWriter{}
	h, stdin, done := startSidecar(t, t.Context(), logs)
	if status := get(t, h.URL, h.Token); status != http.StatusOK {
		t.Errorf("with token: status %d", status)
	}
	if status := get(t, h.URL, ""); status != http.StatusUnauthorized {
		t.Errorf("without token: status %d", status)
	}
	// The sync endpoints sit behind the same guard.
	if status := getPath(t, h.URL+"/sync/v1/account", h.Token); status != http.StatusOK {
		t.Errorf("sync with token: status %d", status)
	}
	if status := getPath(t, h.URL+"/sync/v1/account", ""); status != http.StatusUnauthorized {
		t.Errorf("sync without token: status %d", status)
	}
	if err := stdin.Close(); err != nil {
		t.Fatal(err)
	}
	if err := waitFor(t, done); err != nil {
		t.Errorf("Run = %v", err)
	}
	if strings.Contains(logs.String(), h.Token) {
		t.Error("the token appears in the logs")
	}
}

func TestRunStopsWhenContextIsCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	_, stdin, done := startSidecar(t, ctx, io.Discard)
	t.Cleanup(func() {
		if err := stdin.Close(); err != nil {
			t.Error(err)
		}
	})
	cancel()
	if err := waitFor(t, done); err != nil {
		t.Errorf("Run = %v", err)
	}
}

func TestRunFailsOnBadListenAddress(t *testing.T) {
	cfg, err := LoadConfig(env(map[string]string{EnvAllowedOrigins: testOrigin, EnvDataDir: t.TempDir()}))
	if err != nil {
		t.Fatal(err)
	}
	cfg.ListenAddr = "127.0.0.1:99999"
	if err := Run(t.Context(), cfg, slog.New(slog.DiscardHandler), io.Discard, nil); err == nil {
		t.Error("Run succeeded on an invalid port")
	}
}

// syncWriter collects log output written from several goroutines.
type syncWriter struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (s *syncWriter) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.buf.Write(p)
}

func (s *syncWriter) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.buf.String()
}

func TestDataIsOwnerOnly(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows has no Unix permission bits")
	}
	dir := filepath.Join(t.TempDir(), "data")
	if err := os.Mkdir(dir, 0o755); err != nil { // as if made earlier by something else
		t.Fatal(err)
	}
	store, err := openStore(t.Context(), Config{DataDir: dir, DBBusyTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	for path, want := range map[string]os.FileMode{dir: 0o700, filepath.Join(dir, DatabaseFile): 0o600} {
		if info, err := os.Stat(path); err != nil || info.Mode().Perm() != want {
			t.Errorf("%s: %v, %v; want %v", path, info.Mode().Perm(), err, want)
		}
	}
}
