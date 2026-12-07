import type { Page, TitleField } from "../engine";

/**
 * Writes a screenplay as a PDF: US Letter, 12pt Courier, laid out exactly
 * as the engine paginated it, so the file matches the Pages view.
 *
 * Courier is one of the fonts every PDF reader has built in, so nothing is
 * embedded and the file stays small. That font covers Western European
 * text (Windows-1252); other characters print as "?", and
 * unsupportedCharacters reports them so the writer can be told.
 *
 * The result is plain ASCII, so it can be saved like any text file.
 */
export function screenplayPdf(input: { title: string; titlePage?: TitleField[]; pages: Page[] }): string {
  const contents: string[] = [];
  if (input.titlePage && input.titlePage.length > 0) contents.push(titlePageContent(input.titlePage));
  for (const page of input.pages) contents.push(pageContent(page));
  if (contents.length === 0) contents.push(""); // a blank page, rather than an invalid file
  return writePdf(contents, input.title);
}

/** The characters in text that the PDF cannot show, each once. */
export function unsupportedCharacters(text: string): string[] {
  const found = new Set<string>();
  for (const ch of text) if (winAnsiByte(ch) === undefined && !isIgnorable(ch)) found.add(ch);
  return [...found];
}

// --- Page geometry (points; 72 to the inch) ----------------------------------

const pageWidth = 612; // 8.5in
const pageHeight = 792; // 11in
const fontSize = 12;
const charWidth = 7.2; // Courier is 0.6em wide: 10 characters to the inch
const lineHeight = 12; // 6 lines to the inch
const leftMargin = 108; // 1.5in, for binding
const rightMargin = 72;
const topMargin = 72;
/** Where the first line's baseline sits: its line box starts at the top margin. */
const firstBaseline = pageHeight - topMargin - 9;

function baseline(row: number): number {
  return firstBaseline - row * lineHeight;
}

function textAt(x: number, y: number, text: string): string {
  return `BT /F1 ${fontSize} Tf ${num(x)} ${num(y)} Td (${pdfString(text)}) Tj ET`;
}

function pageContent(page: Page): string {
  const ops: string[] = [];
  if (page.number > 1) {
    // Top right, half an inch down, ending at the right margin.
    const label = `${page.number}.`;
    ops.push(textAt(pageWidth - rightMargin - label.length * charWidth, pageHeight - 36 - 9, label));
  }
  page.rows.forEach((row, i) => {
    for (const placed of row) {
      if (placed.text !== "") ops.push(textAt(leftMargin + placed.column * charWidth, baseline(i), placed.text));
    }
  });
  return ops.join("\n");
}

/**
 * The usual title page: title, credit, authors and source centred a third
 * of the way down; contact details and draft date at the bottom left.
 */
function titlePageContent(fields: TitleField[]): string {
  const values = (key: string) =>
    fields.filter((f) => f.key.toLowerCase() === key).flatMap((f) => f.value.split("\n")).map((l) => l.trim());
  const centred = [
    ...values("title").map((l) => l.toUpperCase()),
    "",
    ...values("credit"),
    "",
    ...values("author"),
    ...values("authors"),
    "",
    ...values("source"),
  ];
  // Drop blank lines left by fields that are missing.
  while (centred.length > 0 && centred[centred.length - 1] === "") centred.pop();
  const ops: string[] = [];
  const usable = pageWidth - leftMargin - rightMargin;
  centred.forEach((line, i) => {
    if (line === "") return;
    const x = leftMargin + Math.max(0, (usable - line.length * charWidth) / 2);
    ops.push(textAt(x, baseline(18 + i), line));
  });
  const bottom = [...values("draft date"), ...values("date"), ...values("contact")];
  bottom.forEach((line, i) => {
    ops.push(textAt(leftMargin, baseline(54 - bottom.length + 1 + i), line));
  });
  return ops.join("\n");
}

// --- Text encoding --------------------------------------------------------------

/** Windows-1252 bytes 0x80 to 0x9F, which differ from Unicode. */
const cp1252: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88,
  "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93,
  "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b,
  "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

function winAnsiByte(ch: string): number | undefined {
  const code = ch.codePointAt(0)!;
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return code;
  return cp1252[ch];
}

/** Characters that print as nothing, such as zero-width joiners. */
function isIgnorable(ch: string): boolean {
  return /\p{Cf}|\p{Cc}/u.test(ch);
}

