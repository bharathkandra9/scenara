package screenplay

import (
	"cmp"
	"regexp"
	"slices"
	"strings"
)

// CharacterStats is how much one character speaks.
type CharacterStats struct {
	Name     string `json:"name"`
	Speeches int    `json:"speeches"`
	Words    int    `json:"words"`
}

// Statistics summarises a screenplay.
type Statistics struct {
	Pages          int              `json:"pages"`
	Scenes         int              `json:"scenes"`
	Words          int              `json:"words"`
	InteriorScenes int              `json:"interiorScenes"`
	ExteriorScenes int              `json:"exteriorScenes"`
	Characters     []CharacterStats `json:"characters"`
	Locations      []string         `json:"locations"`
}

// EstimatedMinutes is the running time by the one-page-per-minute rule of thumb.
func (s Statistics) EstimatedMinutes() int { return s.Pages }

var (
	word = regexp.MustCompile(`[\p{L}\p{N}_']+`)
	// INT./EXT. and I/E count as both interior and exterior.
	interior      = regexp.MustCompile(`(?i)^\s*(INT|I/E)\b`)
	exterior      = regexp.MustCompile(`(?i)^\s*(EXT|EST|INT\.?/EXT|I/E)\b`)
	settingPrefix = regexp.MustCompile(`(?i)^\s*(INT\.?/EXT|I/E|INT|EXT|EST)[.\s]+`)
	timeOfDay     = regexp.MustCompile(`\s+[-\x{2013}\x{2014}]\s+.*$`)
)

// location returns the location from a heading: "INT. KITCHEN - NIGHT" gives "KITCHEN".
func location(heading string) string {
	withoutPrefix := settingPrefix.ReplaceAllLiteralString(heading, "")
	return strings.ToUpper(strings.TrimSpace(timeOfDay.ReplaceAllLiteralString(withoutPrefix, "")))
}

// Statistics computes statistics for a screenplay.
func (r *Rules) Statistics(s Screenplay) Statistics {
	stats := Statistics{Pages: len(r.Paginate(s).Pages)}
	speeches := make(map[string]int)
	spokenWords := make(map[string]int)
	seenLocation := make(map[string]bool)
	speaker := ""

	for _, e := range s.Elements {
		count := len(word.FindAllStringIndex(e.Text, -1))
		stats.Words += count
		switch e.Type {
		case SceneHeading:
			stats.Scenes++
			if interior.MatchString(e.Text) {
				stats.InteriorScenes++
			}
			if exterior.MatchString(e.Text) {
				stats.ExteriorScenes++
			}
			if loc := location(e.Text); loc != "" && !seenLocation[loc] {
				seenLocation[loc] = true
				stats.Locations = append(stats.Locations, loc)
			}
			speaker = ""
		case Character:
			speaker = CharacterName(e.Text)
			if speaker != "" {
				speeches[speaker]++
			}
		case Dialogue:
			if speaker != "" {
				spokenWords[speaker] += count
			}
		case Parenthetical:
			// Part of the current speech; the speaker continues.
		default:
			speaker = ""
		}
	}

	for name, n := range speeches {
		stats.Characters = append(stats.Characters, CharacterStats{Name: name, Speeches: n, Words: spokenWords[name]})
	}
	slices.SortFunc(stats.Characters, func(a, b CharacterStats) int {
		return cmp.Or(cmp.Compare(b.Speeches, a.Speeches), cmp.Compare(a.Name, b.Name))
	})
	return stats
}
