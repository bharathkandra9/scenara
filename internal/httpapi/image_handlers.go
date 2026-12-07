package httpapi

import (
	"io"
	"mime"
	"net/http"
	"strconv"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

type imagesResponse struct {
	Images []workspace.Image `json:"images"`
}

// putImage takes one PNG or JPEG as the raw request body.
func (a *api) putImage(w http.ResponseWriter, r *http.Request) error {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || (mediaType != workspace.ContentTypePNG && mediaType != workspace.ContentTypeJPEG) {
		return &apiError{
			status: http.StatusUnsupportedMediaType, code: codeUnsupportedMediaType,
			message: "Content-Type must be image/png or image/jpeg", cause: err,
		}
	}
	body := r.Body
	if limit := a.workspace.MaxImageBytes(); limit > 0 {
		body = http.MaxBytesReader(w, body, limit)
	}
	data, err := io.ReadAll(body)
	if err != nil {
		return decodeError(err)
	}
	img, err := a.workspace.PutImage(r.Context(), r.PathValue("projectId"), data)
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusCreated, img)
	return nil
}

func (a *api) listImages(w http.ResponseWriter, r *http.Request) error {
	images, err := a.workspace.ListImages(r.Context(), r.PathValue("projectId"))
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, imagesResponse{Images: nonNil(images)})
	return nil
}

// getImage sends an image's bytes. An image never changes, as its address
// is its hash, so browsers may keep it for good.
func (a *api) getImage(w http.ResponseWriter, r *http.Request) error {
	img, body, err := a.workspace.OpenImage(r.Context(), r.PathValue("projectId"), r.PathValue("hash"))
	if err != nil {
		return workspaceError(err)
	}
	defer func() { _ = body.Close() }() // read-only; nothing to lose
	h := w.Header()
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	h.Set("ETag", `"`+img.Hash+`"`)
	if match := r.Header.Get("If-None-Match"); match == `"`+img.Hash+`"` || match == "*" {
		w.WriteHeader(http.StatusNotModified)
		return nil
	}
	contentType := img.ContentType
	if contentType != workspace.ContentTypePNG && contentType != workspace.ContentTypeJPEG {
		contentType = "application/octet-stream" // never anything a browser would run
	}
	h.Set("Content-Type", contentType)
	h.Set("Content-Length", strconv.FormatInt(img.Size, 10))
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.WriteHeader(http.StatusOK)
	if _, err := io.Copy(w, body); err != nil {
		// The status is sent; all that is left is to say so in the log.
		a.logger.WarnContext(r.Context(), "image not fully sent", "error", err)
	}
	return nil
}
