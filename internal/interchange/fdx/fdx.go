// Package fdx reads and writes Final Draft's file format (.fdx), an XML
// document of typed paragraphs.
//
// Supported on import: scene headings (with their scene numbers), action,
// character cues, parentheticals, dialogue, transitions, shots, dual
// dialogue and the title page. Paragraph types SCENARA has no element for
// (General, Lyrics, Cast List, act breaks) become action. Text styles such as
// bold are dropped, keeping the words. Empty paragraphs are skipped.
//
// The title page in Final Draft is free text with no field names, so on
// import the first line becomes the Title, a "Written by" line becomes the
// Credit with the line after it as the Author, centered lines after that
// become Notes, and lines that are not centered become the Contact.
package fdx

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/bharathkandra9/scenara/internal/screenplay"
)

// ErrNotFDX is returned when the input is not a Final Draft document.
var ErrNotFDX = errors.New("fdx: not a Final Draft document")

// The XML shapes, shared by reading and writing.
type document struct {
	XMLName      xml.Name   `xml:"FinalDraft"`
	DocumentType string     `xml:"DocumentType,attr,omitempty"`
	Template     string     `xml:"Template,attr,omitempty"`
	Version      string     `xml:"Version,attr,omitempty"`
	Content      content    `xml:"Content"`
	TitlePage    *titlePage `xml:"TitlePage,omitempty"`
}

type titlePage struct {
	Content content `xml:"Content"`
}

type content struct {
	Paragraphs []paragraph `xml:"Paragraph"`
}

type paragraph struct {
	Type      string   `xml:"Type,attr,omitempty"`
	Number    string   `xml:"Number,attr,omitempty"`
	Alignment string   `xml:"Alignment,attr,omitempty"`
	Texts     []text   `xml:"Text"`
	Dual      *content `xml:"DualDialogue,omitempty"`
}

type text struct {
	Value string `xml:",chardata"`
}

// Final Draft's names for SCENARA's element types.
var typeNames = map[screenplay.ElementType]string{
	screenplay.SceneHeading:  "Scene Heading",
	screenplay.Action:        "Action",
	screenplay.Character:     "Character",
	screenplay.Parenthetical: "Parenthetical",
	screenplay.Dialogue:      "Dialogue",
	screenplay.Transition:    "Transition",
	screenplay.Shot:          "Shot",
}

var elementTypes = func() map[string]screenplay.ElementType {
	m := make(map[string]screenplay.ElementType, len(typeNames))
	for t, name := range typeNames {
		m[name] = t
	}
	return m
}()

// --- Reading --------------------------------------------------------------

// Parse reads a Final Draft document into a screenplay.
func Parse(data []byte) (screenplay.Screenplay, error) {
	data = bytes.TrimPrefix(data, []byte("\uFEFF"))
	var doc document
	// encoding/xml neither fetches external entities nor expands custom
	// ones, so a hostile document cannot reach files or blow up in size.
	if err := xml.Unmarshal(data, &doc); err != nil {
		return screenplay.Screenplay{}, fmt.Errorf("%w: %w", ErrNotFDX, err)
	}
	s := screenplay.Screenplay{Elements: readParagraphs(doc.Content.Paragraphs, false)}
	if doc.TitlePage != nil {
		s.TitlePage = readTitlePage(doc.TitlePage.Content.Paragraphs)
	}
	return s, nil
}

// readParagraphs turns paragraphs into elements. Inside a dual-dialogue
// block every cue after the first is marked dual.
func readParagraphs(paragraphs []paragraph, dual bool) []screenplay.Element {
	var elements []screenplay.Element
	cues := 0
	for _, p := range paragraphs {
		if p.Dual != nil {
			elements = append(elements, readParagraphs(p.Dual.Paragraphs, true)...)
			continue
		}
		value := p.text()
		if strings.TrimSpace(value) == "" {
			continue
		}
		t, ok := elementTypes[p.Type]
		if !ok {
			t = screenplay.Action
		}
		e := screenplay.Element{Type: t, Text: value}
		switch t {
		case screenplay.SceneHeading:
			e.SceneNumber = strings.TrimSpace(p.Number)
		case screenplay.Character:
			cues++
			e.Dual = dual && cues > 1
		}
		elements = append(elements, e)
	}
	return elements
}

