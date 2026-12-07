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
	"log/slog"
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
	// ErrTooLarge means an update is bigger than the service allows.
	ErrTooLarge = errors.New("too large")
	// ErrLogFull means a document's update log has reached its limit; the
	// client compacts it (Compact) and tries again.
	ErrLogFull = errors.New("update log full")
)

// MaxTitleLength is the longest project or document title, in characters.
const MaxTitleLength = 200

// Kind is what a document holds.
type Kind string

// The document kinds.
const (
	// KindScreenplay is a screenplay, with a projection for server-side features.
	KindScreenplay Kind = "screenplay"
	// KindStory holds story development: the logline, synopsis and the like.
	KindStory Kind = "story"
)

// Valid reports whether k is a known kind.
func (k Kind) Valid() bool {
	return k == KindScreenplay || k == KindStory
}

// Project groups documents.
type Project struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
	// Role is the caller's role in the project. Stores leave it empty,
	// except MemberStore.ListProjectsFor; the Service fills it in.
	Role Role `json:"role,omitempty"`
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
// missing project or document, and ErrStale where documented. Access
// checks are the Service's job, not the Store's.
type Store interface {
	// CreateProject stores the project. In a multi-user store, owner is the
	// user who becomes its first owner; a single-user store requires "".
	CreateProject(ctx context.Context, p Project, owner string) (Project, error)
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
	// UpdateLogBytes is the total size of a document's uncompacted updates.
	UpdateLogBytes(ctx context.Context, documentID string) (int64, error)
	SyncState(ctx context.Context, documentID string, after int64) (SyncState, error)
	// Compact stores the snapshot and drops the updates it includes. It
	// returns ErrInvalid if SeqThrough is past the log, and ErrStale if a
	// snapshot at or past SeqThrough is already stored.
	Compact(ctx context.Context, documentID string, s Snapshot) error
	// PutProjection returns ErrStale if a newer projection is stored.
	PutProjection(ctx context.Context, documentID string, p Projection) error
	GetProjection(ctx context.Context, documentID string) (Projection, error)
}

// Options configures a Service.
type Options struct {
	// FormatVersions lists the screenplay format versions a projection may use.
	FormatVersions []int
	// Now is the clock: time.Now in production.
	Now func() time.Time
	// Members enables multi-user access. Nil means a single-user deployment,
	// where only the local actor may act.
	Members MemberStore
	// MaxUpdateBytes caps one update, and MaxLogBytes the uncompacted log
	// of one document, so one account cannot fill the server's memory or
	// disk. Zero means no limit, for the single-user desktop.
	MaxUpdateBytes int64
	MaxLogBytes    int64
	// Images stores projects' images. Nil means the deployment has none,
	// and the image calls return ErrUnsupported.
	Images ImageStore
	// MaxImageBytes caps one image, and MaxProjectImageBytes all of one
	// project's images. Zero means no limit, for the single-user desktop.
	MaxImageBytes        int64
	MaxProjectImageBytes int64
	// Logger receives failures the caller is not told about, such as
	// images left behind after their project was deleted. Optional.
	Logger *slog.Logger
}

// Service applies the workspace rules, including who may do what, on top
// of a Store. Every method needs an actor in its context (WithActor).
type Service struct {
	store          Store
	members        MemberStore
	now            func() time.Time
	formatVersions map[int]bool
	maxUpdateBytes int64
	maxLogBytes    int64

	images               ImageStore
	maxImageBytes        int64
	maxProjectImageBytes int64
	logger               *slog.Logger
}

// NewService returns a service.
func NewService(store Store, opts Options) *Service {
	versions := make(map[int]bool, len(opts.FormatVersions))
	for _, v := range opts.FormatVersions {
		versions[v] = true
	}
	logger := opts.Logger
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	return &Service{
		store: store, members: opts.Members, now: opts.Now, formatVersions: versions,
		maxUpdateBytes: opts.MaxUpdateBytes, maxLogBytes: opts.MaxLogBytes,
		images: opts.Images, maxImageBytes: opts.MaxImageBytes, maxProjectImageBytes: opts.MaxProjectImageBytes,
		logger: logger,
	}
}

// MaxUpdateBytes is the largest update AppendUpdate accepts; zero means
// no limit.
func (s *Service) MaxUpdateBytes() int64 { return s.maxUpdateBytes }

// SupportsSharing reports whether projects can have several members.
func (s *Service) SupportsSharing() bool { return s.members != nil }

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

// CreateProject creates an empty project. A signed-in user becomes its owner.
func (s *Service) CreateProject(ctx context.Context, title string) (Project, error) {
	actor, ok := ActorFrom(ctx)
	if !ok {
		return Project{}, ErrUnauthenticated
	}
	if !actor.local && s.members == nil {
		return Project{}, ErrForbidden
	}
	title, err := cleanTitle(title)
	if err != nil {
		return Project{}, err
	}
	id, err := newID()
	if err != nil {
		return Project{}, err
	}
	at := s.timestamp()
	p, err := s.store.CreateProject(ctx, Project{ID: id, Title: title, CreatedAt: at, UpdatedAt: at}, actor.UserID)
	p.Role = RoleOwner
	return p, err
}

