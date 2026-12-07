// Package imagetest is a test suite every workspace.ImageStore must pass,
// and an in-memory store for tests of code that uses one.
package imagetest

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

// Projects used by the suite. Stores may assume well-formed ids.
const (
	ProjectA = "0190f3c4-0000-7000-8000-00000000000a"
	ProjectB = "0190f3c4-0000-7000-8000-00000000000b"
)

// Image returns a stored-image description for data, as the service would.
func Image(contentType string, data []byte) workspace.Image {
	sum := sha256.Sum256(data)
	return workspace.Image{Hash: hex.EncodeToString(sum[:]), ContentType: contentType, Size: int64(len(data))}
}

// Run runs the suite against fresh stores from open, which registers its
// own cleanup.
func Run(t *testing.T, open func(t *testing.T) workspace.ImageStore) {
	t.Run("PutOpenListDelete", func(t *testing.T) { testLifecycle(t, open(t)) })
	t.Run("PuttingAgainChangesNothing", func(t *testing.T) { testIdempotent(t, open(t)) })
	t.Run("ProjectsAreSeparate", func(t *testing.T) { testSeparate(t, open(t)) })
	t.Run("ConcurrentPutsOfOneImage", func(t *testing.T) { testConcurrent(t, open(t)) })
}

var (
	pngData  = []byte("\x89PNG\r\n\x1a\nnot really a picture, which stores don't check")
	jpegData = append([]byte{0xff, 0xd8, 0xff}, []byte("a stand-in jpeg")...)
)

func read(t *testing.T, s workspace.ImageStore, project, hash string) (workspace.Image, []byte) {
	t.Helper()
	img, r, err := s.OpenImage(context.Background(), project, hash)
	if err != nil {
		t.Fatalf("OpenImage: %v", err)
	}
	defer func() { _ = r.Close() }() // read-only; nothing to lose
	data, err := io.ReadAll(r)
	if err != nil {
		t.Fatalf("read image: %v", err)
	}
	return img, data
}

func list(t *testing.T, s workspace.ImageStore, project string) []workspace.Image {
	t.Helper()
	images, err := s.ListImages(context.Background(), project)
	if err != nil {
		t.Fatalf("ListImages: %v", err)
	}
	for i := range images {
		images[i].ContentType = "" // optional in listings
	}
	slices.SortFunc(images, func(a, b workspace.Image) int { return strings.Compare(a.Hash, b.Hash) })
	return images
}

func sorted(images ...workspace.Image) []workspace.Image {
	out := make([]workspace.Image, len(images))
	for i, img := range images {
		out[i] = workspace.Image{Hash: img.Hash, Size: img.Size}
	}
	slices.SortFunc(out, func(a, b workspace.Image) int { return strings.Compare(a.Hash, b.Hash) })
	return out
}

func testLifecycle(t *testing.T, s workspace.ImageStore) {
	ctx := context.Background()
	if got := list(t, s, ProjectA); len(got) != 0 {
		t.Fatalf("a new project lists %v", got)
	}
	p, j := Image(workspace.ContentTypePNG, pngData), Image(workspace.ContentTypeJPEG, jpegData)
	for _, c := range []struct {
		img  workspace.Image
		data []byte
	}{{p, pngData}, {j, jpegData}} {
		if err := s.PutImage(ctx, ProjectA, c.img, c.data); err != nil {
			t.Fatalf("PutImage: %v", err)
		}
	}
	for _, c := range []struct {
		img  workspace.Image
		data []byte
	}{{p, pngData}, {j, jpegData}} {
		img, data := read(t, s, ProjectA, c.img.Hash)
		if img != c.img || !bytes.Equal(data, c.data) {
			t.Errorf("OpenImage = %+v, %q; want %+v, %q", img, data, c.img, c.data)
		}
	}
	if got, want := list(t, s, ProjectA), sorted(p, j); !slices.Equal(got, want) {
		t.Errorf("ListImages = %+v, want %+v", got, want)
	}
	missing := strings.Repeat("0", 64)
	if _, _, err := s.OpenImage(ctx, ProjectA, missing); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("OpenImage of a missing image: %v, want ErrNotFound", err)
	}
	if err := s.DeleteProjectImages(ctx, ProjectA); err != nil {
		t.Fatalf("DeleteProjectImages: %v", err)
	}
	if got := list(t, s, ProjectA); len(got) != 0 {
		t.Errorf("after deleting, the project lists %v", got)
	}
	if _, _, err := s.OpenImage(ctx, ProjectA, p.Hash); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("OpenImage after deleting: %v, want ErrNotFound", err)
	}
	if err := s.DeleteProjectImages(ctx, ProjectA); err != nil {
		t.Errorf("deleting a project with no images: %v", err)
	}
}

