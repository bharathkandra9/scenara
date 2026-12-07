package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

func TestMeOnTheDesktop(t *testing.T) {
	h := newTestAPI(t, Options{})
	r := do(t, h, http.MethodGet, "/api/v1/me", "")
	mustStatus(t, r, http.StatusOK)
	if got := string(r.body); got != `{"user":null,"accounts":false,"live":false,"images":false}`+"\n" {
		t.Errorf("me = %s", got)
	}
}

func TestMeReportsTheSignedInUser(t *testing.T) {
	h := newTestAPI(t, Options{Identity: func(ctx context.Context) (Identity, bool) {
		return Identity{ID: "u1", Email: "ana@example.com", Name: "Ana"}, true
	}})
	me := decode[meResponse](t, do(t, h, http.MethodGet, "/api/v1/me", ""))
	if me.User == nil || me.User.Email != "ana@example.com" {
		t.Errorf("me = %+v", me)
	}
}

func TestMeDescribesSignIn(t *testing.T) {
	h := newTestAPI(t, Options{SignIn: &SignIn{Provider: "Google", Domains: []string{"studio.example"}}})
	me := decode[meResponse](t, do(t, h, http.MethodGet, "/api/v1/me", ""))
	if me.SignIn == nil || me.SignIn.Provider != "Google" || len(me.SignIn.Domains) != 1 || me.SignIn.Domains[0] != "studio.example" {
		t.Errorf("signIn = %+v", me.SignIn)
	}
}

func TestProjectsCarryTheCallersRole(t *testing.T) {
	h := newTestAPI(t, Options{})
	p, _ := createProjectAndDocument(t, h)
	if p.Role != workspace.RoleOwner {
		t.Errorf("role = %q, want owner for the desktop user", p.Role)
	}
}

func TestMembersAreNotOfferedWithoutAccounts(t *testing.T) {
	h := newTestAPI(t, Options{})
	p, _ := createProjectAndDocument(t, h)
	for _, c := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/projects/" + p.ID + "/members", ""},
		{http.MethodPost, "/api/v1/projects/" + p.ID + "/members", `{"email":"a@example.com","role":"viewer"}`},
		{http.MethodDelete, "/api/v1/projects/" + p.ID + "/members/" + p.ID, ""},
	} {
		r := do(t, h, c.method, c.path, c.body)
		if r.status != http.StatusNotFound || errorCode(t, r) != codeNotFound {
			t.Errorf("%s %s: %d %s", c.method, c.path, r.status, r.body)
		}
	}
}

func TestSetMemberValidatesTheBody(t *testing.T) {
	h := newTestAPI(t, Options{})
	p, _ := createProjectAndDocument(t, h)
	for _, body := range []string{`{"role":"viewer"}`, `{"email":"a@example.com"}`, `{"email":"a@example.com","role":"viewer","x":1}`} {
		r := do(t, h, http.MethodPost, "/api/v1/projects/"+p.ID+"/members", body)
		if r.status != http.StatusBadRequest {
			t.Errorf("%s: %d %s", body, r.status, r.body)
		}
	}
}

func TestNoActorMeansSignInRequired(t *testing.T) {
	h := newTestAPI(t, Options{Guard: func(next http.Handler) http.Handler { return next }})
	r := do(t, h, http.MethodGet, "/api/v1/projects", "")
	if r.status != http.StatusUnauthorized || errorCode(t, r) != CodeUnauthorized {
		t.Errorf("%d %s", r.status, r.body)
	}
}

func TestWorkspaceErrorStatuses(t *testing.T) {
	for err, want := range map[error]int{
		workspace.ErrNotFound:        http.StatusNotFound,
		workspace.ErrInvalid:         http.StatusBadRequest,
		workspace.ErrStale:           http.StatusConflict,
		workspace.ErrUnauthenticated: http.StatusUnauthorized,
		workspace.ErrForbidden:       http.StatusForbidden,
		workspace.ErrUnsupported:     http.StatusNotFound,
	} {
		var api *apiError
		if !errors.As(workspaceError(fmt.Errorf("wrapped: %w", err)), &api) || api.status != want {
			t.Errorf("%v: got %+v, want status %d", err, api, want)
		}
	}
	if plain := errors.New("disk on fire"); workspaceError(plain) != plain {
		t.Error("an unexpected error must stay unmapped, to become a 500")
	}
}

func TestAllowsAnonymous(t *testing.T) {
	for target, want := range map[string]bool{
		"GET /api/v1/health":                       true,
		"GET /api/v1/me":                           true,
		"GET /api/v1/format-specs/screenplay/1":    true,
		"POST /api/v1/screenplay/statistics":       true,
		"POST /api/v1/interchange/fountain/import": true,
		"POST /api/v1/interchange/fountain/export": true,
		"POST /api/v1/interchange/fdx/import":      true,
		"POST /api/v1/interchange/fdx/export":      true,
		"GET /api/v1/screenplay/statistics":        false,
		"GET /api/v1/projects":                     false,
		"POST /api/v1/me":                          false,
		"POST /api/v1/screenplay/paginate":         false,
		"GET /api/v1/healthz":                      false,
		"GET /":                                    false,
	} {
		var method, path string
		fmt.Sscan(target, &method, &path)
		if got := AllowsAnonymous(httptest.NewRequest(method, path, nil)); got != want {
			t.Errorf("%s: %v, want %v", target, got, want)
		}
	}
}
