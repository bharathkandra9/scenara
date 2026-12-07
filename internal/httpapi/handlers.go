package httpapi

import (
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"strconv"

	"github.com/bharathkandra9/scenara/internal/interchange/fdx"
	"github.com/bharathkandra9/scenara/internal/interchange/fountain"
	"github.com/bharathkandra9/scenara/internal/screenplay"
	"github.com/bharathkandra9/scenara/spec"
)

// --- Request and response bodies (schemas in api/openapi.yaml) -------------

type screenplayRequest struct {
	// FormatVersion selects the format rules; omitted means the current version.
	FormatVersion *int                   `json:"formatVersion,omitempty"`
	Screenplay    *screenplay.Screenplay `json:"screenplay"`
}

type healthResponse struct {
	Status               string `json:"status"`
	CurrentFormatVersion int    `json:"currentFormatVersion"`
	FormatVersions       []int  `json:"formatVersions"`
}

type paginateResponse struct {
	FormatVersion int               `json:"formatVersion"`
	Pages         []screenplay.Page `json:"pages"`
}

type statisticsResponse struct {
	screenplay.Statistics
	FormatVersion    int `json:"formatVersion"`
	EstimatedMinutes int `json:"estimatedMinutes"`
}

type scenesResponse struct {
	Scenes []screenplay.Scene `json:"scenes"`
}

// The Fountain types also serve Final Draft: both formats travel as text.
type fountainImportRequest struct {
	Text *string `json:"text"`
}

type screenplayResponse struct {
	Screenplay screenplay.Screenplay `json:"screenplay"`
}

type fountainExportRequest struct {
	Screenplay *screenplay.Screenplay `json:"screenplay"`
}

type fountainExportResponse struct {
	Text string `json:"text"`
}

// --- Handlers -------------------------------------------------------------

func (a *api) health(w http.ResponseWriter, r *http.Request) error {
	versions := spec.ScreenplayFormatVersions()
	writeJSON(w, r, a.logger, http.StatusOK, healthResponse{
		Status: "ok", CurrentFormatVersion: spec.CurrentScreenplayFormatVersion, FormatVersions: versions,
	})
	return nil
}

