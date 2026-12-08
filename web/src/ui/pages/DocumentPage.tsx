import { CalendarDays, Camera, Clapperboard, ClipboardList, LayoutGrid, ListVideo, Wallet, Columns2, Download, Ellipsis, FileDown, FileText, Focus, Keyboard, Minimize2, Search as SearchIcon, ListTree, Pencil, Share2, Tag as TagIcon, X } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useNavigate, useParams } from "react-router";
import { currentFormatVersion, elementTypes, loadRules, paginate, type Element, type ElementType } from "../../engine";
import { readTitlePage } from "../../editor/model";
import { screenplayPdf, unsupportedCharacters } from "../../export/pdf";
import { elementLabels } from "../../editor/labels";
import { ScreenplayEditor, type EditorHandle, type EditorSelection } from "../../editor/ScreenplayEditor";
import { addTag, categoryLabels, readTags, removeTag, sceneBreakdowns, tagAt, tagCategories, type Tag, type TagCategory } from "../../production/breakdown";
import { BreakdownPanel } from "../../production/BreakdownPanel";
import { elementKeys } from "../../production/schedule";
import { ScheduleBoard } from "../../production/ScheduleBoard";
import { BudgetView } from "../../production/BudgetView";
import { ShotListView } from "../../board/ShotListView";
import { StoryboardView } from "../../board/StoryboardView";
import { ProjectImages } from "../../board/images";
import { useDocVersion } from "../../story/useDocVersion";
import { DocumentSync, defaultSyncOptions, type SyncStatus } from "../../sync/documentSync";
import { useApp } from "../app/context";
import { plural } from "../app/format";
import { useHotkey } from "../app/hotkeys";
import { Topbar } from "../app/Topbar";
import { Button, IconButton } from "../components/Button";
import { LoadError, Skeleton } from "../components/Feedback";
import { modKey } from "../components/Kbd";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { NameDialog } from "../dialogs/NameDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { PagesView } from "../PagesView";
import { errorMessage, type AsyncState } from "../useAsync";
import { LiveState, SaveState } from "../workspace/indicators";
import { characterList, runtimeLabel, sceneOutline, wordCount } from "../workspace/outline";
import { SceneNavigator, type OutlineView } from "../workspace/SceneNavigator";
import { FindBar, findKeys } from "../workspace/FindBar";
import type { SearchQuery, SearchStatus } from "../../editor/search";
import type { DualState } from "../../editor/behaviour";
import { SyncWarnings, useLiveUpdates, type Session } from "../workspace/session";
import { isNotFound } from "./errors";
import { NotFoundPage } from "./NotFoundPage";
import { StoryWorkspace } from "./StoryWorkspace";
import { fdxFilter, fountainFilter } from "./ProjectPage";

const pdfFilter = { name: "PDF document", extensions: ["pdf"] };

/** How long typing must pause before the projection is saved. */
const projectionDelayMs = 2_000;
const scenesKey = "scenara.scenes";

/**
 * Opens a document: loads its details and starts syncing it. The sync is
 * created and destroyed by the same effect, so every DocumentSync started
 * is stopped (sending anything queued) when the page closes or the
 * document changes, including React's development-mode remounts.
 */
interface SessionState {
  session: AsyncState<Session>;
  status: SyncStatus;
  syncError: string | undefined;
  /** How syncing with the account is going, for a synced desktop document. */
  remoteStatus: SyncStatus | undefined;
  retry: () => void;
}

