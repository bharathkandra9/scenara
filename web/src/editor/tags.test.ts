// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addTag, readTags, removeTag } from "../production/breakdown";
import { writeScreenplay } from "./model";
import { schemaExtensions, yFragmentName } from "./schema";
import { BreakdownTags, selectionRange } from "./tags";

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

const settle = () => new Promise((r) => setTimeout(r, 0));
const drawn = (e: Editor) => [...e.view.dom.querySelectorAll<HTMLElement>(".bd-tag")].map((t) => `${t.dataset.tag}:${t.textContent}`);

function open(doc: Y.Doc) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [...schemaExtensions, Collaboration.configure({ document: doc, field: yFragmentName }), BreakdownTags.configure({ doc })],
  });
  return editor;
}

describe("breakdown tags in the editor", () => {
  it("are drawn when a tagged screenplay opens, and as tags come and go", async () => {
    const doc = new Y.Doc();
    writeScreenplay(doc, { elements: [{ type: "scene_heading", text: "EXT. STREET - NIGHT" }, { type: "action", text: "Ben's motorbike skids." }] });
    addTag(doc, "vehicles", { element: 1, from: 6, to: 15 });
    const e = open(doc);
    await settle();
    expect(drawn(e)).toEqual(["vehicles:motorbike"]);

    // Selecting words gives the range to tag.
    e.commands.setTextSelection({ from: e.state.doc.child(0).nodeSize + 1, to: e.state.doc.child(0).nodeSize + 6 });
    expect(selectionRange(e.state)).toEqual({ element: 1, from: 0, to: 5 });
    addTag(doc, "cast", selectionRange(e.state)!);
    await settle();
    expect(drawn(e)).toEqual(["cast:Ben's", "vehicles:motorbike"]);

    // Typing in front of a tag moves it along.
    e.commands.insertContentAt(e.state.doc.child(0).nodeSize + 1, "Then ");
    await settle();
    expect(drawn(e)).toEqual(["cast:Ben's", "vehicles:motorbike"]);

    removeTag(doc, readTags(doc)[0]!.id);
    await settle();
    expect(drawn(e)).toEqual(["vehicles:motorbike"]);
  });

  it("leave the text the editor holds unchanged", async () => {
    const doc = new Y.Doc();
    writeScreenplay(doc, { elements: [{ type: "action", text: "A red coat." }] });
    const e = open(doc);
    const before = JSON.stringify(e.getJSON());
    addTag(doc, "wardrobe", { element: 0, from: 2, to: 10 });
    await settle();
    expect(drawn(e)).toEqual(["wardrobe:red coat"]);
    expect(JSON.stringify(e.getJSON())).toBe(before);
  });
});
