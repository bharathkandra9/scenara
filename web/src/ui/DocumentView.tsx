import { useEffect, useMemo, useRef, useState } from "react";
import type { ApiClient } from "../api/client";
import { currentFormatVersion, loadRules, paginate, type Element } from "../engine";
import { readTitlePage } from "../editor/model";
import { ScreenplayEditor } from "../editor/ScreenplayEditor";
import type { Platform } from "../platform";
import { DocumentSync, defaultSyncOptions, type SyncStatus } from "../sync/documentSync";
import { PagesView } from "./PagesView";
import { fountainFilter } from "./ProjectView";
import { errorMessage, useAsync } from "./useAsync";

/** How long typing must pause before the projection is saved. */
const projectionDelayMs = 2_000;

const statusLabels: Record<SyncStatus, string> = {
  loading: "Loading…",
  saving: "Saving…",
  saved: "Saved",
  retrying: "Not saved yet: retrying",
};

export interface DocumentViewProps {
  api: ApiClient;
  platform: Platform;
  documentId: string;
  onBack: () => void;
}

export function DocumentView({ api, platform, documentId, onBack }: DocumentViewProps) {
  const rules = useMemo(() => loadRules(currentFormatVersion), []);
  const [status, setStatus] = useState<SyncStatus>("loading");
  const [mode, setMode] = useState<"write" | "pages">("write");
  const [elements, setElements] = useState<Element[]>([]);
  const [error, setError] = useState<string>();
  const projectionTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [session] = useAsync(async () => {
    const meta = await api.getDocument(documentId);
    const sync = new DocumentSync(api, documentId, {
      ...defaultSyncOptions,
      onStatus: setStatus,
      onError: (e) => setError(errorMessage(e)),
    });
    await sync.load();
    return { meta, sync };
  }, [api, documentId]);

  // Stop syncing (sending anything queued) when the view closes.
  useEffect(() => {
    if (session.status !== "ready") return;
    const { sync } = session.value;
    return () => {
      clearTimeout(projectionTimer.current);
      void sync.destroy();
    };
  }, [session]);

  const pages = useMemo(() => paginate(rules, elements), [rules, elements]);

  const onChange = (next: Element[]) => {
    setElements(next);
    if (session.status !== "ready") return;
    const { sync } = session.value;
    clearTimeout(projectionTimer.current);
    projectionTimer.current = setTimeout(() => {
      const titlePage = readTitlePage(sync.doc);
      const screenplay = titlePage.length > 0 ? { titlePage, elements: next } : { elements: next };
      sync.saveProjection(screenplay, rules.version).catch((e: unknown) => setError(errorMessage(e)));
    }, projectionDelayMs);
  };

  const exportFountain = async () => {
    if (session.status !== "ready") return;
    setError(undefined);
    try {
      const titlePage = readTitlePage(session.value.sync.doc);
      const text = await api.exportFountain(titlePage.length > 0 ? { titlePage, elements } : { elements });
      await platform.saveTextFile(`${session.value.meta.title}.fountain`, fountainFilter, text);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (session.status === "loading") return <main className="document-view"><p className="muted">Opening…</p></main>;
  if (session.status === "failed") {
    return (
      <main className="document-view">
        <button className="subtle" onClick={onBack}>← Back</button>
        <p className="error" role="alert">{errorMessage(session.error)}</p>
      </main>
    );
  }

  return (
    <main className="document-view">
      <header className="document-header">
        <button className="subtle" onClick={onBack}>← Back</button>
        <h1>{session.value.meta.title}</h1>
        <div className="segmented" role="group" aria-label="View">
          <button aria-pressed={mode === "write"} onClick={() => setMode("write")}>Write</button>
          <button aria-pressed={mode === "pages"} onClick={() => setMode("pages")}>Pages</button>
        </div>
        <span className="muted">{pages.length} {pages.length === 1 ? "page" : "pages"}</span>
        <span className={status === "retrying" ? "status warn" : "status"} aria-live="polite">{statusLabels[status]}</span>
        <button onClick={exportFountain}>Export Fountain…</button>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      <div hidden={mode !== "write"}>
        <ScreenplayEditor doc={session.value.sync.doc} rules={rules} onChange={onChange} />
      </div>
      {mode === "pages" && <PagesView pages={pages} lineCount={rules.page.linesPerPage} />}
    </main>
  );
}
