// Package screenplay is SCENARA's screenplay domain engine: the element model,
// formatting rules, pagination and script analysis.
//
// It has no dependency on HTTP, storage, Tauri or the frontend. Formatting
// rules come from the versioned specification in the spec package, never from
// constants in code.
package screenplay

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// ElementType is the kind of paragraph a screenplay element is.
type ElementType string

// The screenplay element types.
const (
	SceneHeading  ElementType = "scene_heading"
	Action        ElementType = "action"
	Character     ElementType = "character"
	Parenthetical ElementType = "parenthetical"
	Dialogue      ElementType = "dialogue"
	Transition    ElementType = "transition"
	Shot          ElementType = "shot"
)

// ElementTypes lists every element type in display order.
var ElementTypes = []ElementType{
	SceneHeading, Action, Character, Parenthetical, Dialogue, Transition, Shot,
}

// Valid reports whether t is a known element type.
func (t ElementType) Valid() bool {
	switch t {
	case SceneHeading, Action, Character, Parenthetical, Dialogue, Transition, Shot:
		return true
	default:
		return false
	}
}

// IsSpeech reports whether t belongs to a dialogue block (a cue and what follows it).
func (t ElementType) IsSpeech() bool {
	return t == Character || t == Parenthetical || t == Dialogue
}

// ErrInvalidElement is returned when an element breaks the model's invariants.
var ErrInvalidElement = errors.New("invalid screenplay element")

// Element is one screenplay paragraph.
type Element struct {
	Type ElementType `json:"type"`
	// Text may contain line breaks; the layout engine wraps it.
	Text string `json:"text"`
	// SceneNumber is an explicit scene number such as "12A" (scene headings
	// only). Empty means the number is assigned automatically.
	SceneNumber string `json:"sceneNumber,omitempty"`
	// Dual marks a character cue as the second speaker of a dual-dialogue
	// pair, shown beside the previous speech.
	Dual bool `json:"dual,omitempty"`
}

// Validate checks the element's invariants.
func (e Element) Validate() error {
	switch {
	case !e.Type.Valid():
		return fmt.Errorf("%w: unknown type %q", ErrInvalidElement, e.Type)
	case e.SceneNumber != "" && e.Type != SceneHeading:
		return fmt.Errorf("%w: only scene headings have scene numbers", ErrInvalidElement)
	case e.Dual && e.Type != Character:
		return fmt.Errorf("%w: only character cues can be dual", ErrInvalidElement)
	default:
		return nil
	}
}

// TitleField is one title-page entry, such as Title or Author.
type TitleField struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// Screenplay is a title page and an ordered list of elements.
type Screenplay struct {
	TitlePage []TitleField `json:"titlePage,omitempty"`
	Elements  []Element    `json:"elements"`
}

// Validate checks every element, reporting the first problem with its position.
func (s Screenplay) Validate() error {
	for i, e := range s.Elements {
		if err := e.Validate(); err != nil {
			return fmt.Errorf("element %d: %w", i, err)
		}
	}
	return nil
}

// Title returns the Title field of the title page (case-insensitive), if any.
func (s Screenplay) Title() string {
	for _, f := range s.TitlePage {
		if strings.EqualFold(f.Key, "title") {
			return f.Value
		}
	}
	return ""
}

// Characters returns the distinct speaking characters in order of first appearance.
func (s Screenplay) Characters() []string {
	seen := make(map[string]bool)
	var names []string
	for _, e := range s.Elements {
		if e.Type != Character {
			continue
		}
		if name := CharacterName(e.Text); name != "" && !seen[name] {
			seen[name] = true
			names = append(names, name)
		}
	}
	return names
}

var cueExtension = regexp.MustCompile(`\([^)]*\)`)

// CharacterName returns the bare name from a cue, without extensions such as
// (V.O.) or (CONT'D), upper-cased: "Maya (V.O.)" gives "MAYA".
func CharacterName(cue string) string {
	return strings.ToUpper(strings.Join(strings.Fields(cueExtension.ReplaceAllString(cue, " ")), " "))
}
