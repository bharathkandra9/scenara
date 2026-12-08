import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { currentFormatVersion, loadRules, paginate, type Element } from "../engine";
import { writeScreenplay, ydocToScreenplay } from "../editor/model";
import { yFragmentName } from "../editor/schema";
import { readTags, sceneBreakdowns } from "./breakdown";
import { addDay, castNumbers, elementKeys, listDays, moveStrip, removeDay, setDayDate, stripboard, stripKind } from "./schedule";

const rules = loadRules(currentFormatVersion);
const script: Element[] = [
  { type: "scene_heading", text: "INT. BOOTH - NIGHT" },
  { type: "character", text: "MAYA" }, { type: "dialogue", text: "Late." },
  { type: "scene_heading", text: "EXT. STREET - NIGHT" },
  { type: "character", text: "BEN" }, { type: "dialogue", text: "Wait!" },
  { type: "character", text: "MAYA" }, { type: "dialogue", text: "No." },
  { type: "scene_heading", text: "EXT. ROOF - DAY" },
  { type: "action", text: "Empty." },
];

function setup() {
  const doc = new Y.Doc();
  writeScreenplay(doc, { elements: script });
  return doc;
}

function board(doc: Y.Doc) {
  const elements = ydocToScreenplay(doc).elements;
  const scenes = sceneBreakdowns(elements, readTags(doc), paginate(rules, elements), rules.page.linesPerPage);
  return { scenes, ...stripboard(doc, scenes, elementKeys(doc)) };
}
const numbers = (doc: Y.Doc) => {
  const b = board(doc);
  return { days: b.days.map((d) => d.strips.map((s) => s.scene.number)), unscheduled: b.unscheduled.map((s) => s.scene.number) };
};
const keyOf = (doc: Y.Doc, sceneNumber: string): string =>
  elementKeys(doc)[board(doc).scenes.find((s) => s.number === sceneNumber)!.element]!;
const fragment = (doc: Y.Doc) => doc.getXmlFragment(yFragmentName);

describe("the shooting schedule", () => {
  it("puts strips into days in order, and back off the schedule", () => {
    const doc = setup();
    const one = addDay(doc);
    const two = addDay(doc);
    expect(numbers(doc)).toEqual({ days: [[], []], unscheduled: ["1", "2", "3"] });
    moveStrip(doc, keyOf(doc, "3"), one, [], 0);
    moveStrip(doc, keyOf(doc, "1"), one, [keyOf(doc, "3")], 0);
    moveStrip(doc, keyOf(doc, "2"), two, [], 0);
    expect(numbers(doc)).toEqual({ days: [["1", "3"], ["2"]], unscheduled: [] });
    moveStrip(doc, keyOf(doc, "1"), null, [], 0);
    expect(numbers(doc)).toEqual({ days: [["3"], ["2"]], unscheduled: ["1"] });
    removeDay(doc, two);
    expect(numbers(doc)).toEqual({ days: [["3"]], unscheduled: ["1", "2"] });
    setDayDate(doc, one, "2027-03-01");
    setDayDate(doc, one, "soon");
    expect(listDays(doc)[0]!.date).toBe("");
  });

  it("keeps a scene's place when its heading and the scene are rewritten", () => {
    const doc = setup();
    const day = addDay(doc);
    moveStrip(doc, keyOf(doc, "2"), day, [], 0);
    const heading = fragment(doc).get(3) as Y.XmlElement;
    const text = heading.get(0) as Y.XmlText;
    text.delete(0, text.length);
    text.insert(0, "EXT. ALLEY - DAWN");
    // A new scene written before it moves its position but not its strip.
    const added = new Y.XmlElement("element");
    added.setAttribute("type", "scene_heading");
    added.insert(0, [new Y.XmlText("INT. CAR - NIGHT")]);
    fragment(doc).insert(0, [added]);
    const b = board(doc);
    expect(b.days[0]!.strips.map((s) => s.scene.heading)).toEqual(["EXT. ALLEY - DAWN"]);
    expect(b.unscheduled.map((s) => s.scene.heading)).toEqual(["INT. CAR - NIGHT", "INT. BOOTH - NIGHT", "EXT. ROOF - DAY"]);
    // Deleting the heading takes the strip off the board.
    fragment(doc).delete(4, 1);
    expect(board(doc).days[0]!.strips).toEqual([]);
  });

  it("ends the same on both sides when two people move the same strip", () => {
    const a = setup();
    const day1 = addDay(a);
    const day2 = addDay(a);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    moveStrip(a, keyOf(a, "1"), day1, [], 0);
    moveStrip(b, keyOf(b, "1"), day2, [], 0);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(numbers(a)).toEqual(numbers(b));
    expect(numbers(a).days.flat()).toEqual(["1"]);
  });

  it("keeps order through many moves into the same gap", () => {
    const doc = setup();
    const day = addDay(doc);
    for (const n of ["1", "2", "3"]) moveStrip(doc, keyOf(doc, n), day, board(doc).days[0]!.strips.map((s) => s.key), 3);
    // Moving the last strip to second place halves the gap every time.
    let expected = ["1", "2", "3"];
    for (let i = 0; i < 80; i++) {
      const strips = board(doc).days[0]!.strips.map((s) => s.key);
      const last = strips.at(-1)!;
      moveStrip(doc, last, day, strips.slice(0, -1), 1);
      expected = [expected[0]!, expected[2]!, expected[1]!];
    }
    expect(numbers(doc).days[0]).toEqual(expected);
  });

  it("numbers the cast by how many scenes they're in, and colours strips", () => {
    const { scenes } = board(setup());
    expect([...castNumbers(scenes)]).toEqual([["MAYA", 1], ["BEN", 2]]);
    expect(scenes.map(stripKind)).toEqual(["int-night", "ext-night", "ext-day"]);
  });

  it("colours a continuous scene like the scene it follows", () => {
    const doc = new Y.Doc();
    writeScreenplay(doc, { elements: [
      { type: "scene_heading", text: "EXT. OPEN SEA - NIGHT" },
      { type: "scene_heading", text: "INT. LAMP ROOM - CONTINUOUS" },
      { type: "scene_heading", text: "INT. COTTAGE - MORNING" },
      { type: "scene_heading", text: "INT. COTTAGE - LATER" },
    ] });
    expect(board(doc).scenes.map(stripKind)).toEqual(["ext-night", "int-night", "int-day", "int-day"]);
  });
});
