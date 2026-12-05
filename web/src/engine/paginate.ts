import type { ColumnStyle, Rules } from "./rules";
import { displayText, wrap } from "./text";
import { isSpeech, type Element, type ElementType, type Page, type Placed, type Row } from "./types";
import { toUpper, width } from "./unicode";

// Port of internal/screenplay/paginate.go. The two must produce identical
// pages: paginate.test.ts checks this one against spec/conformance, the
// fixtures the Go engine is tested against. Keep the structure parallel to
// the Go source so a change to one is easy to mirror in the other.

type UnitKind = "fixed" | "lead" | "lines" | "speech";

interface Unit {
  kind: UnitKind;
  rows: Row[];
  spaceBefore: number;
  /** The speaker's cue, for (MORE) and (CONT'D). */
  cue: Placed | undefined;
}

interface Indexed {
  index: number;
  element: Element;
}

const splittable = (u: Unit) => u.kind === "lines" || u.kind === "speech";

/** Lays elements out into pages, following the same conventions as the Go engine. */
export function paginate(rules: Rules, elements: readonly Element[]): Page[] {
  return fillPages(rules, buildUnits(rules, elements));
}

// --- Building units ---------------------------------------------------------

function place(rules: Rules, index: number, e: Element, style: ColumnStyle, offset: number): Row[] {
  return wrap(displayText(rules, e), style.width).map((line) => {
    let column = offset + style.indent;
    if (style.align === "right") column += style.width - width(line);
    return [{ column, text: line, type: e.type, elementIndex: index }];
  });
}

function speechGroups(elements: readonly Element[]): Indexed[][] {
  const groups: Indexed[][] = [];
  let inSpeech = false;
  elements.forEach((element, index) => {
    const item = { index, element };
    if (isSpeech(element.type) && element.type !== "character" && inSpeech) {
      groups[groups.length - 1]!.push(item);
    } else {
      groups.push([item]);
      inSpeech = isSpeech(element.type);
    }
  });
  return groups;
}

function speechUnit(rules: Rules, group: Indexed[]): Unit {
  const rows = group.flatMap((item) => place(rules, item.index, item.element, rules.elements[item.element.type], 0));
  const first = group[0]!.element;
  return {
    kind: "speech",
    rows,
    spaceBefore: rules.elements[first.type].spaceBefore,
    cue: first.type === "character" ? { ...rows[0]![0]! } : undefined,
  };
}

function dualUnit(rules: Rules, left: Indexed[], right: Indexed[]): Unit {
  const columns = [left, right].map((group, side) =>
    group.flatMap((item) => {
      const style = rules.dualDialogue[item.element.type as keyof Rules["dualDialogue"]];
      return place(rules, item.index, item.element, style, side * rules.page.dualColumnOffset);
    }),
  );
  const height = Math.max(columns[0]!.length, columns[1]!.length);
  const rows: Row[] = [];
  for (let i = 0; i < height; i++) {
    const row: Row = [];
    for (const column of columns) {
      if (i < column.length) row.push(...column[i]!);
    }
    rows.push(row);
  }
  return { kind: "fixed", rows, spaceBefore: rules.elements.character.spaceBefore, cue: undefined };
}

function buildUnits(rules: Rules, elements: readonly Element[]): Unit[] {
  const units: Unit[] = [];
  let previousSpeech: Indexed[] | undefined; // the last speech, if it could pair as dual dialogue
  for (const group of speechGroups(elements)) {
    const first = group[0]!.element;
    if (isSpeech(first.type)) {
      if (first.dual && previousSpeech !== undefined) {
        units[units.length - 1] = dualUnit(rules, previousSpeech, group);
        previousSpeech = undefined;
        continue;
      }
      units.push(speechUnit(rules, group));
      previousSpeech = first.type === "character" ? group : undefined;
      continue;
    }
    previousSpeech = undefined;
    const elementRules = rules.elements[first.type];
    let kind: UnitKind = "fixed";
    if (elementRules.split === "lines") kind = "lines";
    else if (elementRules.keepWithNext) kind = "lead";
    units.push({
      kind,
      rows: place(rules, group[0]!.index, first, elementRules, 0),
      spaceBefore: elementRules.spaceBefore,
      cue: undefined,
    });
  }
  return units;
}

// --- Filling pages ----------------------------------------------------------

function rowType(row: Row): ElementType | "" {
  return row[0]?.type ?? "";
}

