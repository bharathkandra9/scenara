import { MapPin, Plus, Trash, UserRound, type LucideIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { Doc } from "yjs";
import { useApp } from "../ui/app/context";
import { plural } from "../ui/app/format";
import { Button } from "../ui/components/Button";
import { LoadError } from "../ui/components/Feedback";
import { errorMessage } from "../ui/useAsync";
import {
  addedProfiles, addProfile, profileEntries, profileFragment, profileSummary, removeProfile,
  type ProfileEntry, type ProfileKind, type ScriptAppearance,
} from "./profiles";
import { projectScreenplays, scriptCharacters, scriptLocations, type ProjectScreenplay } from "./scripts";
import { StoryFieldEditor } from "./StoryFieldEditor";
import { useDocVersion } from "./useDocVersion";

interface Section {
  field: string;
  label: string;
  hint: string;
  single?: boolean;
}

/** What differs between the character and location profiles. */
interface ProfileConfig {
  icon: LucideIcon;
  /** The heading over a profile. */
  title: string;
  addLabel: string;
  sections: Section[];
  fromScripts: (screenplays: readonly ProjectScreenplay[]) => ScriptAppearance[];
  /** The line under a name in the list, before a summary is written. */
  count: (a: ScriptAppearance) => string;
  /** The line under the name in a profile. */
  appearance: (a: ScriptAppearance) => string;
  absent: string;
  empty: (editable: boolean) => string;
  choose: string;
}

const configs: Record<ProfileKind, ProfileConfig> = {
  character: {
    icon: UserRound,
    title: "Character",
    addLabel: "Add a character",
    sections: [
      { field: "role", label: "Role", hint: "Their part in the story, in a few words: the hero, her mentor, the rival.", single: true },
      { field: "bio", label: "Background", hint: "Who they are: age, work, history, how they talk." },
      { field: "want", label: "Wants", hint: "What they are after, and what stands in their way." },
      { field: "arc", label: "Arc", hint: "How they change between the first page and the last." },
    ],
    fromScripts: scriptCharacters,
    count: (a) => plural(a.speeches ?? 0, "speech", "speeches"),
    appearance: (a) => `${plural(a.speeches ?? 0, "speech", "speeches")} in ${plural(a.scenes, "scene")} · ${a.screenplays.join(", ")}`,
    absent: "Not in a screenplay yet. Their profile links up as soon as they speak in one.",
    empty: (editable) => `Characters appear here once they speak in one of this project’s screenplays${editable ? ", or when you add them above." : "."}`,
    choose: "Choose a character to write their profile.",
  },
  location: {
    icon: MapPin,
    title: "Location",
    addLabel: "Add a location",
    sections: [
      { field: "summary", label: "In short", hint: "What the place is, in a few words: a closing cinema, Maya’s flat.", single: true },
      { field: "description", label: "Description", hint: "What it looks, sounds and smells like, and what it says about the people there." },
      { field: "story", label: "In the story", hint: "What happens here, and how it changes over the story." },
      { field: "practical", label: "For the shoot", hint: "Practical notes: real places that could stand in, access, permits, sound." },
    ],
    fromScripts: scriptLocations,
    count: (a) => plural(a.scenes, "scene"),
    appearance: (a) => `${plural(a.scenes, "scene")} · ${a.screenplays.join(", ")}`,
    absent: "Not in a screenplay yet. The profile links up as soon as a scene heading uses this location.",
    empty: (editable) => `Locations appear here once a scene heading in one of this project’s screenplays uses them${editable ? ", or when you add them above." : "."}`,
    choose: "Choose a location to describe it.",
  },
};

export interface ProfileBrowserProps {
  kind: ProfileKind;
  doc: Doc;
  projectId: string;
  editable: boolean;
  selected: string | undefined;
  onSelect: (name: string | undefined) => void;
}

/** A story's characters or locations: those in the project's screenplays, and any added by hand. */
export function ProfileBrowser({ kind, doc, projectId, editable, selected, onSelect }: ProfileBrowserProps) {
  const { api } = useApp();
  const config = configs[kind];
  const [script, setScript] = useState<{ status: "loading" } | { status: "ready"; value: ScriptAppearance[] } | { status: "failed"; error: unknown }>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState("");
  useDocVersion(doc);

  useEffect(() => {
    let active = true;
    setScript({ status: "loading" });
    projectScreenplays(api, projectId).then(config.fromScripts).then(
      (value) => active && setScript({ status: "ready", value }),
      (error: unknown) => active && setScript({ status: "failed", error }),
    );
    return () => { active = false; };
  }, [api, projectId, attempt, config]);

  const entries = profileEntries(script.status === "ready" ? script.value : [], addedProfiles(doc, kind));
  const current = entries.find((c) => c.name === selected) ?? (script.status === "ready" ? entries[0] : undefined);

  const add = (event: FormEvent) => {
    event.preventDefault();
    const name = addProfile(doc, kind, adding);
    if (name) {
      setAdding("");
      onSelect(name);
    }
  };
  const line = (e: ProfileEntry) => profileSummary(doc, kind, e.name) || (e.appearance ? config.count(e.appearance) : "Not in a screenplay yet");
  const Icon = config.icon;

  return (
    <div className="story-characters">
      <aside className="character-index" aria-label={`${config.title}s`}>
        {editable && (
          <form className="character-add" onSubmit={add}>
            <input className="input" value={adding} onChange={(e) => setAdding(e.target.value)} placeholder={config.addLabel}
              aria-label={config.addLabel} maxLength={80} />
            <Button type="submit" size="sm" icon={Plus} disabled={adding.trim() === ""}>Add</Button>
          </form>
        )}
        {script.status === "failed" && (
          <LoadError message={`The screenplays could not be read. ${errorMessage(script.error)}`} onRetry={() => setAttempt((a) => a + 1)} />
        )}
        {script.status === "ready" && entries.length === 0 && <p className="scenes-empty">{config.empty(editable)}</p>}
        <ol>
          {entries.map((e) => (
            <li key={e.name}>
              <button className="character-item" aria-current={e.name === current?.name || undefined} onClick={() => onSelect(e.name)}>
                <span className="character-name">{e.name}</span>
                <span className="character-counts">{line(e)}</span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      {current ? (
        <article className="story-sheet" aria-label={`${current.name}: ${config.title.toLowerCase()}`}>
          <header className="story-header">
            <p className="story-kind">{config.title}</p>
            <div className="profile-title">
              <h1>{current.name}</h1>
              {editable && current.added && !current.appearance && (
                <Button size="sm" variant="ghost" icon={Trash} onClick={() => { removeProfile(doc, kind, current.name); onSelect(undefined); }}>
                  Remove
                </Button>
              )}
            </div>
            <p className="profile-appearance">{current.appearance ? config.appearance(current.appearance) : config.absent}</p>
          </header>
          {config.sections.map((s) => (
            <StoryFieldEditor key={`${current.name}.${s.field}`} doc={doc} fragment={profileFragment(kind, current.name, s.field)}
              label={s.label} hint={s.hint} single={s.single === true} editable={editable} />
          ))}
        </article>
      ) : (
        script.status === "ready" && (
          <div className="profile-empty">
            <Icon size={28} aria-hidden />
            <p>{config.choose}</p>
          </div>
        )
      )}
    </div>
  );
}
