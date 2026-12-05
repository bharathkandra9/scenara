package screenplay_test

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bharathkandra9/scenara/internal/screenplay"
)

// corpusSize is how many generated screenplays the corpus holds. Enough to
// reach every pagination rule, small enough to review the file size.
const corpusSize = 25

// corpusEntry is one generated screenplay and its pages.
type corpusEntry struct {
	Seed       uint64                `json:"seed"`
	Screenplay screenplay.Screenplay `json:"screenplay"`
	Pages      []screenplay.Page     `json:"pages"`
}

// TestGeneratedCorpus pins pagination over generated screenplays that
// cover combinations the hand-written fixtures miss: breaks next to cues
// and parentheticals, headings at the foot of a page, oversized paragraphs,
// dual dialogue near breaks, and non-ASCII text. The client engine is
// tested against the same file. Regenerate with -update.
func TestGeneratedCorpus(t *testing.T) {
	rules, err := screenplay.LoadRules(1)
	if err != nil {
		t.Fatal(err)
	}
	entries := make([]corpusEntry, corpusSize)
	for i := range entries {
		seed := uint64(i + 1)
		s := generateScreenplay(rand.New(rand.NewPCG(seed, 0x5ce4a7a)))
		if err := s.Validate(); err != nil {
			t.Fatalf("seed %d generated an invalid screenplay: %v", seed, err)
		}
		entries[i] = corpusEntry{Seed: seed, Screenplay: s, Pages: rules.Paginate(s).Pages}
	}
	// One entry per line keeps diffs readable when a rule changes.
	var b strings.Builder
	b.WriteString("[\n")
	for i, e := range entries {
		line, err := json.Marshal(e)
		if err != nil {
			t.Fatal(err)
		}
		b.Write(line)
		if i < len(entries)-1 {
			b.WriteByte(',')
		}
		b.WriteByte('\n')
	}
	b.WriteString("]\n")
	checkFixture(t, filepath.Join(conformanceDir, "generated.corpus.json"), b.String())
}

var (
	corpusWords = strings.Fields(`the a reel light dust booth projector silence door
		rain night corridor she he they waits listens turns runs whispers frame
		film burns white again never always maybe somewhere nobody everything
		café naïve déjà-vu Zoë 東京 привет`)
	corpusNames      = []string{"MAYA", "BEN", "NADIA", "KEEPER", "ZOË", "DR. OKAFOR"}
	corpusExtensions = []string{"", "", "", " (V.O.)", " (O.S.)", " (CONT'D)"}
	corpusSettings   = []string{"INT.", "EXT.", "INT./EXT.", "EST."}
)

func generateScreenplay(r *rand.Rand) screenplay.Screenplay {
	var elements []screenplay.Element
	add := func(t screenplay.ElementType, text string) {
		elements = append(elements, screenplay.Element{Type: t, Text: text})
	}
	for range 8 + r.IntN(30) {
		switch n := r.IntN(100); {
		case n < 12:
			add(screenplay.SceneHeading, fmt.Sprintf("%s %s - %s",
				pick(r, corpusSettings), strings.ToUpper(sentence(r, 1, 3)), pick(r, []string{"DAY", "NIGHT", "LATER"})))
		case n < 40:
			add(screenplay.Action, paragraph(r, 1, 14))
		case n < 82:
			speech(r, &elements)
		case n < 88:
			add(screenplay.Transition, pick(r, []string{"CUT TO:", "SMASH CUT TO:", "DISSOLVE TO:"}))
		case n < 92:
			add(screenplay.Shot, "ANGLE ON "+strings.ToUpper(sentence(r, 1, 3)))
		case n < 96:
			add(screenplay.Action, paragraph(r, 50, 90)) // longer than a page
		default:
			add(screenplay.Action, strings.Repeat("Z", 20+r.IntN(130))) // one word wider than the page
		}
	}
	return screenplay.Screenplay{Elements: elements}
}

func speech(r *rand.Rand, elements *[]screenplay.Element) {
	cue := screenplay.Element{Type: screenplay.Character, Text: pick(r, corpusNames) + pick(r, corpusExtensions)}
	// A dual cue only pairs with a speech directly before it.
	if n := len(*elements); n > 0 && (*elements)[n-1].Type.IsSpeech() && r.IntN(4) == 0 {
		cue.Dual = true
	}
	*elements = append(*elements, cue)
	long := r.IntN(12) == 0
	for part := range 1 + r.IntN(4) {
		if part > 0 || r.IntN(3) == 0 {
			*elements = append(*elements, screenplay.Element{Type: screenplay.Parenthetical, Text: sentence(r, 1, 6)})
		}
		lines := r.IntN(8)
		if long {
			lines = 40 + r.IntN(40)
		}
		*elements = append(*elements, screenplay.Element{Type: screenplay.Dialogue, Text: paragraph(r, 1, 1+lines)})
	}
}

func pick[T any](r *rand.Rand, items []T) T { return items[r.IntN(len(items))] }

func sentence(r *rand.Rand, minWords, maxWords int) string {
	words := make([]string, minWords+r.IntN(maxWords-minWords+1))
	for i := range words {
		words[i] = pick(r, corpusWords)
	}
	return strings.Join(words, " ")
}

// paragraph is roughly the given number of printed action lines, sometimes
// with an explicit line break.
func paragraph(r *rand.Rand, minLines, maxLines int) string {
	text := sentence(r, minLines*8, maxLines*8)
	if r.IntN(5) == 0 {
		text += "\n" + sentence(r, 2, 10)
	}
	return text
}
