import * as Y from "yjs";

// Storyboard frames: the pictures for each shot, in order. A frame holds
// only the hash of its image (see ../api/imageBytes.ts); the image itself
// is stored with the project, apart from this document, which everyone who
// opens the screenplay receives in full.
//
// Frames are tied to their shot by the shot's id. Deleting a shot deletes
// its frames; a frame added to a shot someone deleted at the same moment
// is not shown.

const framesKey = "board.frames";

export interface Frame {
  id: string;
  shot: string;
  order: number;
  /** The image's hash. */
  image: string;
  caption: string;
}

const frameMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(framesKey);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function listFrames(doc: Y.Doc): Frame[] {
  return [...frameMap(doc).entries()]
    .map(([id, m]) => ({ id, shot: str(m.get("shot")), order: Number(m.get("order") ?? 0), image: str(m.get("image")), caption: str(m.get("caption")) }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

/** Each shot's frames, in order. */
export function framesByShot(doc: Y.Doc): Map<string, Frame[]> {
  const out = new Map<string, Frame[]>();
  for (const f of listFrames(doc)) out.set(f.shot, [...(out.get(f.shot) ?? []), f]);
  return out;
}

/** Adds a frame at the end of a shot, or straight after another of its frames, and returns its id. */
export function addFrame(doc: Y.Doc, shot: string, image: string, after?: string): string {
  const frames = listFrames(doc).filter((f) => f.shot === shot);
  const at = after === undefined ? frames.length : frames.findIndex((f) => f.id === after) + 1;
  const before = frames[at - 1]?.order;
  const next = frames[at]?.order;
  const order = before === undefined ? (next === undefined ? 1 : next - 1) : next === undefined ? before + 1 : (before + next) / 2;
  const id = crypto.randomUUID().slice(0, 8);
  frameMap(doc).set(id, new Y.Map<unknown>([["shot", shot], ["order", order], ["image", image], ["caption", ""]]));
  return id;
}

/** Replaces a frame's picture, as when it is drawn over. */
export function setFrameImage(doc: Y.Doc, id: string, image: string): void {
  frameMap(doc).get(id)?.set("image", image);
}

export function setFrameCaption(doc: Y.Doc, id: string, caption: string): void {
  frameMap(doc).get(id)?.set("caption", caption);
}

export function removeFrame(doc: Y.Doc, id: string): void {
  frameMap(doc).delete(id);
}

/** Deletes every frame of a shot. */
export function removeFramesOf(doc: Y.Doc, shot: string): void {
  doc.transact(() => {
    for (const f of listFrames(doc)) if (f.shot === shot) frameMap(doc).delete(f.id);
  });
}

/** Moves a frame one place earlier (-1) or later (1) within its shot. */
export function moveFrame(doc: Y.Doc, id: string, step: -1 | 1): void {
  const frame = listFrames(doc).find((f) => f.id === id);
  if (!frame) return;
  const siblings = () => listFrames(doc).filter((f) => f.shot === frame.shot);
  const i = siblings().findIndex((f) => f.id === id);
  if (!siblings()[i + step]) return;
  doc.transact(() => {
    // Equal orders (from two people adding at once) are first spread apart.
    if (siblings()[i + step]!.order === frame.order) siblings().forEach((f, n) => frameMap(doc).get(f.id)?.set("order", n + 1));
    const fresh = siblings();
    frameMap(doc).get(fresh[i]!.id)?.set("order", fresh[i + step]!.order);
    frameMap(doc).get(fresh[i + step]!.id)?.set("order", fresh[i]!.order);
  });
}

/** Every image the frames use, for checking they are all stored. */
export function frameImages(doc: Y.Doc): Set<string> {
  return new Set(listFrames(doc).map((f) => f.image).filter(Boolean));
}
