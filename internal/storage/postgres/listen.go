package postgres

import (
	"context"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// UpdateListener hears about updates appended by any server instance.
type UpdateListener interface {
	// DocumentUpdated is called for each announced update, in the order
	// the database delivers them.
	DocumentUpdated(documentID string, seq int64)
	// Resync is called after the connection was lost and re-established:
	// announcements made meanwhile were missed.
	Resync()
}

// ListenUpdates delivers announcements from UpdatesChannel to l until ctx
// is cancelled. It holds one pooled connection while it runs and
// reconnects, with backoff up to maxBackoff, when the connection fails.
func (s *Store) ListenUpdates(ctx context.Context, l UpdateListener, logger *slog.Logger, maxBackoff time.Duration) {
	backoff := 100 * time.Millisecond
	for connected := false; ctx.Err() == nil; {
		err := s.listenOnce(ctx, l, func() {
			if connected {
				l.Resync()
			}
			connected = true
			backoff = 100 * time.Millisecond
		})
		if ctx.Err() != nil {
			return
		}
		logger.Warn("update notifications interrupted; reconnecting", "error", err, "retryIn", backoff)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, maxBackoff)
	}
}

// listenOnce listens on one connection until it fails. It calls ready once
// LISTEN has taken effect.
func (s *Store) listenOnce(ctx context.Context, l UpdateListener, ready func()) error {
	pooled, err := s.pool.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("acquire connection: %w", err)
	}
	// LISTEN state belongs to the session, so the connection must not go
	// back to the pool for other queries to use: take it out and close it.
	conn := pooled.Hijack()
	defer func() {
		closeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		_ = conn.Close(closeCtx) // the connection is being discarded either way
	}()
	if _, err := conn.Exec(ctx, "LISTEN "+pgx.Identifier{UpdatesChannel}.Sanitize()); err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	ready()
	for {
		n, err := conn.WaitForNotification(ctx)
		if err != nil {
			return fmt.Errorf("wait for notification: %w", err)
		}
		documentID, seq, ok := parseAnnouncement(n.Payload)
		if !ok {
			continue // not ours; nothing else should use the channel
		}
		l.DocumentUpdated(documentID, seq)
	}
}

func parseAnnouncement(payload string) (string, int64, bool) {
	documentID, seqText, ok := strings.Cut(payload, ":")
	if !ok || documentID == "" {
		return "", 0, false
	}
	seq, err := strconv.ParseInt(seqText, 10, 64)
	if err != nil || seq < 1 {
		return "", 0, false
	}
	return documentID, seq, true
}
