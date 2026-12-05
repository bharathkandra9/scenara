import { Download, Ellipsis, FileText, Keyboard, ListTree, Pencil, Share2 } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { DocumentMeta, Project } from "../../api/client";
import { currentFormatVersion, elementTypes, loadRules, paginate, type Element, type ElementType } from "../../engine";
import { readTitlePage } from "../../editor/model";
import { elementLabels } from "../../editor/labels";
import { ScreenplayEditor, type EditorHandle } from "../../editor/ScreenplayEditor";
import { DocumentSync, defaultSyncOptions, type SyncStatus } from "../../sync/documentSync";
import { LiveFeed, defaultLiveFeedOptions } from "../../sync/liveFeed";
import { useApp } from "../app/context";
import { plural } from "../app/format";
import { useHotkey } from "../app/hotkeys";
import { Topbar } from "../app/Topbar";
import { Button, IconButton } from "../components/Button";
import { Callout, LoadError, Skeleton } from "../components/Feedback";
import { modKey } from "../components/Kbd";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { NameDialog } from "../dialogs/NameDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { PagesView } from "../PagesView";
import { errorMessage, type AsyncState } from "../useAsync";
import { LiveState, SaveState } from "../workspace/indicators";
import { runtimeLabel, sceneOutline, wordCount } from "../workspace/outline";
import { SceneNavigator } from "../workspace/SceneNavigator";
import { isNotFound } from "./errors";
import { NotFoundPage } from "./NotFoundPage";
import { fountainFilter } from "./ProjectPage";

/** How long typing must pause before the projection is saved. */
const projectionDelayMs = 2_000;
const scenesKey = "scenara.scenes";

interface Session {
  meta: DocumentMeta;
  project: Project;
  sync: DocumentSync;
  readOnly: boolean;
}

/**
 * Opens a document: loads its details and starts syncing it. The sync is
 * created and destroyed by the same effect, so every DocumentSync started
 * is stopped (sending anything queued) when the page closes or the
 * document changes, including React's development-mode remounts.
 */
