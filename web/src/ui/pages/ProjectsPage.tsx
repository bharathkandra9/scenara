import { ArrowUpDown, Ellipsis, FolderOpen, FolderPlus, Pencil, Search, Trash, Users, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Project } from "../../api/client";
import { useApp } from "../app/context";
import { colorFor, fullTime, initials, plural, relativeTime } from "../app/format";
import { useHotkey } from "../app/hotkeys";
import { Topbar } from "../app/Topbar";
import { Button, IconButton } from "../components/Button";
import { ConfirmDialog } from "../components/Dialog";
import { Badge, EmptyState, LoadError, Skeleton } from "../components/Feedback";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { NameDialog } from "../dialogs/NameDialog";
import { roleLabels } from "../dialogs/ShareDialog";
import { errorMessage } from "../useAsync";

type Scope = "all" | "mine" | "shared";
type Sort = "recent" | "name";

export function projectPath(id: string) {
  return `/projects/${encodeURIComponent(id)}`;
}

/** Filters and orders projects for the grid. Exported for tests. */
export function visibleProjects(projects: Project[], query: string, scope: Scope, sort: Sort): Project[] {
  const q = query.trim().toLocaleLowerCase();
  return projects
    .filter((p) => (q === "" || p.title.toLocaleLowerCase().includes(q)))
    .filter((p) => scope === "all" || (scope === "mine" ? (p.role ?? "owner") === "owner" : (p.role ?? "owner") !== "owner"))
    .sort((a, b) => (sort === "name" ? a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }) : b.updatedAt.localeCompare(a.updatedAt)));
}

