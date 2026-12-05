package postgres

import (
	"context"
	"fmt"
	"time"

	"github.com/bharathkandra9/scenara/internal/storage/postgres/pgsqlc"
	"github.com/bharathkandra9/scenara/internal/workspace"
)

// Role implements workspace.MemberStore.
func (s *Store) Role(ctx context.Context, projectID, userID string) (workspace.Role, error) {
	role, err := s.q.MemberRole(ctx, pgsqlc.MemberRoleParams{ProjectID: projectID, UserID: userID})
	if err != nil {
		return "", wsNotFound(err, "get role")
	}
	return workspace.Role(role), nil
}

// ListProjectsFor implements workspace.MemberStore.
func (s *Store) ListProjectsFor(ctx context.Context, userID string) ([]workspace.Project, error) {
	rows, err := s.q.ListProjectsFor(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list projects: %w", err)
	}
	projects := make([]workspace.Project, len(rows))
	for i, row := range rows {
		projects[i] = workspace.Project{
			ID: row.ID, Title: row.Title, CreatedAt: row.CreatedAt.UTC(), UpdatedAt: row.UpdatedAt.UTC(),
			Role: workspace.Role(row.Role),
		}
	}
	return projects, nil
}

// ListMembers implements workspace.MemberStore.
func (s *Store) ListMembers(ctx context.Context, projectID string) ([]workspace.Member, error) {
	rows, err := s.q.ListMembers(ctx, projectID)
	if err != nil {
		return nil, fmt.Errorf("list members: %w", err)
	}
	members := make([]workspace.Member, len(rows))
	for i, row := range rows {
		members[i] = workspace.Member{UserID: row.ID, Email: row.Email, Name: row.Name, Role: workspace.Role(row.Role)}
	}
	return members, nil
}

// errNoOwner is returned when a change would leave a project without an owner.
var errNoOwner = fmt.Errorf("%w: a project needs at least one owner", workspace.ErrInvalid)

// SetMember implements workspace.MemberStore. It locks the project's row,
// so concurrent membership changes to one project run one at a time and
// the owner count it checks cannot change underneath it.
func (s *Store) SetMember(ctx context.Context, projectID, email string, role workspace.Role, at time.Time) (workspace.Member, error) {
	var member workspace.Member
	err := s.inTx(ctx, readWrite, func(q *pgsqlc.Queries) error {
		if _, err := q.LockProject(ctx, projectID); err != nil {
			return wsNotFound(err, "lock project")
		}
		user, err := q.GetUserByEmail(ctx, email)
		if err != nil {
			return wsNotFound(err, "find user")
		}
		if err := q.UpsertMember(ctx, pgsqlc.UpsertMemberParams{
			ProjectID: projectID, UserID: user.ID, Role: string(role), CreatedAt: at,
		}); err != nil {
			return fmt.Errorf("set member: %w", err)
		}
		if err := requireOwner(ctx, q, projectID); err != nil {
			return err
		}
		member = workspace.Member{UserID: user.ID, Email: user.Email, Name: user.Name, Role: role}
		return nil
	})
	return member, err
}

// RemoveMember implements workspace.MemberStore, with the same locking as SetMember.
func (s *Store) RemoveMember(ctx context.Context, projectID, userID string) error {
	return s.inTx(ctx, readWrite, func(q *pgsqlc.Queries) error {
		if _, err := q.LockProject(ctx, projectID); err != nil {
			return wsNotFound(err, "lock project")
		}
		n, err := q.DeleteMember(ctx, pgsqlc.DeleteMemberParams{ProjectID: projectID, UserID: userID})
		if err != nil {
			return fmt.Errorf("remove member: %w", err)
		}
		if n == 0 {
			return workspace.ErrNotFound
		}
		return requireOwner(ctx, q, projectID)
	})
}

// requireOwner fails, rolling back the transaction, if the project has no owner left.
func requireOwner(ctx context.Context, q *pgsqlc.Queries, projectID string) error {
	owners, err := q.CountOwners(ctx, projectID)
	if err != nil {
		return fmt.Errorf("count owners: %w", err)
	}
	if owners == 0 {
		return errNoOwner
	}
	return nil
}
