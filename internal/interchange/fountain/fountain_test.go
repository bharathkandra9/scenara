package fountain

import (
	"errors"
	"reflect"
	"testing"

	sp "github.com/bharathkandra9/scenara/internal/screenplay"
)

type typed struct {
	Type sp.ElementType
	Text string
}

func mustParse(t *testing.T, text string) sp.Screenplay {
	t.Helper()
	s, err := Parse(text)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	return s
}

func types(t *testing.T, text string) []typed {
	t.Helper()
	var out []typed
	for _, e := range mustParse(t, text).Elements {
		out = append(out, typed{e.Type, e.Text})
	}
	return out
}

func TestTitlePage(t *testing.T) {
	s := mustParse(t, "Title: The Reel\nContact:\n    1 Main St\n    Springfield\n\nFADE IN:\n")
	want := []sp.TitleField{{Key: "Title", Value: "The Reel"}, {Key: "Contact", Value: "1 Main St\nSpringfield"}}
	if !reflect.DeepEqual(s.TitlePage, want) {
		t.Errorf("title page = %+v, want %+v", s.TitlePage, want)
	}
	if got := types(t, "Title: x\n\nINT. A - DAY\n"); !reflect.DeepEqual(got, []typed{{sp.SceneHeading, "INT. A - DAY"}}) {
		t.Errorf("body = %+v", got)
	}
}

func TestNoTitlePage(t *testing.T) {
	s := mustParse(t, "INT. HOUSE - DAY\n\nQuiet.\n")
	if s.TitlePage != nil || len(s.Elements) != 2 {
		t.Errorf("got title page %+v and %d elements", s.TitlePage, len(s.Elements))
	}
}