function useDocumentSession(projectId: string, documentId: string): SessionState {
  const { api, desktop } = useApp();
  const [session, setSession] = useState<AsyncState<Session>>({ status: "loading" });
  const [status, setStatus] = useState<SyncStatus>("loading");
  const [remoteStatus, setRemoteStatus] = useState<SyncStatus>();
  const [syncError, setSyncError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const remoteId = desktop?.signedIn ? desktop.links.documents[documentId] : undefined;
  const remoteProjectId = desktop?.signedIn ? desktop.links.projects[projectId] : undefined;
  const remoteApi = desktop?.client.remote;
  // Read when the document opens. A link that appears later (a new document
  // reaching the account) is attached by the effect below, without reopening.
  const links = useRef({ remoteId, remoteProjectId });
  links.current = { remoteId, remoteProjectId };
  /** The account's copy attached after opening, stopped with the document. */
  const attached = useRef<{ sync: DocumentSync } | undefined>(undefined);

  useEffect(() => {
    let active = true;
    setSession({ status: "loading" });
    setStatus("loading");
    setRemoteStatus(undefined);
    setSyncError(undefined);
    const sync = new DocumentSync(api, documentId, {
      ...defaultSyncOptions,
      onStatus: (s) => active && setStatus(s),
      onError: (e) => active && setSyncError(errorMessage(e)),
    });
    // The account's copy merges into the same Yjs document; the local copy
    // stays usable when the server cannot be reached.
    const { remoteId: openId, remoteProjectId: openProjectId } = links.current;
    let remote = openId && openProjectId && remoteApi
      ? { id: openId, sync: new DocumentSync(remoteApi, openId, { ...defaultSyncOptions, onStatus: (s) => active && setRemoteStatus(s) }, sync.doc) }
      : undefined;
    (async () => {
      const [meta, project] = await Promise.all([api.getDocument(documentId), api.getProject(projectId)]);
      await sync.load();
      let role = project.role;
      if (remote && remoteApi && openProjectId) {
        try {
          const [remoteProject] = await Promise.all([remoteApi.getProject(openProjectId), remote.sync.load()]);
          role = remoteProject.role ?? role;
        } catch {
          // Offline, or signed out meanwhile: work on this computer's copy;
          // it syncs the next time the document is opened.
          void remote.sync.destroy();
          remote = undefined;
          if (active) setRemoteStatus("retrying");
        }
      }
      if (active) setSession({ status: "ready", value: { meta, project, sync, readOnly: role === "viewer", role: role ?? "owner", ...(remote ? { remote } : {}) } });
    })().catch((error: unknown) => active && setSession({ status: "failed", error }));
    // Closing or reloading the tab: send what's queued, and ask the browser
    // to confirm leaving while edits are still unsent.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const pending = [sync, remote?.sync, attached.current?.sync].filter((s) => s?.hasPendingChanges);
      if (pending.length === 0) return;
      for (const s of pending) void s?.flush();
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      active = false;
      window.removeEventListener("beforeunload", onBeforeUnload);
      void remote?.sync.destroy();
      void attached.current?.sync.destroy();
      attached.current = undefined;
      void sync.destroy();
    };
    // desktop changes identity when links reload; remoteApi is what matters.
  }, [api, projectId, documentId, attempt, remoteApi]);

  // The document was linked to the account after it opened (it was just
  // created or imported, and synced in the background): start syncing the
  // account's copy into the open document.
  const ready = session.status === "ready" ? session.value : undefined;
  const attach = ready && !ready.remote && remoteId && remoteProjectId && remoteApi
    ? { sync: ready.sync, remoteId, remoteProjectId, remoteApi }
    : undefined;
  useEffect(() => {
    if (!attach) return;
    let active = true;
    const remote = { id: attach.remoteId, sync: new DocumentSync(attach.remoteApi, attach.remoteId, { ...defaultSyncOptions, onStatus: (s) => active && setRemoteStatus(s) }, attach.sync.doc) };
    let handedOver = false;
    (async () => {
      const [remoteProject] = await Promise.all([attach.remoteApi.getProject(attach.remoteProjectId), remote.sync.load()]);
      if (!active) return;
      handedOver = true;
      attached.current = remote;
      setSession((s) => {
        if (s.status !== "ready" || s.value.sync !== attach.sync) return s;
        const role = remoteProject.role ?? s.value.role;
        return { status: "ready", value: { ...s.value, remote, role, readOnly: role === "viewer" } };
      });
    })().catch(() => {
      // Offline: this computer's copy carries on; it syncs when next opened.
      if (active) setRemoteStatus("retrying");
    });
    return () => {
      active = false;
      // Once handed over, the document's own effect stops it when it closes.
      if (!handedOver) void remote.sync.destroy();
    };
  }, [attach?.sync, attach?.remoteId, attach?.remoteProjectId, attach?.remoteApi]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  return { session, status, syncError, remoteStatus, retry };
}

export function DocumentPage() {
  const { projectId = "", documentId = "" } = useParams();
  const { accounts, desktop } = useApp();
  const { session, status, syncError, remoteStatus, retry: reload } = useDocumentSession(projectId, documentId);

  if (session.status === "failed" && isNotFound(session.error)) {
    return <NotFoundPage title="Document not found" message={accounts || desktop?.signedIn ? "It may have been deleted, or you no longer have access to it." : "It may have been deleted."} />;
  }
  if (session.status !== "ready") {
    return (
      <>
        <Topbar crumbs={[{ label: "All projects", to: "/" }, { label: "…", to: `/projects/${encodeURIComponent(projectId)}` }, { label: "…" }]} />
        {session.status === "loading" ? (
          <div className="desk" aria-busy="true" aria-label="Opening document">
            <div className="editor-skeleton">
              {[30, 85, 70, 40, 60, 90, 55].map((w, i) => <Skeleton key={i} width={`${w}%`} height="0.9rem" />)}
            </div>
          </div>
        ) : (
          <div className="page-content"><LoadError message={`The document could not be opened. ${errorMessage(session.error)}`} onRetry={reload} /></div>
        )}
      </>
    );
  }
  if (session.value.meta.kind === "story") {
    return <StoryWorkspace key={session.value.meta.id} session={session.value} state={{ status, syncError, remoteStatus }} />;
  }
  return <Workspace key={session.value.meta.id} session={session.value} status={status} syncError={syncError} remoteStatus={remoteStatus} />;
}

/**
 * Scales the page down to fit a narrow desk, as on a phone. CSS zoom keeps
 * the layout exact (laid out at full size, then drawn smaller), so line
 * breaks and pagination stay the same as on a wide screen. On phones the
 * writing page drops its outer margins (CSS), so the text itself is what
 * has to fit, and stays readable.
 */
function useFitPage(deskRef: RefObject<HTMLDivElement | null>, mode: string) {
  useEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    const fit = () => {
      const page = [...desk.querySelectorAll<HTMLElement>(".paper, .page")].find((el) => el.offsetParent !== null);
      if (!page) return;
      const current = parseFloat(desk.style.getPropertyValue("--page-zoom")) || 1;
      const natural = page.getBoundingClientRect().width / current;
      const style = getComputedStyle(desk);
      const room = desk.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const zoom = natural > 0 ? Math.min(1, room / natural) : 1;
      desk.style.setProperty("--page-zoom", zoom.toFixed(3));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(desk);
    return () => observer.disconnect();
  }, [deskRef, mode]);
}

