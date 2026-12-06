package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/bharathkandra9/scenara/internal/live"
)

// liveMessage is sent to a client watching a document (api/openapi.yaml,
// LiveMessage).
type liveMessage struct {
	// Type is "updated" (fetch updates after your cursor; LatestSeq is the
	// newest) or "resync" (announcements may have been missed: fetch anyway).
	Type      string `json:"type"`
	LatestSeq int64  `json:"latestSeq,omitempty"`
}

// liveCloseRenew is the close code for a connection that reached its
// maximum duration. The client reconnects, which checks its sign-in again.
const liveCloseRenew websocket.StatusCode = 4000

// watchDocument upgrades to a WebSocket and announces the document's new
// updates until the client leaves, loses access, or the connection reaches
// its maximum duration. The client sends nothing; updates still go through
// POST /updates.
func (a *api) watchDocument(w http.ResponseWriter, r *http.Request) error {
	if a.live == nil {
		return &apiError{status: http.StatusNotFound, code: codeNotFound, message: "live updates are not available on this server"}
	}
	documentID := r.PathValue("documentId")
	if err := a.workspace.WatchDocument(r.Context(), documentID); err != nil {
		return workspaceError(err)
	}
	// The server's read and write timeouts are for ordinary requests; this
	// connection is meant to stay open.
	rc := http.NewResponseController(w)
	if err := errors.Join(rc.SetReadDeadline(time.Time{}), rc.SetWriteDeadline(time.Time{})); err != nil {
		return err
	}
	// The origin was checked by the platform's middleware before this.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		a.logger.InfoContext(r.Context(), "websocket upgrade failed", "error", err)
		return nil // Accept has written the response
	}
	sub := a.live.hub.Subscribe(documentID)
	defer sub.Close()

	status, reason := a.serveLive(conn.CloseRead(r.Context()), r, conn, sub, documentID)
	if err := conn.Close(status, reason); err != nil {
		a.logger.DebugContext(r.Context(), "close websocket", "error", err)
	}
	return nil
}

func (a *api) serveLive(ctx context.Context, r *http.Request, conn *websocket.Conn, sub *live.Subscription, documentID string) (websocket.StatusCode, string) {
	ping := time.NewTicker(a.live.pingInterval)
	defer ping.Stop()
	renew := time.NewTimer(a.live.maxDuration)
	defer renew.Stop()
	send := func(m liveMessage) error {
		ctx, cancel := context.WithTimeout(ctx, a.live.pingInterval)
		defer cancel()
		return wsjson.Write(ctx, conn, m)
	}
	for {
		select {
		case <-ctx.Done():
			return websocket.StatusGoingAway, ""
		case <-renew.C:
			return liveCloseRenew, "reconnect"
		case e, ok := <-sub.C:
			if !ok {
				return websocket.StatusServiceRestart, "server shutting down"
			}
			m := liveMessage{Type: "updated", LatestSeq: e.LatestSeq}
			if e.Resync {
				m = liveMessage{Type: "resync"}
			}
			if err := send(m); err != nil {
				return websocket.StatusGoingAway, ""
			}
		case <-ping.C:
			// The session and access can both end while connected: check
			// them again.
			if a.live.stillSignedIn != nil && !a.live.stillSignedIn(r.WithContext(ctx)) {
				return websocket.StatusPolicyViolation, "signed out"
			}
			if err := a.workspace.WatchDocument(ctx, documentID); err != nil {
				return websocket.StatusPolicyViolation, "access ended"
			}
			pingCtx, cancel := context.WithTimeout(ctx, a.live.pingInterval)
			err := conn.Ping(pingCtx)
			cancel()
			if err != nil {
				return websocket.StatusGoingAway, ""
			}
		}
	}
}
