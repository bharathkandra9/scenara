import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ApiError, type DocumentMeta, type ImageInfo, type Project, type SyncState } from "../api/client";
import type { WorkspaceApi } from "../api/workspace";
import { readContent } from "../sync/copy";
import { MemoryStore } from "./browserStore";
import { BrowserWorkspace } from "./browserWorkspace";
import { movedPath, moveToAccount } from "./moveToAccount";

const conversions = {
  importFountain: async () => ({ elements: [] }),
  exportFountain: async () => "",
  statistics: async () => { throw new Error("unused"); },
} as never;

function textUpdate(text: string, base?: Uint8Array): Uint8Array {
  const doc = new Y.Doc();
  if (base) Y.applyUpdate(doc, base);
  const before = Y.encodeStateVector(doc);
  doc.getText("t").insert(doc.getText("t").length, text);
  return Y.encodeStateAsUpdate(doc, before);
}

function png(body: string): Blob {
  return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), body], { type: "image/png" });
}

function text(update: Uint8Array): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return doc.getText("t").toString();
}

describe("BrowserWorkspace", () => {
  it("keeps projects, documents and content in the browser", async () => {
    const ws = new BrowserWorkspace(new MemoryStore(), conversions);
    const p = await ws.createProject("  Night Reel ");
    expect(p).toMatchObject({ title: "Night Reel", role: "owner" });
    const d = await ws.createDocument(p.id, "Draft 1");
    expect(await ws.listDocuments(p.id)).toEqual([d]);

    const first = textUpdate("Hello");
    expect(await ws.appendUpdate(d.id, first)).toBe(1);
    expect(await ws.appendUpdate(d.id, textUpdate(", world", first))).toBe(2);
    expect(text(await readContent(ws, d.id))).toBe("Hello, world");

    const caughtUp = await ws.getSyncState(d.id, 2);
    expect(caughtUp).toEqual({ snapshot: null, updates: [], latestSeq: 2 });

    await ws.renameProject(p.id, "Day Reel");
    expect((await ws.getProject(p.id)).title).toBe("Day Reel");
    await ws.deleteProject(p.id);
    await expect(ws.getDocument(d.id)).rejects.toMatchObject({ code: "not_found" });
    expect(await ws.isEmpty()).toBe(true);
  });

  it("keeps images by their hash, and drops them with their project", async () => {
    const ws = new BrowserWorkspace(new MemoryStore(), conversions);
    const p = await ws.createProject("Night Reel");
    const info = await ws.putImage(p.id, png("frame one"));
    expect(info).toMatchObject({ contentType: "image/png", size: 8 + 9 });
    expect(info.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await ws.putImage(p.id, png("frame one"))).toEqual(info);
    expect(await ws.listImages(p.id)).toEqual([info]);
    const back = await ws.getImage(p.id, info.hash);
    expect(back.type).toBe("image/png");
    expect(new TextDecoder().decode((await back.arrayBuffer()).slice(8))).toBe("frame one");

    await expect(ws.putImage(p.id, new Blob(["<svg/>"]))).rejects.toMatchObject({ code: "invalid_request" });
    await expect(ws.putImage(p.id, png("x".repeat(5 * 1024 * 1024)))).rejects.toMatchObject({ code: "body_too_large" });
    await expect(ws.getImage(p.id, "0".repeat(64))).rejects.toMatchObject({ code: "not_found" });
    await ws.deleteProject(p.id);
    expect(await ws.store.images(p.id)).toEqual([]);
  });

  it("refuses empty titles and sharing", async () => {
    const ws = new BrowserWorkspace(new MemoryStore(), conversions);
    await expect(ws.createProject("  ")).rejects.toBeInstanceOf(ApiError);
    expect(() => ws.listMembers()).toThrow(/sign in/);
  });
});

/** An account that records what it was sent, and can fail on cue. */
class FakeAccount implements Partial<WorkspaceApi> {
  projects: Project[] = [];
  docs: DocumentMeta[] = [];
  content = new Map<string, Uint8Array[]>();
  failOnDocument = -1;
  /** Undefined: a server that stores no images. */
  images: Map<string, Blob> | undefined = new Map();
  private created = 0;

