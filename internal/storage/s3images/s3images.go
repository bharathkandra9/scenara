// Package s3images keeps projects' images in S3-compatible object storage,
// for the hosted service: AWS S3, Cloudflare R2, Backblaze B2, MinIO and
// the like.
//
// Each image is one object, at <prefix>projects/<project id>/images/<hash>,
// so a project's images can be listed and deleted by prefix.
package s3images

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

// Config says where the images are kept and how to reach them.
type Config struct {
	// Endpoint is the service's host and optional port, without a scheme,
	// such as s3.eu-west-1.amazonaws.com or minio.internal:9000.
	Endpoint string
	// Insecure uses plain HTTP, for a service on a private network or this
	// computer. Credentials are signed, not sent, but images travel in the clear.
	Insecure bool
	// Region is the bucket's region. Optional: found by asking when empty.
	Region string
	// Bucket must already exist.
	Bucket string
	// Prefix is put before every key, such as "scenara/", so the bucket
	// can be shared with other data. Optional.
	Prefix string
	// PathStyle addresses the bucket in the path (host/bucket/key) rather
	// than the host name (bucket.host/key). Some services need it.
	PathStyle bool
	// AccessKeyID and SecretAccessKey sign the requests. The secret is
	// never logged.
	AccessKeyID     string
	SecretAccessKey string
}

// Store is a workspace.ImageStore in an S3 bucket.
type Store struct {
	client *minio.Client
	bucket string
	prefix string
}

// New returns a store. It does not contact the service; Check does.
func New(cfg Config) (*Store, error) {
	if cfg.Endpoint == "" || cfg.Bucket == "" || cfg.AccessKeyID == "" || cfg.SecretAccessKey == "" {
		return nil, errors.New("s3images: an endpoint, a bucket and credentials are required")
	}
	lookup := minio.BucketLookupAuto
	if cfg.PathStyle {
		lookup = minio.BucketLookupPath
	}
	client, err := minio.New(cfg.Endpoint, &minio.Options{
		Creds:        credentials.NewStaticV4(cfg.AccessKeyID, cfg.SecretAccessKey, ""),
		Secure:       !cfg.Insecure,
		Region:       cfg.Region,
		BucketLookup: lookup,
	})
	if err != nil {
		return nil, fmt.Errorf("s3images: %w", err)
	}
	return &Store{client: client, bucket: cfg.Bucket, prefix: cfg.Prefix}, nil
}

// Check confirms the bucket can be reached with these credentials, so a
// mistake in the configuration stops the server at start-up rather than
// the first upload.
func (s *Store) Check(ctx context.Context) error {
	exists, err := s.client.BucketExists(ctx, s.bucket)
	if err != nil {
		return fmt.Errorf("s3images: reach bucket %q: %w", s.bucket, err)
	}
	if !exists {
		return fmt.Errorf("s3images: bucket %q does not exist", s.bucket)
	}
	return nil
}

func (s *Store) projectPrefix(projectID string) string {
	return s.prefix + "projects/" + projectID + "/images/"
}

// PutImage implements workspace.ImageStore. Objects are named by their
// content, so writing one again replaces it with the same bytes.
func (s *Store) PutImage(ctx context.Context, projectID string, img workspace.Image, data []byte) error {
	_, err := s.client.PutObject(ctx, s.bucket, s.projectPrefix(projectID)+img.Hash, bytes.NewReader(data), int64(len(data)),
		minio.PutObjectOptions{ContentType: img.ContentType})
	if err != nil {
		return fmt.Errorf("s3images: put image: %w", err)
	}
	return nil
}

// OpenImage implements workspace.ImageStore.
func (s *Store) OpenImage(ctx context.Context, projectID, hash string) (workspace.Image, io.ReadCloser, error) {
	obj, err := s.client.GetObject(ctx, s.bucket, s.projectPrefix(projectID)+hash, minio.GetObjectOptions{})
	if err != nil {
		return workspace.Image{}, nil, fmt.Errorf("s3images: get image: %w", err)
	}
	info, err := obj.Stat() // the request is made here
	if err != nil {
		_ = obj.Close() // already failing
		if minio.ToErrorResponse(err).Code == minio.NoSuchKey {
			return workspace.Image{}, nil, workspace.ErrNotFound
		}
		return workspace.Image{}, nil, fmt.Errorf("s3images: get image: %w", err)
	}
	return workspace.Image{Hash: hash, ContentType: info.ContentType, Size: info.Size}, obj, nil
}

// ListImages implements workspace.ImageStore. Listings do not include
// content types.
func (s *Store) ListImages(ctx context.Context, projectID string) ([]workspace.Image, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel() // stops the listing if it is left early
	prefix := s.projectPrefix(projectID)
	var images []workspace.Image
	for obj := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if obj.Err != nil {
			return nil, fmt.Errorf("s3images: list images: %w", obj.Err)
		}
		hash := strings.TrimPrefix(obj.Key, prefix)
		if !workspace.ValidHash(hash) {
			continue // not ours
		}
		images = append(images, workspace.Image{Hash: hash, Size: obj.Size})
	}
	return images, nil
}

// DeleteProjectImages implements workspace.ImageStore.
func (s *Store) DeleteProjectImages(ctx context.Context, projectID string) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel() // ends the listing and removal if they are left early

	// The listing feeds the removal; a listing error stops both.
	var listErr error
	toRemove := make(chan minio.ObjectInfo)
	listed := make(chan struct{})
	go func() {
		defer close(listed)
		defer close(toRemove)
		for obj := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: s.projectPrefix(projectID), Recursive: true}) {
			if obj.Err != nil {
				listErr = obj.Err
				return
			}
			select {
			case toRemove <- obj:
			case <-ctx.Done():
				return
			}
		}
	}()
	var errs []error
	for e := range s.client.RemoveObjects(ctx, s.bucket, toRemove, minio.RemoveObjectsOptions{}) {
		errs = append(errs, fmt.Errorf("%s: %w", e.ObjectName, e.Err))
	}
	// Removal can stop before the listing ends; stop the listing too, and
	// wait for it, before reading what it found.
	cancel()
	<-listed
	if listErr != nil {
		errs = append(errs, listErr)
	}
	if err := errors.Join(errs...); err != nil {
		return fmt.Errorf("s3images: delete project images: %w", err)
	}
	return nil
}
