// Package server is the hosted SCENARA service: the web app, the API with
// accounts and shared projects, sign-in, and live document announcements,
// backed by PostgreSQL (ADR 0005).
package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/bharathkandra9/scenara/internal/auth"
	"github.com/bharathkandra9/scenara/internal/httpapi"
	"github.com/bharathkandra9/scenara/internal/live"
	"github.com/bharathkandra9/scenara/internal/storage/postgres"
	"github.com/bharathkandra9/scenara/internal/storage/s3images"
	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/spec"
)

// ReadyPath answers 200 when the service can reach its database, for load
// balancers and orchestrators. It is outside the versioned API.
const ReadyPath = "/readyz"

// Run serves on listener until ctx is cancelled, then shuts down
// gracefully. Background work (update announcements, session cleanup)
// stops before it returns.
func Run(ctx context.Context, cfg Config, logger *slog.Logger, listener net.Listener) (err error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	store, err := postgres.Open(ctx, postgres.Options{URL: cfg.DatabaseURL, MaxConns: cfg.DatabaseMaxConns, Migrate: cfg.Migrate})
	if err != nil {
		return err
	}
	defer store.Close()

	var background sync.WaitGroup
	defer background.Wait() // runs after cancel, before the store closes
	defer cancel()

	hub := live.NewHub()
	background.Go(func() { store.ListenUpdates(ctx, hub, logger, cfg.NotifyMaxBackoff) })

	signIn, err := auth.New(ctx, auth.Config{
		PublicURL: cfg.PublicURL, Issuer: cfg.OIDCIssuer, ClientID: cfg.OIDCClientID, ClientSecret: cfg.OIDCClientSecret,
		Scopes: cfg.OIDCScopes, SessionTTL: cfg.SessionTTL, DesktopSessionTTL: cfg.DesktopSessionTTL, LoginTTL: cfg.LoginTTL,
		RequireVerifiedEmail: cfg.RequireVerifiedEmail, AllowedEmailDomains: cfg.AllowedEmailDomains, Google: cfg.Google(), HTTPClient: &http.Client{Timeout: cfg.OIDCTimeout}, Now: time.Now,
	}, store, logger)
	if err != nil {
		return err
	}
	background.Go(func() { signIn.RunCleanup(ctx, cfg.SessionCleanupInterval) })

	images, err := openImages(ctx, cfg, logger)
	if err != nil {
		return err
	}
	handler, err := buildHandler(cfg, logger, store, images, signIn, hub)
	if err != nil {
		return err
	}
	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: cfg.ReadHeaderTimeout,
		MaxHeaderBytes:    cfg.MaxHeaderBytes,
		ReadTimeout:       cfg.ReadTimeout,
		WriteTimeout:      cfg.WriteTimeout,
		IdleTimeout:       cfg.IdleTimeout,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
	}
	// Shutdown does not wait for WebSockets, which have left the server's
	// hands; closing the hub ends them.
	server.RegisterOnShutdown(hub.Close)

	served := make(chan error, 1)
	go func() { served <- server.Serve(listener) }()
	logger.Info("server ready", "addr", listener.Addr().String(), "publicUrl", cfg.PublicURL.String())

	select {
	case <-ctx.Done():
		return shutdown(server, served, cfg.ShutdownTimeout, logger)
	case err := <-served:
		return fmt.Errorf("serve: %w", err)
	}
}

// openImages connects to the image storage, if there is any, and checks
// the bucket can be reached, so a mistake stops the server at start-up.
// A nil store means the server keeps no images.
func openImages(ctx context.Context, cfg Config, logger *slog.Logger) (workspace.ImageStore, error) {
	if cfg.Images == nil {
		logger.Info("no image storage is set up; storyboards can't have pictures", "setting", EnvImagesEndpoint)
		return nil, nil
	}
	images, err := s3images.New(*cfg.Images)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if err := images.Check(ctx); err != nil {
		return nil, err
	}
	return images, nil
}

func buildHandler(cfg Config, logger *slog.Logger, store *postgres.Store, images workspace.ImageStore, signIn *auth.Service, hub *live.Hub) (http.Handler, error) {
	svc := workspace.NewService(store, workspace.Options{
		FormatVersions: spec.ScreenplayFormatVersions(), Now: time.Now, Members: store,
		MaxUpdateBytes: cfg.MaxUpdateBytes, MaxLogBytes: cfg.MaxLogBytes,
		Images: images, MaxImageBytes: cfg.MaxImageBytes, MaxProjectImageBytes: cfg.MaxProjectImageBytes,
		Logger: logger,
	})
	api, err := httpapi.New(httpapi.Options{
		Logger:                logger,
		MaxBodyBytes:          cfg.MaxBodyBytes,
		MaxAnonymousBodyBytes: cfg.MaxAnonymousBodyBytes,
		Workspace:             svc,
		Guard:                 signIn.Guard(httpapi.AllowsAnonymous),
		Identity: func(ctx context.Context) (httpapi.Identity, bool) {
			u, ok := auth.UserFrom(ctx)
			return httpapi.Identity{ID: u.ID, Email: u.Email, Name: u.Name}, ok
		},
		SignIn: &httpapi.SignIn{Provider: cfg.OIDCProviderName, Domains: cfg.AllowedEmailDomains},
		Live: &httpapi.LiveOptions{
			Hub: hub, PingInterval: cfg.LivePingInterval, MaxDuration: cfg.LiveMaxDuration,
			StillSignedIn: func(r *http.Request) bool {
				signedIn, ok := auth.UserFrom(r.Context())
				u, valid, err := signIn.SessionUser(r)
				return ok && err == nil && valid && u.ID == signedIn.ID
			},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("build API: %w", err)
	}

	mux := http.NewServeMux()
	mux.Handle("/api/", api)
	mux.Handle("/auth/", logRequests(logger, signIn.Handler()))
	mux.Handle("GET "+ReadyPath, ready(store, logger))
	if cfg.WebDir != "" {
		web, err := webApp(cfg.WebDir)
		if err != nil {
			return nil, err
		}
		mux.Handle("/", web)
	} else {
		mux.Handle("/", http.NotFoundHandler())
	}
	return securityHeaders(cfg.PublicURL, mux), nil
}

func ready(store *postgres.Store, logger *slog.Logger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		w.Header().Set("Cache-Control", "no-store")
		if err := store.Ping(ctx); err != nil {
			logger.WarnContext(r.Context(), "not ready", "error", err)
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
}

// logRequests logs one line per request outside the API, which logs its own.
func logRequests(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		logger.InfoContext(r.Context(), "request",
			"method", r.Method, "path", r.URL.Path, "status", rec.status, "duration", time.Since(start))
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(status int) {
	s.status = status
	s.ResponseWriter.WriteHeader(status)
}

func (s *statusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// shutdown stops accepting connections and waits, up to timeout, for
// requests in flight to finish.
func shutdown(server *http.Server, served <-chan error, timeout time.Duration, logger *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	logger.Info("shutting down")
	if err := server.Shutdown(ctx); err != nil {
		return fmt.Errorf("shut down: %w", err)
	}
	if err := <-served; !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve: %w", err)
	}
	return nil
}
