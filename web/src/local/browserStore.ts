import * as Y from "yjs";
import type { DocumentKind } from "../api/client";

// Storage for the browser workspace: projects, documents and each
// document's content as one merged Yjs update, in IndexedDB. MemoryStore
// does the same in memory, for tests.

export interface StoredProject {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Set once the project has been created in the account (moveToAccount). */
  movedTo?: string;
}

export interface StoredDocument {
  id: string;
  projectId: string;
  /** Missing on documents stored before there were other kinds: screenplays. */
  kind?: DocumentKind;
  title: string;
  createdAt: string;
  updatedAt: string;
  movedTo?: string;
  /** Set once the content has been copied to movedTo. */
  contentMoved?: boolean;
}

export interface StoredContent {
  documentId: string;
  /** How many updates have been merged in: the sync cursor. */
  seq: number;
  state: Uint8Array;
}

export interface StoredImage {
  projectId: string;
  hash: string;
  contentType: string;
  data: Uint8Array;
}

export interface BrowserStore {
  projects(): Promise<StoredProject[]>;
  project(id: string): Promise<StoredProject | undefined>;
  putProject(p: StoredProject): Promise<void>;
  /** Deletes a project with its documents, their content and its images. */
  deleteProject(id: string): Promise<void>;
  documents(projectId: string): Promise<StoredDocument[]>;
  document(id: string): Promise<StoredDocument | undefined>;
  putDocument(d: StoredDocument): Promise<void>;
  deleteDocument(id: string): Promise<void>;
  content(documentId: string): Promise<StoredContent | undefined>;
  /** Merges an update into a document's content, atomically, returning the new seq. */
  appendContent(documentId: string, update: Uint8Array): Promise<number>;
  images(projectId: string): Promise<StoredImage[]>;
  image(projectId: string, hash: string): Promise<StoredImage | undefined>;
  putImage(image: StoredImage): Promise<void>;
}

function merged(prev: StoredContent | undefined, documentId: string, update: Uint8Array): StoredContent {
  return prev
    ? { documentId, seq: prev.seq + 1, state: Y.mergeUpdates([prev.state, update]) }
    : { documentId, seq: 1, state: update };
}

export class MemoryStore implements BrowserStore {
  private readonly p = new Map<string, StoredProject>();
  private readonly d = new Map<string, StoredDocument>();
  private readonly c = new Map<string, StoredContent>();
  private readonly i = new Map<string, StoredImage>();

  async projects() { return [...this.p.values()].map((x) => ({ ...x })); }
  async project(id: string) { const x = this.p.get(id); return x && { ...x }; }
  async putProject(x: StoredProject) { this.p.set(x.id, { ...x }); }
  async deleteProject(id: string) {
    for (const doc of await this.documents(id)) await this.deleteDocument(doc.id);
    for (const [key, image] of this.i) if (image.projectId === id) this.i.delete(key);
    this.p.delete(id);
  }
  async documents(projectId: string) { return [...this.d.values()].filter((x) => x.projectId === projectId).map((x) => ({ ...x })); }
  async document(id: string) { const x = this.d.get(id); return x && { ...x }; }
  async putDocument(x: StoredDocument) { this.d.set(x.id, { ...x }); }
  async deleteDocument(id: string) { this.d.delete(id); this.c.delete(id); }
  async content(id: string) { return this.c.get(id); }
  async appendContent(id: string, update: Uint8Array) {
    const next = merged(this.c.get(id), id, update);
    this.c.set(id, next);
    return next.seq;
  }
  async images(projectId: string) { return [...this.i.values()].filter((x) => x.projectId === projectId); }
  async image(projectId: string, hash: string) { return this.i.get(`${projectId}/${hash}`); }
  async putImage(x: StoredImage) { this.i.set(`${x.projectId}/${x.hash}`, { ...x }); }
}

const dbName = "scenara-browser-workspace";
// 2 added images.
const dbVersion = 2;

/** Promise wrapper for one IndexedDB request. */
function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class IndexedDbStore implements BrowserStore {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(): Promise<IndexedDbStore> {
    const request = indexedDB.open(dbName, dbVersion);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1) {
        db.createObjectStore("projects", { keyPath: "id" });
        db.createObjectStore("documents", { keyPath: "id" }).createIndex("byProject", "projectId");
        db.createObjectStore("contents", { keyPath: "documentId" });
      }
      if (event.oldVersion < 2) {
        db.createObjectStore("images", { keyPath: ["projectId", "hash"] }).createIndex("byProject", "projectId");
      }
    };
    const db = await done(request);
    // Ask the browser not to clear this storage under pressure; it may say no.
    void navigator.storage?.persist?.().catch(() => false);
    return new IndexedDbStore(db);
  }

  private store(name: string, mode: IDBTransactionMode = "readonly") {
    return this.db.transaction(name, mode).objectStore(name);
  }

  projects() { return done(this.store("projects").getAll() as IDBRequest<StoredProject[]>); }
  project(id: string) { return done(this.store("projects").get(id) as IDBRequest<StoredProject | undefined>); }
  async putProject(p: StoredProject) { await done(this.store("projects", "readwrite").put(p)); }

  async deleteProject(id: string) {
    const tx = this.db.transaction(["projects", "documents", "contents", "images"], "readwrite");
    const docs = await done(tx.objectStore("documents").index("byProject").getAllKeys(id));
    for (const key of docs) {
      tx.objectStore("documents").delete(key);
      tx.objectStore("contents").delete(key);
    }
    for (const key of await done(tx.objectStore("images").index("byProject").getAllKeys(id))) tx.objectStore("images").delete(key);
    tx.objectStore("projects").delete(id);
    await finished(tx);
  }

  documents(projectId: string) {
    return done(this.store("documents").index("byProject").getAll(projectId) as IDBRequest<StoredDocument[]>);
  }
  document(id: string) { return done(this.store("documents").get(id) as IDBRequest<StoredDocument | undefined>); }
  async putDocument(d: StoredDocument) { await done(this.store("documents", "readwrite").put(d)); }

  async deleteDocument(id: string) {
    const tx = this.db.transaction(["documents", "contents"], "readwrite");
    tx.objectStore("documents").delete(id);
    tx.objectStore("contents").delete(id);
    await finished(tx);
  }

  content(id: string) { return done(this.store("contents").get(id) as IDBRequest<StoredContent | undefined>); }

  async appendContent(id: string, update: Uint8Array): Promise<number> {
    // Read and write in one transaction, so two tabs cannot lose an update.
    const tx = this.db.transaction("contents", "readwrite");
    const contents = tx.objectStore("contents");
    const next = merged(await done(contents.get(id) as IDBRequest<StoredContent | undefined>), id, update);
    contents.put(next);
    await finished(tx);
    return next.seq;
  }

  images(projectId: string) {
    return done(this.store("images").index("byProject").getAll(projectId) as IDBRequest<StoredImage[]>);
  }
  image(projectId: string, hash: string) {
    return done(this.store("images").get([projectId, hash]) as IDBRequest<StoredImage | undefined>);
  }
  async putImage(image: StoredImage) { await done(this.store("images", "readwrite").put(image)); }
}
