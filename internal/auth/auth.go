// Package auth signs people in to the hosted service through an OpenID
// Connect identity provider and keeps them signed in with a session
// cookie (ADR 0005).
//
// Sign-in is the authorization code flow with PKCE. The ID token is
// verified against the provider's published keys, and the nonce, state and
// a browser-bound cookie stop replayed or forged callbacks. Sessions are
// random tokens; only their SHA-256 hashes are stored.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

// Paths this package serves.
const (
	LoginPath    = "/auth/login"
	CallbackPath = "/auth/callback"
	LogoutPath   = "/auth/logout"
	// SignInPath is the web app's sign-in page. A sign-in that does not
	// complete returns there with ?error=<code> (see the Error* codes).
	SignInPath = "/signin"
)

// Reasons a sign-in did not complete, sent to SignInPath as ?error=. The
// web app turns each into a message; they are part of the API contract.
const (
	ErrorCancelled   = "cancelled"   // the person or the provider stopped it
	ErrorExpired     = "expired"     // too slow, or finished in another browser
	ErrorDomain      = "domain"      // not an account of an allowed organisation
	ErrorUnverified  = "unverified"  // the provider has not verified the email
	ErrorNoEmail     = "no_email"    // the account has no usable email
	ErrorEmailTaken  = "email_taken" // another account already has this email
	ErrorProvider    = "provider"    // the provider's answer could not be used
	ErrorUnavailable = "unavailable" // a fault on this side
)

// GoogleIssuer is Google's OpenID Connect issuer.
const GoogleIssuer = "https://accounts.google.com"

// Config configures the sign-in service.
type Config struct {
	// PublicURL is where the site is reached, such as
	// https://scenara.example.com. The callback is PublicURL + CallbackPath,
	// and only requests whose Origin is this site may change data.
	PublicURL *url.URL
	// Issuer, ClientID and ClientSecret identify the provider and this
	// site's registration with it.
	Issuer       string
	ClientID     string
	ClientSecret string
	// Scopes to request. Must include "openid" and "email".
	Scopes []string
	// SessionTTL is how long a sign-in lasts.
	SessionTTL time.Duration
	// DesktopSessionTTL is how long a desktop app stays signed in.
	DesktopSessionTTL time.Duration
	// LoginTTL is how long a person has to finish signing in at the provider.
	LoginTTL time.Duration
	// RequireVerifiedEmail refuses accounts whose email the provider has
	// not verified. Members are added by email, so leave it on unless the
	// provider verifies every address without saying so.
	RequireVerifiedEmail bool
	// AllowedEmailDomains, when not empty, limits sign-in to email
	// addresses at these domains (lower-case, such as "example.com"), so a
	// public provider like Google admits only the organisation's accounts.
	AllowedEmailDomains []string
	// Google marks the provider as Google. Allowed domains are then checked
	// against the hd (hosted domain) claim, which only Google Workspace
	// accounts carry: anyone can attach a work email address to a personal
	// Google account, so the email alone does not show the organisation
	// manages it.
	Google bool
	// HTTPClient talks to the provider. It must have a timeout.
	HTTPClient *http.Client
	// Now is the clock: time.Now in production.
	Now func() time.Time
}

func (c Config) validate() error {
	var problems []string
	if c.PublicURL == nil || (c.PublicURL.Scheme != "https" && c.PublicURL.Scheme != "http") || c.PublicURL.Host == "" {
		problems = append(problems, "PublicURL must be an absolute http or https URL")
	} else if c.PublicURL.Path != "" && c.PublicURL.Path != "/" {
		problems = append(problems, "PublicURL must not have a path")
	}
	if c.Issuer == "" || c.ClientID == "" || c.ClientSecret == "" {
		problems = append(problems, "Issuer, ClientID and ClientSecret are required")
	}
	if !slices.Contains(c.Scopes, oidc.ScopeOpenID) || !slices.Contains(c.Scopes, "email") {
		problems = append(problems, `Scopes must include "openid" and "email"`)
	}
	if c.SessionTTL <= 0 || c.LoginTTL <= 0 || c.DesktopSessionTTL <= 0 {
		problems = append(problems, "SessionTTL, DesktopSessionTTL and LoginTTL must be positive")
	}
	if c.HTTPClient == nil || c.HTTPClient.Timeout <= 0 {
		problems = append(problems, "HTTPClient with a timeout is required")
	}
	if c.Now == nil {
		problems = append(problems, "Now is required")
	}
	for _, d := range c.AllowedEmailDomains {
		if !ValidDomain(d) {
			problems = append(problems, fmt.Sprintf("allowed email domain %q must be a lower-case domain such as example.com", d))
		}
	}
	if len(problems) > 0 {
		return fmt.Errorf("auth: %s", strings.Join(problems, "; "))
	}
	return nil
}

