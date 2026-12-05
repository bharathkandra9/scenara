// Package workspace is the application layer for projects, documents and
// document sync (ADR 0002).
//
// It validates input and applies the rules. Persistence sits behind the
// Store interface, so the same service runs on SQLite in the desktop
// sidecar and on PostgreSQL in the hosted service.
package workspace

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/bharathkandra9/scenara/internal/screenplay"
)

// Errors callers branch on. Store implementations return them too.
var (
	// ErrNotFound means the project or document does not exist.
	ErrNotFound = errors.New("not found")
	// ErrInvalid means the input breaks a rule; the message says which.
	ErrInvalid = errors.New("invalid input")
	// ErrStale means a snapshot or projection is older than the one stored.
	ErrStale = errors.New("stale")
)

// MaxTitleLength is the longest project or document title, in characters.
const MaxTitleLength = 200

// Kind is what a document holds.
type Kind string

// KindScreenplay is the only kind so far.
const KindScreenplay Kind = "screenplay"

// Project groups documents.
type Project struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Document is one Yjs document in a project.
type Document struct {
	ID        string    `json:"id"`
	ProjectID string    `json:"projectId"`
	Kind      Kind      `json:"kind"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Update is one binary Yjs update from the document's log. Seq orders
// updates and is the cursor for fetching newer ones; it is not dense.
type Update struct {
	Seq  int64  `json:"seq"`
	Data []byte `json:"data"`
}

// Snapshot is a compacted Yjs state that includes every update up to and
// including SeqThrough.
type Snapshot struct {
	SeqThrough int64     `json:"seqThrough"`
	State      []byte    `json:"state"`
	CreatedAt  time.Time `json:"createdAt"`
}

// SyncState is what a client needs to catch up: the snapshot, when its
// cursor is older than the snapshot, then every later update.
type SyncState struct {
	Snapshot  *Snapshot `json:"snapshot"`
	Updates   []Update  `json:"updates"`
	LatestSeq int64     `json:"latestSeq"`
}

// Projection is a screenplay a client derived from the Yjs document at
// StateVector, covering updates up to SeqThrough (ADR 0002, decision 5).
type Projection struct {
	SeqThrough    int64                 `json:"seqThrough"`
	StateVector   []byte                `json:"stateVector"`
	FormatVersion int                   `json:"formatVersion"`
	Screenplay    screenplay.Screenplay `json:"screenplay"`
	CreatedAt     time.Time             `json:"createdAt"`
}

// Store persists workspace data. Implementations return ErrNotFound for a
// missing project or document, and ErrStale where documented.
type Store interface {
	CreateProject(ctx context.Context, p Project) (Project, error)
	GetProject(ctx context.Context, id string) (Project, error)
	ListProjects(ctx context.Context) ([]Project, error)
	RenameProject(ctx context.Context, id, title string, at time.Time) (Project, error)
	DeleteProject(ctx context.Context, id string) error

	// CreateDocument returns ErrNotFound if the project does not exist.
	CreateDocument(ctx context.Context, d Document) (Document, error)
	GetDocument(ctx context.Context, id string) (Document, error)
	ListDocuments(ctx context.Context, projectID string) ([]Document, error)
	RenameDocument(ctx context.Context, id, title string, at time.Time) (Document, error)
	DeleteDocument(ctx context.Context, id string) error

	// AppendUpdate adds to the log and marks the document and project updated.
	AppendUpdate(ctx context.Context, documentID string, data []byte, at time.Time) (int64, error)
	SyncState(ctx context.Context, documentID string, after int64) (SyncState, error)
	// Compact stores the snapshot and drops the updates it includes. It
	// returns ErrInvalid if SeqThrough is past the log, and ErrStale if a
	// snapshot at or past SeqThrough is already stored.
	Compact(ctx context.Context, documentID string, s Snapshot) error
	// PutProjection returns ErrStale if a newer projection is stored.
	PutProjection(ctx context.Context, documentID string, p Projection) error
	GetProjection(ctx context.Context, documentID string) (Projection, error)
}

// Service applies the workspace rules on top of a Store.
type Service struct {
	store          Store
	now            func() time.Time
	formatVersions map[int]bool
}

// NewService returns a service. formatVersions lists the screenplay format
// versions a projection may use; now is the clock (time.Now in production).
func NewService(store Store, formatVersions []int, now func() time.Time) *Service {
	versions := make(map[int]bool, len(formatVersions))
	for _, v := range formatVersions {
		versions[v] = true
	}
	return &Service{store: store, now: now, formatVersions: versions}
}

func (s *Service) timestamp() time.Time {
	// Storage keeps milliseconds, so round here to return what is stored.
	return s.now().UTC().Truncate(time.Millisecond)
}

func newID() (string, error) {
	id, err := uuid.NewV7() // time-ordered, so new rows sort to the end of indexes
	if err != nil {
		return "", fmt.Errorf("new id: %w", err)
	}
	return id.String(), nil
}

// --- Projects --------------------------------------------------------------

// CreateProject creates an empty project.
func (s *Service) CreateProject(ctx context.Context, title string) (Project, error) {
	title, err := cleanTitle(title)
	if err != nil {
		return Project{}, err
	}
	id, err := newID()
	if err != nil {
		return Project{}, err
	}
	at := s.timestamp()
	return s.store.CreateProject(ctx, Project{ID: id, Title: title, CreatedAt: at, UpdatedAt: at})
}

// GetProject returns a project.
func (s *Service) GetProject(ctx context.Context, id string) (Project, error) {
	if !validID(id) {
		return Project{}, ErrNotFound
	}
	return s.store.GetProject(ctx, id)
}

// ListProjects returns every project, most recently updated first.
func (s *Service) ListProjects(ctx context.Context) ([]Project, error) {
	return s.store.ListProjects(ctx)
}

// RenameProject changes a project's title.
func (s *Service) RenameProject(ctx context.Context, id, title string) (Project, error) {
	if !validID(id) {
		return Project{}, ErrNotFound
	}
	title, err := cleanTitle(title)
	if err != nil {
		return Project{}, err
	}
	return s.store.RenameProject(ctx, id, title, s.timestamp())
}

// DeleteProject deletes a project and everything in it.
func (s *Service) DeleteProject(ctx context.Context, id string) error {
	if !validID(id) {
		return ErrNotFound
	}
	return s.store.DeleteProject(ctx, id)
}

// --- Documents -------------------------------------------------------------

// CreateDocument creates an empty document in a project.
func (s *Service) CreateDocument(ctx context.Context, projectID string, kind Kind, title string) (Document, error) {
	if !validID(projectID) {
		return Document{}, ErrNotFound
	}
	if kind != KindScreenplay {
		return Document{}, fmt.Errorf("%w: kind must be %q", ErrInvalid, KindScreenplay)
	}
	title, err := cleanTitle(title)
	if err != nil {
		return Document{}, err
	}
	id, err := newID()
	if err != nil {
		return Document{}, err
	}
	at := s.timestamp()
	return s.store.CreateDocument(ctx, Document{
		ID: id, ProjectID: projectID, Kind: kind, Title: title, CreatedAt: at, UpdatedAt: at,
	})
}

// GetDocument returns a document's metadata.
func (s *Service) GetDocument(ctx context.Context, id string) (Document, error) {
	if !validID(id) {
		return Document{}, ErrNotFound
	}
	return s.store.GetDocument(ctx, id)
}

// ListDocuments returns a project's documents, oldest first.
func (s *Service) ListDocuments(ctx context.Context, projectID string) ([]Document, error) {
	if !validID(projectID) {
		return nil, ErrNotFound
	}
	// Distinguish a missing project from an empty one.
	if _, err := s.store.GetProject(ctx, projectID); err != nil {
		return nil, err
	}
	return s.store.ListDocuments(ctx, projectID)
}

// RenameDocument changes a document's title.
func (s *Service) RenameDocument(ctx context.Context, id, title string) (Document, error) {
	if !validID(id) {
		return Document{}, ErrNotFound
	}
	title, err := cleanTitle(title)
	if err != nil {
		return Document{}, err
	}
	return s.store.RenameDocument(ctx, id, title, s.timestamp())
}

// DeleteDocument deletes a document and its history.
func (s *Service) DeleteDocument(ctx context.Context, id string) error {
	if !validID(id) {
		return ErrNotFound
	}
	return s.store.DeleteDocument(ctx, id)
}

// --- Sync ------------------------------------------------------------------

// AppendUpdate adds a Yjs update to a document's log and returns its seq.
// The update is stored as given; the server does not decode Yjs data.
func (s *Service) AppendUpdate(ctx context.Context, documentID string, data []byte) (int64, error) {
	if !validID(documentID) {
		return 0, ErrNotFound
	}
	if len(data) == 0 {
		return 0, fmt.Errorf("%w: update is empty", ErrInvalid)
	}
	return s.store.AppendUpdate(ctx, documentID, data, s.timestamp())
}

// SyncState returns what a client whose newest known update is after needs
// to catch up. Use after = 0 to load a document from scratch.
func (s *Service) SyncState(ctx context.Context, documentID string, after int64) (SyncState, error) {
	if !validID(documentID) {
		return SyncState{}, ErrNotFound
	}
	if after < 0 {
		return SyncState{}, fmt.Errorf("%w: after must not be negative", ErrInvalid)
	}
	return s.store.SyncState(ctx, documentID, after)
}

// Compact replaces the updates up to seqThrough with a snapshot of the
// state they produce, which the client computed.
func (s *Service) Compact(ctx context.Context, documentID string, seqThrough int64, state []byte) error {
	if !validID(documentID) {
		return ErrNotFound
	}
	if seqThrough < 1 {
		return fmt.Errorf("%w: seqThrough must be at least 1", ErrInvalid)
	}
	if len(state) == 0 {
		return fmt.Errorf("%w: state is empty", ErrInvalid)
	}
	return s.store.Compact(ctx, documentID, Snapshot{SeqThrough: seqThrough, State: state, CreatedAt: s.timestamp()})
}

// PutProjection stores the screenplay a client derived from the document.
func (s *Service) PutProjection(ctx context.Context, documentID string, p Projection) error {
	if !validID(documentID) {
		return ErrNotFound
	}
	if p.SeqThrough < 0 {
		return fmt.Errorf("%w: seqThrough must not be negative", ErrInvalid)
	}
	if !s.formatVersions[p.FormatVersion] {
		return fmt.Errorf("%w: format version %d is not supported", ErrInvalid, p.FormatVersion)
	}
	if err := p.Screenplay.Validate(); err != nil {
		return fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	if p.StateVector == nil {
		p.StateVector = []byte{}
	}
	p.CreatedAt = s.timestamp()
	return s.store.PutProjection(ctx, documentID, p)
}

// GetProjection returns the latest projection. It returns ErrNotFound if
// the document has none yet.
func (s *Service) GetProjection(ctx context.Context, documentID string) (Projection, error) {
	if !validID(documentID) {
		return Projection{}, ErrNotFound
	}
	return s.store.GetProjection(ctx, documentID)
}

// --- Validation ------------------------------------------------------------

// validID reports whether id is a canonical UUID. A malformed ID cannot
// name anything, so callers treat it as not found.
func validID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed.String() == id
}

func cleanTitle(title string) (string, error) {
	title = strings.TrimSpace(title)
	switch {
	case title == "":
		return "", fmt.Errorf("%w: title is required", ErrInvalid)
	case !utf8.ValidString(title):
		return "", fmt.Errorf("%w: title is not valid UTF-8", ErrInvalid)
	case utf8.RuneCountInString(title) > MaxTitleLength:
		return "", fmt.Errorf("%w: title is longer than %d characters", ErrInvalid, MaxTitleLength)
	case strings.ContainsFunc(title, unicode.IsControl):
		return "", fmt.Errorf("%w: title contains control characters", ErrInvalid)
	}
	return title, nil
}
