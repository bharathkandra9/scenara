// Package storetest is a test suite every workspace.Store implementation
// must pass. Each store's tests call Run with a way to open a fresh store,
// so the SQLite and PostgreSQL stores are held to the same behaviour.
package storetest

import (
	"bytes"
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/screenplay"
	"github.com/bharathkandra9/scenara/internal/workspace"
)

// Harness says how to get a store for one test.
type Harness struct {
	// Open returns a fresh, empty store. It registers its own cleanup.
	Open func(t *testing.T) workspace.Store
	// Members is set for multi-user stores. It returns the store's
	// MemberStore and a function that creates a user and returns their ID,
	// as signing in does.
	Members func(t *testing.T, s workspace.Store) (workspace.MemberStore, func(email, name string) string)
}

// Run runs the suite. Multi-user stores also run the membership tests.
func Run(t *testing.T, h Harness) {
	tests := []struct {
		name string
		run  func(*testing.T, *fixture)
	}{
		{"Projects", testProjects},
		{"Documents", testDocuments},
		{"DeletingAProjectCascades", testDeletingAProjectCascades},
		{"SyncFromScratchAndIncrementally", testSync},
		{"UpdatesAreKeptPerDocument", testUpdatesPerDocument},
		{"Compaction", testCompaction},
		{"UpdateLimits", testUpdateLimits},
		{"Projection", testProjection},
		{"StoryDocuments", testStoryDocuments},
		{"ConcurrentWritersQueue", testConcurrentWriters},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) { tt.run(t, newFixture(t, h)) })
	}
	if h.Members == nil {
		return
	}
	t.Run("Members", func(t *testing.T) { testMembers(t, h) })
}

// fixture runs a workspace service over the store as one actor: the local
// actor for single-user stores, a signed-in owner for multi-user ones.
type fixture struct {
	store workspace.Store
	svc   *workspace.Service
	ctx   context.Context
	now   time.Time
	opts  workspace.Options
}

func newFixture(t *testing.T, h Harness) *fixture {
	t.Helper()
	f := &fixture{store: h.Open(t), now: time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)}
	opts := workspace.Options{FormatVersions: []int{1}, Now: func() time.Time { return f.now }}
	actor := workspace.LocalActor()
	if h.Members != nil {
		members, newUser := h.Members(t, f.store)
		opts.Members = members
		actor = workspace.UserActor(newUser("writer@example.com", "Writer"))
	}
	f.opts = opts
	f.svc = workspace.NewService(f.store, opts)
	f.ctx = workspace.WithActor(t.Context(), actor)
	return f
}

func (f *fixture) tick() { f.now = f.now.Add(time.Minute) }

func (f *fixture) document(t *testing.T) (workspace.Project, workspace.Document) {
	t.Helper()
	p, err := f.svc.CreateProject(f.ctx, "The Last Reel")
	if err != nil {
		t.Fatal(err)
	}
	d, err := f.svc.CreateDocument(f.ctx, p.ID, workspace.KindScreenplay, "Draft 1")
	if err != nil {
		t.Fatal(err)
	}
	return p, d
}

func (f *fixture) append(t *testing.T, documentID string, data ...string) []int64 {
	t.Helper()
	var seqs []int64
	for _, d := range data {
		seq, err := f.svc.AppendUpdate(f.ctx, documentID, []byte(d))
		if err != nil {
			t.Fatal(err)
		}
		seqs = append(seqs, seq)
	}
	return seqs
}

const missingID = "0190f3c4-0000-7000-8000-000000000000"

