package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/bharathkandra9/scenara/internal/auth"
	"github.com/bharathkandra9/scenara/internal/storage/postgres/pgsqlc"
)

// uniqueViolation is PostgreSQL's SQLSTATE for a broken unique constraint.
const uniqueViolation = "23505"

func toUser(u pgsqlc.User) auth.User { return auth.User{ID: u.ID, Email: u.Email, Name: u.Name} }

func authNotFound(err error, what string) error { return notFound(err, auth.ErrNotFound, what) }

// UpsertUser implements auth.Store.
func (s *Store) UpsertUser(ctx context.Context, id auth.Identity, at time.Time) (auth.User, error) {
	var user auth.User
	err := s.inTx(ctx, readWrite, func(q *pgsqlc.Queries) error {
		existing, err := q.GetUserBySubject(ctx, pgsqlc.GetUserBySubjectParams{Issuer: id.Issuer, Subject: id.Subject})
		var row pgsqlc.User
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			newID, idErr := uuid.NewV7()
			if idErr != nil {
				return fmt.Errorf("new user id: %w", idErr)
			}
			row, err = q.CreateUser(ctx, pgsqlc.CreateUserParams{
				ID: newID.String(), Issuer: id.Issuer, Subject: id.Subject, Email: id.Email, Name: id.Name, CreatedAt: at,
			})
		case err != nil:
			return fmt.Errorf("find user: %w", err)
		default:
			row, err = q.UpdateUserProfile(ctx, pgsqlc.UpdateUserProfileParams{
				Email: id.Email, Name: id.Name, UpdatedAt: at, ID: existing.ID,
			})
		}
		if err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == uniqueViolation {
				return auth.ErrEmailTaken
			}
			return fmt.Errorf("save user: %w", err)
		}
		user = toUser(row)
		return nil
	})
	return user, err
}

// CreateSession implements auth.Store.
func (s *Store) CreateSession(ctx context.Context, sess auth.Session) error {
	if err := s.q.CreateSession(ctx, pgsqlc.CreateSessionParams{
		TokenHash: sess.TokenHash, UserID: sess.UserID, CreatedAt: sess.CreatedAt, ExpiresAt: sess.ExpiresAt,
	}); err != nil {
		return fmt.Errorf("create session: %w", err)
	}
	return nil
}

// SessionUser implements auth.Store.
func (s *Store) SessionUser(ctx context.Context, tokenHash []byte, now time.Time) (auth.User, error) {
	row, err := s.q.SessionUser(ctx, pgsqlc.SessionUserParams{TokenHash: tokenHash, ExpiresAt: now})
	if err != nil {
		return auth.User{}, authNotFound(err, "get session")
	}
	return toUser(row), nil
}

// DeleteSession implements auth.Store.
func (s *Store) DeleteSession(ctx context.Context, tokenHash []byte) error {
	if err := s.q.DeleteSession(ctx, tokenHash); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// CreateLogin implements auth.Store.
func (s *Store) CreateLogin(ctx context.Context, l auth.Login) error {
	params := pgsqlc.CreateLoginParams{
		StateHash: l.StateHash, Verifier: l.Verifier, Nonce: l.Nonce, ReturnTo: l.ReturnTo, ExpiresAt: l.ExpiresAt,
	}
	if d := l.Desktop; d != nil {
		params.DesktopRedirect, params.DesktopState, params.DesktopChallenge = d.RedirectURI, d.State, d.Challenge
	}
	if err := s.q.CreateLogin(ctx, params); err != nil {
		return fmt.Errorf("create login: %w", err)
	}
	return nil
}

// TakeLogin implements auth.Store.
func (s *Store) TakeLogin(ctx context.Context, stateHash []byte, now time.Time) (auth.Login, error) {
	row, err := s.q.TakeLogin(ctx, pgsqlc.TakeLoginParams{StateHash: stateHash, ExpiresAt: now})
	if err != nil {
		return auth.Login{}, authNotFound(err, "take login")
	}
	login := auth.Login{
		StateHash: row.StateHash, Verifier: row.Verifier, Nonce: row.Nonce, ReturnTo: row.ReturnTo, ExpiresAt: row.ExpiresAt.UTC(),
	}
	if row.DesktopRedirect != "" {
		login.Desktop = &auth.DesktopLogin{RedirectURI: row.DesktopRedirect, State: row.DesktopState, Challenge: row.DesktopChallenge}
	}
	return login, nil
}

// CreateDesktopGrant implements auth.Store.
func (s *Store) CreateDesktopGrant(ctx context.Context, g auth.DesktopGrant) error {
	if err := s.q.CreateDesktopGrant(ctx, pgsqlc.CreateDesktopGrantParams{
		CodeHash: g.CodeHash, UserID: g.UserID, Challenge: g.Challenge, ExpiresAt: g.ExpiresAt,
	}); err != nil {
		return fmt.Errorf("create desktop grant: %w", err)
	}
	return nil
}

// TakeDesktopGrant implements auth.Store.
func (s *Store) TakeDesktopGrant(ctx context.Context, codeHash []byte, now time.Time) (auth.DesktopGrant, error) {
	row, err := s.q.TakeDesktopGrant(ctx, pgsqlc.TakeDesktopGrantParams{CodeHash: codeHash, ExpiresAt: now})
	if err != nil {
		return auth.DesktopGrant{}, authNotFound(err, "take desktop grant")
	}
	return auth.DesktopGrant{CodeHash: row.CodeHash, UserID: row.UserID, Challenge: row.Challenge, ExpiresAt: row.ExpiresAt.UTC()}, nil
}

// DeleteExpired implements auth.Store.
func (s *Store) DeleteExpired(ctx context.Context, now time.Time) error {
	if _, err := s.q.DeleteExpiredSessions(ctx, now); err != nil {
		return fmt.Errorf("delete expired sessions: %w", err)
	}
	if _, err := s.q.DeleteExpiredLogins(ctx, now); err != nil {
		return fmt.Errorf("delete expired logins: %w", err)
	}
	if _, err := s.q.DeleteExpiredDesktopGrants(ctx, now); err != nil {
		return fmt.Errorf("delete expired desktop grants: %w", err)
	}
	return nil
}
