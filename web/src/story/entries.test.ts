import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addEntry, entryFragment, listEntries, moveEntry, removeEntry } from "./entries";

const ids = (doc: Y.Doc) => listEntries(doc, "timeline").map((e) => e.id);

describe("story entries", () => {
  it("adds at the end or after another, moves by one place, and removes", () => {
    const doc = new Y.Doc();
    const a = addEntry(doc, "timeline");
    const c = addEntry(doc, "timeline");
    const b = addEntry(doc, "timeline", a);
    expect(ids(doc)).toEqual([a, b, c]);
    moveEntry(doc, "timeline", c, -1);
    expect(ids(doc)).toEqual([a, c, b]);
    moveEntry(doc, "timeline", a, -1); // already first
    moveEntry(doc, "timeline", b, 1); // already last
    expect(ids(doc)).toEqual([a, c, b]);
    removeEntry(doc, "timeline", c);
    expect(ids(doc)).toEqual([a, b]);
    expect(listEntries(doc, "research")).toEqual([]);
  });

  it("can reorder entries two people added at the same moment", () => {
    const one = new Y.Doc();
    const two = new Y.Doc();
    const x = addEntry(one, "research");
    const y = addEntry(two, "research");
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two));
    const [first, second] = listEntries(one, "research").map((e) => e.id);
    expect([first, second].sort()).toEqual([x, y].sort());
    moveEntry(one, "research", second!, -1);
    expect(listEntries(one, "research").map((e) => e.id)).toEqual([second, first]);
  });

  it("names each part's fragment after its list and entry", () => {
    expect(entryFragment("timeline", "ab12", "when")).toBe("story.timeline.ab12.when");
  });
});
