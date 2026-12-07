import { ArrowDown, ArrowUp, ExternalLink, FilePlus2, Link2, Plus, Trash, X } from "lucide-react";
import { useEffect, useState, type DragEvent } from "react";
import { useNavigate } from "react-router";
import type { Doc } from "yjs";
import { useApp } from "../ui/app/context";
import { plural } from "../ui/app/format";
import { Button, IconButton } from "../ui/components/Button";
import { LoadError } from "../ui/components/Feedback";
import { Menu, MenuItem } from "../ui/components/Menu";
import { Select } from "../ui/components/Select";
import { useToast } from "../ui/components/Toast";
import { documentPath } from "../ui/pages/ProjectPage";
import { errorMessage } from "../ui/useAsync";
import {
  actCards, addAct, addCard, addScenes, cardFragment, cardTitle, ensureActs, linkScene, listActs, moveCard,
  removeAct, removeCard, renameAct, sameScene, sceneLinks, type Card, type SceneLink,
} from "./outline";
import { readFragment } from "./schema";
import { projectScreenplays, sceneHeadings, type ProjectScreenplay } from "./scripts";
import { StoryFieldEditor } from "./StoryFieldEditor";
import { useDocVersion } from "./useDocVersion";

const dragType = "application/x-scenara-card";

export interface OutlineBoardProps {
  doc: Doc;
  projectId: string;
  editable: boolean;
  selected: string | undefined;
  onSelect: (card: string | undefined) => void;
}

type Loaded = { status: "loading" } | { status: "ready"; value: ProjectScreenplay[] } | { status: "failed"; error: unknown };

/** The story outline: cards in acts, which can be reordered and linked to the screenplays' scenes. */
export function OutlineBoard({ doc, projectId, editable, selected, onSelect }: OutlineBoardProps) {
  const { api } = useApp();
  const toast = useToast();
  const [screenplays, setScreenplays] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [drop, setDrop] = useState<{ act: string; index: number } | null>(null);
  useDocVersion(doc);

  useEffect(() => {
    if (editable) ensureActs(doc);
  }, [doc, editable]);
  useEffect(() => {
    let active = true;
    setScreenplays({ status: "loading" });
    projectScreenplays(api, projectId).then(
      (value) => active && setScreenplays({ status: "ready", value }),
      (error: unknown) => active && setScreenplays({ status: "failed", error }),
    );
    return () => { active = false; };
  }, [api, projectId, attempt]);

  const acts = listActs(doc);
  const scripts = screenplays.status === "ready" ? screenplays.value : [];
  const card = selected ? acts.flatMap((a) => actCards(doc, a.id)).find((c) => c.id === selected) : undefined;

  const addFrom = (s: ProjectScreenplay) => {
    const act = acts[0]?.id;
    if (!act) return;
    const n = addScenes(doc, act, s.id, sceneHeadings(s));
    toast.success(n > 0 ? `Added ${plural(n, "card")} from “${s.title}”` : `Every scene in “${s.title}” already has a card`,
      n > 0 ? `They are at the end of ${acts[0]!.title}.` : undefined);
  };

  // Dragging: the drop position is shown as a line before the card it lands on.
  const dragOver = (event: DragEvent, act: string, index: number) => {
    if (!editable || !event.dataTransfer.types.includes(dragType)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (drop?.act !== act || drop.index !== index) setDrop({ act, index });
  };
  const dropOn = (event: DragEvent) => {
    const id = event.dataTransfer.getData(dragType);
    event.preventDefault();
    if (id && drop) {
      // Dropping below itself counts the card's own old place.
      const cards = actCards(doc, drop.act);
      const from = cards.findIndex((c) => c.id === id);
      moveCard(doc, id, drop.act, from >= 0 && from < drop.index ? drop.index - 1 : drop.index);
    }
    setDrop(null);
  };

  return (
    <div className="outline">
      {editable && (
        <div className="outline-toolbar">
          <Button size="sm" icon={Plus} onClick={() => addAct(doc, `Act ${acts.length + 1}`)}>Add act</Button>
          <Menu label="Add scenes from a screenplay" align="start"
            trigger={<Button size="sm" icon={FilePlus2} disabled={scripts.length === 0}>Add scenes from a screenplay</Button>}>
            {scripts.map((s) => (
              <MenuItem key={s.id} onSelect={() => addFrom(s)}>{s.title} · {plural(sceneHeadings(s).length, "scene")}</MenuItem>
            ))}
          </Menu>
        </div>
      )}
      {screenplays.status === "failed" && (
        <LoadError message={`The screenplays could not be read. ${errorMessage(screenplays.error)}`} onRetry={() => setAttempt((a) => a + 1)} />
      )}

      <div className="outline-body">
        <div className="outline-acts">
          {acts.length === 0 && <p className="scenes-empty">This outline has no acts yet.</p>}
          {acts.map((act) => {
            const cards = actCards(doc, act.id);
            return (
              <section key={act.id} className="act-column" aria-label={act.title || "Untitled act"}
                onDragOver={(e) => dragOver(e, act.id, cards.length)} onDrop={dropOn} onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
                }}>
                <header className="act-head">
                  <ActTitle key={act.title} title={act.title} editable={editable} onRename={(t) => renameAct(doc, act.id, t)} />
                  <span className="act-count">{cards.length || ""}</span>
                  {editable && cards.length === 0 && acts.length > 1 && (
                    <IconButton icon={Trash} size="sm" label={`Remove ${act.title || "this act"}`} onClick={() => removeAct(doc, act.id)} />
                  )}
                </header>
                <ol className="act-cards">
                  {cards.map((c, i) => (
                    <li key={c.id} data-drop-before={drop?.act === act.id && drop.index === i ? "" : undefined}
                      onDragOver={(e) => {
                        const box = e.currentTarget.getBoundingClientRect();
                        dragOver(e, act.id, e.clientY > box.top + box.height / 2 ? i + 1 : i);
                      }}>
                      <OutlineCard doc={doc} card={c} scripts={scripts} selected={c.id === selected} draggable={editable}
                        onSelect={() => onSelect(c.id === selected ? undefined : c.id)} />
                    </li>
                  ))}
                  {drop?.act === act.id && drop.index === cards.length && <li className="drop-end" aria-hidden />}
                </ol>
                {editable && (
                  <Button size="sm" variant="ghost" icon={Plus} onClick={() => onSelect(addCard(doc, act.id))}>Add card</Button>
                )}
              </section>
            );
          })}
        </div>

        {card && (
          <CardDetail key={card.id} doc={doc} card={card} projectId={projectId} scripts={scripts} editable={editable}
            onClose={() => onSelect(undefined)} />
        )}
      </div>
    </div>
  );
}

