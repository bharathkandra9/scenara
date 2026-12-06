package remote

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/bharathkandra9/scenara/internal/httpapi"
)

// Error codes this service adds to the shared API's (api/desktop-sync.yaml).
const (
	codeServerUnreachable = "server_unreachable"
	codeNotAServer        = "not_a_server"
)

// Prefix is where the service's endpoints are served, beside the shared
// API. They are the desktop's own (api/openapi.yaml, tag "Desktop sync").
const Prefix = "/sync/v1/"

// Config configures the service.
type Config struct {
	// DataDir is where the account and links are kept.
	DataDir string
	// DefaultServer is offered when signing in for the first time. Optional.
	DefaultServer string
	// SignInTimeout is how long a sign-in in the browser may take.
	SignInTimeout time.Duration
	// RequestTimeout bounds calls to the server, except live connections.
	RequestTimeout time.Duration
	// OpenBrowser opens a URL in the system browser. Defaults to the
	// operating system's own opener.
	OpenBrowser func(string) error
}

// Service is the sidecar's connection to a SCENARA server.
type Service struct {
	cfg    Config
	logger *slog.Logger
	store  *store
	client *http.Client
	proxy  *httputil.ReverseProxy

	mu           sync.Mutex
	signIn       signInStatus
	signInSeq    int
	cancelSignIn func()
}

