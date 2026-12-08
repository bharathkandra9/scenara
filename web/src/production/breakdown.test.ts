import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { loadRules, currentFormatVersion, paginate, type Element } from "../engine";
import { writeScreenplay, ydocToScreenplay } from "../editor/model";
import { yFragmentName } from "../editor/schema";
import { addTag, breakdownElements, formatEighths, pagesLabel, parseHeading, readTags, removeTag, sceneBreakdowns, tagAt } from "./breakdown";

const script: Element[] = [
  { type: "scene_heading", text: "INT. PROJECTION BOOTH - NIGHT" },
  { type: "action", text: "Maya threads the old reel.\nA fire extinguisher hangs by the door." },
  { type: "character", text: "MAYA (V.O.)" },
  { type: "dialogue", text: "Late again." },
  { type: "scene_heading", text: "EXT. STREET - NIGHT" },
  { type: "action", text: "Ben's motorbike skids on the wet road." },
];

function setup() {
  const doc = new Y.Doc();
  writeScreenplay(doc, { elements: script });
  return doc;
}

/** The XmlText holding an element's nth line. */
const text = (doc: Y.Doc, element: number, line = 0) =>
  (doc.getXmlFragment(yFragmentName).get(element) as Y.XmlElement).toArray().filter((c) => c instanceof Y.XmlText)[line] as Y.XmlText;

describe("tags", () => {
  it("follow their words as the text around them is edited", () => {
    const doc = setup();
    expect(addTag(doc, "props", { element: 1, from: 17, to: 25 }).ok).toBe(true);
    expect(readTags(doc).map((t) => t.text)).toEqual(["old reel"]);
    text(doc, 1).insert(0, "Slowly, ");
    expect(readTags(doc)[0]).toMatchObject({ element: 1, from: 25, to: 33, text: "old reel" });
    // Typing straight before or after the tag doesn't grow it.
    text(doc, 1).insert(33, "XX");
    text(doc, 1).insert(25, "YY");
    expect(readTags(doc)[0]).toMatchObject({ from: 27, to: 35, text: "old reel" });
  });

  it("count a line break as one place, and can't cross one", () => {
    const doc = setup();
    // Line two starts after "Maya threads the old reel." (26) and the break (1).
    expect(addTag(doc, "props", { element: 1, from: 29, to: 46 })).toMatchObject({ ok: true });
    expect(readTags(doc)[0]!.text).toBe("fire extinguisher");
    expect(addTag(doc, "props", { element: 1, from: 20, to: 30 })).toEqual({ ok: false, reason: "lines" });
    expect(addTag(doc, "props", { element: 1, from: 5, to: 5 })).toEqual({ ok: false, reason: "empty" });
  });

  it("disappear when their words are deleted, and can be removed", () => {
    const doc = setup();
    addTag(doc, "vehicles", { element: 5, from: 6, to: 15 });
    const sfx = addTag(doc, "sfx", { element: 5, from: 25, to: 32 });
    expect(readTags(doc).map((t) => t.text)).toEqual(["motorbike", "the wet"]);
    text(doc, 5).delete(6, 9);
    expect(readTags(doc).map((t) => t.text)).toEqual(["the wet"]);
    if (sfx.ok) removeTag(doc, sfx.id);
    expect(readTags(doc)).toEqual([]);
  });

  it("replace the tags they overlap", () => {
    const doc = setup();
    addTag(doc, "props", { element: 5, from: 6, to: 15 });
    addTag(doc, "vehicles", { element: 5, from: 0, to: 15 });
    expect(readTags(doc).map((t) => [t.category, t.text])).toEqual([["vehicles", "Ben's motorbike"]]);
    expect(tagAt(readTags(doc), { element: 5, from: 3, to: 3 })?.category).toBe("vehicles");
    expect(tagAt(readTags(doc), { element: 5, from: 20, to: 20 })).toBeUndefined();
  });

  it("reach collaborators, and leave the screenplay's text alone", () => {
    const one = setup();
    const two = new Y.Doc();
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));
    addTag(one, "vehicles", { element: 5, from: 6, to: 15 });
    text(two, 5).insert(0, "Suddenly ");
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two));
    for (const doc of [one, two]) expect(readTags(doc).map((t) => [t.text, t.from])).toEqual([["motorbike", 15]]);
    expect(ydocToScreenplay(one).elements[5]!.text).toBe("Suddenly Ben's motorbike skids on the wet road.");
  });
});

