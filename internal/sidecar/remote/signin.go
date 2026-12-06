package remote

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Signing in follows OAuth 2.0 for Native Apps (RFC 8252); the server's
// side is in internal/auth/desktop.go. The sidecar listens on a loopback
// port for the browser to come back, then exchanges the one-time code,
// with its PKCE verifier, for a session token.

// Sign-in states reported to the webview.
const (
	signInIdle    = ""
	signInWaiting = "waiting"
	signInFailed  = "failed"
)

// signInStatus is how the last sign-in is going. Error is one of the
// server's sign-in reasons (internal/auth Error*), or "expired",
// "unreachable" or "unavailable" from this side.
type signInStatus struct {
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
}

// errNotScenara reports a server URL that does not answer as a SCENARA
// server with accounts.
var errNotScenara = errors.New("this address is not a SCENARA server with accounts")

// normalizeServer accepts an https URL, or http for a loopback address
// (a server on this computer), with no path, and returns scheme://host.
func normalizeServer(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.Trim(u.Path, "/") != "" {
		return "", errors.New("enter the server's address, such as https://scenara.example.com")
	}
	switch u.Scheme {
	case "https":
	case "http":
		if ip := net.ParseIP(u.Hostname()); u.Hostname() != "localhost" && (ip == nil || !ip.IsLoopback()) {
			return "", errors.New("the server must use https")
		}
	default:
		return "", errors.New("enter the server's address, such as https://scenara.example.com")
	}
	return strings.ToLower(u.Scheme + "://" + u.Host), nil
}

