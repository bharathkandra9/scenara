import type { Element } from "../../engine";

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
