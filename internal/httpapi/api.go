// Package httpapi is SCENARA's HTTP delivery layer: version 1 of the API
// described by api/openapi.yaml.
//
// The same handler serves the desktop sidecar and the hosted service. What
// differs between them, such as how callers authenticate, is supplied by
// the platform adapter through Options.Guard.
package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/bharathkandra9/scenara/internal/live"
	"github.com/bharathkandra9/scenara/internal/screenplay"
	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/spec"
)

// Options configures the API handler.
type Options struct {
	// Logger receives one line per request and every failure. Required.
	Logger *slog.Logger
	// MaxBodyBytes caps request bodies. Required, at least 1.
	MaxBodyBytes int64
	// MaxAnonymousBodyBytes caps bodies on the routes anyone may call
	// (AllowsAnonymous) more tightly. Optional: zero means MaxBodyBytes.
	MaxAnonymousBodyBytes int64
	// Workspace serves projects, documents and document sync. Required.
	Workspace *workspace.Service
	// Guard wraps the routes with the platform's access checks, inside
	// request IDs, logging and panic recovery. It must put the caller's
	// actor in the context (workspace.WithActor). Optional.
	Guard func(http.Handler) http.Handler
	// Identity reports the signed-in user, for GET /me. Optional: nil on
	// deployments without accounts.
	Identity func(context.Context) (Identity, bool)
	// SignIn describes how people sign in, for GET /me, so the sign-in page
	// can present it. Optional: nil on the desktop.
	SignIn *SignIn
	// Live enables GET /documents/{id}/live. Optional.
	Live *LiveOptions
}

// LiveOptions configures live document announcements.
type LiveOptions struct {
	// Hub delivers announcements of new updates. Required.
	Hub *live.Hub
	// PingInterval is how often an idle connection is pinged, and its
	// access to the document checked again. Required.
	PingInterval time.Duration
	// MaxDuration is how long a connection may stay open before the client
	// must reconnect, which checks its sign-in again. Required.
	MaxDuration time.Duration
	// StillSignedIn reports whether the request's sign-in is still valid.
	// It is checked with access on every ping, so signing out or a session
	// expiring ends the connection. Optional: nil where nobody signs in.
	StillSignedIn func(*http.Request) bool
}

type liveConfig struct {
	hub           *live.Hub
	pingInterval  time.Duration
	maxDuration   time.Duration
	stillSignedIn func(*http.Request) bool
}

// ErrInvalidOptions reports Options that New cannot build a handler from.
var ErrInvalidOptions = errors.New("httpapi: invalid options")

type api struct {
	logger    *slog.Logger
	workspace *workspace.Service
	identity  func(context.Context) (Identity, bool)
	signIn    *SignIn
	live      *liveConfig // nil when live announcements are off
	// rules holds every published format version, loaded once at start-up.
	rules map[int]*screenplay.Rules
}

type route struct {
	method  string
	pattern string // a net/http pattern path; the same syntax as OpenAPI paths
	handle  func(*api, http.ResponseWriter, *http.Request) error
}

// routes is the single list of endpoints. contract_test.go checks it
// against api/openapi.yaml, so the two cannot drift apart.
var routes = []route{
	{http.MethodGet, "/api/v1/health", (*api).health},
	{http.MethodGet, "/api/v1/me", (*api).me},
	{http.MethodGet, "/api/v1/format-specs/screenplay/{version}", (*api).formatSpec},
	{http.MethodPost, "/api/v1/screenplay/paginate", (*api).paginate},
	{http.MethodPost, "/api/v1/screenplay/statistics", (*api).statistics},
	{http.MethodPost, "/api/v1/screenplay/scenes", (*api).scenes},
	{http.MethodPost, "/api/v1/interchange/fountain/import", (*api).importFountain},
	{http.MethodPost, "/api/v1/interchange/fountain/export", (*api).exportFountain},
	{http.MethodPost, "/api/v1/interchange/fdx/import", (*api).importFDX},
	{http.MethodPost, "/api/v1/interchange/fdx/export", (*api).exportFDX},

	{http.MethodGet, "/api/v1/projects", (*api).listProjects},
	{http.MethodPost, "/api/v1/projects", (*api).createProject},
	{http.MethodGet, "/api/v1/projects/{projectId}", (*api).getProject},
	{http.MethodPatch, "/api/v1/projects/{projectId}", (*api).renameProject},
	{http.MethodDelete, "/api/v1/projects/{projectId}", (*api).deleteProject},
	{http.MethodGet, "/api/v1/projects/{projectId}/members", (*api).listMembers},
	{http.MethodPost, "/api/v1/projects/{projectId}/members", (*api).setMember},
	{http.MethodDelete, "/api/v1/projects/{projectId}/members/{userId}", (*api).removeMember},
	{http.MethodGet, "/api/v1/projects/{projectId}/documents", (*api).listDocuments},
	{http.MethodPost, "/api/v1/projects/{projectId}/documents", (*api).createDocument},
	{http.MethodGet, "/api/v1/projects/{projectId}/images", (*api).listImages},
	{http.MethodPost, "/api/v1/projects/{projectId}/images", (*api).putImage},
	{http.MethodGet, "/api/v1/projects/{projectId}/images/{hash}", (*api).getImage},
	{http.MethodGet, "/api/v1/documents/{documentId}", (*api).getDocument},
	{http.MethodPatch, "/api/v1/documents/{documentId}", (*api).renameDocument},
	{http.MethodDelete, "/api/v1/documents/{documentId}", (*api).deleteDocument},
	{http.MethodGet, "/api/v1/documents/{documentId}/updates", (*api).syncState},
	{http.MethodGet, "/api/v1/documents/{documentId}/live", (*api).watchDocument},
	{http.MethodPost, "/api/v1/documents/{documentId}/updates", (*api).appendUpdate},
	{http.MethodPut, "/api/v1/documents/{documentId}/snapshot", (*api).compact},
	{http.MethodGet, "/api/v1/documents/{documentId}/projection", (*api).getProjection},
	{http.MethodPut, "/api/v1/documents/{documentId}/projection", (*api).putProjection},
}