// checkServer confirms the server is SCENARA and has accounts.
func (s *Service) checkServer(ctx context.Context, server string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server+"/api/v1/me", nil)
	if err != nil {
		return err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("reach %s: %w", server, err)
	}
	defer func() { _ = resp.Body.Close() }() // read below; nothing to do on error
	var me struct {
		Accounts *bool `json:"accounts"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 64<<10)).Decode(&me) != nil || me.Accounts == nil || !*me.Accounts {
		return errNotScenara
	}
	return nil
}

// startSignIn begins signing in to server, replacing any sign-in under way,
// and returns the URL the person opens to sign in. The browser is opened
// for them; the URL is returned too in case it cannot be.
func (s *Service) startSignIn(ctx context.Context, server string) (string, error) {
	if err := s.checkServer(ctx, server); err != nil {
		return "", err
	}
	verifier := rand.Text() + rand.Text() // 256 bits; PKCE allows 43 to 128 characters
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])
	state := rand.Text()

	listener, err := new(net.ListenConfig).Listen(ctx, "tcp", "127.0.0.1:0")
	if err != nil {
		return "", fmt.Errorf("listen for the sign-in: %w", err)
	}
	redirect := "http://" + listener.Addr().String() + "/callback"
	authorize := server + "/auth/login?" + url.Values{
		"client": {"desktop"}, "redirect_uri": {redirect}, "state": {state},
		"code_challenge": {challenge}, "code_challenge_method": {"S256"},
	}.Encode()

	signInCtx, cancel := context.WithTimeout(context.Background(), s.cfg.SignInTimeout)
	s.mu.Lock()
	if s.cancelSignIn != nil {
		s.cancelSignIn()
	}
	s.signInSeq++
	seq := s.signInSeq
	s.cancelSignIn = cancel
	s.signIn = signInStatus{Status: signInWaiting}
	s.mu.Unlock()

	done := make(chan struct{})
	callback := &http.Server{
		ReadHeaderTimeout: 5 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/callback" {
				http.NotFound(w, r)
				return
			}
			q := r.URL.Query()
			if subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(state)) != 1 {
				http.Error(w, "This sign-in link is not the one SCENARA is waiting for.", http.StatusBadRequest)
				return
			}
			outcome, account := s.finishSignIn(signInCtx, server, q.Get("code"), q.Get("error"), verifier)
			outcome = s.finish(seq, cancel, outcome, account)
			writeResultPage(w, outcome)
			select {
			case <-done:
			default:
				close(done)
			}
		}),
	}
	go func() { _ = callback.Serve(listener) }() // ends when closed below
	go func() {
		select {
		case <-done:
		case <-signInCtx.Done():
			s.finish(seq, cancel, signInStatus{Status: signInFailed, Error: "expired"}, nil)
		}
		// Let the result page finish sending before closing.
		shutdownCtx, stop := context.WithTimeout(context.Background(), 2*time.Second)
		defer stop()
		_ = callback.Shutdown(shutdownCtx) // the sign-in is over either way
	}()

	if err := s.cfg.OpenBrowser(authorize); err != nil {
		s.logger.Warn("open the browser for signing in", "error", err)
	}
	return authorize, nil
}

// finish records the outcome of sign-in seq, and saves its account if it
// succeeded, unless a newer sign-in replaced it or it was cancelled. Both
// change under s.mu, so nobody sees the account saved while the sign-in
// still reads as waiting, and a sign-in that no longer counts saves
// nothing. It returns the outcome as recorded.
func (s *Service) finish(seq int, cancel context.CancelFunc, outcome signInStatus, account *Account) signInStatus {
	defer cancel()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.signInSeq != seq || s.signIn.Status != signInWaiting {
		return signInStatus{Status: signInFailed, Error: "cancelled"}
	}
	if account != nil {
		if err := s.store.setAccount(account); err != nil {
			s.logger.Error("save the account", "error", err)
			outcome = signInStatus{Status: signInFailed, Error: "unavailable"}
		} else {
			s.logger.Info("signed in to a server", "server", account.Server)
		}
	}
	s.signIn = outcome
	s.cancelSignIn = nil
	return outcome
}

// finishSignIn exchanges the code for a session. On success it returns the
// account to save; finish saves it.
func (s *Service) finishSignIn(ctx context.Context, server, code, failure, verifier string) (signInStatus, *Account) {
	if failure != "" || code == "" {
		if failure == "" || len(failure) > 32 {
			failure = "unavailable"
		}
		return signInStatus{Status: signInFailed, Error: failure}, nil
	}
	body, err := json.Marshal(map[string]string{"code": code, "codeVerifier": verifier})
	if err != nil {
		return signInStatus{Status: signInFailed, Error: "unavailable"}, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, server+"/auth/token", bytes.NewReader(body))
	if err != nil {
		return signInStatus{Status: signInFailed, Error: "unavailable"}, nil
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		s.logger.Warn("finish signing in", "error", err)
		return signInStatus{Status: signInFailed, Error: "unreachable"}, nil
	}
	defer func() { _ = resp.Body.Close() }() // read below; nothing to do on error
	var token struct {
		Token     string    `json:"token"`
		ExpiresAt time.Time `json:"expiresAt"`
		User      User      `json:"user"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 64<<10)).Decode(&token) != nil || token.Token == "" {
		s.logger.Warn("finish signing in", "status", resp.StatusCode)
		return signInStatus{Status: signInFailed, Error: "unavailable"}, nil
	}
	return signInStatus{Status: signInIdle}, &Account{Server: server, Token: token.Token, ExpiresAt: token.ExpiresAt, User: token.User}
}

// cancelSignInNow stops a sign-in under way.
func (s *Service) cancelSignInNow() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancelSignIn != nil {
		s.cancelSignIn()
		s.cancelSignIn = nil
	}
	s.signInSeq++ // a callback still arriving no longer counts
	s.signIn = signInStatus{}
}

var resultPage = template.Must(template.New("result").Parse(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · SCENARA</title>
<style>
:root{color-scheme:light dark;--bg:#f6f6f4;--card:#fff;--fg:#1d1f24;--muted:#5f636c;--border:#e3e3df}
@media (prefers-color-scheme:dark){:root{--bg:#16171a;--card:#1e2024;--fg:#ececea;--muted:#a3a6ad;--border:#2c2e33}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:24rem;padding:2rem;background:var(--card);border:1px solid var(--border);border-radius:14px;text-align:center}
h1{font-size:18px;margin:0 0 .5rem}p{margin:0;color:var(--muted)}
</style></head>
<body><main><h1>{{.Title}}</h1><p>{{.Body}}</p></main></body></html>
`))

func writeResultPage(w http.ResponseWriter, outcome signInStatus) {
	data := struct{ Title, Body string }{"You’re signed in", "Return to the SCENARA app. You can close this tab."}
	if outcome.Status == signInFailed {
		data = struct{ Title, Body string }{"Couldn’t sign you in", "Return to the SCENARA app to see why and try again."}
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
	_ = resultPage.Execute(w, data) // a failed write to the browser has no one to report to
}
