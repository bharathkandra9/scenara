import { Ellipsis, Pencil, Share2 } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { CharacterProfiles } from "../../story/CharacterProfiles";
import { OutlineBoard } from "../../story/OutlineBoard";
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

/** A story document: the logline, synopsis, outline and characters behind a project's screenplays. */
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
  const view = requested === "characters" || requested === "outline" ? requested : "overview";
  const character = params.get("character") ?? undefined;
  const card = params.get("card") ?? undefined;
  const show = (next: { view: string; character?: string | undefined; card?: string | undefined }) =>
    setParams(next.view === "overview" ? {} : {
      view: next.view,
      ...(next.character ? { character: next.character } : {}),
      ...(next.card ? { card: next.card } : {}),
    }, { replace: true });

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

      <div className="editor-bar">
        <div className="editor-bar-start" />
        <ToggleGroup.Root type="single" className="segmented" value={view} aria-label="Section"
          onValueChange={(v) => v && show({ view: v })}>
          <ToggleGroup.Item value="overview">Overview</ToggleGroup.Item>
          <ToggleGroup.Item value="outline">Outline</ToggleGroup.Item>
          <ToggleGroup.Item value="characters">Characters</ToggleGroup.Item>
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
          <OutlineBoard doc={sync.doc} projectId={project.id} editable={editable} selected={card}
            onSelect={(id) => show({ view: "outline", card: id })} />
        ) : (
          <CharacterProfiles doc={sync.doc} projectId={project.id} editable={editable} selected={character}
            onSelect={(name) => show({ view: "characters", character: name })} />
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
