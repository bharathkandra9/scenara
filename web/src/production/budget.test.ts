import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { currentFormatVersion, loadRules, paginate, type Element } from "../engine";
import { writeScreenplay, ydocToScreenplay } from "../editor/model";
import { readTags, sceneBreakdowns } from "./breakdown";
import {
  addAccount, addLine, budgetCsv, budgetSummary, ensureAccounts, fillFromSchedule, formatMoney, lineTotal, listAccounts,
  listLines, parseNumber, removeAccount, removeLine, scheduleDays, setContingency, setLine,
} from "./budget";
import { addDay, elementKeys, moveStrip, stripboard } from "./schedule";

describe("reading typed numbers", () => {
  it("takes either style of decimal point and thousands", () => {
    const cases: [string, number][] = [
      ["", 0], ["1500", 1500], ["1,500", 1500], ["1.500,50", 1500.5], ["1,500.50", 1500.5], ["12,5", 12.5], ["12,50", 12.5],
      ["0.125", 0.125], ["1.5", 1.5], ["1 500", 1500], ["1,500,000", 1500000], ["1.500.000", 1500000], ["12.", 12], [".5", 0.5], ["-20", -20],
    ];
    for (const [text, value] of cases) expect([text, parseNumber(text)]).toEqual([text, value]);
    for (const bad of ["abc", "12a", "-", "1-2", "$5"]) expect(parseNumber(bad)).toBeNaN();
  });

  it("works out line totals in cents without rounding drift", () => {
    expect(lineTotal({ amount: "3", x: "1", rate: "19.99" })).toBe(5997);
    expect(lineTotal({ amount: "0.1", x: "3", rate: "0.1" })).toBe(3);
    expect(lineTotal({ amount: "2", x: "3", rate: "1,500" })).toBe(900000);
    expect(lineTotal({ amount: "2", x: "", rate: "100" })).toBe(0);
    expect(lineTotal({ amount: "two", x: "1", rate: "100" })).toBeNull();
  });
});

