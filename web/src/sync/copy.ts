import { ApiError, fromBase64 } from "../api/client";
import type { WorkspaceApi } from "../api/workspace";

/** Reads a document's whole content from a workspace as one Yjs update. */
export async function readContent(from: WorkspaceApi, documentId: string): Promise<Uint8Array> {
  // Yjs loads only when content is copied, keeping the first page light.
  const [state, Y] = await Promise.all([from.getSyncState(documentId, 0), import("yjs")]);
  const doc = new Y.Doc();
  try {
    if (state.snapshot) Y.applyUpdate(doc, fromBase64(state.snapshot.state));
    for (const u of state.updates) Y.applyUpdate(doc, fromBase64(u.data));
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

/**
 * Copies a document's content into another document. Yjs merges updates,
 * so copying twice, or into a document that already has some of the
 * content, leaves one merged copy.
 */
export async function copyContent(from: WorkspaceApi, fromId: string, to: WorkspaceApi, toId: string): Promise<void> {
  const update = await readContent(from, fromId);
  // An empty document encodes as two zero bytes: nothing to send.
  if (update.length > 2) await to.appendUpdate(toId, update);
}

export interface CopiedImages {
  copied: number;
  /** Images the source has that the destination could not take, because it stores none. */
  left: number;
}

/**
 * Copies the images one copy of a project has and another lacks. Images
 * are named by their content, so copying one that is already there, or
 * copying again after an interruption, does no harm. A side that keeps no
 * images (a server without image storage, or one older than images)
 * answers not_found: nothing is copied to or from it.
 */
export async function copyImages(from: WorkspaceApi, fromProject: string, to: WorkspaceApi, toProject: string): Promise<CopiedImages> {
  const listed = async (api: WorkspaceApi, project: string) => {
    try {
      return await api.listImages(project);
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_found") return undefined;
      throw e;
    }
  };
  const [source, destination] = await Promise.all([listed(from, fromProject), listed(to, toProject)]);
  if (!source) return { copied: 0, left: 0 };
  if (!destination) return { copied: 0, left: source.length };
  const have = new Set(destination.map((i) => i.hash));
  let copied = 0;
  for (const image of source) {
    if (have.has(image.hash)) continue;
    await to.putImage(toProject, await from.getImage(fromProject, image.hash));
    copied++;
  }
  return { copied, left: 0 };
}
