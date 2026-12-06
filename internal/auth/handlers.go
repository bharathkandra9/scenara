package auth

import (
	"crypto/subtle"
	"errors"
	"net/http"
	"net/mail"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/bharathkandra9/scenara/internal/httpapi"
)

// Limits on what is stored from the provider's claims.
const (
	maxEmailLength = 254 // RFC 5321
	maxNameLength  = 200
	maxReturnTo    = 2048
)

// Handler serves the sign-in, callback and sign-out endpoints.
func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+LoginPath, s.login)
	mux.HandleFunc("GET "+CallbackPath, s.callback)
	mux.HandleFunc("POST "+LogoutPath, s.logout)
	mux.HandleFunc("POST "+TokenPath, s.token)
	return mux
}

// claims are the ID token claims this service reads.
type claims struct {
	Email             string `json:"email"`
	EmailVerified     *bool  `json:"email_verified"`
	Name              string `json:"name"`
	PreferredUsername string `json:"preferred_username"`
	// HostedDomain is Google's hd claim: the Workspace domain that manages
	// the account. Personal Google accounts have none.
	HostedDomain string `json:"hd"`
}

// login starts a sign-in: it records what the callback will need and sends
// the browser to the provider.
func (s *Service) login(w http.ResponseWriter, r *http.Request) {
	desktop, err := desktopLogin(r.URL.Query())
	if err != nil {
		http.Error(w, "invalid desktop sign-in request: "+err.Error(), http.StatusBadRequest)
		return
	}
	state, nonce, verifier := newToken(), newToken(), oauth2.GenerateVerifier()
	login := Login{
		StateHash: hash(state), Verifier: verifier, Nonce: nonce,
		ReturnTo: safeReturnTo(r.URL.Query().Get("returnTo")), ExpiresAt: s.cfg.Now().Add(s.cfg.LoginTTL), Desktop: desktop,
	}
	if err := s.store.CreateLogin(r.Context(), login); err != nil {
		s.logger.ErrorContext(r.Context(), "start sign-in", "error", err)
		s.fail(w, r, ErrorUnavailable, &login)
		return
	}
	// The state is also kept in a cookie, so the callback only completes in
	// the browser that started the sign-in.
	s.setCookie(w, s.loginCookieName(), state, s.cfg.LoginTTL)
	w.Header().Set("Cache-Control", "no-store")
	// prompt=select_account (standard OpenID Connect) lets people choose
	// which of their accounts to use, such as work rather than personal.
	opts := []oauth2.AuthCodeOption{oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier),
		oauth2.SetAuthURLParam("prompt", "select_account")}
	if s.cfg.Google && len(s.cfg.AllowedEmailDomains) == 1 {
		// Google then offers only that organisation's accounts. It is a
		// hint for the account chooser; identify still checks the claim.
		opts = append(opts, oauth2.SetAuthURLParam("hd", s.cfg.AllowedEmailDomains[0]))
	}
	http.Redirect(w, r, s.oauth.AuthCodeURL(state, opts...), http.StatusFound)
}

