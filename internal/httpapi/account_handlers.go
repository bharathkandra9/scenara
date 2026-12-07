package httpapi

import (
	"net/http"
	"strings"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

// Identity is the signed-in user, as the platform's sign-in reports them.
type Identity struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

// SignIn describes how people sign in to this server.
type SignIn struct {
	// Provider names the identity provider, such as "Google". May be empty.
	Provider string `json:"provider"`
	// Domains are the organisation domains whose accounts may sign in.
	// Empty means any account the provider vouches for.
	Domains []string `json:"domains"`
}

type meResponse struct {
	// User is nil when nobody is signed in, and always on the desktop.
	User *Identity `json:"user"`
	// Accounts says whether this server has user accounts: when true and
	// User is nil, the client should send the user to sign in.
	Accounts bool `json:"accounts"`
	// Live says whether /documents/{id}/live is available.
	Live bool `json:"live"`
	// Images says whether projects can hold images (/projects/{id}/images).
	Images bool `json:"images"`
	// SignIn is absent on the desktop, which has no sign-in.
	SignIn *SignIn `json:"signIn,omitempty"`
}

type membersResponse struct {
	Members []workspace.Member `json:"members"`
}

type setMemberRequest struct {
	Email *string         `json:"email"`
	Role  *workspace.Role `json:"role"`
}

func (a *api) me(w http.ResponseWriter, r *http.Request) error {
	resp := meResponse{Accounts: a.workspace.SupportsSharing(), Live: a.live != nil, Images: a.workspace.SupportsImages(), SignIn: a.signIn}
	if a.identity != nil {
		if id, ok := a.identity(r.Context()); ok {
			resp.User = &id
		}
	}
	writeJSON(w, r, a.logger, http.StatusOK, resp)
	return nil
}

func (a *api) listMembers(w http.ResponseWriter, r *http.Request) error {
	members, err := a.workspace.ListMembers(r.Context(), r.PathValue("projectId"))
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, membersResponse{Members: nonNil(members)})
	return nil
}

func (a *api) setMember(w http.ResponseWriter, r *http.Request) error {
	var req setMemberRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	email, err := required("email", req.Email)
	if err != nil {
		return err
	}
	role, err := required("role", req.Role)
	if err != nil {
		return err
	}
	m, err := a.workspace.SetMember(r.Context(), r.PathValue("projectId"), email, role)
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, m)
	return nil
}

func (a *api) removeMember(w http.ResponseWriter, r *http.Request) error {
	if err := a.workspace.RemoveMember(r.Context(), r.PathValue("projectId"), r.PathValue("userId")); err != nil {
		return workspaceError(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// anonymousRoutes may be called by someone who is not signed in: enough to
// check the server and learn that signing in is needed, and the stateless
// conversions the web app uses while working without an account, which
// read and store nothing.
var anonymousRoutes = func() *http.ServeMux {
	mux := http.NewServeMux()
	for _, pattern := range []string{
		"GET /api/v1/health",
		"GET /api/v1/me",
		"GET /api/v1/format-specs/screenplay/{version}",
		"POST /api/v1/screenplay/statistics",
		"POST /api/v1/interchange/fountain/import",
		"POST /api/v1/interchange/fountain/export",
		"POST /api/v1/interchange/fdx/import",
		"POST /api/v1/interchange/fdx/export",
	} {
		mux.Handle(pattern, http.NotFoundHandler())
	}
	return mux
}()

// AllowsAnonymous reports whether the request is for an endpoint that
// needs nobody to be signed in. Sign-in middleware uses it.
func AllowsAnonymous(r *http.Request) bool {
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		return false
	}
	_, pattern := anonymousRoutes.Handler(r)
	return pattern != ""
}
