package server

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/bharathkandra9/scenara/internal/auth"
	"github.com/bharathkandra9/scenara/internal/envconfig"
)

// Environment variables the hosted service reads.
const (
	EnvListenAddr             = "SCENARA_SERVER_LISTEN_ADDR"
	EnvPublicURL              = "SCENARA_SERVER_PUBLIC_URL"
	EnvDatabaseURL            = "SCENARA_SERVER_DATABASE_URL"
	EnvDatabaseMaxConns       = "SCENARA_SERVER_DATABASE_MAX_CONNS"
	EnvMigrate                = "SCENARA_SERVER_MIGRATE"
	EnvOIDCIssuer             = "SCENARA_SERVER_OIDC_ISSUER"
	EnvOIDCClientID           = "SCENARA_SERVER_OIDC_CLIENT_ID"
	EnvOIDCClientSecret       = "SCENARA_SERVER_OIDC_CLIENT_SECRET"
	EnvOIDCClientSecretFile   = "SCENARA_SERVER_OIDC_CLIENT_SECRET_FILE"
	EnvOIDCScopes             = "SCENARA_SERVER_OIDC_SCOPES"
	EnvOIDCTimeout            = "SCENARA_SERVER_OIDC_TIMEOUT"
	EnvOIDCProviderName       = "SCENARA_SERVER_OIDC_PROVIDER_NAME"
	EnvAllowedEmailDomains    = "SCENARA_SERVER_ALLOWED_EMAIL_DOMAINS"
	EnvRequireVerifiedEmail   = "SCENARA_SERVER_REQUIRE_VERIFIED_EMAIL"
	EnvSessionTTL             = "SCENARA_SERVER_SESSION_TTL"
	EnvDesktopSessionTTL      = "SCENARA_SERVER_DESKTOP_SESSION_TTL"
	EnvLoginTTL               = "SCENARA_SERVER_LOGIN_TTL"
	EnvSessionCleanupInterval = "SCENARA_SERVER_SESSION_CLEANUP_INTERVAL"
	EnvWebDir                 = "SCENARA_SERVER_WEB_DIR"
	EnvMaxBodyBytes           = "SCENARA_SERVER_MAX_BODY_BYTES"
	EnvMaxAnonymousBodyBytes  = "SCENARA_SERVER_MAX_ANONYMOUS_BODY_BYTES"
	EnvMaxUpdateBytes         = "SCENARA_SERVER_MAX_UPDATE_BYTES"
	EnvMaxLogBytes            = "SCENARA_SERVER_MAX_LOG_BYTES"
	EnvMaxHeaderBytes         = "SCENARA_SERVER_MAX_HEADER_BYTES"
	EnvReadHeaderTimeout      = "SCENARA_SERVER_READ_HEADER_TIMEOUT"
	EnvReadTimeout            = "SCENARA_SERVER_READ_TIMEOUT"
	EnvWriteTimeout           = "SCENARA_SERVER_WRITE_TIMEOUT"
	EnvIdleTimeout            = "SCENARA_SERVER_IDLE_TIMEOUT"
	EnvShutdownTimeout        = "SCENARA_SERVER_SHUTDOWN_TIMEOUT"
	EnvLivePingInterval       = "SCENARA_SERVER_LIVE_PING_INTERVAL"
	EnvLiveMaxDuration        = "SCENARA_SERVER_LIVE_MAX_DURATION"
	EnvNotifyMaxBackoff       = "SCENARA_SERVER_NOTIFY_MAX_BACKOFF"
	EnvLogLevel               = "SCENARA_SERVER_LOG_LEVEL"
)

