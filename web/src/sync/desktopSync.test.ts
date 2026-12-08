import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ApiError } from "../api/client";
import { BrowserWorkspace } from "../local/browserWorkspace";
import { MemoryStore } from "../local/browserStore";
import { readContent } from "./copy";
import { addToThisComputer, deleteSyncedDocument, notOnThisComputer, reconcileProject, syncProjectToAccount, type Linker, type SyncLinks } from "./desktopSync";

const workspace = () => new BrowserWorkspace(new MemoryStore(), {} as never);

/** Links kept in memory, as the sidecar keeps them on disk. */
function linker(remote: BrowserWorkspace): Linker & { state: SyncLinks } {
  const state: SyncLinks = { projects: {}, documents: {} };
  const copy = () => structuredClone(state);
  return {
    remote,
    state,
    links: async () => copy(),
    link: async (kind, id, remoteId) => { state[kind][id] = remoteId; return copy(); },
    unlink: async (kind, id) => { delete state[kind][id]; return copy(); },
  };
}

function update(text: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getText("t").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

async function text(ws: BrowserWorkspace, id: string): Promise<string> {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await readContent(ws, id));
  return doc.getText("t").toString();
}

describe("desktop sync", () => {
  it("syncs a project from this computer to the account", async () => {
    const local = workspace();
    const remote = workspace();
    const sync = linker(remote);
    const p = await local.createProject("Night Reel");
    const d = await local.createDocument(p.id, "Draft 1");
    await local.appendUpdate(d.id, update("FADE IN:"));

    const remoteId = await syncProjectToAccount(local, sync, p);
    expect(sync.state.projects[p.id]).toBe(remoteId);
    const [remoteDoc] = await remote.listDocuments(remoteId);
    expect(remoteDoc?.title).toBe("Draft 1");
    expect(sync.state.documents[d.id]).toBe(remoteDoc?.id);
    expect(await text(remote, remoteDoc!.id)).toBe("FADE IN:");
  });

  it("keeps each document's kind both ways", async () => {
    const local = workspace();
    const remote = workspace();
    const sync = linker(remote);
    const p = await local.createProject("Night Reel");
    await local.createDocument(p.id, "Draft 1");
    await local.createDocument(p.id, "Story", "story");
    const remoteId = await syncProjectToAccount(local, sync, p);
    const kinds = (docs: { title: string; kind: string }[]) => Object.fromEntries(docs.map((d) => [d.title, d.kind]));
    expect(kinds(await remote.listDocuments(remoteId))).toEqual({ "Draft 1": "screenplay", Story: "story" });

    await remote.createDocument(remoteId, "Characters", "story");
    await reconcileProject(local, sync, p.id, remoteId);
    expect(kinds(await local.listDocuments(p.id))).toEqual({ "Draft 1": "screenplay", Story: "story", Characters: "story" });
  });

  it("copies a new document once when two syncs of a project overlap", async () => {
    const local = workspace();
    const remote = workspace();
    const sync = linker(remote);
    const p = await local.createProject("Night Reel");
    const remoteId = await syncProjectToAccount(local, sync, p);
    await local.createDocument(p.id, "Draft 2");
    await remote.createDocument(remoteId, "Notes", "story");

    await Promise.all([reconcileProject(local, sync, p.id, remoteId), reconcileProject(local, sync, p.id, remoteId)]);
    expect((await remote.listDocuments(remoteId)).map((d) => d.title).sort()).toEqual(["Draft 2", "Notes"]);
    expect((await local.listDocuments(p.id)).map((d) => d.title).sort()).toEqual(["Draft 2", "Notes"]);
  });

  it("adds a project from the account to this computer", async () => {
    const local = workspace();
    const remote = workspace();
    const sync = linker(remote);
    const rp = await remote.createProject("Shared with me");
    const rd = await remote.createDocument(rp.id, "Their draft");
    await remote.appendUpdate(rd.id, update("INT. OFFICE"));
    expect(notOnThisComputer(await remote.listProjects(), sync.state)).toHaveLength(1);

    const localId = await addToThisComputer(local, sync, rp);
    expect(notOnThisComputer(await remote.listProjects(), sync.state)).toHaveLength(0);
    const [doc] = await local.listDocuments(localId);
    expect(doc?.title).toBe("Their draft");
    expect(await text(local, doc!.id)).toBe("INT. OFFICE");
  });

  it("brings documents made on either side into step", async () => {
    const local = workspace();
    const remote = workspace();
    const sync = linker(remote);
    const p = await local.createProject("Night Reel");
    const remoteId = await syncProjectToAccount(local, sync, p);

    const offline = await local.createDocument(p.id, "Written offline");
    const fromColleague = await remote.createDocument(remoteId, "From a colleague");
    const links = await reconcileProject(local, sync, p.id, remoteId);

    expect((await remote.listDocuments(remoteId)).map((d) => d.title).sort()).toEqual(["From a colleague", "Written offline"]);
    expect((await local.listDocuments(p.id)).map((d) => d.title).sort()).toEqual(["From a colleague", "Written offline"]);
    expect(Object.values(links.documents)).toContain(fromColleague.id);

    // Deleted on the server: deleted here too, and not brought back.
    await remote.deleteDocument(links.documents[offline.id]!);
    const after = await reconcileProject(local, sync, p.id, remoteId);
    expect(after.documents[offline.id]).toBeUndefined();
    expect((await local.listDocuments(p.id)).map((d) => d.title)).toEqual(["From a colleague"]);
    await reconcileProject(local, sync, p.id, remoteId);
    expect((await remote.listDocuments(remoteId)).map((d) => d.title)).toEqual(["From a colleague"]);
  });

  it("copies the images either side lacks, and leaves a server without images out", async () => {
    const local = workspace();
    const remote = workspace();
    const sync = linker(remote);
    const p = await local.createProject("Night Reel");
    const png = (body: string) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), body], { type: "image/png" });
    const here = await local.putImage(p.id, png("drawn here"));
    const remoteId = await syncProjectToAccount(local, sync, p);
    const there = await remote.putImage(remoteId, png("drawn there"));
    await reconcileProject(local, sync, p.id, remoteId);
    const hashes = (images: { hash: string }[]) => images.map((i) => i.hash).sort();
    expect(hashes(await local.listImages(p.id))).toEqual([here.hash, there.hash].sort());
    expect(hashes(await remote.listImages(remoteId))).toEqual([here.hash, there.hash].sort());

    // A server without image storage answers not_found; syncing goes on.
    remote.listImages = async () => { throw new ApiError(404, "not_found", "not available on this server"); };
    await local.putImage(p.id, png("drawn later"));
    await expect(reconcileProject(local, sync, p.id, remoteId)).resolves.toBeDefined();
    expect(await local.listImages(p.id)).toHaveLength(3);
  });

  it("deletes a synced document everywhere", async () => {
    const local = workspace();
    const remote = workspace();
    const sync = linker(remote);
    const p = await local.createProject("Night Reel");
    const d = await local.createDocument(p.id, "Draft");
    const remoteId = await syncProjectToAccount(local, sync, p);
    await deleteSyncedDocument(local, sync, await sync.links(), d.id);
    expect(await local.listDocuments(p.id)).toEqual([]);
    expect(await remote.listDocuments(remoteId)).toEqual([]);
    expect(sync.state.documents).toEqual({});
  });
});
