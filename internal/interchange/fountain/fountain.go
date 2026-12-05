// Package fountain reads and writes the Fountain screenplay format
// (https://fountain.io).
//
// Supported on import: the title page, scene headings (including forced "."
// and "#n#" scene numbers), action (including forced "!"), character cues
// (including forced "@" and dual dialogue "^"), parentheticals, dialogue and
// transitions (including forced ">").
//
// Removed on import, because SCENARA has no element for them yet: notes
// ([[...]]), boneyard (/* ... */), sections (#), synopses (=) and page breaks
// (===). Centered text (>text<) and lyrics (~) become action. Emphasis markup
// (*, **, _) is kept as typed.
//
// On export, the SCENARA-only shot element is written as forced action in
// capitals, so it comes back as action on re-import.
package fountain

import (
	"errors"
	"regexp"
	"strings"
	"unicode"

	"github.com/bharathkandra9/scenara/internal/screenplay"
)

// ErrBinary is returned when the input is not text.
var ErrBinary = errors.New("fountain: input contains binary data")

var (
	scenePrefix = regexp.MustCompile(`(?i)^(INT|EXT|EST|INT\.?/EXT|I/E)[.\s]`)
	sceneNumber = regexp.MustCompile(`\s*#([\w.\-]+)#\s*$`)
	titleKey    = regexp.MustCompile(`^([A-Za-z][A-Za-z ]*):\s*(.*)$`)
	note        = regexp.MustCompile(`(?s)\[\[.*?\]\]`)
	boneyard    = regexp.MustCompile(`(?s)/\*.*?\*/`)
	pageBreak   = regexp.MustCompile(`^={3,}\s*$`)
	centered    = regexp.MustCompile(`^>\s*(.*?)\s*<$`)
)

// isCharacterCue reports whether a line is in capitals, ignoring a trailing
// extension such as "(cont'd)" and a dual-dialogue caret.
func isCharacterCue(line string) bool {
	name := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(line), "^"))
	name, _, _ = strings.Cut(name, "(")
	name = strings.TrimSpace(name)
	return strings.IndexFunc(name, unicode.IsLetter) >= 0 && name == strings.ToUpper(name)
}

func isTransition(line string) bool {
	return line == strings.ToUpper(line) && strings.HasSuffix(line, "TO:")
}

func isParentheticalLine(line string) bool {
	line = strings.TrimSpace(line)
	return strings.HasPrefix(line, "(") && strings.HasSuffix(line, ")")
}

func isBlank(line string) bool { return strings.TrimSpace(line) == "" }

// --- Reading --------------------------------------------------------------

// Parse reads Fountain text into a screenplay.
func Parse(text string) (screenplay.Screenplay, error) {
	if strings.ContainsRune(text, 0) {
		return screenplay.Screenplay{}, ErrBinary
	}
	text = strings.TrimPrefix(text, "\uFEFF")
	text = strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(text)
	text = note.ReplaceAllLiteralString(boneyard.ReplaceAllLiteralString(text, ""), "")

	titlePage, body := splitTitlePage(strings.Split(text, "\n"))
	kept := body[:0:0]
	for _, line := range body {
		isSection := strings.HasPrefix(strings.TrimLeft(line, " \t"), "#")
		isSynopsis := strings.HasPrefix(line, "=") && !strings.HasPrefix(line, "==")
		if !pageBreak.MatchString(line) && !isSection && !isSynopsis {
			kept = append(kept, line)
		}
	}
	var elements []screenplay.Element
	for _, paragraph := range paragraphs(kept) {
		for _, e := range classify(paragraph) {
			// A bare marker such as "!" or "@" carries no content.
			if !isBlank(e.Text) {
				elements = append(elements, e)
			}
		}
	}
	return screenplay.Screenplay{TitlePage: titlePage, Elements: elements}, nil
}

// splitTitlePage reads the title page, if the text starts with one, and
// returns the remaining lines.
func splitTitlePage(lines []string) ([]screenplay.TitleField, []string) {
	if len(lines) == 0 || !titleKey.MatchString(lines[0]) {
		return nil, lines
	}
	end := len(lines)
	for i, line := range lines {
		if isBlank(line) {
			end = i
			break
		}
	}
	var fields []screenplay.TitleField
	for _, line := range lines[:end] {
		m := titleKey.FindStringSubmatch(line)
		switch {
		case m != nil && !strings.HasPrefix(line, " ") && !strings.HasPrefix(line, "\t"):
			fields = append(fields, screenplay.TitleField{Key: strings.TrimSpace(m[1]), Value: strings.TrimSpace(m[2])})
		case len(fields) > 0:
			last := &fields[len(fields)-1]
			if last.Value == "" {
				last.Value = strings.TrimSpace(line)
			} else {
				last.Value += "\n" + strings.TrimSpace(line)
			}
		default:
			return nil, lines
		}
	}
	if end < len(lines) {
		end++ // skip the blank line that ends the title page
	}
	return fields, lines[end:]
}

