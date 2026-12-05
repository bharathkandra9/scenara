import { useState } from "react";
import type { ApiClient } from "../api/client";
import { roleLabels } from "./MembersPanel";
import { TitleForm } from "./TitleForm";
import { errorMessage, useAsync } from "./useAsync";

export function ProjectsView({ api, onOpen }: { api: ApiClient; onOpen: (projectId: string) => void }) {
  const [projects, reload] = useAsync(() => api.listProjects(), [api]);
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

  return (
    <main className="list-view">
      <header>
        <h1>SCENARA</h1>
        <p className="tagline">From the first idea to the final frame.</p>
      </header>
      <TitleForm label="New project title" onSubmit={(title) => run(() => api.createProject(title))} />
      {error && <p className="error" role="alert">{error}</p>}
      {projects.status === "loading" && <p className="muted">Loading projects…</p>}
      {projects.status === "failed" && <p className="error" role="alert">{errorMessage(projects.error)}</p>}
      {projects.status === "ready" && projects.value.length === 0 && <p className="muted">No projects yet.</p>}
      {projects.status === "ready" && (
        <ul className="items">
          {projects.value.map((p) => (
            <li key={p.id}>
              <button className="item-open" onClick={() => onOpen(p.id)}>
                <span className="item-title">{p.title}</span>
                <span className="muted">
                  {p.role && p.role !== "owner" && <>{roleLabels[p.role]} · </>}
                  Updated {new Date(p.updatedAt).toLocaleString()}
                </span>
              </button>
              {p.role !== "owner" ? null : confirmDelete === p.id ? (
                <span className="confirm">
                  Delete this project and all its documents?
                  <button className="danger" onClick={() => run(() => api.deleteProject(p.id))}>Delete</button>
                  <button onClick={() => setConfirmDelete(undefined)}>Keep</button>
                </span>
              ) : (
                <button className="subtle" onClick={() => setConfirmDelete(p.id)}>Delete…</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
