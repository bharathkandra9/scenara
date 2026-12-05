package screenplay

import (
	"errors"
	"slices"
	"testing"
)

func TestNumberScenes(t *testing.T) {
	s := Screenplay{Elements: []Element{
		el(SceneHeading, "INT. A"), {Type: SceneHeading, Text: "INT. B", SceneNumber: "12A"},
		el(Action, "x"), el(SceneHeading, "EXT. C"), {Type: SceneHeading, Text: "EXT. D", SceneNumber: "X"},
	}}
	var numbers []string
	for _, scene := range NumberScenes(s) {
		numbers = append(numbers, scene.Number)
	}
	if want := []string{"1", "12A", "13", "X"}; !slices.Equal(numbers, want) {
		t.Errorf("numbers = %v, want %v", numbers, want)
	}
}

var script = Screenplay{Elements: []Element{
	el(SceneHeading, "INT. KITCHEN - NIGHT"),
	el(Action, "The kettle screams."),
	el(Character, "MAYA"),
	el(Dialogue, "Turn it off."),
	el(Character, "BEN (O.S.)"),
	el(Parenthetical, "(distant)"),
	el(Dialogue, "You turn it off."),
	el(Character, "MAYA"),
	el(Dialogue, "Fine."),
	el(SceneHeading, "EXT. KITCHEN GARDEN - DAY"),
	el(SceneHeading, "INT./EXT. CAR - CONTINUOUS"),
	el(SceneHeading, "I/E. KITCHEN — NIGHT"),
}}

func TestStatistics(t *testing.T) {
	stats := mustRules(t).Statistics(script)
	if stats.Scenes != 4 || stats.InteriorScenes != 3 || stats.ExteriorScenes != 3 {
		t.Errorf("scenes %d (int %d, ext %d), want 4 (3, 3)", stats.Scenes, stats.InteriorScenes, stats.ExteriorScenes)
	}
	if stats.Pages != 1 || stats.EstimatedMinutes() != 1 {
		t.Errorf("pages %d, minutes %d; want 1 and 1", stats.Pages, stats.EstimatedMinutes())
	}
	wantCharacters := []CharacterStats{{"MAYA", 2, 4}, {"BEN", 1, 4}}
	if !slices.Equal(stats.Characters, wantCharacters) {
		t.Errorf("characters = %+v, want %+v", stats.Characters, wantCharacters)
	}
	if want := []string{"KITCHEN", "KITCHEN GARDEN", "CAR"}; !slices.Equal(stats.Locations, want) {
		t.Errorf("locations = %v, want %v", stats.Locations, want)
	}
}

func TestFind(t *testing.T) {
	tests := []struct {
		name  string
		query Query
		want  []Match
	}{
		{"literal, any case", Query{Text: "IT OFF."}, []Match{{3, 5, 12}, {6, 9, 16}}},
		{"metacharacters are literal", Query{Text: "(O.S.)"}, []Match{{4, 4, 10}}},
		{"case sensitive", Query{Text: "kitchen", CaseSensitive: true}, nil},
		{"whole word", Query{Text: "kitchen", WholeWord: true}, []Match{{0, 5, 12}, {9, 5, 12}, {11, 5, 12}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Find(script, tt.query)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, tt.want) {
				t.Errorf("Find() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestReplaceAll(t *testing.T) {
	updated, count, err := ReplaceAll(script, Query{Text: "maya", WholeWord: true}, `$1 MIA`)
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 || updated.Elements[2].Text != "$1 MIA" {
		t.Errorf("count %d, text %q; want 2 and the literal replacement", count, updated.Elements[2].Text)
	}
	if script.Elements[2].Text != "MAYA" {
		t.Error("ReplaceAll modified its input")
	}
}

func TestReplaceAllNoMatch(t *testing.T) {
	updated, count, err := ReplaceAll(script, Query{Text: "zzz"}, "y")
	if err != nil || count != 0 || &updated.Elements[0] != &script.Elements[0] {
		t.Errorf("got count %d, err %v; want the same screenplay back", count, err)
	}
}

func TestEmptyQuery(t *testing.T) {
	if _, err := Find(script, Query{}); !errors.Is(err, ErrEmptyQuery) {
		t.Errorf("Find() error = %v, want ErrEmptyQuery", err)
	}
	if _, _, err := ReplaceAll(script, Query{}, "x"); !errors.Is(err, ErrEmptyQuery) {
		t.Errorf("ReplaceAll() error = %v, want ErrEmptyQuery", err)
	}
}