describe("the budget", () => {
  it("starts with the usual accounts once, even opened in two places at once", () => {
    const one = new Y.Doc();
    const two = new Y.Doc();
    ensureAccounts(one);
    ensureAccounts(two);
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two));
    expect(listAccounts(one)).toHaveLength(21);
    expect(listAccounts(one).slice(0, 4).map((a) => a.name)).toEqual(["Story and rights", "Producers", "Director", "Cast"]);
  });

  it("adds up lines, accounts, sections and contingency", () => {
    const doc = new Y.Doc();
    ensureAccounts(doc);
    addLine(doc, "atl-director", { description: "Director", amount: "1", x: "1", rate: "20000" });
    const camera = addLine(doc, "btl-camera", { description: "Camera package", amount: "4", unit: "weeks", x: "1", rate: "2500" });
    addLine(doc, "btl-camera", { description: "Focus pullers", amount: "20", unit: "days", x: "2", rate: "350.50" });
    addLine(doc, "post-music", { description: "Score", rate: "oops" });
    setContingency(doc, "10");
    let s = budgetSummary(doc);
    expect(s.sections.map((x) => [x.section, x.total])).toEqual([["atl", 2000000], ["btl", 2402000], ["post", 0], ["other", 0]]);
    expect(s.subtotal).toBe(4402000);
    expect(s.contingency).toBe(440200);
    expect(s.total).toBe(4842200);
    expect(s.invalid).toBe(1);
    setLine(doc, camera, "amount", "5");
    removeLine(doc, listLines(doc).find((l) => l.description === "Score")!.id);
    s = budgetSummary(doc);
    expect(s.subtotal).toBe(4652000);
    expect(s.invalid).toBe(0);
    expect(formatMoney(s.total, "USD", "en-US")).toBe("$51,172.00");
  });

  it("removes only empty accounts, and keeps lines whose account went", () => {
    const doc = new Y.Doc();
    ensureAccounts(doc);
    const props = addAccount(doc, "btl", "Props");
    addLine(doc, props, { description: "Reels", amount: "6", rate: "40" });
    expect(removeAccount(doc, props)).toBe(false);
    // Someone else removes the account as a line is added to it.
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    removeLine(other, listLines(other)[0]!.id);
    removeAccount(other, props);
    addLine(doc, props, { description: "Projector bulbs", amount: "2", rate: "90" });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
    const unfiled = budgetSummary(doc).sections.at(-1)!.accounts.at(-1)!;
    expect(unfiled).toMatchObject({ unfiled: true, name: "Unfiled", total: 18000 });
    expect(budgetSummary(doc).subtotal).toBe(18000);
  });

  it("fills cast and location days from the schedule, and updates them later", () => {
    const rules = loadRules(currentFormatVersion);
    const script: Element[] = [
      { type: "scene_heading", text: "INT. BOOTH - NIGHT" }, { type: "character", text: "MAYA" }, { type: "dialogue", text: "Late." },
      { type: "scene_heading", text: "EXT. STREET - NIGHT" }, { type: "character", text: "BEN" }, { type: "dialogue", text: "Wait!" },
      { type: "scene_heading", text: "INT. BOOTH - DAY" }, { type: "character", text: "MAYA" }, { type: "dialogue", text: "Again." },
    ];
    const doc = new Y.Doc();
    writeScreenplay(doc, { elements: script });
    const elements = ydocToScreenplay(doc).elements;
    const scenes = sceneBreakdowns(elements, readTags(doc), paginate(rules, elements), rules.page.linesPerPage);
    const keys = elementKeys(doc);
    const [d1, d2] = [addDay(doc), addDay(doc)];
    moveStrip(doc, keys[scenes[0]!.element]!, d1, [], 0);
    moveStrip(doc, keys[scenes[1]!.element]!, d1, [keys[scenes[0]!.element]!], 1);
    const board = () => stripboard(doc, scenes, keys);
    expect(fillFromSchedule(doc, scheduleDays(board()), (n) => (n === "MAYA" ? "Ana Ruiz (MAYA)" : n))).toEqual({ added: 4, updated: 0 });
    const lines = () => listLines(doc).map((l) => [l.account, l.description, l.amount, l.unit]);
    expect(lines()).toEqual([
      ["atl-cast", "Ana Ruiz (MAYA)", "1", "day"], ["atl-cast", "BEN", "1", "day"],
      ["btl-locations", "BOOTH", "1", "day"], ["btl-locations", "STREET", "1", "day"],
    ]);
    // A rate typed in stays; a second day for MAYA and the booth updates the days.
    setLine(doc, listLines(doc)[0]!.id, "rate", "800");
    moveStrip(doc, keys[scenes[2]!.element]!, d2!, [], 0);
    expect(fillFromSchedule(doc, scheduleDays(board()), (n) => n)).toEqual({ added: 0, updated: 2 });
    expect(listLines(doc)[0]).toMatchObject({ description: "Ana Ruiz (MAYA)", amount: "2", rate: "800" });
  });

  it("exports as CSV", () => {
    const doc = new Y.Doc();
    ensureAccounts(doc);
    addLine(doc, "btl-catering", { description: "Lunch, \"hot\"", amount: "20", unit: "days", x: "30", rate: "12,50" });
    addLine(doc, "btl-catering", { description: "Coffee", amount: "lots", rate: "2" });
    setContingency(doc, "5");
    const csv = budgetCsv(budgetSummary(doc), "EUR").split("\r\n");
    expect(csv[0]).toBe("Section,Account,Description,Amount,Units,X,Rate,Total (EUR)");
    expect(csv).toContain('Below the line,Catering,"Lunch, ""hot""",20,days,30,12.5,7500.00');
    expect(csv).toContain("Below the line,Catering,Coffee,lots,,1,2,");
    expect(csv).toContain("Below the line,Catering,Account total,,,,,7500.00");
    expect(csv.slice(-4, -1)).toEqual([",,Subtotal,,,,,7500.00", ",,Contingency (5%),,,,,375.00", ",,Total,,,,,7875.00"]);
  });
});