function ActTitle({ title, editable, onRename }: { title: string; editable: boolean; onRename: (title: string) => void }) {
  const [value, setValue] = useState(title);
  if (!editable) return <h2 className="act-title">{title || "Untitled act"}</h2>;
  return (
    <input className="act-title" value={value} aria-label="Act title" maxLength={80} placeholder="Untitled act"
      onChange={(e) => setValue(e.target.value)}
      // Read the field itself: on Escape it is reset just before blurring, when state hasn't caught up.
      onBlur={(e) => { const next = e.currentTarget.value.trim(); if (next !== title) onRename(next); }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") { e.currentTarget.value = title; setValue(title); e.currentTarget.blur(); }
      }} />
  );
}

/** Whether a card's scene is still in its screenplay: undefined when it has none. */
function sceneStatus(card: Card, scripts: readonly ProjectScreenplay[]): { script?: ProjectScreenplay; found: boolean } | undefined {
  if (!card.scene) return undefined;
  const script = scripts.find((s) => s.id === card.scene!.document);
  const found = script !== undefined && sceneLinks(script.id, sceneHeadings(script)).some((l) => sameScene(l, card.scene));
  return script ? { script, found } : { found: false };
}

function OutlineCard({ doc, card, scripts, selected, draggable, onSelect }: {
  doc: Doc; card: Card; scripts: readonly ProjectScreenplay[]; selected: boolean; draggable: boolean; onSelect: () => void;
}) {
  const title = cardTitle(doc, card);
  const ownTitle = readFragment(doc, cardFragment(card.id, "title")) !== "";
  const summary = readFragment(doc, cardFragment(card.id, "summary"));
  const status = sceneStatus(card, scripts);
  // Without a title of its own the card already shows the heading; say where the scene is instead.
  const sceneLabel = !status?.found ? "Scene no longer in the screenplay"
    : ownTitle ? card.scene!.heading : `In “${status.script!.title}”`;
  return (
    <button type="button" className="outline-card" aria-pressed={selected} draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.setData(dragType, card.id); e.dataTransfer.effectAllowed = "move"; }}
      onClick={onSelect}>
      <span className="outline-card-title" data-empty={title === "" || undefined}>{title || "Untitled card"}</span>
      {summary && <span className="outline-card-summary">{summary}</span>}
      {status && (
        <span className="outline-card-scene" data-missing={!status.found || undefined}>
          <Link2 size={12} aria-hidden />{sceneLabel}
        </span>
      )}
    </button>
  );
}

