import * as Y from "yjs";
import { readFragment } from "./schema";

// Lists of entries in a story document, in an order the writer sets: the
// story's timeline (events in the order they happen in the story's world,
// which is not always the order the screenplay shows them) and research
// notes.
//
// As with outline cards, entries live in a Yjs map keyed by id with an order
// number, so two people reordering at once never duplicate or lose one. An
// entry's two parts are top-level fragments named after it.

export type EntryList = "timeline" | "research";

export const entryParts = {
  timeline: ["when", "what"],
  research: ["title", "notes"],
} as const;

const keys: Record<EntryList, string> = { timeline: "story.timeline", research: "story.research" };

export interface Entry {
  id: string;
  order: number;
}

const map = (doc: Y.Doc, list: EntryList) => doc.getMap<Y.Map<unknown>>(keys[list]);

/** The fragment holding one part of an entry. */
export function entryFragment(list: EntryList, id: string, part: string): string {
  return `story.${list}.${id}.${part}`;
}

/** An entry's part as plain text. */
export function entryText(doc: Y.Doc, list: EntryList, id: string, part: string): string {
  return readFragment(doc, entryFragment(list, id, part));
}

export function listEntries(doc: Y.Doc, list: EntryList): Entry[] {
  return [...map(doc, list).entries()]
    .map(([id, m]) => ({ id, order: Number(m.get("order") ?? 0) }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

/** Adds an entry at the end, or straight after another, and returns its id. */
export function addEntry(doc: Y.Doc, list: EntryList, after?: string): string {
  const entries = listEntries(doc, list);
  const at = after === undefined ? entries.length : entries.findIndex((e) => e.id === after) + 1;
  const before = entries[at - 1]?.order;
  const next = entries[at]?.order;
  const order = before === undefined ? (next === undefined ? 1 : next - 1) : next === undefined ? before + 1 : (before + next) / 2;
  const id = crypto.randomUUID().slice(0, 8);
  map(doc, list).set(id, new Y.Map<unknown>([["order", order]]));
  return id;
}

/** Moves an entry one place earlier (-1) or later (1), by trading places with its neighbour. */
export function moveEntry(doc: Y.Doc, list: EntryList, id: string, step: -1 | 1): void {
  const entries = listEntries(doc, list);
  const i = entries.findIndex((e) => e.id === id);
  const other = entries[i + step];
  if (i < 0 || !other) return;
  doc.transact(() => {
    // Equal orders (from two people adding at once) are first spread apart.
    if (other.order === entries[i]!.order) entries.forEach((e, n) => map(doc, list).get(e.id)?.set("order", n + 1));
    const fresh = listEntries(doc, list);
    const a = fresh[i]!;
    const b = fresh[i + step]!;
    map(doc, list).get(a.id)?.set("order", b.order);
    map(doc, list).get(b.id)?.set("order", a.order);
  });
}

/** Removes an entry. Its text stays in the document but is no longer shown. */
export function removeEntry(doc: Y.Doc, list: EntryList, id: string): void {
  map(doc, list).delete(id);
}
