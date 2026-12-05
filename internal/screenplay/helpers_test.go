package screenplay

import (
	"fmt"
	"strings"
	"testing"
)

func mustRules(t *testing.T) *Rules {
	t.Helper()
	rules, err := LoadRules(1)
	if err != nil {
		t.Fatalf("LoadRules(1): %v", err)
	}
	return rules
}

// smallRules returns the v1 rules with a short page, to exercise page breaks.
func smallRules(t *testing.T, lines int) *Rules {
	t.Helper()
	rules := *mustRules(t)
	rules.Page.LinesPerPage = lines
	return &rules
}

func el(typ ElementType, text string) Element { return Element{Type: typ, Text: text} }

// numberedLines returns text that wraps to exactly n lines.
func numberedLines(n int) string {
	lines := make([]string, n)
	for i := range lines {
		lines[i] = fmt.Sprintf("Line %d.", i)
	}
	return strings.Join(lines, "\n")
}

func firstText(row Row) string {
	if len(row) == 0 {
		return ""
	}
	return row[0].Text
}