/** A PDF literal string body, in ASCII: special and non-ASCII bytes are escaped. */
export function pdfString(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) {
    if (isIgnorable(ch)) continue;
    const byte = winAnsiByte(ch) ?? 0x3f; // "?"
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) out += "\\" + String.fromCharCode(byte);
    else if (byte < 0x20 || byte > 0x7e) out += "\\" + byte.toString(8).padStart(3, "0");
    else out += String.fromCharCode(byte);
  }
  return out;
}

export function num(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "");
}

// --- File structure ------------------------------------------------------------

/**
 * Writes a PDF from page content streams (US Letter). fonts names the
 * built-in fonts the streams use, by resource name: { F1: "Courier" }.
 */
export function writePdf(contents: string[], title: string, fonts: Record<string, string> = { F1: "Courier" }): string {
  return writePdfDocument({ pages: contents.map((content) => ({ content })), title, fonts });
}

/** A JPEG to place on pages. */
export interface PdfImage {
  width: number;
  height: number;
  jpeg: Uint8Array;
}

export interface PdfPage {
  content: string;
  /** The images the content draws, by resource name. */
  images?: string[];
}

export interface PdfDocument {
  pages: PdfPage[];
  title: string;
  fonts: Record<string, string>;
  /** In points; US Letter portrait when left out. */
  width?: number;
  height?: number;
  /** Images by resource name, each stored once however many pages use it. */
  images?: Record<string, PdfImage>;
}

/** Writes a PDF with any page size and, optionally, JPEG images. */
export function writePdfDocument(doc: PdfDocument): string {
  return new PdfWriter().write({ ...doc, pages: doc.pages.length > 0 ? doc.pages : [{ content: "" }] });
}

/**
 * Encodes bytes as ASCII85, so a PDF with images stays plain ASCII (it
 * grows by a quarter, against double for hex).
 */
export function ascii85(bytes: Uint8Array): string {
  const out: string[] = [];
  let line = "";
  const push = (chunk: string) => {
    line += chunk;
    if (line.length >= 76) {
      out.push(line);
      line = "";
    }
  };
  for (let i = 0; i < bytes.length; i += 4) {
    const n = Math.min(4, bytes.length - i);
    const word = (((bytes[i] ?? 0) << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0;
    if (word === 0 && n === 4) {
      push("z");
      continue;
    }
    const digits = new Array<string>(5);
    let v = word;
    for (let d = 4; d >= 0; d--) {
      digits[d] = String.fromCharCode(33 + (v % 85));
      v = Math.floor(v / 85);
    }
    push(digits.slice(0, n + 1).join(""));
  }
  out.push(line + "~>");
  return out.join("\n");
}

/** The minimum of PDF 1.4: a catalog, a page tree, the fonts, any images and the pages. */
class PdfWriter {
  private readonly objects: string[] = [];

  private add(body: string): number {
    this.objects.push(body);
    return this.objects.length; // object numbers start at 1
  }

  write(doc: PdfDocument): string {
    const width = doc.width ?? pageWidth;
    const height = doc.height ?? pageHeight;
    const catalog = this.add(""); // filled in once the page tree's number is known
    const pagesRef = this.add("");
    const fontRefs = Object.entries(doc.fonts)
      .map(([name, base]) => `/${name} ${this.add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`)} 0 R`)
      .join(" ");
    const imageRefs = new Map<string, number>();
    for (const [name, image] of Object.entries(doc.images ?? {})) {
      const data = ascii85(image.jpeg);
      imageRefs.set(name, this.add(
        `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter [/ASCII85Decode /DCTDecode] /Length ${data.length} >>\nstream\n${data}\nendstream`,
      ));
    }
    const kids: number[] = [];
    for (const page of doc.pages) {
      const stream = this.add(`<< /Length ${page.content.length} >>\nstream\n${page.content}\nendstream`);
      const xobjects = (page.images ?? [])
        .filter((name) => imageRefs.has(name))
        .map((name) => `/${name} ${imageRefs.get(name)} 0 R`)
        .join(" ");
      kids.push(this.add(
        `<< /Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${num(width)} ${num(height)}] ` +
          `/Resources << /Font << ${fontRefs} >>${xobjects ? ` /XObject << ${xobjects} >>` : ""} >> /Contents ${stream} 0 R >>`,
      ));
    }
    this.objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRef} 0 R >>`;
    this.objects[pagesRef - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const info = this.add(`<< /Title (${pdfString(doc.title)}) /Producer (SCENARA) >>`);

    let out = "%PDF-1.4\n";
    const offsets: number[] = [];
    this.objects.forEach((body, i) => {
      offsets.push(out.length); // ASCII, so characters are bytes
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
    out += `trailer\n<< /Size ${this.objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return out;
  }
}