// New opens the service's state in cfg.DataDir.
func New(cfg Config, logger *slog.Logger) (*Service, error) {
	if cfg.SignInTimeout <= 0 || cfg.RequestTimeout <= 0 {
		return nil, errors.New("remote: SignInTimeout and RequestTimeout must be positive")
	}
	if cfg.OpenBrowser == nil {
		cfg.OpenBrowser = openBrowser
	}
	st, err := openStore(cfg.DataDir)
	if err != nil {
		return nil, err
	}
	transport := &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: cfg.RequestTimeout,
		IdleConnTimeout:       90 * time.Second,
		MaxIdleConnsPerHost:   8,
		ForceAttemptHTTP2:     true,
	}
	s := &Service{
		cfg: cfg, logger: logger, store: st,
		client: &http.Client{
			Transport: transport, Timeout: cfg.RequestTimeout,
			// Never follow a redirect: Go would resend the session token and
			// sign-in secrets to it, even from https down to http on the
			// same host. The server answers these endpoints directly.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
	s.proxy = &httputil.ReverseProxy{
		Transport: transport,
		Rewrite:   s.rewrite,
		ModifyResponse: func(resp *http.Response) error {
			resp.Header.Del("Set-Cookie") // the webview must not collect the server's cookies
			// The sidecar's own guard decides what the webview may read;
			// the server's cross-origin headers do not apply here.
			for name := range resp.Header {
				if strings.HasPrefix(name, "Access-Control-") {
					resp.Header.Del(name)
				}
			}
			if resp.StatusCode == http.StatusUnauthorized {
				s.sessionEnded()
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			s.logger.WarnContext(r.Context(), "reach the server", "error", err)
			httpapi.WriteError(w, r, s.logger, http.StatusBadGateway, codeServerUnreachable, "the server cannot be reached")
		},
	}
	return s, nil
}

// Close stops a sign-in under way.
func (s *Service) Close() { s.cancelSignInNow() }

type accountView struct {
	Server    string    `json:"server"`
	User      User      `json:"user"`
	ExpiresAt time.Time `json:"expiresAt"`
	// SignedIn is false once the session has ended; the account is kept
	// so signing in again keeps the links.
	SignedIn bool `json:"signedIn"`
}

type accountResponse struct {
	Account       *accountView `json:"account"`
	DefaultServer string       `json:"defaultServer"`
	SignIn        signInStatus `json:"signIn"`
}

// Handler serves the endpoints under Prefix. The caller puts the
// sidecar's guard in front of it.
func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+Prefix+"account", s.getAccount)
	mux.HandleFunc("POST "+Prefix+"account/sign-in", s.postSignIn)
	mux.HandleFunc("DELETE "+Prefix+"account/sign-in", func(w http.ResponseWriter, r *http.Request) {
		s.cancelSignInNow()
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST "+Prefix+"account/sign-out", s.signOut)
	mux.HandleFunc("GET "+Prefix+"links", func(w http.ResponseWriter, r *http.Request) {
		s.writeJSON(w, r, http.StatusOK, s.store.links())
	})
	mux.HandleFunc("PUT "+Prefix+"links/{kind}/{id}", s.putLink)
	mux.HandleFunc("DELETE "+Prefix+"links/{kind}/{id}", s.deleteLink)
	mux.Handle(Prefix+"remote/api/v1/", http.HandlerFunc(s.forward))
	return mux
}

func (s *Service) getAccount(w http.ResponseWriter, r *http.Request) {
	resp := accountResponse{DefaultServer: s.cfg.DefaultServer}
	// Read under s.mu, as finish writes both: the account and the sign-in
	// status always match.
	s.mu.Lock()
	a := s.store.account()
	resp.SignIn = s.signIn
	s.mu.Unlock()
	if a != nil {
		resp.Account = &accountView{Server: a.Server, User: a.User, ExpiresAt: a.ExpiresAt, SignedIn: a.Token != "" && a.ExpiresAt.After(time.Now())}
	}
	s.writeJSON(w, r, http.StatusOK, resp)
}

func (s *Service) postSignIn(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Server string `json:"server"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
		httpapi.WriteError(w, r, s.logger, http.StatusBadRequest, "invalid_request", "the body must be JSON with a server")
		return
	}
	server, err := normalizeServer(req.Server)
	if err != nil {
		httpapi.WriteError(w, r, s.logger, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	authorize, err := s.startSignIn(r.Context(), server)
	switch {
	case errors.Is(err, errNotScenara):
		httpapi.WriteError(w, r, s.logger, http.StatusBadRequest, codeNotAServer, err.Error())
		return
	case err != nil:
		s.logger.WarnContext(r.Context(), "start signing in", "error", err)
		httpapi.WriteError(w, r, s.logger, http.StatusBadGateway, codeServerUnreachable, "the server cannot be reached")
		return
	}
	s.writeJSON(w, r, http.StatusAccepted, map[string]string{"authorizeUrl": authorize})
}

// signOut ends the session at the server, if it can, and forgets the token.
// The account and its links are kept, so signing in again resumes syncing.
func (s *Service) signOut(w http.ResponseWriter, r *http.Request) {
	a := s.store.account()
	if a == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if a.Token != "" {
		req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, a.Server+"/auth/logout", nil)
		if err == nil {
			req.Header.Set("Authorization", "Bearer "+a.Token)
			if resp, err := s.client.Do(req); err != nil {
				s.logger.WarnContext(r.Context(), "sign out at the server", "error", err) // the token is forgotten anyway
			} else {
				_ = resp.Body.Close() // status only
			}
		}
	}
	a.Token = ""
	if err := s.store.setAccount(a); err != nil {
		s.logger.ErrorContext(r.Context(), "save the account", "error", err)
		httpapi.WriteError(w, r, s.logger, http.StatusInternalServerError, "internal_error", "internal error")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// sessionEnded forgets a token the server no longer accepts.
func (s *Service) sessionEnded() {
	if a := s.store.account(); a != nil && a.Token != "" {
		a.Token = ""
		if err := s.store.setAccount(a); err != nil {
			s.logger.Error("save the account", "error", err)
		}
		s.logger.Info("the server ended the session")
	}
}

func (s *Service) putLink(w http.ResponseWriter, r *http.Request) {
	kind, id := r.PathValue("kind"), r.PathValue("id")
	var req struct {
		RemoteID string `json:"remoteId"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil || !validID(req.RemoteID) || !validID(id) || (kind != "projects" && kind != "documents") {
		httpapi.WriteError(w, r, s.logger, http.StatusBadRequest, "invalid_request", "a link needs projects or documents, a local id and a remoteId")
		return
	}
	s.changeLinks(w, r, func(l *Links) { l.byKind(kind)[id] = req.RemoteID })
}

func (s *Service) deleteLink(w http.ResponseWriter, r *http.Request) {
	kind, id := r.PathValue("kind"), r.PathValue("id")
	if kind != "projects" && kind != "documents" {
		httpapi.WriteError(w, r, s.logger, http.StatusNotFound, "not_found", "no such link kind")
		return
	}
	s.changeLinks(w, r, func(l *Links) { delete(l.byKind(kind), id) })
}

func (s *Service) changeLinks(w http.ResponseWriter, r *http.Request, change func(*Links)) {
	err := s.store.updateLinks(change)
	switch {
	case errors.Is(err, errSignedOut):
		httpapi.WriteError(w, r, s.logger, http.StatusConflict, "conflict", "not signed in to a server")
	case err != nil:
		s.logger.ErrorContext(r.Context(), "save links", "error", err)
		httpapi.WriteError(w, r, s.logger, http.StatusInternalServerError, "internal_error", "internal error")
	default:
		s.writeJSON(w, r, http.StatusOK, s.store.links())
	}
}

func (l *Links) byKind(kind string) map[string]string {
	if kind == "projects" {
		return l.Projects
	}
	return l.Documents
}

// validID accepts the IDs both backends issue (UUIDs), with some slack.
func validID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for _, r := range id {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-') {
			return false
		}
	}
	return true
}

