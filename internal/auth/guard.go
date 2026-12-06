package auth

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/bharathkandra9/scenara/internal/httpapi"
	"github.com/bharathkandra9/scenara/internal/workspace"
)

// Guard returns API middleware (httpapi.Options.Guard). It identifies the
// caller from the session cookie, or from a bearer token for the desktop
// app, and makes them the workspace actor. It refuses with 401 a caller who
// is not signed in, unless anonymous says the endpoint allows it, and with
// 403 a cookie-authenticated request that changes data or opens a
// WebSocket from another site. Bearer requests need no such check: a
// browser never adds the header on its own, so another site cannot forge one.
func (s *Service) Guard(anonymous func(*http.Request) bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, bearer := bearerToken(r)
			if !bearer && (changesData(r.Method) || isWebSocket(r)) && !s.sameOrigin(r) {
				s.deny(w, r, http.StatusForbidden, httpapi.CodeForbidden, "request from another site")
				return
			}
			user, ok, err := s.SessionUser(r)
			if err != nil {
				s.logger.ErrorContext(r.Context(), "identify caller", "requestId", httpapi.RequestID(r.Context()), "error", err)
				httpapi.WriteError(w, r, s.logger, http.StatusInternalServerError, "internal_error", "internal error")
				return
			}
			if !ok {
				if !anonymous(r) {
					s.deny(w, r, http.StatusUnauthorized, httpapi.CodeUnauthorized, "sign in required")
					return
				}
				next.ServeHTTP(w, r)
				return
			}
			ctx := workspace.WithActor(r.Context(), workspace.UserActor(user.ID))
			next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, userKey{}, user)))
		})
	}
}

func (s *Service) deny(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	s.logger.InfoContext(r.Context(), "request refused",
		"requestId", httpapi.RequestID(r.Context()), "status", status, "reason", message)
	httpapi.WriteError(w, r, s.logger, status, code, message)
}

func changesData(method string) bool {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return false
	default:
		return true
	}
}

// isWebSocket reports an upgrade request. Browsers let any site open a
// WebSocket to any server with the user's cookies, so its Origin must be
// checked like a request that changes data.
func isWebSocket(r *http.Request) bool {
	return strings.EqualFold(r.Header.Get("Upgrade"), "websocket")
}

// RunCleanup deletes expired sessions and sign-ins every interval until ctx
// is cancelled.
func (s *Service) RunCleanup(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := s.store.DeleteExpired(ctx, s.cfg.Now()); err != nil && ctx.Err() == nil {
				s.logger.Error("delete expired sessions", "error", err)
			}
		}
	}
}
