package sidecar

import (
	"crypto/subtle"
	"log/slog"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/bharathkandra9/scenara/internal/httpapi"
	"github.com/bharathkandra9/scenara/internal/workspace"
)

// corsMaxAge is how long, in seconds, a browser may cache a preflight answer.
const corsMaxAge = 600

// guard returns middleware enforcing ARCHITECTURE.md Section 2.7: only the
// shell that launched the sidecar may use it. Checks run in this order:
//
//  1. Host must be a loopback address or localhost. This defeats DNS
//     rebinding, where a web page reaches 127.0.0.1 under its own host name.
//  2. An Origin header, when present, must be on the allowlist. Browsers
//     always send Origin on cross-origin requests, which every webview call
//     to the sidecar is. Requests without one come from non-browser local
//     clients, which still need the token.
//  3. A CORS preflight from an allowed origin is answered without a token,
//     because browsers never send credentials on preflights.
//  4. Every other request needs Authorization: Bearer <token>. It then acts
//     as the local actor, the only user of the desktop workspace. A
//     WebSocket, which browsers open without custom headers, may carry the
//     token as ?access_token= instead; it is removed before the request
//     goes further.
func guard(token string, allowedOrigins []string, logger *slog.Logger) func(http.Handler) http.Handler {
	want := []byte(token)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !loopbackHost(r.Host) {
				deny(w, r, logger, http.StatusForbidden, httpapi.CodeForbidden, "host not allowed")
				return
			}
			origin := r.Header.Get("Origin")
			if origin != "" {
				if !slices.Contains(allowedOrigins, strings.ToLower(origin)) {
					deny(w, r, logger, http.StatusForbidden, httpapi.CodeForbidden, "origin not allowed")
					return
				}
				setCORSHeaders(w.Header(), origin)
				if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
					setPreflightHeaders(w.Header())
					w.WriteHeader(http.StatusNoContent)
					return
				}
			}
			header := r.Header.Get("Authorization")
			if header == "" && strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
				q := r.URL.Query()
				header = "Bearer " + q.Get("access_token")
				q.Del("access_token")
				r.URL.RawQuery = q.Encode()
			}
			if !validToken(header, want) {
				w.Header().Set("WWW-Authenticate", `Bearer realm="scenara-sidecar"`)
				deny(w, r, logger, http.StatusUnauthorized, httpapi.CodeUnauthorized, "missing or invalid token")
				return
			}
			next.ServeHTTP(w, r.WithContext(workspace.WithActor(r.Context(), workspace.LocalActor())))
		})
	}
}

func deny(w http.ResponseWriter, r *http.Request, logger *slog.Logger, status int, code, message string) {
	// Logged without the header values: a token must never reach a log.
	logger.WarnContext(r.Context(), "request refused",
		"requestId", httpapi.RequestID(r.Context()), "status", status, "reason", message)
	httpapi.WriteError(w, r, logger, status, code, message)
}

func loopbackHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func validToken(header string, want []byte) bool {
	scheme, got, ok := strings.Cut(header, " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(strings.TrimSpace(got)), want) == 1
}

func setCORSHeaders(h http.Header, origin string) {
	h.Set("Access-Control-Allow-Origin", origin)
	h.Add("Vary", "Origin")
	h.Set("Access-Control-Expose-Headers", httpapi.RequestIDHeader)
}

func setPreflightHeaders(h http.Header) {
	h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
	h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, "+httpapi.RequestIDHeader)
	h.Set("Access-Control-Max-Age", strconv.Itoa(corsMaxAge))
}
