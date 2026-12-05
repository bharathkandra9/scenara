package screenplay

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/bharathkandra9/scenara/spec"
)

// Alignment is the horizontal alignment of text within its column.
type Alignment string

// Alignments.
const (
	AlignLeft  Alignment = "left"
	AlignRight Alignment = "right"
)

// SplitRule says whether and how an element may break across pages.
type SplitRule string

// Split rules.
const (
	SplitNever  SplitRule = "never"
	SplitLines  SplitRule = "lines"
	SplitSpeech SplitRule = "speech"
)

// ColumnStyle is the horizontal layout of an element type.
type ColumnStyle struct {
	Indent    int       `json:"indent"`
	Width     int       `json:"width"`
	Uppercase bool      `json:"uppercase"`
	Align     Alignment `json:"align"`
}

// ElementRules is the full layout and editing behaviour of one element type.
type ElementRules struct {
	ColumnStyle
	SpaceBefore  int         `json:"spaceBefore"`
	Split        SplitRule   `json:"split"`
	KeepWithNext bool        `json:"keepWithNext"`
	OnEnter      ElementType `json:"onEnter"`
	OnTab        ElementType `json:"onTab"`
}

// PageRules is the page geometry.
type PageRules struct {
	Width            int `json:"width"`
	LinesPerPage     int `json:"linesPerPage"`
	DualColumnOffset int `json:"dualColumnOffset"`
}

// PaginationRules controls how content breaks across pages.
type PaginationRules struct {
	MinLinesPerSide    int           `json:"minLinesPerSide"`
	KeepWithNextLines  int           `json:"keepWithNextLines"`
	MoreMarker         string        `json:"moreMarker"`
	ContinuedSuffix    string        `json:"continuedSuffix"`
	NoSpeechBreakAfter []ElementType `json:"noSpeechBreakAfter"`
}

// EditorRules are hints for the interactive editor.
type EditorRules struct {
	SceneHeadingPrefixes []string `json:"sceneHeadingPrefixes"`
}

// Rules is a parsed, validated screenplay format specification.
type Rules struct {
	Name         string                       `json:"name"`
	Version      int                          `json:"version"`
	Description  string                       `json:"description"`
	Page         PageRules                    `json:"page"`
	Elements     map[ElementType]ElementRules `json:"elements"`
	DualDialogue map[ElementType]ColumnStyle  `json:"dualDialogue"`
	Pagination   PaginationRules              `json:"pagination"`
	Editor       EditorRules                  `json:"editor"`
}

// ErrInvalidRules is returned when a format specification is malformed.
var ErrInvalidRules = errors.New("invalid screenplay format rules")

// ParseRules decodes and validates a format specification.
func ParseRules(data []byte) (*Rules, error) {
	var r Rules
	decoder := json.NewDecoder(bytes.NewReader(data))
	// Reject unknown keys, so a misspelt rule fails loudly instead of being ignored.
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&r); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrInvalidRules, err)
	}
	if err := r.validate(); err != nil {
		return nil, err
	}
	return &r, nil
}

// LoadRules loads and validates a published version of the format specification.
func LoadRules(version int) (*Rules, error) {
	data, err := spec.ScreenplayFormat(version)
	if err != nil {
		return nil, err
	}
	return ParseRules(data)
}

func (r *Rules) validate() error {
	var problems []error
	add := func(format string, args ...any) {
		problems = append(problems, fmt.Errorf(format, args...))
	}
	if r.Version < 1 {
		add("version must be at least 1")
	}
	if r.Page.Width < 1 || r.Page.LinesPerPage < 10 {
		add("page needs a positive width and at least 10 lines")
	}
	for _, t := range ElementTypes {
		e, ok := r.Elements[t]
		if !ok {
			add("no rules for element %q", t)
			continue
		}
		if err := e.validate(r.Page.Width); err != nil {
			add("element %q: %w", t, err)
		}
		if !e.OnEnter.Valid() || !e.OnTab.Valid() {
			add("element %q: onEnter and onTab must name element types", t)
		}
	}
	for t := range r.Elements {
		if !t.Valid() {
			add("unknown element type %q", t)
		}
	}
	for _, t := range []ElementType{Character, Parenthetical, Dialogue} {
		style, ok := r.DualDialogue[t]
		if !ok {
			add("no dual-dialogue style for %q", t)
			continue
		}
		if err := style.validate(r.Page.Width); err != nil {
			add("dual-dialogue %q: %w", t, err)
		}
	}
	p := r.Pagination
	if p.MinLinesPerSide < 1 || p.KeepWithNextLines < 1 {
		add("pagination line minimums must be at least 1")
	}
	if p.MoreMarker == "" || p.ContinuedSuffix == "" {
		add("pagination markers must not be empty")
	}
	if len(problems) > 0 {
		return fmt.Errorf("%w: %w", ErrInvalidRules, errors.Join(problems...))
	}
	return nil
}

func (c ColumnStyle) validate(pageWidth int) error {
	if c.Indent < 0 || c.Width < 1 || c.Indent+c.Width > pageWidth {
		return fmt.Errorf("column %d+%d does not fit a %d-character page", c.Indent, c.Width, pageWidth)
	}
	if c.Align != AlignLeft && c.Align != AlignRight {
		return fmt.Errorf("unknown alignment %q", c.Align)
	}
	return nil
}

func (e ElementRules) validate(pageWidth int) error {
	if err := e.ColumnStyle.validate(pageWidth); err != nil {
		return err
	}
	if e.SpaceBefore < 0 {
		return errors.New("spaceBefore must not be negative")
	}
	if e.Split != SplitNever && e.Split != SplitLines && e.Split != SplitSpeech {
		return fmt.Errorf("unknown split rule %q", e.Split)
	}
	return nil
}

// Element returns the rules for an element type. The type must be valid.
func (r *Rules) Element(t ElementType) ElementRules { return r.Elements[t] }

// NextOnEnter returns the type of the paragraph created by pressing Enter after t.
func (r *Rules) NextOnEnter(t ElementType) ElementType { return r.Elements[t].OnEnter }

// NextOnTab returns the type a paragraph of type t cycles to on Tab.
func (r *Rules) NextOnTab(t ElementType) ElementType { return r.Elements[t].OnTab }

func (r *Rules) noSpeechBreakAfter(t ElementType) bool {
	return slices.Contains(r.Pagination.NoSpeechBreakAfter, t)
}
