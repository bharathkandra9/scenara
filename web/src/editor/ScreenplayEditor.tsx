import Collaboration from "@tiptap/extension-collaboration";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useEffect, useImperativeHandle, useMemo, type CSSProperties, type MouseEvent, type Ref } from "react";
import type * as Y from "yjs";
import type { Element, ElementType, Rules } from "../engine";
export { elementLabels } from "./labels";
import { currentType, dualState, ScreenplayBehaviour, setType, toggleDual, type DualState } from "./behaviour";
import { docToElements } from "./model";
import { schemaExtensions, yFragmentName } from "./schema";
import { Search, searchCommands, searchStatus, type SearchQuery, type SearchStatus } from "./search";
import type { TextRange } from "../production/breakdown";
import { BreakdownTags, selectionRange } from "./tags";
import { elementCss } from "./styles";

/** What the surrounding workspace can ask of the editor. */
export interface EditorHandle {
  /** Changes the type of the element holding the cursor. */
  setType(type: ElementType): void;
  /** Turns dual dialogue on or off for the speech holding the cursor. */
  toggleDual(): void;
  /** Scrolls to an element (by its position in the document) and, when editable, puts the cursor there. */
  revealElement(index: number): void;
  focus(): void;
  /** Highlights every match of query; empty text clears the search. */
  find(query: SearchQuery): void;
  /** Moves to the next match, or the previous one with step -1. */
  findNext(step: 1 | -1): void;
  /** Replaces the current match and moves to the next. */
  replace(replacement: string): void;
  /** Replaces every match, as one change, and returns how many there were. */
  replaceAll(replacement: string): number;
  /** The selected text, to search for, if it is on one line. */
  selectedText(): string;
}

/** Where the selection is, for tagging: null when it spans elements. */
export type EditorSelection = TextRange | null;

export interface ScreenplayEditorProps {
  doc: Y.Doc;
  rules: Rules;
  /** False for people who may read the document but not change it. */
  editable: boolean;
  /** Called after each change, local or remote, with the document's elements. */
  onChange: (elements: Element[]) => void;
  /** Called when the element type at the cursor changes. */
  onTypeChange?: (type: ElementType) => void;
  /** Called when the cursor moves in or out of a speech, or its dual dialogue changes. */
  onDualChange?: (state: DualState) => void;
  /** Called when the number of matches or the current match changes. */
  onSearchChange?: (status: SearchStatus) => void;
  /** Called when the selection moves, with where it is. */
  onSelectionChange?: (selection: EditorSelection) => void;
  ref?: Ref<EditorHandle>;
}

export function ScreenplayEditor({ doc, rules, editable, onChange, onTypeChange, onDualChange, onSearchChange, onSelectionChange, ref }: ScreenplayEditorProps) {
  const editor = useEditor(
    {
      extensions: [
        ...schemaExtensions,
        Collaboration.configure({ document: doc, field: yFragmentName }),
        ScreenplayBehaviour.configure({ rules }),
        Search,
        BreakdownTags.configure({ doc }),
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

  const dual = useEditorState({
    editor,
    selector: ({ editor }) => (editor ? dualState(editor) : { inSpeech: false, on: false, available: false }),
    equalityFn: (a, b) => a?.inSpeech === b?.inSpeech && a?.on === b?.on && a?.available === b?.available,
  });
  useEffect(() => {
    if (dual) onDualChange?.(dual);
  }, [dual, onDualChange]);

  const search = useEditorState({
    editor,
    selector: ({ editor }) => (editor ? searchStatus(editor.state) : { count: 0, current: -1 }),
    equalityFn: (a, b) => a?.count === b?.count && a?.current === b?.current,
  });
  useEffect(() => {
    if (search) onSearchChange?.(search);
  }, [search, onSearchChange]);

  const selection = useEditorState({
    editor,
    selector: ({ editor }) => (editor ? selectionRange(editor.state) : null),
    equalityFn: (a, b) => a === b || (a !== null && b !== null && a.element === b.element && a.from === b.from && a.to === b.to),
  });
  useEffect(() => {
    if (selection !== undefined) onSelectionChange?.(selection);
  }, [selection, onSelectionChange]);

  useImperativeHandle(ref, () => ({
    setType(next) {
      if (editor && setType(editor, next)) editor.commands.focus();
    },
    toggleDual() {
      if (editor && toggleDual(editor)) editor.commands.focus();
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
    find(query) {
      if (editor) editor.view.dispatch(query.text === "" ? searchCommands.clear(editor.state) : searchCommands.set(editor.state, query));
    },
    findNext(step) {
      const tr = editor && searchCommands.move(editor.state, step);
      if (tr) editor.view.dispatch(tr);
    },
    replace(replacement) {
      const tr = editor?.isEditable ? searchCommands.replace(editor.state, replacement) : null;
      if (tr) editor!.view.dispatch(tr);
    },
    replaceAll(replacement) {
      const all = editor?.isEditable ? searchCommands.replaceAll(editor.state, replacement) : null;
      if (!all) return 0;
      editor!.view.dispatch(all.tr);
      return all.count;
    },
    selectedText() {
      if (!editor) return "";
      const { from, to, empty } = editor.state.selection;
      const text = empty ? "" : editor.state.doc.textBetween(from, to, "\n");
      return text.includes("\n") ? "" : text;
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
