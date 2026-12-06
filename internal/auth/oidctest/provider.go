// Package oidctest is a minimal OpenID Connect provider for tests and local
// development. It implements just enough of the authorization code flow
// with PKCE for package auth to sign people in: discovery, an authorize
// endpoint, a token endpoint and the signing keys.
//
// It is not an identity provider for real use: anyone may sign in as
// anyone. Never expose it beyond the local machine.
package oidctest

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"html/template"
	"math/big"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

// Claims are who the person signing in says they are.
type Claims struct {
	Subject       string
	Email         string
	EmailVerified bool
	Name          string
	// HostedDomain is sent as Google's hd claim when set.
	HostedDomain string
}

// Options configures a Provider.
type Options struct {
	// Issuer is the provider's URL, where it is served.
	Issuer string
	// ClientID and ClientSecret are the one client allowed to use it.
	ClientID     string
	ClientSecret string
	// RedirectURIs are the client's allowed callback URLs.
	RedirectURIs []string
	// SignIn picks who signs in. When nil, the provider shows a form
	// asking for an email address and name.
	SignIn func(r *http.Request) Claims
}

// Provider is an http.Handler serving the provider's endpoints.
type Provider struct {
	opts Options
	key  *rsa.PrivateKey
	kid  string
	mux  *http.ServeMux
	now  func() time.Time

	mu    sync.Mutex
	codes map[string]grant
}

// grant is an authorization code waiting to be exchanged.
type grant struct {
	claims      Claims
	nonce       string
	challenge   string
	redirectURI string
	expires     time.Time
}

// New returns a provider with a freshly generated signing key.
func New(opts Options) (*Provider, error) {
	if opts.Issuer == "" || opts.ClientID == "" || opts.ClientSecret == "" || len(opts.RedirectURIs) == 0 {
		return nil, errors.New("oidctest: Issuer, ClientID, ClientSecret and RedirectURIs are required")
	}
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, err
	}
	p := &Provider{opts: opts, key: key, kid: rand.Text()[:8], now: time.Now, codes: make(map[string]grant)}
	p.mux = http.NewServeMux()
	p.mux.HandleFunc("GET /.well-known/openid-configuration", p.discovery)
	p.mux.HandleFunc("GET /authorize", p.authorize)
	p.mux.HandleFunc("POST /authorize", p.authorize)
	p.mux.HandleFunc("POST /token", p.token)
	p.mux.HandleFunc("GET /jwks", p.jwks)
	return p, nil
}

func (p *Provider) ServeHTTP(w http.ResponseWriter, r *http.Request) { p.mux.ServeHTTP(w, r) }

func (p *Provider) discovery(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"issuer":                                p.opts.Issuer,
		"authorization_endpoint":                p.opts.Issuer + "/authorize",
		"token_endpoint":                        p.opts.Issuer + "/token",
		"jwks_uri":                              p.opts.Issuer + "/jwks",
		"response_types_supported":              []string{"code"},
		"subject_types_supported":               []string{"public"},
		"id_token_signing_alg_values_supported": []string{"RS256"},
		"code_challenge_methods_supported":      []string{"S256"},
		"scopes_supported":                      []string{"openid", "email", "profile"},
		"token_endpoint_auth_methods_supported": []string{"client_secret_basic", "client_secret_post"},
	})
}

