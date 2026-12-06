// Package remote connects the desktop sidecar to a SCENARA server, so the
// desktop app can sign in, keep chosen projects in sync with the account,
// and collaborate. The desktop works fully without it (ADR 0006).
//
// It keeps the account (server, session token, user) and the links between
// local and server projects and documents in the data directory, and offers
// the webview a proxy to the server's API that adds the session token, so
// the token never reaches the webview.
package remote

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// User is the signed-in person, as the server reports them.
type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

// Account is a signed-in server.
type Account struct {
	Server    string    `json:"server"`
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expiresAt"`
	User      User      `json:"user"`
}

// Links map local project and document IDs to their server IDs.
type Links struct {
	Projects  map[string]string `json:"projects"`
	Documents map[string]string `json:"documents"`
}

func emptyLinks() Links { return Links{Projects: map[string]string{}, Documents: map[string]string{}} }

// state is what is kept on disk. Links are kept per server account, so
// signing in to another server or as someone else does not mix them up.
type state struct {
	Account *Account         `json:"account,omitempty"`
	Links   map[string]Links `json:"links"`
}

// store persists the state in one owner-only file, rewritten atomically.
// The session token is kept there, beside the workspace database, with the
// same protection: the data directory is readable by its owner only.
type store struct {
	mu    sync.Mutex
	path  string
	state state
}

// stateFile is the file's name in the data directory.
const stateFile = "remote.json"

func openStore(dataDir string) (*store, error) {
	s := &store{path: filepath.Join(dataDir, stateFile), state: state{Links: map[string]Links{}}}
	data, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", stateFile, err)
	}
	if err := json.Unmarshal(data, &s.state); err != nil {
		return nil, fmt.Errorf("parse %s: %w", stateFile, err)
	}
	if s.state.Links == nil {
		s.state.Links = map[string]Links{}
	}
	return s, nil
}

func linksKey(a *Account) string { return a.Server + " " + a.User.ID }

func (s *store) account() *Account {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Account == nil {
		return nil
	}
	a := *s.state.Account
	return &a
}

func (s *store) setAccount(a *Account) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	prev := s.state.Account
	s.state.Account = a
	if err := s.save(); err != nil {
		s.state.Account = prev
		return err
	}
	return nil
}

// links returns the signed-in account's links, or empty ones.
func (s *store) links() Links {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := emptyLinks()
	if s.state.Account == nil {
		return out
	}
	l := s.state.Links[linksKey(s.state.Account)]
	for k, v := range l.Projects {
		out.Projects[k] = v
	}
	for k, v := range l.Documents {
		out.Documents[k] = v
	}
	return out
}

// errSignedOut is returned when links change while nobody is signed in.
var errSignedOut = errors.New("not signed in")

// updateLinks changes the signed-in account's links and saves them.
func (s *store) updateLinks(change func(*Links)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Account == nil {
		return errSignedOut
	}
	key := linksKey(s.state.Account)
	old, had := s.state.Links[key]
	next := emptyLinks()
	for k, v := range old.Projects {
		next.Projects[k] = v
	}
	for k, v := range old.Documents {
		next.Documents[k] = v
	}
	change(&next)
	s.state.Links[key] = next
	if err := s.save(); err != nil {
		if had {
			s.state.Links[key] = old
		} else {
			delete(s.state.Links, key)
		}
		return err
	}
	return nil
}

// save writes the state to a temporary file and renames it over the old
// one, so a crash leaves either the old or the new state, never half.
func (s *store) save() error {
	data, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return fmt.Errorf("encode %s: %w", stateFile, err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), stateFile+".*")
	if err != nil {
		return fmt.Errorf("save %s: %w", stateFile, err)
	}
	defer func() { _ = os.Remove(tmp.Name()) }() // gone after the rename; cleans up on failure
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close() // already failing
		return fmt.Errorf("save %s: %w", stateFile, err)
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close() // already failing
		return fmt.Errorf("save %s: %w", stateFile, err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close() // already failing
		return fmt.Errorf("save %s: %w", stateFile, err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("save %s: %w", stateFile, err)
	}
	if err := os.Rename(tmp.Name(), s.path); err != nil {
		return fmt.Errorf("save %s: %w", stateFile, err)
	}
	return nil
}
