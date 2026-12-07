import Collaboration from "@tiptap/extension-collaboration";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useId } from "react";
import type { Doc } from "yjs";
import { wordCount } from "../ui/workspace/outline";
import { SingleParagraph, storyExtensions } from "./schema";

export interface StoryFieldEditorProps {
  doc: Doc;
  /** The Yjs fragment the section is kept in. */
  fragment: string;
  label: string;
  /** What belongs in the section, under its label. */
  hint: string;
  editable: boolean;
  /** Keeps the section to one paragraph. */
  single?: boolean;
  /** A word count past which the count is shown as a gentle warning. */
  wordLimit?: number;
}

/** One section of a story document, edited in place and synced through the shared Y.Doc. */
export function StoryFieldEditor({ doc, fragment, label, hint, editable, single = false, wordLimit }: StoryFieldEditorProps) {
  const id = useId();
  const editor = useEditor(
    {
      extensions: [
        ...storyExtensions,
        Collaboration.configure({ document: doc, field: fragment }),
        ...(single ? [SingleParagraph] : []),
      ],
      immediatelyRender: false,
      editable,
      editorProps: {
        attributes: {
          class: "story-text", spellcheck: "true", "aria-labelledby": `${id}-label`, "aria-describedby": `${id}-hint`,
          "aria-multiline": single ? "false" : "true", role: "textbox",
        },
      },
    },
    [doc, fragment, editable, single],
  );
  const words = useEditorState({
    editor,
    selector: ({ editor }) => (editor ? wordCount([{ type: "action", text: editor.getText({ blockSeparator: "\n" }) }]) : 0),
  }) ?? 0;
  const over = wordLimit !== undefined && words > wordLimit;

  return (
    <section className="story-section">
      <div className="story-section-head">
        <h2 id={`${id}-label`}>{label}</h2>
        <span className="story-count" data-over={over || undefined}>
          {words === 1 ? "1 word" : `${words} words`}{over ? ` · usually under ${wordLimit}` : ""}
        </span>
      </div>
      <p className="story-hint" id={`${id}-hint`}>{hint}</p>
      <EditorContent editor={editor} className="story-field" data-single={single || undefined} />
    </section>
  );
}