// Config is the hosted service's validated configuration.
type Config struct {
	// ListenAddr is the address to listen on, such as :8080.
	ListenAddr string
	// PublicURL is where people reach the site (scheme and host only).
	// Sign-in callbacks and same-origin checks use it.
	PublicURL *url.URL
	// DatabaseURL is the PostgreSQL connection string. It may hold a
	// password, so it is never logged.
	DatabaseURL      string
	DatabaseMaxConns int32
	// Migrate applies pending database migrations at start-up.
	Migrate bool

	OIDCIssuer       string
	OIDCClientID     string
	OIDCClientSecret string
	OIDCScopes       []string
	OIDCTimeout      time.Duration
	// OIDCProviderName is what the sign-in button calls the provider. It
	// defaults to "Google" when the issuer is Google.
	OIDCProviderName string
	// AllowedEmailDomains limits sign-in to these organisations. With
	// Google they are Workspace domains, checked against the account's hd
	// claim. Empty allows any account; set it when the provider is public.
	AllowedEmailDomains  []string
	RequireVerifiedEmail bool
	SessionTTL           time.Duration
	// DesktopSessionTTL is how long the desktop app stays signed in.
	DesktopSessionTTL time.Duration
	LoginTTL          time.Duration
	// SessionCleanupInterval is how often expired sessions are deleted.
	SessionCleanupInterval time.Duration

	// WebDir is the built web app (web/dist) to serve at /. Optional: when
	// empty, only the API and sign-in are served.
	WebDir string

	MaxBodyBytes int64
	// MaxAnonymousBodyBytes caps bodies on the routes that need no
	// sign-in, which anyone can call.
	MaxAnonymousBodyBytes int64
	// MaxUpdateBytes caps one document update, and MaxLogBytes a
	// document's uncompacted update log.
	MaxUpdateBytes    int64
	MaxLogBytes       int64
	MaxHeaderBytes    int
	ReadHeaderTimeout time.Duration
	ReadTimeout       time.Duration
	WriteTimeout      time.Duration
	IdleTimeout       time.Duration
	ShutdownTimeout   time.Duration
	LivePingInterval  time.Duration
	LiveMaxDuration   time.Duration
	// NotifyMaxBackoff caps the wait between attempts to reconnect the
	// database connection that carries update announcements.
	NotifyMaxBackoff time.Duration
	LogLevel         slog.Level
}

// ErrInvalidConfig reports configuration the service refuses to start with.
var ErrInvalidConfig = errors.New("server: invalid configuration")

