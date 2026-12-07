// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { loadRules } from "../engine";
import { ScreenplayBehaviour, currentType, dualState, previousOnTab, toggleDual } from "./behaviour";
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

describe("dual dialogue", () => {
  const exchange = () => open([
    { type: "character", text: "MAYA" },
    { type: "dialogue", text: "Late." },
    { type: "character", text: "BEN" },
    { type: "parenthetical", text: "(smiling)" },
    { type: "dialogue", text: "On time." },
    { type: "action", text: "They sit." },
  ]);
  /** Puts the cursor inside the element at index. */
  const cursorIn = (e: Editor, index: number) => {
    let pos = 1;
    for (let i = 0; i < index; i++) pos += e.state.doc.child(i).nodeSize;
    e.commands.setTextSelection(pos);
  };
  const duals = (e: Editor) => docToElements(e.state.doc).filter((el) => el.dual).map((el) => el.text);

  it("pairs the second speech with the one above, from anywhere in it", () => {
    for (const index of [2, 3, 4]) {
      const e = exchange();
      cursorIn(e, index);
      expect(dualState(e)).toEqual({ inSpeech: true, on: false, available: true });
      expect(toggleDual(e)).toBe(true);
      expect(duals(e)).toEqual(["BEN"]);
      expect(dualState(e).on).toBe(true);
      e.destroy();
    }
  });

  it("turns off again", () => {
    const e = exchange();
    cursorIn(e, 4);
    toggleDual(e);
    toggleDual(e);
    expect(duals(e)).toEqual([]);
  });

  it("is not offered without a speech straight above", () => {
    const e = exchange();
    cursorIn(e, 1); // MAYA's speech is the first
    expect(dualState(e)).toEqual({ inSpeech: true, on: false, available: false });
    expect(toggleDual(e)).toBe(false);
    cursorIn(e, 5); // action
    expect(dualState(e).inSpeech).toBe(false);
    expect(toggleDual(e)).toBe(false);
    expect(duals(e)).toEqual([]);
  });

  it("does not pair with a speech that is already paired", () => {
    const e = open([
      { type: "character", text: "MAYA" },
      { type: "dialogue", text: "Late." },
      { type: "character", text: "BEN", dual: true },
      { type: "dialogue", text: "On time." },
      { type: "character", text: "ANA" },
      { type: "dialogue", text: "Shh." },
    ]);
    cursorIn(e, 5);
    expect(dualState(e).available).toBe(false);
  });

  it("answers Mod-D (Ctrl here: the test environment is not a Mac)", () => {
    const e = exchange();
    cursorIn(e, 4);
    e.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }));
    expect(duals(e)).toEqual(["BEN"]);
  });
});
