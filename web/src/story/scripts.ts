import * as Y from "yjs";
import type { WorkspaceApi } from "../api/workspace";
import { ydocToScreenplay } from "../editor/model";
import type { Element } from "../engine";
import { readContent } from "../sync/copy";
import { characterList, sceneOutline } from "../ui/workspace/outline";
import { locationName, type ScriptAppearance } from "./profiles";

/** A screenplay in the project, as the story pages need it. */
export interface ProjectScreenplay {
  id: string;
  title: string;
  elements: Element[];
}

/**
 * A project's screenplays, read from their own content, so they are current
 * even before a screenplay's projection is saved, and on the desktop app.
 */
export async function projectScreenplays(api: WorkspaceApi, projectId: string): Promise<ProjectScreenplay[]> {
  const docs = (await api.listDocuments(projectId)).filter((d) => d.kind === "screenplay");
  const out: ProjectScreenplay[] = [];
  for (const d of docs) {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, await readContent(api, d.id));
      out.push({ id: d.id, title: d.title, elements: ydocToScreenplay(doc).elements });
    } finally {
      doc.destroy();
    }
  }
  return out;
}

/** Who speaks in the screenplays. Counts add up across them; the order is most speeches first. */
export function scriptCharacters(screenplays: readonly ProjectScreenplay[]): ScriptAppearance[] {
  const byName = new Map<string, ScriptAppearance & { speeches: number }>();
  for (const s of screenplays) {
    for (const c of characterList(s.elements)) {
      const a = byName.get(c.name) ?? { name: c.name, speeches: 0, scenes: 0, screenplays: [] };
      a.speeches += c.speeches;
      a.scenes += c.scenes;
      a.screenplays.push(s.title);
      byName.set(c.name, a);
    }
  }
  return [...byName.values()].sort((a, b) => b.speeches - a.speeches || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * Where the screenplays' scenes take place, by the location in their
 * headings. Counts add up across screenplays; the order is most scenes
 * first.
 */
export function scriptLocations(screenplays: readonly ProjectScreenplay[]): ScriptAppearance[] {
  const byName = new Map<string, ScriptAppearance>();
  for (const s of screenplays) {
    for (const heading of sceneHeadings(s)) {
      const name = locationName(heading);
      if (name === "") continue;
      const a = byName.get(name) ?? { name, scenes: 0, screenplays: [] };
      a.scenes++;
      if (!a.screenplays.includes(s.title)) a.screenplays.push(s.title);
      byName.set(name, a);
    }
  }
  return [...byName.values()].sort((a, b) => b.scenes - a.scenes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** A screenplay's scene headings, in order. */
export function sceneHeadings(screenplay: ProjectScreenplay): string[] {
  return sceneOutline(screenplay.elements).map((s) => s.heading);
}
