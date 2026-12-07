package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/storage/sqlite"
	"github.com/bharathkandra9/scenara/internal/workspace"
	"github.com/bharathkandra9/scenara/spec"
)

// newTestWorkspace returns a workspace service on a fresh SQLite database.
func newTestWorkspace(t *testing.T, configure ...func(*workspace.Options)) *workspace.Service {
	t.Helper()
	store, err := sqlite.Open(t.Context(), sqlite.Options{
		Path: filepath.Join(t.TempDir(), "scenara.db"), BusyTimeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Error(err)
		}
	})
	opts := workspace.Options{FormatVersions: spec.ScreenplayFormatVersions(), Now: time.Now}
	for _, c := range configure {
		c(&opts)
	}
	return workspace.NewService(store, opts)
}

// asLocal is the guard tests use by default: every caller is the desktop's
// single user, as with the sidecar.
func asLocal(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(workspace.WithActor(r.Context(), workspace.LocalActor())))
	})
}

func newTestAPI(t *testing.T, opts Options) http.Handler {
	t.Helper()
	if opts.Logger == nil {
		opts.Logger = slog.New(slog.DiscardHandler)
	}
	if opts.MaxBodyBytes == 0 {
		opts.MaxBodyBytes = 1 << 20
	}
	if opts.Workspace == nil {
		opts.Workspace = newTestWorkspace(t)
	}
	if opts.Guard == nil {
		opts.Guard = asLocal
	}
	h, err := New(opts)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

type response struct {
	status int
	header http.Header
	body   []byte
}

func do(t *testing.T, h http.Handler, method, path, body string) response {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return response{status: rec.Code, header: rec.Header(), body: rec.Body.Bytes()}
}

func decode[T any](t *testing.T, r response) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(r.body, &v); err != nil {
		t.Fatalf("decode %s: %v", r.body, err)
	}
	return v
}

func errorCode(t *testing.T, r response) string {
	t.Helper()
	return decode[errorBody](t, r).Error.Code
}

const sample = `{"screenplay":{"elements":[
	{"type":"scene_heading","text":"int. projection booth - night","sceneNumber":"4"},
	{"type":"action","text":"Dust in the beam."},
	{"type":"character","text":"Maya"},
	{"type":"dialogue","text":"Still running."},
	{"type":"scene_heading","text":"EXT. CINEMA - NIGHT"}
]}}`

func TestNewRejectsInvalidOptions(t *testing.T) {
	logger := slog.New(slog.DiscardHandler)
	ws := newTestWorkspace(t)
	for name, opts := range map[string]Options{
		"no logger":    {MaxBodyBytes: 1, Workspace: ws},
		"no body cap":  {Logger: logger, Workspace: ws},
		"no workspace": {Logger: logger, MaxBodyBytes: 1},
	} {
		if _, err := New(opts); err == nil {
			t.Errorf("%s: New succeeded", name)
		}
	}
}

func TestHealth(t *testing.T) {
	r := do(t, newTestAPI(t, Options{}), http.MethodGet, "/api/v1/health", "")
	if r.status != http.StatusOK {
		t.Fatalf("status %d: %s", r.status, r.body)
	}
	got := decode[healthResponse](t, r)
	if got.Status != "ok" || got.CurrentFormatVersion != spec.CurrentScreenplayFormatVersion || len(got.FormatVersions) == 0 {
		t.Errorf("health = %+v", got)
	}
	if r.header.Get(RequestIDHeader) == "" {
		t.Error("no request ID header")
	}
}

func TestRequestIDEchoesSafeClientIDsOnly(t *testing.T) {
	h := newTestAPI(t, Options{})
	for id, echoed := range map[string]bool{"abc-123": true, "bad id\n": false, strings.Repeat("x", 65): false} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
		req.Header.Set(RequestIDHeader, id)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if got := rec.Header().Get(RequestIDHeader) == id; got != echoed {
			t.Errorf("client ID %q echoed = %v, want %v", id, got, echoed)
		}
	}
}

func TestFormatSpec(t *testing.T) {
	h := newTestAPI(t, Options{})
	want, err := spec.ScreenplayFormat(1)
	if err != nil {
		t.Fatal(err)
	}
	r := do(t, h, http.MethodGet, "/api/v1/format-specs/screenplay/1", "")
	if r.status != http.StatusOK || !bytes.Equal(r.body, want) {
		t.Errorf("status %d; body equals spec file: %v", r.status, bytes.Equal(r.body, want))
	}
	for path, wantStatus := range map[string]int{
		"/api/v1/format-specs/screenplay/99":  http.StatusNotFound,
		"/api/v1/format-specs/screenplay/0":   http.StatusBadRequest,
		"/api/v1/format-specs/screenplay/one": http.StatusBadRequest,
	} {
		if r := do(t, h, http.MethodGet, path, ""); r.status != wantStatus {
			t.Errorf("%s: status %d, want %d", path, r.status, wantStatus)
		}
	}
}