describe("scene breakdowns", () => {
  it("gather each scene's setting, length, cast and tagged items", () => {
    const doc = setup();
    addTag(doc, "props", { element: 1, from: 17, to: 25 }); // "old reel"
    addTag(doc, "props", { element: 1, from: 29, to: 46 }); // "fire extinguisher"
    addTag(doc, "cast", { element: 5, from: 0, to: 3 }); // "Ben"
    addTag(doc, "vehicles", { element: 5, from: 6, to: 15 });
    const rules = loadRules(currentFormatVersion);
    const elements = ydocToScreenplay(doc).elements;
    const scenes = sceneBreakdowns(elements, readTags(doc), paginate(rules, elements), rules.page.linesPerPage);
    expect(scenes.map(({ tags: _, ...s }) => s)).toEqual([
      { number: "1", heading: "INT. PROJECTION BOOTH - NIGHT", element: 0, setting: "INT", location: "PROJECTION BOOTH", set: "PROJECTION BOOTH", time: "NIGHT", lighting: "NIGHT",
        page: 1, eighths: 1, cast: ["MAYA"], items: { props: ["old reel", "fire extinguisher"] } },
      { number: "2", heading: "EXT. STREET - NIGHT", element: 4, setting: "EXT", location: "STREET", set: "STREET", time: "NIGHT", lighting: "NIGHT",
        page: 1, eighths: 1, cast: ["BEN"], items: { vehicles: ["motorbike"] } },
    ]);
    expect(breakdownElements(scenes)).toEqual({
      cast: [{ name: "MAYA", scenes: ["1"], element: 0 }, { name: "BEN", scenes: ["2"], element: 4 }],
      props: [{ name: "old reel", scenes: ["1"], element: 0 }, { name: "fire extinguisher", scenes: ["1"], element: 0 }],
      vehicles: [{ name: "motorbike", scenes: ["2"], element: 4 }],
    });
  });

  it("measure long scenes in eighths of a page", () => {
    const rules = loadRules(currentFormatVersion);
    const long: Element[] = [
      { type: "scene_heading", text: "INT. HALL - DAY" },
      ...Array.from({ length: 40 }, () => ({ type: "action" as const, text: "She waits." })),
      { type: "scene_heading", text: "EXT. YARD - DAY" },
      { type: "action", text: "Rain." },
    ];
    const pages = paginate(rules, long);
    const [hall, yard] = sceneBreakdowns(long, [], pages, rules.page.linesPerPage);
    // 81 lines of a 55-line page is a page and a half: 12 eighths.
    expect(hall!.eighths).toBe(Math.round((81 * 8) / rules.page.linesPerPage));
    expect(yard!.page).toBe(2);
  });

  it("read headings as the statistics do", () => {
    expect(parseHeading("INT./EXT. CAR - MOVING")).toEqual({ setting: "INT/EXT", location: "CAR", set: "CAR", time: "MOVING" });
    expect(parseHeading("I/E VAN – DAY")).toEqual({ setting: "INT/EXT", location: "VAN", set: "VAN", time: "DAY" });
    expect(parseHeading("est. city skyline")).toEqual({ setting: "EXT", location: "CITY SKYLINE", set: "CITY SKYLINE", time: "" });
    expect(parseHeading("FLASHBACK")).toEqual({ setting: "", location: "FLASHBACK", set: "FLASHBACK", time: "" });
    expect(parseHeading("INT. KEEPER'S COTTAGE - KITCHEN - MORNING")).toEqual({ setting: "INT", location: "KEEPER'S COTTAGE", set: "KEEPER'S COTTAGE - KITCHEN", time: "MORNING" });
    expect(parseHeading("EXT. STREET - NIGHT - CONTINUOUS")).toMatchObject({ set: "STREET", time: "NIGHT" });
  });

  it("write lengths as a breakdown sheet does", () => {
    expect([1, 3, 8, 11, 16].map(formatEighths)).toEqual(["1/8", "3/8", "1", "1 3/8", "2"]);
  });
});

describe("pagesLabel", () => {
  it("says page for exactly one page", () => {
    expect(pagesLabel(8)).toBe("1 page");
    expect(pagesLabel(4)).toBe("4/8 pages");
    expect(pagesLabel(19)).toBe("2 3/8 pages");
    expect(pagesLabel(0)).toBe("0 pages");
  });
});
