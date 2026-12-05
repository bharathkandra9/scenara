package screenplay

import (
	"slices"
	"testing"
)

func rowsOf(p *Pagination, page int) []Row { return p.Pages[page].Rows }

func TestEmptyScreenplayHasOneBlankPage(t *testing.T) {
	p := mustRules(t).Paginate(Screenplay{})
	if len(p.Pages) != 1 || len(p.Pages[0].Rows) != 0 {
		t.Fatalf("got %d pages, first with %d rows; want one empty page", len(p.Pages), len(p.Pages[0].Rows))
	}
}

func TestSpacingIndentationAndCapitals(t *testing.T) {
	s := Screenplay{Elements: []Element{
		el(SceneHeading, "int. room - day"), el(Action, "Rain."),
		el(Character, "maya"), el(Dialogue, "Hello."),
	}}
	rows := rowsOf(mustRules(t).Paginate(s), 0)
	var texts []string
	for _, row := range rows {
		texts = append(texts, firstText(row))
	}
	if want := []string{"INT. ROOM - DAY", "", "Rain.", "", "MAYA", "Hello."}; !slices.Equal(texts, want) {
		t.Fatalf("rows = %q, want %q", texts, want)
	}
	if rows[4][0].Column != 22 || rows[5][0].Column != 10 {
		t.Errorf("cue at %d, dialogue at %d; want 22 and 10", rows[4][0].Column, rows[5][0].Column)
	}
}

func TestTransitionIsRightAligned(t *testing.T) {
	rows := rowsOf(mustRules(t).Paginate(Screenplay{Elements: []Element{el(Transition, "cut to:")}}), 0)
	if got := rows[0][0]; got.Text != "CUT TO:" || got.Column+len(got.Text) != 60 {
		t.Errorf("placed %+v, want CUT TO: ending at column 60", got)
	}
}

func TestBlankLinesDroppedAtTopOfPage(t *testing.T) {
	s := Screenplay{Elements: []Element{el(Action, numberedLines(12)), el(Action, "Next.")}}
	p := smallRules(t, 12).Paginate(s)
	if got := firstText(rowsOf(p, 1)[0]); got != "Next." {
		t.Errorf("page 2 starts with %q, want Next.", got)
	}
}

func TestActionSplitting(t *testing.T) {
	tests := []struct {
		name            string
		first, second   int
		wantPageLengths []int
	}{
		// 9 lines + blank leaves 2: a 3-line action can't keep 2 on each side.
		{"moves whole", 9, 3, []int{9, 3}},
		// 7 + blank + 4 fills the page; 2 lines carry over.
		{"splits mid paragraph", 7, 6, []int{12, 2}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := Screenplay{Elements: []Element{el(Action, numberedLines(tt.first)), el(Action, numberedLines(tt.second))}}
			p := smallRules(t, 12).Paginate(s)
			var lengths []int
			for _, page := range p.Pages {
				lengths = append(lengths, len(page.Rows))
			}
			if !slices.Equal(lengths, tt.wantPageLengths) {
				t.Errorf("page lengths = %v, want %v", lengths, tt.wantPageLengths)
			}
		})
	}
}

func TestSceneHeadingNeverStrandedAtFoot(t *testing.T) {
	s := Screenplay{Elements: []Element{
		el(Action, numberedLines(9)), el(SceneHeading, "INT. ROOM - DAY"), el(Action, numberedLines(4)),
	}}
	p := smallRules(t, 12).Paginate(s)
	page1 := rowsOf(p, 0)
	if got := firstText(page1[len(page1)-1]); got != "Line 8." {
		t.Errorf("page 1 ends with %q, want Line 8.", got)
	}
	if got := firstText(rowsOf(p, 1)[0]); got != "INT. ROOM - DAY" {
		t.Errorf("page 2 starts with %q, want the scene heading", got)
	}
}