func TestSingleLineParagraphs(t *testing.T) {
	tests := []struct {
		source string
		want   typed
	}{
		{"EXT. BEACH - DAY", typed{sp.SceneHeading, "EXT. BEACH - DAY"}},
		{"int. car - night", typed{sp.SceneHeading, "int. car - night"}},
		{"I/E. TRAIN - DAWN", typed{sp.SceneHeading, "I/E. TRAIN - DAWN"}},
		{".FLASHBACK", typed{sp.SceneHeading, "FLASHBACK"}},
		{"...and then", typed{sp.Action, "...and then"}},
		{"CUT TO:", typed{sp.Transition, "CUT TO:"}},
		{"> FADE OUT.", typed{sp.Transition, "FADE OUT."}},
		{"> THE END <", typed{sp.Action, "THE END"}},
		{"!INT. NOT A HEADING", typed{sp.Action, "INT. NOT A HEADING"}},
		{"BANG!", typed{sp.Action, "BANG!"}},
		{"Interior design matters.", typed{sp.Action, "Interior design matters."}},
	}
	for _, tt := range tests {
		t.Run(tt.source, func(t *testing.T) {
			got := types(t, "\n"+tt.source+"\n\n")
			if !reflect.DeepEqual(got, []typed{tt.want}) {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestSceneNumber(t *testing.T) {
	e := mustParse(t, "INT. HOUSE - DAY #12A#\n").Elements[0]
	if e.Text != "INT. HOUSE - DAY" || e.SceneNumber != "12A" {
		t.Errorf("got %+v", e)
	}
}

func TestDialogueBlock(t *testing.T) {
	got := types(t, "MAYA (cont'd)\nI know.\n(beat)\nI always knew.\n")
	want := []typed{
		{sp.Character, "MAYA (cont'd)"}, {sp.Dialogue, "I know."},
		{sp.Parenthetical, "(beat)"}, {sp.Dialogue, "I always knew."},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestForcedCharacterAndDual(t *testing.T) {
	elements := mustParse(t, "@McCLANE\nYippee.\n\nHANS ^\nNo.\n").Elements
	if elements[0] != (sp.Element{Type: sp.Character, Text: "McCLANE"}) {
		t.Errorf("forced cue = %+v", elements[0])
	}
	if elements[2] != (sp.Element{Type: sp.Character, Text: "HANS", Dual: true}) {
		t.Errorf("dual cue = %+v", elements[2])
	}
}

func TestIgnoredMarkupIsRemoved(t *testing.T) {
	source := "# ACT ONE\n\n= Maya arrives.\n\n/* cut\nthis */\n\nShe waits.[[ fix later ]]\n\n===\n\nShe leaves.\n"
	want := []typed{{sp.Action, "She waits."}, {sp.Action, "She leaves."}}
	if got := types(t, source); !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestLineEndingsAndBOM(t *testing.T) {
	want := []typed{{sp.SceneHeading, "INT. A - DAY"}, {sp.Action, "Go."}}
	if got := types(t, "\uFEFFINT. A - DAY\r\n\r\nGo.\r\n"); !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestBinaryRejected(t *testing.T) {
	if _, err := Parse("abc\x00def"); !errors.Is(err, ErrBinary) {
		t.Errorf("Parse() error = %v, want ErrBinary", err)
	}
}

var roundTrip = sp.Screenplay{
	TitlePage: []sp.TitleField{{Key: "Title", Value: "Reel"}, {Key: "Contact", Value: "a\nb"}},
	Elements: []sp.Element{
		{Type: sp.SceneHeading, Text: "INT. BOOTH - NIGHT", SceneNumber: "3"},
		{Type: sp.SceneHeading, Text: "THE VOID"},
		{Type: sp.Action, Text: "Dust.\nMore dust.\n\nSilence."},
		{Type: sp.Action, Text: "INT. looks like a heading"},
		{Type: sp.Action, Text: "LOUD NOISES\nfollowed by quiet"},
		{Type: sp.Action, Text: "SMASH TO:"},
		{Type: sp.Character, Text: "Maya"},
		{Type: sp.Dialogue, Text: "Hi."},
		{Type: sp.Parenthetical, Text: "(beat)"},
		{Type: sp.Dialogue, Text: "Bye.\n\nReally."},
		{Type: sp.Character, Text: "BEN", Dual: true},
		{Type: sp.Dialogue, Text: "No."},
		{Type: sp.Transition, Text: "FADE OUT."},
		{Type: sp.Transition, Text: "CUT TO:"},
	},
}

func TestRoundTripIsLossless(t *testing.T) {
	got := mustParse(t, Format(roundTrip))
	if !reflect.DeepEqual(got, roundTrip) {
		t.Errorf("round trip changed the screenplay\n got: %+v\nwant: %+v\ntext:\n%s", got, roundTrip, Format(roundTrip))
	}
}

func TestLossyExportsKeepTheWords(t *testing.T) {
	tests := []struct {
		name string
		in   sp.Element
		want sp.Element
	}{
		{"shot becomes action", sp.Element{Type: sp.Shot, Text: "close on maya"}, sp.Element{Type: sp.Action, Text: "CLOSE ON MAYA"}},
		{"orphan dialogue becomes action", sp.Element{Type: sp.Dialogue, Text: "Orphan."}, sp.Element{Type: sp.Action, Text: "Orphan."}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := mustParse(t, Format(sp.Screenplay{Elements: []sp.Element{tt.in}})).Elements
			if len(got) != 1 || got[0] != tt.want {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func FuzzParseFormat(f *testing.F) {
	f.Add(Format(roundTrip))
	f.Add("INT. A - DAY\n\nMAYA\nHi.\n")
	f.Fuzz(func(t *testing.T, text string) {
		s, err := Parse(text)
		if err != nil {
			return
		}
		// Whatever we read, writing and reading again must be stable.
		again, err := Parse(Format(s))
		if err != nil {
			t.Fatalf("re-parse failed: %v", err)
		}
		if first, second := Format(s), Format(again); first != second {
			t.Errorf("format not stable for %q\nparsed: %+v\nfirst:  %q\nsecond: %q", text, s, first, second)
		}
	})
}

func TestFirstLineNeverReadAsTitlePage(t *testing.T) {
	tests := []sp.Element{
		{Type: sp.Transition, Text: "CUT TO:"},
		{Type: sp.Action, Text: "Note: she waits."},
		{Type: sp.SceneHeading, Text: "INT HALL: LATER"},
	}
	for _, e := range tests {
		t.Run(e.Text, func(t *testing.T) {
			in := sp.Screenplay{Elements: []sp.Element{e}}
			got := mustParse(t, Format(in))
			if !reflect.DeepEqual(got, in) {
				t.Errorf("round trip = %+v, want %+v\ntext: %q", got, in, Format(in))
			}
		})
	}
}

func TestFirstCueNeverReadAsTitlePage(t *testing.T) {
	in := sp.Screenplay{Elements: []sp.Element{
		{Type: sp.Character, Text: "MAYA: PART TWO"}, {Type: sp.Dialogue, Text: "Hi."},
	}}
	if got := mustParse(t, Format(in)); !reflect.DeepEqual(got, in) {
		t.Errorf("round trip = %+v, want %+v", got, in)
	}
}

func TestMarkupLikeActionLinesRoundTrip(t *testing.T) {
	in := sp.Screenplay{Elements: []sp.Element{
		{Type: sp.Action, Text: "Hello\n#hashtag\n= sign\n~tilde\n===="},
		{Type: sp.Action, Text: "INT. odd\n#tag"},
	}}
	if got := mustParse(t, Format(in)); !reflect.DeepEqual(got, in) {
		t.Errorf("round trip = %+v, want %+v\ntext: %q", got, in, Format(in))
	}
}