// formatSpec serves the raw specification file, byte for byte, so the editor
// applies exactly what the domain engine applies.
func (a *api) formatSpec(w http.ResponseWriter, r *http.Request) error {
	version, err := strconv.Atoi(r.PathValue("version"))
	if err != nil || version < 1 {
		return badRequest(codeInvalidRequest, "version must be a positive integer", err)
	}
	data, err := spec.ScreenplayFormat(version)
	if errors.Is(err, fs.ErrNotExist) {
		return &apiError{
			status: http.StatusNotFound, code: codeNotFound,
			message: fmt.Sprintf("no screenplay format version %d", version), cause: err,
		}
	}
	if err != nil {
		return fmt.Errorf("read format spec: %w", err)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// A published version never changes (spec/README.md), so it may be cached.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.WriteHeader(http.StatusOK)
	if _, err := w.Write(data); err != nil {
		a.logger.DebugContext(r.Context(), "write format spec", "error", err)
	}
	return nil
}

func (a *api) paginate(w http.ResponseWriter, r *http.Request) error {
	s, rules, err := a.readScreenplay(r)
	if err != nil {
		return err
	}
	pages := rules.Paginate(s).Pages
	for i := range pages {
		pages[i].Rows = nonNil(pages[i].Rows)
	}
	writeJSON(w, r, a.logger, http.StatusOK, paginateResponse{FormatVersion: rules.Version, Pages: pages})
	return nil
}

func (a *api) statistics(w http.ResponseWriter, r *http.Request) error {
	s, rules, err := a.readScreenplay(r)
	if err != nil {
		return err
	}
	stats := rules.Statistics(s)
	stats.Characters = nonNil(stats.Characters)
	stats.Locations = nonNil(stats.Locations)
	writeJSON(w, r, a.logger, http.StatusOK, statisticsResponse{
		Statistics: stats, FormatVersion: rules.Version, EstimatedMinutes: stats.EstimatedMinutes(),
	})
	return nil
}

func (a *api) scenes(w http.ResponseWriter, r *http.Request) error {
	s, _, err := a.readScreenplay(r)
	if err != nil {
		return err
	}
	writeJSON(w, r, a.logger, http.StatusOK, scenesResponse{Scenes: nonNil(screenplay.NumberScenes(s))})
	return nil
}

func (a *api) importFountain(w http.ResponseWriter, r *http.Request) error {
	var req fountainImportRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	if req.Text == nil {
		return badRequest(codeInvalidRequest, `"text" is required`, nil)
	}
	s, err := fountain.Parse(*req.Text)
	if err != nil {
		return badRequest(codeInvalidFountain, "text is not a Fountain screenplay", err)
	}
	s.Elements = nonNil(s.Elements)
	writeJSON(w, r, a.logger, http.StatusOK, screenplayResponse{Screenplay: s})
	return nil
}

func (a *api) exportFountain(w http.ResponseWriter, r *http.Request) error {
	var req fountainExportRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	s, err := validScreenplay(req.Screenplay)
	if err != nil {
		return err
	}
	writeJSON(w, r, a.logger, http.StatusOK, fountainExportResponse{Text: fountain.Format(s)})
	return nil
}

func (a *api) importFDX(w http.ResponseWriter, r *http.Request) error {
	var req fountainImportRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	if req.Text == nil {
		return badRequest(codeInvalidRequest, `"text" is required`, nil)
	}
	s, err := fdx.Parse([]byte(*req.Text))
	if err != nil {
		return badRequest(codeInvalidFDX, "text is not a Final Draft document", err)
	}
	s.Elements = nonNil(s.Elements)
	writeJSON(w, r, a.logger, http.StatusOK, screenplayResponse{Screenplay: s})
	return nil
}

func (a *api) exportFDX(w http.ResponseWriter, r *http.Request) error {
	var req fountainExportRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	s, err := validScreenplay(req.Screenplay)
	if err != nil {
		return err
	}
	text, err := fdx.Format(s)
	if err != nil {
		return err
	}
	writeJSON(w, r, a.logger, http.StatusOK, fountainExportResponse{Text: text})
	return nil
}

// --- Helpers --------------------------------------------------------------

// readScreenplay decodes a screenplayRequest and resolves its format rules.
func (a *api) readScreenplay(r *http.Request) (screenplay.Screenplay, *screenplay.Rules, error) {
	var req screenplayRequest
	if err := decodeJSON(r, &req); err != nil {
		return screenplay.Screenplay{}, nil, err
	}
	version := spec.CurrentScreenplayFormatVersion
	if req.FormatVersion != nil {
		version = *req.FormatVersion
	}
	rules, ok := a.rules[version]
	if !ok {
		return screenplay.Screenplay{}, nil, badRequest(codeUnsupportedVersion,
			fmt.Sprintf("format version %d is not supported", version), nil)
	}
	s, err := validScreenplay(req.Screenplay)
	if err != nil {
		return screenplay.Screenplay{}, nil, err
	}
	return s, rules, nil
}

func validScreenplay(s *screenplay.Screenplay) (screenplay.Screenplay, error) {
	if s == nil {
		return screenplay.Screenplay{}, badRequest(codeInvalidRequest, `"screenplay" is required`, nil)
	}
	if err := s.Validate(); err != nil {
		// Validation messages describe the client's own input, by element index.
		return screenplay.Screenplay{}, badRequest(codeInvalidScreenplay, err.Error(), err)
	}
	return *s, nil
}

// nonNil makes empty lists encode as [] rather than null, as the contract says.
func nonNil[T any](items []T) []T {
	if items == nil {
		return []T{}
	}
	return items
}
