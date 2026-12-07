import { ArrowDown, ArrowUp, Plus, Trash } from "lucide-react";
import type { Doc } from "yjs";
import { Button } from "../ui/components/Button";
import { addEntry, entryFragment, entryParts, entryText, listEntries, moveEntry, removeEntry, type EntryList } from "./entries";
import { StoryFieldEditor } from "./StoryFieldEditor";
import { useDocVersion } from "./useDocVersion";

interface Part {
  label: string;
  hint: string;
  single?: boolean;
}

const configs: Record<EntryList, { title: string; intro: string; add: string; empty: string; untitled: string; parts: [Part, Part] }> = {
  timeline: {
    title: "Timeline",
    intro: "Events in the order they happen in the story’s world, which is not always the order the screenplay shows them. Backstory belongs here too.",
    add: "Add event",
    empty: "No events yet.",
    untitled: "Undated",
    parts: [
      { label: "When", hint: "When it happens: 1987, the night before, Day 3, 9 pm.", single: true },
      { label: "What happens", hint: "The event, and who it touches." },
    ],
  },
  research: {
    title: "Research",
    intro: "Notes, sources, quotes and links gathered for the story.",
    add: "Add note",
    empty: "No notes yet.",
    untitled: "Untitled note",
    parts: [
      { label: "Title", hint: "What the note is about.", single: true },
      { label: "Notes", hint: "What you found, and where: paste quotes and links here." },
    ],
  },
};

export interface StoryEntriesProps {
  list: EntryList;
  doc: Doc;
  editable: boolean;
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
}

/** A story's timeline or research notes: entries in an order the writer sets, each opened in place to edit. */
export function StoryEntries({ list, doc, editable, selected, onSelect }: StoryEntriesProps) {
  useDocVersion(doc);
  const config = configs[list];
  const [first, second] = entryParts[list];
  const entries = listEntries(doc, list);

  return (
    <article className="story-sheet" aria-label={config.title}>
      <header className="story-header">
        <p className="story-kind">Story</p>
        <div className="profile-title">
          <h1>{config.title}</h1>
          {editable && <Button size="sm" icon={Plus} onClick={() => onSelect(addEntry(doc, list))}>{config.add}</Button>}
        </div>
        <p className="profile-appearance">{config.intro}</p>
      </header>
      {entries.length === 0 && <p className="scenes-empty">{config.empty}</p>}
      <ol className="story-entries" data-list={list}>
        {entries.map((e, i) => {
          const open = e.id === selected;
          const head = entryText(doc, list, e.id, first);
          const body = entryText(doc, list, e.id, second);
          return (
            <li key={e.id} className="story-entry" data-open={open || undefined}>
              {open ? (
                <div className="story-entry-edit">
                  <StoryFieldEditor doc={doc} fragment={entryFragment(list, e.id, first)} label={config.parts[0].label}
                    hint={config.parts[0].hint} single editable={editable} />
                  <StoryFieldEditor doc={doc} fragment={entryFragment(list, e.id, second)} label={config.parts[1].label}
                    hint={config.parts[1].hint} editable={editable} />
                  <div className="story-entry-actions">
                    {editable && (
                      <>
                        <Button size="sm" icon={ArrowUp} disabled={i === 0} onClick={() => moveEntry(doc, list, e.id, -1)}>Up</Button>
                        <Button size="sm" icon={ArrowDown} disabled={i === entries.length - 1} onClick={() => moveEntry(doc, list, e.id, 1)}>Down</Button>
                        <Button size="sm" icon={Plus} onClick={() => onSelect(addEntry(doc, list, e.id))}>{config.add} after</Button>
                        <Button size="sm" variant="ghost" icon={Trash} className="card-delete"
                          onClick={() => { removeEntry(doc, list, e.id); onSelect(undefined); }}>Delete</Button>
                      </>
                    )}
                    <Button size="sm" variant="ghost" className="story-entry-done" onClick={() => onSelect(undefined)}>Done</Button>
                  </div>
                </div>
              ) : (
                <button type="button" className="story-entry-view" onClick={() => onSelect(e.id)}>
                  <span className="story-entry-head" data-empty={head === "" || undefined}>{head || config.untitled}</span>
                  {body && <span className="story-entry-body">{body}</span>}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </article>
  );
}
