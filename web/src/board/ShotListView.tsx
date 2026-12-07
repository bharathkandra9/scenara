import { ArrowDown, ArrowUp, Crosshair, FileDown, Plus, Trash } from "lucide-react";
import { useState } from "react";
import type { Doc } from "yjs";
import { useApp } from "../ui/app/context";
import { plural } from "../ui/app/format";
import { Button, IconButton } from "../ui/components/Button";
import { useToast } from "../ui/components/Toast";
import { errorMessage } from "../ui/useAsync";
import { useDocVersion } from "../story/useDocVersion";
import type { SceneBreakdown } from "../production/breakdown";
import { stripboard } from "../production/schedule";
import {
  addShot, moveShot, moveShotToScene, removeShot, setShot, setShotDone, shotAngles, shotList, shotListCsv, shotMovements,
  shotSizeLabels, shotSizes, type Shot, type ShotField,
} from "./shots";

const csvFilter = { name: "CSV spreadsheet", extensions: ["csv"] };

export interface ShotListViewProps {
  doc: Doc;
  title: string;
  scenes: SceneBreakdown[];
  /** elementKeys for the same screenplay. */
  keys: string[];
  editable: boolean;
  onReveal: (element: number) => void;
}

/** Every scene's shots, numbered, with what the camera does in each. */
export function ShotListView({ doc, title, scenes, keys, editable, onReveal }: ShotListViewProps) {
  useDocVersion(doc);
  const { platform } = useApp();
  const toast = useToast();
  const [all, setAll] = useState(true);
  const [exporting, setExporting] = useState(false);
  const list = shotList(doc, scenes, keys);
  const board = stripboard(doc, scenes, keys);
  const dayOf = new Map(board.days.flatMap((d) => d.strips.map((s) => [s.key, d.number] as const)));
  const shown = all ? list.scenes : list.scenes.filter((s) => s.shots.length > 0);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const name = `${title} - shot list.csv`;
      if (await platform.saveTextFile(name, csvFilter, shotListCsv(list))) toast.success("Exported", name);
    } catch (e) {
      toast.error("The shot list could not be exported", errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="shots">
      <div className="shots-toolbar">
        <span className="shots-summary">{plural(list.total, "shot")}{list.total > 0 ? ` · ${list.done} done` : ""}</span>
        <label className="shots-filter">
          <input type="checkbox" checked={!all} onChange={(e) => setAll(!e.target.checked)} />
          Only scenes with shots
        </label>
        <Button size="sm" icon={FileDown} busy={exporting} onClick={() => void exportCsv()}>Export CSV</Button>
      </div>

      {scenes.length === 0 && <p className="scenes-empty">Shots are planned scene by scene. Add a scene heading to start.</p>}
      {scenes.length > 0 && shown.length === 0 && <p className="scenes-empty">No shots yet.</p>}

      {shown.map(({ scene, key, shots }) => (
        <section key={key || scene.element} className="shot-scene" aria-label={`Scene ${scene.number}`}>
          <header className="shot-scene-head">
            <span className="shot-scene-number">{scene.number}</span>
            <h2>{scene.heading}</h2>
            {dayOf.has(key) && <span className="shot-scene-day">Day {dayOf.get(key)}</span>}
            <IconButton icon={Crosshair} size="sm" label={`Go to scene ${scene.number}`} onClick={() => onReveal(scene.element)} />
            {editable && key && <Button size="sm" icon={Plus} onClick={() => addShot(doc, key)}>Add shot</Button>}
          </header>
          {shots.length > 0 && (
            <ShotTable doc={doc} shots={shots} editable={editable} />
          )}
        </section>
      ))}

      {list.orphans.length > 0 && (
        <section className="shot-scene" data-orphans aria-label="Shots whose scene was removed">
          <header className="shot-scene-head">
            <h2>Shots whose scene is no longer in the script</h2>
          </header>
          <p className="shots-note">Move each to another scene, or delete it.</p>
          <ul className="shot-orphans">
            {list.orphans.map((s) => (
              <li key={s.id}>
                <span>{[s.size, s.description].filter(Boolean).join(" · ") || "Untitled shot"}</span>
                {editable && (
                  <>
                    <select className="input" aria-label="Move to scene" value="" onChange={(e) => e.target.value && moveShotToScene(doc, s.id, e.target.value)}>
                      <option value="">Move to scene…</option>
                      {list.scenes.map((x) => <option key={x.key} value={x.key}>{x.scene.number} · {x.scene.heading}</option>)}
                    </select>
                    <IconButton icon={Trash} size="sm" label="Delete shot" onClick={() => removeShot(doc, s.id)} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ShotTable({ doc, shots, editable }: { doc: Doc; shots: (Shot & { number: string })[]; editable: boolean }) {
  const choice = (s: Shot & { number: string }, field: ShotField, label: string, options: readonly string[], labels?: Record<string, string>) => (
    <select className="input" value={s[field]} disabled={!editable} aria-label={`Shot ${s.number}: ${label}`} title={labels?.[s[field]]}
      onChange={(e) => setShot(doc, s.id, field, e.target.value)}>
      <option value="">—</option>
      {/* A value typed elsewhere that isn't one of ours still shows. */}
      {s[field] && !options.includes(s[field]) && <option value={s[field]}>{s[field]}</option>}
      {options.map((o) => <option key={o} value={o}>{labels ? `${o} · ${labels[o]}` : o}</option>)}
    </select>
  );
  const text = (s: Shot & { number: string }, field: ShotField, label: string, placeholder: string, max: number) => (
    <input className="input" value={s[field]} disabled={!editable} aria-label={`Shot ${s.number}: ${label}`} maxLength={max}
      placeholder={editable ? placeholder : undefined} onChange={(e) => setShot(doc, s.id, field, e.target.value)} />
  );
  return (
    <table className="shot-table">
      <thead>
        <tr>
          <th aria-label="Done" /><th>Shot</th><th>Size</th><th>Angle</th><th>Movement</th><th>Lens</th><th>Description</th><th>Notes</th>
          {editable && <th aria-label="Actions" />}
        </tr>
      </thead>
      <tbody>
        {shots.map((s, i) => (
          <tr key={s.id} data-done={s.done || undefined}>
            <td><input type="checkbox" checked={s.done} disabled={!editable} aria-label={`Shot ${s.number} done`} onChange={(e) => setShotDone(doc, s.id, e.target.checked)} /></td>
            <td className="shot-number">{s.number}</td>
            <td>{choice(s, "size", "size", shotSizes, shotSizeLabels)}</td>
            <td>{choice(s, "angle", "angle", shotAngles)}</td>
            <td>{choice(s, "movement", "movement", shotMovements)}</td>
            <td data-field="lens">{text(s, "lens", "lens", "35mm", 20)}</td>
            <td data-field="description">{text(s, "description", "description", "What we see", 300)}</td>
            <td data-field="notes">{text(s, "notes", "notes", "Sound, VFX, gear", 300)}</td>
            {editable && (
              <td className="shot-actions">
                <IconButton icon={ArrowUp} size="sm" label={`Move shot ${s.number} up`} disabled={i === 0} onClick={() => moveShot(doc, s.id, -1)} />
                <IconButton icon={ArrowDown} size="sm" label={`Move shot ${s.number} down`} disabled={i === shots.length - 1} onClick={() => moveShot(doc, s.id, 1)} />
                <IconButton icon={Trash} size="sm" label={`Delete shot ${s.number}`} onClick={() => removeShot(doc, s.id)} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