// paragraphs groups lines separated by blank lines. A line of two or more
// spaces is a deliberate blank line inside a paragraph, per the spec.
func paragraphs(lines []string) [][]string {
	var result [][]string
	var current []string
	finish := func() {
		// A deliberate blank line only counts between lines, never at the end.
		for len(current) > 0 && current[len(current)-1] == "" {
			current = current[:len(current)-1]
		}
		if len(current) > 0 {
			result = append(result, current)
		}
		current = nil
	}
	for _, line := range lines {
		switch {
		case !isBlank(line):
			current = append(current, strings.TrimRightFunc(line, unicode.IsSpace))
		case len(line) >= 2 && len(current) > 0:
			current = append(current, "")
		default:
			finish()
		}
	}
	finish()
	return result
}

func parseSceneHeading(line string) screenplay.Element {
	text := strings.TrimPrefix(line, ".")
	number := ""
	if loc := sceneNumber.FindStringSubmatchIndex(text); loc != nil {
		number = text[loc[2]:loc[3]]
		text = text[:loc[0]]
	}
	return screenplay.Element{Type: screenplay.SceneHeading, Text: strings.TrimSpace(text), SceneNumber: number}
}

func parseSpeech(paragraph []string) []screenplay.Element {
	cue := strings.TrimSpace(paragraph[0])
	dual := strings.HasSuffix(cue, "^")
	cue = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(strings.TrimSuffix(cue, "^")), "@"))
	if cue == "" {
		// A cue with no name is not a speech; keep the lines as action.
		return action(strings.Join(paragraph[1:], "\n"))
	}
	elements := []screenplay.Element{{Type: screenplay.Character, Text: cue, Dual: dual}}
	var dialogue []string
	flush := func() {
		// Blank lines only count between dialogue lines, not around them.
		if text := strings.Trim(strings.Join(dialogue, "\n"), "\n"); text != "" {
			elements = append(elements, screenplay.Element{Type: screenplay.Dialogue, Text: text})
		}
		dialogue = nil
	}
	for _, line := range paragraph[1:] {
		line = strings.TrimSpace(line)
		if isParentheticalLine(line) {
			flush()
			elements = append(elements, screenplay.Element{Type: screenplay.Parenthetical, Text: line})
		} else {
			dialogue = append(dialogue, strings.TrimSpace(strings.TrimPrefix(line, "~")))
		}
	}
	flush()
	for _, e := range elements[1:] {
		if !isBlank(e.Text) {
			return elements
		}
	}
	// A cue with nothing to say is not a speech.
	return action(strings.Join(unescapeLines(paragraph), "\n"))
}

func action(text string) []screenplay.Element {
	return []screenplay.Element{{Type: screenplay.Action, Text: text}}
}

func classify(paragraph []string) []screenplay.Element {
	first := strings.TrimSpace(paragraph[0])
	single := len(paragraph) == 1

	switch {
	case strings.HasPrefix(first, "!"):
		lines := append([]string{first[1:]}, unescapeLines(paragraph[1:])...)
		return action(strings.Join(lines, "\n"))
	case single && strings.HasPrefix(first, ".") && !strings.HasPrefix(first, ".."):
		return []screenplay.Element{parseSceneHeading(first)}
	case single && scenePrefix.MatchString(first):
		return []screenplay.Element{parseSceneHeading(first)}
	case single && centered.MatchString(first):
		return action(centered.FindStringSubmatch(first)[1])
	case single && strings.HasPrefix(first, ">"):
		return []screenplay.Element{{Type: screenplay.Transition, Text: strings.TrimSpace(first[1:])}}
	case single && isTransition(first):
		return []screenplay.Element{{Type: screenplay.Transition, Text: first}}
	case !single && (strings.HasPrefix(first, "@") || isCharacterCue(first)):
		return parseSpeech(paragraph)
	}
	return action(strings.Join(unescapeLines(paragraph), "\n"))
}

// unescapeLines removes one leading "~" from each line. On import "~" marks
// lyrics; SCENARA also writes it to escape lines that would otherwise be
// read as markup (see escapeLine).
func unescapeLines(lines []string) []string {
	out := make([]string, len(lines))
	for i, line := range lines {
		out[i] = strings.TrimPrefix(line, "~")
	}
	return out
}

// --- Writing --------------------------------------------------------------

// Format writes a screenplay as Fountain text.
func Format(s screenplay.Screenplay) string {
	var blocks []string
	if title := formatTitlePage(s.TitlePage); title != "" {
		blocks = append(blocks, title)
	}
	var speech []string
	endSpeech := func() {
		if len(speech) > 0 {
			blocks = append(blocks, strings.Join(speech, "\n"))
			speech = nil
		}
	}
	// With no title page, the first line must not look like a title-page entry.
	guardFirst := len(s.TitlePage) == 0
	write := func(e screenplay.Element) string {
		written := formatElement(e)
		if guardFirst {
			guardFirst = false
			written = forceIfTitleLike(e, written)
		}
		return written
	}
	for _, e := range s.Elements {
		switch {
		case isBlank(e.Text):
			// Blank elements have no content and no Fountain form.
		case e.Type == screenplay.Character:
			endSpeech()
			speech = []string{write(e)}
		case e.Type.IsSpeech() && len(speech) > 0:
			speech = append(speech, formatElement(e))
		case e.Type.IsSpeech():
			// Dialogue with no cue can't be expressed in Fountain; keep the words.
			blocks = append(blocks, write(screenplay.Element{Type: screenplay.Action, Text: e.Text}))
		default:
			endSpeech()
			blocks = append(blocks, write(e))
		}
	}
	endSpeech()
	return strings.Join(blocks, "\n\n") + "\n"
}

