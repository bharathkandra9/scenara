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

**Whitespace** is Go's `unicode.IsSpace`: tab, line feed, vertical tab,
form feed, carriage return, space, U+0085, U+00A0, and Unicode categories
Zs, Zl and Zp. (U+FEFF is not whitespace. JavaScript's `trim()` differs on
both points, so the TypeScript engine has its own helpers in
`web/src/engine/unicode.ts`.)

**Upper case** maps one code point at a time (simple case mapping). A
character whose full mapping is several characters, such as `ß`, is kept.

**Display text.** Trim surrounding whitespace. A parenthetical gets `(` and `)`
added if missing. Uppercase elements are upper-cased.

**Wrapping.** Split the text on `\n` into paragraphs. In each paragraph, words
are separated by runs of whitespace. Fill lines greedily, joining words with
one space. A word longer than the width is cut into width-sized pieces. An
empty paragraph produces one empty line.

**Pagination.** The reference is `internal/screenplay/paginate.go`;
`web/src/engine/paginate.ts` mirrors it.

### Conformance fixtures

`conformance/v1/` holds what every engine must reproduce exactly:

| File | What it is |
|---|---|
| `<name>.fountain` | Hand-written source scripts, each aimed at particular rules. |
| `<name>.screenplay.json` | The parsed screenplay: the engines' input. |
| `<name>.pages.json` | The expected pages, row by row. |
| `<name>.pages.golden` | The same pages as plain text, for reading in reviews. |
| `generated.corpus.json` | Screenplays generated from fixed seeds, with their pages, covering combinations the hand-written scripts miss. |

The Go tests write these files (`go test ./internal/screenplay -update`) and
both test suites check against them. Regenerate only for an intended layout
change, and review the diff.

### Versioning

Never change a published version in a way that alters layout. Add
`screenplay-format.v<N+1>.json` instead. Documents record the version they
were laid out with.
