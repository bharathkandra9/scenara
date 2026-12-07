import { ApiError, toBase64, type DocumentKind, type DocumentMeta, type Me, type Project, type SyncState } from "../api/client";
import type { Conversions, WorkspaceApi } from "../api/workspace";
import type { BrowserStore, StoredDocument, StoredProject } from "./browserStore";

// The workspace of someone using the web app without an account (ADR 0006):
// the same calls as the server's API, answered from this browser's storage.
// Nothing leaves the browser except the stateless conversions (Fountain,
// statistics), which the server answers without storing anything.

const notFound = (what: string) => new ApiError(404, "not_found", `${what} not found`);

function toProject(p: StoredProject): Project {
  return { id: p.id, title: p.title, createdAt: p.createdAt, updatedAt: p.updatedAt, role: "owner" };
}

function toDocument(d: StoredDocument): DocumentMeta {
  return { id: d.id, projectId: d.projectId, kind: d.kind ?? "screenplay", title: d.title, createdAt: d.createdAt, updatedAt: d.updatedAt };
}

function checkTitle(title: string): string {
  const t = title.trim();
  if (t === "" || t.length > 200) throw new ApiError(400, "invalid_request", "a title needs 1 to 200 characters");
  return t;
}

export class BrowserWorkspace implements WorkspaceApi {
  constructor(
    readonly store: BrowserStore,
    private readonly conversions: Conversions,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async me(): Promise<Me> {
    return { user: null, accounts: false, live: false };
  }

  // Sharing needs an account.
  listMembers(): never { throw new ApiError(403, "forbidden", "sign in to share projects"); }
  setMember(): never { throw new ApiError(403, "forbidden", "sign in to share projects"); }
  removeMember(): never { throw new ApiError(403, "forbidden", "sign in to share projects"); }

  async listProjects(): Promise<Project[]> {
    const all = await this.store.projects();
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(toProject);
  }

  async createProject(title: string): Promise<Project> {
    const at = this.now().toISOString();
    const p: StoredProject = { id: crypto.randomUUID(), title: checkTitle(title), createdAt: at, updatedAt: at };
    await this.store.putProject(p);
    return toProject(p);
  }

  async getProject(id: string): Promise<Project> {
    return toProject(await this.project(id));
  }

  async renameProject(id: string, title: string): Promise<Project> {
    const p = { ...(await this.project(id)), title: checkTitle(title), updatedAt: this.now().toISOString() };
    await this.store.putProject(p);
    return toProject(p);
  }

  async deleteProject(id: string): Promise<void> {
    await this.project(id);
    await this.store.deleteProject(id);
  }

  async listDocuments(projectId: string): Promise<DocumentMeta[]> {
    await this.project(projectId);
    const docs = await this.store.documents(projectId);
    return docs.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(toDocument);
  }

  async createDocument(projectId: string, title: string, kind: DocumentKind = "screenplay"): Promise<DocumentMeta> {
    const project = await this.project(projectId);
    const at = this.now().toISOString();
    const d: StoredDocument = { id: crypto.randomUUID(), projectId, kind, title: checkTitle(title), createdAt: at, updatedAt: at };
    await this.store.putDocument(d);
    await this.store.putProject({ ...project, updatedAt: at });
    return toDocument(d);
  }

  async getDocument(id: string): Promise<DocumentMeta> {
    return toDocument(await this.document(id));
  }

  async renameDocument(id: string, title: string): Promise<DocumentMeta> {
    const d = { ...(await this.document(id)), title: checkTitle(title), updatedAt: this.now().toISOString() };
    await this.store.putDocument(d);
    return toDocument(d);
  }

  async deleteDocument(id: string): Promise<void> {
    await this.document(id);
    await this.store.deleteDocument(id);
  }

  /**
   * The content is kept merged, so a caller behind the latest seq gets all
   * of it as a snapshot; applying state it already has changes nothing.
   */
  async getSyncState(documentId: string, after = 0): Promise<SyncState> {
    await this.document(documentId);
    const content = await this.store.content(documentId);
    if (!content || after >= content.seq) return { snapshot: null, updates: [], latestSeq: content?.seq ?? 0 };
    return {
      snapshot: { seqThrough: content.seq, state: toBase64(content.state), createdAt: this.now().toISOString() },
      updates: [],
      latestSeq: content.seq,
    };
  }

  async appendUpdate(documentId: string, update: Uint8Array): Promise<number> {
    const d = await this.document(documentId);
    const seq = await this.store.appendContent(documentId, update);
    const at = this.now().toISOString();
    await this.store.putDocument({ ...d, updatedAt: at });
    const p = await this.store.project(d.projectId);
    if (p) await this.store.putProject({ ...p, updatedAt: at });
    return seq;
  }

  // The content is always compacted, and the projection only serves
  // server-side features.
  async compact(): Promise<void> {}
  async putProjection(): Promise<void> {}

  importFountain(text: string) { return this.conversions.importFountain(text); }
  exportFountain(...args: Parameters<Conversions["exportFountain"]>) { return this.conversions.exportFountain(...args); }
  importFdx(text: string) { return this.conversions.importFdx(text); }
  exportFdx(...args: Parameters<Conversions["exportFdx"]>) { return this.conversions.exportFdx(...args); }
  statistics(...args: Parameters<Conversions["statistics"]>) { return this.conversions.statistics(...args); }

  /**
   * Whether anything is waiting to be moved to an account. A project stays
   * here, visible, until moveToAccount has moved all of it.
   */
  async isEmpty(): Promise<boolean> {
    return (await this.store.projects()).length === 0;
  }

  private async project(id: string): Promise<StoredProject> {
    const p = await this.store.project(id);
    if (!p) throw notFound("project");
    return p;
  }

  private async document(id: string): Promise<StoredDocument> {
    const d = await this.store.document(id);
    if (!d) throw notFound("document");
    return d;
  }
}