func testProjects(t *testing.T, f *fixture) {
	first, err := f.svc.CreateProject(f.ctx, "  First  ")
	if err != nil {
		t.Fatal(err)
	}
	if first.Title != "First" || !first.CreatedAt.Equal(f.now) || first.Role != workspace.RoleOwner {
		t.Errorf("created %+v", first)
	}
	f.tick()
	second, err := f.svc.CreateProject(f.ctx, "Second")
	if err != nil {
		t.Fatal(err)
	}

	list, err := f.svc.ListProjects(f.ctx)
	if err != nil || len(list) != 2 || list[0].ID != second.ID || list[0].Role != workspace.RoleOwner {
		t.Fatalf("list = %+v, %v; want newest first, with roles", list, err)
	}

	f.tick()
	renamed, err := f.svc.RenameProject(f.ctx, first.ID, "First, renamed")
	if err != nil || renamed.Title != "First, renamed" || !renamed.UpdatedAt.Equal(f.now) || !renamed.CreatedAt.Equal(first.CreatedAt) {
		t.Errorf("renamed %+v, %v", renamed, err)
	}

	if err := f.svc.DeleteProject(f.ctx, first.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.GetProject(f.ctx, first.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("get deleted: %v", err)
	}
	if err := f.svc.DeleteProject(f.ctx, first.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("delete twice: %v", err)
	}
	if _, err := f.svc.RenameProject(f.ctx, first.ID, "x"); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("rename deleted: %v", err)
	}
}

func testDocuments(t *testing.T, f *fixture) {
	p, d := f.document(t)

	f.tick()
	second, err := f.svc.CreateDocument(f.ctx, p.ID, workspace.KindScreenplay, "Draft 2")
	if err != nil {
		t.Fatal(err)
	}
	docs, err := f.svc.ListDocuments(f.ctx, p.ID)
	if err != nil || len(docs) != 2 || docs[0].ID != d.ID || docs[1].ID != second.ID {
		t.Fatalf("documents = %+v, %v", docs, err)
	}
	project, err := f.svc.GetProject(f.ctx, p.ID)
	if err != nil || !project.UpdatedAt.Equal(f.now) {
		t.Errorf("creating a document should touch the project: %+v, %v", project, err)
	}

	if _, err := f.svc.CreateDocument(f.ctx, missingID, workspace.KindScreenplay, "x"); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("document in missing project: %v", err)
	}
	if _, err := f.svc.ListDocuments(f.ctx, missingID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("list in missing project: %v", err)
	}

	renamed, err := f.svc.RenameDocument(f.ctx, d.ID, "Draft 1b")
	if err != nil || renamed.Title != "Draft 1b" {
		t.Errorf("renamed %+v, %v", renamed, err)
	}
	if err := f.svc.DeleteDocument(f.ctx, second.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.GetDocument(f.ctx, second.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("get deleted: %v", err)
	}
	if err := f.svc.DeleteDocument(f.ctx, second.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("delete twice: %v", err)
	}
}

func testDeletingAProjectCascades(t *testing.T, f *fixture) {
	p, d := f.document(t)
	f.append(t, d.ID, "u1")
	if err := f.svc.DeleteProject(f.ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.GetDocument(f.ctx, d.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("document survived: %v", err)
	}
	if _, err := f.store.SyncState(f.ctx, d.ID, 0); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("document log survived: %v", err)
	}
}

func testSync(t *testing.T, f *fixture) {
	p, d := f.document(t)

	empty, err := f.svc.SyncState(f.ctx, d.ID, 0)
	if err != nil || empty.Snapshot != nil || len(empty.Updates) != 0 || empty.LatestSeq != 0 {
		t.Fatalf("empty document: %+v, %v", empty, err)
	}

	f.tick()
	seqs := f.append(t, d.ID, "u1", "u2", "u3")
	if !(seqs[0] < seqs[1] && seqs[1] < seqs[2]) {
		t.Fatalf("seqs not increasing: %v", seqs)
	}
	all, err := f.svc.SyncState(f.ctx, d.ID, 0)
	if err != nil || len(all.Updates) != 3 || all.LatestSeq != seqs[2] || string(all.Updates[0].Data) != "u1" {
		t.Fatalf("from scratch: %+v, %v", all, err)
	}
	newer, err := f.svc.SyncState(f.ctx, d.ID, seqs[1])
	if err != nil || len(newer.Updates) != 1 || string(newer.Updates[0].Data) != "u3" {
		t.Errorf("after seq %d: %+v, %v", seqs[1], newer, err)
	}

	doc, err := f.svc.GetDocument(f.ctx, d.ID)
	if err != nil || !doc.UpdatedAt.Equal(f.now) {
		t.Errorf("an update should touch the document: %+v, %v", doc, err)
	}
	proj, err := f.svc.GetProject(f.ctx, p.ID)
	if err != nil || !proj.UpdatedAt.Equal(f.now) {
		t.Errorf("an update should touch the project: %+v, %v", proj, err)
	}
	if _, err := f.svc.AppendUpdate(f.ctx, missingID, []byte("u")); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("update to missing document: %v", err)
	}
}

