import { Ellipsis, Pencil, Share2 } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { OutlineBoard } from "../../story/OutlineBoard";
import { ProfileBrowser } from "../../story/ProfileBrowser";
import { StoryEntries } from "../../story/StoryEntries";
import { storyFields } from "../../story/schema";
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

/** A story document: everything behind a project's screenplays, from the logline to research notes. */

const views = ["overview", "outline", "characters", "locations", "timeline", "research"] as const;
type View = (typeof views)[number];
const viewLabels: Record<View, string> = {
  overview: "Overview", outline: "Outline", characters: "Characters", locations: "Locations", timeline: "Timeline", research: "Research",
};
/** The address parameter holding what is open in each view. */
const itemParam: Partial<Record<View, string>> = { outline: "card", characters: "character", locations: "location", timeline: "entry", research: "entry" };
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
  // The view and character live in the address, so a profile can be linked to.
  const [params, setParams] = useSearchParams();
  const requested = params.get("view");
  const view: View = views.find((v) => v === requested) ?? "overview";
  const param = itemParam[view];
  const item = param ? params.get(param) ?? undefined : undefined;
  const show = (next: View, open?: string) => {
    const key = itemParam[next];
    setParams(next === "overview" ? {} : { view: next, ...(key && open ? { [key]: open } : {}) }, { replace: true });
  };
  const select = (open: string | undefined) => show(view, open);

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

      <div className="editor-bar story-bar">
        <div className="editor-bar-start" />
        <ToggleGroup.Root type="single" className="segmented" value={view} aria-label="Section"
          onValueChange={(v) => v && show(v as View)}>
          {views.map((v) => <ToggleGroup.Item key={v} value={v}>{viewLabels[v]}</ToggleGroup.Item>)}
        </ToggleGroup.Root>
        <div className="editor-bar-end" />
      </div>
      <div className="story-desk">
        {view === "overview" ? (
          <article className="story-sheet" aria-label={meta.title}>
            <header className="story-header">
              <p className="story-kind">Story</p>
              <h1>{meta.title}</h1>
            </header>
            <StoryFieldEditor doc={sync.doc} fragment={storyFields.logline} label="Logline" single wordLimit={50} editable={editable}
              hint="The story in one or two sentences: who wants what, and what stands in their way." />
            <StoryFieldEditor doc={sync.doc} fragment={storyFields.synopsis} label="Synopsis" editable={editable}
              hint="What happens, from beginning to end, in a page or two. Press Enter for a new paragraph." />
          </article>
        ) : view === "outline" ? (
          <OutlineBoard doc={sync.doc} projectId={project.id} editable={editable} selected={item} onSelect={select} />
        ) : view === "characters" || view === "locations" ? (
          <ProfileBrowser key={view} kind={view === "characters" ? "character" : "location"} doc={sync.doc} projectId={project.id}
            editable={editable} selected={item} onSelect={select} />
        ) : (
          <StoryEntries key={view} list={view} doc={sync.doc} editable={editable} selected={item} onSelect={select} />
        )}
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
