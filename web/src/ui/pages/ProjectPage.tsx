import { BookOpen, Cloud, CloudUpload, Ellipsis, FilePlus, FileText, LogOut, Pencil, Search, Share2, Trash, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { DocumentKind, DocumentMeta, Project } from "../../api/client";
import { useApp } from "../app/context";
import { colorFor, fullTime, initials, plural, relativeTime } from "../app/format";
import { useHotkey } from "../app/hotkeys";
import { Topbar } from "../app/Topbar";
import { Button, IconButton } from "../components/Button";
import { FirstPage } from "../components/ScriptArt";
import { ConfirmDialog } from "../components/Dialog";
import { Badge, Callout, EmptyState, LoadError, Skeleton } from "../components/Feedback";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { useToast } from "../components/Toast";
import { NameDialog } from "../dialogs/NameDialog";
import { roleLabels, ShareDialog } from "../dialogs/ShareDialog";
import { deleteSyncedDocument, reconcileProject, removeFromThisComputer, syncProjectToAccount } from "../../sync/desktopSync";
import { errorMessage, useAsync } from "../useAsync";
import { NotFoundPage } from "./NotFoundPage";
import { isNotFound } from "./errors";

export const fountainFilter = { name: "Fountain screenplay", extensions: ["fountain", "txt"] };
/** "2 screenplays · 1 story", leaving out kinds the project has none of. */
export function documentSummary(documents: readonly Pick<DocumentMeta, "kind">[]): string {
  const stories = documents.filter((d) => d.kind === "story").length;
  const screenplays = documents.length - stories;
  if (documents.length === 0) return plural(0, "screenplay");
  return [screenplays > 0 && plural(screenplays, "screenplay"), stories > 0 && plural(stories, "story", "stories")]
    .filter(Boolean).join(" · ");
}

const kindWords: Record<DocumentKind, { noun: string; title: string }> = {
  screenplay: { noun: "screenplay", title: "Screenplay" },
  story: { noun: "story", title: "Story" },
};

export const fdxFilter = { name: "Final Draft document", extensions: ["fdx"] };
/** What Import accepts: Fountain or Final Draft, told apart by extension. */
const importFilter = { name: "Fountain or Final Draft screenplay", extensions: ["fountain", "txt", "fdx"] };

export function documentPath(projectId: string, documentId: string) {
  return `/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(documentId)}`;
}

export function ProjectPage() {
  const { projectId = "" } = useParams();
  const { api, accounts, desktop } = useApp();
  const [data, reload] = useAsync(
    async () => {
      const [project, documents] = await Promise.all([api.getProject(projectId), api.listDocuments(projectId)]);
      return { project, documents };
    },
    [api, projectId],
  );

  if (data.status === "failed" && isNotFound(data.error)) {
    return <NotFoundPage title="Project not found" message={accounts || desktop?.signedIn ? "It may have been deleted, or you no longer have access to it." : "It may have been deleted."} />;
  }
  return (
    <>
      {data.status === "ready" ? (
        <ProjectContents project={data.value.project} documents={data.value.documents} reload={reload} />
      ) : (
        <>
          <Topbar crumbs={[{ label: "All projects", to: "/" }, { label: data.status === "loading" ? "…" : "Project" }]} />
          <div className="page-scroll">
            <div className="page-content">
              {data.status === "loading" && <ProjectSkeleton />}
              {data.status === "failed" && <LoadError message={`The project could not be loaded. ${errorMessage(data.error)}`} onRetry={reload} />}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function ProjectSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading project" style={{ display: "grid", gap: "var(--space-6)" }}>
      <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "center" }}>
        <Skeleton width="2.75rem" height="2.75rem" radius="10px" />
        <div style={{ display: "grid", gap: "var(--space-2)", flex: 1 }}><Skeleton width="40%" height="1.5rem" /><Skeleton width="25%" height="0.8rem" /></div>
      </div>
      <div className="table-wrap" style={{ padding: "var(--space-4)", display: "grid", gap: "var(--space-4)" }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} width={`${80 - i * 15}%`} />)}
      </div>
    </div>
  );
}

interface ProjectContentsProps {
  project: Project;
  documents: DocumentMeta[];
  reload: () => void;
}