// LoadConfig reads the configuration from getenv (os.Getenv in production),
// applying defaults for anything unset, and validates it. readFile
// (os.ReadFile) reads the client secret when it is given as a file.
func LoadConfig(getenv func(string) string, readFile func(string) ([]byte, error)) (Config, error) {
	r := envconfig.New(getenv)
	cfg := Config{
		ListenAddr:             r.Str(EnvListenAddr, ":8080"),
		DatabaseURL:            r.Str(EnvDatabaseURL, ""),
		DatabaseMaxConns:       int32(r.Int64(EnvDatabaseMaxConns, 20)),
		Migrate:                r.Bool(EnvMigrate, true),
		OIDCIssuer:             r.Str(EnvOIDCIssuer, ""),
		OIDCClientID:           r.Str(EnvOIDCClientID, ""),
		OIDCScopes:             strings.Fields(r.Str(EnvOIDCScopes, "openid email profile")),
		OIDCTimeout:            r.Duration(EnvOIDCTimeout, 10*time.Second),
		OIDCProviderName:       r.Str(EnvOIDCProviderName, ""),
		RequireVerifiedEmail:   r.Bool(EnvRequireVerifiedEmail, true),
		SessionTTL:             r.Duration(EnvSessionTTL, 7*24*time.Hour),
		DesktopSessionTTL:      r.Duration(EnvDesktopSessionTTL, 90*24*time.Hour),
		LoginTTL:               r.Duration(EnvLoginTTL, 10*time.Minute),
		SessionCleanupInterval: r.Duration(EnvSessionCleanupInterval, time.Hour),
		WebDir:                 r.Str(EnvWebDir, ""),
		MaxBodyBytes:           r.Int64(EnvMaxBodyBytes, 16<<20),
		MaxAnonymousBodyBytes:  r.Int64(EnvMaxAnonymousBodyBytes, 2<<20),
		MaxUpdateBytes:         r.Int64(EnvMaxUpdateBytes, 4<<20),
		MaxLogBytes:            r.Int64(EnvMaxLogBytes, 64<<20),
		MaxHeaderBytes:         int(r.Int64(EnvMaxHeaderBytes, 16<<10)),
		ReadHeaderTimeout:      r.Duration(EnvReadHeaderTimeout, 5*time.Second),
		ReadTimeout:            r.Duration(EnvReadTimeout, 30*time.Second),
		WriteTimeout:           r.Duration(EnvWriteTimeout, 60*time.Second),
		IdleTimeout:            r.Duration(EnvIdleTimeout, 120*time.Second),
		ShutdownTimeout:        r.Duration(EnvShutdownTimeout, 20*time.Second),
		LivePingInterval:       r.Duration(EnvLivePingInterval, 30*time.Second),
		LiveMaxDuration:        r.Duration(EnvLiveMaxDuration, time.Hour),
		NotifyMaxBackoff:       r.Duration(EnvNotifyMaxBackoff, 30*time.Second),
		LogLevel:               r.Level(EnvLogLevel, slog.LevelInfo),
	}
	for _, d := range r.List(EnvAllowedEmailDomains) {
		cfg.AllowedEmailDomains = append(cfg.AllowedEmailDomains, strings.ToLower(strings.TrimPrefix(d, "@")))
	}
	if cfg.OIDCProviderName == "" && cfg.Google() {
		cfg.OIDCProviderName = "Google"
	}
	cfg.PublicURL = publicURL(r, r.Str(EnvPublicURL, ""))
	cfg.OIDCClientSecret = clientSecret(r, readFile)
	if err := errors.Join(append(r.Errs(), cfg.validate())...); err != nil {
		return Config{}, fmt.Errorf("%w: %w", ErrInvalidConfig, err)
	}
	return cfg, nil
}

func publicURL(r *envconfig.Reader, raw string) *url.URL {
	if raw == "" {
		r.Fail(fmt.Errorf("%s is required", EnvPublicURL))
		return nil
	}
	u, err := url.Parse(strings.TrimSuffix(raw, "/"))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" ||
		u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		r.Fail(fmt.Errorf("%s %q must be http(s)://host[:port] with no path", EnvPublicURL, raw))
		return nil
	}
	u.Host = strings.ToLower(u.Host)
	// Over plain http, cookies cannot be marked Secure, so it is only for a
	// server on this computer.
	if ip := net.ParseIP(u.Hostname()); u.Scheme == "http" && u.Hostname() != "localhost" && (ip == nil || !ip.IsLoopback()) {
		r.Fail(fmt.Errorf("%s %q must use https unless the host is localhost or a loopback address", EnvPublicURL, raw))
		return nil
	}
	return u
}

// clientSecret takes the secret from its variable or, preferably, from a
// file, such as a mounted secret, so it stays out of the environment.
func clientSecret(r *envconfig.Reader, readFile func(string) ([]byte, error)) string {
	direct, file := r.Str(EnvOIDCClientSecret, ""), r.Str(EnvOIDCClientSecretFile, "")
	switch {
	case direct != "" && file != "":
		r.Fail(fmt.Errorf("set %s or %s, not both", EnvOIDCClientSecret, EnvOIDCClientSecretFile))
	case file != "":
		data, err := readFile(file)
		if err != nil {
			r.Fail(fmt.Errorf("%s: read %q: %w", EnvOIDCClientSecretFile, file, err))
			return ""
		}
		return strings.TrimSpace(string(data))
	case direct != "":
		return direct
	default:
		r.Fail(fmt.Errorf("%s or %s is required", EnvOIDCClientSecret, EnvOIDCClientSecretFile))
	}
	return ""
}

