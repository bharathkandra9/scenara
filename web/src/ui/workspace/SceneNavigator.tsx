import { X } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useState } from "react";
import { IconButton } from "../components/Button";
import { modKey } from "../components/Kbd";
import type { CharacterEntry, SceneEntry } from "./outline";

export type OutlineView = "scenes" | "characters";

export interface SceneNavigatorProps {
  scenes: SceneEntry[];
  characters: CharacterEntry[];
  view: OutlineView;
  onViewChange: (view: OutlineView) => void;
  hidden: boolean;
  readOnly: boolean;
  /** Jumps to the element at index. */
  onReveal: (index: number) => void;
  onClose: () => void;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The screenplay's scenes or characters, in a panel beside the page; choosing one jumps to it. */
export function SceneNavigator({ scenes, characters, view, onViewChange, hidden, readOnly, onReveal, onClose }: SceneNavigatorProps) {
  return (
    <aside className="scenes" hidden={hidden} aria-label={view === "scenes" ? "Scenes" : "Characters"}>
      <div className="scenes-header">
        <ToggleGroup.Root type="single" className="segmented" value={view} aria-label="Show"
          onValueChange={(v) => v && onViewChange(v as OutlineView)}>
          <ToggleGroup.Item value="scenes">Scenes <span className="subtle">{scenes.length || ""}</span></ToggleGroup.Item>
          <ToggleGroup.Item value="characters">Characters <span className="subtle">{characters.length || ""}</span></ToggleGroup.Item>
        </ToggleGroup.Root>
        <IconButton icon={X} label="Hide panel" keys={[modKey, "\\"]} size="sm" onClick={onClose} />
      </div>
      {view === "scenes"
        ? <SceneList scenes={scenes} readOnly={readOnly} onReveal={onReveal} />
        : <CharacterList characters={characters} readOnly={readOnly} onReveal={onReveal} />}
    </aside>
  );
}

function SceneList({ scenes, readOnly, onReveal }: { scenes: SceneEntry[]; readOnly: boolean; onReveal: (index: number) => void }) {
  if (scenes.length === 0) {
    return (
      <p className="scenes-empty">
        {readOnly ? "This screenplay has no scene headings yet." : "Scene headings appear here as you write them. Start a line with INT. or EXT."}
      </p>
    );
  }
  return (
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
  );
}

function CharacterList({ characters, readOnly, onReveal }: { characters: CharacterEntry[]; readOnly: boolean; onReveal: (index: number) => void }) {
  // Choosing the same character again goes on to their next speech.
  const [last, setLast] = useState<{ name: string; speech: number } | null>(null);
  if (characters.length === 0) {
    return (
      <p className="scenes-empty">
        {readOnly ? "No one speaks in this screenplay yet." : `Characters appear here once they speak. Set a line to Character (${modKey}3) and type their name.`}
      </p>
    );
  }
  const choose = (c: CharacterEntry) => {
    const speech = last?.name === c.name ? (last.speech + 1) % c.cues.length : 0;
    setLast({ name: c.name, speech });
    onReveal(c.cues[speech]!);
  };
  return (
    <ol>
      {characters.map((c) => (
        <li key={c.name}>
          <button className="character-item" onClick={() => choose(c)}
            title={c.speeches > 1 ? `${c.name}: choose again for the next speech` : c.name}>
            <span className="character-name">{c.name}</span>
            <span className="character-counts">
              {count(c.speeches, "speech", "speeches")} · {count(c.scenes, "scene", "scenes")}
              {last?.name === c.name && c.speeches > 1 ? ` · ${last.speech + 1} of ${c.speeches}` : ""}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
