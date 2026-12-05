import specV1 from "../../../spec/screenplay-format.v1.json";
import { elementTypes, isElementType, type ElementType } from "./types";

// The format rules, read from the same versioned JSON the Go engine embeds.
// Field meanings are in spec/README.md. Nothing here restates a rule value.

export type Alignment = "left" | "right";
export type SplitRule = "never" | "lines" | "speech";

export interface ColumnStyle {
  indent: number;
  width: number;
  uppercase: boolean;
  align: Alignment;
}

export interface ElementRules extends ColumnStyle {
  spaceBefore: number;
  split: SplitRule;
  keepWithNext: boolean;
  onEnter: ElementType;
  onTab: ElementType;
}

export interface Rules {
  name: string;
  version: number;
  description: string;
  page: { width: number; linesPerPage: number; dualColumnOffset: number };
  elements: Record<ElementType, ElementRules>;
  dualDialogue: Record<"character" | "parenthetical" | "dialogue", ColumnStyle>;
  pagination: {
    minLinesPerSide: number;
    keepWithNextLines: number;
    moreMarker: string;
    continuedSuffix: string;
    noSpeechBreakAfter: ElementType[];
  };
  editor: { sceneHeadingPrefixes: string[] };
}

export class InvalidRulesError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid format rules: ${problems.join("; ")}`);
    this.name = "InvalidRulesError";
  }
}

const published: Record<number, unknown> = { 1: specV1 };

export const currentFormatVersion = 1;

/** Loads and validates a published version of the format specification. */
export function loadRules(version: number = currentFormatVersion): Rules {
  const spec = published[version];
  if (spec === undefined) {
    throw new InvalidRulesError([`no screenplay format version ${version}`]);
  }
  return parseRules(spec);
}

/**
 * Validates a decoded specification with the same checks as the Go
 * engine's ParseRules, including rejecting unknown keys.
 */
export function parseRules(spec: unknown): Rules {
  const problems: string[] = [];
  const add = (message: string) => problems.push(message);
  const r = spec as Rules;

  checkKeys(spec, ["name", "version", "description", "page", "elements", "dualDialogue", "pagination", "editor"], "spec", add);
  checkKeys(r.page, ["width", "linesPerPage", "dualColumnOffset"], "page", add);
  checkKeys(r.pagination, ["minLinesPerSide", "keepWithNextLines", "moreMarker", "continuedSuffix", "noSpeechBreakAfter"], "pagination", add);
  checkKeys(r.editor, ["sceneHeadingPrefixes"], "editor", add);

  if (!(r.version >= 1)) add("version must be at least 1");
  if (!(r.page?.width >= 1) || !(r.page?.linesPerPage >= 10)) {
    add("page needs a positive width and at least 10 lines");
  }
  const pageWidth = r.page?.width ?? 0;
  for (const type of elementTypes) {
    const e = r.elements?.[type];
    if (e === undefined) {
      add(`no rules for element "${type}"`);
      continue;
    }
    checkKeys(e, ["indent", "width", "uppercase", "align", "spaceBefore", "split", "keepWithNext", "onEnter", "onTab"], `element "${type}"`, add);
    checkColumn(e, pageWidth, `element "${type}"`, add);
    if (!(e.spaceBefore >= 0)) add(`element "${type}": spaceBefore must not be negative`);
    if (!["never", "lines", "speech"].includes(e.split)) add(`element "${type}": unknown split rule "${e.split}"`);
    if (!isElementType(e.onEnter) || !isElementType(e.onTab)) {
      add(`element "${type}": onEnter and onTab must name element types`);
    }
  }
  for (const type of Object.keys(r.elements ?? {})) {
    if (!isElementType(type)) add(`unknown element type "${type}"`);
  }
  for (const type of ["character", "parenthetical", "dialogue"] as const) {
    const style = r.dualDialogue?.[type];
    if (style === undefined) {
      add(`no dual-dialogue style for "${type}"`);
      continue;
    }
    checkKeys(style, ["indent", "width", "uppercase", "align"], `dual-dialogue "${type}"`, add);
    checkColumn(style, pageWidth, `dual-dialogue "${type}"`, add);
  }
  const p = r.pagination;
  if (!(p?.minLinesPerSide >= 1) || !(p?.keepWithNextLines >= 1)) {
    add("pagination line minimums must be at least 1");
  }
  if (!p?.moreMarker || !p?.continuedSuffix) add("pagination markers must not be empty");

  if (problems.length > 0) throw new InvalidRulesError(problems);
  return r;
}

function checkKeys(value: unknown, allowed: string[], where: string, add: (m: string) => void) {
  if (value === null || typeof value !== "object") {
    add(`${where} must be an object`);
    return;
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) add(`${where}: unknown field "${key}"`);
  }
}

function checkColumn(c: ColumnStyle, pageWidth: number, where: string, add: (m: string) => void) {
  if (!(c.indent >= 0) || !(c.width >= 1) || c.indent + c.width > pageWidth) {
    add(`${where}: column ${c.indent}+${c.width} does not fit a ${pageWidth}-character page`);
  }
  if (c.align !== "left" && c.align !== "right") add(`${where}: unknown alignment "${c.align}"`);
}
