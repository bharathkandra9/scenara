import Collaboration from "@tiptap/extension-collaboration";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useEffect, useImperativeHandle, useMemo, type CSSProperties, type MouseEvent, type Ref } from "react";
import type * as Y from "yjs";
import type { Element, ElementType, Rules } from "../engine";
export { elementLabels } from "./labels";
import { currentType, ScreenplayBehaviour, setType } from "./behaviour";
import { docToElements } from "./model";
import { schemaExtensions, yFragmentName } from "./schema";
import { elementCss } from "./styles";

/** What the surrounding workspace can ask of the editor. */
export interface EditorHandle {
  /** Changes the type of the element holding the cursor. */
  setType(type: ElementType): void;
  /** Scrolls to an element (by its position in the document) and, when editable, puts the cursor there. */
  revealElement(index: number): void;
  focus(): void;
}

export interface ScreenplayEditorProps {
  doc: Y.Doc;
  rules: Rules;
  /** False for people who may read the document but not change it. */
  editable: boolean;
  /** Called after each change, local or remote, with the document's elements. */
  onChange: (elements: Element[]) => void;
  /** Called when the element type at the cursor changes. */
  onTypeChange?: (type: ElementType) => void;
  ref?: Ref<EditorHandle>;
}

export function ScreenplayEditor({ doc, rules, editable, onChange, onTypeChange, ref }: ScreenplayEditorProps) {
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
      editorProps: { attributes: { class: "sp-editor", spellcheck: "true", "aria-label": "Screenplay", "aria-multiline": "true" } },
      onUpdate: ({ editor }) => onChange(docToElements(editor.state.doc)),
    },
    [doc, rules, editable],
  );

  const type = useEditorState({ editor, selector: ({ editor }) => (editor ? currentType(editor) : "action") }) ?? "action";
  const css = useMemo(() => elementCss(rules), [rules]);

  useEffect(() => onTypeChange?.(type), [type, onTypeChange]);

  useImperativeHandle(ref, () => ({
    setType(next) {
      if (editor && setType(editor, next)) editor.commands.focus();
    },
    revealElement(index) {
      if (!editor) return;
      let pos = -1;
      editor.state.doc.forEach((_node, offset, i) => {
        if (i === index) pos = offset;
      });
      if (pos < 0) return;
      const dom = editor.view.nodeDOM(pos);
      if (dom instanceof HTMLElement) {
        dom.scrollIntoView({ block: "center", behavior: "smooth" });
        dom.classList.remove("flash");
        void dom.offsetWidth; // restart the highlight animation
        dom.classList.add("flash");
      }
      if (editor.isEditable) editor.chain().setTextSelection(pos + 1).focus(undefined, { scrollIntoView: false }).run();
    },
    focus() {
      editor?.commands.focus();
    },
  }), [editor]);

  // Report the initial content once the editor exists. Doing this in
  // onCreate would update the parent while React is still rendering.
  useEffect(() => {
    if (!editor) return;
    onChange(docToElements(editor.state.doc));
    if (editor.isEditable) editor.commands.focus("start");
    // onChange is the parent's callback; reporting once per editor is enough.
  }, [editor]);

  // A click on the paper's margins, or below the last line, puts the cursor
  // on the nearest line, as on a printed page, instead of doing nothing.
  const onPaperMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (!editor?.isEditable || event.button !== 0) return;
    const content = editor.view.dom;
    if (content.contains(event.target as Node)) return;
    event.preventDefault();
    const box = content.getBoundingClientRect();
    const hit = editor.view.posAtCoords({
      left: Math.min(Math.max(event.clientX, box.left + 1), box.right - 1),
      top: Math.min(Math.max(event.clientY, box.top + 1), box.bottom - 1),
    });
    if (hit) editor.chain().setTextSelection(hit.pos).focus().run();
    else editor.commands.focus("end");
  };

  return (
    <div className="paper" data-editable={editable || undefined} style={{ "--text-width": `${rules.page.width}ch` } as CSSProperties} onMouseDown={onPaperMouseDown}>
      <style>{css}</style>
      <EditorContent editor={editor} />
    </div>
  );
}
