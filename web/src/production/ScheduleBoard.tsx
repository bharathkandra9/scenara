import { ArrowDown, ArrowUp, CalendarPlus, ClipboardList, Crosshair, Trash } from "lucide-react";
import { useState, type DragEvent, type KeyboardEvent } from "react";
import type { Doc } from "yjs";
import { plural } from "../ui/app/format";
import { Button, IconButton } from "../ui/components/Button";
import { Select } from "../ui/components/Select";
import { formatEighths, pagesLabel, type SceneBreakdown } from "./breakdown";
import { CallSheetView, dateLabel } from "./CallSheetView";
import { addDay, castNumbers, moveStrip, removeDay, setDayDate, stripboard, stripKind, type Strip } from "./schedule";

const dragType = "application/x-scenara-strip";
const unscheduled = "unscheduled";

export interface ScheduleBoardProps {
  doc: Doc;
  /** The production's name, for call sheets. */
  title: string;
  scenes: SceneBreakdown[];
  /** elementKeys for the same screenplay. */
  keys: string[];
  editable: boolean;
  onReveal: (element: number) => void;
}

/** The stripboard: one strip per scene, grouped into shoot days. */
export function ScheduleBoard({ doc, title, scenes, keys, editable, onReveal }: ScheduleBoardProps) {
  const [selected, setSelected] = useState<string>();
  const [sheetDay, setSheetDay] = useState<string>();
  const [drop, setDrop] = useState<{ day: string; index: number } | null>(null);
  const board = stripboard(doc, scenes, keys);
  const cast = castNumbers(scenes);
  const scheduled = board.days.reduce((n, d) => n + d.strips.length, 0);
  const total = scenes.reduce((n, s) => n + s.eighths, 0);

  const stripsOf = (day: string) => (day === unscheduled ? board.unscheduled : board.days.find((d) => d.id === day)?.strips ?? []);
  /** Puts a strip at index among a day's strips as they are shown now. */
  const place = (key: string, day: string, index: number) => {
    if (day === unscheduled) return moveStrip(doc, key, null, [], 0);
    const shown = stripsOf(day).map((s) => s.key);
    const from = shown.indexOf(key);
    const others = shown.filter((k) => k !== key);
    moveStrip(doc, key, day, others, from >= 0 && from < index ? index - 1 : index);
  };
  const dayOf = (key: string) => board.days.find((d) => d.strips.some((s) => s.key === key))?.id ?? unscheduled;
  const step = (key: string, by: -1 | 1) => {
    const day = dayOf(key);
    const i = stripsOf(day).findIndex((s) => s.key === key);
    if (day !== unscheduled && i + by >= 0 && i + by < stripsOf(day).length) place(key, day, by > 0 ? i + 2 : i - 1);
  };

  const dragOver = (event: DragEvent, day: string, index: number) => {
    if (!editable || !event.dataTransfer.types.includes(dragType)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (drop?.day !== day || drop.index !== index) setDrop({ day, index });
  };
  const dropOn = (event: DragEvent) => {
    event.preventDefault();
    const key = event.dataTransfer.getData(dragType);
    if (key && drop) place(key, drop.day, drop.index);
    setDrop(null);
  };

  const section = (day: string, strips: Strip[], empty: string) => (
    <ol className="strips" onDragOver={(e) => dragOver(e, day, strips.length)} onDrop={dropOn}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null); }}>
      {strips.length === 0 && <li className="strips-empty">{empty}</li>}
      {strips.map((s, i) => (
        <li key={s.key} data-drop-before={drop?.day === day && drop.index === i ? "" : undefined}
          onDragOver={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            dragOver(e, day, e.clientY > box.top + box.height / 2 ? i + 1 : i);
          }}>
          <StripRow strip={s} cast={cast} selected={s.key === selected} draggable={editable}
            onSelect={() => setSelected(s.key === selected ? undefined : s.key)}
            onKeyDown={(e) => {
              if (!editable || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
              e.preventDefault();
              step(s.key, e.key === "ArrowUp" ? -1 : 1);
            }} />
          {s.key === selected && (
            <div className="strip-actions">
              {editable && (
                <>
                  <Select label="Shoot day" value={day} onChange={(d) => place(s.key, d, stripsOf(d).length)}
                    options={[{ value: unscheduled, label: "Not scheduled" }, ...board.days.map((d) => ({ value: d.id, label: `Day ${d.number}` }))]} />
                  {day !== unscheduled && (
                    <>
                      <Button size="sm" icon={ArrowUp} disabled={i === 0} onClick={() => step(s.key, -1)}>Up</Button>
                      <Button size="sm" icon={ArrowDown} disabled={i === strips.length - 1} onClick={() => step(s.key, 1)}>Down</Button>
                    </>
                  )}
                </>
              )}
              <Button size="sm" variant="ghost" icon={Crosshair} onClick={() => onReveal(s.scene.element)}>Go to scene</Button>
            </div>
          )}
        </li>
      ))}
      {drop?.day === day && drop.index === strips.length && strips.length > 0 && <li className="drop-end" aria-hidden />}
    </ol>
  );

  const sheet = board.days.find((d) => d.id === sheetDay);
  if (sheet) {
    return (
      <CallSheetView doc={doc} title={title} days={board.days} day={sheet} castNumbers={cast} editable={editable}
        onDay={setSheetDay} onBack={() => setSheetDay(undefined)} />
    );
  }

  return (
    <div className="schedule">
      <div className="schedule-toolbar">
        {editable && <Button size="sm" icon={CalendarPlus} onClick={() => addDay(doc)}>Add shoot day</Button>}
        <span className="schedule-summary">
          {plural(board.days.length, "day")} · {scheduled} of {plural(scenes.length, "scene")} scheduled · {pagesLabel(total)}
        </span>
      </div>
      {cast.size > 0 && (
        <p className="schedule-cast" aria-label="Cast numbers">
          {[...cast].map(([name, n]) => <span key={name}><b>{n}</b> {name}</span>)}
        </p>
      )}
      {board.days.map((d) => (
        <section key={d.id} className="shoot-day" aria-label={`Day ${d.number}`}>
          <header className="shoot-day-head">
            <h2>Day {d.number}</h2>
            <input type="date" className="input" value={d.date} aria-label={`Day ${d.number} date`} disabled={!editable}
              onChange={(e) => setDayDate(doc, d.id, e.target.value)} />
            {d.date && <span className="shoot-day-date">{dateLabel(d.date)}</span>}
            <span className="shoot-day-total">{plural(d.strips.length, "scene")} · {pagesLabel(d.eighths)}</span>
            <Button size="sm" icon={ClipboardList} onClick={() => setSheetDay(d.id)}>Call sheet</Button>
            {editable && <IconButton icon={Trash} size="sm" label={`Remove day ${d.number}`} onClick={() => removeDay(doc, d.id)} />}
          </header>
          {section(d.id, d.strips, editable ? "Drag scenes here, or open a scene and choose this day." : "No scenes yet.")}
        </section>
      ))}
      <section className="shoot-day" data-unscheduled aria-label="Not scheduled">
        <header className="shoot-day-head">
          <h2>Not scheduled</h2>
          <span className="shoot-day-total">{plural(board.unscheduled.length, "scene")}</span>
        </header>
        {section(unscheduled, board.unscheduled, scenes.length === 0 ? "Scenes appear here once the script has scene headings." : "Every scene is scheduled.")}
      </section>
    </div>
  );
}

function StripRow({ strip, cast, selected, draggable, onSelect, onKeyDown }: {
  strip: Strip; cast: Map<string, number>; selected: boolean; draggable: boolean;
  onSelect: () => void; onKeyDown: (e: KeyboardEvent) => void;
}) {
  const s = strip.scene;
  const ids = s.cast.map((n) => cast.get(n)).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
  return (
    <button type="button" className="strip" data-kind={stripKind(s)} aria-pressed={selected} draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.setData(dragType, strip.key); e.dataTransfer.effectAllowed = "move"; }}
      onClick={onSelect} onKeyDown={onKeyDown}
      aria-label={`Scene ${s.number}: ${s.heading}, ${pagesLabel(s.eighths)}`}>
      <span className="strip-number">{s.number}</span>
      <span className="strip-setting">{[s.setting, s.time].filter(Boolean).join(" · ") || "—"}</span>
      <span className="strip-location" title={s.heading}>{s.set || s.location || s.heading}</span>
      <span className="strip-cast" title={s.cast.join(", ")}>{ids.join(", ")}</span>
      <span className="strip-length">{formatEighths(s.eighths)}</span>
    </button>
  );
}
