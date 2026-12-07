import * as Y from "yjs";
import type { WorkspaceApi } from "../api/workspace";
import { ydocToScreenplay } from "../editor/model";
import { readContent } from "../sync/copy";
import { characterList } from "../ui/workspace/outline";
import type { ScriptAppearance } from "./characters";

/**
 * Who speaks in a project's screenplays, read from the screenplays' own
 * content, so it is current even before a screenplay's projection is saved.
 * Counts add up across screenplays; the order is most speeches first.
 */
export async function scriptCharacters(api: WorkspaceApi, projectId: string): Promise<ScriptAppearance[]> {
  const docs = (await api.listDocuments(projectId)).filter((d) => d.kind === "screenplay");
  const byName = new Map<string, ScriptAppearance>();
  for (const d of docs) {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, await readContent(api, d.id));
      for (const c of characterList(ydocToScreenplay(doc).elements)) {
        const a = byName.get(c.name) ?? { name: c.name, speeches: 0, scenes: 0, screenplays: [] };
        a.speeches += c.speeches;
        a.scenes += c.scenes;
        a.screenplays.push(d.title);
        byName.set(c.name, a);
      }
    } finally {
      doc.destroy();
    }
  }
  return [...byName.values()].sort((a, b) => b.speeches - a.speeches || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
