import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  actCards, addAct, addCard, addScenes, ensureActs, listActs, listCards, moveCard, removeAct, sceneLinks,
} from "./outline";

const ids = (doc: Y.Doc, act: string) => actCards(doc, act).map((c) => c.id);

describe("outline", () => {
  it("starts with three acts, once, even when two people start it together", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    ensureActs(a);
    ensureActs(b);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(listActs(a).map((x) => x.title)).toEqual(["Act One", "Act Two", "Act Three"]);
    expect(listActs(b)).toEqual(listActs(a));
  });

  it("adds cards in order and moves them within and between acts", () => {
    const doc = new Y.Doc();
    ensureActs(doc);
    const [c1, c2, c3] = [addCard(doc, "act-1"), addCard(doc, "act-1"), addCard(doc, "act-1")];
    moveCard(doc, c3!, "act-1", 0);
    expect(ids(doc, "act-1")).toEqual([c3, c1, c2]);
    moveCard(doc, c3!, "act-1", 1);
    expect(ids(doc, "act-1")).toEqual([c1, c3, c2]);
    moveCard(doc, c1!, "act-2", 0);
    expect(ids(doc, "act-1")).toEqual([c3, c2]);
    expect(ids(doc, "act-2")).toEqual([c1]);
    expect(listCards(doc).map((c) => c.id)).toEqual([c3, c2, c1]);
  });

  it("keeps cards in order after many moves into the same gap", () => {
    const doc = new Y.Doc();
    ensureActs(doc);
    const first = addCard(doc, "act-1");
    const last = addCard(doc, "act-1");
    const moved: string[] = [];
    for (let i = 0; i < 80; i++) {
      const c = addCard(doc, "act-1");
      moveCard(doc, c, "act-1", 1); // always straight after the first card
      moved.unshift(c);
    }
    expect(ids(doc, "act-1")).toEqual([first, ...moved, last]);
  });

  it("never duplicates or loses a card that two people move at once", () => {
    const a = new Y.Doc();
    ensureActs(a);
    const c = addCard(a, "act-1");
    addCard(a, "act-1");
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    moveCard(a, c, "act-2", 0);
    moveCard(b, c, "act-3", 0);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(listCards(a).filter((x) => x.id === c)).toHaveLength(1);
    expect(listCards(a)).toEqual(listCards(b));
  });

  it("removes only empty acts, and adds new ones at the end", () => {
    const doc = new Y.Doc();
    ensureActs(doc);
    addCard(doc, "act-1");
    expect(removeAct(doc, "act-1")).toBe(false);
    expect(removeAct(doc, "act-3")).toBe(true);
    addAct(doc, "Epilogue");
    expect(listActs(doc).map((x) => x.title)).toEqual(["Act One", "Act Two", "Epilogue"]);
  });

  it("adds a card per scene, once, telling repeated headings apart", () => {
    const doc = new Y.Doc();
    ensureActs(doc);
    const headings = ["INT. BOOTH - NIGHT", "EXT. STREET - NIGHT", "INT. BOOTH - NIGHT"];
    expect(addScenes(doc, "act-1", "d1", headings)).toBe(3);
    expect(addScenes(doc, "act-1", "d1", headings)).toBe(0);
    expect(addScenes(doc, "act-1", "d1", [...headings, "INT. LOBBY - DAY"])).toBe(1);
    expect(listCards(doc).map((c) => c.scene)).toEqual([
      ...sceneLinks("d1", headings),
      { document: "d1", heading: "INT. LOBBY - DAY", occurrence: 1 },
    ]);
    expect(sceneLinks("d1", headings)[2]?.occurrence).toBe(2);
  });
});