func TestPaginate(t *testing.T) {
	r := do(t, newTestAPI(t, Options{}), http.MethodPost, "/api/v1/screenplay/paginate", sample)
	if r.status != http.StatusOK {
		t.Fatalf("status %d: %s", r.status, r.body)
	}
	got := decode[paginateResponse](t, r)
	if got.FormatVersion != 1 || len(got.Pages) != 1 {
		t.Fatalf("got %d pages, format %d", len(got.Pages), got.FormatVersion)
	}
	first := got.Pages[0].Rows[0][0]
	if first.Text != "INT. PROJECTION BOOTH - NIGHT" || first.Column != 0 {
		t.Errorf("first row = %+v", first)
	}
	if !strings.Contains(string(r.body), `"rows":[[`) || strings.Contains(string(r.body), "null") {
		t.Errorf("rows should be arrays, never null: %s", r.body)
	}
}

func TestPaginateEmptyScreenplayHasOnePage(t *testing.T) {
	r := do(t, newTestAPI(t, Options{}), http.MethodPost, "/api/v1/screenplay/paginate", `{"screenplay":{"elements":[]}}`)
	if r.status != http.StatusOK || !strings.Contains(string(r.body), `"rows":[]`) {
		t.Errorf("status %d: %s", r.status, r.body)
	}
}

func TestStatistics(t *testing.T) {
	r := do(t, newTestAPI(t, Options{}), http.MethodPost, "/api/v1/screenplay/statistics", sample)
	if r.status != http.StatusOK {
		t.Fatalf("status %d: %s", r.status, r.body)
	}
	got := decode[statisticsResponse](t, r)
	if got.Scenes != 2 || got.InteriorScenes != 1 || got.ExteriorScenes != 1 || got.EstimatedMinutes != 1 {
		t.Errorf("statistics = %+v", got)
	}
	if len(got.Characters) != 1 || got.Characters[0].Name != "MAYA" {
		t.Errorf("characters = %+v", got.Characters)
	}
}

func TestScenes(t *testing.T) {
	r := do(t, newTestAPI(t, Options{}), http.MethodPost, "/api/v1/screenplay/scenes", sample)
	got := decode[scenesResponse](t, r)
	if len(got.Scenes) != 2 || got.Scenes[0].Number != "4" || got.Scenes[1].Number != "5" {
		t.Errorf("scenes = %+v", got.Scenes)
	}
}

func TestFountainRoundTrip(t *testing.T) {
	h := newTestAPI(t, Options{})
	text := "INT. BOOTH - NIGHT\n\nMAYA\nStill running.\n"
	body, err := json.Marshal(fountainImportRequest{Text: &text})
	if err != nil {
		t.Fatal(err)
	}
	imported := do(t, h, http.MethodPost, "/api/v1/interchange/fountain/import", string(body))
	if imported.status != http.StatusOK {
		t.Fatalf("import status %d: %s", imported.status, imported.body)
	}
	got := decode[screenplayResponse](t, imported)
	if len(got.Screenplay.Elements) != 3 {
		t.Fatalf("elements = %+v", got.Screenplay.Elements)
	}
	exported := do(t, h, http.MethodPost, "/api/v1/interchange/fountain/export", string(imported.body))
	if out := decode[fountainExportResponse](t, exported).Text; out != text {
		t.Errorf("export = %q, want %q", out, text)
	}
}

func TestFountainImportRejectsBinary(t *testing.T) {
	r := do(t, newTestAPI(t, Options{}), http.MethodPost, "/api/v1/interchange/fountain/import", `{"text":"a\u0000b"}`)
	if r.status != http.StatusBadRequest || errorCode(t, r) != codeInvalidFountain {
		t.Errorf("status %d: %s", r.status, r.body)
	}
}

func TestFDXRoundTrip(t *testing.T) {
	h := newTestAPI(t, Options{})
	screenplay := `{"screenplay":{"elements":[` +
		`{"type":"scene_heading","text":"INT. BOOTH - NIGHT","sceneNumber":"4"},` +
		`{"type":"character","text":"MAYA"},{"type":"dialogue","text":"Late."},` +
		`{"type":"character","text":"BEN","dual":true},{"type":"dialogue","text":"On time."}]}}`
	exported := do(t, h, http.MethodPost, "/api/v1/interchange/fdx/export", screenplay)
	if exported.status != http.StatusOK {
		t.Fatalf("export status %d: %s", exported.status, exported.body)
	}
	text := decode[fountainExportResponse](t, exported).Text
	if !strings.Contains(text, "<DualDialogue>") {
		t.Errorf("export lost the dual dialogue:\n%s", text)
	}
	body, err := json.Marshal(fountainImportRequest{Text: &text})
	if err != nil {
		t.Fatal(err)
	}
	imported := do(t, h, http.MethodPost, "/api/v1/interchange/fdx/import", string(body))
	if imported.status != http.StatusOK {
		t.Fatalf("import status %d: %s", imported.status, imported.body)
	}
	got := decode[screenplayResponse](t, imported).Screenplay.Elements
	if len(got) != 5 || got[0].SceneNumber != "4" || !got[3].Dual {
		t.Errorf("elements = %+v", got)
	}
}

