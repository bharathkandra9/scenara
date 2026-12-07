import type { Doc } from "yjs";
import { fields, toUpper, trimSpace } from "../engine/unicode";
import { characterName } from "../ui/workspace/outline";
import { readFragment } from "./schema";

// Profiles in a story document, for characters and for locations. Each is
// known by the bare name the screenplays use, so a profile and the
// character's speeches (or the location's scenes) are the same thing:
// "Maya (V.O.)" is MAYA, and "INT. BOOTH - NIGHT" is at BOOTH.
//
// Each profile section is a top-level Yjs fragment named after the profile,
// such as story.character.MAYA.role. Top-level types are created by name, so
// two people opening the same new profile at once still share one copy.
// Profiles added by hand, before they appear in a screenplay, are listed in a
// map of their own.

export type ProfileKind = "character" | "location";

export const profileFields = {
  character: ["role", "bio", "want", "arc"],
  location: ["summary", "description", "story", "practical"],
} as const;

export type ProfileField<K extends ProfileKind> = (typeof profileFields)[K][number];

const addedKeys: Record<ProfileKind, string> = { character: "story.characters", location: "story.locations" };

/** The fragment holding one section of a profile. */
export function profileFragment(kind: ProfileKind, name: string, field: string): string {
  return `story.${kind}.${name}.${field}`;
}

/** A location's name from a scene heading, as the Go engine's statistics give it: "INT. KITCHEN - NIGHT" is KITCHEN. */
export function locationName(heading: string): string {
  // Go's \s is ASCII white space only, and its "." stops at a line break.
  const withoutPrefix = heading.replace(/^[\t\n\f\r ]*(INT\.?\/EXT|I\/E|INT|EXT|EST)[.\t\n\f\r ]+/i, "");
  return toUpper(trimSpace(withoutPrefix.replace(/[\t\n\f\r ]+[-–—][\t\n\f\r ]+[^\n]*$/, "")));
}

/** The bare name a profile is known by. */
export function profileName(kind: ProfileKind, typed: string): string {
  return kind === "character" ? characterName(typed) : toUpper(fields(typed).join(" "));
}

/** The profiles added by hand, by bare name. */
export function addedProfiles(doc: Doc, kind: ProfileKind): string[] {
  return [...doc.getMap(addedKeys[kind]).keys()];
}

/** Adds a profile by hand. Returns its bare name, or "" if there is none. */
export function addProfile(doc: Doc, kind: ProfileKind, typed: string): string {
  const name = profileName(kind, typed);
  if (name !== "") doc.getMap(addedKeys[kind]).set(name, true);
  return name;
}

/**
 * Takes a profile added by hand off the list. Its text stays in the
 * document, and comes back if it is added again or turns up in a screenplay.
 */
export function removeProfile(doc: Doc, kind: ProfileKind, name: string): void {
  doc.getMap(addedKeys[kind]).delete(name);
}

/** A profile's first section (a character's role, a location's summary): the line shown in the list. */
export function profileSummary(doc: Doc, kind: ProfileKind, name: string): string {
  return readFragment(doc, profileFragment(kind, name, profileFields[kind][0]));
}

/** What the screenplays say about a character or location. */
export interface ScriptAppearance {
  name: string;
  /** Speeches, for a character. */
  speeches?: number;
  scenes: number;
  /** Titles of the screenplays they appear in. */
  screenplays: string[];
}

export interface ProfileEntry {
  name: string;
  /** Missing for a profile that does not appear in any screenplay yet. */
  appearance?: ScriptAppearance;
  added: boolean;
}

/**
 * Everyone (or everywhere) with a profile to show: those in the screenplays,
 * in the order given, then those added by hand, by name.
 */
export function profileEntries(script: readonly ScriptAppearance[], added: readonly string[]): ProfileEntry[] {
  const addedSet = new Set(added);
  const inScript = new Set(script.map((a) => a.name));
  return [
    ...script.map((a) => ({ name: a.name, appearance: a, added: addedSet.has(a.name) })),
    ...[...addedSet].filter((n) => !inScript.has(n)).sort().map((name) => ({ name, added: true })),
  ];
}
