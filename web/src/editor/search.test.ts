// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import type { Element } from "../engine";
import { docToElements, screenplayToContent } from "./model";
import { schemaExtensions } from "./schema";
import { Search, findMatches, searchCommands, searchStatus, type SearchQuery } from "./search";

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

function open(elements: Element[]) {
  editor = new Editor({ extensions: [...schemaExtensions, Search], content: screenplayToContent({ elements }) });
  return editor;
}

const texts = (e: Editor) => docToElements(e.state.doc).map((el) => el.text);
const found = (e: Editor, q: SearchQuery) => findMatches(e.state.doc, q).map((m) => e.state.doc.textBetween(m.from, m.to));

describe("findMatches", () => {
  const script: Element[] = [
    { type: "scene_heading", text: "INT. CINEMA - NIGHT" },
    { type: "action", text: "Maya threads the reel. The cinema is empty." },
    { type: "character", text: "MAYA" },
    { type: "dialogue", text: "Cinemas don't close.\nPeople stop coming." },
  ];

  it("ignores case unless asked", () => {
    const e = open(script);
    expect(found(e, { text: "cinema" })).toEqual(["CINEMA", "cinema", "Cinema"]);
    expect(found(e, { text: "cinema", caseSensitive: true })).toEqual(["cinema"]);
  });

  it("matches whole words when asked", () => {
    const e = open(script);
    expect(found(e, { text: "cinema", wholeWord: true })).toEqual(["CINEMA", "cinema"]);
  });

  it("treats the text literally, not as a pattern", () => {
    const e = open([{ type: "action", text: "A (beat). Then a.b and a*b." }]);
    expect(found(e, { text: "(beat)." })).toEqual(["(beat)."]);
    expect(found(e, { text: "a.b" })).toEqual(["a.b"]);
    expect(found(e, { text: "a*b" })).toEqual(["a*b"]);
  });

  it("finds text after a line break at the right position", () => {
    const e = open(script);
    expect(found(e, { text: "people" })).toEqual(["People"]);
  });

  it("finds nothing for empty text", () => {
    expect(findMatches(open(script).state.doc, { text: "" })).toEqual([]);
  });
});

describe("find and replace in the editor", () => {
  const run = (e: Editor, tr: ReturnType<typeof searchCommands.set> | null) => tr && e.view.dispatch(tr);

  it("highlights matches, moves between them and wraps round", () => {
    const e = open([{ type: "action", text: "one two one two one" }]);
    run(e, searchCommands.set(e.state, { text: "one" }));
    expect(searchStatus(e.state)).toEqual({ count: 3, current: 0 });
    expect(e.view.dom.querySelectorAll(".search-match")).toHaveLength(3);
    expect(e.view.dom.querySelectorAll(".search-match.current")).toHaveLength(1);
    run(e, searchCommands.move(e.state, 1));
    run(e, searchCommands.move(e.state, 1));
    expect(searchStatus(e.state).current).toBe(2);
    run(e, searchCommands.move(e.state, 1));
    expect(searchStatus(e.state).current).toBe(0);
    run(e, searchCommands.move(e.state, -1));
    expect(searchStatus(e.state).current).toBe(2);
    // The current match is selected.
    const { from, to } = e.state.selection;
    expect(e.state.doc.textBetween(from, to)).toBe("one");
  });

  it("replaces the current match and moves on, even when the new text still matches", () => {
    const e = open([{ type: "action", text: "cat and cat" }]);
    run(e, searchCommands.set(e.state, { text: "cat" }));
    run(e, searchCommands.replace(e.state, "cats"));
    expect(texts(e)).toEqual(["cats and cat"]);
    expect(searchStatus(e.state)).toEqual({ count: 2, current: 1 });
    run(e, searchCommands.replace(e.state, "cats"));
    expect(texts(e)).toEqual(["cats and cats"]);
  });

  it("replaces every match at once, across elements", () => {
    const e = open([
      { type: "character", text: "MAYA" },
      { type: "action", text: "Maya smiles. maya waves." },
    ]);
    run(e, searchCommands.set(e.state, { text: "maya" }));
    const all = searchCommands.replaceAll(e.state, "Ana")!;
    e.view.dispatch(all.tr);
    expect(all.count).toBe(3);
    expect(texts(e)).toEqual(["Ana", "Ana smiles. Ana waves."]);
    expect(searchStatus(e.state).count).toBe(0);
  });

  it("deletes matches when the replacement is empty", () => {
    const e = open([{ type: "action", text: "Very very good." }]);
    run(e, searchCommands.set(e.state, { text: "very ", caseSensitive: true }));
    e.view.dispatch(searchCommands.replaceAll(e.state, "")!.tr);
    expect(texts(e)).toEqual(["Very good."]);
  });

  it("keeps the matches up to date as the text changes", () => {
    const e = open([{ type: "action", text: "reel" }]);
    run(e, searchCommands.set(e.state, { text: "reel" }));
    e.commands.insertContentAt(e.state.doc.content.size - 1, " and another reel");
    expect(searchStatus(e.state).count).toBe(2);
    run(e, searchCommands.clear(e.state));
    expect(searchStatus(e.state).count).toBe(0);
    expect(e.view.dom.querySelectorAll(".search-match")).toHaveLength(0);
  });
});