// Service signs people in and out, and identifies them on each request.
type Service struct {
	cfg      Config
	store    Store
	logger   *slog.Logger
	oauth    oauth2.Config
	verifier *oidc.IDTokenVerifier
	origin   string // scheme://host of PublicURL, lower-case
	secure   bool   // whether cookies need HTTPS
}

// New fetches the provider's configuration (OpenID Connect discovery) and
// returns the service. It fails if the provider cannot be reached.
func New(ctx context.Context, cfg Config, store Store, logger *slog.Logger) (*Service, error) {
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	provider, err := oidc.NewProvider(oidc.ClientContext(ctx, cfg.HTTPClient), cfg.Issuer)
	if err != nil {
		return nil, fmt.Errorf("auth: discover identity provider: %w", err)
	}
	callback := *cfg.PublicURL
	callback.Path = CallbackPath
	return &Service{
		cfg:    cfg,
		store:  store,
		logger: logger,
		oauth: oauth2.Config{
			ClientID: cfg.ClientID, ClientSecret: cfg.ClientSecret, Endpoint: provider.Endpoint(),
			RedirectURL: callback.String(), Scopes: cfg.Scopes,
		},
		verifier: provider.VerifierContext(oidc.ClientContext(context.WithoutCancel(ctx), cfg.HTTPClient),
			&oidc.Config{ClientID: cfg.ClientID, Now: cfg.Now}),
		origin: strings.ToLower(cfg.PublicURL.Scheme + "://" + cfg.PublicURL.Host),
		secure: cfg.PublicURL.Scheme == "https",
	}, nil
}

// --- Cookies ---------------------------------------------------------------

// cookieName prefixes the name with __Host- over HTTPS, which makes the
// browser refuse the cookie unless it is Secure, host-only and for Path /.
func (s *Service) cookieName(base string) string {
	if s.secure {
		return "__Host-" + base
	}
	return base
}

func (s *Service) sessionCookieName() string { return s.cookieName("scenara_session") }
func (s *Service) loginCookieName() string   { return s.cookieName("scenara_login") }

// setCookie sets an HttpOnly, SameSite=Lax cookie for the whole site. Lax
// lets the provider's redirect back carry it, and keeps it off
// cross-site requests that change data.
func (s *Service) setCookie(w http.ResponseWriter, name, value string, maxAge time.Duration) {
	seconds := int(maxAge.Seconds())
	if maxAge < 0 {
		seconds = -1 // delete
	}
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: value, Path: "/", MaxAge: seconds,
		HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteLaxMode,
	})
}

// ValidDomain reports whether d looks like a lower-case DNS domain with at
// least two labels, such as example.com. It guards against configuration
// mistakes; it does not check that the domain exists.
func ValidDomain(d string) bool {
	labels := strings.Split(d, ".")
	if len(labels) < 2 || len(d) > 253 {
		return false
	}
	for _, l := range labels {
		if l == "" || len(l) > 63 || l[0] == '-' || l[len(l)-1] == '-' {
			return false
		}
		for _, r := range l {
			if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
				return false
			}
		}
	}
	return true
}

func hash(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func newToken() string {
	var b [32]byte
	_, _ = rand.Read(b[:]) // crypto/rand.Read never returns an error
	return base64.RawURLEncoding.EncodeToString(b[:])
}

// sameOrigin reports whether the request comes from this site's own pages.
// Browsers send Origin on every cross-origin request and on same-origin
// requests other than GET and HEAD; Sec-Fetch-Site covers the rest.
func (s *Service) sameOrigin(r *http.Request) bool {
	if origin := r.Header.Get("Origin"); origin != "" {
		return strings.EqualFold(origin, s.origin)
	}
	return r.Header.Get("Sec-Fetch-Site") == "same-origin"
}

// --- Identifying requests --------------------------------------------------

type userKey struct{}

// UserFrom returns the signed-in user of a request that passed the Guard.
func UserFrom(ctx context.Context) (User, bool) {
	u, ok := ctx.Value(userKey{}).(User)
	return u, ok
}

// SessionUser returns the user of the request's session cookie, if it has
// a valid one.
func (s *Service) SessionUser(r *http.Request) (User, bool, error) {
	token, ok := bearerToken(r) // the desktop app
	if !ok {
		cookie, err := r.Cookie(s.sessionCookieName())
		if err != nil || cookie.Value == "" {
			return User{}, false, nil // no cookie: nobody is signed in
		}
		token = cookie.Value
	}
	user, err := s.store.SessionUser(r.Context(), hash(token), s.cfg.Now())
	if errors.Is(err, ErrNotFound) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, fmt.Errorf("look up session: %w", err)
	}
	return user, true, nil
}
