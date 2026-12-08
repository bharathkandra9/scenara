import * as Y from "yjs";
import type { Element, Page } from "../engine";
import { toUpper, trimSpace } from "../engine/unicode";
import { yFragmentName } from "../editor/schema";
import { locationName } from "../story/profiles";
import { characterName, sceneOutline } from "../ui/workspace/outline";

// A script breakdown: words in the screenplay tagged as what the shoot needs
// (a prop, a vehicle, a stunt), gathered scene by scene.
//
// Tags are kept beside the screenplay, not in its text: a map in the same
// Y.Doc whose entries hold Yjs relative positions for the start and end of
// the tagged words. Relative positions follow the text as it is edited, as
// collaborators' cursors do. Marks in the text itself would have been
// simpler, but an older copy of the app that doesn't know the mark deletes
// any text carrying it, and a map it doesn't know it just ignores.

export const tagCategories = [
  "cast", "extras", "stunts", "vehicles", "props", "wardrobe", "makeup",
  "sfx", "vfx", "animals", "set", "sound", "equipment",
] as const;

export type TagCategory = (typeof tagCategories)[number];

export const categoryLabels: Record<TagCategory, string> = {
  cast: "Cast",
  extras: "Background",
  stunts: "Stunts",
  vehicles: "Vehicles",
  props: "Props",
  wardrobe: "Wardrobe",
  makeup: "Makeup and hair",
  sfx: "Special effects",
  vfx: "Visual effects",
  animals: "Animals",
  set: "Set dressing",
  sound: "Sound and music",
  equipment: "Special equipment",
};

export function isTagCategory(value: unknown): value is TagCategory {
  return typeof value === "string" && (tagCategories as readonly string[]).includes(value);
}

const tagsKey = "breakdown.tags";

/** A tag, located in the screenplay as it is now. */
export interface Tag {
  id: string;
  category: TagCategory;
  /** The element holding the tagged words, by its position in the screenplay. */
  element: number;
  /** Where the words start and end inside the element, counting a line break as one. */
  from: number;
  to: number;
  text: string;
}

/** Where a selection falls in the screenplay: an element, and offsets inside it. */
export interface TextRange {
  element: number;
  from: number;
  to: number;
}

const tagMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(tagsKey);

/** An inline child's length in the editor: a line break counts as one. */
const inlineSize = (child: Y.XmlElement | Y.XmlText | Y.XmlHook) => (child instanceof Y.XmlText ? child.length : 1);

const plainText = (t: Y.XmlText) =>
  t.toDelta().map((d: { insert?: unknown }) => (typeof d.insert === "string" ? d.insert : "")).join("");

/** Every tag whose words are still in the screenplay, in screenplay order. */
export function readTags(doc: Y.Doc): Tag[] {
  const elements = doc.getXmlFragment(yFragmentName).toArray();
  const indexOf = new Map(elements.map((e, i) => [e, i]));
  const tags: Tag[] = [];
  tagMap(doc).forEach((stored, id) => {
    const category = stored.get("category");
    const start = resolve(doc, stored.get("start"));
    const end = resolve(doc, stored.get("end"));
    if (!isTagCategory(category) || !start || !end || start.type !== end.type) return;
    const parent = start.type.parent;
    const element = parent ? indexOf.get(parent as Y.XmlElement) : undefined;
    if (element === undefined || end.index <= start.index) return; // the words were deleted
    let offset = 0;
    for (const child of (parent as Y.XmlElement).toArray()) {
      if (child === start.type) break;
      offset += inlineSize(child);
    }
    const text = plainText(start.type).slice(start.index, end.index);
    tags.push({ id, category, element, from: offset + start.index, to: offset + end.index, text });
  });
  return tags.sort((a, b) => a.element - b.element || a.from - b.from);
}

function resolve(doc: Y.Doc, json: unknown): { type: Y.XmlText; index: number } | null {
  if (typeof json !== "object" || json === null) return null;
  let abs: Y.AbsolutePosition | null;
  try {
    abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(json), doc);
  } catch {
    return null;
  }
  if (!abs || !(abs.type instanceof Y.XmlText) || abs.type._item?.deleted || abs.type.parent?._item?.deleted) return null;
  return { type: abs.type, index: abs.index };
}

export type TagResult = { ok: true; id: string } | { ok: false; reason: "empty" | "lines" | "missing" };

/**
 * Tags the words in range. They must be on one line of one element. Tags
 * the range overlaps are replaced, so a word carries one tag at a time.
 */
