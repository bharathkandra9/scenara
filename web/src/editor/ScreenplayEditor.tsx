import Collaboration from "@tiptap/extension-collaboration";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useEffect, useMemo } from "react";
import type * as Y from "yjs";
import { elementTypes, type Element, type ElementType, type Rules } from "../engine";
import { currentType, ScreenplayBehaviour, setType } from "./behaviour";
import { docToElements } from "./model";
import { schemaExtensions, yFragmentName } from "./schema";
import { elementCss } from "./styles";

export const elementLabels: Record<ElementType, string> = {
  scene_heading: "Scene heading",
  action: "Action",
  character: "Character",
  parenthetical: "Parenthetical",
  dialogue: "Dialogue",
  transition: "Transition",
  shot: "Shot",
};

export interface ScreenplayEditorProps {
  doc: Y.Doc;
  rules: Rules;
  /** False for people who may read the document but not change it. */
  editable: boolean;
  /** Called after each change, local or remote, with the document's elements. */
  onChange: (elements: Element[]) => void;
}

export function ScreenplayEditor({ doc, rules, editable, onChange }: ScreenplayEditorProps) {
  const editor = useEditor(
    {
      extensions: [
        ...schemaExtensions,
        Collaboration.configure({ document: doc, field: yFragmentName }),
        ScreenplayBehaviour.configure({ rules }),
      ],
      // Create the editor after render: binding to the Y.Doc fires an update
      // straight away, which must not reach the parent mid-render.
      immediatelyRender: false,
      editable,
      editorProps: { attributes: { class: "sp-editor", spellcheck: "true", "aria-label": "Screenplay" } },
      onUpdate: ({ editor }) => onChange(docToElements(editor.state.doc)),
    },
    [doc, rules, editable],
  );

  const type = useEditorState({ editor, selector: ({ editor }) => (editor ? currentType(editor) : "action") }) ?? "action";
  const css = useMemo(() => elementCss(rules), [rules]);

  // Report the initial content once the editor exists. Doing this in
  // onCreate would update the parent while React is still rendering.
  useEffect(() => {
    if (!editor) return;
    onChange(docToElements(editor.state.doc));
    if (editor.isEditable) editor.commands.focus("start");
    // onChange is the parent's callback; reporting once per editor is enough.
  }, [editor]);

  return (
    <div className="editor-area">
      <style>{css}</style>
      {editable && <div className="editor-toolbar">
        <label>
          Element{" "}
          <select
            value={type}
            onChange={(e) => editor && setType(editor, e.target.value as ElementType) && editor.commands.focus()}
          >
            {elementTypes.map((t, i) => (
              <option key={t} value={t}>
                {elementLabels[t]} (⌘{i + 1})
              </option>
            ))}
          </select>
        </label>
        <span className="muted hint">Enter: next element · Tab: change type · Shift-Enter: line break</span>
      </div>}
      <div className="paper" style={{ width: `calc(${rules.page.width}ch + 3in)` }}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
