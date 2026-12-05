// The screenplay model, matching internal/screenplay in Go and the
// Screenplay schema in api/openapi.yaml.

export const elementTypes = [
  "scene_heading",
  "action",
  "character",
  "parenthetical",
  "dialogue",
  "transition",
  "shot",
] as const;

export type ElementType = (typeof elementTypes)[number];

export function isElementType(value: unknown): value is ElementType {
  return typeof value === "string" && (elementTypes as readonly string[]).includes(value);
}

export function isSpeech(type: ElementType): boolean {
  return type === "character" || type === "parenthetical" || type === "dialogue";
}

export interface Element {
  type: ElementType;
  text: string;
  /** Scene headings only. Empty or absent means numbered automatically. */
  sceneNumber?: string;
  /** Character cues only: pairs this speech with the previous one. */
  dual?: boolean;
}

export interface TitleField {
  key: string;
  value: string;
}

export interface Screenplay {
  titlePage?: TitleField[];
  elements: Element[];
}

/** A run of text placed on a page row. */
export interface Placed {
  /** Characters from the left text margin. */
  column: number;
  text: string;
  type: ElementType;
  elementIndex: number;
  /** Text the engine added, such as (MORE) and (CONT'D). */
  synthetic?: boolean;
}

/** One printed line: empty for a blank line, two entries in dual dialogue. */
export type Row = Placed[];

export interface Page {
  number: number;
  rows: Row[];
}