  async listImages(): Promise<ImageInfo[]> {
    if (!this.images) throw new ApiError(404, "not_found", "not available on this server");
    return [...this.images.keys()].map((hash) => ({ hash, size: 1 }));
  }
  async putImage(_project: string, image: Blob): Promise<ImageInfo> {
    const hash = String(this.images!.size);
    this.images!.set(hash, image);
    return { hash, size: image.size };
  }

  async createProject(title: string) {
    const p = { id: `rp${this.projects.length + 1}`, title, createdAt: "", updatedAt: "", role: "owner" as const };
    this.projects.push(p);
    return p;
  }
  async createDocument(projectId: string, title: string) {
    if (this.created++ === this.failOnDocument) throw new Error("network down");
    const d = { id: `rd${this.docs.length + 1}`, projectId, kind: "screenplay" as const, title, createdAt: "", updatedAt: "" };
    this.docs.push(d);
    return d;
  }
  async appendUpdate(id: string, update: Uint8Array) {
    this.content.set(id, [...(this.content.get(id) ?? []), update]);
    return 1;
  }
  async getSyncState(): Promise<SyncState> { throw new Error("unused"); }
}

describe("moveToAccount", () => {
  async function browserWithWork() {
    const ws = new BrowserWorkspace(new MemoryStore(), conversions);
    const p = await ws.createProject("Night Reel");
    const a = await ws.createDocument(p.id, "Draft 1");
    const b = await ws.createDocument(p.id, "Draft 2");
    await ws.appendUpdate(a.id, textUpdate("INT. BOOTH"));
    return { ws, p, a, b };
  }

  it("moves projects, documents and content, then clears the browser", async () => {
    const { ws, p, a } = await browserWithWork();
    const account = new FakeAccount();
    const progress: number[] = [];
    const moved = await moveToAccount(ws, account as never, ({ done }) => progress.push(done));

    expect(account.projects.map((x) => x.title)).toEqual(["Night Reel"]);
    expect(account.docs.map((x) => x.title)).toEqual(["Draft 1", "Draft 2"]);
    expect(text(account.content.get("rd1")![0]!)).toBe("INT. BOOTH");
    expect(account.content.has("rd2")).toBe(false); // empty: nothing to send
    expect(progress).toEqual([0, 1, 2, 3]);
    expect(await ws.isEmpty()).toBe(true);
    expect(movedPath(`/projects/${p.id}/documents/${a.id}`, moved)).toBe("/projects/rp1/documents/rd1");
  });

  it("carries on after an interruption without duplicating anything", async () => {
    const { ws } = await browserWithWork();
    const account = new FakeAccount();
    account.failOnDocument = 1; // the second document fails
    await expect(moveToAccount(ws, account as never)).rejects.toThrow("network down");
    expect(await ws.isEmpty()).toBe(false);

    await moveToAccount(ws, account as never);
    expect(account.projects).toHaveLength(1);
    expect(account.docs.map((x) => x.title)).toEqual(["Draft 1", "Draft 2"]);
    expect(account.content.get("rd1")).toHaveLength(1);
    expect(await ws.isEmpty()).toBe(true);
  });

  it("takes the images along", async () => {
    const { ws, p } = await browserWithWork();
    await ws.putImage(p.id, png("a frame"));
    const account = new FakeAccount();
    await moveToAccount(ws, account as never);
    expect(account.images!.size).toBe(1);
    expect(await ws.isEmpty()).toBe(true);
  });

  it("keeps a project with images in the browser if the server can't store them", async () => {
    const { ws, p } = await browserWithWork();
    await ws.putImage(p.id, png("a frame"));
    const account = new FakeAccount();
    account.images = undefined;
    await expect(moveToAccount(ws, account as never)).rejects.toThrow(/can't store images/);
    expect(await ws.isEmpty()).toBe(false);
    expect(await ws.listImages(p.id)).toHaveLength(1);
  });
});
