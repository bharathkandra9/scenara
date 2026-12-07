package fdx

import (
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/bharathkandra9/scenara/internal/screenplay"
)

// A file shaped like one Final Draft writes, trimmed to what matters.
const sample = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">
  <Content>
    <Paragraph Number="1" Type="Scene Heading">
      <SceneProperties Length="1/8" Page="1" Title=""/>
      <Text>INT. PROJECTION BOOTH - NIGHT</Text>
    </Paragraph>
    <Paragraph Type="Action"><Text>Rain on the glass. </Text><Text Style="Bold">Maya</Text><Text> works alone.</Text></Paragraph>
    <Paragraph Type="Action"><Text></Text></Paragraph>
    <Paragraph>
      <DualDialogue>
        <Paragraph Type="Character"><Text>MAYA</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text>You're late.</Text></Paragraph>
        <Paragraph Type="Character"><Text>BEN</Text></Paragraph>
        <Paragraph Type="Parenthetical"><Text>(smiling)</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text>On time.</Text></Paragraph>
      </DualDialogue>
    </Paragraph>
    <Paragraph Type="Lyrics"><Text>La la la.</Text></Paragraph>
    <Paragraph Type="Shot"><Text>CLOSE ON THE REEL</Text></Paragraph>
    <Paragraph Type="Transition"><Text>CUT TO:</Text></Paragraph>
    <Paragraph Number="2A" Type="Scene Heading"><Text>EXT. STREET - NIGHT</Text></Paragraph>
  </Content>
  <TitlePage>
    <Content>
      <Paragraph Alignment="Center"><Text>THE LAST REEL</Text></Paragraph>
      <Paragraph Alignment="Center"><Text></Text></Paragraph>
      <Paragraph Alignment="Center"><Text>Written by</Text></Paragraph>
      <Paragraph Alignment="Center"><Text>Ana Ruiz</Text></Paragraph>
      <Paragraph Alignment="Center"><Text>Based on a true story</Text></Paragraph>
      <Paragraph Alignment="Left"><Text>ana@example.com</Text></Paragraph>
      <Paragraph Alignment="Left"><Text>555 0100</Text></Paragraph>
    </Content>
  </TitlePage>
