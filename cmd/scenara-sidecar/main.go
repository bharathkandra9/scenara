// Command scenara-sidecar is the Go backend packaged with the desktop app.
// The desktop shell launches it; see package sidecar for the protocol.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/bharathkandra9/scenara/internal/sidecar"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "scenara-sidecar:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := sidecar.LoadConfig(os.Getenv)
	if err != nil {
		return err
	}
	// Logs go to stderr: stdout carries only the handshake line.
	logger := slog.New(slog.NewJSONHandler(os.Stderr, &slog.HandlerOptions{Level: cfg.LogLevel}))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return sidecar.Run(ctx, cfg, logger, os.Stdout, os.Stdin)
}