function ProjectContents({ project, documents, reload }: ProjectContentsProps) {
  const { api, platform, accounts, desktop, refreshProjects } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const searchRef = useRef<HTMLInputElement>(null);

  // On the desktop, a synced project is also in the account, where it may
  // be shared: the role there is what counts.
  const remoteId = desktop?.links.projects[project.id];
  const online = !!(remoteId && desktop?.signedIn);
  const [remoteProject] = useAsync(
    async () => (online && remoteId && desktop ? desktop.client.remote.getProject(remoteId) : null),
    [online, remoteId, desktop?.client],
  );
  const role = (remoteProject.status === "ready" && remoteProject.value?.role) || (project.role ?? "owner");
  const canWrite = role !== "viewer";
  const isOwner = role === "owner";
  const canShare = accounts || online;
  const [syncing, setSyncing] = useState(false);

  // Bring the documents into step with the account when the page opens.
  useEffect(() => {
    if (!online || !remoteId || !desktop) return;
    let active = true;
    reconcileProject(api, desktop.client, project.id, remoteId)
      .then(async () => {
        if (!active) return;
        await desktop.refresh();
        reload();
      })
      .catch((e: unknown) => active && toast.error("Could not sync this project", errorMessage(e)));
    return () => {
      active = false;
    };
    // Once per opening: reload and refresh are not dependencies on purpose.
  }, [online, remoteId, project.id]);

  const syncToAccount = async () => {
    if (!desktop) return;
    setSyncing(true);
    try {
      await syncProjectToAccount(api, desktop.client, project);
      await desktop.refresh();
      toast.success("Syncing with your account", "You can now share this project and open it on other devices.");
    } catch (e) {
      toast.error("The project could not be synced", errorMessage(e));
    } finally {
      setSyncing(false);
    }
  };

  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<DocumentKind | null>(null);
  const [importing, setImporting] = useState(false);
  const [renamingProject, setRenamingProject] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [renamingDoc, setRenamingDoc] = useState<DocumentMeta>();
  const [deletingDoc, setDeletingDoc] = useState<DocumentMeta>();
  const deletingWord = kindWords[deletingDoc?.kind ?? "screenplay"];

  useHotkey("n", () => setCreating("screenplay"), canWrite);
  useHotkey("/", () => searchRef.current?.focus());

  const list = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return documents
      .filter((d) => q === "" || d.title.toLocaleLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [documents, query]);

  const open = (doc: DocumentMeta) => navigate(documentPath(project.id, doc.id));

  /** After a local change to a synced project, brings the account into step. */
  const syncLater = () => {
    if (online && remoteId && desktop) {
      void reconcileProject(api, desktop.client, project.id, remoteId).then(() => desktop.refresh()).catch(() => {
        // Retried the next time the project is opened.
      });
    }
  };

  const create = async (title: string) => {
    const doc = await api.createDocument(project.id, title, creating ?? "screenplay");
    refreshProjects();
    syncLater();
    open(doc);
  };

  const importScreenplay = async () => {
    setImporting(true);
    try {
      const file = await platform.openTextFile(importFilter);
      if (!file) return;
      const isFdx = /\.fdx$/i.test(file.name);
      const screenplay = await (isFdx ? api.importFdx(file.text) : api.importFountain(file.text));
      const title = file.name.replace(/\.(fountain|txt|fdx)$/i, "") || "Imported screenplay";
      // The imported screenplay becomes the document's first Yjs update. It's
      // built before the document is created, so a failure leaves nothing behind.
      // The editor's libraries load only when needed, keeping the first page light.
      const [Y, { writeScreenplay }] = await Promise.all([import("yjs"), import("../../editor/model")]);
      const ydoc = new Y.Doc();
      writeScreenplay(ydoc, screenplay);
      const update = Y.encodeStateAsUpdate(ydoc);
      ydoc.destroy();
      const doc = await api.createDocument(project.id, title);
      try {
        await api.appendUpdate(doc.id, update);
      } catch (e) {
        // Don't leave an empty screenplay named after the file. Best effort:
        // the error worth showing is the one that stopped the import.
        await api.deleteDocument(doc.id).catch(() => undefined);
        throw e;
      }
      refreshProjects();
      syncLater();
      const scenes = screenplay.elements.filter((e) => e.type === "scene_heading").length;
      toast.success(`Imported “${title}”`, scenes ? plural(scenes, "scene") : "No scene headings found");
      open(doc);
    } catch (e) {
      toast.error("The file could not be imported", errorMessage(e));
    } finally {
      setImporting(false);
    }
  };

  const lastEdited = documents.reduce((latest, d) => (d.updatedAt > latest ? d.updatedAt : latest), project.updatedAt);

  return (
    <>
      <Topbar crumbs={[{ label: "All projects", to: "/" }, { label: project.title }]}>
        {desktop?.signedIn && !remoteId && (
          <Button icon={CloudUpload} busy={syncing} onClick={() => void syncToAccount()}>Sync to account</Button>
        )}
        {canShare && <Button icon={Share2} onClick={() => setSharing(true)}>Share</Button>}
        <Menu trigger={<IconButton icon={Ellipsis} label="Project actions" />} label="Project actions">
          <MenuItem icon={Pencil} onSelect={() => setRenamingProject(true)} disabled={!isOwner}>Rename project</MenuItem>
          {canShare && <MenuItem icon={Share2} onSelect={() => setSharing(true)}>Manage access</MenuItem>}
          <MenuSeparator />
          {remoteId ? (
            <MenuItem icon={Trash} onSelect={() => setDeletingProject(true)} danger>Remove from this computer…</MenuItem>
          ) : canShare && !isOwner ? (
            <MenuItem icon={LogOut} onSelect={() => setSharing(true)} danger>Leave project…</MenuItem>
          ) : (
            <MenuItem icon={Trash} onSelect={() => setDeletingProject(true)} disabled={!isOwner} danger>Delete project…</MenuItem>
          )}
        </Menu>
      </Topbar>

      <div className="page-scroll">
        <div className="page-content">
          <div className="page-header">
            <div>
              <div className="page-title-row">
                <span className="project-icon" style={{ background: colorFor(project.id), width: "2.75rem", height: "2.75rem", fontSize: "var(--text-md)" }} aria-hidden>{initials(project.title)}</span>
                <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
                  <div className="page-title-row">
                    <h1>{project.title}</h1>
                    {canShare && <Badge tone={isOwner ? undefined : "accent"}>{roleLabels[role]}</Badge>}
                    {remoteId && <Badge><Cloud size={12} aria-hidden />{desktop?.signedIn ? "Synced" : "Sync paused"}</Badge>}
                  </div>
                  <p>{documentSummary(documents)} · edited {relativeTime(lastEdited)}</p>
                </div>
              </div>
            </div>
            {canWrite && documents.length > 0 && (
              <div className="page-header-actions">
                <Button icon={Upload} busy={importing} onClick={() => void importScreenplay()}>Import</Button>
                <Button icon={BookOpen} onClick={() => setCreating("story")}>New story</Button>
                <Button variant="primary" icon={FilePlus} onClick={() => setCreating("screenplay")}>New screenplay</Button>
              </div>
            )}
          </div>

          {!canWrite && <Callout>You can read everything in this project. Ask an owner for edit access to make changes.</Callout>}

          {documents.length === 0 ? (
            <EmptyState icon={FileText} art={<FirstPage />} title="Nothing here yet"
              actions={canWrite && (
                <>
                  <Button icon={Upload} busy={importing} onClick={() => void importScreenplay()}>Import</Button>
                  <Button icon={BookOpen} onClick={() => setCreating("story")}>New story</Button>
                  <Button variant="primary" icon={FilePlus} onClick={() => setCreating("screenplay")}>New screenplay</Button>
                </>
              )}>
              {canWrite
                ? "Start a screenplay, or a story for its logline and synopsis. You can also bring in a screenplay from a Fountain or Final Draft (.fdx) file."
                : "When someone adds a screenplay or story, it will appear here."}
            </EmptyState>
          ) : (
            <>
              {documents.length > 5 && (
                <div className="toolbar" role="search">
                  <label className="search">
                    <Search size={15} aria-hidden />
                    <input ref={searchRef} className="input" type="search" placeholder="Search documents" aria-label="Search documents" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </label>
                  {query && <span className="result-count">{plural(list.length, "document")}</span>}
                </div>
              )}
              {list.length === 0 ? (
                <EmptyState icon={Search} title="Nothing matches" actions={<Button icon={X} onClick={() => setQuery("")}>Clear search</Button>}>
                  Nothing matches “{query}”.
                </EmptyState>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th scope="col">Name</th><th scope="col" className="col-date">Last edited</th><th scope="col" className="col-actions"><span className="visually-hidden">Actions</span></th></tr>
                    </thead>
                    <tbody>
                      {list.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <Link to={documentPath(project.id, d.id)} className="doc-link">
                              <span className="doc-icon">{d.kind === "story" ? <BookOpen size={15} aria-hidden /> : <FileText size={15} aria-hidden />}</span>
                              <span className="doc-title">{d.title}</span>
                              {d.kind === "story" && <span className="doc-kind">Story</span>}
                            </Link>
                          </td>
                          <td className="col-date" title={fullTime(d.updatedAt)}>{relativeTime(d.updatedAt)}</td>
                          <td className="col-actions">
                            <Menu trigger={<IconButton icon={Ellipsis} label={`Actions for ${d.title}`} size="sm" noTooltip />} label={`Actions for ${d.title}`}>
                              <MenuItem icon={FileText} onSelect={() => open(d)}>Open</MenuItem>
                              <MenuItem icon={Pencil} onSelect={() => setRenamingDoc(d)} disabled={!canWrite}>Rename</MenuItem>
                              <MenuSeparator />
                              <MenuItem icon={Trash} onSelect={() => setDeletingDoc(d)} disabled={!canWrite} danger>Delete…</MenuItem>
                            </Menu>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <NameDialog open={creating !== null} onOpenChange={(o) => !o && setCreating(null)}
        title={creating === "story" ? "New story" : "New screenplay"} label={creating === "story" ? "Title" : "Screenplay title"}
        placeholder={creating === "story" ? "e.g. The story" : "e.g. Draft 1"}
        submitLabel={creating === "story" ? "Create story" : "Create screenplay"} onSubmit={create} />
      <NameDialog open={renamingProject} onOpenChange={setRenamingProject} title="Rename project" label="Project name"
        initial={project.title} submitLabel="Save"
        onSubmit={async (title) => {
          await api.renameProject(project.id, title);
          if (online && remoteId) await desktop!.client.remote.renameProject(remoteId, title).catch(() => {});
          reload();
          refreshProjects();
          toast.success("Project renamed");
        }} />
      <NameDialog open={renamingDoc !== undefined} onOpenChange={(o) => !o && setRenamingDoc(undefined)} title={`Rename ${kindWords[renamingDoc?.kind ?? "screenplay"].noun}`}
        label="Title" initial={renamingDoc?.title ?? ""} submitLabel="Save"
        onSubmit={async (title) => {
          await api.renameDocument(renamingDoc!.id, title);
          const remoteDoc = online ? desktop?.links.documents[renamingDoc!.id] : undefined;
          if (remoteDoc) await desktop!.client.remote.renameDocument(remoteDoc, title).catch(() => {});
          reload();
          toast.success(`${kindWords[renamingDoc?.kind ?? "screenplay"].title} renamed`);
        }} />
      <ConfirmDialog open={deletingProject} onOpenChange={setDeletingProject}
        title={remoteId ? `Remove “${project.title}” from this computer?` : `Delete “${project.title}”?`}
        description={remoteId
          ? "It stops syncing and is removed from this computer. The copy in your account stays, for you and everyone it is shared with."
          : `This permanently deletes the project and its ${documentSummary(documents)}${accounts ? ", for everyone it is shared with" : ""}. This cannot be undone.`}
        confirmLabel={remoteId ? "Remove from this computer" : "Delete project"}
        onConfirm={async () => {
          try {
            await removeFromThisComputer(api, desktop?.client, desktop?.links, project.id);
            await desktop?.refresh();
          } catch (e) {
            toast.error("The project was not deleted", errorMessage(e));
            throw e;
          }
          refreshProjects();
          toast.success(remoteId ? "Removed from this computer" : "Project deleted");
          navigate("/");
        }} />
      <ConfirmDialog open={deletingDoc !== undefined} onOpenChange={(o) => !o && setDeletingDoc(undefined)}
        title={`Delete “${deletingDoc?.title ?? ""}”?`}
        description={`This permanently deletes the ${deletingWord.noun} and its history${remoteId ? ", here and in your account, for everyone the project is shared with" : ""}. This cannot be undone.`}
        confirmLabel={`Delete ${deletingWord.noun}`}
        onConfirm={async () => {
          try {
            if (remoteId && !online) throw new Error(`Sign in to sync before deleting a synced ${deletingWord.noun}, so it is deleted everywhere.`);
            await deleteSyncedDocument(api, online ? desktop?.client : undefined, desktop?.links, deletingDoc!.id);
            await desktop?.refresh();
          } catch (e) {
            toast.error(`The ${deletingWord.noun} was not deleted`, errorMessage(e));
            throw e;
          }
          reload();
          toast.success(`${deletingWord.title} deleted`);
        }} />
      {accounts && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={project.id} projectTitle={project.title} role={role}
          onLeft={() => navigate("/")} />
      )}
      {!accounts && online && remoteId && desktop?.account?.account && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={remoteId} projectTitle={project.title} role={role}
          remote={{ api: desktop.client.remote, userId: desktop.account.account.user.id }}
          onLeft={async () => {
            await removeFromThisComputer(api, desktop.client, desktop.links, project.id).catch(() => {});
            await desktop.refresh();
            refreshProjects();
            navigate("/");
          }} />
      )}
    </>
  );
}
