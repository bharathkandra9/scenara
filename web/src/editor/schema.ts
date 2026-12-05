import { getSchema, mergeAttributes, Node } from "@tiptap/core";
import Text from "@tiptap/extension-text";
import type { Schema } from "@tiptap/pm/model";
import { isElementType, type ElementType } from "../engine";

// The editor's document model (ADR 0002, decision 1): a document is a list
// of element blocks, and each block's screenplay type is an attribute, so
// changing an element's type never restructures the Yjs document.

/** The Yjs XmlFragment the editor binds to, inside each document's Y.Doc. */
export const yFragmentName = "screenplay";

export const ScreenplayDocument = Node.create({
  name: "doc",
  topNode: true,
  content: "element+",
});

export const ScreenplayElement = Node.create({
  name: "element",
  group: "block",
  content: "inline*",
  defining: true,

  addAttributes() {
    return {
      type: {
        default: "action" satisfies ElementType,
        parseHTML: (el) => {
          const type = el.getAttribute("data-type");
          return isElementType(type) ? type : "action";
        },
        renderHTML: (attrs) => ({ "data-type": attrs.type }),
      },
      sceneNumber: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-scene-number"),
        renderHTML: (attrs) => (attrs.sceneNumber ? { "data-scene-number": attrs.sceneNumber } : {}),
      },
      dual: {
        default: false,
        parseHTML: (el) => el.hasAttribute("data-dual"),
        renderHTML: (attrs) => (attrs.dual ? { "data-dual": "" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "p[data-type]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["p", mergeAttributes({ class: "sp-element" }, HTMLAttributes), 0];
  },
});

/** A line break inside one element, such as a two-line action paragraph. */
export const LineBreak = Node.create({
  name: "lineBreak",
  group: "inline",
  inline: true,
  selectable: false,
  parseHTML() {
    return [{ tag: "br" }];
  },
  renderHTML() {
    return ["br"];
  },
  renderText() {
    return "\n";
  },
});

/** The extensions that define the schema, shared by the editor and headless code. */
export const schemaExtensions = [ScreenplayDocument, ScreenplayElement, Text, LineBreak];

let cachedSchema: Schema | undefined;

export function screenplaySchema(): Schema {
  cachedSchema ??= getSchema(schemaExtensions);
  return cachedSchema;
}
