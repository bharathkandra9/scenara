package sqlite

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/internal/workspace/storetest"
)

// These are integration tests against a real SQLite file in a temporary
// directory. The behaviour every store shares is tested by storetest.

func open(t *testing.T, path string) *Store {
	t.Helper()
	store, err := Open(t.Context(), Options{Path: path, BusyTimeout: 5 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Error(err)
		}
	})
	return store
}

func service(store *Store) *workspace.Service {
	return workspace.NewService(store, workspace.Options{FormatVersions: []int{1}, Now: time.Now})
}

var local = workspace.LocalActor()

func TestStore(t *testing.T) {
	storetest.Run(t, storetest.Harness{
		Open: func(t *testing.T) workspace.Store { return open(t, filepath.Join(t.TempDir(), "scenara.db")) },
	})
}

func TestOpenRejectsBadOptions(t *testing.T) {
	for name, opts := range map[string]Options{
		"no path":         {BusyTimeout: time.Second},
		"no busy timeout": {Path: filepath.Join(t.TempDir(), "x.db")},
	} {
		if _, err := Open(t.Context(), opts); err == nil {
			t.Errorf("%s: Open succeeded", name)
		}
	}
}

func TestReopenKeepsDataAndSkipsAppliedMigrations(t *testing.T) {
	path := filepath.Join(t.TempDir(), "scenara.db")
	ctx := workspace.WithActor(t.Context(), local)
	store, err := Open(ctx, Options{Path: path, BusyTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	p, err := service(store).CreateProject(ctx, "Kept")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	got, err := service(open(t, path)).GetProject(ctx, p.ID)
	if err != nil || got.Title != "Kept" {
		t.Errorf("after reopen: %+v, %v", got, err)
	}
}

func TestPathsWithSpecialCharacters(t *testing.T) {
	// Characters with meaning in a URI, all legal in file names on every OS.
	dir := filepath.Join(t.TempDir(), "My Scripts #1 & 50%")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "a b%20c;d.db")
	ctx := workspace.WithActor(t.Context(), local)
	if _, err := service(open(t, path)).CreateProject(ctx, "x"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("database not at the given path: %v", err)
	}
}

func TestDeletingAProjectRemovesItsRows(t *testing.T) {
	store := open(t, filepath.Join(t.TempDir(), "scenara.db"))
	svc := service(store)
	ctx := workspace.WithActor(t.Context(), local)
	p, err := svc.CreateProject(ctx, "Gone")
	if err != nil {
		t.Fatal(err)
	}
	d, err := svc.CreateDocument(ctx, p.ID, workspace.KindScreenplay, "Draft")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.AppendUpdate(ctx, d.ID, []byte("u")); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteProject(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := store.db.QueryRowContext(ctx, "SELECT count(*) FROM document_updates").Scan(&left); err != nil || left != 0 {
		t.Errorf("%d updates survived (%v)", left, err)
	}
}

func TestProjectsHaveNoOwners(t *testing.T) {
	store := open(t, filepath.Join(t.TempDir(), "scenara.db"))
	_, err := store.CreateProject(t.Context(), workspace.Project{ID: "0190f3c4-0000-7000-8000-000000000000", Title: "x"}, "someone")
	if err == nil || errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("an owner on the single-user store: %v", err)
	}
}
