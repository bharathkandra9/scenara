package screenplay

import (
	"strings"
	"unicode/utf8"
)

// Placed is a run of text placed on a page row.
type Placed struct {
	// Column is the number of characters from the left text margin.
	Column       int         `json:"column"`
	Text         string      `json:"text"`
	Type         ElementType `json:"type"`
	ElementIndex int         `json:"elementIndex"`
	// Synthetic marks text the engine adds, such as (MORE) and (CONT'D).
	Synthetic bool `json:"synthetic,omitempty"`
}

// Row is one printed line: empty for a blank line, two entries in dual dialogue.
type Row []Placed

// Page is one laid-out page. Number starts at 1.
type Page struct {
	Number int   `json:"number"`
	Rows   []Row `json:"rows"`
}

// Pagination is the result of laying a screenplay out into pages.
type Pagination struct {
	Pages     []Page `json:"pages"`
	firstPage map[int]int
}

// PageOf returns the page on which an element starts, if it was laid out.
func (p *Pagination) PageOf(elementIndex int) (int, bool) {
	page, ok := p.firstPage[elementIndex]
	return page, ok
}

// Paginate lays a screenplay out into pages, following standard conventions:
//
//   - Blank lines that would fall at the top of a page are dropped.
//   - An element marked keepWithNext (scene heading, shot) is never last on a
//     page: it moves on unless the start of what follows fits beneath it.
//   - Elements that split by lines keep at least minLinesPerSide on each page.
//   - Dialogue splits between lines, keeping minLinesPerSide on each page and
//     never right after a noSpeechBreakAfter element. The page ends with the
//     more marker and the next begins with the cue plus the continued suffix.
//   - Dual dialogue is laid out side by side and kept together.
//
// Renderers draw the returned rows and must not repeat these decisions.
func (r *Rules) Paginate(s Screenplay) *Pagination {
	pages := r.fillPages(r.buildUnits(s.Elements))
	first := make(map[int]int)
	for _, page := range pages {
		for _, row := range page.Rows {
			for _, placed := range row {
				if _, seen := first[placed.ElementIndex]; !seen {
					first[placed.ElementIndex] = page.Number
				}
			}
		}
	}
	return &Pagination{Pages: pages, firstPage: first}
}

type unitKind int

const (
	unitFixed  unitKind = iota // never split (transition, dual dialogue)
	unitLead                   // never split, and keep with what follows
	unitLines                  // may split between lines
	unitSpeech                 // dialogue block
)

type unit struct {
	kind        unitKind
	rows        []Row
	spaceBefore int
	cue         *Placed // the speaker's cue, for (MORE)/(CONT'D)
}

func (u *unit) splittable() bool { return u.kind == unitLines || u.kind == unitSpeech }

// --- Building units -------------------------------------------------------

func (r *Rules) place(index int, e Element, style ColumnStyle, offset int) []Row {
	lines := Wrap(r.DisplayText(e), style.Width)
	rows := make([]Row, 0, len(lines))
	for _, line := range lines {
		column := offset + style.Indent
		if style.Align == AlignRight {
			column += style.Width - utf8.RuneCountInString(line)
		}
		rows = append(rows, Row{{Column: column, Text: line, Type: e.Type, ElementIndex: index}})
	}
	return rows
}

type indexed struct {
	index   int
	element Element
}

// speechGroups splits elements into runs: each dialogue block, or a single
// non-speech element. Stray dialogue with no cue forms a block of its own.
func speechGroups(elements []Element) [][]indexed {
	var groups [][]indexed
	inSpeech := false
	for i, e := range elements {
		item := indexed{i, e}
		switch {
		case e.Type.IsSpeech() && e.Type != Character && inSpeech:
			groups[len(groups)-1] = append(groups[len(groups)-1], item)
		default:
			groups = append(groups, []indexed{item})
			inSpeech = e.Type.IsSpeech()
		}
	}
	return groups
}

func (r *Rules) speechUnit(group []indexed) *unit {
	var rows []Row
	for _, item := range group {
		rows = append(rows, r.place(item.index, item.element, r.Element(item.element.Type).ColumnStyle, 0)...)
	}
	first := group[0].element
	u := &unit{kind: unitSpeech, rows: rows, spaceBefore: r.Element(first.Type).SpaceBefore}
	if first.Type == Character {
		cue := rows[0][0]
		u.cue = &cue
	}
	return u
}

func (r *Rules) dualUnit(left, right []indexed) *unit {
	columns := [2][]Row{}
	for side, group := range [2][]indexed{left, right} {
		offset := side * r.Page.DualColumnOffset
		for _, item := range group {
			style := r.DualDialogue[item.element.Type]
			columns[side] = append(columns[side], r.place(item.index, item.element, style, offset)...)
		}
	}
	height := max(len(columns[0]), len(columns[1]))
	rows := make([]Row, height)
	for i := range height {
		for side := range columns {
			if i < len(columns[side]) {
				rows[i] = append(rows[i], columns[side][i]...)
			}
		}
	}
	return &unit{kind: unitFixed, rows: rows, spaceBefore: r.Element(Character).SpaceBefore}
}