func (p paragraph) text() string {
	var b strings.Builder
	for _, t := range p.Texts {
		b.WriteString(t.Value)
	}
	return strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(b.String())
}

var creditLine = regexp.MustCompile(`(?i)^(written|screenplay|story|teleplay)?\s*by$`)

func readTitlePage(paragraphs []paragraph) []screenplay.TitleField {
	var title, credit, author string
	var notes, contact []string
	for _, p := range paragraphs {
		value := strings.TrimSpace(p.text())
		switch {
		case value == "":
		case title == "":
			title = value
		case credit == "" && creditLine.MatchString(value):
			credit = value
		case credit != "" && author == "":
			author = value
		case strings.EqualFold(p.Alignment, "Center"):
			notes = append(notes, value)
		default:
			contact = append(contact, value)
		}
	}
	var fields []screenplay.TitleField
	add := func(key, value string) {
		if value != "" {
			fields = append(fields, screenplay.TitleField{Key: key, Value: value})
		}
	}
	add("Title", title)
	add("Credit", credit)
	add("Author", author)
	add("Notes", strings.Join(notes, "\n"))
	add("Contact", strings.Join(contact, "\n"))
	return fields
}

// --- Writing --------------------------------------------------------------

// Format writes a screenplay as a Final Draft document.
func Format(s screenplay.Screenplay) (string, error) {
	doc := document{
		DocumentType: "Script", Template: "No", Version: "5",
		Content: content{Paragraphs: writeElements(s.Elements)},
	}
	if len(s.TitlePage) > 0 {
		doc.TitlePage = &titlePage{Content: content{Paragraphs: writeTitlePage(s.TitlePage)}}
	}
	var b bytes.Buffer
	b.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="no" ?>` + "\n")
	enc := xml.NewEncoder(&b)
	enc.Indent("", "  ")
	if err := enc.Encode(doc); err != nil {
		return "", fmt.Errorf("fdx: encoding the document: %w", err)
	}
	b.WriteString("\n")
	return b.String(), nil
}

func writeElement(e screenplay.Element) paragraph {
	p := paragraph{Type: typeNames[e.Type], Texts: []text{{Value: e.Text}}}
	if e.Type == screenplay.SceneHeading {
		p.Number = e.SceneNumber
	}
	return p
}

// writeElements writes elements as paragraphs, putting a dual speech and the
// speech just before it into one DualDialogue block, as Final Draft does.
// The pairing follows the layout engine: the speech before must start with a
// cue, come straight before, and not already be paired.
func writeElements(elements []screenplay.Element) []paragraph {
	var out []paragraph
	previous := -1 // where the speech straight before starts in out, or -1
	for i := 0; i < len(elements); {
		e := elements[i]
		if e.Type != screenplay.Character {
			out = append(out, writeElement(e))
			previous = -1
			i++
			continue
		}
		end := i + 1
		for end < len(elements) && (elements[end].Type == screenplay.Parenthetical || elements[end].Type == screenplay.Dialogue) {
			end++
		}
		var speech []paragraph
		for _, el := range elements[i:end] {
			speech = append(speech, writeElement(el))
		}
		if e.Dual && previous >= 0 {
			pair := append(append([]paragraph(nil), out[previous:]...), speech...)
			out = append(out[:previous], paragraph{Dual: &content{Paragraphs: pair}})
			previous = -1
		} else {
			previous = len(out)
			out = append(out, speech...)
		}
		i = end
	}
	return out
}

// writeTitlePage lays the fields out as Final Draft's title page does: the
// title, credit, author, source and notes centered, then the rest (contact,
// draft date) on the left.
func writeTitlePage(fields []screenplay.TitleField) []paragraph {
	centered := map[string]bool{"title": true, "credit": true, "author": true, "authors": true, "source": true, "notes": true}
	var top, bottom []paragraph
	for _, f := range fields {
		for line := range strings.SplitSeq(f.Value, "\n") {
			p := paragraph{Texts: []text{{Value: line}}}
			if centered[strings.ToLower(f.Key)] {
				p.Alignment = "Center"
				top = append(top, p)
			} else {
				p.Alignment = "Left"
				bottom = append(bottom, p)
			}
		}
		if centered[strings.ToLower(f.Key)] {
			top = append(top, paragraph{Alignment: "Center"})
		}
	}
	if len(bottom) > 0 {
		top = append(top, paragraph{}, paragraph{})
	}
	return append(top, bottom...)
}