func formatTitlePage(fields []screenplay.TitleField) string {
	var lines []string
	for _, f := range fields {
		parts := strings.Split(f.Value, "\n")
		if len(parts) == 1 {
			lines = append(lines, f.Key+": "+f.Value)
			continue
		}
		lines = append(lines, f.Key+":")
		for _, part := range parts {
			if part != "" {
				lines = append(lines, "    "+part)
			}
		}
	}
	return strings.Join(lines, "\n")
}

// keepBlankLines writes blank lines inside a paragraph as two spaces, which
// Fountain reads as a deliberate blank line rather than a paragraph break.
func keepBlankLines(text string) string {
	lines := strings.Split(text, "\n")
	for i, line := range lines {
		if line == "" {
			lines[i] = "  "
		}
	}
	return strings.Join(lines, "\n")
}

// markupPrefixes are line starts Fountain gives a meaning of their own.
var markupPrefixes = []string{"!", ".", "@", ">", "~", "#", "=", "[[", "/*"}

func startsWithMarkup(line string) bool {
	for _, prefix := range markupPrefixes {
		if strings.HasPrefix(line, prefix) {
			return true
		}
	}
	return false
}

// needsForcedAction reports whether an action paragraph would be misread as
// another element type.
func needsForcedAction(text string) bool {
	first, _, multiLine := strings.Cut(text, "\n")
	first = strings.TrimSpace(first)
	return startsWithMarkup(first) ||
		scenePrefix.MatchString(first) ||
		(!multiLine && isTransition(first)) ||
		(multiLine && isCharacterCue(first))
}

func formatElement(e screenplay.Element) string {
	text := strings.TrimSpace(e.Text)
	switch e.Type {
	case screenplay.SceneHeading:
		prefix := "."
		switch {
		case scenePrefix.MatchString(text):
			prefix = ""
		case strings.HasPrefix(text, "."):
			prefix = ". " // ".." would read as action
		}
		number := ""
		if e.SceneNumber != "" {
			number = " #" + e.SceneNumber + "#"
		}
		return prefix + text + number
	case screenplay.Transition:
		if isTransition(text) && !startsWithMarkup(text) && !scenePrefix.MatchString(text) {
			return text
		}
		return "> " + text
	case screenplay.Character:
		prefix, suffix := "", ""
		if !isCharacterCue(text) || startsWithMarkup(text) {
			prefix = "@"
		}
		if e.Dual {
			suffix = " ^"
		}
		return prefix + text + suffix
	case screenplay.Parenthetical:
		return "(" + strings.TrimSuffix(strings.TrimPrefix(text, "("), ")") + ")"
	case screenplay.Shot:
		return "!" + strings.ToUpper(text)
	case screenplay.Dialogue:
		lines := strings.Split(keepBlankLines(text), "\n")
		for i, line := range lines {
			if isParentheticalLine(line) {
				lines[i] = "~" + line // otherwise read back as a parenthetical
			} else {
				lines[i] = escapeLine(line)
			}
		}
		return strings.Join(lines, "\n")
	default:
		return formatAction(text)
	}
}

// formatAction writes action text. A forced first line ("!") is read
// literally; every other line is escaped where needed.
func formatAction(text string) string {
	lines := strings.Split(keepBlankLines(text), "\n")
	start := 0
	if needsForcedAction(text) {
		lines[0] = "!" + lines[0]
		start = 1
	}
	for i := start; i < len(lines); i++ {
		lines[i] = escapeLine(lines[i])
	}
	return strings.Join(lines, "\n")
}

// escapeLine prefixes "~" to a line that would otherwise be read as a
// section (#), synopsis or page break (=), or lose a leading "~" of its own.
func escapeLine(line string) string {
	if strings.HasPrefix(strings.TrimLeft(line, " \t"), "#") ||
		strings.HasPrefix(line, "=") || strings.HasPrefix(line, "~") {
		return "~" + line
	}
	return line
}

// forceIfTitleLike adds the forcing marker to the first written element of a
// file with no title page when it would otherwise be misread as a
// "Key: value" title-page line.
func forceIfTitleLike(e screenplay.Element, written string) string {
	firstLine, _, _ := strings.Cut(written, "\n")
	if !titleKey.MatchString(firstLine) {
		return written
	}
	switch e.Type {
	case screenplay.Transition:
		return "> " + strings.TrimSpace(e.Text)
	case screenplay.Character:
		return "@" + written
	case screenplay.SceneHeading:
		return "." + written
	default:
		// Action, and dialogue written as action. Shots are always forced already.
		return "!" + written
	}
}