function initialScenesOpen(): boolean {
  try {
    return localStorage.getItem(scenesKey) !== "closed";
  } catch {
    return true;
  }
}

type Mode = "write" | "breakdown" | "schedule" | "budget" | "shots" | "storyboard" | "pages";
/** Modes that show something other than the script, with the editor kept behind them. */
const fullModes: readonly Mode[] = ["schedule", "budget", "shots", "storyboard"];
/** The view bar groups the tools: Write, Production (breakdown, schedule, budget), Board (shots, storyboard), Pages. */
type ModeGroup = "write" | "production" | "board" | "pages";
const groupOf = (m: Mode): ModeGroup => (m === "write" || m === "pages" ? m : m === "shots" || m === "storyboard" ? "board" : "production");

interface WorkspaceProps {
  session: Session;
  status: SyncStatus;
  syncError: string | undefined;
  remoteStatus: SyncStatus | undefined;
}

function Workspace({ session, status, syncError, remoteStatus }: WorkspaceProps) {
  const { api, platform, me, accounts, desktop, refreshProjects, showShortcuts } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const { sync, readOnly, project } = session;
  const rules = useMemo(() => loadRules(currentFormatVersion), []);
  const editorRef = useRef<EditorHandle>(null);
  const deskRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>("write");
  // Each group reopens on the tool last used in it.
  const [lastTool, setLastTool] = useState<{ production: Mode; board: Mode }>({ production: "breakdown", board: "shots" });
  useEffect(() => {
    const group = groupOf(mode);
    if (group === "production" || group === "board") setLastTool((t) => (t[group] === mode ? t : { ...t, [group]: mode }));
  }, [mode]);
  const showGroup = (group: ModeGroup) => setMode(group === "production" || group === "board" ? lastTool[group] : group);
  useFitPage(deskRef, mode);
  const projectionTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [meta, setMeta] = useState(session.meta);
  const [elements, setElements] = useState<Element[]>([]);
  const [type, setType] = useState<ElementType>("action");
  const [scenesOpen, setScenesOpen] = useState(initialScenesOpen);
  const [outlineView, setOutlineView] = useState<OutlineView>("scenes");
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const remote = session.remote;
  // The project's images. On the desktop, a project synced with an account
  // also keeps them there. Undefined where the workspace stores none.
  const remoteProject = desktop?.signedIn ? desktop.links.projects[project.id] : undefined;
  const remoteImagesApi = desktop?.client.remote;
  const images = useMemo(
    () => (me.images
      ? new ProjectImages({ api, project: project.id }, remoteProject && remoteImagesApi ? { api: remoteImagesApi, project: remoteProject } : undefined)
      : undefined),
    [me.images, api, project.id, remoteProject, remoteImagesApi],
  );
  useEffect(() => () => images?.dispose(), [images]);
  const { live, connected, accessEnded } = useLiveUpdates(session);
  useEffect(() => () => clearTimeout(projectionTimer.current), []);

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

  // Find and replace. ⌘F opens the bar (or refocuses it), starting from the
  // selected text; it searches the editor, so it switches to Write.
  const [finding, setFinding] = useState<{ text: string; seq: number } | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [searchStatus, setSearchStatus] = useState<SearchStatus>({ count: 0, current: -1 });
  const [dual, setDual] = useState<DualState>({ inSpeech: false, on: false, available: false });
  const openFind = useCallback(() => {
    setMode((m) => (m === "pages" || fullModes.includes(m) ? "write" : m));
    setFocusMode(false); // the find bar is part of what focus mode hides
    // From the editor, start from its selection; from the bar itself, keep
    // what is being searched for.
    const inBar = document.activeElement?.closest(".find-bar") != null;
    const text = inBar ? "" : editorRef.current?.selectedText() ?? "";
    setFinding((f) => ({ text, seq: (f?.seq ?? 0) + 1 }));
  }, []);
  const closeFind = useCallback(() => {
    setFinding(null);
    editorRef.current?.find({ text: "" });
    editorRef.current?.focus();
  }, []);
  useHotkey("mod+f", openFind);

  // Focus mode: only the page. Everything else (sidebar, bars, scenes) is
  // hidden by CSS while the root carries data-focus; warnings stay visible.
  const toggleFocus = useCallback(() => {
    setFocusMode((on) => {
      if (!on) {
        setMode("write");
        setFinding(null);
        editorRef.current?.find({ text: "" });
      }
      return !on;
    });
    requestAnimationFrame(() => editorRef.current?.focus());
  }, []);
  useHotkey("mod+shift+f", toggleFocus);
  useEffect(() => {
    if (!focusMode) return;
    const root = document.documentElement;
    root.dataset.focus = "";
    // Escape leaves, unless it is closing a menu or dialog. (The editor
    // marks every Escape as handled, so that cannot be the test.)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("[role=dialog],[role=alertdialog],[role=menu]")) return;
      setFocusMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      delete root.dataset.focus;
      window.removeEventListener("keydown", onKey);
    };
  }, [focusMode]);
  const onFind = useCallback((q: SearchQuery) => editorRef.current?.find(q), []);
  const onNext = useCallback((step: 1 | -1) => editorRef.current?.findNext(step), []);
  const onReplace = useCallback((r: string) => editorRef.current?.replace(r), []);
  const onReplaceAll = useCallback((r: string) => {
    const n = editorRef.current?.replaceAll(r) ?? 0;
    if (n > 0) toast.success(`Replaced ${plural(n, "match", "matches")}`, "Undo reverts it in one step.");
  }, [toast]);

  const pages = useMemo(() => paginate(rules, elements), [rules, elements]);
  const scenes = useMemo(() => sceneOutline(elements), [elements]);
  const characters = useMemo(() => characterList(elements), [elements]);
  const words = useMemo(() => wordCount(elements), [elements]);

  // The breakdown: tags beside the text, gathered scene by scene.
  const [selection, setSelection] = useState<EditorSelection>(null);
  // The element the caret was last in. A selection across elements has no
  // single range, but the scene it's in shouldn't change because of that.
  const [caretElement, setCaretElement] = useState(0);
  const onSelectionChange = useCallback((s: EditorSelection) => {
    setSelection(s);
    if (s) setCaretElement(s.element);
  }, []);
  const docVersion = useDocVersion(sync.doc);
  const breakdown = mode === "breakdown";
  const production = breakdown || fullModes.includes(mode);
  // docVersion is what tells these to read the document again.
  const tags = useMemo(() => (production ? readTags(sync.doc) : []), [production, sync.doc, docVersion]);
  const keys = useMemo(() => (fullModes.includes(mode) ? elementKeys(sync.doc) : []), [mode, sync.doc, docVersion]);
  const breakdownScenes = useMemo(
    () => (production ? sceneBreakdowns(elements, tags, pages, rules.page.linesPerPage) : []),
    [production, elements, tags, pages, rules],
  );
  const currentScene = Math.max(0, breakdownScenes.findLastIndex((s) => s.element <= caretElement));
  const tagUnder = selection ? tagAt(tags, selection) : undefined;
  const canTag = !readOnly && !accessEnded && selection !== null && selection.to > selection.from;
  const tag = (category: TagCategory) => {
    if (!selection) return;
    const result = addTag(sync.doc, category, selection);
    if (!result.ok) {
      toast.show("info", result.reason === "lines" ? "Tag words on one line" : "Select the words to tag",
        result.reason === "lines" ? "A tag can’t run across a line break." : "Then choose what they are.");
    }
    // After the menu has closed and handed focus back to its button.
    setTimeout(() => editorRef.current?.focus(), 0);
  };
  const untag = (remove: Tag[]) => {
    sync.doc.transact(() => remove.forEach((t) => removeTag(sync.doc, t.id)));
  };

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
    if (mode === "pages" || fullModes.includes(mode)) setMode("write");
    // Let the editor become visible before scrolling to it.
    requestAnimationFrame(() => editorRef.current?.revealElement(index));
  };

  const exportPdf = async () => {
    setExporting(true);
    try {
      const titlePage = readTitlePage(sync.doc);
      const pdf = screenplayPdf({ title: meta.title, titlePage, pages });
      const saved = await platform.saveTextFile(`${meta.title}.pdf`, pdfFilter, pdf);
      if (!saved) return;
      const missing = unsupportedCharacters(
        [...titlePage.map((f) => f.value), ...elements.map((e) => e.text)].join("\n"),
      );
      if (missing.length > 0) {
        toast.show("info", 
          "Exported, with some characters missing",
          `The PDF font can’t show ${missing.slice(0, 5).join(" ")}${missing.length > 5 ? " and others" : ""}, so they print as “?”.`,
        );
      } else {
        toast.success("Exported", `${meta.title}.pdf`);
      }
    } catch (e) {
      toast.error("The screenplay could not be exported", errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const exportText = async (format: "fountain" | "fdx") => {
    setExporting(true);
    try {
      const titlePage = readTitlePage(sync.doc);
      const screenplay = titlePage.length > 0 ? { titlePage, elements } : { elements };
      const text = await (format === "fdx" ? api.exportFdx(screenplay) : api.exportFountain(screenplay));
      const name = `${meta.title}.${format}`;
      const saved = await platform.saveTextFile(name, format === "fdx" ? fdxFilter : fountainFilter, text);
      if (saved) toast.success("Exported", name);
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
        {live && <LiveState connected={connected} />}
        {(accounts || remote) && <Button icon={Share2} onClick={() => setSharing(true)}><span className="label-wide">Share</span></Button>}
        <Menu trigger={<Button icon={Download} busy={exporting}><span className="label-wide">Export</span></Button>} label="Export">
          <MenuItem icon={FileDown} onSelect={() => void exportPdf()}>PDF</MenuItem>
          <MenuItem icon={Download} onSelect={() => void exportText("fdx")}>Final Draft (.fdx)</MenuItem>
          <MenuItem icon={Download} onSelect={() => void exportText("fountain")}>Fountain</MenuItem>
        </Menu>
        <Menu trigger={<IconButton icon={Ellipsis} label="Screenplay actions" />} label="Screenplay actions">
          <MenuItem icon={Pencil} onSelect={() => setRenaming(true)} disabled={readOnly}>Rename</MenuItem>
          <MenuItem icon={Focus} onSelect={toggleFocus} keys={[modKey, "⇧", "F"]}>Focus mode</MenuItem>
          <MenuItem icon={SearchIcon} onSelect={openFind} keys={findKeys}>{readOnly ? "Find" : "Find and replace"}</MenuItem>
          <MenuSeparator />
          <MenuItem icon={FileDown} onSelect={() => void exportPdf()}>Export as PDF</MenuItem>
          <MenuItem icon={Download} onSelect={() => void exportText("fdx")}>Export as Final Draft</MenuItem>
          <MenuItem icon={Download} onSelect={() => void exportText("fountain")}>Export as Fountain</MenuItem>
          <MenuSeparator />
          <MenuItem icon={ListTree} onSelect={toggleScenes} keys={[modKey, "\\"]}>{scenesOpen ? "Hide scenes and characters" : "Show scenes and characters"}</MenuItem>
          <MenuItem icon={Keyboard} onSelect={showShortcuts} keys={["?"]}>Keyboard shortcuts</MenuItem>
        </Menu>
      </Topbar>

      <SyncWarnings session={session} state={{ status, syncError, remoteStatus }} accessEnded={accessEnded} noun="screenplay" />

      {focusMode && (
        <button type="button" className="focus-exit" onClick={toggleFocus}>
          <Minimize2 size={14} aria-hidden />Exit focus mode
        </button>
      )}
      <div className="workspace">
        <SceneNavigator scenes={scenes} characters={characters} view={outlineView} onViewChange={setOutlineView} hidden={!scenesOpen} readOnly={readOnly} onReveal={reveal} onClose={toggleScenes} />
        <div className="workspace-main">
          <div className="editor-bar">
            <div className="editor-bar-start">
            {groupOf(mode) === "production" && (
              <ToggleGroup.Root type="single" className="segmented" value={mode} aria-label="Production tool"
                onValueChange={(v) => v && setMode(v as Mode)}>
                <ToggleGroup.Item value="breakdown" title="Breakdown"><ClipboardList size={13} aria-hidden /><span className="seg-label">Breakdown</span></ToggleGroup.Item>
                <ToggleGroup.Item value="schedule" title="Schedule"><CalendarDays size={13} aria-hidden /><span className="seg-label">Schedule</span></ToggleGroup.Item>
                <ToggleGroup.Item value="budget" title="Budget"><Wallet size={13} aria-hidden /><span className="seg-label">Budget</span></ToggleGroup.Item>
              </ToggleGroup.Root>
            )}
            {groupOf(mode) === "board" && (
              <ToggleGroup.Root type="single" className="segmented" value={mode} aria-label="Board tool"
                onValueChange={(v) => v && setMode(v as Mode)}>
                <ToggleGroup.Item value="shots" title="Shots"><ListVideo size={13} aria-hidden /><span className="seg-label">Shots</span></ToggleGroup.Item>
                <ToggleGroup.Item value="storyboard" title="Storyboard"><LayoutGrid size={13} aria-hidden /><span className="seg-label">Storyboard</span></ToggleGroup.Item>
              </ToggleGroup.Root>
            )}
            {!scenesOpen && <IconButton icon={ListTree} label="Show scenes and characters" keys={[modKey, "\\"]} size="sm" onClick={toggleScenes} />}
            {mode === "write" && !readOnly && (
              <Select<ElementType>
                label="Element type"
                value={type}
                variant="bare"
                onChange={(t) => editorRef.current?.setType(t)}
                options={elementTypes.map((t, i) => ({ value: t, label: elementLabels[t], description: `${modKey}${i + 1}` }))}
              />
            )}
            {breakdown && !readOnly && !accessEnded && (
              <Menu trigger={<Button size="sm" icon={TagIcon} disabled={!canTag}>Tag</Button>} label="Tag the selected words as" align="start">
                {tagCategories.map((c) => (
                  <MenuItem key={c} onSelect={() => tag(c)}><span className="tag-swatch" data-tag={c} aria-hidden />{categoryLabels[c]}</MenuItem>
                ))}
              </Menu>
            )}
            {breakdown && !readOnly && !accessEnded && tagUnder && (
              <Button size="sm" variant="ghost" icon={X} onClick={() => { untag([tagUnder]); editorRef.current?.focus(); }}>
                Untag “{tagUnder.text.length > 16 ? `${tagUnder.text.slice(0, 15)}…` : tagUnder.text}”
              </Button>
            )}
            {mode === "write" && !readOnly && dual.inSpeech && (
              <IconButton icon={Columns2} size="sm" keys={[modKey, "D"]} aria-pressed={dual.on} disabled={!dual.available}
                label={dual.on ? "Dual dialogue: on" : dual.available ? "Dual dialogue: beside the speech above" : "Dual dialogue needs a speech just above"}
                onClick={() => editorRef.current?.toggleDual()} />
            )}
            </div>
            <ToggleGroup.Root type="single" className="segmented view-switch" value={groupOf(mode)} aria-label="View"
              onValueChange={(v) => v && showGroup(v as ModeGroup)}>
              <ToggleGroup.Item value="write" title="Write"><Pencil size={13} aria-hidden /><span className="seg-label">Write</span></ToggleGroup.Item>
              <ToggleGroup.Item value="production" title="Production"><Clapperboard size={13} aria-hidden /><span className="seg-label">Production</span></ToggleGroup.Item>
              <ToggleGroup.Item value="board" title="Board"><Camera size={13} aria-hidden /><span className="seg-label">Board</span></ToggleGroup.Item>
              <ToggleGroup.Item value="pages" title="Pages"><FileText size={13} aria-hidden /><span className="seg-label">Pages</span></ToggleGroup.Item>
            </ToggleGroup.Root>
            <div className="editor-bar-end">
              <IconButton icon={Focus} label="Focus mode" keys={[modKey, "⇧", "F"]} size="sm" onClick={toggleFocus} />
              <IconButton icon={SearchIcon} label={readOnly ? "Find" : "Find and replace"} keys={findKeys} size="sm" onClick={openFind} />
            </div>
          </div>
          {finding && (
            <FindBar initial={finding} status={searchStatus} canReplace={!readOnly && !accessEnded}
              onFind={onFind} onNext={onNext} onReplace={onReplace} onReplaceAll={onReplaceAll} onClose={closeFind} />
          )}
          <div className="desk-row">
            {/* The editor stays mounted behind the schedule, so returning to the script is instant. */}
            <div className="desk" ref={deskRef} data-breakdown={breakdown || undefined} hidden={fullModes.includes(mode)}>
              <div hidden={mode === "pages"}>
                <ScreenplayEditor ref={editorRef} doc={sync.doc} rules={rules} editable={!readOnly && !accessEnded} onChange={onChange}
                  onTypeChange={setType} onDualChange={setDual} onSearchChange={setSearchStatus} onSelectionChange={onSelectionChange} />
              </div>
              {mode === "pages" && <PagesView pages={pages} lineCount={rules.page.linesPerPage} />}
            </div>
            {mode === "schedule" && (
              <ScheduleBoard doc={sync.doc} title={project.title} scenes={breakdownScenes} keys={keys} editable={!readOnly && !accessEnded} onReveal={reveal} />
            )}
            {mode === "shots" && (
              <ShotListView doc={sync.doc} title={project.title} scenes={breakdownScenes} keys={keys} editable={!readOnly && !accessEnded} onReveal={reveal} />
            )}
            {mode === "storyboard" && (
              <StoryboardView doc={sync.doc} title={project.title} scenes={breakdownScenes} keys={keys} editable={!readOnly && !accessEnded}
                images={images} onReveal={reveal} onShowShots={() => setMode("shots")} />
            )}
            {mode === "budget" && (
              <BudgetView doc={sync.doc} title={project.title} scenes={breakdownScenes} keys={keys} editable={!readOnly && !accessEnded} />
            )}
            {breakdown && (
              <BreakdownPanel scenes={breakdownScenes} current={currentScene} editable={!readOnly && !accessEnded}
                onRemove={untag} onReveal={reveal} />
            )}
          </div>
          <footer className="status-bar">
            <span>{plural(scenes.length, "scene")}</span>
            <span>{plural(pages.length, "page")}</span>
            <span>{plural(words, "word")}</span>
            <span className="wide-only" title="Estimated at a minute a page">Runtime {runtimeLabel(pages.length)}</span>
            <span className="spacer" />
            {breakdown && <span className="wide-only">{plural(tags.length, "tag")}</span>}
            {mode === "write" && !readOnly && <span className="wide-only">{elementLabels[type]}{dual.on ? " · Dual dialogue" : ""}</span>}
            <span className="wide-only">Format v{rules.version}</span>
          </footer>
        </div>
      </div>

      <NameDialog open={renaming} onOpenChange={setRenaming} title="Rename screenplay" label="Screenplay title" initial={meta.title} submitLabel="Save"
        onSubmit={async (title) => {
          setMeta(await api.renameDocument(meta.id, title));
          if (remote) await desktop?.client.remote.renameDocument(remote.id, title).catch(() => {});
          refreshProjects();
          toast.success("Screenplay renamed");
        }} />
      {accounts && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={project.id} projectTitle={project.title} role={project.role ?? "owner"}
          onLeft={() => navigate("/")} />
      )}
      {!accounts && remote && desktop?.account?.account && desktop.links.projects[project.id] && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={desktop.links.projects[project.id]!} projectTitle={project.title}
          role={session.role} remote={{ api: desktop.client.remote, userId: desktop.account.account.user.id }}
          onLeft={() => navigate(`/projects/${encodeURIComponent(project.id)}`)} />
      )}
    </>
  );
}
