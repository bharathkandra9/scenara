import { describe, expect, it } from "vitest";
import { matchesShortcut } from "./hotkeys";

const key = (k: string, mods: { meta?: boolean; ctrl?: boolean; alt?: boolean } = {}) =>
  ({ key: k, metaKey: !!mods.meta, ctrlKey: !!mods.ctrl, altKey: !!mods.alt });

describe("matchesShortcut", () => {
  it("maps mod to ⌘ on Apple platforms and Ctrl elsewhere", () => {
    expect(matchesShortcut(key("\\", { meta: true }), "mod+\\", true)).toBe(true);
    expect(matchesShortcut(key("\\", { ctrl: true }), "mod+\\", true)).toBe(false);
    expect(matchesShortcut(key("\\", { ctrl: true }), "mod+\\", false)).toBe(true);
  });

  it("does not fire plain shortcuts with a modifier held", () => {
    expect(matchesShortcut(key("n"), "n", true)).toBe(true);
    expect(matchesShortcut(key("N"), "n", true)).toBe(true);
    expect(matchesShortcut(key("n", { meta: true }), "n", true)).toBe(false);
    expect(matchesShortcut(key("n", { alt: true }), "n", false)).toBe(false);
  });
});
