import { Ellipsis, Pencil, Share2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { StoryFieldEditor } from "../../story/StoryFieldEditor";
import { useApp } from "../app/context";
import { Topbar } from "../app/Topbar";
import { Button, IconButton } from "../components/Button";
import { Menu, MenuItem } from "../components/Menu";
import { useToast } from "../components/Toast";
import { NameDialog } from "../dialogs/NameDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { LiveState, SaveState } from "../workspace/indicators";
import { SyncWarnings, useLiveUpdates, type Session, type SessionStatus } from "../workspace/session";

/** A story document: the logline and synopsis behind a project's screenplays. */
export function StoryWorkspace({ session, state }: { session: Session; state: SessionStatus }) {
  const { api, accounts, desktop, refreshProjects } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const { sync, project, remote } = session;
  const [meta, setMeta] = useState(session.meta);
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const { live, connected, accessEnded } = useLiveUpdates(session);
  const editable = !session.readOnly && !accessEnded;
  const projectPath = `/projects/${encodeURIComponent(project.id)}`;

  return (
    <>
      <Topbar crumbs={[{ label: "All projects", to: "/" }, { label: project.title, to: projectPath }, { label: meta.title }]}>
        <SaveState status={state.status} readOnly={session.readOnly} />
        {live && <LiveState connected={connected} />}
        {(accounts || remote) && <Button icon={Share2} onClick={() => setSharing(true)}><span className="label-wide">Share</span></Button>}
        <Menu trigger={<IconButton icon={Ellipsis} label="Story actions" />} label="Story actions">
          <MenuItem icon={Pencil} onSelect={() => setRenaming(true)} disabled={session.readOnly}>Rename</MenuItem>
        </Menu>
      </Topbar>
      <SyncWarnings session={session} state={state} accessEnded={accessEnded} noun="story" />

      <div className="story-desk">
        <article className="story-sheet" aria-label={meta.title}>
          <header className="story-header">
            <p className="story-kind">Story</p>
            <h1>{meta.title}</h1>
          </header>
          <StoryFieldEditor doc={sync.doc} field="logline" label="Logline" single wordLimit={50} editable={editable}
            hint="The story in one or two sentences: who wants what, and what stands in their way." />
          <StoryFieldEditor doc={sync.doc} field="synopsis" label="Synopsis" editable={editable}
            hint="What happens, from beginning to end, in a page or two. Press Enter for a new paragraph." />
        </article>
      </div>

      <NameDialog open={renaming} onOpenChange={setRenaming} title="Rename story" label="Title" initial={meta.title} submitLabel="Save"
        onSubmit={async (title) => {
          setMeta(await api.renameDocument(meta.id, title));
          if (remote) await desktop?.client.remote.renameDocument(remote.id, title).catch(() => {});
          refreshProjects();
          toast.success("Story renamed");
        }} />
      {accounts && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={project.id} projectTitle={project.title} role={project.role ?? "owner"}
          onLeft={() => navigate("/")} />
      )}
      {!accounts && remote && desktop?.account?.account && desktop.links.projects[project.id] && (
        <ShareDialog open={sharing} onOpenChange={setSharing} projectId={desktop.links.projects[project.id]!} projectTitle={project.title}
          role={session.role} remote={{ api: desktop.client.remote, userId: desktop.account.account.user.id }}
          onLeft={() => navigate(projectPath)} />
      )}
    </>
  );
}
