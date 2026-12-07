package workspace_test

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/internal/workspace/imagetest"
)

// projectStore knows one project; the image calls need nothing else.
type projectStore struct {
	workspace.Store // nil: other calls panic, failing the test
	deleted         bool
}

func (s *projectStore) GetProject(_ context.Context, id string) (workspace.Project, error) {
	if id != imagetest.ProjectA || s.deleted {
		return workspace.Project{}, workspace.ErrNotFound
	}
	return workspace.Project{ID: id}, nil
}

func (s *projectStore) DeleteProject(_ context.Context, id string) error {
	if _, err := s.GetProject(context.Background(), id); err != nil {
		return err
	}
	s.deleted = true
	return nil
}

// roles gives each user a fixed role in ProjectA.
type roles map[string]workspace.Role

func (r roles) Role(_ context.Context, projectID, userID string) (workspace.Role, error) {
	if role, ok := r[userID]; ok && projectID == imagetest.ProjectA {
		return role, nil
	}
	return "", workspace.ErrNotFound
}
func (roles) ListProjectsFor(context.Context, string) ([]workspace.Project, error) { return nil, nil }
func (roles) ListMembers(context.Context, string) ([]workspace.Member, error)      { return nil, nil }
func (roles) SetMember(context.Context, string, string, workspace.Role, time.Time) (workspace.Member, error) {
	return workspace.Member{}, nil
}
func (roles) RemoveMember(context.Context, string, string) error { return nil }

func encodePNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewGray(image.Rect(0, 0, w, h))
	img.Set(0, 0, color.White)
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func encodeJPEG(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewGray(image.Rect(0, 0, 4, 3)), nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func newService(images workspace.ImageStore, opts workspace.Options) (*workspace.Service, *projectStore) {
	store := &projectStore{}
	opts.Images, opts.Now = images, time.Now
	return workspace.NewService(store, opts), store
}

var local = workspace.WithActor(context.Background(), workspace.LocalActor())

func TestImagesRoundTrip(t *testing.T) {
	s, _ := newService(imagetest.NewMemory(), workspace.Options{})
	data := encodePNG(t, 3, 2)
	img, err := s.PutImage(local, imagetest.ProjectA, data)
	if err != nil {
		t.Fatalf("PutImage: %v", err)
	}
	if img.ContentType != workspace.ContentTypePNG || img.Size != int64(len(data)) || !workspace.ValidHash(img.Hash) {
		t.Errorf("PutImage = %+v", img)
	}
	again, err := s.PutImage(local, imagetest.ProjectA, data)
	if err != nil || again != img {
		t.Errorf("putting the same image again = %+v, %v; want %+v", again, err, img)
	}
	got, r, err := s.OpenImage(local, imagetest.ProjectA, img.Hash)
	if err != nil {
		t.Fatalf("OpenImage: %v", err)
	}
	read, _ := io.ReadAll(r)
	_ = r.Close()
	if got != img || !bytes.Equal(read, data) {
		t.Errorf("OpenImage = %+v", got)
	}
	jpg, err := s.PutImage(local, imagetest.ProjectA, encodeJPEG(t))
	if err != nil || jpg.ContentType != workspace.ContentTypeJPEG {
		t.Fatalf("PutImage(jpeg) = %+v, %v", jpg, err)
	}
	list, err := s.ListImages(local, imagetest.ProjectA)
	if err != nil || len(list) != 2 || list[0].Hash > list[1].Hash {
		t.Errorf("ListImages = %+v, %v; want both, sorted by hash", list, err)
	}
}

func TestImageValidation(t *testing.T) {
	s, _ := newService(imagetest.NewMemory(), workspace.Options{MaxImageBytes: 4096})
	tests := []struct {
		name string
		data []byte
		want error
	}{
		{"empty", nil, workspace.ErrInvalid},
		{"not an image", []byte("<svg onload=alert(1)>"), workspace.ErrInvalid},
		{"a PNG signature on nonsense", []byte("\x89PNG\r\n\x1a\nnonsense"), workspace.ErrInvalid},
		{"too wide", encodePNG(t, workspace.MaxImageSide+1, 1), workspace.ErrInvalid},
		{"too many bytes", append(encodePNG(t, 1, 1), make([]byte, 4096)...), workspace.ErrTooLarge},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := s.PutImage(local, imagetest.ProjectA, tt.data); !errors.Is(err, tt.want) {
				t.Errorf("PutImage = %v, want %v", err, tt.want)
			}
		})
	}
	if _, err := s.PutImage(local, "0190f3c4-0000-7000-8000-0000000000ff", encodePNG(t, 1, 1)); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("an image for a missing project: %v, want ErrNotFound", err)
	}
	for _, hash := range []string{"", "../etc", strings.Repeat("A", 64), strings.Repeat("0", 63)} {
		if _, _, err := s.OpenImage(local, imagetest.ProjectA, hash); !errors.Is(err, workspace.ErrNotFound) {
			t.Errorf("OpenImage(%q) = %v, want ErrNotFound", hash, err)
		}
	}
}

