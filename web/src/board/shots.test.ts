import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { currentFormatVersion, loadRules, paginate, type Element } from "../engine";
import { writeScreenplay, ydocToScreenplay } from "../editor/model";
import { yFragmentName } from "../editor/schema";
import { readTags, sceneBreakdowns } from "../production/breakdown";
import { elementKeys } from "../production/schedule";
import { addShot, listShots, moveShot, moveShotToScene, removeShot, setShot, setShotDone, shotLetter, shotList, shotListCsv } from "./shots";

const rules = loadRules(currentFormatVersion);
const script: Element[] = [
  { type: "scene_heading", text: "INT. BOOTH - NIGHT" }, { type: "action", text: "Maya threads the reel." },
  { type: "scene_heading", text: "EXT. STREET - NIGHT" }, { type: "action", text: "Ben runs." },
];

function setup() {
  const doc = new Y.Doc();
  writeScreenplay(doc, { elements: script });
  const list = () => {
    const elements = ydocToScreenplay(doc).elements;
    const scenes = sceneBreakdowns(elements, readTags(doc), paginate(rules, elements), rules.page.linesPerPage);
    return shotList(doc, scenes, elementKeys(doc));
  };
  return { doc, list, keys: () => list().scenes.map((s) => s.key) };
}
const numbers = (l: ReturnType<ReturnType<typeof setup>["list"]>) => l.scenes.map((s) => s.shots.map((x) => `${x.number} ${x.description}`));

describe("the shot list", () => {
  it("numbers each scene's shots in order, and moves them", () => {
    const { doc, list, keys } = setup();
    const [booth, street] = keys();
    const wide = addShot(doc, booth!, undefined, { size: "WS", description: "the booth" });
    const close = addShot(doc, booth!, undefined, { size: "CU", description: "her hands" });
    addShot(doc, booth!, wide, { description: "the reel" });
    addShot(doc, street!, undefined, { description: "Ben" });
    expect(numbers(list())).toEqual([["1A the booth", "1B the reel", "1C her hands"], ["2A Ben"]]);
    moveShot(doc, close, -1);
    moveShot(doc, wide, -1); // already first
    expect(numbers(list())[0]).toEqual(["1A the booth", "1B her hands", "1C the reel"]);
    moveShotToScene(doc, close, street!);
    expect(numbers(list())).toEqual([["1A the booth", "1B the reel"], ["2A Ben", "2B her hands"]]);
    setShotDone(doc, wide, true);
    setShot(doc, wide, "lens", "24mm");
    removeShot(doc, close);
    expect(list()).toMatchObject({ total: 3, done: 1 });
    expect(listShots(doc).find((s) => s.id === wide)).toMatchObject({ lens: "24mm", done: true, size: "WS" });
  });

  it("keeps shots with their scene as the script changes, and keeps those whose scene went", () => {
    const { doc, list, keys } = setup();
    const [booth, street] = keys();
    addShot(doc, street!, undefined, { description: "Ben" });
    addShot(doc, booth!, undefined, { description: "Maya" });
    const fragment = doc.getXmlFragment(yFragmentName);
    // A new scene at the top renumbers the others; their shots follow.
    const added = new Y.XmlElement("element");
    added.setAttribute("type", "scene_heading");
    added.insert(0, [new Y.XmlText("EXT. ROOF - DAY")]);
    fragment.insert(0, [added]);
    expect(numbers(list())).toEqual([[], ["2A Maya"], ["3A Ben"]]);
    // Deleting the street scene's heading keeps its shot, apart.
    fragment.delete(3, 1);
    expect(list().orphans.map((s) => s.description)).toEqual(["Ben"]);
    expect(list().total).toBe(2);
  });

  it("reorders shots two people added at once", () => {
    const { doc, keys } = setup();
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const [booth] = keys();
    addShot(doc, booth!, undefined, { description: "one" });
    addShot(other, booth!, undefined, { description: "two" });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
    const [first, second] = listShots(doc);
    moveShot(doc, second!.id, -1);
    expect(listShots(doc).map((s) => s.id)).toEqual([second!.id, first!.id]);
  });

  it("letters past Z", () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(shotLetter)).toEqual(["A", "B", "Z", "AA", "AB", "AZ", "BA"]);
  });

  it("exports as CSV", () => {
    const { doc, list, keys } = setup();
    const id = addShot(doc, keys()[0]!, undefined, { size: "CU", angle: "Low", movement: "Push in", lens: "50mm", description: "Maya, \"late\"" });
    setShotDone(doc, id, true);
    expect(shotListCsv(list()).split("\r\n")).toEqual([
      "Shot,Scene,Size,Angle,Movement,Lens,Description,Notes,Done",
      '1A,INT. BOOTH - NIGHT,CU,Low,Push in,50mm,"Maya, ""late""",,Yes',
      "",
    ]);
  });
});
