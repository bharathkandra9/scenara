import type { Doc } from "yjs";
import { characterName } from "../ui/workspace/outline";
import { readFragment } from "./schema";

// Character profiles in a story document. A character is known by the bare
// name the screenplay engine gives it ("Maya (V.O.)" is MAYA), so a profile
// and the character's speeches in the screenplays are the same person.
//
// Each profile section is a top-level Yjs fragment named after the
// character. Top-level types are created by name, so two people opening the
// same new profile at once still share one copy. Characters added by hand,
// before they speak in a screenplay, are listed in the "story.characters" map.

export const profileFields = ["role", "bio", "want", "arc"] as const;
export type ProfileField = (typeof profileFields)[number];

const addedKey = "story.characters";

/** The fragment holding one section of a character's profile. */
export function profileFragment(name: string, field: ProfileField): string {
  return `story.character.${name}.${field}`;
}

/** The characters added by hand, by bare name. */
export function addedCharacters(doc: Doc): string[] {
  return [...doc.getMap(addedKey).keys()];
}

/** Adds a character by hand. Returns the bare name, or "" if there is none. */
export function addCharacter(doc: Doc, typed: string): string {
  const name = characterName(typed);
  if (name !== "") doc.getMap(addedKey).set(name, true);
  return name;
}

/**
 * Takes a character added by hand off the list. Their profile stays in the
 * document, and comes back if they are added again or start speaking.
 */
export function removeCharacter(doc: Doc, name: string): void {
  doc.getMap(addedKey).delete(name);
}

/** A character's role, the one-line summary shown in the list. */
export function characterRole(doc: Doc, name: string): string {
  return readFragment(doc, profileFragment(name, "role"));
}

/** What the screenplays say about a character. */
export interface ScriptAppearance {
  name: string;
  speeches: number;
  scenes: number;
  /** Titles of the screenplays they speak in. */
  screenplays: string[];
}

export interface CharacterSummary {
  name: string;
  /** Empty for a character who does not speak in any screenplay yet. */
  appearance?: ScriptAppearance;
  added: boolean;
}

/**
 * Everyone with a profile to show: the characters who speak in the
 * screenplays, most speeches first, then those added by hand, by name.
 */
export function storyCharacters(script: readonly ScriptAppearance[], added: readonly string[]): CharacterSummary[] {
  const addedSet = new Set(added);
  const speaking = new Set(script.map((a) => a.name));
  return [
    ...script.map((a) => ({ name: a.name, appearance: a, added: addedSet.has(a.name) })),
    ...[...addedSet].filter((n) => !speaking.has(n)).sort().map((name) => ({ name, added: true })),
  ];
}