/** Whether rows[:k] may end a page and rows[k:] start the next. */
function validBreak(rules: Rules, u: Unit, k: number): boolean {
  const minimum = rules.pagination.minLinesPerSide;
  if (k < 1 || k >= u.rows.length || u.rows.length - k < minimum) return false;
  if (u.kind === "lines") return k >= minimum;
  let linesBefore = k;
  if (u.cue !== undefined) linesBefore--; // the cue alone doesn't count as dialogue
  const before = rowType(u.rows[k - 1]!);
  return linesBefore >= minimum && !(before !== "" && rules.pagination.noSpeechBreakAfter.includes(before));
}

/** The rows a split at k uses on the current page, including (MORE). */
function headHeight(u: Unit, k: number): number {
  return u.kind === "speech" && u.cue !== undefined ? k + 1 : k;
}

function bestBreak(rules: Rules, u: Unit, available: number): number | undefined {
  for (let k = u.rows.length - 1; k > 0; k--) {
    if (headHeight(u, k) <= available && validBreak(rules, u, k)) return k;
  }
  return undefined;
}

function split(rules: Rules, u: Unit, k: number): [Row[], Unit] {
  const head = u.rows.slice(0, k);
  const tail = u.rows.slice(k);
  if (u.kind === "speech" && u.cue !== undefined) {
    const cue = u.cue;
    head.push([{
      column: rules.elements.character.indent, text: rules.pagination.moreMarker,
      type: cue.type, elementIndex: cue.elementIndex, synthetic: true,
    }]);
    let label = cue.text;
    if (!toUpper(label).includes(toUpper(rules.pagination.continuedSuffix))) {
      label += " " + rules.pagination.continuedSuffix;
    }
    tail.unshift([{ column: cue.column, text: label, type: cue.type, elementIndex: cue.elementIndex, synthetic: true }]);
  }
  return [head, { kind: u.kind, rows: tail, spaceBefore: 0, cue: u.cue }];
}

/** How many rows a lead unit needs beneath it on the same page. */
function keepWithLines(rules: Rules, next: Unit): number {
  let rows = next.rows.length;
  if (splittable(next)) {
    let needed = rules.pagination.keepWithNextLines;
    if (next.cue !== undefined) needed++;
    rows = Math.min(rows, needed);
  }
  return next.spaceBefore + rows;
}

function fillPages(rules: Rules, units: Unit[]): Page[] {
  const capacity = rules.page.linesPerPage;
  const pages: Page[] = [];
  let current: Row[] = [];
  const flush = () => {
    pages.push({ number: pages.length + 1, rows: current });
    current = [];
  };
  const placeRows = (spacing: number, rows: Row[]) => {
    for (let i = 0; i < spacing; i++) current.push([]);
    current.push(...rows);
  };

  const queue = [...units];
  while (queue.length > 0) {
    const u = queue.shift()!;
    const spacing = current.length > 0 ? u.spaceBefore : 0;
    const remaining = capacity - current.length;
    const need = spacing + u.rows.length;
    const keepWith = u.kind === "lead" && queue.length > 0 ? keepWithLines(rules, queue[0]!) : 0;

    if (need + keepWith <= remaining || (current.length === 0 && need <= remaining)) {
      placeRows(spacing, u.rows);
      continue;
    }
    if (current.length > 0 && need <= remaining) {
      // It fits, but would strand a scene heading at the foot of the page.
      flush();
      queue.unshift(u);
      continue;
    }

    let k = splittable(u) ? bestBreak(rules, u, remaining - spacing) : undefined;
    if (k === undefined && current.length === 0) {
      // Taller than a whole page with no legal break: split where it must.
      k = Math.max(1, u.cue !== undefined ? remaining - 1 : remaining);
    }
    if (k === undefined) {
      flush();
      queue.unshift(u);
      continue;
    }
    const [head, tail] = split(rules, u, k);
    placeRows(spacing, head);
    flush();
    queue.unshift(tail);
  }
  if (current.length > 0 || pages.length === 0) flush();
  return pages;
}

/** Renders a page as text, the format of the .pages.golden fixtures. */
export function pagePlainText(page: Page): string {
  return page.rows
    .map((row) => {
      let line = "";
      let length = 0; // in code points, as columns are
      for (const placed of row) {
        if (length < placed.column) {
          line += " ".repeat(placed.column - length);
          length = placed.column;
        }
        line += placed.text;
        length += width(placed.text);
      }
      return line.replace(/ +$/, "") + "\n";
    })
    .join("");
}