func (c *Config) validate() error {
	var errs []error
	if c.DatabaseURL == "" {
		errs = append(errs, fmt.Errorf("%s is required", EnvDatabaseURL))
	}
	if c.DatabaseMaxConns < 2 {
		errs = append(errs, fmt.Errorf("%s must be at least 2", EnvDatabaseMaxConns))
	}
	if c.OIDCIssuer == "" {
		errs = append(errs, fmt.Errorf("%s is required", EnvOIDCIssuer))
	} else if u, err := url.Parse(c.OIDCIssuer); err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		errs = append(errs, fmt.Errorf("%s %q must be an http(s) URL", EnvOIDCIssuer, c.OIDCIssuer))
	}
	if c.OIDCClientID == "" {
		errs = append(errs, fmt.Errorf("%s is required", EnvOIDCClientID))
	}
	for _, d := range c.AllowedEmailDomains {
		if !auth.ValidDomain(d) {
			errs = append(errs, fmt.Errorf("%s: %q is not a domain such as example.com", EnvAllowedEmailDomains, d))
		}
	}
	if len(c.OIDCProviderName) > 40 {
		errs = append(errs, fmt.Errorf("%s must be at most 40 characters", EnvOIDCProviderName))
	}
	if !slices.Contains(c.OIDCScopes, "openid") || !slices.Contains(c.OIDCScopes, "email") {
		errs = append(errs, fmt.Errorf(`%s must include "openid" and "email"`, EnvOIDCScopes))
	}
	if c.WebDir != "" && !filepath.IsAbs(c.WebDir) {
		errs = append(errs, fmt.Errorf("%s %q must be an absolute path", EnvWebDir, c.WebDir))
	}
	for name, n := range map[string]int64{
		EnvMaxBodyBytes: c.MaxBodyBytes, EnvMaxAnonymousBodyBytes: c.MaxAnonymousBodyBytes,
		EnvMaxUpdateBytes: c.MaxUpdateBytes, EnvMaxLogBytes: c.MaxLogBytes, EnvMaxHeaderBytes: int64(c.MaxHeaderBytes),
	} {
		if n < 1 {
			errs = append(errs, fmt.Errorf("%s must be at least 1", name))
		}
	}
	if c.MaxUpdateBytes > c.MaxBodyBytes || c.MaxUpdateBytes > c.MaxLogBytes {
		errs = append(errs, fmt.Errorf("%s must not exceed %s or %s", EnvMaxUpdateBytes, EnvMaxBodyBytes, EnvMaxLogBytes))
	}
	// Membership is granted by email, so a domain restriction only holds
	// if the provider vouches for the address.
	if len(c.AllowedEmailDomains) > 0 && !c.RequireVerifiedEmail && !c.Google() {
		errs = append(errs, fmt.Errorf("%s needs %s=true with this identity provider", EnvAllowedEmailDomains, EnvRequireVerifiedEmail))
	}
	for name, d := range map[string]time.Duration{
		EnvOIDCTimeout: c.OIDCTimeout, EnvSessionTTL: c.SessionTTL, EnvDesktopSessionTTL: c.DesktopSessionTTL, EnvLoginTTL: c.LoginTTL,
		EnvSessionCleanupInterval: c.SessionCleanupInterval, EnvReadHeaderTimeout: c.ReadHeaderTimeout,
		EnvReadTimeout: c.ReadTimeout, EnvWriteTimeout: c.WriteTimeout, EnvIdleTimeout: c.IdleTimeout,
		EnvShutdownTimeout: c.ShutdownTimeout, EnvLivePingInterval: c.LivePingInterval,
		EnvLiveMaxDuration: c.LiveMaxDuration, EnvNotifyMaxBackoff: c.NotifyMaxBackoff,
	} {
		if d <= 0 {
			errs = append(errs, fmt.Errorf("%s must be positive", name))
		}
	}
	return errors.Join(errs...)
}

// Google reports whether the identity provider is Google.
func (c Config) Google() bool { return strings.TrimSuffix(c.OIDCIssuer, "/") == auth.GoogleIssuer }
