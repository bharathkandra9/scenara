import { X } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useState } from "react";
import { plural } from "../ui/app/format";
import { IconButton } from "../ui/components/Button";
import { characterName } from "../ui/workspace/outline";
import {
  breakdownElements, categoryLabels, formatEighths, pagesLabel, tagCategories,
  type SceneBreakdown, type Tag, type TagCategory,
} from "./breakdown";

export interface BreakdownPanelProps {
  scenes: SceneBreakdown[];
  /** The scene holding the cursor, by its position in scenes. */
  current: number;
  editable: boolean;
  onRemove: (tags: Tag[]) => void;
  onReveal: (element: number) => void;
}

/** The breakdown beside the script: the current scene's sheet, or everything the shoot needs. */
export function BreakdownPanel({ scenes, current, editable, onRemove, onReveal }: BreakdownPanelProps) {
  const [view, setView] = useState<"scene" | "elements">("scene");
  return (
    <aside className="breakdown-panel" aria-label="Breakdown">
      <div className="breakdown-head">
        <ToggleGroup.Root type="single" className="segmented" value={view} aria-label="Breakdown view"
          onValueChange={(v) => v && setView(v as "scene" | "elements")}>
          <ToggleGroup.Item value="scene">This scene</ToggleGroup.Item>
          <ToggleGroup.Item value="elements">Whole script</ToggleGroup.Item>
        </ToggleGroup.Root>
      </div>
      {scenes.length === 0 ? (
        <p className="scenes-empty">The breakdown goes scene by scene. Add a scene heading to start one.</p>
      ) : view === "scene" ? (
        <SceneSheet scene={scenes[Math.min(Math.max(current, 0), scenes.length - 1)]!} editable={editable} onRemove={onRemove} />
      ) : (
        <ElementList scenes={scenes} onReveal={onReveal} />
      )}
    </aside>
  );
}

function SceneSheet({ scene, editable, onRemove }: { scene: SceneBreakdown; editable: boolean; onRemove: (tags: Tag[]) => void }) {
  const tagsFor = (category: TagCategory, name: string) =>
    scene.tags.filter((t) => t.category === category && (category === "cast"
      ? characterName(t.text) === name
      : t.text.replace(/\s+/g, " ").trim().toLowerCase() === name.toLowerCase()));
  const lists = tagCategories
    .map((category) => ({ category, names: category === "cast" ? scene.cast : scene.items[category] ?? [] }))
    .filter((l) => l.names.length > 0);
  const tagged = scene.tags.length;

  return (
    <div className="breakdown-sheet">
      <header>
        <p className="breakdown-number">Scene {scene.number}</p>
        <h2>{scene.heading}</h2>
        <dl className="breakdown-facts">
          <div><dt>Setting</dt><dd>{scene.setting || "—"}</dd></div>
          <div><dt>Time</dt><dd>{scene.time || "—"}</dd></div>
          <div><dt>Page</dt><dd>{scene.page}</dd></div>
          <div><dt>Length</dt><dd>{formatEighths(scene.eighths)}</dd></div>
        </dl>
      </header>
      {lists.map(({ category, names }) => (
        <section key={category} className="breakdown-group" data-tag={category}>
          <h3><span className="tag-swatch" aria-hidden />{categoryLabels[category]}</h3>
          <ul>
            {names.map((name) => {
              const tags = tagsFor(category, name);
              return (
                <li key={name}>
                  <span>{name}</span>
                  {editable && tags.length > 0 && (
                    <IconButton icon={X} size="sm" label={`Untag “${name}”`} onClick={() => onRemove(tags)} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p className="breakdown-hint">
        {tagged === 0
          ? "Cast comes from who speaks. For anything else the shoot needs, select the words in the script and choose Tag."
          : `${plural(tagged, "tag")} in this scene. Cast also includes everyone who speaks.`}
      </p>
    </div>
  );
}

function ElementList({ scenes, onReveal }: { scenes: SceneBreakdown[]; onReveal: (element: number) => void }) {
  const elements = breakdownElements(scenes);
  const numbers = new Map(scenes.map((s) => [s.number, s.element]));
  const total = scenes.reduce((sum, s) => sum + s.eighths, 0);
  return (
    <div className="breakdown-sheet">
      <p className="breakdown-hint">{plural(scenes.length, "scene")}, {pagesLabel(total)} in all.</p>
      {tagCategories.filter((c) => elements[c]?.length).map((category) => (
        <section key={category} className="breakdown-group" data-tag={category}>
          <h3><span className="tag-swatch" aria-hidden />{categoryLabels[category]}<span className="breakdown-count">{elements[category]!.length}</span></h3>
          <ul>
            {elements[category]!.map((use) => (
              <li key={use.name}>
                <span>{use.name}</span>
                <span className="breakdown-scenes">
                  {use.scenes.map((n) => (
                    <button key={n} type="button" className="scene-chip" title={`Go to scene ${n}`} onClick={() => onReveal(numbers.get(n)!)}>{n}</button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
