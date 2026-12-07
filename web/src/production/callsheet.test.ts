import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { currentFormatVersion, loadRules, paginate, type Element } from "../engine";
import { writeScreenplay, ydocToScreenplay } from "../editor/model";
import { callSheetPdf, textWidth, wrap } from "../export/callSheetPdf";
import { readTags, sceneBreakdowns } from "./breakdown";
import { callSheet, setActor, setAddress, setCastCall, setContact, setDayDetail } from "./callsheet";
import { addDay, castNumbers, elementKeys, moveStrip, stripboard } from "./schedule";

const rules = loadRules(currentFormatVersion);
const script: Element[] = [
  { type: "scene_heading", text: "INT. BOOTH - NIGHT" },
  { type: "character", text: "MAYA" }, { type: "dialogue", text: "Late." },
  { type: "scene_heading", text: "EXT. STREET - NIGHT" },
  { type: "character", text: "BEN" }, { type: "dialogue", text: "Wait!" },
  { type: "character", text: "MAYA" }, { type: "dialogue", text: "No." },
  { type: "scene_heading", text: "INT. BOOTH - DAY" },
  { type: "character", text: "MAYA" }, { type: "dialogue", text: "Again." },
];

function setup() {
  const doc = new Y.Doc();
  writeScreenplay(doc, { elements: script });
  const elements = ydocToScreenplay(doc).elements;
  const scenes = sceneBreakdowns(elements, readTags(doc), paginate(rules, elements), rules.page.linesPerPage);
  const keys = elementKeys(doc);
  const day1 = addDay(doc);
  const day2 = addDay(doc);
  // Day 1 shoots scene 3, then 2; day 2 scene 1.
  moveStrip(doc, keys[scenes[2]!.element]!, day1, [], 0);
  moveStrip(doc, keys[scenes[1]!.element]!, day1, [keys[scenes[2]!.element]!], 1);
  moveStrip(doc, keys[scenes[0]!.element]!, day2, [], 0);
  const board = () => stripboard(doc, scenes, keys);
  return { doc, scenes, board, day1, day2 };
}

describe("call sheets", () => {
  it("gather the day's scenes, locations and cast, with what was typed in", () => {
    const { doc, scenes, board, day1, day2 } = setup();
    setDayDetail(doc, day1, "crewCall", "06:30");
    setActor(doc, "MAYA", "Ana Ruiz");
    setAddress(doc, "BOOTH", "Rialto Cinema, 12 Mill Lane");
    setCastCall(doc, day1, "MAYA", "set", "07:30");
    setContact(doc, "director", "Sam Okafor");
    const days = board().days;
    const sheet = callSheet(doc, "Night Shift", days[0]!, days.length, castNumbers(scenes));
    expect(sheet).toMatchObject({
      title: "Night Shift", dayNumber: 1, dayCount: 2,
      details: { crewCall: "06:30", notes: "" },
      contacts: { director: "Sam Okafor", producer: "" },
      locations: [{ name: "BOOTH", address: "Rialto Cinema, 12 Mill Lane" }, { name: "STREET", address: "" }],
    });
    expect(sheet.scenes.map((s) => s.number)).toEqual(["3", "2"]);
    expect(sheet.cast).toEqual([
      { number: 1, character: "MAYA", actor: "Ana Ruiz", calls: { pickup: "", makeup: "", set: "07:30" }, scenes: ["3", "2"] },
      { number: 2, character: "BEN", actor: "", calls: { pickup: "", makeup: "", set: "" }, scenes: ["2"] },
    ]);
    // Who plays whom carries over; call times belong to their day.
    const second = callSheet(doc, "Night Shift", board().days[1]!, 2, castNumbers(scenes));
    expect(second.cast).toEqual([{ number: 1, character: "MAYA", actor: "Ana Ruiz", calls: { pickup: "", makeup: "", set: "" }, scenes: ["1"] }]);
    expect(second.details.crewCall).toBe("");
    expect(day2).not.toBe(day1);
  });

  it("print as a PDF with everything on it", () => {
    const { doc, scenes, board, day1 } = setup();
    setDayDetail(doc, day1, "crewCall", "06:30");
    setDayDetail(doc, day1, "notes", "Rain machine on the street.\nNo parking on Mill Lane.");
    setActor(doc, "MAYA", "Ana Ruiz");
    const days = board().days;
    const pdf = callSheetPdf(callSheet(doc, "Night Shift", days[0]!, days.length, castNumbers(scenes)), "Monday 1 March 2027");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("/BaseFont /Helvetica ");
    expect(pdf).toContain("/BaseFont /Helvetica-Bold ");
    for (const s of ["(Night Shift)", "(06:30)", "(Ana Ruiz)", "(Rain machine on the street.)", "(INT. BOOTH - DAY)", "(Day 1 of 2 \\267 Monday 1 March 2027)"]) {
      expect(pdf).toContain(s);
    }
  });

  it("run onto more pages when a day is long", () => {
    const { doc, scenes, board, day1 } = setup();
    setDayDetail(doc, day1, "notes", Array.from({ length: 120 }, (_, i) => `Note ${i + 1}.`).join("\n"));
    const days = board().days;
    const pdf = callSheetPdf(callSheet(doc, "Night Shift", days[0]!, days.length, castNumbers(scenes)), "");
    expect(pdf).toMatch(/\/Count 3 /);
    expect(pdf).toContain("(Note 120.)");
  });
});

describe("measuring Helvetica", () => {
  it("uses the standard widths", () => {
    expect(textWidth("Hi", "regular", 10)).toBeCloseTo(9.44); // H 722 + i 222
    expect(textWidth("Hi", "bold", 10)).toBeCloseTo(10); // H 722 + i 278
  });

  it("wraps at spaces, and splits words too long for the column", () => {
    // "the old reel and the" would be 85.6pt.
    expect(wrap("the old reel and the fire extinguisher", "regular", 10, 80)).toEqual(["the old reel and", "the fire", "extinguisher"]);
    const long = wrap("Supercalifragilistic", "regular", 10, 40);
    expect(long.join("")).toBe("Supercalifragilistic");
    for (const line of long) expect(textWidth(line, "regular", 10)).toBeLessThanOrEqual(40);
    expect(wrap("", "regular", 10, 40)).toEqual([""]);
  });
});