export function addTag(doc: Y.Doc, category: TagCategory, range: TextRange): TagResult {
  if (range.to <= range.from) return { ok: false, reason: "empty" };
  const element = doc.getXmlFragment(yFragmentName).get(range.element);
  if (!(element instanceof Y.XmlElement)) return { ok: false, reason: "missing" };
  let offset = 0;
  for (const child of element.toArray()) {
    const size = inlineSize(child);
    if (child instanceof Y.XmlText && range.from >= offset && range.to <= offset + size) {
      const start = Y.createRelativePositionFromTypeIndex(child, range.from - offset, 0);
      // The end sticks to the last tagged character, so typing after the tag doesn't grow it.
      const end = Y.createRelativePositionFromTypeIndex(child, range.to - offset, -1);
      const id = crypto.randomUUID().slice(0, 8);
      doc.transact(() => {
        for (const t of readTags(doc)) {
          if (t.element === range.element && t.from < range.to && range.from < t.to) tagMap(doc).delete(t.id);
        }
        tagMap(doc).set(id, new Y.Map<unknown>([
          ["category", category],
          ["start", Y.relativePositionToJSON(start)],
          ["end", Y.relativePositionToJSON(end)],
        ]));
      });
      return { ok: true, id };
    }
    offset += size;
  }
  return { ok: false, reason: "lines" };
}

export function removeTag(doc: Y.Doc, id: string): void {
  tagMap(doc).delete(id);
}

/** The tag under a cursor or selection, if there is one. */
export function tagAt(tags: readonly Tag[], range: TextRange): Tag | undefined {
  return tags.find((t) => t.element === range.element && t.from <= range.from && range.to <= t.to && (range.from < t.to || range.from === range.to));
}

// --- Scenes -------------------------------------------------------------

export interface SceneBreakdown {
  number: string;
  heading: string;
  /** The heading's position among the screenplay's elements. */
  element: number;
  /** INT, EXT, INT/EXT, or "" when the heading doesn't say. */
  setting: string;
  /** The place, for counting places: the part before the first dash. */
  location: string;
  /** The place with any sub-location ("COTTAGE - KITCHEN"), for strips. */
  set: string;
  /** The time of day, as parseHeading reads it. */
  time: string;
  /**
   * The time of day the scene is lit for: its own, or for CONTINUOUS, LATER
   * and the like, that of the scene before it.
   */
  lighting: string;
  /** The page the scene starts on. */
  page: number;
  /** The scene's length in eighths of a page, at least one. */
  eighths: number;
  /** Who speaks in the scene, then anyone else tagged as cast, by bare name. */
  cast: string[];
  /** Everything else tagged, by category, each item once. */
  items: Partial<Record<Exclude<TagCategory, "cast">, string[]>>;
  tags: Tag[];
}

const interior = /^[\t\n\f\r ]*(INT|I\/E)\b/i;
const exterior = /^[\t\n\f\r ]*(EXT|EST|INT\.?\/EXT|I\/E)\b/i;
const prefix = /^[\t\n\f\r ]*(INT\.?\/EXT|I\/E|INT|EXT|EST)[.\t\n\f\r ]+/i;
const dash = /[\t\n\f\r ]+[-–—][\t\n\f\r ]+/;
/** Times that carry on from the scene before. */
const continuity = new Set(["LATER", "MOMENTS LATER", "CONTINUOUS", "SAME", "SAME TIME"]);
/** Words that name a time of day (or its continuity) in a heading. */
const timeWords = new Set(["DAY", "NIGHT", "MORNING", "AFTERNOON", "EVENING", "DUSK", "DAWN", "SUNRISE", "SUNSET", "NOON", "MIDNIGHT", "LATER", "MOMENTS LATER", "CONTINUOUS", "SAME", "SAME TIME"]);

/**
 * The parts of a heading. location is the place as the Go engine's
 * statistics name it, the part before the first dash ("KEEPER'S COTTAGE"),
 * for counting places. set keeps any sub-location ("KEEPER'S COTTAGE -
 * KITCHEN"), for strips. time is the first part after the place that is a
 * time of day, or else the last part: "STREET - NIGHT - CONTINUOUS" is night.
 */
export function parseHeading(heading: string): { setting: string; location: string; set: string; time: string } {
  const int = interior.test(heading);
  const ext = exterior.test(heading);
  const setting = int && ext ? "INT/EXT" : int ? "INT" : ext ? "EXT" : "";
  const parts = toUpper(heading.split("\n")[0]!.replace(prefix, "")).split(dash).map(trimSpace);
  let at = parts.findIndex((p, i) => i > 0 && timeWords.has(p.replace(/[()]/g, "").trim()));
  if (at < 0) at = parts.length > 1 ? parts.length - 1 : parts.length;
  return { setting, location: locationName(heading), set: parts.slice(0, at).join(" - "), time: parts[at] ?? "" };
}

