package workspace

import (
	"context"
	"errors"
	"time"
)

// Access errors. Callers map them to responses at the delivery boundary.
var (
	// ErrUnauthenticated means the call has no actor: nobody is signed in.
	ErrUnauthenticated = errors.New("not signed in")
	// ErrForbidden means the actor is a member but their role does not
	// allow the action. Non-members get ErrNotFound instead, so they cannot
	// tell whether a project exists.
	ErrForbidden = errors.New("not allowed")
	// ErrUnsupported means this deployment does not offer the feature, such
	// as sharing on the single-user desktop sidecar.
	ErrUnsupported = errors.New("not supported here")
)

// Role is a member's level of access to a project.
type Role string

// Roles, from least to most access.
const (
	RoleViewer Role = "viewer" // read the project and its documents
	RoleEditor Role = "editor" // also create, edit and rename documents
	RoleOwner  Role = "owner"  // also rename or delete the project and manage members
)

// Valid reports whether r is a known role.
func (r Role) Valid() bool { return r == RoleViewer || r == RoleEditor || r == RoleOwner }

type permission int

const (
	permRead permission = iota
	permWrite
	permManage
)

func (r Role) allows(p permission) bool {
	switch r {
	case RoleOwner:
		return true
	case RoleEditor:
		return p <= permWrite
	case RoleViewer:
		return p == permRead
	default:
		return false
	}
}

// Actor is who a call is made for.
type Actor struct {
	// UserID is the signed-in user. Empty for the local actor.
	UserID string
	local  bool
}

// LocalActor is the only user of a single-user deployment (the desktop
// sidecar). It may do anything, and there are no memberships to check.
func LocalActor() Actor { return Actor{local: true} }

// IsLocal reports whether this is the single user of a desktop deployment.
func (a Actor) IsLocal() bool { return a.local }

// UserActor is a signed-in user of a multi-user deployment.
func UserActor(userID string) Actor { return Actor{UserID: userID} }

type actorKey struct{}

// WithActor returns a context carrying the actor for workspace calls.
func WithActor(ctx context.Context, a Actor) context.Context {
	return context.WithValue(ctx, actorKey{}, a)
}

// ActorFrom returns the actor in ctx, if there is one.
func ActorFrom(ctx context.Context) (Actor, bool) {
	a, ok := ctx.Value(actorKey{}).(Actor)
	return a, ok
}

// Member is a user's membership of a project.
type Member struct {
	UserID string `json:"userId"`
	Email  string `json:"email"`
	Name   string `json:"name"`
	Role   Role   `json:"role"`
}

// MemberStore persists project memberships. Only multi-user deployments
// have one; the Service refuses non-local actors without it.
type MemberStore interface {
	// Role returns ErrNotFound if the user is not a member.
	Role(ctx context.Context, projectID, userID string) (Role, error)
	// ListProjectsFor returns the user's projects, newest first, each with
	// the user's Role set.
	ListProjectsFor(ctx context.Context, userID string) ([]Project, error)
	ListMembers(ctx context.Context, projectID string) ([]Member, error)
	// SetMember adds or updates the member with this email, matched without
	// regard to case. It returns ErrNotFound if no user has the email (they
	// must have signed in once) or the project does not exist.
	SetMember(ctx context.Context, projectID, email string, role Role, at time.Time) (Member, error)
	// RemoveMember returns ErrNotFound if the user is not a member.
	RemoveMember(ctx context.Context, projectID, userID string) error
	//
	// SetMember and RemoveMember return ErrInvalid if the change would leave
	// the project without an owner. The store checks this in the same
	// transaction as the change, so two owners stepping down at once cannot
	// both succeed.
}

// authorize checks that the actor in ctx may act on the project and
// returns their role. The local actor is treated as an owner.
func (s *Service) authorize(ctx context.Context, projectID string, need permission) (Role, error) {
	actor, ok := ActorFrom(ctx)
	if !ok {
		return "", ErrUnauthenticated
	}
	if actor.local {
		return RoleOwner, nil
	}
	if s.members == nil || actor.UserID == "" {
		return "", ErrForbidden // a user actor on a single-user deployment is a wiring mistake
	}
	role, err := s.members.Role(ctx, projectID, actor.UserID)
	if err != nil {
		return "", err // ErrNotFound for non-members
	}
	if !role.allows(need) {
		return "", ErrForbidden
	}
	return role, nil
}

// authorizeDocument loads a document and checks access to its project.
func (s *Service) authorizeDocument(ctx context.Context, documentID string, need permission) (Document, error) {
	if !validID(documentID) {
		return Document{}, ErrNotFound
	}
	doc, err := s.store.GetDocument(ctx, documentID)
	if err != nil {
		return Document{}, err
	}
	if _, err := s.authorize(ctx, doc.ProjectID, need); err != nil {
		return Document{}, err
	}
	return doc, nil
}
