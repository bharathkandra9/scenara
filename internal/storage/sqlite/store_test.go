package sqlite

import (
	"database/sql"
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

// A database made before story documents keeps everything when the
// documents table is rebuilt to allow them: in particular, dropping the old
// table must not cascade to the documents' updates, snapshots and
// projections.
func TestStoryMigrationKeepsExistingDocuments(t *testing.T) {
	path := filepath.Join(t.TempDir(), "scenara.db")
	opts := Options{Path: path, BusyTimeout: time.Second}
	old, err := sql.Open("sqlite", dsn(opts, false))
	if err != nil {
		t.Fatal(err)
	}
	old.SetMaxOpenConns(1)
	if err := migrateTo(t.Context(), old, 1); err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`INSERT INTO projects VALUES ('p1', 'Night Shift', 1, 1)`,
		`INSERT INTO documents VALUES ('d1', 'p1', 'screenplay', 'Draft 1', 1, 1)`,
		`INSERT INTO document_updates (document_id, data, created_at) VALUES ('d1', x'01', 1), ('d1', x'02', 2)`,
		`INSERT INTO document_snapshots VALUES ('d1', 1, x'01', 1)`,
		`INSERT INTO document_projections VALUES ('d1', 2, x'', 1, '{"elements":[]}', 2)`,
	} {
		if _, err := old.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	store := open(t, path)
	for table, want := range map[string]int{"documents": 1, "document_updates": 2, "document_snapshots": 1, "document_projections": 1} {
		var n int
		if err := store.db.QueryRowContext(t.Context(), "SELECT count(*) FROM "+table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != want {
			t.Errorf("%s has %d rows after migrating, want %d", table, n, want)
		}
	}
	// Story documents are now allowed, and cascading deletes still work.
	if _, err := store.db.ExecContext(t.Context(), `INSERT INTO documents VALUES ('d2', 'p1', 'story', 'Story', 3, 3)`); err != nil {
		t.Fatalf("story document refused: %v", err)
	}
	if _, err := store.db.ExecContext(t.Context(), `DELETE FROM projects WHERE id = 'p1'`); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := store.db.QueryRowContext(t.Context(), "SELECT count(*) FROM document_updates").Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Errorf("%d updates left after deleting the project; foreign keys are not enforced", left)
	}
}
