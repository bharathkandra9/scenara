package sidecar

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/bharathkandra9/scenara/internal/envconfig"
)

// Environment variables the desktop shell sets when it launches the sidecar.
const (
	EnvDataDir           = "SCENARA_SIDECAR_DATA_DIR"
	EnvDBBusyTimeout     = "SCENARA_SIDECAR_DB_BUSY_TIMEOUT"
	EnvListenAddr        = "SCENARA_SIDECAR_LISTEN_ADDR"
	EnvAllowedOrigins    = "SCENARA_SIDECAR_ALLOWED_ORIGINS"
	EnvMaxBodyBytes      = "SCENARA_SIDECAR_MAX_BODY_BYTES"
	EnvReadHeaderTimeout = "SCENARA_SIDECAR_READ_HEADER_TIMEOUT"
	EnvReadTimeout       = "SCENARA_SIDECAR_READ_TIMEOUT"
	EnvWriteTimeout      = "SCENARA_SIDECAR_WRITE_TIMEOUT"
	EnvIdleTimeout       = "SCENARA_SIDECAR_IDLE_TIMEOUT"
	EnvShutdownTimeout   = "SCENARA_SIDECAR_SHUTDOWN_TIMEOUT"
	EnvLogLevel          = "SCENARA_SIDECAR_LOG_LEVEL"
	EnvExitOnStdinClose  = "SCENARA_SIDECAR_EXIT_ON_STDIN_CLOSE"
	EnvSyncServer        = "SCENARA_SIDECAR_SYNC_SERVER"
	EnvSyncTimeout       = "SCENARA_SIDECAR_SYNC_TIMEOUT"
	EnvSignInTimeout     = "SCENARA_SIDECAR_SIGN_IN_TIMEOUT"
)

// Config is the sidecar's validated configuration.
type Config struct {
	// DataDir is the absolute path of the directory holding the database,
	// normally the app's data directory, which the shell supplies.
	DataDir string
	// DBBusyTimeout is how long a database write waits for another.
	DBBusyTimeout time.Duration
	// ListenAddr is a loopback IP and port. Port 0 picks a free port.
	ListenAddr string
	// AllowedOrigins are the exact origins of the shell's webview, such as
	// tauri://localhost. Browser requests from any other origin are refused.
	AllowedOrigins    []string
	MaxBodyBytes      int64
	ReadHeaderTimeout time.Duration
	ReadTimeout       time.Duration
	WriteTimeout      time.Duration
	IdleTimeout       time.Duration
	ShutdownTimeout   time.Duration
	LogLevel          slog.Level
	// ExitOnStdinClose stops the sidecar when its standard input closes,
	// which happens when the shell that launched it exits, even by crashing.
	ExitOnStdinClose bool
	// SyncServer is the server offered when signing in to sync for the
	// first time, such as https://scenara.example.com. Optional: people can
	// enter any server.
	SyncServer string
	// SyncTimeout bounds requests to the server, except live connections.
	SyncTimeout time.Duration
	// SignInTimeout is how long signing in in the browser may take.
	SignInTimeout time.Duration
}

// ErrInvalidConfig reports configuration the sidecar refuses to start with.
var ErrInvalidConfig = errors.New("sidecar: invalid configuration")

// LoadConfig reads the configuration from getenv (os.Getenv in production),
// applying defaults for anything unset, and validates it.
func LoadConfig(getenv func(string) string) (Config, error) {
	r := envconfig.New(getenv)
	cfg := Config{
		DataDir:           r.Str(EnvDataDir, ""),
		DBBusyTimeout:     r.Duration(EnvDBBusyTimeout, 5*time.Second),
		ListenAddr:        r.Str(EnvListenAddr, "127.0.0.1:0"),
		AllowedOrigins:    r.List(EnvAllowedOrigins),
		MaxBodyBytes:      r.Int64(EnvMaxBodyBytes, 16<<20),
		ReadHeaderTimeout: r.Duration(EnvReadHeaderTimeout, 5*time.Second),
		ReadTimeout:       r.Duration(EnvReadTimeout, 30*time.Second),
		WriteTimeout:      r.Duration(EnvWriteTimeout, 60*time.Second),
		IdleTimeout:       r.Duration(EnvIdleTimeout, 120*time.Second),
		ShutdownTimeout:   r.Duration(EnvShutdownTimeout, 10*time.Second),
		LogLevel:          r.Level(EnvLogLevel, slog.LevelInfo),
		ExitOnStdinClose:  r.Bool(EnvExitOnStdinClose, true),
		SyncServer:        r.Str(EnvSyncServer, ""),
		SyncTimeout:       r.Duration(EnvSyncTimeout, 30*time.Second),
		SignInTimeout:     r.Duration(EnvSignInTimeout, 10*time.Minute),
	}
	if err := errors.Join(append(r.Errs(), cfg.validate())...); err != nil {
		return Config{}, fmt.Errorf("%w: %w", ErrInvalidConfig, err)
	}
	return cfg, nil
}

func (c *Config) validate() error {
	var errs []error
	if c.DataDir == "" {
		errs = append(errs, fmt.Errorf("%s is required", EnvDataDir))
	} else if !filepath.IsAbs(c.DataDir) {
		errs = append(errs, fmt.Errorf("%s %q must be an absolute path", EnvDataDir, c.DataDir))
	}
	host, _, err := net.SplitHostPort(c.ListenAddr)
	if ip := net.ParseIP(host); err != nil || ip == nil || !ip.IsLoopback() {
		// A host name is refused too: it might not resolve to loopback.
		errs = append(errs, fmt.Errorf("%s %q must be a loopback IP address and port", EnvListenAddr, c.ListenAddr))
	}
	if len(c.AllowedOrigins) == 0 {
		errs = append(errs, fmt.Errorf("%s is required", EnvAllowedOrigins))
	}
	for i, origin := range c.AllowedOrigins {
		normalized, err := normalizeOrigin(origin)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", EnvAllowedOrigins, err))
			continue
		}
		c.AllowedOrigins[i] = normalized
	}
	if c.SyncServer != "" {
		if u, err := url.Parse(c.SyncServer); err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
			errs = append(errs, fmt.Errorf("%s %q must be an http(s) URL", EnvSyncServer, c.SyncServer))
		}
	}
	if c.MaxBodyBytes < 1 {
		errs = append(errs, fmt.Errorf("%s must be at least 1", EnvMaxBodyBytes))
	}
	for name, d := range map[string]time.Duration{
		EnvReadHeaderTimeout: c.ReadHeaderTimeout, EnvReadTimeout: c.ReadTimeout,
		EnvWriteTimeout: c.WriteTimeout, EnvIdleTimeout: c.IdleTimeout, EnvShutdownTimeout: c.ShutdownTimeout,
		EnvDBBusyTimeout: c.DBBusyTimeout, EnvSyncTimeout: c.SyncTimeout, EnvSignInTimeout: c.SignInTimeout,
	} {
		if d <= 0 {
			errs = append(errs, fmt.Errorf("%s must be positive", name))
		}
	}
	return errors.Join(errs...)
}

// normalizeOrigin accepts scheme://host[:port] only, lower-cased, so it can be
// compared exactly with the Origin header browsers send.
func normalizeOrigin(origin string) (string, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme == "" || u.Host == "" || u.User != nil ||
		(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", fmt.Errorf("origin %q must be scheme://host[:port]", origin)
	}
	return strings.ToLower(u.Scheme + "://" + u.Host), nil
}
