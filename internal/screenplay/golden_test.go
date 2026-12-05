package screenplay_test

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bharathkandra9/scenara/internal/interchange/fountain"
	"github.com/bharathkandra9/scenara/internal/screenplay"
)

var update = flag.Bool("update", false, "rewrite pagination golden files")

// TestPaginationGolden lays out every script in testdata/ with the current
// format rules and compares the pages with testdata/<name>.pages.golden.
// The golden files are also the conformance fixtures for the editor's
// client-side engine. Regenerate with: go test ./internal/screenplay -update
func TestPaginationGolden(t *testing.T) {
	rules, err := screenplay.LoadRules(1)
	if err != nil {
		t.Fatal(err)
	}
	scripts, err := filepath.Glob(filepath.Join("testdata", "*.fountain"))
	if err != nil || len(scripts) == 0 {
		t.Fatalf("no test scripts found (err %v)", err)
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
			got := renderPages(rules.Paginate(s))
			goldenPath := filepath.Join("testdata", name+".pages.golden")
			if *update {
				if err := os.WriteFile(goldenPath, []byte(got), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			want, err := os.ReadFile(goldenPath)
			if err != nil {
				t.Fatalf("missing golden file (run with -update): %v", err)
			}
			if got != string(want) {
				t.Errorf("pagination differs from %s; run with -update if the change is intended\n%s",
					goldenPath, firstDifference(string(want), got))
			}
		})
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