// forward proxies an API request to the server with the session token.
func (s *Service) forward(w http.ResponseWriter, r *http.Request) {
	a := s.store.account()
	if a == nil || a.Token == "" {
		httpapi.WriteError(w, r, s.logger, http.StatusUnauthorized, httpapi.CodeUnauthorized, "not signed in to a server")
		return
	}
	if strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		// A live connection outlasts the sidecar's request timeouts.
		rc := http.NewResponseController(w)
		_ = rc.SetReadDeadline(time.Time{})  // not every writer supports deadlines;
		_ = rc.SetWriteDeadline(time.Time{}) // the connection then keeps the server's
	}
	s.proxy.ServeHTTP(w, r.WithContext(withAccount(r.Context(), a)))
}

// rewrite sends a proxied request to the account's server. Only the
// session token goes with it: the sidecar's own token, cookies and the
// webview's origin stay behind.
func (s *Service) rewrite(pr *httputil.ProxyRequest) {
	a := accountFrom(pr.In.Context())
	target, _ := url.Parse(a.Server) // normalized when the account was saved
	pr.SetURL(target)
	pr.Out.URL.Path = strings.TrimPrefix(pr.In.URL.Path, strings.TrimSuffix(Prefix, "/")+"/remote")
	pr.Out.URL.RawPath = ""
	q := pr.Out.URL.Query()
	q.Del("access_token")
	pr.Out.URL.RawQuery = q.Encode()
	pr.Out.Host = target.Host
	for _, h := range []string{"Authorization", "Cookie", "Origin", "Referer"} {
		pr.Out.Header.Del(h)
	}
	pr.Out.Header.Set("Authorization", "Bearer "+a.Token)
}

func (s *Service) writeJSON(w http.ResponseWriter, r *http.Request, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		s.logger.DebugContext(r.Context(), "write response", "error", err)
	}
}

// openBrowser opens url with the operating system's opener.
func openBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }() // reap the opener; its exit status says nothing useful
	return nil
}

type accountKey struct{}

func withAccount(ctx context.Context, a *Account) context.Context {
	return context.WithValue(ctx, accountKey{}, a)
}

func accountFrom(ctx context.Context) *Account {
	a, _ := ctx.Value(accountKey{}).(*Account)
	return a
}
