// Package imagefiles keeps projects' images as files in a directory, for
// the desktop sidecar: one folder per project, one file per image, named
// by its hash.
package imagefiles

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/google/uuid"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

// Store is a workspace.ImageStore on the file system.
type Store struct {
	root string
}

// Open returns a store keeping images under root, creating it owner-only:
// images are the user's unpublished work.
func Open(root string) (*Store, error) {
	if !filepath.IsAbs(root) {
		return nil, fmt.Errorf("imagefiles: %q is not an absolute path", root)
	}
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, fmt.Errorf("imagefiles: create %s: %w", root, err)
	}
	return &Store{root: root}, nil
}

// dir is the project's folder. The service validates ids and hashes; they
// are checked again here because they become paths.
func (s *Store) dir(projectID string) (string, error) {
	if parsed, err := uuid.Parse(projectID); err != nil || parsed.String() != projectID {
		return "", workspace.ErrNotFound
	}
	return filepath.Join(s.root, projectID), nil
}

func (s *Store) path(projectID, hash string) (string, error) {
	dir, err := s.dir(projectID)
	if err != nil || !workspace.ValidHash(hash) {
		return "", workspace.ErrNotFound
	}
	return filepath.Join(dir, hash), nil
}

// PutImage implements workspace.ImageStore. The image is written to a
// temporary file and renamed into place, so a reader never sees half of
// one, and concurrent puts of the same image each rename identical bytes.
func (s *Store) PutImage(_ context.Context, projectID string, img workspace.Image, data []byte) (err error) {
	path, err := s.path(projectID, img.Hash)
	if err != nil {
		return err
	}
	if _, err := os.Stat(path); err == nil {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("imagefiles: create project folder: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".upload-*") // owner-only
	if err != nil {
		return fmt.Errorf("imagefiles: create temporary file: %w", err)
	}
	defer func() {
		if err != nil {
			_ = os.Remove(tmp.Name()) // best effort; the error being returned matters more
		}
	}()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close() // already failing
		return fmt.Errorf("imagefiles: write image: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close() // already failing
		return fmt.Errorf("imagefiles: write image: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("imagefiles: write image: %w", err)
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		return fmt.Errorf("imagefiles: store image: %w", err)
	}
	return nil
}

// OpenImage implements workspace.ImageStore.
func (s *Store) OpenImage(_ context.Context, projectID, hash string) (workspace.Image, io.ReadCloser, error) {
	path, err := s.path(projectID, hash)
	if err != nil {
		return workspace.Image{}, nil, err
	}
	f, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return workspace.Image{}, nil, workspace.ErrNotFound
	}
	if err != nil {
		return workspace.Image{}, nil, fmt.Errorf("imagefiles: open image: %w", err)
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close() // already failing
		return workspace.Image{}, nil, fmt.Errorf("imagefiles: open image: %w", err)
	}
	head := make([]byte, 8)
	n, err := io.ReadFull(f, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		_ = f.Close() // already failing
		return workspace.Image{}, nil, fmt.Errorf("imagefiles: read image: %w", err)
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		_ = f.Close() // already failing
		return workspace.Image{}, nil, fmt.Errorf("imagefiles: read image: %w", err)
	}
	return workspace.Image{Hash: hash, ContentType: workspace.SniffImage(head[:n]), Size: info.Size()}, f, nil
}

// ListImages implements workspace.ImageStore.
func (s *Store) ListImages(_ context.Context, projectID string) ([]workspace.Image, error) {
	dir, err := s.dir(projectID)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("imagefiles: list images: %w", err)
	}
	images := make([]workspace.Image, 0, len(entries))
	for _, e := range entries {
		if !e.Type().IsRegular() || !workspace.ValidHash(e.Name()) {
			continue // a temporary file from an upload in progress or interrupted
		}
		info, err := e.Info()
		if errors.Is(err, fs.ErrNotExist) {
			continue // deleted meanwhile
		}
		if err != nil {
			return nil, fmt.Errorf("imagefiles: list images: %w", err)
		}
		images = append(images, workspace.Image{Hash: e.Name(), Size: info.Size()})
	}
	return images, nil
}

// DeleteProjectImages implements workspace.ImageStore.
func (s *Store) DeleteProjectImages(_ context.Context, projectID string) error {
	dir, err := s.dir(projectID)
	if err != nil {
		return err
	}
	if err := os.RemoveAll(dir); err != nil {
		return fmt.Errorf("imagefiles: delete project images: %w", err)
	}
	return nil
}
