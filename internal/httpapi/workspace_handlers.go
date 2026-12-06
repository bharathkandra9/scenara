package httpapi

import (
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"

	"github.com/bharathkandra9/scenara/internal/screenplay"
	"github.com/bharathkandra9/scenara/internal/workspace"
)

// --- Request and response bodies (schemas in api/openapi.yaml) -------------

type titleRequest struct {
	Title *string `json:"title"`
}

type createDocumentRequest struct {
	Title *string `json:"title"`
	// Kind defaults to screenplay.
	Kind *workspace.Kind `json:"kind,omitempty"`
}

type projectsResponse struct {
	Projects []workspace.Project `json:"projects"`
}

type documentsResponse struct {
	Documents []workspace.Document `json:"documents"`
}

type appendUpdateResponse struct {
	Seq int64 `json:"seq"`
}

type compactRequest struct {
	SeqThrough *int64 `json:"seqThrough"`
	State      []byte `json:"state"`
}

type projectionRequest struct {
	SeqThrough    *int64                 `json:"seqThrough"`
	StateVector   []byte                 `json:"stateVector"`
	FormatVersion *int                   `json:"formatVersion"`
	Screenplay    *screenplay.Screenplay `json:"screenplay"`
}

// workspaceError maps the workspace layer's errors to API errors. Their
// messages describe the client's own input, so they are safe to return.
func workspaceError(err error) error {
	switch {
	case errors.Is(err, workspace.ErrNotFound):
		return &apiError{status: http.StatusNotFound, code: codeNotFound, message: "not found", cause: err}
	case errors.Is(err, workspace.ErrInvalid):
		return badRequest(codeInvalidRequest, err.Error(), err)
	case errors.Is(err, workspace.ErrTooLarge):
		return &apiError{status: http.StatusRequestEntityTooLarge, code: codeBodyTooLarge, message: err.Error(), cause: err}
	case errors.Is(err, workspace.ErrLogFull):
		return &apiError{status: http.StatusConflict, code: codeCompactRequired, message: err.Error(), cause: err}
	case errors.Is(err, workspace.ErrStale):
		return &apiError{status: http.StatusConflict, code: codeConflict, message: err.Error(), cause: err}
	case errors.Is(err, workspace.ErrUnauthenticated):
		return &apiError{status: http.StatusUnauthorized, code: CodeUnauthorized, message: "sign in required", cause: err}
	case errors.Is(err, workspace.ErrForbidden):
		return &apiError{status: http.StatusForbidden, code: CodeForbidden, message: "your role does not allow this", cause: err}
	case errors.Is(err, workspace.ErrUnsupported):
		return &apiError{status: http.StatusNotFound, code: codeNotFound, message: "not available on this server", cause: err}
	default:
		return err
	}
}

func required[T any](field string, v *T) (T, error) {
	if v == nil {
		var zero T
		return zero, badRequest(codeInvalidRequest, fmt.Sprintf("%q is required", field), nil)
	}
	return *v, nil
}

// --- Projects --------------------------------------------------------------

func (a *api) listProjects(w http.ResponseWriter, r *http.Request) error {
	projects, err := a.workspace.ListProjects(r.Context())
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, projectsResponse{Projects: nonNil(projects)})
	return nil
}

func (a *api) createProject(w http.ResponseWriter, r *http.Request) error {
	var req titleRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	title, err := required("title", req.Title)
	if err != nil {
		return err
	}
	p, err := a.workspace.CreateProject(r.Context(), title)
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusCreated, p)
	return nil
}

func (a *api) getProject(w http.ResponseWriter, r *http.Request) error {
	p, err := a.workspace.GetProject(r.Context(), r.PathValue("projectId"))
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, p)
	return nil
}

func (a *api) renameProject(w http.ResponseWriter, r *http.Request) error {
	var req titleRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	title, err := required("title", req.Title)
	if err != nil {
		return err
	}
	p, err := a.workspace.RenameProject(r.Context(), r.PathValue("projectId"), title)
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, p)
	return nil
}

