import { fromBase64 } from "../api/client";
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
