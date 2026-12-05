package sidecar

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"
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
}

// ErrInvalidConfig reports configuration the sidecar refuses to start with.
var ErrInvalidConfig = errors.New("sidecar: invalid configuration")

// LoadConfig reads the configuration from getenv (os.Getenv in production),
// applying defaults for anything unset, and validates it.
func LoadConfig(getenv func(string) string) (Config, error) {
	r := reader{getenv: getenv}
	cfg := Config{
		DataDir:           r.str(EnvDataDir, ""),
		DBBusyTimeout:     r.duration(EnvDBBusyTimeout, 5*time.Second),
		ListenAddr:        r.str(EnvListenAddr, "127.0.0.1:0"),
		AllowedOrigins:    r.list(EnvAllowedOrigins),
		MaxBodyBytes:      r.int64(EnvMaxBodyBytes, 16<<20),
		ReadHeaderTimeout: r.duration(EnvReadHeaderTimeout, 5*time.Second),
		ReadTimeout:       r.duration(EnvReadTimeout, 30*time.Second),
		WriteTimeout:      r.duration(EnvWriteTimeout, 60*time.Second),
		IdleTimeout:       r.duration(EnvIdleTimeout, 120*time.Second),
		ShutdownTimeout:   r.duration(EnvShutdownTimeout, 10*time.Second),
		LogLevel:          r.level(EnvLogLevel, slog.LevelInfo),
		ExitOnStdinClose:  r.bool(EnvExitOnStdinClose, true),
	}
	if err := errors.Join(append(r.errs, cfg.validate())...); err != nil {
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
	if c.MaxBodyBytes < 1 {
		errs = append(errs, fmt.Errorf("%s must be at least 1", EnvMaxBodyBytes))
	}
	for name, d := range map[string]time.Duration{
		EnvReadHeaderTimeout: c.ReadHeaderTimeout, EnvReadTimeout: c.ReadTimeout,
		EnvWriteTimeout: c.WriteTimeout, EnvIdleTimeout: c.IdleTimeout, EnvShutdownTimeout: c.ShutdownTimeout,
		EnvDBBusyTimeout: c.DBBusyTimeout,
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

// reader parses environment values, collecting every problem rather than
// stopping at the first.
type reader struct {
	getenv func(string) string
	errs   []error
}

func (r *reader) raw(name string) (string, bool) {
	v := strings.TrimSpace(r.getenv(name))
	return v, v != ""
}

func (r *reader) str(name, fallback string) string {
	if v, ok := r.raw(name); ok {
		return v
	}
	return fallback
}

func (r *reader) list(name string) []string {
	v, ok := r.raw(name)
	if !ok {
		return nil
	}
	var items []string
	for item := range strings.SplitSeq(v, ",") {
		if item = strings.TrimSpace(item); item != "" {
			items = append(items, item)
		}
	}
	return items
}

func (r *reader) int64(name string, fallback int64) int64 {
	v, ok := r.raw(name)
	if !ok {
		return fallback
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s %q is not an integer", name, v))
	}
	return n
}

func (r *reader) duration(name string, fallback time.Duration) time.Duration {
	v, ok := r.raw(name)
	if !ok {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s %q is not a duration such as 30s", name, v))
	}
	return d
}

func (r *reader) bool(name string, fallback bool) bool {
	v, ok := r.raw(name)
	if !ok {
		return fallback
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s %q is not true or false", name, v))
	}
	return b
}

func (r *reader) level(name string, fallback slog.Level) slog.Level {
	v, ok := r.raw(name)
	if !ok {
		return fallback
	}
	var level slog.Level
	if err := level.UnmarshalText([]byte(v)); err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s %q is not debug, info, warn or error", name, v))
	}
	return level
}