func TestDialogueBreakAddsMoreAndContinued(t *testing.T) {
	s := Screenplay{Elements: []Element{
		el(Action, numberedLines(5)), el(Character, "MAYA"), el(Dialogue, numberedLines(8)),
	}}
	p := smallRules(t, 12).Paginate(s)
	page1, page2 := rowsOf(p, 0), rowsOf(p, 1)
	more := page1[len(page1)-1][0]
	if more.Text != "(MORE)" || !more.Synthetic {
		t.Errorf("page 1 ends with %+v, want synthetic (MORE)", more)
	}
	if got := page2[0][0]; got.Text != "MAYA (CONT'D)" || !got.Synthetic || got.Column != 22 {
		t.Errorf("page 2 starts with %+v, want MAYA (CONT'D) at column 22", got)
	}
	var spoken []string
	for _, row := range append(slices.Clone(page1), page2...) {
		if len(row) > 0 && row[0].Type == Dialogue {
			spoken = append(spoken, row[0].Text)
		}
	}
	if len(spoken) != 8 {
		t.Errorf("got %d dialogue lines across pages, want all 8", len(spoken))
	}
}

func TestDialogueNeverBreaksAfterParenthetical(t *testing.T) {
	speech := []Element{
		el(Character, "MAYA"), el(Dialogue, "One.\nTwo."), el(Parenthetical, "beat"), el(Dialogue, "Three.\nFour.\nFive."),
	}
	for lead := 3; lead <= 8; lead++ {
		s := Screenplay{Elements: append([]Element{el(Action, numberedLines(lead))}, speech...)}
		p := smallRules(t, 12).Paginate(s)
		for _, page := range p.Pages[:len(p.Pages)-1] {
			rows := page.Rows
			last := rows[len(rows)-1]
			if firstText(last) == "(MORE)" {
				last = rows[len(rows)-2]
			}
			if last[0].Type == Parenthetical {
				t.Errorf("lead %d: page %d ends on a parenthetical", lead, page.Number)
			}
		}
	}
}

func TestDualDialogueSideBySide(t *testing.T) {
	s := Screenplay{Elements: []Element{
		el(Character, "MAYA"), el(Dialogue, "Now."),
		{Type: Character, Text: "BEN", Dual: true}, el(Dialogue, "Never."),
	}}
	rows := rowsOf(mustRules(t).Paginate(s), 0)
	if len(rows) != 2 || len(rows[0]) != 2 {
		t.Fatalf("rows = %+v, want 2 rows of 2 columns", rows)
	}
	if rows[0][0].Text != "MAYA" || rows[0][1].Text != "BEN" || rows[0][1].Column <= rows[0][0].Column {
		t.Errorf("cue row = %+v, want MAYA left of BEN", rows[0])
	}
}

func TestDualWithoutPrecedingSpeechIsNormal(t *testing.T) {
	s := Screenplay{Elements: []Element{{Type: Character, Text: "BEN", Dual: true}, el(Dialogue, "Hi.")}}
	rows := rowsOf(mustRules(t).Paginate(s), 0)
	if rows[0][0].Column != 22 {
		t.Errorf("cue at column %d, want 22", rows[0][0].Column)
	}
}

func TestOversizedElementForcedAcrossPages(t *testing.T) {
	p := smallRules(t, 12).Paginate(Screenplay{Elements: []Element{el(Action, numberedLines(30))}})
	total := 0
	for _, page := range p.Pages {
		total += len(page.Rows)
	}
	if len(p.Pages) != 3 || total != 30 {
		t.Errorf("got %d pages with %d rows, want 3 pages with 30 rows", len(p.Pages), total)
	}
}

func TestPageOf(t *testing.T) {
	s := Screenplay{Elements: []Element{el(Action, numberedLines(12)), el(SceneHeading, "INT. A"), el(Action, "End.")}}
	p := smallRules(t, 12).Paginate(s)
	for index, want := range map[int]int{0: 1, 1: 2, 2: 2} {
		if got, ok := p.PageOf(index); !ok || got != want {
			t.Errorf("PageOf(%d) = %d, %v; want %d", index, got, ok, want)
		}
	}
	if _, ok := p.PageOf(99); ok {
		t.Error("PageOf(99) found a page for a missing element")
	}
}
