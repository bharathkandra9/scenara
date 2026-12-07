import * as Y from "yjs";
import type { Stripboard } from "./schedule";

// The budget: accounts in the four usual sections, each with line items
// priced as amount × units × rate (2 weeks × 3 people × 1,500). Money is
// added up in cents, as whole numbers, so totals never pick up floating-
// point error.
//
// It lives in the screenplay's Y.Doc beside the schedule. Numbers are kept
// as the text that was typed, and read when totals are worked out, so a
// half-typed number never fights the input it is typed in.

export const sections = ["atl", "btl", "post", "other"] as const;
export type Section = (typeof sections)[number];

export const sectionLabels: Record<Section, string> = {
  atl: "Above the line",
  btl: "Below the line",
  post: "Post-production",
  other: "Other",
};

/** The accounts a budget starts with. Fixed ids, so two people opening a new budget at once get one set. */
const defaultAccounts: { id: string; section: Section; name: string }[] = [
  { id: "atl-story", section: "atl", name: "Story and rights" },
  { id: "atl-producers", section: "atl", name: "Producers" },
  { id: "atl-director", section: "atl", name: "Director" },
  { id: "atl-cast", section: "atl", name: "Cast" },
  { id: "btl-staff", section: "btl", name: "Production staff" },
  { id: "btl-camera", section: "btl", name: "Camera" },
  { id: "btl-lighting", section: "btl", name: "Lighting and grip" },
  { id: "btl-sound", section: "btl", name: "Sound" },
  { id: "btl-art", section: "btl", name: "Art department" },
  { id: "btl-wardrobe", section: "btl", name: "Wardrobe" },
  { id: "btl-makeup", section: "btl", name: "Makeup and hair" },
  { id: "btl-locations", section: "btl", name: "Locations" },
  { id: "btl-transport", section: "btl", name: "Transport" },
  { id: "btl-catering", section: "btl", name: "Catering" },
  { id: "post-editing", section: "post", name: "Editing" },
  { id: "post-sound", section: "post", name: "Sound post" },
  { id: "post-music", section: "post", name: "Music" },
  { id: "post-vfx", section: "post", name: "Visual effects" },
  { id: "other-insurance", section: "other", name: "Insurance" },
  { id: "other-legal", section: "other", name: "Legal and accounting" },
  { id: "other-office", section: "other", name: "Office and general" },
];

const accountsKey = "budget.accounts";
const linesKey = "budget.lines";
const settingsKey = "budget.settings";

export const lineFields = ["description", "amount", "unit", "x", "rate"] as const;
export type LineField = (typeof lineFields)[number];

export interface Account {
  id: string;
  section: Section;
  name: string;
  order: number;
}

export interface Line {
  id: string;
  account: string;
  order: number;
  description: string;
  amount: string;
  unit: string;
  x: string;
  rate: string;
  /** What filled it in from the schedule ("cast:MAYA"), if anything did. */
  source: string;
}

const accountMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(accountsKey);
const lineMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(linesKey);
const settings = (doc: Y.Doc) => doc.getMap<unknown>(settingsKey);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const isSection = (v: unknown): v is Section => typeof v === "string" && (sections as readonly string[]).includes(v);

export function ensureAccounts(doc: Y.Doc): void {
  if (accountMap(doc).size > 0) return;
  doc.transact(() => {
    defaultAccounts.forEach((a, i) => accountMap(doc).set(a.id, new Y.Map<unknown>([["section", a.section], ["name", a.name], ["order", i + 1]])));
  });
}

export function listAccounts(doc: Y.Doc): Account[] {
  return [...accountMap(doc).entries()]
    .map(([id, m]) => ({ id, section: isSection(m.get("section")) ? (m.get("section") as Section) : "other", name: str(m.get("name")), order: Number(m.get("order") ?? 0) }))
    .sort((a, b) => sections.indexOf(a.section) - sections.indexOf(b.section) || a.order - b.order || (a.id < b.id ? -1 : 1));
}

