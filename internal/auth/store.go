package auth

import (
	"context"
	"errors"
	"time"
)

// Store errors.
var (
	// ErrNotFound means no such session or sign-in, or it has expired.
	ErrNotFound = errors.New("not found")
	// ErrEmailTaken means another account already uses the email address.
	ErrEmailTaken = errors.New("email address belongs to another account")
)

// User is a signed-in person, as the rest of the application sees them.
type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

// Identity is what the identity provider says about the person signing in.
type Identity struct {
	Issuer  string
	Subject string
	Email   string
	Name    string
}

// Login is a sign-in in progress, kept between the redirect to the
// identity provider and its callback.
type Login struct {
	StateHash []byte
	Verifier  string // the PKCE code verifier
	Nonce     string
	ReturnTo  string // a path on this site
	ExpiresAt time.Time
	// Desktop is set when the desktop app started the sign-in; it is then
	// finished by a grant sent to the app, not by a browser session.
	Desktop *DesktopLogin
}

// DesktopLogin is what a desktop sign-in sends back to the app (RFC 8252):
// where the app listens on loopback, its state, and its PKCE challenge.
type DesktopLogin struct {
	RedirectURI string
	State       string
	Challenge   string // S256 code challenge
}

// DesktopGrant is a one-time code the desktop app exchanges for a session,
// proving with its PKCE verifier that it started the sign-in.
type DesktopGrant struct {
	CodeHash  []byte
	UserID    string
	Challenge string
	ExpiresAt time.Time
}

// Session is a signed-in browser or desktop app. Only a hash of its token
// is stored.
type Session struct {
	TokenHash []byte
	UserID    string
	CreatedAt time.Time
	ExpiresAt time.Time
}

// Store persists accounts, sessions and sign-ins in progress.
type Store interface {
	// UpsertUser finds the user by (Issuer, Subject), creating them or
	// updating their email and name. It returns ErrEmailTaken if another
	// user has the email.
	UpsertUser(ctx context.Context, id Identity, at time.Time) (User, error)

	CreateSession(ctx context.Context, s Session) error
	// SessionUser returns the user of an unexpired session, or ErrNotFound.
	SessionUser(ctx context.Context, tokenHash []byte, now time.Time) (User, error)
	DeleteSession(ctx context.Context, tokenHash []byte) error

	CreateLogin(ctx context.Context, l Login) error
	// TakeLogin returns and deletes an unexpired sign-in, so each is used
	// once. It returns ErrNotFound if there is none.
	TakeLogin(ctx context.Context, stateHash []byte, now time.Time) (Login, error)

	CreateDesktopGrant(ctx context.Context, g DesktopGrant) error
	// TakeDesktopGrant returns and deletes an unexpired grant, so each is
	// used once. It returns ErrNotFound if there is none.
	TakeDesktopGrant(ctx context.Context, codeHash []byte, now time.Time) (DesktopGrant, error)

	// DeleteExpired removes expired sessions, sign-ins and grants.
	DeleteExpired(ctx context.Context, now time.Time) error
}
