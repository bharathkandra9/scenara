import type { Element } from "../../engine";
import { fields, toUpper } from "../../engine/unicode";

export interface SceneEntry {
  /** The scene heading's position among the document's elements. */
  index: number;
  heading: string;
  /** The scene's number: the one written on it, or its position. */
  number: string;
}

/** The scene headings in order, for the scene navigator. */
export function sceneOutline(elements: readonly Element[]): SceneEntry[] {
  const scenes: SceneEntry[] = [];
  elements.forEach((e, index) => {
    if (e.type !== "scene_heading") return;
    const heading = e.text.replace(/\s+/g, " ").trim();
    scenes.push({ index, heading: heading || "Untitled scene", number: e.sceneNumber?.trim() || String(scenes.length + 1) });
  });
  return scenes;
}

export interface CharacterEntry {
  /** The bare name, as in the Go engine's CharacterName: "Maya (V.O.)" is MAYA. */
  name: string;
  /** How many speeches the character has. */
  speeches: number;
  /** How many scenes they speak in. */
  scenes: number;
  /** The positions of their character cues among the document's elements. */
  cues: number[];
}

/** The bare name from a cue, as the Go engine's screenplay.CharacterName gives it. */
export function characterName(cue: string): string {
  return toUpper(fields(cue.replace(/\([^)]*\)/g, " ")).join(" "));
}

/**
 * Everyone who speaks, most speeches first, then by name: the same order and
 * counts as the server's screenplay statistics.
 */
export function characterList(elements: readonly Element[]): CharacterEntry[] {
  const byName = new Map<string, { cues: number[]; scenes: Set<number> }>();
  let scene = 0; // speeches before the first heading count as one scene
  elements.forEach((e, index) => {
    if (e.type === "scene_heading") scene++;
    if (e.type !== "character") return;
    const name = characterName(e.text);
    if (name === "") return;
    const entry = byName.get(name) ?? { cues: [], scenes: new Set<number>() };
    entry.cues.push(index);
    entry.scenes.add(scene);
    byName.set(name, entry);
  });
  return [...byName]
    .map(([name, e]) => ({ name, speeches: e.cues.length, scenes: e.scenes.size, cues: e.cues }))
    .sort((a, b) => b.speeches - a.speeches || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Words in the screenplay's text, as a writer would count them. */
export function wordCount(elements: readonly Element[]): number {
  let words = 0;
  for (const e of elements) {
    // Apostrophes, hyphens and inner dots stay inside a word: doesn't, mid-day, V.O.
    const matches = e.text.match(/[\p{L}\p{N}](?:[\p{L}\p{N}'’-]|\.(?=[\p{L}\p{N}]))*/gu);
    words += matches?.length ?? 0;
  }
  return words;
}

/** The usual estimate of screen time: about a minute a page. */
export function runtimeLabel(pages: number): string {
  if (pages <= 1) return "about 1 min";
  if (pages < 60) return `about ${pages} min`;
  const h = Math.floor(pages / 60);
  const m = pages % 60;
  return `about ${h} h${m ? ` ${m} min` : ""}`;
}
