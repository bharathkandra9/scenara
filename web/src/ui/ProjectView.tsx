import { useState } from "react";
import * as Y from "yjs";
import type { ApiClient } from "../api/client";
import { writeScreenplay } from "../editor/model";
import type { Platform } from "../platform";
import { TitleForm } from "./TitleForm";
import { errorMessage, useAsync } from "./useAsync";

export const fountainFilter = { name: "Fountain screenplay", extensions: ["fountain", "txt"] };

export interface ProjectViewProps {
  api: ApiClient;
  platform: Platform;
  projectId: string;
  onBack: () => void;
  onOpen: (documentId: string) => void;
}

export function ProjectView({ api, platform, projectId, onBack, onOpen }: ProjectViewProps) {
  const [data, reload] = useAsync(
    async () => ({ project: await api.getProject(projectId), documents: await api.listDocuments(projectId) }),
    [api, projectId],
  );
  const [error, setError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();

  const run = async (action: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await action();
      reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const importFountain = () =>
    run(async () => {
      const file = await platform.openTextFile(fountainFilter);
      if (!file) return;
      const screenplay = await api.importFountain(file.text);
      const title = file.name.replace(/\.(fountain|txt)$/i, "") || "Imported screenplay";
      const doc = await api.createDocument(projectId, title);
      // The imported screenplay becomes the document's first Yjs update.
      const ydoc = new Y.Doc();
      writeScreenplay(ydoc, screenplay);
      await api.appendUpdate(doc.id, Y.encodeStateAsUpdate(ydoc));
      ydoc.destroy();
      onOpen(doc.id);
    });

  return (
    <main className="list-view">
      <nav>
        <button className="subtle" onClick={onBack}>← Projects</button>
      </nav>
      {data.status === "loading" && <p className="muted">Loading…</p>}
      {data.status === "failed" && <p className="error" role="alert">{errorMessage(data.error)}</p>}
      {data.status === "ready" && (
        <>
          <header>
            <h1>{data.value.project.title}</h1>
          </header>
          <div className="actions">
            <TitleForm label="New screenplay title" onSubmit={(title) => run(async () => onOpen((await api.createDocument(projectId, title)).id))} />
            <button onClick={importFountain}>Import Fountain…</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {data.value.documents.length === 0 && <p className="muted">No documents yet.</p>}
          <ul className="items">
            {data.value.documents.map((d) => (
              <li key={d.id}>
                <button className="item-open" onClick={() => onOpen(d.id)}>
                  <span className="item-title">{d.title}</span>
                  <span className="muted">Updated {new Date(d.updatedAt).toLocaleString()}</span>
                </button>
                {confirmDelete === d.id ? (
                  <span className="confirm">
                    Delete this document and its history?
                    <button className="danger" onClick={() => run(() => api.deleteDocument(d.id))}>Delete</button>
                    <button onClick={() => setConfirmDelete(undefined)}>Keep</button>
                  </span>
                ) : (
                  <button className="subtle" onClick={() => setConfirmDelete(d.id)}>Delete…</button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
