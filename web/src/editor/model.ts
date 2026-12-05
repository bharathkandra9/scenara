import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { yXmlFragmentToProsemirror, prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { isElementType, type Element, type Screenplay, type TitleField } from "../engine";
import { screenplaySchema, yFragmentName } from "./schema";

// Converts between the editor's document and the screenplay model the
// engines and the API use (ADR 0002: the projection). model.test.ts pins
// the mapping in both directions.

const titlePageKey = "titlePage";

/** The editor content for a screenplay. An empty one gets one empty action. */
export function screenplayToContent(s: Screenplay): JSONContent {
  const elements = s.elements.length > 0 ? s.elements : [{ type: "action", text: "" } satisfies Element];
  return {
    type: "doc",
    content: elements.map((e) => ({
      type: "element",
      attrs: { type: e.type, sceneNumber: e.sceneNumber || null, dual: e.dual === true },
      content: textToInline(e.text),
    })),
  };
}

function textToInline(text: string): JSONContent[] {
  const content: JSONContent[] = [];
  text.split("\n").forEach((line, i) => {
    if (i > 0) content.push({ type: "lineBreak" });
    if (line !== "") content.push({ type: "text", text: line });
  });
  return content;
}

/** The screenplay elements in an editor document. */
export function docToElements(doc: PMNode): Element[] {
  const elements: Element[] = [];
  doc.forEach((node) => {
    const type = isElementType(node.attrs.type) ? node.attrs.type : "action";
    let text = "";
    node.forEach((inline) => {
      text += inline.type.name === "lineBreak" ? "\n" : (inline.text ?? "");
    });
    const element: Element = { type, text };
    // Only types that may carry these get them, so the result always validates.
    if (type === "scene_heading" && node.attrs.sceneNumber) element.sceneNumber = String(node.attrs.sceneNumber);
    if (type === "character" && node.attrs.dual === true) element.dual = true;
    elements.push(element);
  });
  return elements;
}

/** The title page, kept in the Y.Doc beside the editor's fragment. */
export function readTitlePage(ydoc: Y.Doc): TitleField[] {
  const value = ydoc.getMap<unknown>("meta").get(titlePageKey);
  if (!Array.isArray(value)) return [];
  return value.filter(
    (f): f is TitleField => typeof f === "object" && f !== null && typeof f.key === "string" && typeof f.value === "string",
  );
}

export function writeTitlePage(ydoc: Y.Doc, fields: TitleField[]): void {
  ydoc.getMap<unknown>("meta").set(titlePageKey, fields.map((f) => ({ key: f.key, value: f.value })));
}

/** Derives the screenplay from a Y.Doc without an editor. */
export function ydocToScreenplay(ydoc: Y.Doc): Screenplay {
  const doc = yXmlFragmentToProsemirror(screenplaySchema(), ydoc.getXmlFragment(yFragmentName));
  const titlePage = readTitlePage(ydoc);
  return titlePage.length > 0 ? { titlePage, elements: docToElements(doc) } : { elements: docToElements(doc) };
}

/** Writes a screenplay into an empty Y.Doc, as a Fountain import does. */
export function writeScreenplay(ydoc: Y.Doc, s: Screenplay): void {
  ydoc.transact(() => {
    prosemirrorJSONToYXmlFragment(screenplaySchema(), screenplayToContent(s), ydoc.getXmlFragment(yFragmentName));
    if (s.titlePage && s.titlePage.length > 0) writeTitlePage(ydoc, s.titlePage);
  });
}
