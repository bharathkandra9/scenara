import { ApiClient, ApiError, type Project, type Transport } from "../api/client";
import type { components } from "../api/desktop-sync";
import type { WorkspaceApi } from "../api/workspace";
import { copyContent, copyImages } from "./copy";

// The desktop's connection to a SCENARA server, through the sidecar
// (api/desktop-sync.yaml, ADR 0006). Projects stay on this computer; the
// ones the person chooses are also kept in the account, linked by id, and
// their documents sync with both while open.

export type SyncAccount = components["schemas"]["SyncAccount"];
export type SyncLinks = components["schemas"]["SyncLinks"];

const prefix = "/sync/v1";

export class DesktopSyncClient {
  /** The server's API, through the sidecar, which adds the session. */
  readonly remote: ApiClient;

  constructor(private readonly transport: Transport) {
    this.remote = new ApiClient({ fetch: (path, init) => transport.fetch(`${prefix}/remote${path}`, init) });
  }

  account(): Promise<SyncAccount> {
    return this.json("GET", "/account");
  }

  async signIn(server: string): Promise<string> {
    return (await this.json<{ authorizeUrl: string }>("POST", "/account/sign-in", { server })).authorizeUrl;
  }

  async cancelSignIn(): Promise<void> {
    await this.json("DELETE", "/account/sign-in");
  }

  async signOut(): Promise<void> {
    await this.json("POST", "/account/sign-out");
  }

  links(): Promise<SyncLinks> {
    return this.json("GET", "/links");
  }

  link(kind: "projects" | "documents", id: string, remoteId: string): Promise<SyncLinks> {
    return this.json("PUT", `/links/${kind}/${encodeURIComponent(id)}`, { remoteId });
  }

  unlink(kind: "projects" | "documents", id: string): Promise<SyncLinks> {
    return this.json("DELETE", `/links/${kind}/${encodeURIComponent(id)}`);
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.transport.fetch(prefix + path, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
      });
    } catch (e) {
      throw new ApiError(0, "network_error", e instanceof Error ? e.message : "the app's local service cannot be reached");
    }
    if (!response.ok) {
      let code = "unexpected_response";
      let message = `request failed with status ${response.status}`;
      try {
        const err = (await response.json()) as { error: { code: string; message: string } };
        ({ code, message } = err.error);
      } catch {
        // keep the generic message
      }
      throw new ApiError(response.status, code as never, message);
    }
    return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
  }
}

/** What reconciling needs: the links, and the server's API. */
export interface Linker {
  readonly remote: WorkspaceApi;
  links(): Promise<SyncLinks>;
  link(kind: "projects" | "documents", id: string, remoteId: string): Promise<SyncLinks>;
  unlink(kind: "projects" | "documents", id: string): Promise<SyncLinks>;
}

/** Where a linked local id lives on the server, if anywhere. */
export function remoteIdOf(links: SyncLinks | undefined, kind: keyof SyncLinks, localId: string): string | undefined {
  return links?.[kind][localId];
}

/** Server projects not yet on this computer. */
export function notOnThisComputer(remote: Project[], links: SyncLinks): Project[] {
  const linked = new Set(Object.values(links.projects));
  return remote.filter((p) => !linked.has(p.id));
}

/**
 * Brings a linked project's documents into step: documents made on this
 * computer are created on the server, and the server's on this computer,
 * with their content copied across, as are images either side lacks. A synced document deleted on the
 * server is deleted here too, as deletions are part of syncing (deleting
 * one here deletes it on the server: see deleteSyncedDocument). Content of
 * documents already linked syncs when they are opened.
 */
export function reconcileProject(
  local: WorkspaceApi,
  sync: Linker,
  localProjectId: string,
  remoteProjectId: string,
): Promise<SyncLinks> {
  // One at a time per project: each run reads the links when it starts, so
  // two at once could both copy the same new document.
  const previous = reconciling.get(localProjectId) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => reconcileOnce(local, sync, localProjectId, remoteProjectId));
  reconciling.set(localProjectId, run);
  void run.catch(() => undefined).finally(() => {
    if (reconciling.get(localProjectId) === run) reconciling.delete(localProjectId);
  });
  return run;
}

const reconciling = new Map<string, Promise<SyncLinks>>();

async function reconcileOnce(
  local: WorkspaceApi,
  sync: Linker,
  localProjectId: string,
  remoteProjectId: string,
): Promise<SyncLinks> {
  const remote = sync.remote;
  let links = await sync.links();
  const [localDocs, remoteDocs] = await Promise.all([local.listDocuments(localProjectId), remote.listDocuments(remoteProjectId)]);
  const remoteIds = new Set(remoteDocs.map((d) => d.id));
  const linkedRemote = new Set<string>();

  for (const doc of localDocs) {
    const remoteId = links.documents[doc.id];
    if (remoteId && remoteIds.has(remoteId)) {
      linkedRemote.add(remoteId);
    } else if (remoteId) {
      await local.deleteDocument(doc.id); // deleted on the server
      links = await sync.unlink("documents", doc.id);
    } else {
      const created = await remote.createDocument(remoteProjectId, doc.title, doc.kind);
      links = await sync.link("documents", doc.id, created.id);
      linkedRemote.add(created.id);
      await copyContent(local, doc.id, remote, created.id);
    }
  }
  for (const doc of remoteDocs) {
    if (linkedRemote.has(doc.id)) continue;
    const created = await local.createDocument(localProjectId, doc.title, doc.kind);
    links = await sync.link("documents", created.id, doc.id);
    await copyContent(remote, doc.id, local, created.id);
  }
  // Images go both ways. A server that stores none is left out; the
  // images stay on this computer.
  await copyImages(local, localProjectId, remote, remoteProjectId);
  await copyImages(remote, remoteProjectId, local, localProjectId);
  return links;
}

/** Starts keeping a project from this computer in the account. */
export async function syncProjectToAccount(local: WorkspaceApi, sync: Linker, project: Project): Promise<string> {
  const created = await sync.remote.createProject(project.title);
  await sync.link("projects", project.id, created.id);
  await reconcileProject(local, sync, project.id, created.id);
  return created.id;
}

/** Puts a project from the account on this computer, kept in sync. */
export async function addToThisComputer(local: WorkspaceApi, sync: Linker, project: Project): Promise<string> {
  const created = await local.createProject(project.title);
  await sync.link("projects", created.id, project.id);
  await reconcileProject(local, sync, created.id, project.id);
  return created.id;
}

/**
 * Deletes a document here and, if it is synced, on the server, so it does
 * not come back on the next reconcile. A server copy that is already gone
 * is not an error.
 */
export async function deleteSyncedDocument(local: WorkspaceApi, sync: Linker | undefined, links: SyncLinks | undefined, documentId: string): Promise<void> {
  const remoteId = links?.documents[documentId];
  if (sync && remoteId) {
    try {
      await sync.remote.deleteDocument(remoteId);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "not_found")) throw e;
    }
    await sync.unlink("documents", documentId);
  }
  await local.deleteDocument(documentId);
}

/**
 * Removes a project from this computer. If it is synced, it stops syncing
 * and the account's copy stays, for this person and everyone it is shared with.
 */
export async function removeFromThisComputer(local: WorkspaceApi, sync: Linker | undefined, links: SyncLinks | undefined, projectId: string): Promise<void> {
  if (sync && links?.projects[projectId]) {
    for (const doc of await local.listDocuments(projectId)) {
      if (links.documents[doc.id]) await sync.unlink("documents", doc.id);
    }
    await sync.unlink("projects", projectId);
  }
  await local.deleteProject(projectId);
}
