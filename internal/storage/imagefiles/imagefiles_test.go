package imagefiles

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/internal/workspace/imagetest"
)

func open(t *testing.T) workspace.ImageStore {
	s, err := Open(filepath.Join(t.TempDir(), "images"))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestStore(t *testing.T) { imagetest.Run(t, open) }

func TestRefusesPathsOutsideItsFolder(t *testing.T) {
	s := open(t)
	ctx := context.Background()
	img := imagetest.Image(workspace.ContentTypePNG, []byte("x"))
	for _, c := range []struct{ project, hash string }{
		{"../escape", img.Hash},
		{imagetest.ProjectA, "../../" + strings.Repeat("a", 58)},
		{imagetest.ProjectA, strings.ToUpper(img.Hash)},
	} {
		if err := s.PutImage(ctx, c.project, workspace.Image{Hash: c.hash}, []byte("x")); !errors.Is(err, workspace.ErrNotFound) {
			t.Errorf("PutImage(%q, %q) = %v, want ErrNotFound", c.project, c.hash, err)
		}
	}
}

func TestSkipsInterruptedUploads(t *testing.T) {
	root := filepath.Join(t.TempDir(), "images")
	s, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, imagetest.ProjectA), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, imagetest.ProjectA, ".upload-123"), []byte("half"), 0o600); err != nil {
		t.Fatal(err)
	}
	images, err := s.ListImages(context.Background(), imagetest.ProjectA)
	if err != nil || len(images) != 0 {
		t.Errorf("ListImages = %v, %v; want none", images, err)
	}
}

func TestFilesAreOwnerOnly(t *testing.T) {
	if os.PathSeparator == '\\' {
		t.Skip("Windows has no Unix permissions; the folder is private to the user's profile")
	}
	root := filepath.Join(t.TempDir(), "images")
	s, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	img := imagetest.Image(workspace.ContentTypePNG, []byte("x"))
	if err := s.PutImage(context.Background(), imagetest.ProjectA, img, []byte("x")); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{root, filepath.Join(root, imagetest.ProjectA), filepath.Join(root, imagetest.ProjectA, img.Hash)} {
		info, err := os.Stat(p)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm()&0o077 != 0 {
			t.Errorf("%s has mode %v, want owner-only", p, info.Mode().Perm())
		}
	}
}
