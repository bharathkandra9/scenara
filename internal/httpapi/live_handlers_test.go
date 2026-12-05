package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/bharathkandra9/scenara/internal/live"
)

type liveFixture struct {
	hub        *live.Hub
	base       string // ws://host:port
	documentID string
}

func (f liveFixture) url(documentID string) string {
	return f.base + "/api/v1/documents/" + documentID + "/live"
}

func liveServer(t *testing.T, maxDuration time.Duration) liveFixture {
	t.Helper()
	hub := live.NewHub()
	h := newTestAPI(t, Options{Live: &LiveOptions{Hub: hub, PingInterval: time.Second, MaxDuration: maxDuration}})
	_, d := createProjectAndDocument(t, h)
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return liveFixture{hub: hub, base: "ws" + strings.TrimPrefix(srv.URL, "http"), documentID: d.ID}
}

func dial(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	conn, resp, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	if resp.Body != nil {
		_ = resp.Body.Close() // a 101 response has no body to read
	}
	t.Cleanup(func() { _ = conn.CloseNow() }) // already closed in most tests
	return conn
}

func waitForSubscribers(t *testing.T, hub *live.Hub, n int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for hub.Subscribers() != n {
		if time.Now().After(deadline) {
			t.Fatalf("%d subscribers, want %d", hub.Subscribers(), n)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestLiveAnnouncesUpdates(t *testing.T) {
	f := liveServer(t, time.Minute)
	hub := f.hub
	conn := dial(t, f.url(f.documentID))
	waitForSubscribers(t, hub, 1)

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	hub.DocumentUpdated(f.documentID, 7)
	var m liveMessage
	if err := wsjson.Read(ctx, conn, &m); err != nil || m.Type != "updated" || m.LatestSeq != 7 {
		t.Fatalf("message %+v, %v", m, err)
	}
	hub.Resync()
	if err := wsjson.Read(ctx, conn, &m); err != nil || m.Type != "resync" {
		t.Fatalf("message %+v, %v", m, err)
	}

	if err := conn.Close(websocket.StatusNormalClosure, ""); err != nil {
		t.Fatal(err)
	}
	waitForSubscribers(t, hub, 0)
}

func TestLiveAsksClientsToReconnect(t *testing.T) {
	f := liveServer(t, 100*time.Millisecond)
	conn := dial(t, f.url(f.documentID))
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	_, _, err := conn.Read(ctx)
	if got := websocket.CloseStatus(err); got != liveCloseRenew {
		t.Errorf("close status %d (%v), want %d", got, err, liveCloseRenew)
	}
}

func TestLiveChecksAccessBeforeUpgrading(t *testing.T) {
	f := liveServer(t, time.Minute)
	missing := f.url("0190f3c4-0000-7000-8000-000000000000")
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	_, resp, err := websocket.Dial(ctx, missing, nil)
	if err == nil || resp == nil || resp.StatusCode != http.StatusNotFound {
		t.Errorf("missing document: %v, %+v", err, resp)
	}
}

func TestLiveIsOffWithoutAHub(t *testing.T) {
	h := newTestAPI(t, Options{})
	_, d := createProjectAndDocument(t, h)
	r := do(t, h, http.MethodGet, "/api/v1/documents/"+d.ID+"/live", "")
	if r.status != http.StatusNotFound {
		t.Errorf("%d %s", r.status, r.body)
	}
}

func TestLiveOptionsAreValidated(t *testing.T) {
	_, err := New(Options{Logger: slog.New(slog.DiscardHandler), MaxBodyBytes: 1, Workspace: newTestWorkspace(t), Live: &LiveOptions{Hub: live.NewHub()}})
	if !errors.Is(err, ErrInvalidOptions) {
		t.Errorf("err = %v", err)
	}
}
