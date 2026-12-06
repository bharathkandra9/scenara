package auth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/bharathkandra9/scenara/internal/httpapi"
)

// Signing in from the desktop app follows OAuth 2.0 for Native Apps
// (RFC 8252) between the app and this server:
//
//  1. The app listens on a loopback port and opens the system browser at
//     LoginPath?client=desktop&redirect_uri=http://127.0.0.1:<port>/callback
//     &state=<app state>&code_challenge=<S256 challenge>.
//  2. The person signs in at the identity provider as on the web.
//  3. Instead of a session cookie, this server sends the browser to the
//     app's redirect URI with a one-time code (or an error code from the
//     Error* reasons) and the app's state.
//  4. The app posts the code and its PKCE verifier to TokenPath and gets a
//     session token, which it sends as Authorization: Bearer.
//
// The code is useless without the verifier, which never leaves the app, so
// another program that sees the redirect cannot use it.

// TokenPath is where the desktop app exchanges its code for a session.
const TokenPath = "/auth/token"

// desktopGrantTTL is how long the app has to exchange its code.
const desktopGrantTTL = 2 * time.Minute

// desktopLogin reads a desktop sign-in request. It returns nil when the
// request is not from the desktop app, and an error when it claims to be
// but is malformed, which only a faulty app sends.
func desktopLogin(q url.Values) (login *DesktopLogin, err error) {
	if q.Get("client") != "desktop" {
		return nil, nil
	}
	redirect, state, challenge := q.Get("redirect_uri"), q.Get("state"), q.Get("code_challenge")
	switch {
	case !loopbackRedirect(redirect):
		return nil, errors.New("redirect_uri must be http://127.0.0.1:<port>/callback or http://[::1]:<port>/callback")
	case state == "" || len(state) > 256:
		return nil, errors.New("state is required, up to 256 characters")
	case q.Get("code_challenge_method") != "S256" || len(challenge) != 43:
		return nil, errors.New("an S256 code_challenge is required")
	}
	return &DesktopLogin{RedirectURI: redirect, State: state, Challenge: challenge}, nil
}

// maxRedirectURI is longer than any loopback callback address, such as
// http://[0000:0000:0000:0000:0000:0000:0000:0001]:65535/callback. It keeps
// an anonymous request from storing an arbitrarily long one.
const maxRedirectURI = 80

// loopbackRedirect accepts only a loopback IP literal with a valid port and
// the /callback path (RFC 8252 section 7.3). Host names such as localhost
// are refused, because they can resolve elsewhere.
func loopbackRedirect(raw string) bool {
	if len(raw) > maxRedirectURI {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "http" || u.Path != "/callback" || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return false
	}
	ip := net.ParseIP(u.Hostname())
	port, err := strconv.Atoi(u.Port())
	return ip != nil && ip.IsLoopback() && err == nil && port >= 1 && port <= 65535
}

// toDesktop sends the browser back to the desktop app with query values.
func toDesktop(w http.ResponseWriter, r *http.Request, login *DesktopLogin, values url.Values) {
	values.Set("state", login.State)
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, login.RedirectURI+"?"+values.Encode(), http.StatusSeeOther)
}

// finishDesktop completes a desktop sign-in for user with a one-time code.
func (s *Service) finishDesktop(w http.ResponseWriter, r *http.Request, login *DesktopLogin, user User) {
	code := newToken()
	err := s.store.CreateDesktopGrant(r.Context(), DesktopGrant{
		CodeHash: hash(code), UserID: user.ID, Challenge: login.Challenge, ExpiresAt: s.cfg.Now().Add(desktopGrantTTL),
	})
	if err != nil {
		s.logger.ErrorContext(r.Context(), "create desktop grant", "error", err)
		toDesktop(w, r, login, url.Values{"error": {ErrorUnavailable}})
		return
	}
	s.logger.InfoContext(r.Context(), "signed in on the desktop", "userId", user.ID)
	toDesktop(w, r, login, url.Values{"code": {code}})
}

type tokenRequest struct {
	Code         string `json:"code"`
	CodeVerifier string `json:"codeVerifier"`
}

// TokenResponse is what the desktop app gets for a valid code.
type TokenResponse struct {
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expiresAt"`
	User      User      `json:"user"`
}

// token exchanges a desktop grant for a session token.
func (s *Service) token(w http.ResponseWriter, r *http.Request) {
	var req tokenRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil || req.Code == "" || req.CodeVerifier == "" {
		httpapi.WriteError(w, r, s.logger, http.StatusBadRequest, "invalid_request", "code and codeVerifier are required")
		return
	}
	ctx := r.Context()
	grant, err := s.store.TakeDesktopGrant(ctx, hash(req.Code), s.cfg.Now())
	if err != nil {
		if !errors.Is(err, ErrNotFound) {
			s.logger.ErrorContext(ctx, "take desktop grant", "error", err)
			httpapi.WriteError(w, r, s.logger, http.StatusInternalServerError, "internal_error", "internal error")
			return
		}
		s.deny(w, r, http.StatusUnauthorized, httpapi.CodeUnauthorized, "the code is invalid, used or expired")
		return
	}
	sum := sha256.Sum256([]byte(req.CodeVerifier))
	if subtle.ConstantTimeCompare([]byte(base64.RawURLEncoding.EncodeToString(sum[:])), []byte(grant.Challenge)) != 1 {
		s.deny(w, r, http.StatusUnauthorized, httpapi.CodeUnauthorized, "the code verifier does not match")
		return
	}
	user, token, expires, err := s.newSession(r, grant.UserID, s.cfg.DesktopSessionTTL)
	if err != nil {
		s.logger.ErrorContext(ctx, "create desktop session", "error", err)
		httpapi.WriteError(w, r, s.logger, http.StatusInternalServerError, "internal_error", "internal error")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(TokenResponse{Token: token, ExpiresAt: expires, User: user}); err != nil {
		s.logger.DebugContext(ctx, "write token response", "error", err)
	}
}

// bearerToken returns the token of an Authorization: Bearer header.
func bearerToken(r *http.Request) (string, bool) {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	token = strings.TrimSpace(token)
	return token, ok && strings.EqualFold(scheme, "Bearer") && token != ""
}
