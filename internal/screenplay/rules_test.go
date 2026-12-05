package screenplay

import (
	"errors"
	"strings"
	"testing"

	"github.com/bharathkandra9/scenara/spec"
)

func TestPublishedSpecIsValid(t *testing.T) {
	rules := mustRules(t)
	if rules.Version != spec.CurrentScreenplayFormatVersion {
		t.Errorf("version = %d, want %d", rules.Version, spec.CurrentScreenplayFormatVersion)
	}
	for _, typ := range ElementTypes {
		if !rules.NextOnEnter(typ).Valid() || !rules.NextOnTab(typ).Valid() {
			t.Errorf("%s has no valid Enter/Tab flow", typ)
		}
	}
}

func TestEditorFlow(t *testing.T) {
	rules := mustRules(t)
	tests := []struct{ from, enter, tab ElementType }{
		{SceneHeading, Action, Action},
		{Action, Action, Character},
		{Character, Dialogue, Transition},
		{Parenthetical, Dialogue, Dialogue},
		{Dialogue, Action, Parenthetical},
		{Transition, SceneHeading, SceneHeading},
	}
	for _, tt := range tests {
		if got := rules.NextOnEnter(tt.from); got != tt.enter {
			t.Errorf("NextOnEnter(%s) = %s, want %s", tt.from, got, tt.enter)
		}
		if got := rules.NextOnTab(tt.from); got != tt.tab {
			t.Errorf("NextOnTab(%s) = %s, want %s", tt.from, got, tt.tab)
		}
	}
}

func TestLoadUnknownVersion(t *testing.T) {
	if _, err := LoadRules(999); err == nil {
		t.Fatal("LoadRules(999) succeeded, want an error")
	}
}

func TestParseRulesRejectsBadSpecs(t *testing.T) {
	valid, err := spec.ScreenplayFormat(1)
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name, old, new, wantMessage string
	}{
		{"unknown key", `"version": 1`, `"version": 1, "colour": "red"`, "unknown field"},
		{"missing element", `"shot": {`, `"montage": {`, `unknown element type "montage"`},
		{"column too wide", `"indent": 22, "width": 38`, `"indent": 22, "width": 50`, "does not fit"},
		{"bad alignment", `"align": "right"`, `"align": "centre"`, "unknown alignment"},
		{"bad split", `"split": "lines"`, `"split": "words"`, "unknown split rule"},
		{"bad flow", `"onEnter": "dialogue"`, `"onEnter": "song"`, "onEnter and onTab"},
		{"tiny page", `"linesPerPage": 55`, `"linesPerPage": 5`, "at least 10 lines"},
		{"empty marker", `"moreMarker": "(MORE)"`, `"moreMarker": ""`, "markers"},
		{"not json", `{`, `[`, "invalid"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			broken := strings.Replace(string(valid), tt.old, tt.new, 1)
			if broken == string(valid) {
				t.Fatalf("test setup: %q not found in spec", tt.old)
			}
			_, err := ParseRules([]byte(broken))
			if !errors.Is(err, ErrInvalidRules) {
				t.Fatalf("ParseRules() error = %v, want ErrInvalidRules", err)
			}
			if !strings.Contains(err.Error(), tt.wantMessage) {
				t.Errorf("error %q does not mention %q", err, tt.wantMessage)
			}
		})
	}
}
