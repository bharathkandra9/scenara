// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { loadRules } from "../engine";
import { ScreenplayBehaviour, currentType, previousOnTab } from "./behaviour";
import { docToElements, screenplayToContent } from "./model";
import { schemaExtensions } from "./schema";

const rules = loadRules(1);
let editor: Editor | undefined;

afterEach(() => editor?.destroy());

function open(elements: Parameters<typeof screenplayToContent>[0]["elements"]) {
  editor = new Editor({
    extensions: [...schemaExtensions, ScreenplayBehaviour.configure({ rules })],
    content: screenplayToContent({ elements }),
  });
  return editor;
}

function press(e: Editor, key: string, shift = false) {
  e.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey: shift, bubbles: true }));
}

describe("screenplay keyboard behaviour", () => {
  it("Enter at the end starts the element the rules name", () => {
    const e = open([{ type: "character", text: "MAYA" }]);
    e.commands.focus("end");
    press(e, "Enter");
    expect(currentType(e)).toBe(rules.elements.character.onEnter);
    expect(docToElements(e.state.doc).map((x) => x.type)).toEqual(["character", rules.elements.character.onEnter]);
  });

  it("Enter in the middle splits and keeps the type", () => {
    const e = open([{ type: "action", text: "Dust falls." }]);
    e.commands.setTextSelection(5);
    press(e, "Enter");
    expect(docToElements(e.state.doc)).toEqual([
      { type: "action", text: "Dust" },
      { type: "action", text: " falls." },
    ]);
  });

  it("Enter on an empty dialogue returns to action", () => {
    const e = open([{ type: "dialogue", text: "" }]);
    e.commands.focus("end");
    press(e, "Enter");
    expect(docToElements(e.state.doc)).toEqual([{ type: "action", text: "" }]);
  });

  it("Tab and Shift-Tab follow onTab", () => {
    const e = open([{ type: "action", text: "x" }]);
    e.commands.focus("end");
    press(e, "Tab");
    expect(currentType(e)).toBe(rules.elements.action.onTab);
    press(e, "Tab", true);
    expect(currentType(e)).toBe(previousOnTab(rules, rules.elements.action.onTab));
  });

  it("does not split a scene number onto the next element", () => {
    const e = open([{ type: "scene_heading", text: "INT. BOOTH", sceneNumber: "4" }]);
    e.commands.focus("end");
    press(e, "Enter");
    expect(docToElements(e.state.doc)[1]).toEqual({ type: rules.elements.scene_heading.onEnter, text: "" });
  });

  it("turns action typed with a scene heading prefix into a scene heading", () => {
    const e = open([{ type: "action", text: "" }]);
    e.commands.focus("end");
    e.commands.insertContent("int. booth - night");
    expect(docToElements(e.state.doc)).toEqual([{ type: "scene_heading", text: "int. booth - night" }]);
  });

  it("leaves action that merely starts with the letters alone", () => {
    const e = open([{ type: "action", text: "" }]);
    e.commands.focus("end");
    e.commands.insertContent("Interior decorators arrive.");
    expect(currentType(e)).toBe("action");
  });
});
