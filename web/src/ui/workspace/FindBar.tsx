import { CaseSensitive, ChevronDown, ChevronUp, Replace, ReplaceAll, WholeWord, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SearchQuery, SearchStatus } from "../../editor/search";
import { Button, IconButton } from "../components/Button";
import { modKey } from "../components/Kbd";

export interface FindBarProps {
  /** Text to start with, such as the editor's selection. Changing it starts a new search. */
  initial: { text: string; seq: number };
  status: SearchStatus;
  /** False for readers, who can search but not replace. */
  canReplace: boolean;
  onFind(query: SearchQuery): void;
  onNext(step: 1 | -1): void;
  onReplace(replacement: string): void;
  onReplaceAll(replacement: string): void;
  onClose(): void;
}

/**
 * Searches the screenplay as you type. Enter goes to the next match and
 * Shift+Enter to the previous one; Escape closes the bar.
 */
export function FindBar({ initial, status, canReplace, onFind, onNext, onReplace, onReplaceAll, onClose }: FindBarProps) {
  const [text, setText] = useState(initial.text);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [replacement, setReplacement] = useState("");
  const findRef = useRef<HTMLInputElement>(null);

  // Opening the bar again (⌘F) puts the cursor back in the search box.
  useEffect(() => {
    if (initial.text !== "") setText(initial.text);
    findRef.current?.focus();
    findRef.current?.select();
  }, [initial]);

  useEffect(() => {
    onFind({ text, caseSensitive, wholeWord });
  }, [text, caseSensitive, wholeWord, onFind]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, enter: () => void) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter") {
      event.preventDefault();
      enter();
    }
  };

  const counter = text === "" ? "" : status.count === 0 ? "No results" : `${status.current + 1} of ${status.count}`;
  const none = status.count === 0;

  return (
    <div className="find-bar" role="search" aria-label="Find in screenplay">
      <div className="find-row">
        <div className="find-field">
          <input ref={findRef} className="input" type="search" placeholder="Find" aria-label="Find" value={text}
            aria-invalid={text !== "" && none ? true : undefined}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => onKeyDown(e, () => onNext(e.shiftKey ? -1 : 1))} />
          <span className="find-count" aria-live="polite">{counter}</span>
        </div>
        <IconButton icon={CaseSensitive} label="Match case" size="sm" aria-pressed={caseSensitive} onClick={() => setCaseSensitive((v) => !v)} />
        <IconButton icon={WholeWord} label="Whole words only" size="sm" aria-pressed={wholeWord} onClick={() => setWholeWord((v) => !v)} />
        <span className="divider" />
        <IconButton icon={ChevronUp} label="Previous match" keys={["⇧", "Enter"]} size="sm" disabled={none} onClick={() => onNext(-1)} />
        <IconButton icon={ChevronDown} label="Next match" keys={["Enter"]} size="sm" disabled={none} onClick={() => onNext(1)} />
        <span className="spacer" />
        <IconButton icon={X} label="Close" keys={["Esc"]} size="sm" onClick={onClose} />
      </div>
      {canReplace && (
        <div className="find-row">
          <div className="find-field">
            <input className="input" type="text" placeholder="Replace with" aria-label="Replace with" value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => onKeyDown(e, () => onReplace(replacement))} />
          </div>
          <Button size="sm" icon={Replace} disabled={none} onClick={() => onReplace(replacement)}>Replace</Button>
          <Button size="sm" icon={ReplaceAll} disabled={none} onClick={() => onReplaceAll(replacement)}>Replace all</Button>
        </div>
      )}
    </div>
  );
}

/** The shortcut that opens the bar, for menus and the shortcuts list. */
export const findKeys = [modKey, "F"];
