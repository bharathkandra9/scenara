import * as Y from "yjs";
import { yFragmentName } from "../editor/schema";
import { breakdownElements, type SceneBreakdown } from "./breakdown";

// The shooting schedule: the screenplay's scenes as strips, put into shoot
// days in the order they will be shot.
//
// It lives in the screenplay's Y.Doc, beside the text. A strip is known by
// its scene heading's Yjs item, which stays the same however the heading's
// text or the scene around it is edited, so a schedule survives rewrites.
// A scene whose heading is deleted drops off the board; a new scene starts
// unscheduled.
//
// Days and strips are maps keyed by id with an order number, as outline
// cards are, so two people moving strips at once never duplicate one.

const daysKey = "schedule.days";
const stripsKey = "schedule.strips";

export interface ShootDay {
  id: string;
  order: number;
  /** The date it is planned for, as YYYY-MM-DD, or "" before it has one. */
  date: string;
}

const dayMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(daysKey);
const stripMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(stripsKey);

/** A key for each of the screenplay's elements, by position, that stays with the element as it is edited. */
export function elementKeys(doc: Y.Doc): string[] {
  return doc.getXmlFragment(yFragmentName).toArray().map((e) => {
    const id = (e as Y.XmlElement)._item?.id;
    return id ? `${id.client}:${id.clock}` : "";
  });
}

export function listDays(doc: Y.Doc): ShootDay[] {
  return [...dayMap(doc).entries()]
    .map(([id, m]) => ({ id, order: Number(m.get("order") ?? 0), date: typeof m.get("date") === "string" ? (m.get("date") as string) : "" }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

/** Adds a shoot day at the end and returns its id. */
export function addDay(doc: Y.Doc): string {
  const last = listDays(doc).at(-1);
  const id = crypto.randomUUID().slice(0, 8);
  dayMap(doc).set(id, new Y.Map<unknown>([["order", (last?.order ?? 0) + 1], ["date", ""]]));
  return id;
}

export function setDayDate(doc: Y.Doc, id: string, date: string): void {
  dayMap(doc).get(id)?.set("date", /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "");
}

/** Removes a shoot day. Its scenes go back to unscheduled. */
export function removeDay(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    for (const [key, strip] of stripMap(doc).entries()) if (strip.get("day") === id) stripMap(doc).delete(key);
    dayMap(doc).delete(id);
  });
}

/**
 * Puts a scene's strip into a day at index among the strips shown there
 * (others, in order, without the strip being moved), or takes it off the
 * schedule when day is null.
 */
export function moveStrip(doc: Y.Doc, key: string, day: string | null, others: readonly string[], index: number): void {
  if (day === null) {
    stripMap(doc).delete(key);
    return;
  }
  if (!dayMap(doc).has(day)) return;
  const orderOf = (k: string) => Number(stripMap(doc).get(k)?.get("order") ?? 0);
  doc.transact(() => {
    const at = Math.max(0, Math.min(index, others.length));
    let before = at > 0 ? orderOf(others[at - 1]!) : undefined;
    let after = at < others.length ? orderOf(others[at]!) : undefined;
    if (before !== undefined && after !== undefined && after - before < 1e-9) {
      others.forEach((k, i) => stripMap(doc).get(k)?.set("order", i + 1));
      before = at > 0 ? at : undefined;
      after = at < others.length ? at + 1 : undefined;
    }
    const order = before === undefined ? (after === undefined ? 1 : after - 1) : after === undefined ? before + 1 : (before + after) / 2;
    const strip = stripMap(doc).get(key) ?? new Y.Map<unknown>();
    if (!stripMap(doc).has(key)) stripMap(doc).set(key, strip);
    strip.set("day", day);
    strip.set("order", order);
  });
}

export interface Strip {
  key: string;
  scene: SceneBreakdown;
}

export interface ScheduledDay extends ShootDay {
  /** The day's place in the schedule, from 1. */
  number: number;
  strips: Strip[];
  eighths: number;
}

export interface Stripboard {
  days: ScheduledDay[];
  /** Scenes not in any day, in script order. */
  unscheduled: Strip[];
}

/** Lays the scenes out on the board. keys are elementKeys for the same screenplay. */
export function stripboard(doc: Y.Doc, scenes: readonly SceneBreakdown[], keys: readonly string[]): Stripboard {
  const days = listDays(doc);
  const placed = new Map<string, { day: string; order: number }>();
  stripMap(doc).forEach((m, key) => {
    const day = m.get("day");
    if (typeof day === "string" && dayMap(doc).has(day)) placed.set(key, { day, order: Number(m.get("order") ?? 0) });
  });
  const byDay = new Map(days.map((d) => [d.id, [] as (Strip & { order: number })[]]));
  const unscheduled: Strip[] = [];
  for (const scene of scenes) {
    const key = keys[scene.element] ?? "";
    const p = key ? placed.get(key) : undefined;
    if (p) byDay.get(p.day)!.push({ key, scene, order: p.order });
    else unscheduled.push({ key, scene });
  }
  return {
    days: days.map((d, i) => {
      const strips = byDay.get(d.id)!.sort((a, b) => a.order - b.order || (a.key < b.key ? -1 : 1)).map(({ key, scene }) => ({ key, scene }));
      return { ...d, number: i + 1, strips, eighths: strips.reduce((n, s) => n + s.scene.eighths, 0) };
    }),
    unscheduled,
  };
}

/**
 * Cast numbers, as a stripboard shows them: the cast in the most scenes is
 * 1, and so on; ties go to whoever appears first.
 */
export function castNumbers(scenes: readonly SceneBreakdown[]): Map<string, number> {
  const cast = breakdownElements(scenes).cast ?? [];
  const ranked = cast.map((c, i) => ({ name: c.name, count: c.scenes.length, i })).sort((a, b) => b.count - a.count || a.i - b.i);
  return new Map(ranked.map((c, n) => [c.name, n + 1]));
}

/** The strip colour a scene takes: interior or exterior, by day or by night. */
export function stripKind(scene: SceneBreakdown): "int-day" | "ext-day" | "int-night" | "ext-night" | "other" {
  const night = /NIGHT|EVENING|DUSK|MIDNIGHT/.test(scene.lighting);
  if (scene.setting === "EXT") return night ? "ext-night" : "ext-day";
  if (scene.setting === "INT" || scene.setting === "INT/EXT") return night ? "int-night" : "int-day";
  return "other";
}
