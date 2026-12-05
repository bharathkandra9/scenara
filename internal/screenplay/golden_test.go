package screenplay_test

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bharathkandra9/scenara/internal/interchange/fountain"
	"github.com/bharathkandra9/scenara/internal/screenplay"
)

var update = flag.Bool("update", false, "rewrite the conformance fixtures in spec/conformance")

// conformanceDir holds the fixtures every pagination engine must reproduce:
// for each <name>.fountain source, <name>.screenplay.json is the parsed
// input, <name>.pages.json the exact rows, and <name>.pages.golden the same
// pages as text for reading in reviews. The editor's TypeScript engine runs
// against the same files.
var conformanceDir = filepath.Join("..", "..", "spec", "conformance", "v1")

// TestConformanceFixtures lays out every script with the v1 rules and
// compares the result with its fixtures. Regenerate after an intended
// change with: go test ./internal/screenplay -update
func TestConformanceFixtures(t *testing.T) {
	rules, err := screenplay.LoadRules(1)
	if err != nil {
		t.Fatal(err)
	}
	scripts, err := filepath.Glob(filepath.Join(conformanceDir, "*.fountain"))
	if err != nil || len(scripts) == 0 {
		t.Fatalf("no scripts in %s (err %v)", conformanceDir, err)
	}
	for _, path := range scripts {
		name := strings.TrimSuffix(filepath.Base(path), ".fountain")
		t.Run(name, func(t *testing.T) {
			source, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			s, err := fountain.Parse(string(source))
			if err != nil {
				t.Fatal(err)
			}
			pagination := rules.Paginate(s)
			base := filepath.Join(conformanceDir, name)
			checkFixture(t, base+".screenplay.json", mustJSON(t, s))
			checkFixture(t, base+".pages.json", mustJSON(t, pagination.Pages))
			checkFixture(t, base+".pages.golden", renderPages(pagination))
		})
	}
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	return string(data) + "\n"
}

func checkFixture(t *testing.T, path, got string) {
	t.Helper()
	if *update {
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("missing fixture (run with -update): %v", err)
	}
	if got != string(want) {
		t.Errorf("output differs from %s; run with -update if the change is intended\n%s",
			path, firstDifference(string(want), got))
	}
}

func renderPages(p *screenplay.Pagination) string {
	var b strings.Builder
	for _, page := range p.Pages {
		fmt.Fprintf(&b, "=== page %d (%d lines) ===\n", page.Number, len(page.Rows))
		b.WriteString(page.PlainText())
	}
	return b.String()
}

func firstDifference(want, got string) string {
	wantLines, gotLines := strings.Split(want, "\n"), strings.Split(got, "\n")
	for i := range max(len(wantLines), len(gotLines)) {
		var w, g string
		if i < len(wantLines) {
			w = wantLines[i]
		}
		if i < len(gotLines) {
			g = gotLines[i]
		}
		if w != g {
			return fmt.Sprintf("line %d:\n want: %q\n  got: %q", i+1, w, g)
		}
	}
	return "(no difference found)"
}
