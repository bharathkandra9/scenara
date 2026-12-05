import { Ellipsis, FilePlus, FileText, LogOut, Pencil, Search, Share2, Trash, Upload, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { DocumentMeta, Project } from "../../api/client";
import { useApp } from "../app/context";
import { colorFor, fullTime, initials, plural, relativeTime } from "../app/format";
import { useHotkey } from "../app/hotkeys";
import { Topbar } from "../app/Topbar";
import { Button, IconButton } from "../components/Button";
import { ConfirmDialog } from "../components/Dialog";
import { Badge, Callout, EmptyState, LoadError, Skeleton } from "../components/Feedback";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { useToast } from "../components/Toast";
import { NameDialog } from "../dialogs/NameDialog";
import { roleLabels, ShareDialog } from "../dialogs/ShareDialog";
import { errorMessage, useAsync } from "../useAsync";
import { NotFoundPage } from "./NotFoundPage";
import { isNotFound } from "./errors";

export const fountainFilter = { name: "Fountain screenplay", extensions: ["fountain", "txt"] };

export function documentPath(projectId: string, documentId: string) {
  return `/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(documentId)}`;
}

export function ProjectPage() {
  const { projectId = "" } = useParams();
  const { api } = useApp();
  const [data, reload] = useAsync(
    async () => {
      const [project, documents] = await Promise.all([api.getProject(projectId), api.listDocuments(projectId)]);
      return { project, documents };
    },
    [api, projectId],
  );

  if (data.status === "failed" && isNotFound(data.error)) {
    return <NotFoundPage title="Project not found" message="It may have been deleted, or you no longer have access to it." />;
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
  const { api, platform, accounts, refreshProjects } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const searchRef = useRef<HTMLInputElement>(null);
  const role = project.role ?? "owner"; // the desktop's single user owns everything
  const canWrite = role !== "viewer";
  const isOwner = role === "owner";

  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [renamingProject, setRenamingProject] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [renamingDoc, setRenamingDoc] = useState<DocumentMeta>();
  const [deletingDoc, setDeletingDoc] = useState<DocumentMeta>();

  useHotkey("n", () => setCreating(true), canWrite);
  useHotkey("/", () => searchRef.current?.focus());

  const list = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return documents
      .filter((d) => q === "" || d.title.toLocaleLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [documents, query]);

  const open = (doc: DocumentMeta) => navigate(documentPath(project.id, doc.id));

  const create = async (title: string) => {
    const doc = await api.createDocument(project.id, title);
    refreshProjects();
    open(doc);
  };

  const importFountain = async () => {
    setImporting(true);
    try {
      const file = await platform.openTextFile(fountainFilter);
      if (!file) return;
      const screenplay = await api.importFountain(file.text);
      const title = file.name.replace(/\.(fountain|txt)$/i, "") || "Imported screenplay";
      const doc = await api.createDocument(project.id, title);
      // The imported screenplay becomes the document's first Yjs update.
      // The editor's libraries load only when needed, keeping the first page light.
      const [Y, { writeScreenplay }] = await Promise.all([import("yjs"), import("../../editor/model")]);
      const ydoc = new Y.Doc();
      writeScreenplay(ydoc, screenplay);
      await api.appendUpdate(doc.id, Y.encodeStateAsUpdate(ydoc));
      ydoc.destroy();
      refreshProjects();
      toast.success(`Imported “${title}”`, plural(screenplay.elements.length, "element"));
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
        {accounts && <Button icon={Share2} onClick={() => setSharing(true)}>Share</Button>}
        <Menu trigger={<IconButton icon={Ellipsis} label="Project actions" />} label="Project actions">
          <MenuItem icon={Pencil} onSelect={() => setRenamingProject(true)} disabled={!isOwner}>Rename project</MenuItem>
          {accounts && <MenuItem icon={Share2} onSelect={() => setSharing(true)}>Manage access</MenuItem>}
          <MenuSeparator />
          {accounts && !isOwner ? (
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
                    {accounts && <Badge tone={isOwner ? undefined : "accent"}>{roleLabels[role]}</Badge>}
                  </div>
                  <p>{plural(documents.length, "screenplay")} · edited {relativeTime(lastEdited)}</p>
                </div>
              </div>
            </div>
            {canWrite && (
              <div className="page-header-actions">
                <Button icon={Upload} busy={importing} onClick={() => void importFountain()}>Import Fountain</Button>
                <Button variant="primary" icon={FilePlus} onClick={() => setCreating(true)}>New screenplay</Button>
              </div>
            )}
          </div>

          {!canWrite && <Callout>You can read everything in this project. Ask an owner for edit access to make changes.</Callout>}

          {documents.length === 0 ? (
            <EmptyState icon={FileText} title="No screenplays yet"
              actions={canWrite && (
                <>
                  <Button icon={Upload} busy={importing} onClick={() => void importFountain()}>Import Fountain</Button>
                  <Button variant="primary" icon={FilePlus} onClick={() => setCreating(true)}>New screenplay</Button>
                </>
              )}>
              {canWrite ? "Start a blank screenplay, or bring one in from a Fountain file." : "When someone adds a screenplay, it will appear here."}
            </EmptyState>
          ) : (
            <>
              {documents.length > 5 && (
                <div className="toolbar" role="search">
                  <label className="search">
                    <Search size={15} aria-hidden />
                    <input ref={searchRef} className="input" type="search" placeholder="Search screenplays" aria-label="Search screenplays" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </label>
                  {query && <span className="result-count">{plural(list.length, "screenplay")}</span>}
                </div>
              )}
              {list.length === 0 ? (
                <EmptyState icon={Search} title="No matching screenplays" actions={<Button icon={X} onClick={() => setQuery("")}>Clear search</Button>}>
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
                              <span className="doc-icon"><FileText size={15} aria-hidden /></span>
                              <span>{d.title}</span>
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

      <NameDialog open={creating} onOpenChange={setCreating} title="New screenplay" label="Screenplay title"
        placeholder="e.g. Draft 1" submitLabel="Create screenplay" onSubmit={create} />
      <NameDialog open={renamingProject} onOpenChange={setRenamingProject} title="Rename project" label="Project name"
        initial={project.title} submitLabel="Save"
        onSubmit={async (title) => {
          await api.renameProject(project.id, title);
          reload();
          refreshProjects();
          toast.success("Project renamed");
        }} />
      <NameDialog open={renamingDoc !== undefined} onOpenChange={(o) => !o && setRenamingDoc(undefined)} title="Rename screenplay"
        label="Screenplay title" initial={renamingDoc?.title ?? ""} submitLabel="Save"
        onSubmit={async (title) => {
          await api.renameDocument(renamingDoc!.id, title);
          reload();
          toast.success("Screenplay renamed");
        }} />
      <ConfirmDialog open={deletingProject} onOpenChange={setDeletingProject} title={`Delete “${project.title}”?`}
        description={`This permanently deletes the project and its ${plural(documents.length, "screenplay")}${accounts ? ", for everyone it is shared with" : ""}. This cannot be undone.`}
        confirmLabel="Delete project"
        onConfirm={async () => {
          try {
            await api.deleteProject(project.id);
          } catch (e) {
            toast.error("The project was not deleted", errorMessage(e));
            throw e;
          }
          refreshProjects();
          toast.success("Project deleted");
          navigate("/");
        }} />
      <ConfirmDialog open={deletingDoc !== undefined} onOpenChange={(o) => !o && setDeletingDoc(undefined)}
        title={`Delete “${deletingDoc?.title ?? ""}”?`} description="This permanently deletes the screenplay and its history. This cannot be undone."
        confirmLabel="Delete screenplay"
        onConfirm={async () => {
          try {
            await api.deleteDocument(deletingDoc!.id);
          } catch (e) {
            toast.error("The screenplay was not deleted", errorMessage(e));
            throw e;
          }
          reload();
          toast.success("Screenplay deleted");
        }} />
      {accounts && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={project.id} projectTitle={project.title} role={role}
          onLeft={() => navigate("/")} />
      )}
    </>
  );
}