// GetProject returns a project.
func (s *Service) GetProject(ctx context.Context, id string) (Project, error) {
	if !validID(id) {
		return Project{}, ErrNotFound
	}
	role, err := s.authorize(ctx, id, permRead)
	if err != nil {
		return Project{}, err
	}
	p, err := s.store.GetProject(ctx, id)
	p.Role = role
	return p, err
}

// ListProjects returns the projects the actor can see, most recently updated first.
func (s *Service) ListProjects(ctx context.Context) ([]Project, error) {
	actor, ok := ActorFrom(ctx)
	if !ok {
		return nil, ErrUnauthenticated
	}
	if actor.local {
		projects, err := s.store.ListProjects(ctx)
		for i := range projects {
			projects[i].Role = RoleOwner
		}
		return projects, err
	}
	if s.members == nil {
		return nil, ErrForbidden
	}
	return s.members.ListProjectsFor(ctx, actor.UserID)
}

// RenameProject changes a project's title. Owners only.
func (s *Service) RenameProject(ctx context.Context, id, title string) (Project, error) {
	if !validID(id) {
		return Project{}, ErrNotFound
	}
	title, err := cleanTitle(title)
	if err != nil {
		return Project{}, err
	}
	role, err := s.authorize(ctx, id, permManage)
	if err != nil {
		return Project{}, err
	}
	p, err := s.store.RenameProject(ctx, id, title, s.timestamp())
	p.Role = role
	return p, err
}

// DeleteProject deletes a project and everything in it. Owners only.
//
// Its images are deleted after the project. If that fails, the project is
// still gone and the images can no longer be reached, so the failure is
// logged for the operator rather than returned: the person deleting the
// project has nothing to retry.
func (s *Service) DeleteProject(ctx context.Context, id string) error {
	if !validID(id) {
		return ErrNotFound
	}
	if _, err := s.authorize(ctx, id, permManage); err != nil {
		return err
	}
	if err := s.store.DeleteProject(ctx, id); err != nil {
		return err
	}
	if s.images != nil {
		if err := s.images.DeleteProjectImages(ctx, id); err != nil {
			s.logger.ErrorContext(ctx, "delete a deleted project's images", "project", id, "error", err)
		}
	}
	return nil
}

// --- Members ---------------------------------------------------------------

// ListMembers returns a project's members. Any member may see them.
func (s *Service) ListMembers(ctx context.Context, projectID string) ([]Member, error) {
	if s.members == nil {
		return nil, ErrUnsupported
	}
	if !validID(projectID) {
		return nil, ErrNotFound
	}
	if _, err := s.authorize(ctx, projectID, permRead); err != nil {
		return nil, err
	}
	return s.members.ListMembers(ctx, projectID)
}

// SetMember gives the user with this email a role in the project. Owners only.
func (s *Service) SetMember(ctx context.Context, projectID, email string, role Role) (Member, error) {
	if s.members == nil {
		return Member{}, ErrUnsupported
	}
	if !validID(projectID) {
		return Member{}, ErrNotFound
	}
	email = strings.TrimSpace(email)
	if email == "" || !strings.Contains(email, "@") {
		return Member{}, fmt.Errorf("%w: email is required", ErrInvalid)
	}
	if !role.Valid() {
		return Member{}, fmt.Errorf("%w: role must be viewer, editor or owner", ErrInvalid)
	}
	if _, err := s.authorize(ctx, projectID, permManage); err != nil {
		return Member{}, err
	}
	return s.members.SetMember(ctx, projectID, email, role, s.timestamp())
}

// RemoveMember removes a user from the project. Owners may remove anyone;
// any member may remove themselves. The last owner cannot be removed.
func (s *Service) RemoveMember(ctx context.Context, projectID, userID string) error {
	if s.members == nil {
		return ErrUnsupported
	}
	if !validID(projectID) || !validID(userID) {
		return ErrNotFound
	}
	need := permManage
	if actor, ok := ActorFrom(ctx); ok && actor.UserID == userID {
		need = permRead // leaving a project
	}
	if _, err := s.authorize(ctx, projectID, need); err != nil {
		return err
	}
	return s.members.RemoveMember(ctx, projectID, userID)
}

// --- Documents -------------------------------------------------------------

