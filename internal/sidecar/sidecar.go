// Package sidecar is the desktop platform adapter for the Go backend: it
// serves the shared API (package httpapi) to the desktop shell that
// launched it, and to nothing else.
//
// Launch protocol:
//
//  1. The shell starts the sidecar with its configuration in the
//     environment (see config.go) and keeps the sidecar's stdin open.
//  2. The sidecar listens on a loopback port and writes one JSON line, a
//     Handshake, to stdout. The token in it is created fresh for this launch
//     and is never written anywhere else.
//  3. The shell's webview sends every request with that token.
//  4. When the shell exits, the sidecar's stdin closes and the sidecar shuts
//     down. SIGINT and SIGTERM also shut it down.
package sidecar

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/bharathkandra9/scenara/internal/httpapi"
	"github.com/bharathkandra9/scenara/internal/sidecar/remote"
	"github.com/bharathkandra9/scenara/internal/storage/imagefiles"
	"github.com/bharathkandra9/scenara/internal/storage/sqlite"
	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/spec"
)

// HandshakeProtocol is the version of the Handshake line.
const HandshakeProtocol = 1

// Handshake is the single line the sidecar writes to stdout once it is ready.
type Handshake struct {
	Protocol int    `json:"protocol"`
	URL      string `json:"url"`
	Token    string `json:"token"`
}

// Run serves the API until ctx is cancelled or parent (the shell's end of
// stdin) closes, then shuts down gracefully. It writes the Handshake to
// handshake once the listener is ready.
//
// The goroutine watching parent ends when parent closes. A blocked read on
// os.Stdin cannot be interrupted, so if Run returns for another reason that
// goroutine lives on until the process exits, which follows immediately.
func Run(ctx context.Context, cfg Config, logger *slog.Logger, handshake io.Writer, parent io.Reader) (err error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	store, err := openStore(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() {
		if closeErr := store.Close(); closeErr != nil {
			err = errors.Join(err, closeErr)
		}
	}()

	accounts, err := remote.New(remote.Config{
		DataDir: cfg.DataDir, DefaultServer: cfg.SyncServer,
		SignInTimeout: cfg.SignInTimeout, RequestTimeout: cfg.SyncTimeout,
	}, logger)
	if err != nil {
		return fmt.Errorf("open sync state: %w", err)
	}
	defer accounts.Close()

	images, err := imagefiles.Open(filepath.Join(cfg.DataDir, ImagesDir))
	if err != nil {
		return err
	}

	token := rand.Text() // 128 bits from crypto/rand
	api, err := httpapi.New(httpapi.Options{
		Logger:       logger,
		MaxBodyBytes: cfg.MaxBodyBytes,
		Workspace: workspace.NewService(store, workspace.Options{
			FormatVersions: spec.ScreenplayFormatVersions(), Now: time.Now, Images: images, Logger: logger,
		}),
		Guard: guard(token, cfg.AllowedOrigins, logger),
	})
	if err != nil {
		return fmt.Errorf("build API: %w", err)
	}
	handler := http.NewServeMux()
	handler.Handle(remote.Prefix, guard(token, cfg.AllowedOrigins, logger)(accounts.Handler()))
	handler.Handle("/", api)

	listener, err := new(net.ListenConfig).Listen(ctx, "tcp", cfg.ListenAddr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", cfg.ListenAddr, err)
	}
	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: cfg.ReadHeaderTimeout,
		ReadTimeout:       cfg.ReadTimeout,
		WriteTimeout:      cfg.WriteTimeout,
		IdleTimeout:       cfg.IdleTimeout,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
	}
	served := make(chan error, 1)
	go func() { served <- server.Serve(listener) }()

	if cfg.ExitOnStdinClose && parent != nil {
		go func() {
			// Any read error means the shell is gone, the same as EOF.
			_, err := io.Copy(io.Discard, parent)
			logger.Info("shell closed stdin; shutting down", "error", err)
			cancel()
		}()
	}

	url := "http://" + listener.Addr().String()
	if err := writeHandshake(handshake, Handshake{Protocol: HandshakeProtocol, URL: url, Token: token}); err != nil {
		cancel()
		return errors.Join(err, shutdown(server, served, cfg, logger))
	}
	logger.Info("sidecar ready", "url", url)

	select {
	case <-ctx.Done():
		return shutdown(server, served, cfg, logger)
	case err := <-served:
		return fmt.Errorf("serve: %w", err)
	}
}

// DatabaseFile is the name of the database in the data directory.
const DatabaseFile = "scenara.db"

// ImagesDir is the folder in the data directory holding projects' images.
const ImagesDir = "images"

func openStore(ctx context.Context, cfg Config) (*sqlite.Store, error) {
	// Owner-only: the database holds the user's unpublished work.
	// MkdirAll sets the mode only when it creates the directory, so a
	// directory made earlier by something else is made owner-only here.
	// (On Windows the folder is already private to the user's profile.)
	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return nil, fmt.Errorf("create data directory: %w", err)
	}
	if err := os.Chmod(cfg.DataDir, 0o700); err != nil {
		return nil, fmt.Errorf("restrict data directory: %w", err)
	}
	path := filepath.Join(cfg.DataDir, DatabaseFile)
	store, err := sqlite.Open(ctx, sqlite.Options{Path: path, BusyTimeout: cfg.DBBusyTimeout})
	if err != nil {
		return nil, fmt.Errorf("open workspace database: %w", err)
	}
	// SQLite creates its journal files with the database's mode.
	if err := os.Chmod(path, 0o600); err != nil {
		_ = store.Close() // already failing; the chmod error is the one to report
		return nil, fmt.Errorf("restrict workspace database: %w", err)
	}
	return store, nil
}

func writeHandshake(w io.Writer, h Handshake) error {
	line, err := json.Marshal(h)
	if err != nil {
		return fmt.Errorf("encode handshake: %w", err)
	}
	if _, err := w.Write(append(line, '\n')); err != nil {
		return fmt.Errorf("write handshake: %w", err)
	}
	return nil
}

// shutdown stops accepting connections and waits, up to the configured
// timeout, for requests in flight to finish.
func shutdown(server *http.Server, served <-chan error, cfg Config, logger *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancel()
	logger.Info("shutting down")
	if err := server.Shutdown(ctx); err != nil {
		return fmt.Errorf("shut down: %w", err)
	}
	if err := <-served; !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve: %w", err)
	}
	return nil
}
