import * as Y from "yjs";
import { readFragment } from "./schema";

// The story outline: cards, grouped into acts, in order.
//
// Acts and cards are kept in Yjs maps keyed by id, each with an "order"
// number. Moving a card sets its act and an order between its new
// neighbours, so two people moving cards at once never duplicate or lose
// one: the last move of a given card wins. (Moving an item in a Y.Array is a
// delete and an insert, which duplicates it when two people move it.)
//
// A card's title and summary are top-level fragments named after the card,
// edited like the story's other sections.

const actsKey = "story.acts";
const cardsKey = "story.outline";

/** The acts a new outline starts with. Fixed ids, so two people starting the same outline at once get one set. */
const defaultActs = [
  { id: "act-1", title: "Act One" },
  { id: "act-2", title: "Act Two" },
  { id: "act-3", title: "Act Three" },
];

export interface Act {
  id: string;
  title: string;
  order: number;
}

/**
 * A link from a card to a scene in one of the project's screenplays: the
 * occurrence-th scene (from 1) with that heading, since a heading such as
 * INT. BOOTH - NIGHT can come back several times.
 */
export interface SceneLink {
  document: string;
  heading: string;
  occurrence: number;
}

const linkKey = (s: SceneLink) => `${s.document}\n${s.heading}\n${s.occurrence}`;

/** The links for a screenplay's scenes, in order, counting repeated headings. */
export function sceneLinks(document: string, headings: readonly string[]): SceneLink[] {
  const seen = new Map<string, number>();
  return headings.map((heading) => {
    const occurrence = (seen.get(heading) ?? 0) + 1;
    seen.set(heading, occurrence);
    return { document, heading, occurrence };
  });
}

export function sameScene(a: SceneLink | undefined, b: SceneLink | undefined): boolean {
  return a !== undefined && b !== undefined && linkKey(a) === linkKey(b);
}

export interface Card {
  id: string;
  act: string;
  order: number;
  scene?: SceneLink;
}

export type CardText = "title" | "summary";

/** The fragment holding a card's title or summary. */
export function cardFragment(id: string, part: CardText): string {
  return `story.card.${id}.${part}`;
}

const actMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(actsKey);
const cardMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(cardsKey);

const byOrder = <T extends { order: number; id: string }>(a: T, b: T) => a.order - b.order || (a.id < b.id ? -1 : 1);

function newId(): string {
  return crypto.randomUUID().slice(0, 8);
}

/** Creates the default acts if the outline has none. */
export function ensureActs(doc: Y.Doc): void {
  const acts = actMap(doc);
  if (acts.size > 0) return;
  doc.transact(() => {
    defaultActs.forEach((a, i) => acts.set(a.id, new Y.Map<unknown>([["title", a.title], ["order", i + 1]])));
  });
}

export function listActs(doc: Y.Doc): Act[] {
  return [...actMap(doc).entries()]
    .map(([id, m]) => ({ id, title: String(m.get("title") ?? ""), order: Number(m.get("order") ?? 0) }))
    .sort(byOrder);
}

/** Every card, by act (in act order) and then by position. Cards whose act is gone come last. */
export function listCards(doc: Y.Doc): Card[] {
  const actOrder = new Map(listActs(doc).map((a, i) => [a.id, i]));
  return [...cardMap(doc).entries()]
    .map(([id, m]): Card => {
      const scene = m.get("scene") as SceneLink | undefined;
      return { id, act: String(m.get("act") ?? ""), order: Number(m.get("order") ?? 0), ...(scene ? { scene } : {}) };
    })
    .sort((a, b) => (actOrder.get(a.act) ?? Infinity) - (actOrder.get(b.act) ?? Infinity) || byOrder(a, b));
}

/** The cards of one act, in order. */
export function actCards(doc: Y.Doc, act: string): Card[] {
  return listCards(doc).filter((c) => c.act === act);
}

/** A card's title, falling back to its scene's heading. */
export function cardTitle(doc: Y.Doc, card: Card): string {
  return readFragment(doc, cardFragment(card.id, "title")) || card.scene?.heading || "";
}

export function addAct(doc: Y.Doc, title: string): string {
  const id = newId();
  const last = listActs(doc).at(-1);
  actMap(doc).set(id, new Y.Map<unknown>([["title", title], ["order", (last?.order ?? 0) + 1]]));
  return id;
}

export function renameAct(doc: Y.Doc, id: string, title: string): void {
  actMap(doc).get(id)?.set("title", title);
}

/** Removes an act. Only an empty one, so no card is lost with it. */
export function removeAct(doc: Y.Doc, id: string): boolean {
  if (actCards(doc, id).length > 0) return false;
  actMap(doc).delete(id);
  return true;
}

/** Adds a card at the end of an act and returns its id. */
export function addCard(doc: Y.Doc, act: string, scene?: SceneLink): string {
  const id = newId();
  const last = actCards(doc, act).at(-1);
  const fields: [string, unknown][] = [["act", act], ["order", (last?.order ?? 0) + 1]];
  if (scene) fields.push(["scene", scene]);
  cardMap(doc).set(id, new Y.Map<unknown>(fields));
  return id;
}

/** Removes a card. Its text stays in the document but is no longer shown. */
export function removeCard(doc: Y.Doc, id: string): void {
  cardMap(doc).delete(id);
}

export function linkScene(doc: Y.Doc, id: string, scene: SceneLink | undefined): void {
  const card = cardMap(doc).get(id);
  if (!card) return;
  if (scene) card.set("scene", scene);
  else card.delete("scene");
}

/**
 * Moves a card to position index (0 for first) among the other cards of
 * act. Its order goes between its new neighbours; when they are too close
 * to tell apart, the act's cards are renumbered first.
 */
export function moveCard(doc: Y.Doc, id: string, act: string, index: number): void {
  const card = cardMap(doc).get(id);
  if (!card) return;
  doc.transact(() => {
    let others = actCards(doc, act).filter((c) => c.id !== id);
    const at = Math.max(0, Math.min(index, others.length));
    const before = others[at - 1]?.order;
    const after = others[at]?.order;
    if (before !== undefined && after !== undefined && after - before < 1e-9) {
      others.forEach((c, i) => cardMap(doc).get(c.id)?.set("order", i + 1));
      others = actCards(doc, act).filter((c) => c.id !== id);
    }
    card.set("act", act);
    card.set("order", between(others[at - 1]?.order, others[at]?.order));
  });
}

function between(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return after! - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

/**
 * Adds a card for each of a screenplay's scenes that is not on a card yet,
 * at the end of act. Returns how many were added.
 */
export function addScenes(doc: Y.Doc, act: string, document: string, headings: readonly string[]): number {
  const linked = new Set(listCards(doc).flatMap((c) => (c.scene ? [linkKey(c.scene)] : [])));
  let added = 0;
  doc.transact(() => {
    for (const link of sceneLinks(document, headings)) {
      if (linked.has(linkKey(link))) continue;
      addCard(doc, act, link);
      added++;
    }
  });
  return added;
}
