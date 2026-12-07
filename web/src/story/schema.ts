import { Extension, getSchema, Node } from "@tiptap/core";
import Text from "@tiptap/extension-text";
import { XmlFragment, XmlElement, XmlText, type Doc } from "yjs";

// A story document is one Y.Doc holding a Yjs XmlFragment per section: the
// logline, the synopsis, and the sections that follow. Each section is
// plain paragraphs, edited by its own small editor.

/** The story's sections, by the name of their fragment in the Y.Doc. */
export const storyFields = {
  logline: "story.logline",
  synopsis: "story.synopsis",
} as const;

export type StoryField = keyof typeof storyFields;

export const StoryDocument = Node.create({ name: "doc", topNode: true, content: "paragraph+" });

export const StoryParagraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "text*",
  parseHTML: () => [{ tag: "p" }],
  renderHTML: () => ["p", 0],
});

/** Keeps a section to a single paragraph, as a logline is. */
export const SingleParagraph = Extension.create({
  name: "singleParagraph",
  addKeyboardShortcuts: () => ({ Enter: () => true, "Shift-Enter": () => true }),
});

export const storyExtensions = [StoryDocument, StoryParagraph, Text];
export const storySchema = getSchema(storyExtensions);

/** A section's text, paragraphs separated by blank lines. */
export function readStoryField(doc: Doc, field: StoryField): string {
  return readFragment(doc, storyFields[field]);
}

/** The text of any story fragment, paragraphs separated by blank lines. */
export function readFragment(doc: Doc, fragmentName: string): string {
  const paragraphs: string[] = [];
  for (const node of doc.getXmlFragment(fragmentName).toArray()) {
    if (!(node instanceof XmlElement)) continue;
    paragraphs.push(node.toArray().map((t) => (t instanceof XmlText ? t.toString() : "")).join(""));
  }
  return paragraphs.join("\n\n").trim();
}

/** Writes plain text into an empty section, one paragraph per blank-line-separated block. */
export function writeStoryField(doc: Doc, field: StoryField, text: string): void {
  const fragment: XmlFragment = doc.getXmlFragment(storyFields[field]);
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  doc.transact(() => {
    fragment.insert(fragment.length, paragraphs.map((p) => {
      const el = new XmlElement("paragraph");
      el.insert(0, [new XmlText(p)]);
      return el;
    }));
  });
}