</FinalDraft>`

func TestParse(t *testing.T) {
	s, err := Parse([]byte(sample))
	if err != nil {
		t.Fatal(err)
	}
	wantElements := []screenplay.Element{
		{Type: screenplay.SceneHeading, Text: "INT. PROJECTION BOOTH - NIGHT", SceneNumber: "1"},
		{Type: screenplay.Action, Text: "Rain on the glass. Maya works alone."},
		{Type: screenplay.Character, Text: "MAYA"},
		{Type: screenplay.Dialogue, Text: "You're late."},
		{Type: screenplay.Character, Text: "BEN", Dual: true},
		{Type: screenplay.Parenthetical, Text: "(smiling)"},
		{Type: screenplay.Dialogue, Text: "On time."},
		{Type: screenplay.Action, Text: "La la la."},
		{Type: screenplay.Shot, Text: "CLOSE ON THE REEL"},
		{Type: screenplay.Transition, Text: "CUT TO:"},
		{Type: screenplay.SceneHeading, Text: "EXT. STREET - NIGHT", SceneNumber: "2A"},
	}
	if !reflect.DeepEqual(s.Elements, wantElements) {
		t.Errorf("elements:\n got %#v\nwant %#v", s.Elements, wantElements)
	}
	wantTitle := []screenplay.TitleField{
		{Key: "Title", Value: "THE LAST REEL"},
		{Key: "Credit", Value: "Written by"},
		{Key: "Author", Value: "Ana Ruiz"},
		{Key: "Notes", Value: "Based on a true story"},
		{Key: "Contact", Value: "ana@example.com\n555 0100"},
	}
	if !reflect.DeepEqual(s.TitlePage, wantTitle) {
		t.Errorf("title page:\n got %#v\nwant %#v", s.TitlePage, wantTitle)
	}
	if err := s.Validate(); err != nil {
		t.Errorf("imported screenplay is invalid: %v", err)
	}
}

func TestParseSkipsByteOrderMark(t *testing.T) {
	s, err := Parse([]byte("\uFEFF" + sample))
	if err != nil || len(s.Elements) == 0 {
		t.Errorf("got %d elements, error %v", len(s.Elements), err)
	}
}

func TestRoundTrip(t *testing.T) {
	original := screenplay.Screenplay{
		TitlePage: []screenplay.TitleField{
			{Key: "Title", Value: "THE LAST REEL"},
			{Key: "Credit", Value: "Written by"},
			{Key: "Author", Value: "Ana Ruiz"},
			{Key: "Notes", Value: "Draft notes\nsecond line"},
			{Key: "Contact", Value: "ana@example.com"},
		},
		Elements: []screenplay.Element{
			{Type: screenplay.SceneHeading, Text: "INT. BOOTH - NIGHT", SceneNumber: "12A"},
			{Type: screenplay.Action, Text: "Two lines,\nkept apart. Symbols: <&> \"quoted\" 'single'"},
			{Type: screenplay.Character, Text: "MAYA (V.O.)"},
			{Type: screenplay.Dialogue, Text: "Late."},
			{Type: screenplay.Character, Text: "BEN", Dual: true},
			{Type: screenplay.Dialogue, Text: "On time."},
			{Type: screenplay.Shot, Text: "ANGLE ON MAYA"},
			{Type: screenplay.Transition, Text: "CUT TO:"},
		},
	}
	text, err := Format(original)
	if err != nil {
		t.Fatal(err)
	}
	back, err := Parse([]byte(text))
	if err != nil {
		t.Fatalf("parsing our own output: %v\n%s", err, text)
	}
	if !reflect.DeepEqual(back, original) {
		t.Errorf("round trip changed the screenplay:\n got %#v\nwant %#v\n%s", back, original, text)
	}
}

func TestFormatPairsDualDialogueLikeTheLayout(t *testing.T) {
	cue := func(name string, dual bool) screenplay.Element {
		return screenplay.Element{Type: screenplay.Character, Text: name, Dual: dual}
	}
	line := screenplay.Element{Type: screenplay.Dialogue, Text: "Hi."}
	action := screenplay.Element{Type: screenplay.Action, Text: "Beat."}
	tests := []struct {
		name     string
		elements []screenplay.Element
		blocks   int
	}{
		{"pairs with the speech before", []screenplay.Element{cue("A", false), line, cue("B", true), line}, 1},
		{"no speech before", []screenplay.Element{action, cue("B", true), line}, 0},
		{"action in between", []screenplay.Element{cue("A", false), line, action, cue("B", true), line}, 0},
		{"speech before already paired", []screenplay.Element{cue("A", false), line, cue("B", true), line, cue("C", true), line}, 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			text, err := Format(screenplay.Screenplay{Elements: tt.elements})
			if err != nil {
				t.Fatal(err)
			}
			if got := strings.Count(text, "<DualDialogue>"); got != tt.blocks {
				t.Errorf("got %d dual-dialogue blocks, want %d\n%s", got, tt.blocks, text)
			}
			// Nothing is lost either way.
			back, err := Parse([]byte(text))
			if err != nil {
				t.Fatal(err)
			}
			if len(back.Elements) != len(tt.elements) {
				t.Errorf("got %d elements back, want %d", len(back.Elements), len(tt.elements))
			}
		})
	}
}

func TestParseRejectsOtherInput(t *testing.T) {
	for name, input := range map[string]string{
		"empty":          "",
		"fountain":       "INT. BOOTH - NIGHT\n\nMaya works.",
		"other xml":      `<?xml version="1.0"?><html><body/></html>`,
		"broken xml":     `<FinalDraft><Content><Paragraph>`,
		"binary":         "\x00\x01\x02",
		"other encoding": `<?xml version="1.0" encoding="ISO-8859-1"?><FinalDraft><Content/></FinalDraft>`,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := Parse([]byte(input)); !errors.Is(err, ErrNotFDX) {
				t.Errorf("got %v, want ErrNotFDX", err)
			}
		})
	}
}

func TestParseDoesNotExpandEntities(t *testing.T) {
	// Neither a file on disk nor an entity bomb gets into the screenplay.
	for name, input := range map[string]string{
		"external": `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>
<FinalDraft><Content><Paragraph Type="Action"><Text>&e;</Text></Paragraph></Content></FinalDraft>`,
		"bomb": `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>
<FinalDraft><Content><Paragraph Type="Action"><Text>&b;</Text></Paragraph></Content></FinalDraft>`,
	} {
		t.Run(name, func(t *testing.T) {
			s, err := Parse([]byte(input))
			if err == nil && len(s.Elements) > 0 && (strings.Contains(s.Elements[0].Text, "root") || strings.Contains(s.Elements[0].Text, "aaaa")) {
				t.Errorf("entity was expanded: %q", s.Elements[0].Text)
			}
		})
	}
}