/** An item's text, tidied so the same thing tagged twice reads the same. */
const tidy = (text: string) => trimSpace(text.replace(/\s+/g, " "));

/** The screenplay's scenes with what each needs. Pages give each scene's page and length. */
export function sceneBreakdowns(elements: readonly Element[], tags: readonly Tag[], pages: readonly Page[], linesPerPage: number): SceneBreakdown[] {
  // The first line each element prints on, counted from the top of page one.
  const firstLine = new Map<number, number>();
  pages.forEach((page, p) => page.rows.forEach((row, r) => {
    for (const placed of row) if (!firstLine.has(placed.elementIndex)) firstLine.set(placed.elementIndex, p * linesPerPage + r);
  }));
  const lastPage = pages.length - 1;
  const endLine = lastPage < 0 ? 0 : lastPage * linesPerPage + pages[lastPage]!.rows.length;

  const outline = sceneOutline(elements);
  const lineOf = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const line = firstLine.get(i);
      if (line !== undefined) return line;
    }
    return undefined;
  };
  let lastLighting = "";
  return outline.map((scene, s) => {
    const heading = parseHeading(elements[scene.index]!.text);
    const lighting = continuity.has(heading.time) ? lastLighting : heading.time;
    lastLighting = lighting;
    const next = outline[s + 1]?.index ?? elements.length;
    const start = lineOf(scene.index, next) ?? endLine;
    const end = (s + 1 < outline.length ? lineOf(next, elements.length) : undefined) ?? endLine;
    const sceneTags = tags.filter((t) => t.element >= scene.index && t.element < next);

    const cast: string[] = [];
    const addCast = (name: string) => { if (name !== "" && !cast.includes(name)) cast.push(name); };
    for (let i = scene.index + 1; i < next; i++) if (elements[i]!.type === "character") addCast(characterName(elements[i]!.text));
    const items: SceneBreakdown["items"] = {};
    for (const t of sceneTags) {
      if (t.category === "cast") { addCast(characterName(t.text)); continue; }
      const text = tidy(t.text);
      const list = (items[t.category] ??= []);
      if (text !== "" && !list.some((x) => x.toLowerCase() === text.toLowerCase())) list.push(text);
    }
    return {
      number: scene.number,
      heading: scene.heading,
      element: scene.index,
      ...heading,
      lighting,
      page: Math.floor(start / linesPerPage) + 1,
      eighths: Math.max(1, Math.round(((end - start) * 8) / linesPerPage)),
      cast,
      items,
      tags: sceneTags,
    };
  });
}

/** A length in eighths as a breakdown sheet writes it: "3/8", "1", "1 3/8". */
export function formatEighths(eighths: number): string {
  const whole = Math.floor(eighths / 8);
  const rest = eighths % 8;
  if (rest === 0) return String(whole);
  return whole === 0 ? `${rest}/8` : `${whole} ${rest}/8`;
}

/** A length in pages with its unit: "1 page", "4/8 pages", "2 3/8 pages". */
export function pagesLabel(eighths: number): string {
  return `${formatEighths(eighths)} ${eighths === 8 ? "page" : "pages"}`;
}

export interface ElementUse {
  name: string;
  /** The numbers of the scenes it is in. */
  scenes: string[];
  /** The first scene's heading element, to go to it. */
  element: number;
}

/** Everything the shoot needs across the screenplay, by category, in order of first appearance. */
export function breakdownElements(scenes: readonly SceneBreakdown[]): Partial<Record<TagCategory, ElementUse[]>> {
  const out: Partial<Record<TagCategory, ElementUse[]>> = {};
  const note = (category: TagCategory, name: string, scene: SceneBreakdown) => {
    const list = (out[category] ??= []);
    const use = list.find((u) => u.name.toLowerCase() === name.toLowerCase());
    if (!use) list.push({ name, scenes: [scene.number], element: scene.element });
    else if (!use.scenes.includes(scene.number)) use.scenes.push(scene.number);
  };
  for (const scene of scenes) {
    for (const name of scene.cast) note("cast", name, scene);
    for (const category of tagCategories) for (const name of (category === "cast" ? [] : scene.items[category] ?? [])) note(category, name, scene);
  }
  return out;
}
