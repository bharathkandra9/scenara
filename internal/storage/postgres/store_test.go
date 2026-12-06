package postgres

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/bharathkandra9/scenara/internal/auth"
	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/internal/workspace/storetest"
)

// These are integration tests against a real PostgreSQL server. Set
// SCENARA_TEST_DATABASE_URL to a database the tests may create schemas
// in; each test gets its own schema, dropped afterwards. Without it the
// tests are skipped.
const testURLVar = "SCENARA_TEST_DATABASE_URL"

func open(t *testing.T) *Store {
	t.Helper()
	base := os.Getenv(testURLVar)
	if base == "" {
		t.Skipf("set %s to run PostgreSQL tests", testURLVar)
	}
	ctx := t.Context()
	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatalf("connect to %s: %v", testURLVar, err)
	}
	schema := "test_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx := context.Background()
		if _, err := admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
		if err := admin.Close(ctx); err != nil {
			t.Error(err)
		}
	})

	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	store, err := Open(ctx, Options{URL: u.String(), MaxConns: 10, Migrate: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(store.Close) // runs before the schema is dropped
	return store
}

func newUser(t *testing.T, s *Store) func(email, name string) string {
	return func(email, name string) string {
		t.Helper()
		u, err := s.UpsertUser(t.Context(), auth.Identity{Issuer: "https://idp.test", Subject: email, Email: email, Name: name}, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		return u.ID
	}
}

func TestStore(t *testing.T) {
	storetest.Run(t, storetest.Harness{
		Open: func(t *testing.T) workspace.Store { return open(t) },
		Members: func(t *testing.T, s workspace.Store) (workspace.MemberStore, func(email, name string) string) {
			store := s.(*Store)
			return store, newUser(t, store)
		},
	})
}

func TestOpenRejectsBadOptions(t *testing.T) {
	ctx := t.Context()
	if _, err := Open(ctx, Options{MaxConns: 2}); err == nil {
		t.Error("no URL accepted")
	}
	if _, err := Open(ctx, Options{URL: "postgres://localhost/x", MaxConns: 1}); err == nil {
		t.Error("one connection accepted")
	}
	_, err := Open(ctx, Options{URL: "postgres://user:hunter2@[bad", MaxConns: 2})
	if err == nil || strings.Contains(err.Error(), "hunter2") {
		t.Errorf("bad URL: %v (must not echo the password)", err)
	}
}

func TestMigrationsAreIdempotent(t *testing.T) {
	store := open(t)
	if err := migrate(t.Context(), store.pool); err != nil {
		t.Errorf("second migration run: %v", err)
	}
}

func TestOwnersSteppingDownAtOnce(t *testing.T) {
	store := open(t)
	mk := newUser(t, store)
	a, b := mk("a@example.com", "A"), mk("b@example.com", "B")
	svc := workspace.NewService(store, workspace.Options{FormatVersions: []int{1}, Now: time.Now, Members: store})
	ctxA := workspace.WithActor(t.Context(), workspace.UserActor(a))
	ctxB := workspace.WithActor(t.Context(), workspace.UserActor(b))

	for range 10 {
		p, err := svc.CreateProject(ctxA, "Shared")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.SetMember(ctxA, p.ID, "b@example.com", workspace.RoleOwner); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		errs := make([]error, 2)
		wg.Go(func() { errs[0] = svc.RemoveMember(ctxA, p.ID, a) })
		wg.Go(func() { _, errs[1] = svc.SetMember(ctxB, p.ID, "b@example.com", workspace.RoleViewer) })
		wg.Wait()
		failed := 0
		for _, err := range errs {
			if errors.Is(err, workspace.ErrInvalid) {
				failed++
			} else if err != nil && !errors.Is(err, workspace.ErrNotFound) && !errors.Is(err, workspace.ErrForbidden) {
				t.Fatal(err)
			}
		}
		members, err := store.ListMembers(t.Context(), p.ID)
		if err != nil {
			t.Fatal(err)
		}
		owners := 0
		for _, m := range members {
			if m.Role == workspace.RoleOwner {
				owners++
			}
		}
		if owners == 0 {
			t.Fatalf("both owners stepped down (errors %v)", errs)
		}
	}
}

func TestUsers(t *testing.T) {
	store := open(t)
	ctx := t.Context()
	at := time.Now()
	id := auth.Identity{Issuer: "https://idp.test", Subject: "s1", Email: "ana@example.com", Name: "Ana"}
	first, err := store.UpsertUser(ctx, id, at)
	if err != nil || first.ID == "" || first.Email != "ana@example.com" {
		t.Fatalf("create: %+v, %v", first, err)
	}
	id.Email, id.Name = "ana@new.example.com", "Ana B"
	again, err := store.UpsertUser(ctx, id, at)
	if err != nil || again.ID != first.ID || again.Email != "ana@new.example.com" || again.Name != "Ana B" {
		t.Errorf("second sign-in should update the profile: %+v, %v", again, err)
	}
	other := auth.Identity{Issuer: "https://idp.test", Subject: "s2", Email: "ANA@new.example.com", Name: "Not Ana"}
	if _, err := store.UpsertUser(ctx, other, at); !errors.Is(err, auth.ErrEmailTaken) {
		t.Errorf("email of another account: %v", err)
	}
}

func TestSessionsAndLogins(t *testing.T) {
	store := open(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Millisecond)
	user, err := store.UpsertUser(ctx, auth.Identity{Issuer: "i", Subject: "s", Email: "a@example.com", Name: "A"}, now)
	if err != nil {
		t.Fatal(err)
	}

	live, expired := []byte("live-token-hash"), []byte("old-token-hash")
	for hash, expires := range map[string]time.Time{string(live): now.Add(time.Hour), string(expired): now.Add(-time.Second)} {
		if err := store.CreateSession(ctx, auth.Session{TokenHash: []byte(hash), UserID: user.ID, CreatedAt: now, ExpiresAt: expires}); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := store.SessionUser(ctx, live, now); err != nil || got.ID != user.ID {
		t.Errorf("live session: %+v, %v", got, err)
	}
	if _, err := store.SessionUser(ctx, expired, now); !errors.Is(err, auth.ErrNotFound) {
		t.Errorf("expired session: %v", err)
	}
	if err := store.DeleteSession(ctx, live); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SessionUser(ctx, live, now); !errors.Is(err, auth.ErrNotFound) {
		t.Errorf("deleted session: %v", err)
	}

	login := auth.Login{StateHash: []byte("state"), Verifier: "v", Nonce: "n", ReturnTo: "/p", ExpiresAt: now.Add(time.Minute)}
	if err := store.CreateLogin(ctx, login); err != nil {
		t.Fatal(err)
	}
	got, err := store.TakeLogin(ctx, login.StateHash, now)
	if err != nil || got.Verifier != "v" || got.Nonce != "n" || got.ReturnTo != "/p" || !got.ExpiresAt.Equal(login.ExpiresAt) {
		t.Errorf("take login: %+v, %v", got, err)
	}
	if _, err := store.TakeLogin(ctx, login.StateHash, now); !errors.Is(err, auth.ErrNotFound) {
		t.Errorf("a login is used once: %v", err)
	}
	stale := auth.Login{StateHash: []byte("stale"), Verifier: "v", Nonce: "n", ReturnTo: "/", ExpiresAt: now.Add(-time.Second)}
	if err := store.CreateLogin(ctx, stale); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TakeLogin(ctx, stale.StateHash, now); !errors.Is(err, auth.ErrNotFound) {
		t.Errorf("expired login: %v", err)
	}

	desktop := auth.Login{
		StateHash: []byte("desktop"), Verifier: "v", Nonce: "n", ReturnTo: "/", ExpiresAt: now.Add(time.Minute),
		Desktop: &auth.DesktopLogin{RedirectURI: "http://127.0.0.1:1/callback", State: "app", Challenge: "c"},
	}
	if err := store.CreateLogin(ctx, desktop); err != nil {
		t.Fatal(err)
	}
	if got, err := store.TakeLogin(ctx, desktop.StateHash, now); err != nil || got.Desktop == nil || *got.Desktop != *desktop.Desktop {
		t.Errorf("take desktop login: %+v, %v", got, err)
	}
	if got.Desktop != nil {
		t.Error("a web login came back as a desktop one")
	}

	grant := auth.DesktopGrant{CodeHash: []byte("code"), UserID: user.ID, Challenge: "c", ExpiresAt: now.Add(time.Minute)}
	if err := store.CreateDesktopGrant(ctx, grant); err != nil {
		t.Fatal(err)
	}
	if g, err := store.TakeDesktopGrant(ctx, grant.CodeHash, now); err != nil || g.UserID != user.ID || g.Challenge != "c" {
		t.Errorf("take grant: %+v, %v", g, err)
	}
	if _, err := store.TakeDesktopGrant(ctx, grant.CodeHash, now); !errors.Is(err, auth.ErrNotFound) {
		t.Errorf("a grant is used once: %v", err)
	}
	staleGrant := auth.DesktopGrant{CodeHash: []byte("old"), UserID: user.ID, Challenge: "c", ExpiresAt: now.Add(-time.Second)}
	if err := store.CreateDesktopGrant(ctx, staleGrant); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TakeDesktopGrant(ctx, staleGrant.CodeHash, now); !errors.Is(err, auth.ErrNotFound) {
		t.Errorf("expired grant: %v", err)
	}

	if err := store.DeleteExpired(ctx, now); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := store.pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM sessions) + (SELECT count(*) FROM logins)").Scan(&left); err != nil || left != 0 {
		t.Errorf("%d expired rows left (%v)", left, err)
	}
}

type recorder struct {
	mu      sync.Mutex
	updates []string
	resyncs int
	changed chan struct{}
}

func (r *recorder) DocumentUpdated(documentID string, seq int64) {
	r.mu.Lock()
	r.updates = append(r.updates, documentID)
	r.mu.Unlock()
	r.changed <- struct{}{}
}

func (r *recorder) Resync() {
	r.mu.Lock()
	r.resyncs++
	r.mu.Unlock()
	r.changed <- struct{}{}
}

func TestListenUpdatesAndReconnect(t *testing.T) {
	store := open(t)
	mk := newUser(t, store)
	svc := workspace.NewService(store, workspace.Options{FormatVersions: []int{1}, Now: time.Now, Members: store})
	ctx := workspace.WithActor(t.Context(), workspace.UserActor(mk("a@example.com", "A")))
	p, err := svc.CreateProject(ctx, "P")
	if err != nil {
		t.Fatal(err)
	}
	d, err := svc.CreateDocument(ctx, p.ID, workspace.KindScreenplay, "D")
	if err != nil {
		t.Fatal(err)
	}

	rec := &recorder{changed: make(chan struct{}, 16)}
	listenCtx, stop := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		store.ListenUpdates(listenCtx, rec, slog.New(slog.DiscardHandler), 200*time.Millisecond)
	}()
	defer func() { stop(); <-done }()

	// Notifications only reach a session after its LISTEN, so keep
	// appending until one arrives.
	waitFor(t, rec, func() bool { return len(rec.updates) > 0 }, func() {
		if _, err := svc.AppendUpdate(ctx, d.ID, []byte("u")); err != nil {
			t.Fatal(err)
		}
	})
	if rec.updates[0] != d.ID {
		t.Errorf("announced %q, want %q", rec.updates[0], d.ID)
	}

	if _, err := store.pool.Exec(t.Context(),
		`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
		 WHERE pid <> pg_backend_pid() AND query LIKE 'LISTEN %'`); err != nil {
		t.Fatal(err)
	}
	waitFor(t, rec, func() bool { return rec.resyncs > 0 }, func() {})
}

// waitFor calls poke until cond holds, failing after a few seconds.
func waitFor(t *testing.T, rec *recorder, cond func() bool, poke func()) {
	t.Helper()
	deadline := time.After(5 * time.Second)
	for {
		rec.mu.Lock()
		ok := cond()
		rec.mu.Unlock()
		if ok {
			return
		}
		poke()
		select {
		case <-rec.changed:
		case <-time.After(100 * time.Millisecond):
		case <-deadline:
			t.Fatal("timed out")
		}
	}
}

func TestParseAnnouncement(t *testing.T) {
	for payload, ok := range map[string]bool{
		"doc:12": true, "doc:0": false, "doc:-1": false, ":5": false, "doc": false, "doc:x": false,
	} {
		if _, _, got := parseAnnouncement(payload); got != ok {
			t.Errorf("%q: ok = %v, want %v", payload, got, ok)
		}
	}
}
