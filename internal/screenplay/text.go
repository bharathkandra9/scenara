package screenplay

import (
	"strings"
	"unicode/utf8"
)

// DisplayText returns an element's text as it appears on the page: trimmed,
// parentheticals wrapped in brackets, and capitals where the rules ask for them.
func (r *Rules) DisplayText(e Element) string {
	text := strings.TrimSpace(e.Text)
	if e.Type == Parenthetical && text != "" {
		if !strings.HasPrefix(text, "(") {
			text = "(" + text
		}
		if !strings.HasSuffix(text, ")") {
			text += ")"
		}
	}
	if r.Element(e.Type).Uppercase {
		text = strings.ToUpper(text)
	}
	return text
}

// Wrap word-wraps text to width code points, following the algorithm in
// spec/README.md: explicit line breaks are kept, words are joined by single
// spaces, and words longer than the width are cut.
func Wrap(text string, width int) []string {
	var lines []string
	for paragraph := range strings.SplitSeq(text, "\n") {
		lines = append(lines, wrapParagraph(paragraph, width)...)
	}
	return lines
}

func wrapParagraph(paragraph string, width int) []string {
	var (
		lines   []string
		current strings.Builder
		length  int
	)
	flush := func() {
		lines = append(lines, current.String())
		current.Reset()
		length = 0
	}
	for _, word := range strings.Fields(paragraph) {
		for utf8.RuneCountInString(word) > width {
			if length > 0 {
				flush()
			}
			head, tail := splitAtRune(word, width)
			current.WriteString(head)
			flush()
			word = tail
		}
		wordLength := utf8.RuneCountInString(word)
		if length > 0 && length+1+wordLength > width {
			flush()
		}
		if length > 0 {
			current.WriteByte(' ')
			length++
		}
		current.WriteString(word)
		length += wordLength
	}
	if length > 0 || len(lines) == 0 {
		flush()
	}
	return lines
}

// splitAtRune splits s after its first n code points.
func splitAtRune(s string, n int) (head, tail string) {
	count := 0
	for i := range s {
		if count == n {
			return s[:i], s[i:]
		}
		count++
	}
	return s, ""
}
