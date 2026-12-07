package workspace

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"slices"
	"strings"
)

// Images are the pictures a project's documents show, such as storyboard
// frames. They are stored apart from the Yjs documents, which refer to each
// by its hash: a document is sent whole to everyone who opens it and keeps
// its history, which is no place for megabytes of pictures. Storing images
// by the hash of their bytes makes uploading the same picture twice, or
// copying images between a computer and a server, harmless.

// Image content types. Only formats whose size can be read with the
// standard library are accepted, so every image is checked before it is
// stored: sketches are PNG and photos JPEG.
const (
	ContentTypePNG  = "image/png"
	ContentTypeJPEG = "image/jpeg"
)

// MaxImageSide is the largest width or height an image may have, in
// pixels. Clients scale pictures well below it; the limit stops a small
// file that decodes to a huge picture from exhausting viewers' memory.
const MaxImageSide = 8192

// Image describes a stored image.
type Image struct {
	// Hash is the lowercase hex SHA-256 of the image's bytes.
	Hash string `json:"hash"`
	// ContentType is ContentTypePNG or ContentTypeJPEG. ListImages may
	// leave it empty, as some stores do not list it.
	ContentType string `json:"contentType,omitempty"`
	Size        int64  `json:"size"`
}

// ImageStore keeps projects' images. Access checks and validation are the
// Service's job; stores may assume project IDs and hashes are well formed.
type ImageStore interface {
	// PutImage stores data as img.Hash. Storing an image that is already
	// there succeeds and changes nothing.
	PutImage(ctx context.Context, projectID string, img Image, data []byte) error
	// OpenImage returns ErrNotFound if the project has no such image. The
	// caller closes the reader.
	OpenImage(ctx context.Context, projectID, hash string) (Image, io.ReadCloser, error)
	// ListImages returns every image of the project, in no set order.
	ListImages(ctx context.Context, projectID string) ([]Image, error)
	// DeleteProjectImages deletes every image of the project. A project
	// with none is not an error.
	DeleteProjectImages(ctx context.Context, projectID string) error
}

// SniffImage returns the content type of an image from its first bytes,
// or "" if it is neither PNG nor JPEG.
func SniffImage(head []byte) string {
	switch {
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")):
		return ContentTypePNG
	case bytes.HasPrefix(head, []byte{0xff, 0xd8, 0xff}):
		return ContentTypeJPEG
	default:
		return ""
	}
}

// ValidHash reports whether hash is a lowercase hex SHA-256.
func ValidHash(hash string) bool {
	if len(hash) != sha256.Size*2 {
		return false
	}
	for _, c := range hash {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

// inspectImage checks that data is a PNG or JPEG of an acceptable size and
// describes it.
func inspectImage(data []byte) (Image, error) {
	contentType := SniffImage(data)
	var decode func(io.Reader) (image.Config, error)
	switch contentType {
	case ContentTypePNG:
		decode = png.DecodeConfig
	case ContentTypeJPEG:
		decode = jpeg.DecodeConfig
	default:
		return Image{}, fmt.Errorf("%w: an image must be a PNG or a JPEG", ErrInvalid)
	}
	cfg, err := decode(bytes.NewReader(data))
	if err != nil {
		return Image{}, fmt.Errorf("%w: the image cannot be read", ErrInvalid)
	}
	if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > MaxImageSide || cfg.Height > MaxImageSide {
		return Image{}, fmt.Errorf("%w: an image may be at most %d pixels wide and high", ErrInvalid, MaxImageSide)
	}
	sum := sha256.Sum256(data)
	return Image{Hash: hex.EncodeToString(sum[:]), ContentType: contentType, Size: int64(len(data))}, nil
}

// SupportsImages reports whether this deployment stores images.
func (s *Service) SupportsImages() bool { return s.images != nil }

// MaxImageBytes is the largest image PutImage accepts; zero means no limit.
func (s *Service) MaxImageBytes() int64 { return s.maxImageBytes }

// PutImage stores an image in a project and describes it. Editors and
// owners. Adding an image the project already has returns it unchanged.
func (s *Service) PutImage(ctx context.Context, projectID string, data []byte) (Image, error) {
	if s.images == nil {
		return Image{}, ErrUnsupported
	}
	if !validID(projectID) {
		return Image{}, ErrNotFound
	}
	if len(data) == 0 {
		return Image{}, fmt.Errorf("%w: image is empty", ErrInvalid)
	}
	if s.maxImageBytes > 0 && int64(len(data)) > s.maxImageBytes {
		return Image{}, fmt.Errorf("%w: an image may be at most %d bytes", ErrTooLarge, s.maxImageBytes)
	}
	if _, err := s.authorize(ctx, projectID, permWrite); err != nil {
		return Image{}, err
	}
	// The local actor's access is not checked against the project, so
	// check it exists before storing anything under its id.
	if _, err := s.store.GetProject(ctx, projectID); err != nil {
		return Image{}, err
	}
	img, err := inspectImage(data)
	if err != nil {
		return Image{}, err
	}
	if s.maxProjectImageBytes > 0 {
		// Like the update log, concurrent uploads can pass this check
		// together; each is capped, so the overshoot is bounded.
		existing, err := s.images.ListImages(ctx, projectID)
		if err != nil {
			return Image{}, err
		}
		var total int64
		for _, e := range existing {
			if e.Hash == img.Hash {
				return img, nil
			}
			total += e.Size
		}
		if total+img.Size > s.maxProjectImageBytes {
			return Image{}, fmt.Errorf("%w: a project's images may take at most %d bytes", ErrTooLarge, s.maxProjectImageBytes)
		}
	}
	if err := s.images.PutImage(ctx, projectID, img, data); err != nil {
		return Image{}, err
	}
	return img, nil
}

// OpenImage returns an image of a project and its bytes, which the caller
// closes.
func (s *Service) OpenImage(ctx context.Context, projectID, hash string) (Image, io.ReadCloser, error) {
	if s.images == nil {
		return Image{}, nil, ErrUnsupported
	}
	if !validID(projectID) || !ValidHash(hash) {
		return Image{}, nil, ErrNotFound
	}
	if _, err := s.authorize(ctx, projectID, permRead); err != nil {
		return Image{}, nil, err
	}
	return s.images.OpenImage(ctx, projectID, hash)
}

// ListImages returns a project's images, sorted by hash, so a client can
// tell which it has yet to copy elsewhere.
func (s *Service) ListImages(ctx context.Context, projectID string) ([]Image, error) {
	if s.images == nil {
		return nil, ErrUnsupported
	}
	if !validID(projectID) {
		return nil, ErrNotFound
	}
	if _, err := s.authorize(ctx, projectID, permRead); err != nil {
		return nil, err
	}
	if _, err := s.store.GetProject(ctx, projectID); err != nil {
		return nil, err
	}
	images, err := s.images.ListImages(ctx, projectID)
	if err != nil {
		return nil, err
	}
	slices.SortFunc(images, func(a, b Image) int { return strings.Compare(a.Hash, b.Hash) })
	return images, nil
}