// CreateDocument creates an empty document in a project. Editors and owners.
func (s *Service) CreateDocument(ctx context.Context, projectID string, kind Kind, title string) (Document, error) {
	if !validID(projectID) {
		return Document{}, ErrNotFound
	}
	if !kind.Valid() {
		return Document{}, fmt.Errorf("%w: kind must be %q or %q", ErrInvalid, KindScreenplay, KindStory)
	}
	title, err := cleanTitle(title)
	if err != nil {
		return Document{}, err
	}
	if _, err := s.authorize(ctx, projectID, permWrite); err != nil {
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
	return s.authorizeDocument(ctx, id, permRead)
}

// ListDocuments returns a project's documents, oldest first.
func (s *Service) ListDocuments(ctx context.Context, projectID string) ([]Document, error) {
	if !validID(projectID) {
		return nil, ErrNotFound
	}
	if _, err := s.authorize(ctx, projectID, permRead); err != nil {
		return nil, err
	}
	// Distinguish a missing project from an empty one.
	if _, err := s.store.GetProject(ctx, projectID); err != nil {
		return nil, err
	}
	return s.store.ListDocuments(ctx, projectID)
}

// RenameDocument changes a document's title. Editors and owners.
func (s *Service) RenameDocument(ctx context.Context, id, title string) (Document, error) {
	title, err := cleanTitle(title)
	if err != nil {
		return Document{}, err
	}
	if _, err := s.authorizeDocument(ctx, id, permWrite); err != nil {
		return Document{}, err
	}
	return s.store.RenameDocument(ctx, id, title, s.timestamp())
}

// DeleteDocument deletes a document and its history. Editors and owners.
func (s *Service) DeleteDocument(ctx context.Context, id string) error {
	if _, err := s.authorizeDocument(ctx, id, permWrite); err != nil {
		return err
	}
	return s.store.DeleteDocument(ctx, id)
}

// --- Sync ------------------------------------------------------------------

// AppendUpdate adds a Yjs update to a document's log and returns its seq.
// The update is stored as given; the server does not decode Yjs data.
func (s *Service) AppendUpdate(ctx context.Context, documentID string, data []byte) (int64, error) {
	if len(data) == 0 {
		return 0, fmt.Errorf("%w: update is empty", ErrInvalid)
	}
	if s.maxUpdateBytes > 0 && int64(len(data)) > s.maxUpdateBytes {
		return 0, fmt.Errorf("%w: an update may be at most %d bytes", ErrTooLarge, s.maxUpdateBytes)
	}
	if _, err := s.authorizeDocument(ctx, documentID, permWrite); err != nil {
		return 0, err
	}
	if s.maxLogBytes > 0 {
		// Concurrent appends can pass this check together, so the log can
		// overshoot by at most one update per request in flight: bounded,
		// since each update is capped too.
		size, err := s.store.UpdateLogBytes(ctx, documentID)
		if err != nil {
			return 0, err
		}
		if size+int64(len(data)) > s.maxLogBytes {
			return 0, fmt.Errorf("%w: compact the document and try again", ErrLogFull)
		}
	}
	return s.store.AppendUpdate(ctx, documentID, data, s.timestamp())
}

// SyncState returns what a client whose newest known update is after needs
// to catch up. Use after = 0 to load a document from scratch.
func (s *Service) SyncState(ctx context.Context, documentID string, after int64) (SyncState, error) {
	if after < 0 {
		return SyncState{}, fmt.Errorf("%w: after must not be negative", ErrInvalid)
	}
	if _, err := s.authorizeDocument(ctx, documentID, permRead); err != nil {
		return SyncState{}, err
	}
	return s.store.SyncState(ctx, documentID, after)
}

// WatchDocument checks that the actor may receive a document's updates
// live. The caller then subscribes to the notifier's feed.
func (s *Service) WatchDocument(ctx context.Context, documentID string) error {
	_, err := s.authorizeDocument(ctx, documentID, permRead)
	return err
}

// Compact replaces the updates up to seqThrough with a snapshot of the
// state they produce, which the client computed. Editors and owners.
func (s *Service) Compact(ctx context.Context, documentID string, seqThrough int64, state []byte) error {
	if seqThrough < 1 {
		return fmt.Errorf("%w: seqThrough must be at least 1", ErrInvalid)
	}
	if len(state) == 0 {
		return fmt.Errorf("%w: state is empty", ErrInvalid)
	}
	if _, err := s.authorizeDocument(ctx, documentID, permWrite); err != nil {
		return err
	}
	return s.store.Compact(ctx, documentID, Snapshot{SeqThrough: seqThrough, State: state, CreatedAt: s.timestamp()})
}

// PutProjection stores the screenplay a client derived from the document.
func (s *Service) PutProjection(ctx context.Context, documentID string, p Projection) error {
	if p.SeqThrough < 0 {
		return fmt.Errorf("%w: seqThrough must not be negative", ErrInvalid)
	}
	if !s.formatVersions[p.FormatVersion] {
		return fmt.Errorf("%w: format version %d is not supported", ErrInvalid, p.FormatVersion)
	}
	if err := p.Screenplay.Validate(); err != nil {
		return fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	d, err := s.authorizeDocument(ctx, documentID, permWrite)
	if err != nil {
		return err
	}
	if d.Kind != KindScreenplay {
		return fmt.Errorf("%w: only screenplays have a projection", ErrInvalid)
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
	if _, err := s.authorizeDocument(ctx, documentID, permRead); err != nil {
		return Projection{}, err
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