export function ProjectsPage() {
  const { api, projects, refreshProjects, accounts } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Project>();
  const [deleting, setDeleting] = useState<Project>();

  useHotkey("n", () => setCreating(true));
  useHotkey("/", () => searchRef.current?.focus());

  const list = useMemo(
    () => (projects.status === "ready" ? visibleProjects(projects.value, query, scope, sort) : []),
    [projects, query, scope, sort],
  );
  const total = projects.status === "ready" ? projects.value.length : 0;

  const create = async (title: string) => {
    const project = await api.createProject(title);
    refreshProjects();
    navigate(projectPath(project.id));
  };

  return (
    <>
      <Topbar crumbs={[{ label: "All projects" }]}>
        <Button variant="primary" icon={FolderPlus} onClick={() => setCreating(true)}>New project</Button>
      </Topbar>
      <div className="page-scroll">
        <div className="page-content">
          <div className="page-header">
            <div>
              <h1>Projects</h1>
              <p>Every screenplay lives in a project{accounts ? ", which you can share with your team" : ""}.</p>
            </div>
          </div>

          {(projects.status !== "ready" || total > 0) && (
            <div className="toolbar" role="search">
              <label className="search">
                <Search size={15} aria-hidden />
                <input ref={searchRef} className="input" type="search" placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              {accounts && (
                <Select<Scope> label="Show" value={scope} onChange={setScope} options={[
                  { value: "all", label: "All projects" },
                  { value: "mine", label: "Owned by me" },
                  { value: "shared", label: "Shared with me" },
                ]} />
              )}
              <div className="toolbar-spacer" />
              {projects.status === "ready" && (query || scope !== "all") && <span className="result-count">{plural(list.length, "project")}</span>}
              <Menu trigger={<Button icon={ArrowUpDown} variant="ghost">{sort === "recent" ? "Last edited" : "Name"}</Button>} label="Sort projects">
                <MenuItem onSelect={() => setSort("recent")}>Last edited</MenuItem>
                <MenuItem onSelect={() => setSort("name")}>Name</MenuItem>
              </Menu>
            </div>
          )}

          {projects.status === "loading" && (
            <div className="card-grid" aria-busy="true" aria-label="Loading projects">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="project-card">
                  <Skeleton width="2.25rem" height="2.25rem" radius="10px" />
                  <Skeleton width="70%" height="1.1rem" />
                  <Skeleton width="45%" height="0.8rem" />
                </div>
              ))}
            </div>
          )}
          {projects.status === "failed" && <LoadError message={`Projects could not be loaded. ${errorMessage(projects.error)}`} onRetry={refreshProjects} />}
          {projects.status === "ready" && total === 0 && (
            <EmptyState icon={FolderOpen} title="Start your first project"
              actions={<Button variant="primary" icon={FolderPlus} onClick={() => setCreating(true)}>New project</Button>}>
              A project holds a film's screenplays and drafts. Create one, then write or import a screenplay into it.
            </EmptyState>
          )}
          {projects.status === "ready" && total > 0 && list.length === 0 && (
            <EmptyState icon={Search} title="No matching projects"
              actions={<Button icon={X} onClick={() => { setQuery(""); setScope("all"); }}>Clear filters</Button>}>
              Nothing matches “{query}”{scope !== "all" ? " in this view" : ""}.
            </EmptyState>
          )}
          {list.length > 0 && (
            <div className="card-grid">
              {list.map((p) => <ProjectCard key={p.id} project={p} accounts={accounts} onRename={() => setRenaming(p)} onDelete={() => setDeleting(p)} />)}
            </div>
          )}
        </div>
      </div>

      <NameDialog open={creating} onOpenChange={setCreating} title="New project" description="You can rename it later."
        label="Project name" placeholder="e.g. The Last Reel" submitLabel="Create project" onSubmit={create} />
      <NameDialog open={renaming !== undefined} onOpenChange={(o) => !o && setRenaming(undefined)} title="Rename project"
        label="Project name" initial={renaming?.title ?? ""} submitLabel="Save"
        onSubmit={async (title) => {
          await api.renameProject(renaming!.id, title);
          refreshProjects();
          toast.success("Project renamed");
        }} />
      <ConfirmDialog open={deleting !== undefined} onOpenChange={(o) => !o && setDeleting(undefined)}
        title={`Delete “${deleting?.title ?? ""}”?`}
        description="This permanently deletes the project, every screenplay in it and their history, for everyone it is shared with. This cannot be undone."
        confirmLabel="Delete project"
        onConfirm={async () => {
          try {
            await api.deleteProject(deleting!.id);
            refreshProjects();
            toast.success("Project deleted");
          } catch (e) {
            toast.error("The project was not deleted", errorMessage(e));
            throw e;
          }
        }} />
    </>
  );
}

interface ProjectCardProps {
  project: Project;
  accounts: boolean;
  onRename: () => void;
  onDelete: () => void;
}

function ProjectCard({ project: p, accounts, onRename, onDelete }: ProjectCardProps) {
  const navigate = useNavigate();
  const role = p.role ?? "owner";
  const owner = role === "owner";
  return (
    <article className="project-card">
      <Link to={projectPath(p.id)} className="card-link" aria-label={`Open ${p.title}`} />
      <div className="card-top">
        <span className="project-icon" style={{ background: colorFor(p.id) }} aria-hidden>{initials(p.title)}</span>
        <Menu trigger={<IconButton icon={Ellipsis} label={`Actions for ${p.title}`} size="sm" noTooltip />} label={`Actions for ${p.title}`}>
          <MenuItem icon={FolderOpen} onSelect={() => navigate(projectPath(p.id))}>Open</MenuItem>
          <MenuItem icon={Pencil} onSelect={onRename} disabled={!owner}>Rename</MenuItem>
          <MenuSeparator />
          <MenuItem icon={Trash} onSelect={onDelete} disabled={!owner} danger>Delete…</MenuItem>
        </Menu>
      </div>
      <h2 className="card-title">{p.title}</h2>
      <div className="card-meta">
        <span title={fullTime(p.updatedAt)}>Edited {relativeTime(p.updatedAt)}</span>
        {accounts && !owner && <Badge tone="accent"><Users size={12} aria-hidden />{roleLabels[role]}</Badge>}
      </div>
    </article>
  );
}