func testIdempotent(t *testing.T, s workspace.ImageStore) {
	ctx := context.Background()
	img := Image(workspace.ContentTypePNG, pngData)
	for range 2 {
		if err := s.PutImage(ctx, ProjectA, img, pngData); err != nil {
			t.Fatalf("PutImage: %v", err)
		}
	}
	if got := list(t, s, ProjectA); !slices.Equal(got, sorted(img)) {
		t.Errorf("ListImages = %+v, want the one image", got)
	}
}

func testSeparate(t *testing.T, s workspace.ImageStore) {
	ctx := context.Background()
	img := Image(workspace.ContentTypePNG, pngData)
	if err := s.PutImage(ctx, ProjectA, img, pngData); err != nil {
		t.Fatalf("PutImage: %v", err)
	}
	if _, _, err := s.OpenImage(ctx, ProjectB, img.Hash); !errors.Is(err, workspace.ErrNotFound) {
		t.Errorf("another project's image: %v, want ErrNotFound", err)
	}
	if err := s.PutImage(ctx, ProjectB, img, pngData); err != nil {
		t.Fatalf("PutImage: %v", err)
	}
	if err := s.DeleteProjectImages(ctx, ProjectB); err != nil {
		t.Fatalf("DeleteProjectImages: %v", err)
	}
	if got := list(t, s, ProjectA); !slices.Equal(got, sorted(img)) {
		t.Errorf("deleting one project's images touched another's: %+v", got)
	}
}

func testConcurrent(t *testing.T, s workspace.ImageStore) {
	img := Image(workspace.ContentTypeJPEG, jpegData)
	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for range 8 {
		wg.Go(func() { errs <- s.PutImage(context.Background(), ProjectA, img, jpegData) })
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("PutImage: %v", err)
		}
	}
	if _, data := read(t, s, ProjectA, img.Hash); !bytes.Equal(data, jpegData) {
		t.Errorf("after concurrent puts the image reads %q", data)
	}
}

// Memory is an ImageStore in memory, for tests.
type Memory struct {
	mu     sync.Mutex
	images map[string]map[string][]byte // project, hash: bytes
	// Fail, when set, is returned by every call.
	Fail error
}

// NewMemory returns an empty store.
func NewMemory() *Memory { return &Memory{images: map[string]map[string][]byte{}} }

// PutImage implements workspace.ImageStore.
func (m *Memory) PutImage(_ context.Context, projectID string, img workspace.Image, data []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Fail != nil {
		return m.Fail
	}
	if m.images[projectID] == nil {
		m.images[projectID] = map[string][]byte{}
	}
	m.images[projectID][img.Hash] = bytes.Clone(data)
	return nil
}

// OpenImage implements workspace.ImageStore.
func (m *Memory) OpenImage(_ context.Context, projectID, hash string) (workspace.Image, io.ReadCloser, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Fail != nil {
		return workspace.Image{}, nil, m.Fail
	}
	data, ok := m.images[projectID][hash]
	if !ok {
		return workspace.Image{}, nil, workspace.ErrNotFound
	}
	img := workspace.Image{Hash: hash, ContentType: workspace.SniffImage(data), Size: int64(len(data))}
	return img, io.NopCloser(bytes.NewReader(data)), nil
}

// ListImages implements workspace.ImageStore.
func (m *Memory) ListImages(_ context.Context, projectID string) ([]workspace.Image, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Fail != nil {
		return nil, m.Fail
	}
	var out []workspace.Image
	for hash, data := range m.images[projectID] {
		out = append(out, workspace.Image{Hash: hash, Size: int64(len(data))})
	}
	return out, nil
}

// DeleteProjectImages implements workspace.ImageStore.
func (m *Memory) DeleteProjectImages(_ context.Context, projectID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Fail != nil {
		return m.Fail
	}
	delete(m.images, projectID)
	return nil
}