// New returns the API handler.
func New(opts Options) (http.Handler, error) {
	if opts.Logger == nil {
		return nil, fmt.Errorf("%w: Logger is required", ErrInvalidOptions)
	}
	if opts.Workspace == nil {
		return nil, fmt.Errorf("%w: Workspace is required", ErrInvalidOptions)
	}
	if opts.MaxBodyBytes < 1 {
		return nil, fmt.Errorf("%w: MaxBodyBytes must be at least 1", ErrInvalidOptions)
	}
	rules, err := loadAllRules()
	if err != nil {
		return nil, err
	}
	a := &api{logger: opts.Logger, workspace: opts.Workspace, identity: opts.Identity, signIn: opts.SignIn, rules: rules}
	if l := opts.Live; l != nil {
		if l.Hub == nil || l.PingInterval <= 0 || l.MaxDuration <= 0 {
			return nil, fmt.Errorf("%w: Live needs a Hub, a PingInterval and a MaxDuration", ErrInvalidOptions)
		}
		a.live = &liveConfig{hub: l.Hub, pingInterval: l.PingInterval, maxDuration: l.MaxDuration, stillSignedIn: l.StillSignedIn}
	}

	mux := http.NewServeMux()
	allowed := make(map[string][]string)
	for _, rt := range routes {
		mux.Handle(rt.method+" "+rt.pattern, a.adapt(rt.handle))
		allowed[rt.pattern] = append(allowed[rt.pattern], rt.method)
	}
	for pattern, methods := range allowed {
		mux.Handle(pattern, a.methodNotAllowed(methods))
	}
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		WriteError(w, r, a.logger, http.StatusNotFound, codeNotFound, "no such endpoint")
	}))

	var h http.Handler = withBodyLimit(opts.MaxBodyBytes, opts.MaxAnonymousBodyBytes, mux)
	if opts.Guard != nil {
		h = opts.Guard(h)
	}
	h = withRecovery(a.logger, h)
	h = withLogging(a.logger, h)
	return withRequestID(h), nil
}

func loadAllRules() (map[int]*screenplay.Rules, error) {
	rules := make(map[int]*screenplay.Rules, spec.CurrentScreenplayFormatVersion)
	for _, version := range spec.ScreenplayFormatVersions() {
		r, err := screenplay.LoadRules(version)
		if err != nil {
			return nil, fmt.Errorf("load format rules: %w", err)
		}
		rules[version] = r
	}
	return rules, nil
}

// adapt turns a handler that returns an error into an http.Handler.
func (a *api) adapt(handle func(*api, http.ResponseWriter, *http.Request) error) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := handle(a, w, r); err != nil {
			writeFailure(w, r, a.logger, err)
		}
	})
}

// methodNotAllowed answers a known path called with the wrong method.
func (a *api) methodNotAllowed(methods []string) http.Handler {
	allow := strings.Join(methods, ", ")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Allow", allow)
		WriteError(w, r, a.logger, http.StatusMethodNotAllowed, codeMethodNotAllowed, "method not allowed")
	})
}
