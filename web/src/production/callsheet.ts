import * as Y from "yjs";
import type { SceneBreakdown } from "./breakdown";
import type { ScheduledDay } from "./schedule";

// Call sheets: what each shoot day needs people to know. Most of it comes
// from the schedule (the day's scenes, cast and locations); the rest is
// typed in: call times, addresses, who plays whom, and notes.
//
// Everything is kept in the screenplay's Y.Doc beside the schedule: the
// day's own details on its day entry, and what holds for every day (who
// plays each character, each location's address, the production's
// contacts) in maps of their own, so it's typed once.

export const dayFields = ["crewCall", "shootingCall", "wrap", "weather", "hospital", "notes"] as const;
export type DayField = (typeof dayFields)[number];

export const contactFields = ["company", "director", "producer", "firstAd", "office"] as const;
export type ContactField = (typeof contactFields)[number];

export const callFields = ["pickup", "makeup", "set"] as const;
export type CallField = (typeof callFields)[number];

const daysKey = "schedule.days";
const castKey = "production.cast";
const locationsKey = "production.locations";
const contactsKey = "production.contacts";

const text = (value: unknown) => (typeof value === "string" ? value : "");
const day = (doc: Y.Doc, id: string) => doc.getMap<Y.Map<unknown>>(daysKey).get(id);

export function dayDetail(doc: Y.Doc, id: string, field: DayField): string {
  return text(day(doc, id)?.get(field));
}

export function setDayDetail(doc: Y.Doc, id: string, field: DayField, value: string): void {
  day(doc, id)?.set(field, value);
}

/** Who plays a character, by the character's bare name. */
export function actor(doc: Y.Doc, character: string): string {
  return text(doc.getMap(castKey).get(character));
}

export function setActor(doc: Y.Doc, character: string, value: string): void {
  doc.getMap(castKey).set(character, value);
}

/** Where a location is: the address people drive to. */
export function address(doc: Y.Doc, location: string): string {
  return text(doc.getMap(locationsKey).get(location));
}

export function setAddress(doc: Y.Doc, location: string, value: string): void {
  doc.getMap(locationsKey).set(location, value);
}

export function contact(doc: Y.Doc, field: ContactField): string {
  return text(doc.getMap(contactsKey).get(field));
}

export function setContact(doc: Y.Doc, field: ContactField, value: string): void {
  doc.getMap(contactsKey).set(field, value);
}

/** A cast member's call time on a day: when they're picked up, in makeup, and on set. */
export function castCall(doc: Y.Doc, dayId: string, character: string, field: CallField): string {
  const calls = day(doc, dayId)?.get("calls");
  return calls instanceof Y.Map ? text(calls.get(`${character}\u0000${field}`)) : "";
}

export function setCastCall(doc: Y.Doc, dayId: string, character: string, field: CallField, value: string): void {
  const d = day(doc, dayId);
  if (!d) return;
  doc.transact(() => {
    let calls = d.get("calls");
    if (!(calls instanceof Y.Map)) {
      calls = new Y.Map<unknown>();
      d.set("calls", calls);
    }
    (calls as Y.Map<unknown>).set(`${character}\u0000${field}`, value);
  });
}

/** A call sheet, everything filled in, ready to show or print. */
export interface CallSheet {
  title: string;
  dayNumber: number;
  dayCount: number;
  date: string;
  details: Record<DayField, string>;
  contacts: Record<ContactField, string>;
  scenes: SceneBreakdown[];
  eighths: number;
  /** The day's locations, in the order they're first shot, with addresses. */
  locations: { name: string; address: string }[];
  /** The day's cast, by cast number. */
  cast: { number: number | undefined; character: string; actor: string; calls: Record<CallField, string>; scenes: string[] }[];
}

/** Puts a day's call sheet together. castNumbers is from castNumbers() for the whole screenplay. */
export function callSheet(doc: Y.Doc, title: string, day: ScheduledDay, dayCount: number, castNumbers: Map<string, number>): CallSheet {
  const scenes = day.strips.map((s) => s.scene);
  const locations: CallSheet["locations"] = [];
  for (const s of scenes) {
    const name = s.location || s.heading;
    if (!locations.some((l) => l.name === name)) locations.push({ name, address: address(doc, name) });
  }
  const names: string[] = [];
  for (const s of scenes) for (const c of s.cast) if (!names.includes(c)) names.push(c);
  const cast = names
    .map((character) => ({
      number: castNumbers.get(character),
      character,
      actor: actor(doc, character),
      calls: Object.fromEntries(callFields.map((f) => [f, castCall(doc, day.id, character, f)])) as Record<CallField, string>,
      scenes: scenes.filter((s) => s.cast.includes(character)).map((s) => s.number),
    }))
    .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || (a.character < b.character ? -1 : 1));
  return {
    title,
    dayNumber: day.number,
    dayCount,
    date: day.date,
    details: Object.fromEntries(dayFields.map((f) => [f, dayDetail(doc, day.id, f)])) as Record<DayField, string>,
    contacts: Object.fromEntries(contactFields.map((f) => [f, contact(doc, f)])) as Record<ContactField, string>,
    scenes,
    eighths: day.eighths,
    locations,
    cast,
  };
}