func (r *Rules) buildUnits(elements []Element) []*unit {
	var units []*unit
	var previousSpeech []indexed // the last speech, if it could pair as dual dialogue
	for _, group := range speechGroups(elements) {
		first := group[0].element
		if first.Type.IsSpeech() {
			if first.Dual && previousSpeech != nil {
				units[len(units)-1] = r.dualUnit(previousSpeech, group)
				previousSpeech = nil
				continue
			}
			units = append(units, r.speechUnit(group))
			previousSpeech = nil
			if first.Type == Character {
				previousSpeech = group
			}
			continue
		}
		previousSpeech = nil
		rules := r.Element(first.Type)
		kind := unitFixed
		switch {
		case rules.Split == SplitLines:
			kind = unitLines
		case rules.KeepWithNext:
			kind = unitLead
		}
		rows := r.place(group[0].index, first, rules.ColumnStyle, 0)
		units = append(units, &unit{kind: kind, rows: rows, spaceBefore: rules.SpaceBefore})
	}
	return units
}

// --- Filling pages --------------------------------------------------------

func rowType(row Row) ElementType {
	if len(row) == 0 {
		return ""
	}
	return row[0].Type
}

// validBreak reports whether rows[:k] may end a page and rows[k:] start the next.
func (r *Rules) validBreak(u *unit, k int) bool {
	minimum := r.Pagination.MinLinesPerSide
	if k < 1 || k >= len(u.rows) || len(u.rows)-k < minimum {
		return false
	}
	if u.kind == unitLines {
		return k >= minimum
	}
	linesBefore := k
	if u.cue != nil {
		linesBefore-- // the cue alone doesn't count as dialogue
	}
	return linesBefore >= minimum && !r.noSpeechBreakAfter(rowType(u.rows[k-1]))
}

// headHeight is the rows a split at k uses on the current page, including (MORE).
func headHeight(u *unit, k int) int {
	if u.kind == unitSpeech && u.cue != nil {
		return k + 1
	}
	return k
}

func (r *Rules) bestBreak(u *unit, available int) (int, bool) {
	for k := len(u.rows) - 1; k > 0; k-- {
		if headHeight(u, k) <= available && r.validBreak(u, k) {
			return k, true
		}
	}
	return 0, false
}

func (r *Rules) split(u *unit, k int) ([]Row, *unit) {
	head := append([]Row(nil), u.rows[:k]...)
	tail := append([]Row(nil), u.rows[k:]...)
	if u.kind == unitSpeech && u.cue != nil {
		cue := *u.cue
		more := Placed{
			Column: r.Element(Character).Indent, Text: r.Pagination.MoreMarker,
			Type: cue.Type, ElementIndex: cue.ElementIndex, Synthetic: true,
		}
		head = append(head, Row{more})
		label := cue.Text
		if !strings.Contains(strings.ToUpper(label), strings.ToUpper(r.Pagination.ContinuedSuffix)) {
			label += " " + r.Pagination.ContinuedSuffix
		}
		continued := Placed{
			Column: cue.Column, Text: label,
			Type: cue.Type, ElementIndex: cue.ElementIndex, Synthetic: true,
		}
		tail = append([]Row{{continued}}, tail...)
	}
	return head, &unit{kind: u.kind, rows: tail, cue: u.cue}
}

// keepWithLines is how many rows a lead unit needs beneath it on the same page.
func (r *Rules) keepWithLines(next *unit) int {
	rows := len(next.rows)
	if next.splittable() {
		needed := r.Pagination.KeepWithNextLines
		if next.cue != nil {
			needed++
		}
		rows = min(rows, needed)
	}
	return next.spaceBefore + rows
}

func (r *Rules) fillPages(units []*unit) []Page {
	capacity := r.Page.LinesPerPage
	var pages []Page
	var current []Row
	flush := func() {
		pages = append(pages, Page{Number: len(pages) + 1, Rows: current})
		current = nil
	}
	place := func(spacing int, rows []Row) {
		for range spacing {
			current = append(current, Row{})
		}
		current = append(current, rows...)
	}

	queue := units
	for len(queue) > 0 {
		u := queue[0]
		queue = queue[1:]
		spacing := 0
		if len(current) > 0 {
			spacing = u.spaceBefore
		}
		remaining := capacity - len(current)
		need := spacing + len(u.rows)
		keepWith := 0
		if u.kind == unitLead && len(queue) > 0 {
			keepWith = r.keepWithLines(queue[0])
		}

		if need+keepWith <= remaining || (len(current) == 0 && need <= remaining) {
			place(spacing, u.rows)
			continue
		}
		if len(current) > 0 && need <= remaining {
			// It fits, but would strand a scene heading at the foot of the page.
			flush()
			queue = append([]*unit{u}, queue...)
			continue
		}

		k, ok := 0, false
		if u.splittable() {
			k, ok = r.bestBreak(u, remaining-spacing)
		}
		if !ok && len(current) == 0 {
			// Taller than a whole page with no legal break: split where it must.
			k = remaining
			if u.cue != nil {
				k--
			}
			k, ok = max(1, k), true
		}
		if !ok {
			flush()
			queue = append([]*unit{u}, queue...)
			continue
		}
		head, tail := r.split(u, k)
		place(spacing, head)
		flush()
		queue = append([]*unit{tail}, queue...)
	}
	if len(current) > 0 || len(pages) == 0 {
		flush()
	}
	return pages
}

// PlainText renders a page as text: rows as lines, text at its column.
// It is the format of the pagination golden files and conformance fixtures.
func (p Page) PlainText() string {
	var b strings.Builder
	for _, row := range p.Rows {
		var line []rune
		for _, placed := range row {
			for len(line) < placed.Column {
				line = append(line, ' ')
			}
			line = append(line, []rune(placed.Text)...)
		}
		b.WriteString(strings.TrimRight(string(line), " "))
		b.WriteByte('\n')
	}
	return b.String()
}
