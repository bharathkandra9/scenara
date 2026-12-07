import * as Y from "yjs";
import type { SceneBreakdown } from "../production/breakdown";
import { removeFramesOf } from "./frames";

// The shot list: the shots planned for each scene, in the order they're
// meant to cut together, numbered from the scene (12A, 12B, ...).
//
// Shots live in the screenplay's Y.Doc beside the schedule, and are tied to
// their scene the way schedule strips are: by the scene heading's Yjs item,
// which stays the same however the heading or the scene is rewritten.
// Shots whose scene has been deleted are kept, listed apart, until someone
// moves or deletes them. Each shot is a map with an order number, so two
// people reordering at once never duplicate one.

export const shotSizes = ["EWS", "WS", "FS", "MWS", "MS", "MCU", "CU", "ECU", "Insert", "Two-shot", "OTS", "POV"] as const;
export const shotAngles = ["Eye level", "High", "Low", "Overhead", "Dutch", "Ground"] as const;
export const shotMovements = ["Static", "Pan", "Tilt", "Push in", "Pull out", "Dolly", "Tracking", "Handheld", "Steadicam", "Crane", "Drone", "Zoom"] as const;

export const shotSizeLabels: Record<(typeof shotSizes)[number], string> = {
  EWS: "Extreme wide", WS: "Wide", FS: "Full", MWS: "Medium wide", MS: "Medium", MCU: "Medium close-up",
  CU: "Close-up", ECU: "Extreme close-up", Insert: "Insert", "Two-shot": "Two-shot", OTS: "Over the shoulder", POV: "Point of view",
};

export const shotFields = ["size", "angle", "movement", "lens", "description", "notes"] as const;
export type ShotField = (typeof shotFields)[number];

const shotsKey = "board.shots";

export interface Shot {
  id: string;
  /** The scene's key, from elementKeys. */
  scene: string;
  order: number;
  size: string;
  angle: string;
  movement: string;
  lens: string;
  description: string;
  notes: string;
  done: boolean;
}

const shotMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(shotsKey);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function listShots(doc: Y.Doc): Shot[] {
  return [...shotMap(doc).entries()]
    .map(([id, m]) => ({
      id,
      scene: str(m.get("scene")),
      order: Number(m.get("order") ?? 0),
      size: str(m.get("size")),
      angle: str(m.get("angle")),
      movement: str(m.get("movement")),
      lens: str(m.get("lens")),
      description: str(m.get("description")),
      notes: str(m.get("notes")),
      done: m.get("done") === true,
    }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

/** Adds a shot at the end of a scene, or straight after another of its shots, and returns its id. */
export function addShot(doc: Y.Doc, scene: string, after?: string, values: Partial<Record<ShotField, string>> = {}): string {
  const shots = listShots(doc).filter((s) => s.scene === scene);
  const at = after === undefined ? shots.length : shots.findIndex((s) => s.id === after) + 1;
  const before = shots[at - 1]?.order;
  const next = shots[at]?.order;
  const order = before === undefined ? (next === undefined ? 1 : next - 1) : next === undefined ? before + 1 : (before + next) / 2;
  const id = crypto.randomUUID().slice(0, 8);
  shotMap(doc).set(id, new Y.Map<unknown>([
    ["scene", scene], ["order", order], ["done", false],
    ...shotFields.map((f): [string, unknown] => [f, values[f] ?? ""]),
  ]));
  return id;
}

export function setShot(doc: Y.Doc, id: string, field: ShotField, value: string): void {
  shotMap(doc).get(id)?.set(field, value);
}

export function setShotDone(doc: Y.Doc, id: string, done: boolean): void {
  shotMap(doc).get(id)?.set("done", done);
}

/** Deletes a shot and its storyboard frames. */
export function removeShot(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    shotMap(doc).delete(id);
    removeFramesOf(doc, id);
  });
}

/** Moves a shot one place earlier (-1) or later (1) within its scene. */
export function moveShot(doc: Y.Doc, id: string, step: -1 | 1): void {
  const shot = listShots(doc).find((s) => s.id === id);
  if (!shot) return;
  const shots = listShots(doc).filter((s) => s.scene === shot.scene);
  const i = shots.findIndex((s) => s.id === id);
  const other = shots[i + step];
  if (!other) return;
  doc.transact(() => {
    // Equal orders (from two people adding at once) are first spread apart.
    if (other.order === shot.order) shots.forEach((s, n) => shotMap(doc).get(s.id)?.set("order", n + 1));
    const fresh = listShots(doc).filter((s) => s.scene === shot.scene);
    shotMap(doc).get(fresh[i]!.id)?.set("order", fresh[i + step]!.order);
    shotMap(doc).get(fresh[i + step]!.id)?.set("order", fresh[i]!.order);
  });
}

/** Moves a shot to the end of another scene. */
export function moveShotToScene(doc: Y.Doc, id: string, scene: string): void {
  const last = Math.max(0, ...listShots(doc).filter((s) => s.scene === scene).map((s) => s.order));
  doc.transact(() => {
    shotMap(doc).get(id)?.set("scene", scene);
    shotMap(doc).get(id)?.set("order", last + 1);
  });
}

/** The letters after a scene number: A to Z, then AA, AB and on. */
export function shotLetter(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

export interface SceneShots {
  scene: SceneBreakdown;
  key: string;
  shots: (Shot & { number: string })[];
}

export interface ShotList {
  scenes: SceneShots[];
  /** Shots whose scene is no longer in the screenplay. */
  orphans: Shot[];
  total: number;
  done: number;
}

/** Every scene with its shots, numbered. keys are elementKeys for the same screenplay. */
export function shotList(doc: Y.Doc, scenes: readonly SceneBreakdown[], keys: readonly string[]): ShotList {
  const shots = listShots(doc);
  const byScene = new Map<string, Shot[]>();
  for (const s of shots) byScene.set(s.scene, [...(byScene.get(s.scene) ?? []), s]);
  const live = new Set<string>();
  const list = scenes.map((scene) => {
    const key = keys[scene.element] ?? "";
    live.add(key);
    return { scene, key, shots: (byScene.get(key) ?? []).map((s, i) => ({ ...s, number: `${scene.number}${shotLetter(i)}` })) };
  });
  return {
    scenes: list,
    orphans: shots.filter((s) => !live.has(s.scene)),
    total: shots.length,
    done: shots.filter((s) => s.done).length,
  };
}

/** The shot list as CSV, for a spreadsheet or the camera department. */
export function shotListCsv(list: ShotList): string {
  const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [["Shot", "Scene", "Size", "Angle", "Movement", "Lens", "Description", "Notes", "Done"]];
  for (const s of list.scenes) {
    for (const shot of s.shots) {
      rows.push([shot.number, s.scene.heading, shot.size, shot.angle, shot.movement, shot.lens, shot.description, shot.notes, shot.done ? "Yes" : ""]);
    }
  }
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
