import { formatEighths, pagesLabel } from "../production/breakdown";
import type { CallSheet } from "../production/callsheet";
import { num, pdfString, writePdf } from "./pdf";

/**
 * Writes a call sheet as a PDF: US Letter, in Helvetica, which like
 * Courier is built into every PDF reader. Text is measured with the
 * fonts' standard widths so it can be wrapped and kept inside its column.
 */
export function callSheetPdf(sheet: CallSheet, dateLabel: string): string {
  const doc = new Layout();
  const { details, contacts } = sheet;

  // Heading: the production, the day and the date.
  doc.text(margin, doc.y, sheet.title, "bold", 18);
  doc.textRight(pageWidth - margin, doc.y, "CALL SHEET", "bold", 12);
  doc.y -= 18;
  doc.text(margin, doc.y, [`Day ${sheet.dayNumber} of ${sheet.dayCount}`, dateLabel].filter(Boolean).join(" · "), "regular", 11);
  if (contacts.company) doc.textRight(pageWidth - margin, doc.y, contacts.company, "regular", 10);
  doc.y -= 14;
  doc.rule();

  // The times everyone looks for first.
  const boxes: [string, string][] = [["Crew call", details.crewCall], ["Shooting call", details.shootingCall], ["Est. wrap", details.wrap], ["Weather", details.weather]];
  const boxWidth = contentWidth / boxes.length;
  boxes.forEach(([label, value], i) => {
    const x = margin + i * boxWidth;
    const size = i === 0 ? 18 : 13;
    doc.text(x, doc.y - 10, label.toUpperCase(), "bold", 7);
    if (textWidth(value || "—", "bold", size) <= boxWidth - 8) {
      doc.text(x, doc.y - 28, value || "—", "bold", size);
    } else {
      // Longer notes, such as the weather, go in smaller type over two lines.
      const lines = wrap(value, "regular", 9, boxWidth - 8);
      lines.slice(0, 2).forEach((line, n) => doc.text(x, doc.y - 22 - n * 11, n === 1 && lines.length > 2 ? fit(`${line} ${lines.slice(2).join(" ")}`, "regular", 9, boxWidth - 8) : line, "regular", 9));
    }
  });
  doc.y -= 38;
  doc.rule();

  // Contacts.
  const people: [string, string][] = [["Director", contacts.director], ["Producer", contacts.producer], ["1st AD", contacts.firstAd], ["Production office", contacts.office]];
  const filled = people.filter(([, v]) => v.trim() !== "");
  if (filled.length > 0) {
    const width = contentWidth / filled.length;
    filled.forEach(([label, value], i) => {
      doc.text(margin + i * width, doc.y - 10, label.toUpperCase(), "bold", 7);
      doc.text(margin + i * width, doc.y - 22, fit(value, "regular", 9.5, width - 8), "regular", 9.5);
    });
    doc.y -= 30;
    doc.rule();
  }

  // Where.
  doc.section("Locations");
  for (const l of sheet.locations) doc.pair(l.name, l.address || "Address to come");
  if (details.hospital.trim()) doc.pair("Nearest hospital", details.hospital);

  // What's shot, in order.
  doc.section(`Scenes · ${pagesLabel(sheet.eighths)}`);
  doc.table(
    [{ label: "Sc", width: 40 }, { label: "Set", width: 250 }, { label: "D/N", width: 80 }, { label: "Pages", width: 50 }, { label: "Cast", width: contentWidth - 420 }],
    sheet.scenes.map((s) => [
      s.number,
      s.heading,
      s.time || "—",
      formatEighths(s.eighths),
      s.cast.map((c) => sheet.cast.find((m) => m.character === c)?.number).filter((n) => n !== undefined).sort((a, b) => a! - b!).join(", "),
    ]),
  );

  // Who's called, and when.
  doc.section("Cast");
  doc.table(
    [{ label: "#", width: 24 }, { label: "Character", width: 120 }, { label: "Cast", width: 130 }, { label: "Pick-up", width: 60 }, { label: "Makeup", width: 60 }, { label: "On set", width: 60 }, { label: "Scenes", width: contentWidth - 454 }],
    sheet.cast.map((c) => [String(c.number ?? ""), c.character, c.actor || "—", c.calls.pickup, c.calls.makeup, c.calls.set, c.scenes.join(", ")]),
  );

  if (details.notes.trim()) {
    doc.section("Notes");
    for (const para of details.notes.split("\n")) doc.paragraph(margin, para, "regular", 10, contentWidth);
  }

  return writePdf(doc.pages(), `${sheet.title}: call sheet, day ${sheet.dayNumber}`, { F1: "Helvetica", F2: "Helvetica-Bold" });
}

// --- Layout --------------------------------------------------------------

const pageWidth = 612;
const pageHeight = 792;
const margin = 48;
const contentWidth = pageWidth - margin * 2;

type Face = "regular" | "bold";

class Layout {
  private done: string[] = [];
  private ops: string[] = [];
  y = pageHeight - margin - 14;

