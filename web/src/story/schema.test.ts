// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readStoryField, SingleParagraph, storyExtensions, storyFields, writeStoryField } from "./schema";

const editorFor = (doc: Y.Doc, field: keyof typeof storyFields, single = false) =>
  new Editor({ extensions: [...storyExtensions, Collaboration.configure({ document: doc, field: storyFields[field] }), ...(single ? [SingleParagraph] : [])] });

describe("story sections", () => {
  it("keeps each section in its own fragment of one Y.Doc", () => {
    const doc = new Y.Doc();
    writeStoryField(doc, "logline", "A projectionist must save the last reel.");
    writeStoryField(doc, "synopsis", "Act one.\n\nAct two.");
    expect(readStoryField(doc, "logline")).toBe("A projectionist must save the last reel.");
    expect(readStoryField(doc, "synopsis")).toBe("Act one.\n\nAct two.");
  });

  it("shows written text in the editor, and edits reach the Y.Doc and a second copy", () => {
    const doc = new Y.Doc();
    writeStoryField(doc, "synopsis", "Act one.");
    const editor = editorFor(doc, "synopsis");
    expect(editor.getText()).toBe("Act one.");
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent(" Rain.");
    expect(readStoryField(doc, "synopsis")).toBe("Act one. Rain.");
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    expect(readStoryField(copy, "synopsis")).toBe("Act one. Rain.");
    expect(readStoryField(copy, "logline")).toBe("");
    editor.destroy();
  });

  it("keeps the logline to one paragraph", () => {
    const doc = new Y.Doc();
    const editor = editorFor(doc, "logline", true);
    editor.commands.insertContent("One line");
    editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(editor.state.doc.childCount).toBe(1);
    editor.destroy();
  });
});
