import { describe, expect, it } from "vitest";
import type { Page } from "../engine";
import { screenplayPdf, unsupportedCharacters } from "./pdf";

const page = (number: number, rows: Page["rows"]): Page => ({ number, rows });
const run = (column: number, text: string) => ({ column, text, type: "action" as const, elementIndex: 0 });

/** Checks the cross-reference table points at each object, as readers rely on. */
function expectValidStructure(pdf: string) {
  expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
  expect(pdf.endsWith("%%EOF\n")).toBe(true);
  expect(/^[\x00-\x7f]*$/.test(pdf)).toBe(true); // ASCII, so it saves as text
  const xref = Number(/startxref\n(\d+)\n/.exec(pdf)![1]);
  expect(pdf.slice(xref, xref + 4)).toBe("xref");
  const entries = pdf.slice(xref).split("\n").filter((l) => / 00000 n $/.test(l));
  entries.forEach((entry, i) => {
    const offset = Number(entry.slice(0, 10));
    expect(pdf.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
  });
  for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const start = m.index! + m[0].length;
    expect(pdf.slice(start + Number(m[1]), start + Number(m[1]) + "\nendstream".length)).toBe("\nendstream");
  }
  return entries.length;
}

describe("screenplayPdf", () => {
  it("writes one PDF page per screenplay page, as laid out", () => {
    const pdf = screenplayPdf({
      title: "The Last Reel",
      pages: [
        page(1, [[run(0, "INT. CINEMA - NIGHT")], [], [run(22, "MAYA")]]),
        page(2, [[run(0, "She leaves.")]]),
      ],
    });
    expectValidStructure(pdf);
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("/BaseFont /Courier");
    // Left margin 1.5in (108pt); the first line's baseline 1in down.
    expect(pdf).toContain("BT /F1 12 Tf 108 711 Td (INT. CINEMA - NIGHT) Tj ET");
    // Column 22 is 22 characters of 7.2pt in; line 3 is two lines lower.
    expect(pdf).toContain("BT /F1 12 Tf 266.4 687 Td (MAYA) Tj ET");
    // Page numbers from page 2, top right.
    expect(pdf).toContain("(2.) Tj");
    expect(pdf).not.toContain("(1.) Tj");
    expect(pdf).toContain("/Title (The Last Reel)");
  });

  it("starts with a title page when there is one", () => {
    const pdf = screenplayPdf({
      title: "Reel",
      titlePage: [
        { key: "Title", value: "The Last Reel" },
        { key: "Credit", value: "Written by" },
        { key: "Author", value: "Ana Silva" },
        { key: "Contact", value: "ana@example.com\n555 0100" },
      ],
      pages: [page(1, [[run(0, "FADE IN:")]])],
    });
    expectValidStructure(pdf);
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("(THE LAST REEL) Tj");
    expect(pdf).toContain("(Written by) Tj");
    expect(pdf).toContain("(Ana Silva) Tj");
    expect(pdf).toContain("(555 0100) Tj");
    expect(pdf.indexOf("(THE LAST REEL)")).toBeLessThan(pdf.indexOf("(FADE IN:)"));
  });

  it("escapes what PDF strings treat specially, and encodes accents and curly quotes", () => {
    const pdf = screenplayPdf({ title: "T", pages: [page(1, [[run(0, "(beat) C:\\ café “hi” — 50%")]])] });
    expectValidStructure(pdf);
    expect(pdf).toContain("(\\(beat\\) C:\\\\ caf\\351 \\223hi\\224 \\227 50%) Tj");
  });

  it("prints characters Courier lacks as question marks", () => {
    const pdf = screenplayPdf({ title: "T", pages: [page(1, [[run(0, "東京")]])] });
    expect(pdf).toContain("(??) Tj");
    expect(unsupportedCharacters("Café in 東京, naïve")).toEqual(["東", "京"]);
    expect(unsupportedCharacters("“Plain” — text…")).toEqual([]);
  });

  it("still writes a valid file for an empty screenplay", () => {
    const pdf = screenplayPdf({ title: "Empty", pages: [] });
    expectValidStructure(pdf);
    expect(pdf).toContain("/Count 1");
  });
});
