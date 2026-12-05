import { X } from "lucide-react";
import { IconButton } from "../components/Button";
import { modKey } from "../components/Kbd";
import type { SceneEntry } from "./outline";

export interface SceneNavigatorProps {
  scenes: SceneEntry[];
  hidden: boolean;
  readOnly: boolean;
  onReveal: (index: number) => void;
  onClose: () => void;
}

/** The screenplay's scenes, in order; choosing one jumps to it. */
export function SceneNavigator({ scenes, hidden, readOnly, onReveal, onClose }: SceneNavigatorProps) {
  return (
    <aside className="scenes" hidden={hidden} aria-label="Scenes">
      <div className="scenes-header">
        <h2>Scenes <span className="subtle">{scenes.length > 0 ? scenes.length : ""}</span></h2>
        <IconButton icon={X} label="Hide scenes" keys={[modKey, "\\"]} size="sm" onClick={onClose} />
      </div>
      {scenes.length === 0 ? (
        <p className="scenes-empty">
          {readOnly ? "This screenplay has no scene headings yet." : "Scene headings appear here as you write them. Start a line with INT. or EXT."}
        </p>
      ) : (
        <ol>
          {scenes.map((s) => (
            <li key={s.index}>
              <button className="scene-item" onClick={() => onReveal(s.index)} title={s.heading}>
                <span className="scene-number">{s.number}</span>
                <span className="scene-heading">{s.heading}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
