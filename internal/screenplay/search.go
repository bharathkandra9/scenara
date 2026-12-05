package screenplay

import (
	"errors"
	"regexp"
	"slices"
)

// ErrEmptyQuery is returned for a search with no text.
var ErrEmptyQuery = errors.New("search text must not be empty")

// Query is what to search for. Text is always literal, never a pattern.
type Query struct {
	Text          string `json:"text"`
	CaseSensitive bool   `json:"caseSensitive,omitempty"`
	// WholeWord matches only at word boundaries (ASCII word characters).
	WholeWord bool `json:"wholeWord,omitempty"`
}

func (q Query) compile() (*regexp.Regexp, error) {
	if q.Text == "" {
		return nil, ErrEmptyQuery
	}
	pattern := regexp.QuoteMeta(q.Text)
	if q.WholeWord {
		pattern = `\b` + pattern + `\b`
	}
	if !q.CaseSensitive {
		pattern = `(?i)` + pattern
	}
	// The text is escaped, so the pattern always compiles.
	return regexp.MustCompile(pattern), nil
}

// Match is a match: the element it is in and the byte span within its text.
type Match struct {
	ElementIndex int `json:"elementIndex"`
	Start        int `json:"start"`
	End          int `json:"end"`
}

// Find returns every match in document order.
func Find(s Screenplay, q Query) ([]Match, error) {
	re, err := q.compile()
	if err != nil {
		return nil, err
	}
	var matches []Match
	for i, e := range s.Elements {
		for _, span := range re.FindAllStringIndex(e.Text, -1) {
			matches = append(matches, Match{ElementIndex: i, Start: span[0], End: span[1]})
		}
	}
	return matches, nil
}

// ReplaceAll replaces every match with replacement, inserted literally, and
// returns the new screenplay and the number of replacements. The input is
// not modified.
func ReplaceAll(s Screenplay, q Query, replacement string) (Screenplay, int, error) {
	re, err := q.compile()
	if err != nil {
		return s, 0, err
	}
	total := 0
	elements := slices.Clone(s.Elements)
	for i, e := range elements {
		count := len(re.FindAllStringIndex(e.Text, -1))
		if count == 0 {
			continue
		}
		total += count
		elements[i].Text = re.ReplaceAllLiteralString(e.Text, replacement)
	}
	if total == 0 {
		return s, 0, nil
	}
	return Screenplay{TitlePage: s.TitlePage, Elements: elements}, total, nil
}
