package httpapi

import (
	"bytes"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/internal/workspace/imagetest"
)

func withImages(maxImageBytes int64) func(*workspace.Options) {
	return func(o *workspace.Options) {
		o.Images = imagetest.NewMemory()
		o.MaxImageBytes = maxImageBytes
	}
}

func tinyPNG(t *testing.T, w int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewGray(image.Rect(0, 0, w, 1))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestImages(t *testing.T) {
	h := newTestAPI(t, Options{Workspace: newTestWorkspace(t, withImages(1<<20))})
	p, _ := createProjectAndDocument(t, h)
	base := "/api/v1/projects/" + p.ID + "/images"
	data := tinyPNG(t, 3)

	r := doRaw(t, h, http.MethodPost, base, "image/png", data)
	mustStatus(t, r, http.StatusCreated)
	img := decode[workspace.Image](t, r)
	if img.ContentType != "image/png" || img.Size != int64(len(data)) {
		t.Fatalf("stored %+v", img)
	}
	// The same image again is the same image.
	mustStatus(t, doRaw(t, h, http.MethodPost, base, "image/png", data), http.StatusCreated)
	list := decode[imagesResponse](t, do(t, h, http.MethodGet, base, ""))
	if len(list.Images) != 1 || list.Images[0].Hash != img.Hash {
		t.Errorf("listed %+v", list.Images)
	}

	r = do(t, h, http.MethodGet, base+"/"+img.Hash, "")
	mustStatus(t, r, http.StatusOK)
	if !bytes.Equal(r.body, data) {
		t.Error("the image read back differs")
	}
	for name, want := range map[string]string{
		"Content-Type":           "image/png",
		"Cache-Control":          "private, max-age=31536000, immutable",
		"ETag":                   `"` + img.Hash + `"`,
		"X-Content-Type-Options": "nosniff",
	} {
		if got := r.header.Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}

	req := httptest.NewRequest(http.MethodGet, base+"/"+img.Hash, nil)
	req.Header.Set("If-None-Match", `"`+img.Hash+`"`)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Errorf("a revalidation answered %d with %d bytes", rec.Code, rec.Body.Len())
	}

	// Deleting the project takes its images.
	mustStatus(t, do(t, h, http.MethodDelete, "/api/v1/projects/"+p.ID, ""), http.StatusNoContent)
	mustStatus(t, do(t, h, http.MethodGet, base+"/"+img.Hash, ""), http.StatusNotFound)
}

func TestImageRequestsRefused(t *testing.T) {
	h := newTestAPI(t, Options{Workspace: newTestWorkspace(t, withImages(256))})
	p, _ := createProjectAndDocument(t, h)
	base := "/api/v1/projects/" + p.ID + "/images"
	tests := []struct {
		name        string
		contentType string
		body        []byte
		status      int
		code        string
	}{
		{"an SVG", "image/svg+xml", []byte("<svg/>"), http.StatusUnsupportedMediaType, codeUnsupportedMediaType},
		{"no content type", "", tinyPNG(t, 1), http.StatusUnsupportedMediaType, codeUnsupportedMediaType},
		{"HTML sent as a PNG", "image/png", []byte("<html><script>alert(1)</script>"), http.StatusBadRequest, codeInvalidRequest},
		{"too big", "image/png", append(tinyPNG(t, 1), make([]byte, 300)...), http.StatusRequestEntityTooLarge, codeBodyTooLarge},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := doRaw(t, h, http.MethodPost, base, tt.contentType, tt.body)
			mustStatus(t, r, tt.status)
			if got := errorCode(t, r); got != tt.code {
				t.Errorf("code %q, want %q", got, tt.code)
			}
		})
	}
	mustStatus(t, do(t, h, http.MethodGet, base+"/not-a-hash", ""), http.StatusNotFound)
	mustStatus(t, do(t, h, http.MethodGet, "/api/v1/projects/0190f3c4-0000-7000-8000-0000000000ff/images", ""), http.StatusNotFound)
}

func TestImagesWhereThereIsNoImageStore(t *testing.T) {
	h := newTestAPI(t, Options{})
	p, _ := createProjectAndDocument(t, h)
	r := doRaw(t, h, http.MethodPost, "/api/v1/projects/"+p.ID+"/images", "image/png", tinyPNG(t, 1))
	mustStatus(t, r, http.StatusNotFound)
}
