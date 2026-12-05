import { useState } from "react";
import * as Y from "yjs";
import type { ApiClient, DocumentMeta, Me, Project } from "../api/client";
import { writeScreenplay } from "../editor/model";
import type { Platform } from "../platform";
import { MembersPanel } from "./MembersPanel";
import { TitleForm } from "./TitleForm";
import { errorMessage, useAsync } from "./useAsync";

export const fountainFilter = { name: "Fountain screenplay", extensions: ["fountain", "txt"] };

export interface ProjectViewProps {
  api: ApiClient;
  platform: Platform;
  me: Me;
  projectId: string;
  onBack: () => void;
  onOpen: (documentId: string) => void;
}

export function ProjectView({ api, platform, me, projectId, onBack, onOpen }: ProjectViewProps) {
  const [data, reload] = useAsync(
    async () => ({ project: await api.getProject(projectId), documents: await api.listDocuments(projectId) }),
    [api, projectId],
  );
  return (
    <main className="list-view">
      <nav>
        <button className="subtle" onClick={onBack}>← Projects</button>
      </nav>
      {data.status === "loading" && <p className="muted">Loading…</p>}
      {data.status === "failed" && <p className="error" role="alert">{errorMessage(data.error)}</p>}
      {data.status === "ready" && (
        <ProjectContents
          api={api} platform={platform} me={me} project={data.value.project} documents={data.value.documents}
          reload={reload} onBack={onBack} onOpen={onOpen}
        />
      )}
    </main>
  );
}

interface ProjectContentsProps extends Omit<ProjectViewProps, "projectId"> {
  project: Project;
  documents: DocumentMeta[];
  reload: () => void;
}

function ProjectContents({ api, platform, me, project, documents, reload, onBack, onOpen }: ProjectContentsProps) {
  const [error, setError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();
  // The desktop's single user is always an owner.
  const role = project.role ?? "owner";
  const canEdit = role !== "viewer";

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
      const doc = await api.createDocument(project.id, title);
      // The imported screenplay becomes the document's first Yjs update.
      const ydoc = new Y.Doc();
      writeScreenplay(ydoc, screenplay);
      await api.appendUpdate(doc.id, Y.encodeStateAsUpdate(ydoc));
      ydoc.destroy();
      onOpen(doc.id);
    });

  return (
    <>
      <header>
        <h1>{project.title}</h1>
        {!canEdit && <p className="muted">You can read this project but not change it.</p>}
      </header>
      {canEdit && (
        <div className="actions">
          <TitleForm label="New screenplay title" onSubmit={(title) => run(async () => onOpen((await api.createDocument(project.id, title)).id))} />
          <button onClick={importFountain}>Import Fountain…</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {documents.length === 0 && <p className="muted">No documents yet.</p>}
      <ul className="items">
        {documents.map((d) => (
          <li key={d.id}>
            <button className="item-open" onClick={() => onOpen(d.id)}>
              <span className="item-title">{d.title}</span>
              <span className="muted">Updated {new Date(d.updatedAt).toLocaleString()}</span>
            </button>
            {!canEdit ? null : confirmDelete === d.id ? (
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
      {me.accounts && me.user && (
        <MembersPanel api={api} projectId={project.id} role={role} userId={me.user.id} onLeft={onBack} />
      )}
    </>
  );
}