func TestFDXImportRejectsOtherText(t *testing.T) {
	r := do(t, newTestAPI(t, Options{}), http.MethodPost, "/api/v1/interchange/fdx/import", `{"text":"INT. BOOTH - NIGHT"}`)
	if r.status != http.StatusBadRequest || errorCode(t, r) != codeInvalidFDX {
		t.Errorf("status %d: %s", r.status, r.body)
	}
}

func TestRequestValidation(t *testing.T) {
	h := newTestAPI(t, Options{MaxBodyBytes: 256})
	tests := []struct {
		name, method, path, contentType, body string
		status                                int
		code                                  string
	}{
		{"wrong media type", "POST", "/api/v1/screenplay/paginate", "text/plain", sample, 415, codeUnsupportedMediaType},
		{"empty body", "POST", "/api/v1/screenplay/paginate", "application/json", "", 400, codeInvalidRequest},
		{"bad JSON", "POST", "/api/v1/screenplay/paginate", "application/json", "{", 400, codeInvalidRequest},
		{"unknown field", "POST", "/api/v1/screenplay/paginate", "application/json", `{"screenplay":{"elements":[]},"x":1}`, 400, codeInvalidRequest},
		{"unknown element field", "POST", "/api/v1/screenplay/paginate", "application/json", `{"screenplay":{"elements":[{"type":"action","text":"a","bold":true}]}}`, 400, codeInvalidRequest},
		{"wrong type", "POST", "/api/v1/screenplay/paginate", "application/json", `{"screenplay":{"elements":"no"}}`, 400, codeInvalidRequest},
		{"trailing data", "POST", "/api/v1/screenplay/paginate", "application/json", `{"screenplay":{"elements":[]}} {}`, 400, codeInvalidRequest},
		{"missing screenplay", "POST", "/api/v1/screenplay/paginate", "application/json", `{}`, 400, codeInvalidRequest},
		{"invalid element", "POST", "/api/v1/screenplay/paginate", "application/json", `{"screenplay":{"elements":[{"type":"song","text":"la"}]}}`, 400, codeInvalidScreenplay},
		{"unknown format version", "POST", "/api/v1/screenplay/paginate", "application/json", `{"formatVersion":99,"screenplay":{"elements":[]}}`, 400, codeUnsupportedVersion},
		{"missing text", "POST", "/api/v1/interchange/fountain/import", "application/json", `{}`, 400, codeInvalidRequest},
		{"body too large", "POST", "/api/v1/interchange/fountain/import", "application/json", `{"text":"` + strings.Repeat("a", 300) + `"}`, 413, codeBodyTooLarge},
		{"unknown path", "GET", "/api/v1/nope", "", "", 404, codeNotFound},
		{"wrong method", "GET", "/api/v1/screenplay/paginate", "", "", 405, codeMethodNotAllowed},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, strings.NewReader(tt.body))
			if tt.contentType != "" {
				req.Header.Set("Content-Type", tt.contentType)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			r := response{status: rec.Code, header: rec.Header(), body: rec.Body.Bytes()}
			if r.status != tt.status || errorCode(t, r) != tt.code {
				t.Errorf("status %d, code %q; want %d, %q (%s)", r.status, errorCode(t, r), tt.status, tt.code, r.body)
			}
			if got := decode[errorBody](t, r).Error.RequestID; got == "" || got != r.header.Get(RequestIDHeader) {
				t.Errorf("error requestId %q does not match header %q", got, r.header.Get(RequestIDHeader))
			}
		})
	}
	if r := do(t, h, http.MethodGet, "/api/v1/screenplay/paginate", ""); r.header.Get("Allow") != http.MethodPost {
		t.Errorf("Allow = %q", r.header.Get("Allow"))
	}
}

func TestGuardRunsInsideRequestIDAndRecovery(t *testing.T) {
	var sawID string
	h := newTestAPI(t, Options{Guard: func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			sawID = RequestID(r.Context())
			if r.Header.Get("X-Panic") != "" {
				panic("boom")
			}
			WriteError(w, r, slog.New(slog.DiscardHandler), http.StatusForbidden, CodeForbidden, "no")
		})
	}})
	r := do(t, h, http.MethodGet, "/api/v1/health", "")
	if r.status != http.StatusForbidden || sawID == "" || sawID != r.header.Get(RequestIDHeader) {
		t.Errorf("status %d, guard saw ID %q, header %q", r.status, sawID, r.header.Get(RequestIDHeader))
	}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	req.Header.Set("X-Panic", "1")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "boom") {
		t.Errorf("panic: status %d, body %s", rec.Code, rec.Body)
	}
}
