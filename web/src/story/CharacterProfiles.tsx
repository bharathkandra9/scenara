import { Plus, Trash, UserRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { Doc } from "yjs";
import { useApp } from "../ui/app/context";
import { plural } from "../ui/app/format";
import { Button } from "../ui/components/Button";
import { LoadError } from "../ui/components/Feedback";
import { errorMessage } from "../ui/useAsync";
import {
  addCharacter, addedCharacters, characterRole, profileFragment, removeCharacter, storyCharacters,
  type CharacterSummary, type ProfileField, type ScriptAppearance,
} from "./characters";
import { scriptCharacters } from "./scriptCharacters";
import { StoryFieldEditor } from "./StoryFieldEditor";

const sections: { field: ProfileField; label: string; hint: string; single?: boolean }[] = [
  { field: "role", label: "Role", hint: "Their part in the story, in a few words: the hero, her mentor, the rival.", single: true },
  { field: "bio", label: "Background", hint: "Who they are: age, work, history, how they talk." },
  { field: "want", label: "Wants", hint: "What they are after, and what stands in their way." },
  { field: "arc", label: "Arc", hint: "How they change between the first page and the last." },
];

/** Re-renders when the story document changes, from here or anyone else. */
function useDocVersion(doc: Doc): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    doc.on("update", bump);
    return () => doc.off("update", bump);
  }, [doc]);
  return version;
}

export interface CharacterProfilesProps {
  doc: Doc;
  projectId: string;
  editable: boolean;
  selected: string | undefined;
  onSelect: (name: string | undefined) => void;
}

/** The story's characters: everyone who speaks in the project's screenplays, and anyone added by hand. */
export function CharacterProfiles({ doc, projectId, editable, selected, onSelect }: CharacterProfilesProps) {
  const { api } = useApp();
  const [script, setScript] = useState<{ status: "loading" } | { status: "ready"; value: ScriptAppearance[] } | { status: "failed"; error: unknown }>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState("");
  useDocVersion(doc);

  useEffect(() => {
    let active = true;
    setScript({ status: "loading" });
    scriptCharacters(api, projectId).then(
      (value) => active && setScript({ status: "ready", value }),
      (error: unknown) => active && setScript({ status: "failed", error }),
    );
    return () => { active = false; };
  }, [api, projectId, attempt]);

  const characters = storyCharacters(script.status === "ready" ? script.value : [], addedCharacters(doc));
  const current = characters.find((c) => c.name === selected) ?? (script.status === "ready" ? characters[0] : undefined);

  const add = (event: FormEvent) => {
    event.preventDefault();
    const name = addCharacter(doc, adding);
    if (name) {
      setAdding("");
      onSelect(name);
    }
  };

  return (
    <div className="story-characters">
      <aside className="character-index" aria-label="Characters">
        {editable && (
          <form className="character-add" onSubmit={add}>
            <input className="input" value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a character"
              aria-label="New character's name" maxLength={80} />
            <Button type="submit" size="sm" icon={Plus} disabled={adding.trim() === ""}>Add</Button>
          </form>
        )}
        {script.status === "failed" && (
          <LoadError message={`The screenplays could not be read. ${errorMessage(script.error)}`} onRetry={() => setAttempt((a) => a + 1)} />
        )}
        {script.status === "ready" && characters.length === 0 && (
          <p className="scenes-empty">
            Characters appear here once they speak in one of this project’s screenplays{editable ? ", or when you add them above." : "."}
          </p>
        )}
        <ol>
          {characters.map((c) => (
            <li key={c.name}>
              <button className="character-item" aria-current={c.name === current?.name || undefined} onClick={() => onSelect(c.name)}>
                <span className="character-name">{c.name}</span>
                <span className="character-counts">{characterRole(doc, c.name) || summary(c)}</span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      {current ? (
        <article className="story-sheet" aria-label={`${current.name}’s profile`}>
          <header className="story-header">
            <p className="story-kind">Character</p>
            <div className="profile-title">
              <h1>{current.name}</h1>
              {editable && current.added && !current.appearance && (
                <Button size="sm" variant="ghost" icon={Trash} onClick={() => { removeCharacter(doc, current.name); onSelect(undefined); }}>
                  Remove
                </Button>
              )}
            </div>
            <p className="profile-appearance">{appearance(current)}</p>
          </header>
          {sections.map((s) => (
            <StoryFieldEditor key={`${current.name}.${s.field}`} doc={doc} fragment={profileFragment(current.name, s.field)}
              label={s.label} hint={s.hint} single={s.single === true} editable={editable} />
          ))}
        </article>
      ) : (
        script.status === "ready" && (
          <div className="profile-empty">
            <UserRound size={28} aria-hidden />
            <p>Choose a character to write their profile.</p>
          </div>
        )
      )}
    </div>
  );
}

function summary(c: CharacterSummary): string {
  return c.appearance ? plural(c.appearance.speeches, "speech", "speeches") : "Not in a screenplay yet";
}

function appearance(c: CharacterSummary): string {
  const a = c.appearance;
  if (!a) return "Not in a screenplay yet. Their profile links up as soon as they speak in one.";
  return `${plural(a.speeches, "speech", "speeches")} in ${plural(a.scenes, "scene")} · ${a.screenplays.join(", ")}`;
}
