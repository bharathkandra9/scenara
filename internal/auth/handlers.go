package auth

import (
	"crypto/subtle"
	"errors"
	"html/template"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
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
	return mux
}

// claims are the ID token claims this service reads.
type claims struct {
	Email             string `json:"email"`
	EmailVerified     *bool  `json:"email_verified"`
	Name              string `json:"name"`
	PreferredUsername string `json:"preferred_username"`
}

// login starts a sign-in: it records what the callback will need and sends
// the browser to the provider.
func (s *Service) login(w http.ResponseWriter, r *http.Request) {
	state, nonce, verifier := newToken(), newToken(), oauth2.GenerateVerifier()
	err := s.store.CreateLogin(r.Context(), Login{
		StateHash: hash(state), Verifier: verifier, Nonce: nonce,
		ReturnTo: safeReturnTo(r.URL.Query().Get("returnTo")), ExpiresAt: s.cfg.Now().Add(s.cfg.LoginTTL),
	})
	if err != nil {
		s.logger.ErrorContext(r.Context(), "start sign-in", "error", err)
		s.page(w, http.StatusInternalServerError, "Signing in is not working right now. Please try again shortly.")
		return
	}
	// The state is also kept in a cookie, so the callback only completes in
	// the browser that started the sign-in.
	s.setCookie(w, s.loginCookieName(), state, s.cfg.LoginTTL)
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, s.oauth.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier)), http.StatusFound)
}

// callback finishes a sign-in: it checks the provider's answer, records
// the user and starts a session.
func (s *Service) callback(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := r.URL.Query()
	s.setCookie(w, s.loginCookieName(), "", -1)
	if code := q.Get("error"); code != "" {
		s.logger.InfoContext(ctx, "sign-in refused by provider", "error", truncate(code, 64))
		s.page(w, http.StatusForbidden, "Signing in was cancelled or refused.")
		return
	}

	state := q.Get("state")
	cookie, err := r.Cookie(s.loginCookieName())
	if err != nil || state == "" || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(state)) != 1 {
		s.page(w, http.StatusBadRequest, "This sign-in has expired or was started in another browser.")
		return
	}
	login, err := s.store.TakeLogin(ctx, hash(state), s.cfg.Now())
	if err != nil {
		if !errors.Is(err, ErrNotFound) {
			s.logger.ErrorContext(ctx, "finish sign-in", "error", err)
		}
		s.page(w, http.StatusBadRequest, "This sign-in has expired or was started in another browser.")
		return
	}

	identity, err := s.identify(r, q.Get("code"), login)
	if err != nil {
		var refusal refusedError
		if errors.As(err, &refusal) {
			s.logger.InfoContext(ctx, "sign-in refused", "reason", refusal.reason)
			s.page(w, http.StatusForbidden, refusal.message)
			return
		}
		s.logger.WarnContext(ctx, "sign-in failed", "error", err)
		s.page(w, http.StatusBadGateway, "Could not finish signing in with the identity provider. Please try again.")
		return
	}
	user, err := s.store.UpsertUser(ctx, identity, s.cfg.Now())
	if errors.Is(err, ErrEmailTaken) {
		s.page(w, http.StatusConflict, "Another account already uses the email address "+identity.Email+".")
		return
	}
	if err != nil {
		s.logger.ErrorContext(ctx, "save user", "error", err)
		s.page(w, http.StatusInternalServerError, "Signing in is not working right now. Please try again shortly.")
		return
	}

	token := newToken()
	now := s.cfg.Now()
	if err := s.store.CreateSession(ctx, Session{
		TokenHash: hash(token), UserID: user.ID, CreatedAt: now, ExpiresAt: now.Add(s.cfg.SessionTTL),
	}); err != nil {
		s.logger.ErrorContext(ctx, "create session", "error", err)
		s.page(w, http.StatusInternalServerError, "Signing in is not working right now. Please try again shortly.")
		return
	}
	s.setCookie(w, s.sessionCookieName(), token, s.cfg.SessionTTL)
	s.logger.InfoContext(ctx, "signed in", "userId", user.ID)
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, login.ReturnTo, http.StatusSeeOther)
}

// refusedError is a sign-in the provider allowed but this site refuses.
// Its message is shown to the person.
type refusedError struct{ reason, message string }

func (e refusedError) Error() string { return e.reason }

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
		return Identity{}, refusedError{"no usable email", "Your account at the identity provider has no usable email address."}
	}
	if s.cfg.RequireVerifiedEmail && (c.EmailVerified == nil || !*c.EmailVerified) {
		return Identity{}, refusedError{"email not verified", "Verify your email address with the identity provider, then sign in again."}
	}
	return Identity{Issuer: idToken.Issuer, Subject: idToken.Subject, Email: email, Name: displayName(c, email)}, nil
}

// logout ends the session. It only accepts requests from this site, so
// another site cannot sign people out.
func (s *Service) logout(w http.ResponseWriter, r *http.Request) {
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

var pageTemplate = template.Must(template.New("page").Parse(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>SCENARA</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#222}</style>
</head><body><h1>SCENARA</h1><p>{{.Message}}</p>
<p><a href="{{.Login}}">Sign in again</a> · <a href="/">Home</a></p></body></html>
`))

// page shows a short message to a person whose sign-in did not complete.
func (s *Service) page(w http.ResponseWriter, status int, message string) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	if err := pageTemplate.Execute(w, struct{ Message, Login string }{message, LoginPath}); err != nil {
		s.logger.Debug("write page", "error", err)
	}
}
