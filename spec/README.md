# SCENARA specifications

Versioned, declarative specifications shared by the Go domain engine and the
TypeScript editor. Neither implementation may restate these rules in code.

## Screenplay format (`screenplay-format.v<N>.json`)

Measurements are in character cells (10 per inch) and lines (6 per inch).

| Field | Meaning |
|---|---|
| `page.width` | Characters between the left and right text margins. |
| `page.linesPerPage` | Body lines per page. |
| `page.dualColumnOffset` | Column where the right-hand dual-dialogue column starts. |
| `elements.<type>.indent` / `width` | Element column position and width. |
| `elements.<type>.spaceBefore` | Blank lines above the element. Dropped at the top of a page. |
| `elements.<type>.uppercase` | Render the text in capitals. |
| `elements.<type>.align` | `left` or `right` within the column. |
| `elements.<type>.split` | `never`, `lines` (may break between lines) or `speech` (part of a dialogue block). |
| `elements.<type>.keepWithNext` | Never leave the element last on a page. |
| `elements.<type>.onEnter` / `onTab` | Editor flow: the type created by Enter, and the type Tab cycles to. |
| `dualDialogue.<type>` | Column styles for side-by-side dialogue, relative to the column. |
| `pagination.minLinesPerSide` | Fewest lines left on either side of a split. |
| `pagination.keepWithNextLines` | Lines of the following element a `keepWithNext` element needs beneath it. |
| `pagination.moreMarker` / `continuedSuffix` | Markers added when dialogue breaks across pages. |
| `pagination.noSpeechBreakAfter` | Element types a page may not end on inside a speech. |

### Algorithms both implementations must follow

**Width** is counted in Unicode code points, not bytes or UTF-16 units.

**Display text.** Trim surrounding whitespace. A parenthetical gets `(` and `)`
added if missing. Uppercase elements are upper-cased.

**Wrapping.** Split the text on `\n` into paragraphs. In each paragraph, words
are separated by runs of whitespace. Fill lines greedily, joining words with
one space. A word longer than the width is cut into width-sized pieces. An
empty paragraph produces one empty line.

**Pagination.** See `internal/screenplay/paginate.go`. Its golden files in
`internal/screenplay/testdata/` are the conformance fixtures the editor's
implementation must also reproduce.

### Versioning

Never change a published version in a way that alters layout. Add
`screenplay-format.v<N+1>.json` instead. Documents record the version they
were laid out with.