  text(x: number, y: number, s: string, face: Face, size: number): void {
    if (s === "") return;
    this.ops.push(`BT /${face === "bold" ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(y)} Td (${pdfString(s)}) Tj ET`);
  }

  textRight(right: number, y: number, s: string, face: Face, size: number): void {
    this.text(right - textWidth(s, face, size), y, s, face, size);
  }

  /** A thin line across the page, with a little room after it. */
  rule(): void {
    this.ops.push(`0.75 G 0.5 w ${margin} ${num(this.y)} m ${pageWidth - margin} ${num(this.y)} l S 0 G`);
    this.y -= 14;
  }

  /** Starts a new page when fewer than height points are left. */
  ensure(height: number): void {
    if (this.y - height >= margin) return;
    this.done.push(this.ops.join("\n"));
    this.ops = [];
    this.y = pageHeight - margin - 10;
  }

  section(title: string): void {
    this.ensure(50);
    this.y -= 6;
    this.text(margin, this.y, title.toUpperCase(), "bold", 9);
    this.y -= 16;
  }

  /** A bold label and its text side by side, each wrapped in its own column. */
  pair(label: string, value: string): void {
    const left = wrap(label, "bold", 10, 170);
    const right = wrap(value, "regular", 10, contentWidth - 180);
    const lines = Math.max(left.length, right.length);
    this.ensure(lines * 14);
    left.forEach((line, n) => this.text(margin, this.y - n * 14, line, "bold", 10));
    right.forEach((line, n) => this.text(margin + 180, this.y - n * 14, line, "regular", 10));
    this.y -= lines * 14 + 4;
  }

  /** Wrapped text from x, moving down a line at a time. */
  paragraph(x: number, s: string, face: Face, size: number, width: number): void {
    for (const line of wrap(s, face, size, width)) {
      this.ensure(size + 4);
      this.text(x, this.y, line, face, size);
      this.y -= size + 4;
    }
  }

  table(columns: { label: string; width: number }[], rows: string[][]): void {
    const header = () => {
      this.ops.push(`0.93 g ${margin} ${num(this.y - 5)} ${contentWidth} 16 re f 0 g`);
      let x = margin;
      for (const c of columns) {
        this.text(x + 4, this.y, c.label.toUpperCase(), "bold", 7.5);
        x += c.width;
      }
      this.y -= 18;
    };
    this.ensure(40);
    header();
    if (rows.length === 0) {
      this.text(margin + 4, this.y, "None", "regular", 9.5);
      this.y -= 14;
    }
    for (const row of rows) {
      const cells = row.map((cell, i) => wrap(cell, "regular", 9.5, columns[i]!.width - 8));
      const height = Math.max(...cells.map((c) => c.length)) * 12;
      if (this.y - height < margin) {
        this.ensure(height + 40);
        header();
      }
      let x = margin;
      cells.forEach((lines, i) => {
        lines.forEach((line, n) => this.text(x + 4, this.y - n * 12, line, "regular", 9.5));
        x += columns[i]!.width;
      });
      this.y -= height + 2;
      this.ops.push(`0.85 G 0.4 w ${margin} ${num(this.y + 8)} m ${pageWidth - margin} ${num(this.y + 8)} l S 0 G`);
    }
    this.y -= 6;
  }

  pages(): string[] {
    return [...this.done, this.ops.join("\n")];
  }
}

// --- Measuring -----------------------------------------------------------

// Advance widths, in thousandths of the font size, of printable ASCII
// (space to tilde) in the standard Helvetica and Helvetica-Bold metrics.
// Other characters are taken as 556, the width of most letters and digits.
const regularWidths = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const boldWidths = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

// The punctuation outside ASCII that call sheets commonly hold.
const otherWidths: Record<string, [number, number]> = {
  "…": [1000, 1000], "—": [1000, 1000], "–": [556, 556], "·": [278, 278], "•": [350, 350],
  "‘": [222, 278], "’": [222, 278], "“": [333, 500], "”": [333, 500],
};

export function textWidth(s: string, face: Face, size: number): number {
  const widths = face === "bold" ? boldWidths : regularWidths;
  let total = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    total += code >= 32 && code <= 126 ? widths[code - 32]! : otherWidths[ch]?.[face === "bold" ? 1 : 0] ?? 556;
  }
  return (total * size) / 1000;
}

/** Breaks text into lines no wider than width, at spaces where it can. */
export function wrap(s: string, face: Face, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (textWidth(candidate, face, size) <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    // A word too long for the column is split wherever it must be.
    let rest = word;
    while (textWidth(rest, face, size) > width) {
      let n = rest.length - 1;
      while (n > 1 && textWidth(rest.slice(0, n), face, size) > width) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

/** Shortens text with an ellipsis to fit width. */
function fit(s: string, face: Face, size: number, width: number): string {
  if (textWidth(s, face, size) <= width) return s;
  let n = s.length;
  while (n > 0 && textWidth(`${s.slice(0, n)}…`, face, size) > width) n--;
  return `${s.slice(0, n)}…`;
}
