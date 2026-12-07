import { useEffect, useRef } from "react";

/**
 * Parses a shortcut such as "mod+\\", "shift+?" or "n". "mod" is ⌘ on Apple
 * platforms and Ctrl elsewhere.
 */
export function matchesShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey"> & { shiftKey?: boolean },
  shortcut: string,
  apple: boolean,
): boolean {
  const parts = shortcut.toLowerCase().split("+");
  const key = parts.pop()!;
  const mod = parts.includes("mod");
  const alt = parts.includes("alt");
  const modDown = apple ? event.metaKey : event.ctrlKey;
  if (mod !== modDown || alt !== event.altKey) return false;
  // Ctrl on Apple platforms is never part of our shortcuts.
  if (apple && event.ctrlKey) return false;
  // Shift matters for letters (⌘F is not ⌘⇧F). Other keys, such as "?",
  // already need Shift on some keyboards to be typed at all.
  if (/^[a-z]$/.test(key) && parts.includes("shift") !== Boolean(event.shiftKey)) return false;
  return event.key.toLowerCase() === key;
}

const isApple = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Whether focus is somewhere the user types, where single-key shortcuts must not fire. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * Runs handler when the shortcut is pressed. Shortcuts without a modifier
 * are ignored while the user is typing, and while a dialog is open.
 */
export function useHotkey(shortcut: string, handler: () => void, enabled = true): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, shortcut, isApple)) return;
      const plain = !shortcut.includes("mod") && !shortcut.includes("alt");
      if (plain && (typing(event.target) || document.querySelector("[role=dialog],[role=alertdialog]"))) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut, enabled]);
}
