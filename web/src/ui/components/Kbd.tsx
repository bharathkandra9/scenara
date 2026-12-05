/** Keys of a shortcut, each in its own key cap. */
export function Kbd({ keys }: { keys: string[] }) {
  return (
    <span className="kbd-group" aria-label={keys.join(" ")}>
      {keys.map((k) => <kbd key={k} className="kbd">{k}</kbd>)}
    </span>
  );
}

/** ⌘ on Apple platforms, Ctrl elsewhere: the key Mod- shortcuts use. */
export const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
