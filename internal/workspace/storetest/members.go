package storetest

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

// testMembers checks roles end to end: the Service's rules over the
// store's membership data.
func testMembers(t *testing.T, h Harness) {
	store := h.Open(t)
	members, newUser := h.Members(t, store)
	svc := workspace.NewService(store, workspace.Options{FormatVersions: []int{1}, Now: time.Now, Members: members})
	as := func(id string) context.Context { return workspace.WithActor(t.Context(), workspace.UserActor(id)) }

	ownerID := newUser("owner@example.com", "Owner")
	editorID := newUser("Editor@Example.com", "Editor")
	viewerID := newUser("viewer@example.com", "Viewer")
	strangerID := newUser("stranger@example.com", "Stranger")
	owner, editor, viewer, stranger := as(ownerID), as(editorID), as(viewerID), as(strangerID)

	p, err := svc.CreateProject(owner, "Shared")
	if err != nil {
		t.Fatal(err)
	}
	d, err := svc.CreateDocument(owner, p.ID, workspace.KindScreenplay, "Draft")
	if err != nil {
		t.Fatal(err)
	}

	// Emails match without regard to case.
	if m, err := svc.SetMember(owner, p.ID, "editor@example.com", workspace.RoleEditor); err != nil || m.UserID != editorID || m.Role != workspace.RoleEditor {
		t.Fatalf("add editor: %+v, %v", m, err)
	}
	if _, err := svc.SetMember(owner, p.ID, "viewer@example.com", workspace.RoleViewer); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetMember(owner, p.ID, "nobody@example.com", workspace.RoleViewer); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("add unknown email: %v", err)
	}

	list, err := svc.ListMembers(viewer, p.ID)
	if err != nil || len(list) != 3 {
		t.Fatalf("members = %+v, %v", list, err)
	}
	roles := map[string]workspace.Role{}
	for _, m := range list {
		roles[m.UserID] = m.Role
		if m.Email == "" || m.Name == "" {
			t.Errorf("member without email or name: %+v", m)
		}
	}
	if roles[ownerID] != workspace.RoleOwner || roles[editorID] != workspace.RoleEditor || roles[viewerID] != workspace.RoleViewer {
		t.Errorf("roles = %v", roles)
	}

	// Each user sees their own role, and only their own projects.
	if ps, err := svc.ListProjects(viewer); err != nil || len(ps) != 1 || ps[0].Role != workspace.RoleViewer {
		t.Errorf("viewer's projects = %+v, %v", ps, err)
	}
	if ps, err := svc.ListProjects(stranger); err != nil || len(ps) != 0 {
		t.Errorf("stranger's projects = %+v, %v", ps, err)
	}

	checks := []struct {
		name string
		err  error
		want error
	}{
		{"viewer reads", get(svc.SyncState(viewer, d.ID, 0)), nil},
		{"viewer writes", get(svc.AppendUpdate(viewer, d.ID, []byte("u"))), workspace.ErrForbidden},
		{"viewer creates a document", get(svc.CreateDocument(viewer, p.ID, workspace.KindScreenplay, "x")), workspace.ErrForbidden},
		{"editor writes", get(svc.AppendUpdate(editor, d.ID, []byte("u"))), nil},
		{"editor renames the project", get(svc.RenameProject(editor, p.ID, "x")), workspace.ErrForbidden},
		{"editor manages members", get(svc.SetMember(editor, p.ID, "stranger@example.com", workspace.RoleOwner)), workspace.ErrForbidden},
		{"stranger reads the project", get(svc.GetProject(stranger, p.ID)), workspace.ErrNotFound},
		{"stranger reads the document", get(svc.SyncState(stranger, d.ID, 0)), workspace.ErrNotFound},
		{"stranger lists members", get(svc.ListMembers(stranger, p.ID)), workspace.ErrNotFound},
		{"last owner demoted", get(svc.SetMember(owner, p.ID, "owner@example.com", workspace.RoleEditor)), workspace.ErrInvalid},
		{"last owner removed", svc.RemoveMember(owner, p.ID, ownerID), workspace.ErrInvalid},
		{"editor removes the viewer", svc.RemoveMember(editor, p.ID, viewerID), workspace.ErrForbidden},
		{"viewer leaves", svc.RemoveMember(viewer, p.ID, viewerID), nil},
		{"viewer is gone", get(svc.GetProject(viewer, p.ID)), workspace.ErrNotFound},
		{"remove a non-member", svc.RemoveMember(owner, p.ID, strangerID), workspace.ErrNotFound},
	}
	for _, c := range checks {
		if !errors.Is(c.err, c.want) || (c.want == nil && c.err != nil) {
			t.Errorf("%s: err = %v, want %v", c.name, c.err, c.want)
		}
	}

	// With a second owner, the first may step down.
	if _, err := svc.SetMember(owner, p.ID, "editor@example.com", workspace.RoleOwner); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetMember(owner, p.ID, "owner@example.com", workspace.RoleViewer); err != nil {
		t.Errorf("owner steps down with another owner present: %v", err)
	}

	if err := svc.DeleteProject(editor, p.ID); err != nil {
		t.Fatal(err)
	}
	if ps, err := svc.ListProjects(owner); err != nil || len(ps) != 0 {
		t.Errorf("deleted project still listed: %+v, %v", ps, err)
	}
}

// get drops a call's value, keeping its error.
func get[T any](_ T, err error) error { return err }