func (a *api) deleteProject(w http.ResponseWriter, r *http.Request) error {
	if err := a.workspace.DeleteProject(r.Context(), r.PathValue("projectId")); err != nil {
		return workspaceError(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// --- Documents -------------------------------------------------------------

func (a *api) listDocuments(w http.ResponseWriter, r *http.Request) error {
	docs, err := a.workspace.ListDocuments(r.Context(), r.PathValue("projectId"))
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, documentsResponse{Documents: nonNil(docs)})
	return nil
}

func (a *api) createDocument(w http.ResponseWriter, r *http.Request) error {
	var req createDocumentRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	title, err := required("title", req.Title)
	if err != nil {
		return err
	}
	kind := workspace.KindScreenplay
	if req.Kind != nil {
		kind = *req.Kind
	}
	d, err := a.workspace.CreateDocument(r.Context(), r.PathValue("projectId"), kind, title)
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusCreated, d)
	return nil
}

func (a *api) getDocument(w http.ResponseWriter, r *http.Request) error {
	d, err := a.workspace.GetDocument(r.Context(), r.PathValue("documentId"))
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, d)
	return nil
}

func (a *api) renameDocument(w http.ResponseWriter, r *http.Request) error {
	var req titleRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	title, err := required("title", req.Title)
	if err != nil {
		return err
	}
	d, err := a.workspace.RenameDocument(r.Context(), r.PathValue("documentId"), title)
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusOK, d)
	return nil
}

func (a *api) deleteDocument(w http.ResponseWriter, r *http.Request) error {
	if err := a.workspace.DeleteDocument(r.Context(), r.PathValue("documentId")); err != nil {
		return workspaceError(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// --- Sync ------------------------------------------------------------------

// appendUpdate takes one binary Yjs update as the raw request body.
func (a *api) appendUpdate(w http.ResponseWriter, r *http.Request) error {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/octet-stream" {
		return &apiError{
			status: http.StatusUnsupportedMediaType, code: codeUnsupportedMediaType,
			message: "Content-Type must be application/octet-stream", cause: err,
		}
	}
	body := r.Body
	if limit := a.workspace.MaxUpdateBytes(); limit > 0 {
		body = http.MaxBytesReader(w, body, limit)
	}
	data, err := io.ReadAll(body)
	if err != nil {
		return decodeError(err)
	}
	seq, err := a.workspace.AppendUpdate(r.Context(), r.PathValue("documentId"), data)
	if err != nil {
		return workspaceError(err)
	}
	writeJSON(w, r, a.logger, http.StatusCreated, appendUpdateResponse{Seq: seq})
	return nil
}

func (a *api) syncState(w http.ResponseWriter, r *http.Request) error {
	var after int64
	if v := r.URL.Query().Get("after"); v != "" {
		parsed, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return badRequest(codeInvalidRequest, "after must be an integer", err)
		}
		after = parsed
	}
	state, err := a.workspace.SyncState(r.Context(), r.PathValue("documentId"), after)
	if err != nil {
		return workspaceError(err)
	}
	state.Updates = nonNil(state.Updates)
	writeJSON(w, r, a.logger, http.StatusOK, state)
	return nil
}

func (a *api) compact(w http.ResponseWriter, r *http.Request) error {
	var req compactRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	seqThrough, err := required("seqThrough", req.SeqThrough)
	if err != nil {
		return err
	}
	if err := a.workspace.Compact(r.Context(), r.PathValue("documentId"), seqThrough, req.State); err != nil {
		return workspaceError(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *api) putProjection(w http.ResponseWriter, r *http.Request) error {
	var req projectionRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	seqThrough, err := required("seqThrough", req.SeqThrough)
	if err != nil {
		return err
	}
	version, err := required("formatVersion", req.FormatVersion)
	if err != nil {
		return err
	}
	sp, err := required("screenplay", req.Screenplay)
	if err != nil {
		return err
	}
	err = a.workspace.PutProjection(r.Context(), r.PathValue("documentId"), workspace.Projection{
		SeqThrough: seqThrough, StateVector: req.StateVector, FormatVersion: version, Screenplay: sp,
	})
	if err != nil {
		return workspaceError(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *api) getProjection(w http.ResponseWriter, r *http.Request) error {
	p, err := a.workspace.GetProjection(r.Context(), r.PathValue("documentId"))
	if err != nil {
		return workspaceError(err)
	}
	p.Screenplay.Elements = nonNil(p.Screenplay.Elements)
	writeJSON(w, r, a.logger, http.StatusOK, p)
	return nil
}
