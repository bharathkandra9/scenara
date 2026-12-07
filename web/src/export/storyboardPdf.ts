import { textWidth, wrap } from "./callSheetPdf";
import { num, pdfString, writePdfDocument, type PdfImage, type PdfPage } from "./pdf";

/**
 * Writes a storyboard as a PDF: US Letter on its side, three frames to a
 * row, scene by scene, each frame with its shot number, framing and
 * caption. Text is Helvetica, built into every PDF reader; the pictures
 * are embedded as JPEGs (see framePdfImage).
 */

export interface StoryboardFrame {
  /** Undefined when the picture could not be loaded: an empty box is drawn. */
  image: PdfImage | undefined;
  caption: string;
}

export interface StoryboardShot {
  /** "12A". */
  number: string;
  /** Size and movement, as written: "CU · Push in". */
  framing: string;
  description: string;
  frames: StoryboardFrame[];
}

export interface StoryboardScene {
  number: string;
  heading: string;
  shots: StoryboardShot[];
}

const pageWidth = 792;
const pageHeight = 612;
const margin = 36;
const gutter = 18;
const columns = 3;
const cellWidth = (pageWidth - margin * 2 - gutter * (columns - 1)) / columns;
const frameHeight = (cellWidth * 9) / 16;
const captionLines = 3;
const captionSize = 8.5;
const captionLeading = 10.5;
/** A cell: the frame, its label line and its caption. */
const cellHeight = frameHeight + 8 + 11 + captionLines * captionLeading + 10;
const sceneHeadHeight = 24;

export function storyboardPdf(title: string, scenes: StoryboardScene[]): string {
  const images: Record<string, PdfImage> = {};
  const names = new Map<PdfImage, string>(); // a picture used twice is stored once
  const pages: PdfPage[] = [];
  let ops: string[] = [];
  let used: string[] = [];
  let y = 0;
  let pageNumber = 0;

  const text = (x: number, at: number, s: string, bold: boolean, size: number, grey = false) => {
    if (s === "") return;
    ops.push(`${grey ? "0.4 g " : ""}BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(at)} Td (${pdfString(s)}) Tj ET${grey ? " 0 g" : ""}`);
  };
  const fit = (s: string, bold: boolean, size: number, width: number) => {
    const face = bold ? "bold" : "regular";
    if (textWidth(s, face, size) <= width) return s;
    let n = s.length;
    while (n > 0 && textWidth(`${s.slice(0, n)}…`, face, size) > width) n--;
    return `${s.slice(0, n)}…`;
  };
  const newPage = () => {
    if (pageNumber > 0) pages.push({ content: ops.join("\n"), images: used });
    ops = [];
    used = [];
    pageNumber++;
    text(margin, pageHeight - margin + 8, fit(title, true, 10, pageWidth / 2), true, 10);
    const label = `Storyboard · ${pageNumber}`;
    text(pageWidth - margin - textWidth(label, "regular", 9), pageHeight - margin + 8, label, false, 9, true);
    y = pageHeight - margin - 10;
  };
  const room = (height: number) => {
    if (pageNumber === 0 || y - height < margin) newPage();
  };

  const cell = (x: number, top: number, shot: StoryboardShot, frame: StoryboardFrame, index: number) => {
    const bottom = top - frameHeight;
    if (frame.image) {
      let name = names.get(frame.image);
      if (!name) {
        name = `Im${names.size + 1}`;
        names.set(frame.image, name);
        images[name] = frame.image;
      }
      if (!used.includes(name)) used.push(name);
      // Fit the picture inside the 16:9 box, centred.
      const scale = Math.min(cellWidth / frame.image.width, frameHeight / frame.image.height);
      const w = frame.image.width * scale;
      const h = frame.image.height * scale;
      ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x + (cellWidth - w) / 2)} ${num(bottom + (frameHeight - h) / 2)} cm /${name} Do Q`);
    } else {
      text(x + cellWidth / 2 - textWidth("Picture unavailable", "regular", 8) / 2, bottom + frameHeight / 2 - 3, "Picture unavailable", false, 8, true);
    }
    ops.push(`0.6 G 0.75 w ${num(x)} ${num(bottom)} ${num(cellWidth)} ${num(frameHeight)} re S 0 G`);
    const number = shot.frames.length > 1 ? `${shot.number} (${index + 1}/${shot.frames.length})` : shot.number;
    text(x, bottom - 14, number, true, 9);
    const after = textWidth(number, "bold", 9) + 6;
    text(x + after, bottom - 14, fit(shot.framing, false, 9, cellWidth - after), false, 9, true);
    // A frame without its own caption shows the shot's description once.
    const caption = frame.caption || (index === 0 ? shot.description : "");
    const lines = wrap(caption, "regular", captionSize, cellWidth);
    lines.slice(0, captionLines).forEach((line, i) => {
      const cut = i === captionLines - 1 && lines.length > captionLines;
      text(x, bottom - 28 - i * captionLeading, cut ? fit(`${line} …`, false, captionSize, cellWidth) : line, false, captionSize);
    });
  };

  for (const scene of scenes) {
    const cells = scene.shots.flatMap((shot) => shot.frames.map((frame, i) => ({ shot, frame, i })));
    if (cells.length === 0) continue;
    room(sceneHeadHeight + cellHeight); // never a heading alone at the foot of a page
    text(margin, y - 12, fit(`${scene.number}   ${scene.heading}`, true, 11, pageWidth - margin * 2), true, 11);
    y -= sceneHeadHeight;
    for (let r = 0; r < cells.length; r += columns) {
      room(cellHeight);
      cells.slice(r, r + columns).forEach((c, col) => cell(margin + col * (cellWidth + gutter), y, c.shot, c.frame, c.i));
      y -= cellHeight;
    }
  }
  if (pageNumber === 0) newPage();
  pages.push({ content: ops.join("\n"), images: used });
  return writePdfDocument({ pages, title: `${title}: storyboard`, fonts: { F1: "Helvetica", F2: "Helvetica-Bold" }, width: pageWidth, height: pageHeight, images });
}

/** The longest side a picture is printed at: sharp at the size a frame prints, and a modest file. */
const printMaxSide = 1200;

/** Turns a frame's picture into a JPEG for the PDF, scaled for print and flattened onto white. */
export async function framePdfImage(picture: Blob): Promise<PdfImage> {
  const bitmap = await createImageBitmap(picture);
  try {
    const scale = Math.min(1, printMaxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("The picture could not be prepared for the PDF.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("The picture could not be prepared for the PDF.");
    return { width, height, jpeg: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    bitmap.close();
  }
}