// callback finishes a sign-in: it checks the provider's answer, records
// the user and starts a session.
func (s *Service) callback(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := r.URL.Query()
	s.setCookie(w, s.loginCookieName(), "", -1)
	state := q.Get("state")
	cookie, err := r.Cookie(s.loginCookieName())
	if err != nil || state == "" || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(state)) != 1 {
		s.fail(w, r, ErrorExpired, nil)
		return
	}
	stored, err := s.store.TakeLogin(ctx, hash(state), s.cfg.Now())
	if err != nil {
		if !errors.Is(err, ErrNotFound) {
			s.logger.ErrorContext(ctx, "finish sign-in", "error", err)
		}
		s.fail(w, r, ErrorExpired, nil)
		return
	}
	login := &stored
	if code := q.Get("error"); code != "" {
		s.logger.InfoContext(ctx, "sign-in refused by provider", "error", truncate(code, 64))
		s.fail(w, r, ErrorCancelled, login)
		return
	}

	identity, err := s.identify(r, q.Get("code"), stored)
	if err != nil {
		var refusal refusedError
		if errors.As(err, &refusal) {
			s.logger.InfoContext(ctx, "sign-in refused", "reason", refusal.code)
			s.fail(w, r, refusal.code, login)
			return
		}
		s.logger.WarnContext(ctx, "sign-in failed", "error", err)
		s.fail(w, r, ErrorProvider, login)
		return
	}
	user, err := s.store.UpsertUser(ctx, identity, s.cfg.Now())
	if errors.Is(err, ErrEmailTaken) {
		s.logger.InfoContext(ctx, "sign-in refused", "reason", ErrorEmailTaken)
		s.fail(w, r, ErrorEmailTaken, login)
		return
	}
	if err != nil {
		s.logger.ErrorContext(ctx, "save user", "error", err)
		s.fail(w, r, ErrorUnavailable, login)
		return
	}
	if login.Desktop != nil {
		s.finishDesktop(w, r, login.Desktop, user)
		return
	}

	// A session this browser already had ends: the new one replaces it,
	// so signing in as someone else leaves nothing of the first account.
	if old, err := r.Cookie(s.sessionCookieName()); err == nil && old.Value != "" {
		if err := s.store.DeleteSession(ctx, hash(old.Value)); err != nil {
			s.logger.ErrorContext(ctx, "delete the previous session", "error", err)
			s.fail(w, r, ErrorUnavailable, login)
			return
		}
	}
	_, token, _, err := s.newSession(r, user.ID, s.cfg.SessionTTL)
	if err != nil {
		s.logger.ErrorContext(ctx, "create session", "error", err)
		s.fail(w, r, ErrorUnavailable, login)
		return
	}
	s.setCookie(w, s.sessionCookieName(), token, s.cfg.SessionTTL)
	s.logger.InfoContext(ctx, "signed in", "userId", user.ID)
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, login.ReturnTo, http.StatusSeeOther)
}

// newSession starts a session for a user, returning its token.
func (s *Service) newSession(r *http.Request, userID string, ttl time.Duration) (User, string, time.Time, error) {
	token := newToken()
	now := s.cfg.Now()
	expires := now.Add(ttl)
	if err := s.store.CreateSession(r.Context(), Session{TokenHash: hash(token), UserID: userID, CreatedAt: now, ExpiresAt: expires}); err != nil {
		return User{}, "", time.Time{}, err
	}
	user, err := s.store.SessionUser(r.Context(), hash(token), now)
	if err != nil {
		return User{}, "", time.Time{}, err
	}
	return user, token, expires, nil
}

// refusedError is a sign-in the provider allowed but this site refuses.
// Its code is one of the Error* reasons.
type refusedError struct{ code string }

func (e refusedError) Error() string { return "sign-in refused: " + e.code }

// identify exchanges the code for tokens and reads the verified ID token.
func (s *Service) identify(r *http.Request, code string, login Login) (Identity, error) {
	ctx := oidc.ClientContext(r.Context(), s.cfg.HTTPClient)
	token, err := s.oauth.Exchange(ctx, code, oauth2.VerifierOption(login.Verifier))
	if err != nil {
		return Identity{}, err
	}
	raw, ok := token.Extra("id_token").(string)
	if !ok {
		return Identity{}, errors.New("token response has no ID token")
	}
	idToken, err := s.verifier.Verify(ctx, raw)
	if err != nil {
		return Identity{}, err
	}
	if subtle.ConstantTimeCompare([]byte(idToken.Nonce), []byte(login.Nonce)) != 1 {
		return Identity{}, errors.New("ID token nonce does not match")
	}
	var c claims
	if err := idToken.Claims(&c); err != nil {
		return Identity{}, err
	}
	email := strings.TrimSpace(c.Email)
	if _, err := mail.ParseAddress(email); err != nil || len(email) > maxEmailLength || strings.ContainsAny(email, "<> ") {
		return Identity{}, refusedError{ErrorNoEmail}
	}
	if s.cfg.RequireVerifiedEmail && (c.EmailVerified == nil || !*c.EmailVerified) {
		return Identity{}, refusedError{ErrorUnverified}
	}
	if !s.domainAllowed(email, c.HostedDomain) {
		return Identity{}, refusedError{ErrorDomain}
	}
	return Identity{Issuer: idToken.Issuer, Subject: idToken.Subject, Email: email, Name: displayName(c, email)}, nil
}