func testUpdatesPerDocument(t *testing.T, f *fixture) {
	_, a := f.document(t)
	_, b := f.document(t)
	f.append(t, a.ID, "a1")
	f.append(t, b.ID, "b1", "b2")
	state, err := f.svc.SyncState(f.ctx, a.ID, 0)
	if err != nil || len(state.Updates) != 1 || string(state.Updates[0].Data) != "a1" {
		t.Errorf("document a: %+v, %v", state, err)
	}
}

func testUpdateLimits(t *testing.T, f *fixture) {
	_, d := f.document(t)
	opts := f.opts
	opts.MaxUpdateBytes, opts.MaxLogBytes = 4, 10
	f.svc = workspace.NewService(f.store, opts)

	if _, err := f.svc.AppendUpdate(f.ctx, d.ID, []byte("12345")); !errors.Is(err, workspace.ErrTooLarge) {
		t.Errorf("update over the limit: %v", err)
	}
	seqs := f.append(t, d.ID, "1234", "1234") // 8 of 10 bytes
	if _, err := f.svc.AppendUpdate(f.ctx, d.ID, []byte("123")); !errors.Is(err, workspace.ErrLogFull) {
		t.Errorf("log over the limit: %v", err)
	}
	if size, err := f.store.UpdateLogBytes(f.ctx, d.ID); err != nil || size != 8 {
		t.Errorf("log size = %d, %v; want 8", size, err)
	}
	// Compacting empties the log, which makes room again.
	if err := f.svc.Compact(f.ctx, d.ID, seqs[1], []byte("state")); err != nil {
		t.Fatal(err)
	}
	f.append(t, d.ID, "123")
}

func testCompaction(t *testing.T, f *fixture) {
	_, d := f.document(t)
	seqs := f.append(t, d.ID, "u1", "u2", "u3")

	if err := f.svc.Compact(f.ctx, d.ID, seqs[2]+1, []byte("state")); !errors.Is(err, workspace.ErrInvalid) {
		t.Errorf("snapshot past the log: %v", err)
	}
	if err := f.svc.Compact(f.ctx, d.ID, seqs[1], []byte("s12")); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.Compact(f.ctx, d.ID, seqs[1], []byte("again")); !errors.Is(err, workspace.ErrStale) {
		t.Errorf("same snapshot twice: %v", err)
	}
	if err := f.svc.Compact(f.ctx, d.ID, seqs[0], []byte("older")); !errors.Is(err, workspace.ErrStale) {
		t.Errorf("older snapshot: %v", err)
	}

	behind, err := f.svc.SyncState(f.ctx, d.ID, 0)
	if err != nil || behind.Snapshot == nil || string(behind.Snapshot.State) != "s12" ||
		len(behind.Updates) != 1 || string(behind.Updates[0].Data) != "u3" || behind.LatestSeq != seqs[2] {
		t.Fatalf("client behind the snapshot: %+v, %v", behind, err)
	}
	current, err := f.svc.SyncState(f.ctx, d.ID, seqs[2])
	if err != nil || current.Snapshot != nil || len(current.Updates) != 0 {
		t.Errorf("client up to date: %+v, %v", current, err)
	}

	// Compacting everything leaves the latest seq on the snapshot, so new
	// updates still sort after it and clients' cursors stay valid.
	if err := f.svc.Compact(f.ctx, d.ID, seqs[2], []byte("s123")); err != nil {
		t.Fatal(err)
	}
	state, err := f.svc.SyncState(f.ctx, d.ID, 0)
	if err != nil || state.LatestSeq != seqs[2] || len(state.Updates) != 0 || state.Snapshot == nil || string(state.Snapshot.State) != "s123" {
		t.Errorf("fully compacted: %+v, %v", state, err)
	}
	next := f.append(t, d.ID, "u4")
	if next[0] <= seqs[2] {
		t.Errorf("seq after compaction %d is not past %d", next[0], seqs[2])
	}
}