var form = template.Must(template.New("form").Parse(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Local identity provider</title>
<style>
:root{color-scheme:light dark;--bg:#f4f4f2;--card:#fff;--fg:#1d1f24;--muted:#5f636c;--border:#e3e3df;--strong:#cfcfca;--accent:#4353c9}
@media (prefers-color-scheme:dark){:root{--bg:#16171a;--card:#1e2024;--fg:#ececea;--muted:#a3a6ad;--border:#2c2e33;--strong:#3a3d43;--accent:#6474e5}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:2rem 1rem;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:min(24rem,100%);background:var(--card);border:1px solid var(--border);border-radius:10px;padding:1.5rem}
h1{font-size:16px;margin:0 0 .25rem}p{margin:0 0 1.25rem;color:var(--muted);font-size:13px}
label{display:grid;gap:.25rem;margin-bottom:.75rem;font-size:13px;font-weight:500}
input{height:36px;padding:0 .625rem;border:1px solid var(--strong);border-radius:6px;background:var(--card);color:inherit;font:inherit}
input:focus{outline:2px solid var(--accent);outline-offset:-1px}
button{width:100%;height:36px;margin-top:.25rem;border:0;border-radius:6px;background:var(--accent);color:#fff;font:inherit;font-weight:500;cursor:pointer}
</style></head>
<body><main>
<h1>Local identity provider</h1>
<p>For automated tests and offline development. It signs in whoever is entered here, without a password.</p>
<form method="post">{{range $k, $v := .Params}}<input type="hidden" name="{{$k}}" value="{{$v}}">{{end}}
<label>Email<input name="email" type="email" required autocomplete="off" autofocus></label>
<label>Name<input name="name" required autocomplete="off"></label>
<button type="submit">Continue</button></form>
</main></body></html>
`))

func (p *Provider) authorize(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	q := r.Form
	redirectURI := q.Get("redirect_uri")
	switch {
	case q.Get("client_id") != p.opts.ClientID:
		http.Error(w, "unknown client", http.StatusBadRequest)
		return
	case !slices.Contains(p.opts.RedirectURIs, redirectURI):
		http.Error(w, "redirect_uri not registered", http.StatusBadRequest)
		return
	case q.Get("response_type") != "code", !slices.Contains(strings.Fields(q.Get("scope")), "openid"),
		q.Get("code_challenge_method") != "S256", q.Get("code_challenge") == "":
		http.Error(w, "this provider needs response_type=code, scope openid and an S256 code challenge", http.StatusBadRequest)
		return
	}

	var claims Claims
	switch {
	case p.opts.SignIn != nil:
		claims = p.opts.SignIn(r)
	case r.Method == http.MethodPost && q.Get("email") != "":
		email := strings.TrimSpace(q.Get("email"))
		claims = Claims{Subject: strings.ToLower(email), Email: email, EmailVerified: true, Name: strings.TrimSpace(q.Get("name"))}
	default:
		params := map[string]string{}
		for _, k := range []string{"client_id", "redirect_uri", "response_type", "scope", "state", "nonce", "code_challenge", "code_challenge_method"} {
			params[k] = q.Get(k)
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_ = form.Execute(w, struct{ Params map[string]string }{params}) // a failed write to the browser has no one to report to
		return
	}

	code := rand.Text()
	p.mu.Lock()
	p.codes[code] = grant{
		claims: claims, nonce: q.Get("nonce"), challenge: q.Get("code_challenge"),
		redirectURI: redirectURI, expires: p.now().Add(time.Minute),
	}
	p.mu.Unlock()
	back, _ := url.Parse(redirectURI) // registered, so it parses
	v := back.Query()
	v.Set("code", code)
	v.Set("state", q.Get("state"))
	back.RawQuery = v.Encode()
	http.Redirect(w, r, back.String(), http.StatusFound)
}

func (p *Provider) token(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		tokenError(w, http.StatusBadRequest, "invalid_request")
		return
	}
	id, secret, ok := r.BasicAuth()
	if !ok {
		id, secret = r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
	}
	if id != p.opts.ClientID || subtle.ConstantTimeCompare([]byte(secret), []byte(p.opts.ClientSecret)) != 1 {
		w.Header().Set("WWW-Authenticate", "Basic")
		tokenError(w, http.StatusUnauthorized, "invalid_client")
		return
	}
	if r.PostForm.Get("grant_type") != "authorization_code" {
		tokenError(w, http.StatusBadRequest, "unsupported_grant_type")
		return
	}
	code := r.PostForm.Get("code")
	p.mu.Lock()
	g, found := p.codes[code]
	delete(p.codes, code) // a code is used once
	p.mu.Unlock()
	sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
	if !found || p.now().After(g.expires) || g.redirectURI != r.PostForm.Get("redirect_uri") ||
		base64.RawURLEncoding.EncodeToString(sum[:]) != g.challenge {
		tokenError(w, http.StatusBadRequest, "invalid_grant")
		return
	}
	idToken, err := p.sign(g)
	if err != nil {
		http.Error(w, "sign token", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"access_token": rand.Text(), "token_type": "Bearer", "expires_in": 300, "id_token": idToken,
	})
}

// sign makes an RS256 JWT carrying the grant's claims.
func (p *Provider) sign(g grant) (string, error) {
	now := p.now()
	header, err := json.Marshal(map[string]string{"alg": "RS256", "typ": "JWT", "kid": p.kid})
	if err != nil {
		return "", err
	}
	claims := map[string]any{
		"iss": p.opts.Issuer, "sub": g.claims.Subject, "aud": p.opts.ClientID,
		"iat": now.Unix(), "exp": now.Add(5 * time.Minute).Unix(), "nonce": g.nonce,
		"email": g.claims.Email, "email_verified": g.claims.EmailVerified, "name": g.claims.Name,
	}
	if g.claims.HostedDomain != "" {
		claims["hd"] = g.claims.HostedDomain
	}
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	enc := base64.RawURLEncoding
	signed := enc.EncodeToString(header) + "." + enc.EncodeToString(payload)
	digest := sha256.Sum256([]byte(signed))
	sig, err := rsa.SignPKCS1v15(rand.Reader, p.key, crypto.SHA256, digest[:])
	if err != nil {
		return "", err
	}
	return signed + "." + enc.EncodeToString(sig), nil
}

func (p *Provider) jwks(w http.ResponseWriter, _ *http.Request) {
	enc := base64.RawURLEncoding
	writeJSON(w, http.StatusOK, map[string]any{"keys": []map[string]string{{
		"kty": "RSA", "use": "sig", "alg": "RS256", "kid": p.kid,
		"n": enc.EncodeToString(p.key.N.Bytes()),
		"e": enc.EncodeToString(big.NewInt(int64(p.key.E)).Bytes()),
	}}})
}

func tokenError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v) // a failed write to the client has no one to report to
}
