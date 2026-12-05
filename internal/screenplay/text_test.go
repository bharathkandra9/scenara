package screenplay

import (
	"slices"
	"testing"
)

func TestWrap(t *testing.T) {
	tests := []struct {
		name  string
		text  string
		width int
		want  []string
	}{
		{"fits", "one two", 10, []string{"one two"}},
		{"greedy", "one two three", 7, []string{"one two", "three"}},
		{"collapses spaces", "a    b", 10, []string{"a b"}},
		{"explicit breaks", "a\n\nb", 10, []string{"a", "", "b"}},
		{"long word", "xxxxxxxxxxxx", 5, []string{"xxxxx", "xxxxx", "xx"}},
		{"long word after short", "ab xxxxxxx", 5, []string{"ab", "xxxxx", "xx"}},
		{"exact width", "abcde fghij", 5, []string{"abcde", "fghij"}},
		{"empty", "", 10, []string{""}},
		{"code points not bytes", "éééé éééé", 4, []string{"éééé", "éééé"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Wrap(tt.text, tt.width); !slices.Equal(got, tt.want) {
				t.Errorf("Wrap(%q, %d) = %q, want %q", tt.text, tt.width, got, tt.want)
			}
		})
	}
}

func TestDisplayText(t *testing.T) {
	rules := mustRules(t)
	tests := []struct {
		element Element
		want    string
	}{
		{el(Character, " maya "), "MAYA"},
		{el(Parenthetical, "beat"), "(beat)"},
		{el(Parenthetical, "(beat)"), "(beat)"},
		{el(Parenthetical, ""), ""},
		{el(Action, "Quiet."), "Quiet."},
		{el(Transition, "cut to:"), "CUT TO:"},
	}
	for _, tt := range tests {
		if got := rules.DisplayText(tt.element); got != tt.want {
			t.Errorf("DisplayText(%+v) = %q, want %q", tt.element, got, tt.want)
		}
	}
}
