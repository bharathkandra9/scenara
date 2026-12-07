import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addFrame, frameImages, framesByShot, listFrames, moveFrame, removeFrame, setFrameCaption, setFrameImage } from "./frames";
import { addShot, removeShot } from "./shots";

const images = (doc: Y.Doc, shot: string) => (framesByShot(doc).get(shot) ?? []).map((f) => f.image);

describe("storyboard frames", () => {
  it("orders each shot's frames, and moves them", () => {
    const doc = new Y.Doc();
    const a = addFrame(doc, "s1", "aaa");
    const c = addFrame(doc, "s1", "ccc");
    addFrame(doc, "s1", "bbb", a);
    addFrame(doc, "s2", "zzz");
    expect(images(doc, "s1")).toEqual(["aaa", "bbb", "ccc"]);
    moveFrame(doc, c, -1);
    moveFrame(doc, a, -1); // already first
    expect(images(doc, "s1")).toEqual(["aaa", "ccc", "bbb"]);
    setFrameImage(doc, a, "aa2");
    setFrameCaption(doc, a, "Maya turns");
    expect(listFrames(doc).find((f) => f.id === a)).toMatchObject({ image: "aa2", caption: "Maya turns" });
    removeFrame(doc, c);
    expect(images(doc, "s1")).toEqual(["aa2", "bbb"]);
    expect(frameImages(doc)).toEqual(new Set(["aa2", "bbb", "zzz"]));
  });

  it("goes with its shot", () => {
    const doc = new Y.Doc();
    const shot = addShot(doc, "scene");
    const other = addShot(doc, "scene");
    addFrame(doc, shot, "aaa");
    addFrame(doc, other, "bbb");
    removeShot(doc, shot);
    expect(listFrames(doc).map((f) => f.image)).toEqual(["bbb"]);
  });

  it("reorders frames two people added at once", () => {
    const doc = new Y.Doc();
    const other = new Y.Doc();
    addFrame(doc, "s1", "one");
    addFrame(other, "s1", "two");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
    const [first, second] = listFrames(doc);
    moveFrame(doc, second!.id, -1);
    expect(listFrames(doc).map((f) => f.id)).toEqual([second!.id, first!.id]);
  });
});
