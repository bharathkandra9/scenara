package sqlite

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/screenplay"
	"github.com/bharathkandra9/scenara/internal/workspace"
)

// These are integration tests: each runs the workspace service against a
// real SQLite database file in a temporary directory.

type fixture struct {
	store *Store
	svc   *workspace.Service
	now   time.Time
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	return openFixture(t, filepath.Join(t.TempDir(), "scenara.db"))
}

func openFixture(t *testing.T, path string) *fixture {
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
	f := &fixture{store: store, now: time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)}
	f.svc = workspace.NewService(store, []int{1}, func() time.Time { return f.now })
	return f
}

func (f *fixture) tick() { f.now = f.now.Add(time.Minute) }

func (f *fixture) document(t *testing.T) (workspace.Project, workspace.Document) {
	t.Helper()
	ctx := t.Context()
	p, err := f.svc.CreateProject(ctx, "The Last Reel")
	if err != nil {
		t.Fatal(err)
	}
	d, err := f.svc.CreateDocument(ctx, p.ID, workspace.KindScreenplay, "Draft 1")
	if err != nil {
		t.Fatal(err)
	}
	return p, d
}

func (f *fixture) append(t *testing.T, documentID string, data ...string) []int64 {
	t.Helper()
	var seqs []int64
	for _, d := range data {
		seq, err := f.svc.AppendUpdate(t.Context(), documentID, []byte(d))
		if err != nil {
			t.Fatal(err)
		}
		seqs = append(seqs, seq)
	}
	return seqs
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
	store, err := Open(t.Context(), Options{Path: path, BusyTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	svc := workspace.NewService(store, []int{1}, time.Now)
	p, err := svc.CreateProject(t.Context(), "Kept")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	f := openFixture(t, path)
	got, err := f.svc.GetProject(t.Context(), p.ID)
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
	f := openFixture(t, path)
	if _, err := f.svc.CreateProject(t.Context(), "x"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("database not at the given path: %v", err)
	}
}

func TestProjects(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	first, err := f.svc.CreateProject(ctx, "  First  ")
	if err != nil {
		t.Fatal(err)
	}
	if first.Title != "First" || !first.CreatedAt.Equal(f.now) {
		t.Errorf("created %+v", first)
	}
	f.tick()
	second, err := f.svc.CreateProject(ctx, "Second")
	if err != nil {
		t.Fatal(err)
	}

	list, err := f.svc.ListProjects(ctx)
	if err != nil || len(list) != 2 || list[0].ID != second.ID {
		t.Fatalf("list = %+v, %v; want newest first", list, err)
	}

	f.tick()
	renamed, err := f.svc.RenameProject(ctx, first.ID, "First, renamed")
	if err != nil || renamed.Title != "First, renamed" || !renamed.UpdatedAt.Equal(f.now) || !renamed.CreatedAt.Equal(first.CreatedAt) {
		t.Errorf("renamed %+v, %v", renamed, err)
	}

	if err := f.svc.DeleteProject(ctx, first.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.GetProject(ctx, first.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("get deleted: %v", err)
	}
	if err := f.svc.DeleteProject(ctx, first.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("delete twice: %v", err)
	}
	if _, err := f.svc.RenameProject(ctx, first.ID, "x"); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("rename deleted: %v", err)
	}
}

func TestDocuments(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	p, d := f.document(t)

	f.tick()
	second, err := f.svc.CreateDocument(ctx, p.ID, workspace.KindScreenplay, "Draft 2")
	if err != nil {
		t.Fatal(err)
	}
	docs, err := f.svc.ListDocuments(ctx, p.ID)
	if err != nil || len(docs) != 2 || docs[0].ID != d.ID || docs[1].ID != second.ID {
		t.Fatalf("documents = %+v, %v", docs, err)
	}
	project, err := f.svc.GetProject(ctx, p.ID)
	if err != nil || !project.UpdatedAt.Equal(f.now) {
		t.Errorf("creating a document should touch the project: %+v, %v", project, err)
	}

	missing := "0190f3c4-0000-7000-8000-000000000000"
	if _, err := f.svc.CreateDocument(ctx, missing, workspace.KindScreenplay, "x"); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("document in missing project: %v", err)
	}
	if _, err := f.svc.ListDocuments(ctx, missing); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("list in missing project: %v", err)
	}

	renamed, err := f.svc.RenameDocument(ctx, d.ID, "Draft 1b")
	if err != nil || renamed.Title != "Draft 1b" {
		t.Errorf("renamed %+v, %v", renamed, err)
	}
	if err := f.svc.DeleteDocument(ctx, second.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.GetDocument(ctx, second.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("get deleted: %v", err)
	}
}

func TestDeletingAProjectCascades(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	p, d := f.document(t)
	f.append(t, d.ID, "u1")
	if err := f.svc.DeleteProject(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.GetDocument(ctx, d.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("document survived: %v", err)
	}
	var left int
	if err := f.store.db.QueryRowContext(ctx, "SELECT count(*) FROM document_updates").Scan(&left); err != nil || left != 0 {
		t.Errorf("%d updates survived (%v)", left, err)
	}
}

func TestSyncFromScratchAndIncrementally(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	p, d := f.document(t)

	empty, err := f.svc.SyncState(ctx, d.ID, 0)
	if err != nil || empty.Snapshot != nil || len(empty.Updates) != 0 || empty.LatestSeq != 0 {
		t.Fatalf("empty document: %+v, %v", empty, err)
	}

	f.tick()
	seqs := f.append(t, d.ID, "u1", "u2", "u3")
	if !(seqs[0] < seqs[1] && seqs[1] < seqs[2]) {
		t.Fatalf("seqs not increasing: %v", seqs)
	}
	all, err := f.svc.SyncState(ctx, d.ID, 0)
	if err != nil || len(all.Updates) != 3 || all.LatestSeq != seqs[2] || string(all.Updates[0].Data) != "u1" {
		t.Fatalf("from scratch: %+v, %v", all, err)
	}
	newer, err := f.svc.SyncState(ctx, d.ID, seqs[1])
	if err != nil || len(newer.Updates) != 1 || string(newer.Updates[0].Data) != "u3" {
		t.Errorf("after seq %d: %+v, %v", seqs[1], newer, err)
	}

	for _, got := range []func() (time.Time, error){
		func() (time.Time, error) { doc, err := f.svc.GetDocument(ctx, d.ID); return doc.UpdatedAt, err },
		func() (time.Time, error) { proj, err := f.svc.GetProject(ctx, p.ID); return proj.UpdatedAt, err },
	} {
		if at, err := got(); err != nil || !at.Equal(f.now) {
			t.Errorf("an update should touch the document and project: %v, %v", at, err)
		}
	}
}

func TestUpdatesAreKeptPerDocument(t *testing.T) {
	f := newFixture(t)
	_, a := f.document(t)
	_, b := f.document(t)
	f.append(t, a.ID, "a1")
	f.append(t, b.ID, "b1", "b2")
	state, err := f.svc.SyncState(t.Context(), a.ID, 0)
	if err != nil || len(state.Updates) != 1 || string(state.Updates[0].Data) != "a1" {
		t.Errorf("document a: %+v, %v", state, err)
	}
}

func TestCompaction(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	_, d := f.document(t)
	seqs := f.append(t, d.ID, "u1", "u2", "u3")

	if err := f.svc.Compact(ctx, d.ID, seqs[2]+1, []byte("state")); !errors.Is(err, workspace.ErrInvalid) {
		t.Errorf("snapshot past the log: %v", err)
	}
	if err := f.svc.Compact(ctx, d.ID, seqs[1], []byte("s12")); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.Compact(ctx, d.ID, seqs[1], []byte("again")); !errors.Is(err, workspace.ErrStale) {
		t.Errorf("same snapshot twice: %v", err)
	}
	if err := f.svc.Compact(ctx, d.ID, seqs[0], []byte("older")); !errors.Is(err, workspace.ErrStale) {
		t.Errorf("older snapshot: %v", err)
	}

	behind, err := f.svc.SyncState(ctx, d.ID, 0)
	if err != nil || behind.Snapshot == nil || string(behind.Snapshot.State) != "s12" ||
		len(behind.Updates) != 1 || string(behind.Updates[0].Data) != "u3" || behind.LatestSeq != seqs[2] {
		t.Fatalf("client behind the snapshot: %+v, %v", behind, err)
	}
	current, err := f.svc.SyncState(ctx, d.ID, seqs[2])
	if err != nil || current.Snapshot != nil || len(current.Updates) != 0 {
		t.Errorf("client up to date: %+v, %v", current, err)
	}

	// Compacting everything leaves the latest seq on the snapshot, so new
	// updates still sort after it and clients' cursors stay valid.
	if err := f.svc.Compact(ctx, d.ID, seqs[2], []byte("s123")); err != nil {
		t.Fatal(err)
	}
	state, err := f.svc.SyncState(ctx, d.ID, 0)
	if err != nil || state.LatestSeq != seqs[2] || len(state.Updates) != 0 || string(state.Snapshot.State) != "s123" {
		t.Errorf("fully compacted: %+v, %v", state, err)
	}
	next := f.append(t, d.ID, "u4")
	if next[0] <= seqs[2] {
		t.Errorf("seq after compaction %d is not past %d", next[0], seqs[2])
	}
}

func TestProjection(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	_, d := f.document(t)
	if _, err := f.svc.GetProjection(ctx, d.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("no projection yet: %v", err)
	}
	seqs := f.append(t, d.ID, "u1", "u2")
	sp := screenplay.Screenplay{Elements: []screenplay.Element{{Type: screenplay.Action, Text: "Dust."}}}

	if err := f.svc.PutProjection(ctx, d.ID, workspace.Projection{
		SeqThrough: seqs[1], StateVector: []byte{1, 2}, FormatVersion: 1, Screenplay: sp,
	}); err != nil {
		t.Fatal(err)
	}
	got, err := f.svc.GetProjection(ctx, d.ID)
	if err != nil || got.SeqThrough != seqs[1] || !bytes.Equal(got.StateVector, []byte{1, 2}) || got.Screenplay.Elements[0].Text != "Dust." {
		t.Fatalf("projection = %+v, %v", got, err)
	}
	stale := workspace.Projection{SeqThrough: seqs[0], FormatVersion: 1, Screenplay: sp}
	if err := f.svc.PutProjection(ctx, d.ID, stale); !errors.Is(err, workspace.ErrStale) {
		t.Errorf("older projection: %v", err)
	}
	future := workspace.Projection{SeqThrough: seqs[1] + 10, FormatVersion: 1, Screenplay: sp}
	if err := f.svc.PutProjection(ctx, d.ID, future); !errors.Is(err, workspace.ErrInvalid) {
		t.Errorf("projection past the log: %v", err)
	}
	same := workspace.Projection{SeqThrough: seqs[1], FormatVersion: 1, Screenplay: screenplay.Screenplay{Elements: []screenplay.Element{}}}
	if err := f.svc.PutProjection(ctx, d.ID, same); err != nil {
		t.Errorf("a projection at the same seq should replace the stored one: %v", err)
	}
}

func TestConcurrentWritersQueue(t *testing.T) {
	f := newFixture(t)
	_, d := f.document(t)
	const writers, each = 8, 25
	ctx := context.WithoutCancel(t.Context())
	var wg sync.WaitGroup
	errs := make(chan error, writers*each)
	for range writers {
		wg.Go(func() {
			for range each {
				if _, err := f.svc.AppendUpdate(ctx, d.ID, []byte("u")); err != nil {
					errs <- err
				}
			}
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	state, err := f.svc.SyncState(ctx, d.ID, 0)
	if err != nil || len(state.Updates) != writers*each {
		t.Errorf("got %d updates, want %d (%v)", len(state.Updates), writers*each, err)
	}
}
