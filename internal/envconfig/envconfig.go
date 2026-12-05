// Package envconfig reads configuration from environment variables,
// collecting every problem instead of stopping at the first, so a
// misconfigured service reports all its mistakes at once.
package envconfig

import (
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"
)

// Reader parses environment values. Each method returns the fallback when
// the variable is unset or blank, and records an error when it is malformed.
type Reader struct {
	getenv func(string) string
	errs   []error
}

// New returns a Reader over getenv (os.Getenv in production).
func New(getenv func(string) string) *Reader { return &Reader{getenv: getenv} }

// Errs returns the problems found so far.
func (r *Reader) Errs() []error { return r.errs }

// Fail records a problem found while validating values.
func (r *Reader) Fail(err error) { r.errs = append(r.errs, err) }

func (r *Reader) raw(name string) (string, bool) {
	v := strings.TrimSpace(r.getenv(name))
	return v, v != ""
}

// Str reads a string.
func (r *Reader) Str(name, fallback string) string {
	if v, ok := r.raw(name); ok {
		return v
	}
	return fallback
}

// List reads a comma-separated list, dropping blank items.
func (r *Reader) List(name string) []string {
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

// Int64 reads a base-10 integer.
func (r *Reader) Int64(name string, fallback int64) int64 {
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

// Duration reads a Go duration such as 30s.
func (r *Reader) Duration(name string, fallback time.Duration) time.Duration {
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

// Bool reads true or false.
func (r *Reader) Bool(name string, fallback bool) bool {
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

// Level reads a log level: debug, info, warn or error.
func (r *Reader) Level(name string, fallback slog.Level) slog.Level {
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
