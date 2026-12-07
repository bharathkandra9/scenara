package s3images

import (
	"context"
	"crypto/rand"
	"os"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/internal/workspace/imagetest"
)

// The tests need an S3-compatible service with an existing bucket, such as
// the MinIO in compose.yaml (see docs/server.md). Without one they are
// skipped:
//
//	SCENARA_TEST_S3_ENDPOINT=127.0.0.1:9000 SCENARA_TEST_S3_INSECURE=true
//	SCENARA_TEST_S3_BUCKET=scenara-test
//	SCENARA_TEST_S3_ACCESS_KEY_ID=... SCENARA_TEST_S3_SECRET_ACCESS_KEY=...
func testConfig(t *testing.T) Config {
	t.Helper()
	endpoint := os.Getenv("SCENARA_TEST_S3_ENDPOINT")
	if endpoint == "" {
		t.Skip("SCENARA_TEST_S3_ENDPOINT is not set")
	}
	return Config{
		Endpoint:        endpoint,
		Insecure:        os.Getenv("SCENARA_TEST_S3_INSECURE") == "true",
		Bucket:          os.Getenv("SCENARA_TEST_S3_BUCKET"),
		PathStyle:       true,
		AccessKeyID:     os.Getenv("SCENARA_TEST_S3_ACCESS_KEY_ID"),
		SecretAccessKey: os.Getenv("SCENARA_TEST_S3_SECRET_ACCESS_KEY"),
		// Each test gets its own prefix, so tests never see each other's
		// objects, and a shared bucket keeps working.
		Prefix: "test-" + rand.Text() + "/",
	}
}

func open(t *testing.T) workspace.ImageStore {
	s, err := New(testConfig(t))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := s.Check(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		for _, p := range []string{imagetest.ProjectA, imagetest.ProjectB} {
			if err := s.DeleteProjectImages(ctx, p); err != nil {
				t.Errorf("clean up: %v", err)
			}
		}
	})
	return s
}

func TestStore(t *testing.T) { imagetest.Run(t, open) }

func TestCheckFindsAMissingBucket(t *testing.T) {
	cfg := testConfig(t)
	cfg.Bucket = "scenara-no-such-bucket-" + rand.Text()[:8]
	s, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Check(context.Background()); err == nil {
		t.Error("Check passed for a bucket that does not exist")
	}
}

func TestDeletesManyImages(t *testing.T) {
	s := open(t)
	ctx := context.Background()
	// More than one page of a listing would hold at a small page size, and
	// enough to need several removal requests' worth of work.
	for i := range 30 {
		data := []byte{0x89, 'P', 'N', 'G', byte(i)}
		if err := s.PutImage(ctx, imagetest.ProjectA, imagetest.Image(workspace.ContentTypePNG, data), data); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.DeleteProjectImages(ctx, imagetest.ProjectA); err != nil {
		t.Fatal(err)
	}
	if left, err := s.ListImages(ctx, imagetest.ProjectA); err != nil || len(left) != 0 {
		t.Errorf("after deleting, %d images are left (%v)", len(left), err)
	}
}

func TestNewNeedsTheEssentials(t *testing.T) {
	if _, err := New(Config{Endpoint: "s3.example.com", Bucket: "b"}); err == nil {
		t.Error("New without credentials succeeded")
	}
}

func TestCheckRefusesWrongCredentials(t *testing.T) {
	cfg := testConfig(t)
	cfg.SecretAccessKey = "not-the-secret"
	s, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Check(context.Background()); err == nil {
		t.Error("Check passed with the wrong secret")
	}
}