func TestImageQuota(t *testing.T) {
	first, second := encodePNG(t, 1, 1), encodePNG(t, 2, 2)
	s, _ := newService(imagetest.NewMemory(), workspace.Options{MaxProjectImageBytes: int64(len(first) + len(second) - 1)})
	if _, err := s.PutImage(local, imagetest.ProjectA, first); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutImage(local, imagetest.ProjectA, second); !errors.Is(err, workspace.ErrTooLarge) {
		t.Errorf("past the project's limit: %v, want ErrTooLarge", err)
	}
	if _, err := s.PutImage(local, imagetest.ProjectA, first); err != nil {
		t.Errorf("an image the project already has is not charged again: %v", err)
	}
}

func TestImageAccess(t *testing.T) {
	members := roles{"viewer": workspace.RoleViewer, "editor": workspace.RoleEditor}
	s, _ := newService(imagetest.NewMemory(), workspace.Options{Members: members})
	as := func(user string) context.Context {
		return workspace.WithActor(context.Background(), workspace.UserActor(user))
	}
	img, err := s.PutImage(as("editor"), imagetest.ProjectA, encodePNG(t, 1, 1))
	if err != nil {
		t.Fatalf("an editor adds an image: %v", err)
	}
	if _, err := s.PutImage(as("viewer"), imagetest.ProjectA, encodePNG(t, 2, 1)); !errors.Is(err, workspace.ErrForbidden) {
		t.Errorf("a viewer adds an image: %v, want ErrForbidden", err)
	}
	if _, r, err := s.OpenImage(as("viewer"), imagetest.ProjectA, img.Hash); err != nil {
		t.Errorf("a viewer opens an image: %v", err)
	} else {
		_ = r.Close()
	}
	if _, _, err := s.OpenImage(as("stranger"), imagetest.ProjectA, img.Hash); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("a non-member opens an image: %v, want ErrNotFound", err)
	}
	if _, err := s.ListImages(as("stranger"), imagetest.ProjectA); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("a non-member lists images: %v, want ErrNotFound", err)
	}
	if _, err := s.ListImages(context.Background(), imagetest.ProjectA); !errors.Is(err, workspace.ErrUnauthenticated) {
		t.Errorf("listing without an actor: %v, want ErrUnauthenticated", err)
	}
}

func TestImagesUnsupported(t *testing.T) {
	s := workspace.NewService(&projectStore{}, workspace.Options{Now: time.Now})
	if s.SupportsImages() {
		t.Error("SupportsImages without a store")
	}
	if _, err := s.PutImage(local, imagetest.ProjectA, encodePNG(t, 1, 1)); !errors.Is(err, workspace.ErrUnsupported) {
		t.Errorf("PutImage = %v, want ErrUnsupported", err)
	}
	if _, _, err := s.OpenImage(local, imagetest.ProjectA, strings.Repeat("0", 64)); !errors.Is(err, workspace.ErrUnsupported) {
		t.Errorf("OpenImage = %v, want ErrUnsupported", err)
	}
	if _, err := s.ListImages(local, imagetest.ProjectA); !errors.Is(err, workspace.ErrUnsupported) {
		t.Errorf("ListImages = %v, want ErrUnsupported", err)
	}
}

func TestDeletingAProjectDeletesItsImages(t *testing.T) {
	images := imagetest.NewMemory()
	s, _ := newService(images, workspace.Options{})
	if _, err := s.PutImage(local, imagetest.ProjectA, encodePNG(t, 1, 1)); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteProject(local, imagetest.ProjectA); err != nil {
		t.Fatal(err)
	}
	if left, _ := images.ListImages(context.Background(), imagetest.ProjectA); len(left) != 0 {
		t.Errorf("images left after deleting the project: %v", left)
	}
}

func TestAFailedImageCleanupIsLoggedNotReturned(t *testing.T) {
	images := imagetest.NewMemory()
	images.Fail = errors.New("storage unavailable")
	var logs bytes.Buffer
	s, store := newService(images, workspace.Options{Logger: slog.New(slog.NewTextHandler(&logs, nil))})
	if err := s.DeleteProject(local, imagetest.ProjectA); err != nil {
		t.Fatalf("DeleteProject = %v, want success: the project is gone", err)
	}
	if !store.deleted || !strings.Contains(logs.String(), "storage unavailable") {
		t.Errorf("deleted = %v, logs = %q", store.deleted, logs.String())
	}
}