function useDocumentSession(projectId: string, documentId: string): [AsyncState<Session>, SyncStatus, string | undefined, () => void] {
  const { api } = useApp();
  const [session, setSession] = useState<AsyncState<Session>>({ status: "loading" });
  const [status, setStatus] = useState<SyncStatus>("loading");
  const [syncError, setSyncError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setSession({ status: "loading" });
    setStatus("loading");
    setSyncError(undefined);
    const sync = new DocumentSync(api, documentId, {
      ...defaultSyncOptions,
      onStatus: (s) => active && setStatus(s),
      onError: (e) => active && setSyncError(errorMessage(e)),
    });
    (async () => {
      const [meta, project] = await Promise.all([api.getDocument(documentId), api.getProject(projectId)]);
      await sync.load();
      if (active) setSession({ status: "ready", value: { meta, project, sync, readOnly: project.role === "viewer" } });
    })().catch((error: unknown) => active && setSession({ status: "failed", error }));
    return () => {
      active = false;
      void sync.destroy();
    };
  }, [api, projectId, documentId, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  return [session, status, syncError, retry];
}

export function DocumentPage() {
  const { projectId = "", documentId = "" } = useParams();
  const [session, status, syncError, reload] = useDocumentSession(projectId, documentId);

  if (session.status === "failed" && isNotFound(session.error)) {
    return <NotFoundPage title="Screenplay not found" message="It may have been deleted, or you no longer have access to it." />;
  }
  if (session.status !== "ready") {
    return (
      <>
        <Topbar crumbs={[{ label: "All projects", to: "/" }, { label: "…", to: `/projects/${encodeURIComponent(projectId)}` }, { label: "…" }]} />
        {session.status === "loading" ? (
          <div className="desk" aria-busy="true" aria-label="Opening screenplay">
            <div className="editor-skeleton">
              {[30, 85, 70, 40, 60, 90, 55].map((w, i) => <Skeleton key={i} width={`${w}%`} height="0.9rem" />)}
            </div>
          </div>
        ) : (
          <div className="page-content"><LoadError message={`The screenplay could not be opened. ${errorMessage(session.error)}`} onRetry={reload} /></div>
        )}
      </>
    );
  }
  return <Workspace key={session.value.meta.id} session={session.value} status={status} syncError={syncError} />;
}

function initialScenesOpen(): boolean {
  try {
    return localStorage.getItem(scenesKey) !== "closed";
  } catch {
    return true;
  }
}

interface WorkspaceProps {
  session: Session;
  status: SyncStatus;
  syncError: string | undefined;
}

function Workspace({ session, status, syncError }: WorkspaceProps) {
  const { api, platform, me, accounts, refreshProjects, showShortcuts } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const { sync, readOnly, project } = session;
  const rules = useMemo(() => loadRules(currentFormatVersion), []);
  const editorRef = useRef<EditorHandle>(null);
  const projectionTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [meta, setMeta] = useState(session.meta);
  const [mode, setMode] = useState<"write" | "pages">("write");
  const [elements, setElements] = useState<Element[]>([]);
  const [type, setType] = useState<ElementType>("action");
  const [scenesOpen, setScenesOpen] = useState(initialScenesOpen);
  const [connected, setConnected] = useState(false);
  const [accessEnded, setAccessEnded] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const live = me.live;
  const liveUrl = live ? platform.liveUrl(`/api/v1/documents/${encodeURIComponent(meta.id)}/live`) : null;

  // Hear about other people's changes while the workspace is open.
  useEffect(() => {
    const feed = liveUrl
      ? new LiveFeed(liveUrl, (latestSeq) => void sync.catchUp(latestSeq), {
          ...defaultLiveFeedOptions,
          onConnected: setConnected,
          onAccessEnded: () => setAccessEnded(true),
        })
      : undefined;
    feed?.start();
    return () => {
      feed?.stop();
      clearTimeout(projectionTimer.current);
    };
  }, [sync, liveUrl]);

  const toggleScenes = useCallback(() => {
    setScenesOpen((open) => {
      try {
        localStorage.setItem(scenesKey, open ? "closed" : "open");
      } catch {
        // Not remembered; still toggled.
      }
      return !open;
    });
  }, []);
  useHotkey("mod+\\", toggleScenes);

  const pages = useMemo(() => paginate(rules, elements), [rules, elements]);
  const scenes = useMemo(() => sceneOutline(elements), [elements]);
  const words = useMemo(() => wordCount(elements), [elements]);

  const onChange = useCallback((next: Element[]) => {
    setElements(next);
    if (readOnly) return;
    clearTimeout(projectionTimer.current);
    projectionTimer.current = setTimeout(() => {
      const titlePage = readTitlePage(sync.doc);
      const screenplay = titlePage.length > 0 ? { titlePage, elements: next } : { elements: next };
      sync.saveProjection(screenplay, rules.version).catch(() => {
        // The projection is derived and saved again on the next change;
        // the screenplay itself is safe in the update log.
      });
    }, projectionDelayMs);
  }, [readOnly, sync, rules]);

  const reveal = (index: number) => {
    if (mode !== "write") setMode("write");
    // Let the editor become visible before scrolling to it.
    requestAnimationFrame(() => editorRef.current?.revealElement(index));
  };

  const exportFountain = async () => {
    setExporting(true);
    try {
      const titlePage = readTitlePage(sync.doc);
      const text = await api.exportFountain(titlePage.length > 0 ? { titlePage, elements } : { elements });
      const saved = await platform.saveTextFile(`${meta.title}.fountain`, fountainFilter, text);
      if (saved) toast.success("Exported", `${meta.title}.fountain`);
    } catch (e) {
      toast.error("The screenplay could not be exported", errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const projectPath = `/projects/${encodeURIComponent(project.id)}`;

  return (
    <>
      <Topbar crumbs={[{ label: "All projects", to: "/" }, { label: project.title, to: projectPath }, { label: meta.title }]}>
        <SaveState status={status} readOnly={readOnly} />
        {liveUrl && <LiveState connected={connected} />}
        {accounts && <Button icon={Share2} onClick={() => setSharing(true)}>Share</Button>}
        <Button icon={Download} busy={exporting} onClick={() => void exportFountain()}>Export</Button>
        <Menu trigger={<IconButton icon={Ellipsis} label="Screenplay actions" />} label="Screenplay actions">
          <MenuItem icon={Pencil} onSelect={() => setRenaming(true)} disabled={readOnly}>Rename</MenuItem>
          <MenuItem icon={Download} onSelect={() => void exportFountain()}>Export as Fountain</MenuItem>
          <MenuSeparator />
          <MenuItem icon={ListTree} onSelect={toggleScenes} keys={[modKey, "\\"]}>{scenesOpen ? "Hide scenes" : "Show scenes"}</MenuItem>
          <MenuItem icon={Keyboard} onSelect={showShortcuts} keys={["?"]}>Keyboard shortcuts</MenuItem>
        </Menu>
      </Topbar>

      {accessEnded && (
        <div style={{ padding: "var(--space-3) var(--space-4) 0" }}>
          <Callout tone="danger" action={<Button size="sm" onClick={() => navigate("/")}>Back to projects</Button>}>
            Your access to this screenplay was removed. Changes you make now will not be saved.
          </Callout>
        </div>
      )}
      {syncError && status === "retrying" && !accessEnded && (
        <div style={{ padding: "var(--space-3) var(--space-4) 0" }}>
          <Callout tone="warning">Can’t reach the server. Your changes are kept and will be saved automatically when the connection returns.</Callout>
        </div>
      )}

      <div className="workspace">
        <SceneNavigator scenes={scenes} hidden={!scenesOpen} readOnly={readOnly} onReveal={reveal} onClose={toggleScenes} />
        <div className="workspace-main">
          <div className="editor-bar">
            <div className="editor-bar-start">
            {!scenesOpen && <IconButton icon={ListTree} label="Show scenes" keys={[modKey, "\\"]} size="sm" onClick={toggleScenes} />}
            {mode === "write" && !readOnly && (
              <Select<ElementType>
                label="Element type"
                value={type}
                variant="bare"
                onChange={(t) => editorRef.current?.setType(t)}
                options={elementTypes.map((t, i) => ({ value: t, label: elementLabels[t], description: `${modKey}${i + 1}` }))}
              />
            )}
            </div>
            <ToggleGroup.Root type="single" className="segmented" value={mode} aria-label="View"
              onValueChange={(v) => v && setMode(v as "write" | "pages")}>
              <ToggleGroup.Item value="write"><Pencil size={13} aria-hidden />Write</ToggleGroup.Item>
              <ToggleGroup.Item value="pages"><FileText size={13} aria-hidden />Pages</ToggleGroup.Item>
            </ToggleGroup.Root>
            <div className="editor-bar-end">{plural(pages.length, "page")}</div>
          </div>
          <div className="desk">
            <div hidden={mode !== "write"}>
              <ScreenplayEditor ref={editorRef} doc={sync.doc} rules={rules} editable={!readOnly && !accessEnded} onChange={onChange} onTypeChange={setType} />
            </div>
            {mode === "pages" && <PagesView pages={pages} lineCount={rules.page.linesPerPage} />}
          </div>
          <footer className="status-bar">
            <span>{plural(scenes.length, "scene")}</span>
            <span>{plural(pages.length, "page")}</span>
            <span>{plural(words, "word")}</span>
            <span title="Estimated at a minute a page">Runtime {runtimeLabel(pages.length)}</span>
            <span className="spacer" />
            {mode === "write" && !readOnly && <span>{elementLabels[type]}</span>}
            <span>Format v{rules.version}</span>
          </footer>
        </div>
      </div>

      <NameDialog open={renaming} onOpenChange={setRenaming} title="Rename screenplay" label="Screenplay title" initial={meta.title} submitLabel="Save"
        onSubmit={async (title) => {
          setMeta(await api.renameDocument(meta.id, title));
          refreshProjects();
          toast.success("Screenplay renamed");
        }} />
      {accounts && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={project.id} projectTitle={project.title} role={project.role ?? "owner"}
          onLeft={() => navigate("/")} />
      )}
    </>
  );
}
