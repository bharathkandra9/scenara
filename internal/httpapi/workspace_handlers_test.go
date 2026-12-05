package httpapi

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

func doRaw(t *testing.T, h http.Handler, method, path, contentType string, body []byte) response {
	t.Helper()
	req := httptest.NewRequest(method, path, bytes.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return response{status: rec.Code, header: rec.Header(), body: rec.Body.Bytes()}
}

func mustStatus(t *testing.T, r response, want int) {
	t.Helper()
	if r.status != want {
		t.Fatalf("status %d, want %d: %s", r.status, want, r.body)
	}
}

func createProjectAndDocument(t *testing.T, h http.Handler) (workspace.Project, workspace.Document) {
	t.Helper()
	r := do(t, h, http.MethodPost, "/api/v1/projects", `{"title":"The Last Reel"}`)
	mustStatus(t, r, http.StatusCreated)
	p := decode[workspace.Project](t, r)
	r = do(t, h, http.MethodPost, "/api/v1/projects/"+p.ID+"/documents", `{"title":"Draft 1"}`)
	mustStatus(t, r, http.StatusCreated)
	return p, decode[workspace.Document](t, r)
}

func TestProjectAndDocumentLifecycle(t *testing.T) {
	h := newTestAPI(t, Options{})
	p, d := createProjectAndDocument(t, h)
	if p.Title != "The Last Reel" || d.ProjectID != p.ID || d.Kind != workspace.KindScreenplay {
		t.Fatalf("project %+v, document %+v", p, d)
	}

	list := decode[projectsResponse](t, do(t, h, http.MethodGet, "/api/v1/projects", ""))
	if len(list.Projects) != 1 || list.Projects[0].ID != p.ID {
		t.Errorf("projects = %+v", list.Projects)
	}
	docs := decode[documentsResponse](t, do(t, h, http.MethodGet, "/api/v1/projects/"+p.ID+"/documents", ""))
	if len(docs.Documents) != 1 || docs.Documents[0].ID != d.ID {
		t.Errorf("documents = %+v", docs.Documents)
	}

	r := do(t, h, http.MethodPatch, "/api/v1/projects/"+p.ID, `{"title":"Renamed"}`)
	mustStatus(t, r, http.StatusOK)
	if got := decode[workspace.Project](t, r); got.Title != "Renamed" {
		t.Errorf("renamed project = %+v", got)
	}
	r = do(t, h, http.MethodPatch, "/api/v1/documents/"+d.ID, `{"title":"Draft 2"}`)
	mustStatus(t, r, http.StatusOK)
	if got := decode[workspace.Document](t, do(t, h, http.MethodGet, "/api/v1/documents/"+d.ID, "")); got.Title != "Draft 2" {
		t.Errorf("renamed document = %+v", got)
	}

	mustStatus(t, do(t, h, http.MethodDelete, "/api/v1/documents/"+d.ID, ""), http.StatusNoContent)
	mustStatus(t, do(t, h, http.MethodGet, "/api/v1/documents/"+d.ID, ""), http.StatusNotFound)
	mustStatus(t, do(t, h, http.MethodDelete, "/api/v1/projects/"+p.ID, ""), http.StatusNoContent)
	mustStatus(t, do(t, h, http.MethodGet, "/api/v1/projects/"+p.ID, ""), http.StatusNotFound)
}

func TestEmptyListsAreArrays(t *testing.T) {
	h := newTestAPI(t, Options{})
	if r := do(t, h, http.MethodGet, "/api/v1/projects", ""); !strings.Contains(string(r.body), `"projects":[]`) {
		t.Errorf("projects: %s", r.body)
	}
	p := decode[workspace.Project](t, do(t, h, http.MethodPost, "/api/v1/projects", `{"title":"x"}`))
	if r := do(t, h, http.MethodGet, "/api/v1/projects/"+p.ID+"/documents", ""); !strings.Contains(string(r.body), `"documents":[]`) {
		t.Errorf("documents: %s", r.body)
	}
}

func TestSyncOverHTTP(t *testing.T) {
	h := newTestAPI(t, Options{})
	_, d := createProjectAndDocument(t, h)
	updates := "/api/v1/documents/" + d.ID + "/updates"

	empty := do(t, h, http.MethodGet, updates, "")
	mustStatus(t, empty, http.StatusOK)
	if !strings.Contains(string(empty.body), `"snapshot":null`) || !strings.Contains(string(empty.body), `"updates":[]`) {
		t.Errorf("empty document: %s", empty.body)
	}

	var seqs []int64
	for _, data := range [][]byte{{0x01, 0x00, 0xff}, {0x02}, {0x03}} {
		r := doRaw(t, h, http.MethodPost, updates, "application/octet-stream", data)
		mustStatus(t, r, http.StatusCreated)
		seqs = append(seqs, decode[appendUpdateResponse](t, r).Seq)
	}

	all := decode[workspace.SyncState](t, do(t, h, http.MethodGet, updates, ""))
	if len(all.Updates) != 3 || !bytes.Equal(all.Updates[0].Data, []byte{0x01, 0x00, 0xff}) || all.LatestSeq != seqs[2] {
		t.Fatalf("sync state = %+v", all)
	}
	newer := decode[workspace.SyncState](t, do(t, h, http.MethodGet, fmt.Sprintf("%s?after=%d", updates, seqs[1]), ""))
	if len(newer.Updates) != 1 || newer.Updates[0].Seq != seqs[2] {
		t.Errorf("after %d: %+v", seqs[1], newer)
	}

	snapshot := fmt.Sprintf(`{"seqThrough":%d,"state":%q}`, seqs[1], base64.StdEncoding.EncodeToString([]byte("merged")))
	mustStatus(t, do(t, h, http.MethodPut, "/api/v1/documents/"+d.ID+"/snapshot", snapshot), http.StatusNoContent)
	r := do(t, h, http.MethodPut, "/api/v1/documents/"+d.ID+"/snapshot", snapshot)
	if r.status != http.StatusConflict || errorCode(t, r) != codeConflict {
		t.Errorf("same snapshot again: %d %s", r.status, r.body)
	}
	compacted := decode[workspace.SyncState](t, do(t, h, http.MethodGet, updates, ""))
	if compacted.Snapshot == nil || string(compacted.Snapshot.State) != "merged" || len(compacted.Updates) != 1 {
		t.Errorf("after compaction: %+v", compacted)
	}
}

func TestProjectionOverHTTP(t *testing.T) {
	h := newTestAPI(t, Options{})
	_, d := createProjectAndDocument(t, h)
	path := "/api/v1/documents/" + d.ID + "/projection"
	mustStatus(t, do(t, h, http.MethodGet, path, ""), http.StatusNotFound)

	seq := decode[appendUpdateResponse](t, doRaw(t, h, http.MethodPost, "/api/v1/documents/"+d.ID+"/updates", "application/octet-stream", []byte{1})).Seq
	body := fmt.Sprintf(`{"seqThrough":%d,"stateVector":"AQI=","formatVersion":1,"screenplay":{"elements":[{"type":"action","text":"Dust."}]}}`, seq)
	mustStatus(t, do(t, h, http.MethodPut, path, body), http.StatusNoContent)

	got := decode[workspace.Projection](t, do(t, h, http.MethodGet, path, ""))
	if got.SeqThrough != seq || !bytes.Equal(got.StateVector, []byte{1, 2}) || got.Screenplay.Elements[0].Text != "Dust." {
		t.Errorf("projection = %+v", got)
	}
}

func TestWorkspaceRequestErrors(t *testing.T) {
	h := newTestAPI(t, Options{MaxBodyBytes: 64})
	_, d := createProjectAndDocument(t, h)
	missing := "0190f3c4-0000-7000-8000-000000000000"
	docPath := "/api/v1/documents/" + d.ID
	tests := []struct {
		name, method, path, contentType, body string
		status                                int
		code                                  string
	}{
		{"missing title", "POST", "/api/v1/projects", "application/json", `{}`, 400, codeInvalidRequest},
		{"blank title", "POST", "/api/v1/projects", "application/json", `{"title":" "}`, 400, codeInvalidRequest},
		{"unknown kind", "POST", "/api/v1/projects/" + d.ProjectID + "/documents", "application/json", `{"title":"x","kind":"novel"}`, 400, codeInvalidRequest},
		{"missing project", "GET", "/api/v1/projects/" + missing, "", "", 404, codeNotFound},
		{"malformed id", "GET", "/api/v1/documents/not-a-uuid", "", "", 404, codeNotFound},
		{"documents of missing project", "GET", "/api/v1/projects/" + missing + "/documents", "", "", 404, codeNotFound},
		{"update as JSON", "POST", docPath + "/updates", "application/json", `{}`, 415, codeUnsupportedMediaType},
		{"empty update", "POST", docPath + "/updates", "application/octet-stream", "", 400, codeInvalidRequest},
		{"update too large", "POST", docPath + "/updates", "application/octet-stream", strings.Repeat("x", 65), 413, codeBodyTooLarge},
		{"update to missing document", "POST", "/api/v1/documents/" + missing + "/updates", "application/octet-stream", "x", 404, codeNotFound},
		{"bad cursor", "GET", docPath + "/updates?after=x", "", "", 400, codeInvalidRequest},
		{"negative cursor", "GET", docPath + "/updates?after=-1", "", "", 400, codeInvalidRequest},
		{"snapshot without seq", "PUT", docPath + "/snapshot", "application/json", `{"state":"AQ=="}`, 400, codeInvalidRequest},
		{"snapshot past the log", "PUT", docPath + "/snapshot", "application/json", `{"seqThrough":99,"state":"AQ=="}`, 400, codeInvalidRequest},
		{"snapshot not base64", "PUT", docPath + "/snapshot", "application/json", `{"seqThrough":1,"state":"!!"}`, 400, codeInvalidRequest},
		{"projection without screenplay", "PUT", docPath + "/projection", "application/json", `{"seqThrough":0,"formatVersion":1}`, 400, codeInvalidRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := doRaw(t, h, tt.method, tt.path, tt.contentType, []byte(tt.body))
			if r.status != tt.status || errorCode(t, r) != tt.code {
				t.Errorf("status %d, code %q; want %d, %q (%s)", r.status, errorCode(t, r), tt.status, tt.code, r.body)
			}
		})
	}
}