// domainAllowed reports whether an account may sign in. With Google, the
// account must be managed by an allowed Workspace domain (the hd claim);
// with other providers, its email must be at an allowed domain.
func (s *Service) domainAllowed(email, hostedDomain string) bool {
	allowed := s.cfg.AllowedEmailDomains
	if len(allowed) == 0 {
		return true
	}
	if s.cfg.Google {
		return slices.Contains(allowed, strings.ToLower(hostedDomain))
	}
	at := strings.LastIndexByte(email, '@')
	return at >= 0 && slices.Contains(allowed, strings.ToLower(email[at+1:]))
}

// logout ends the session. It only accepts requests from this site, so
// another site cannot sign people out.
func (s *Service) logout(w http.ResponseWriter, r *http.Request) {
	if token, ok := bearerToken(r); ok {
		// The desktop app signing out. No cookie is involved, so another
		// site cannot forge this; it needs the token.
		if err := s.store.DeleteSession(r.Context(), hash(token)); err != nil {
			s.logger.ErrorContext(r.Context(), "delete session", "error", err)
			httpapi.WriteError(w, r, s.logger, http.StatusInternalServerError, "internal_error", "internal error")
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !s.sameOrigin(r) {
		s.deny(w, r, http.StatusForbidden, httpapi.CodeForbidden, "request from another site")
		return
	}
	if cookie, err := r.Cookie(s.sessionCookieName()); err == nil && cookie.Value != "" {
		if err := s.store.DeleteSession(r.Context(), hash(cookie.Value)); err != nil {
			s.logger.ErrorContext(r.Context(), "delete session", "error", err)
			httpapi.WriteError(w, r, s.logger, http.StatusInternalServerError, "internal_error", "internal error")
			return
		}
	}
	s.setCookie(w, s.sessionCookieName(), "", -1)
	w.WriteHeader(http.StatusNoContent)
}

// safeReturnTo accepts only a path on this site, so the sign-in cannot be
// used to redirect people elsewhere.
func safeReturnTo(p string) string {
	if p == "" || len(p) > maxReturnTo || p[0] != '/' || strings.HasPrefix(p, "//") || strings.ContainsAny(p, "\\") {
		return "/"
	}
	for _, r := range p {
		if unicode.IsControl(r) {
			return "/"
		}
	}
	if u, err := url.Parse(p); err != nil || u.Scheme != "" || u.Host != "" {
		return "/"
	}
	return p
}

func displayName(c claims, email string) string {
	for _, candidate := range []string{c.Name, c.PreferredUsername, email[:strings.IndexByte(email, '@')]} {
		name := strings.TrimSpace(strings.Map(func(r rune) rune {
			if unicode.IsControl(r) {
				return -1
			}
			return r
		}, candidate))
		if name != "" {
			return truncate(name, maxNameLength)
		}
	}
	return email
}

// truncate shortens s to at most n runes.
func truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// fail ends a sign-in that did not complete. A desktop sign-in reports the
// reason to the app; any other goes back to the web app's sign-in page,
// which explains the reason and offers to try again, keeping the page the
// person was on. login is nil when the sign-in is not known.
func (s *Service) fail(w http.ResponseWriter, r *http.Request, code string, login *Login) {
	if login != nil && login.Desktop != nil {
		toDesktop(w, r, login.Desktop, url.Values{"error": {code}})
		return
	}
	q := url.Values{"error": {code}}
	returnTo := ""
	if login != nil {
		returnTo = login.ReturnTo
	}
	if rt := safeReturnTo(returnTo); rt != "/" {
		q.Set("returnTo", rt)
	}
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, SignInPath+"?"+q.Encode(), http.StatusSeeOther)
}