function CardDetail({ doc, card, projectId, scripts, editable, onClose }: {
  doc: Doc; card: Card; projectId: string; scripts: readonly ProjectScreenplay[]; editable: boolean; onClose: () => void;
}) {
  const navigate = useNavigate();
  const acts = listActs(doc);
  const cards = actCards(doc, card.act);
  const index = cards.findIndex((c) => c.id === card.id);
  const status = sceneStatus(card, scripts);

  // Each scene is offered once per screenplay; the value encodes its link.
  const encode = (l: SceneLink) => JSON.stringify([l.document, l.heading, l.occurrence]);
  const sceneOptions = [
    { value: "", label: "No scene" },
    ...scripts.flatMap((s) => sceneLinks(s.id, sceneHeadings(s)).map((l, i) => ({
      value: encode(l), label: l.heading, description: `${s.title} · scene ${i + 1}`,
    }))),
  ];
  const current = card.scene ? encode(card.scene) : "";
  if (card.scene && !sceneOptions.some((o) => o.value === current)) {
    sceneOptions.push({ value: current, label: card.scene.heading, description: "No longer in the screenplay" });
  }

  return (
    <aside className="card-detail" aria-label="Card">
      <div className="card-detail-head">
        <h2>Card</h2>
        <IconButton icon={X} size="sm" label="Close card" onClick={onClose} />
      </div>
      <StoryFieldEditor doc={doc} fragment={cardFragment(card.id, "title")} label="Title" single editable={editable}
        hint={card.scene ? `Leave empty to use the scene heading, ${card.scene.heading}.` : "A few words to find the card by."} />
      <StoryFieldEditor doc={doc} fragment={cardFragment(card.id, "summary")} label="Summary" editable={editable}
        hint="What happens, and why it matters to the story." />

      <div className="card-field">
        <span className="card-field-label">Act</span>
        <Select<string> label="Act" value={card.act} disabled={!editable}
          options={acts.map((a) => ({ value: a.id, label: a.title || "Untitled act" }))}
          onChange={(act) => moveCard(doc, card.id, act, actCards(doc, act).length)} />
      </div>
      {editable && (
        <div className="card-field">
          <span className="card-field-label">Position</span>
          <div className="card-move">
            <Button size="sm" icon={ArrowUp} disabled={index <= 0} onClick={() => moveCard(doc, card.id, card.act, index - 1)}>Up</Button>
            <Button size="sm" icon={ArrowDown} disabled={index >= cards.length - 1} onClick={() => moveCard(doc, card.id, card.act, index + 1)}>Down</Button>
          </div>
        </div>
      )}
      <div className="card-field">
        <span className="card-field-label">Scene</span>
        <Select<string> label="Scene" value={current} disabled={!editable || scripts.length === 0} options={sceneOptions}
          onChange={(value) => {
            if (value === "") return linkScene(doc, card.id, undefined);
            const [document, heading, occurrence] = JSON.parse(value) as [string, string, number];
            linkScene(doc, card.id, { document, heading, occurrence });
          }} />
        {status?.script && (
          <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => navigate(documentPath(projectId, status.script!.id))}>
            Open “{status.script.title}”
          </Button>
        )}
      </div>
      {editable && (
        <Button size="sm" variant="ghost" icon={Trash} className="card-delete" onClick={() => { removeCard(doc, card.id); onClose(); }}>
          Delete card
        </Button>
      )}
    </aside>
  );
}
