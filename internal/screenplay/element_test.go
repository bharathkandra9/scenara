package screenplay

import (
	"errors"
	"slices"
	"testing"
)

func TestCharacterName(t *testing.T) {
	tests := map[string]string{
		"MAYA":                       "MAYA",
		"Maya (V.O.)":                "MAYA",
		"DR. OKAFOR (O.S.) (CONT'D)": "DR. OKAFOR",
		"  old   man  ":              "OLD MAN",
		"(V.O.)":                     "",
	}
	for cue, want := range tests {
		if got := CharacterName(cue); got != want {
			t.Errorf("CharacterName(%q) = %q, want %q", cue, got, want)
		}
	}
}

func TestElementValidate(t *testing.T) {
	tests := []struct {
		name    string
		element Element
		wantErr bool
	}{
		{"valid heading with number", Element{Type: SceneHeading, Text: "INT. A", SceneNumber: "1"}, false},
		{"valid dual cue", Element{Type: Character, Text: "BEN", Dual: true}, false},
		{"unknown type", Element{Type: "montage", Text: "x"}, true},
		{"number on action", Element{Type: Action, Text: "x", SceneNumber: "1"}, true},
		{"dual dialogue line", Element{Type: Dialogue, Text: "x", Dual: true}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.element.Validate()
			if (err != nil) != tt.wantErr {
				t.Fatalf("Validate() error = %v, wantErr %v", err, tt.wantErr)
			}
			if err != nil && !errors.Is(err, ErrInvalidElement) {
				t.Errorf("error %v does not wrap ErrInvalidElement", err)
			}
		})
	}
}

func TestScreenplayValidateReportsPosition(t *testing.T) {
	s := Screenplay{Elements: []Element{el(Action, "ok"), {Type: "bogus"}}}
	err := s.Validate()
	if err == nil || !errors.Is(err, ErrInvalidElement) {
		t.Fatalf("Validate() = %v, want ErrInvalidElement", err)
	}
	if got := err.Error(); got[:9] != "element 1" {
		t.Errorf("error %q should name element 1", got)
	}
}

func TestCharactersInOrderOfAppearance(t *testing.T) {
	s := Screenplay{Elements: []Element{
		el(Character, "BEN"), el(Character, "Maya (V.O.)"), el(Character, "BEN (CONT'D)"),
	}}
	if got, want := s.Characters(), []string{"BEN", "MAYA"}; !slices.Equal(got, want) {
		t.Errorf("Characters() = %v, want %v", got, want)
	}
}

func TestTitleIsCaseInsensitive(t *testing.T) {
	s := Screenplay{TitlePage: []TitleField{{Key: "TITLE", Value: "Reel"}}}
	if got := s.Title(); got != "Reel" {
		t.Errorf("Title() = %q, want Reel", got)
	}
}