export function listLines(doc: Y.Doc): Line[] {
  return [...lineMap(doc).entries()]
    .map(([id, m]) => ({
      id,
      account: str(m.get("account")),
      order: Number(m.get("order") ?? 0),
      description: str(m.get("description")),
      amount: str(m.get("amount")),
      unit: str(m.get("unit")),
      x: str(m.get("x")),
      rate: str(m.get("rate")),
      source: str(m.get("source")),
    }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

/** Adds an account at the end of a section and returns its id. */
export function addAccount(doc: Y.Doc, section: Section, name: string): string {
  const last = Math.max(0, ...listAccounts(doc).map((a) => a.order));
  const id = crypto.randomUUID().slice(0, 8);
  accountMap(doc).set(id, new Y.Map<unknown>([["section", section], ["name", name], ["order", last + 1]]));
  return id;
}

export function renameAccount(doc: Y.Doc, id: string, name: string): void {
  accountMap(doc).get(id)?.set("name", name);
}

/** Removes an account, only when it has no lines. */
export function removeAccount(doc: Y.Doc, id: string): boolean {
  if (listLines(doc).some((l) => l.account === id)) return false;
  accountMap(doc).delete(id);
  return true;
}

/** Adds a line at the end of an account and returns its id. */
export function addLine(doc: Y.Doc, account: string, values: Partial<Record<LineField | "source", string>> = {}): string {
  const last = Math.max(0, ...listLines(doc).map((l) => l.order));
  const id = crypto.randomUUID().slice(0, 8);
  lineMap(doc).set(id, new Y.Map<unknown>([
    ["account", account], ["order", last + 1],
    ["description", values.description ?? ""], ["amount", values.amount ?? "1"], ["unit", values.unit ?? ""],
    ["x", values.x ?? "1"], ["rate", values.rate ?? ""], ["source", values.source ?? ""],
  ]));
  return id;
}

export function setLine(doc: Y.Doc, id: string, field: LineField, value: string): void {
  lineMap(doc).get(id)?.set(field, value);
}

export function removeLine(doc: Y.Doc, id: string): void {
  lineMap(doc).delete(id);
}

export function currency(doc: Y.Doc): string {
  const c = str(settings(doc).get("currency"));
  return /^[A-Z]{3}$/.test(c) ? c : "USD";
}

export function setCurrency(doc: Y.Doc, code: string): void {
  if (/^[A-Z]{3}$/.test(code)) settings(doc).set("currency", code);
}

/** The contingency, as typed: a percentage of everything else. */
export function contingency(doc: Y.Doc): string {
  return typeof settings(doc).get("contingency") === "string" ? (settings(doc).get("contingency") as string) : "10";
}

export function setContingency(doc: Y.Doc, value: string): void {
  settings(doc).set("contingency", value);
}

// --- Numbers ---------------------------------------------------------------

/**
 * Reads a typed number, in "1,500.50" or "1.500,50" style. With both marks,
 * the last is the decimal point. With only one kind: a lone "." is a
 * decimal point, and so is a lone "," unless exactly three digits follow it
 * ("1,500"); repeated marks group thousands. Returns NaN when it isn't a
 * number, and 0 for nothing typed.
 */
export function parseNumber(text: string): number {
  const t = text.trim().replace(/[\s\u00a0']/g, "");
  if (t === "") return 0;
  const dots = t.split(".").length - 1;
  const commas = t.split(",").length - 1;
  let decimal: "." | "," | null = null;
  if (dots > 0 && commas > 0) decimal = t.lastIndexOf(".") > t.lastIndexOf(",") ? "." : ",";
  else if (dots === 1) decimal = ".";
  else if (commas === 1 && !/,\d{3}$/.test(t)) decimal = ",";
  let normal = t;
  if (decimal) {
    const at = t.lastIndexOf(decimal);
    normal = t.slice(0, at).replace(/[.,]/g, "") + "." + t.slice(at + 1);
  } else {
    normal = t.replace(/[.,]/g, "");
  }
  return /^-?\d*(\.\d*)?$/.test(normal) && /\d/.test(normal) ? Number(normal) : NaN;
}

/** A line's total in cents, or null when one of its numbers can't be read. */
export function lineTotal(line: Pick<Line, "amount" | "x" | "rate">): number | null {
  const amount = parseNumber(line.amount);
  const x = parseNumber(line.x);
  const rate = parseNumber(line.rate);
  if ([amount, x, rate].some(Number.isNaN)) return null;
  return Math.round(amount * x * rate * 100);
}

// --- The whole budget ----------------------------------------------------------

export interface AccountTotal extends Account {
  lines: (Line & { total: number | null })[];
  total: number;
  /** For lines whose account was removed while someone added to it. */
  unfiled?: boolean;
}

export interface BudgetSummary {
  sections: { section: Section; accounts: AccountTotal[]; total: number }[];
  subtotal: number;
  contingencyPercent: number;
  contingency: number;
  total: number;
  /** Lines with a number that couldn't be read, left out of the totals. */
  invalid: number;
}

export function budgetSummary(doc: Y.Doc): BudgetSummary {
  const accounts = listAccounts(doc);
  const known = new Set(accounts.map((a) => a.id));
  const lines = listLines(doc).map((l) => ({ ...l, total: lineTotal(l) }));
  const withLines = (a: Account): AccountTotal => {
    const own = lines.filter((l) => l.account === a.id);
    return { ...a, lines: own, total: own.reduce((n, l) => n + (l.total ?? 0), 0) };
  };
  const orphans = lines.filter((l) => !known.has(l.account));
  const summary = sections.map((section) => {
    const list = accounts.filter((a) => a.section === section).map(withLines);
    if (section === "other" && orphans.length > 0) {
      list.push({ id: "", section, name: "Unfiled", order: Infinity, lines: orphans, total: orphans.reduce((n, l) => n + (l.total ?? 0), 0), unfiled: true });
    }
    return { section, accounts: list, total: list.reduce((n, a) => n + a.total, 0) };
  });
  const subtotal = summary.reduce((n, s) => n + s.total, 0);
  const percent = parseNumber(contingency(doc));
  const contingencyPercent = Number.isNaN(percent) ? 0 : percent;
  const contingencyCents = Math.round((subtotal * contingencyPercent) / 100);
  return {
    sections: summary,
    subtotal,
    contingencyPercent,
    contingency: contingencyCents,
    total: subtotal + contingencyCents,
    invalid: lines.filter((l) => l.total === null).length,
  };
}

/** An amount in cents as money in the budget's currency. */
export function formatMoney(cents: number, code: string, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: code }).format(cents / 100);
}

// --- From the schedule ---------------------------------------------------------

/** How many shoot days each cast member and each location is needed for. */
export function scheduleDays(board: Stripboard): { cast: Map<string, number>; locations: Map<string, number> } {
  const cast = new Map<string, number>();
  const locations = new Map<string, number>();
  for (const day of board.days) {
    const castToday = new Set(day.strips.flatMap((s) => s.scene.cast));
    const placesToday = new Set(day.strips.map((s) => s.scene.location || s.scene.heading));
    for (const c of castToday) cast.set(c, (cast.get(c) ?? 0) + 1);
    for (const l of placesToday) locations.set(l, (locations.get(l) ?? 0) + 1);
  }
  return { cast, locations };
}

/**
 * Adds a line for each cast member and location on the schedule, priced by
 * the day, or updates the days on the lines it added before. Rates and
 * anything else typed are left alone. Returns how many lines were added
 * and updated.
 */
export function fillFromSchedule(doc: Y.Doc, days: ReturnType<typeof scheduleDays>, describe: (character: string) => string): { added: number; updated: number } {
  ensureAccounts(doc);
  const lines = listLines(doc);
  const accounts = new Set(listAccounts(doc).map((a) => a.id));
  let added = 0;
  let updated = 0;
  const fill = (source: string, account: string, fallback: string, description: string, count: number) => {
    const existing = lines.find((l) => l.source === source);
    if (existing) {
      if (parseNumber(existing.amount) !== count) {
        setLine(doc, existing.id, "amount", String(count));
        updated++;
      }
      return;
    }
    addLine(doc, accounts.has(account) ? account : fallback, { description, amount: String(count), unit: count === 1 ? "day" : "days", x: "1", rate: "", source });
    added++;
  };
  doc.transact(() => {
    const fallback = listAccounts(doc).at(-1)?.id ?? "";
    for (const [name, count] of days.cast) fill(`cast:${name}`, "atl-cast", fallback, describe(name), count);
    for (const [name, count] of days.locations) fill(`location:${name}`, "btl-locations", fallback, name, count);
  });
  return { added, updated };
}

/** The budget as CSV, for a spreadsheet: every line, account subtotals, then the totals. */
export function budgetCsv(summary: BudgetSummary, code: string): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const money = (cents: number) => (cents / 100).toFixed(2);
  // Numbers go out plainly ("1200", not "1,200") so spreadsheets read them; unreadable ones as typed.
  const plain = (typed: string) => {
    const n = parseNumber(typed);
    return Number.isNaN(n) ? typed : typed.trim() === "" ? "" : String(n);
  };
  const rows: (string | number)[][] = [["Section", "Account", "Description", "Amount", "Units", "X", "Rate", `Total (${code})`]];
  for (const s of summary.sections) {
    for (const a of s.accounts) {
      for (const l of a.lines) rows.push([sectionLabels[s.section], a.name, l.description, plain(l.amount), l.unit, plain(l.x), plain(l.rate), l.total === null ? "" : money(l.total)]);
      if (a.lines.length > 0) rows.push([sectionLabels[s.section], a.name, "Account total", "", "", "", "", money(a.total)]);
    }
    rows.push([sectionLabels[s.section], "", "Section total", "", "", "", "", money(s.total)]);
  }
  rows.push(["", "", "Subtotal", "", "", "", "", money(summary.subtotal)]);
  rows.push(["", "", `Contingency (${summary.contingencyPercent}%)`, "", "", "", "", money(summary.contingency)]);
  rows.push(["", "", "Total", "", "", "", "", money(summary.total)]);
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
