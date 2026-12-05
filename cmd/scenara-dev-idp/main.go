// Command scenara-dev-idp is a sign-in provider for local development of
// the hosted service. Anyone can sign in as anyone, so it only listens on
// a loopback address. Never run it anywhere else.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/bharathkandra9/scenara/internal/auth/oidctest"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "scenara-dev-idp:", err)
		os.Exit(1)
	}
}

func run() error {
	addr := flag.String("addr", "127.0.0.1:9400", "loopback address to listen on")
	clientID := flag.String("client-id", "scenara-dev", "the client allowed to sign in")
	clientSecret := flag.String("client-secret", "", "the client's secret (required)")
	redirect := flag.String("redirect-uri", "http://localhost:1420/auth/callback", "the client's callback URL")
	flag.Parse()

	host, _, err := net.SplitHostPort(*addr)
	if ip := net.ParseIP(host); err != nil || ip == nil || !ip.IsLoopback() {
		return errors.New("-addr must be a loopback IP address and port")
	}
	if *clientSecret == "" {
		return errors.New("-client-secret is required")
	}
	provider, err := oidctest.New(oidctest.Options{
		Issuer: "http://" + *addr, ClientID: *clientID, ClientSecret: *clientSecret, RedirectURIs: []string{*redirect},
	})
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	listener, err := new(net.ListenConfig).Listen(ctx, "tcp", *addr)
	if err != nil {
		return err
	}
	server := &http.Server{Handler: provider, ReadHeaderTimeout: 5 * time.Second}
	served := make(chan error, 1)
	go func() { served <- server.Serve(listener) }()
	slog.Info("development sign-in provider ready", "issuer", "http://"+*addr)

	select {
	case err := <-served:
		return err
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return server.Shutdown(shutdownCtx)
	}
}
