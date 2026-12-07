import type { WorkspaceApi } from "../api/workspace";
import { ApiError } from "../api/client";
import { copyContent, copyImages } from "../sync/copy";
import type { BrowserWorkspace } from "./browserWorkspace";

/** Where each moved project and document now lives in the account. */
export interface MovedIds {
  projects: Map<string, string>;
  documents: Map<string, string>;
}

export interface MoveProgress {
  done: number;
  total: number;
}

/**
 * Moves everything made in this browser into the signed-in account, then
 * removes it from the browser. Each step is recorded as it completes, so if
 * the move is interrupted, running it again carries on without making
 * duplicates; copying content again is harmless, as Yjs merges it.
 */
export async function moveToAccount(
  browser: BrowserWorkspace,
  account: WorkspaceApi,
  onProgress: (p: MoveProgress) => void = () => {},
): Promise<MovedIds> {
  const store = browser.store;
  const moved: MovedIds = { projects: new Map(), documents: new Map() };
  const projects = (await store.projects()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const documents = new Map(await Promise.all(projects.map(async (p) => [p.id, await store.documents(p.id)] as const)));
  const total = [...documents.values()].reduce((n, docs) => n + docs.length, 0) + projects.length;
  let done = 0;
  onProgress({ done, total });

  for (const project of projects) {
    let remoteProject = project.movedTo;
    if (!remoteProject) {
      remoteProject = (await account.createProject(project.title)).id;
      await store.putProject({ ...project, movedTo: remoteProject });
    }
    moved.projects.set(project.id, remoteProject);
    onProgress({ done: ++done, total });

    const docs = (documents.get(project.id) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const doc of docs) {
      let current = doc;
      if (!current.movedTo) {
        current = { ...current, movedTo: (await account.createDocument(remoteProject, doc.title, doc.kind ?? "screenplay")).id };
        await store.putDocument(current);
      }
      if (!current.contentMoved) {
        await copyContent(browser, doc.id, account, current.movedTo!);
        await store.putDocument({ ...current, contentMoved: true });
      }
      moved.documents.set(doc.id, current.movedTo!);
      onProgress({ done: ++done, total });
    }
    // The project leaves the browser below, so its images must have gone first.
    if ((await copyImages(browser, project.id, account, remoteProject)).left > 0) {
      throw new ApiError(507, "unexpected_response",
        `“${project.title}” has storyboard images, and this server can't store images, so they would be lost. ` +
          "The project is still in this browser. Ask whoever runs the server to set up image storage, then try again.");
    }
    await store.deleteProject(project.id);
  }
  return moved;
}

/** Rewrites an app path that names moved projects or documents. */
export function movedPath(path: string, moved: MovedIds): string {
  return path
    .split("/")
    .map((part) => moved.projects.get(part) ?? moved.documents.get(part) ?? part)
    .join("/");
}