func testProjection(t *testing.T, f *fixture) {
	_, d := f.document(t)
	if _, err := f.svc.GetProjection(f.ctx, d.ID); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("no projection yet: %v", err)
	}
	seqs := f.append(t, d.ID, "u1", "u2")
	sp := screenplay.Screenplay{Elements: []screenplay.Element{{Type: screenplay.Action, Text: "Dust."}}}

	if err := f.svc.PutProjection(f.ctx, d.ID, workspace.Projection{
		SeqThrough: seqs[1], StateVector: []byte{1, 2}, FormatVersion: 1, Screenplay: sp,
	}); err != nil {
		t.Fatal(err)
	}
	got, err := f.svc.GetProjection(f.ctx, d.ID)
	if err != nil || got.SeqThrough != seqs[1] || !bytes.Equal(got.StateVector, []byte{1, 2}) ||
		len(got.Screenplay.Elements) != 1 || got.Screenplay.Elements[0].Text != "Dust." {
		t.Fatalf("projection = %+v, %v", got, err)
	}
	stale := workspace.Projection{SeqThrough: seqs[0], FormatVersion: 1, Screenplay: sp}
	if err := f.svc.PutProjection(f.ctx, d.ID, stale); !errors.Is(err, workspace.ErrStale) {
		t.Errorf("older projection: %v", err)
	}
	future := workspace.Projection{SeqThrough: seqs[1] + 10, FormatVersion: 1, Screenplay: sp}
	if err := f.svc.PutProjection(f.ctx, d.ID, future); !errors.Is(err, workspace.ErrInvalid) {
		t.Errorf("projection past the log: %v", err)
	}
	same := workspace.Projection{SeqThrough: seqs[1], FormatVersion: 1, Screenplay: screenplay.Screenplay{Elements: []screenplay.Element{}}}
	if err := f.svc.PutProjection(f.ctx, d.ID, same); err != nil {
		t.Errorf("a projection at the same seq should replace the stored one: %v", err)
	}
}

func testStoryDocuments(t *testing.T, f *fixture) {
	p, _ := f.document(t)
	story, err := f.svc.CreateDocument(f.ctx, p.ID, workspace.KindStory, "Story")
	if err != nil {
		t.Fatal(err)
	}
	got, err := f.svc.GetDocument(f.ctx, story.ID)
	if err != nil || got.Kind != workspace.KindStory {
		t.Fatalf("story document = %+v, %v", got, err)
	}
	// Its content syncs like any document's.
	seqs := f.append(t, story.ID, "u1")
	// But it has no screenplay to project.
	sp := screenplay.Screenplay{Elements: []screenplay.Element{}}
	if err := f.svc.PutProjection(f.ctx, story.ID, workspace.Projection{SeqThrough: seqs[0], FormatVersion: 1, Screenplay: sp}); !errors.Is(err, workspace.ErrInvalid) {
		t.Errorf("projection on a story document: %v", err)
	}
	if _, err := f.svc.CreateDocument(f.ctx, p.ID, workspace.Kind("novel"), "x"); !errors.Is(err, workspace.ErrInvalid) {
		t.Errorf("unknown kind: %v", err)
	}
}

func testConcurrentWriters(t *testing.T, f *fixture) {
	_, d := f.document(t)
	const writers, each = 8, 25
	ctx := context.WithoutCancel(f.ctx)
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
