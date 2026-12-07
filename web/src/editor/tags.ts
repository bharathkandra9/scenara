import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { readTags, type TextRange } from "../production/breakdown";

// Shows breakdown tags in the editor. The tags live in the Y.Doc beside the
// screenplay (see production/breakdown.ts), so they are drawn as
// decorations, not stored as marks: the text the editor holds never changes.

const key = new PluginKey<DecorationSet>("breakdownTags");

function decorations(ydoc: Y.Doc, doc: PMNode): DecorationSet {
  const tags = readTags(ydoc);
  if (tags.length === 0) return DecorationSet.empty;
  const starts: { pos: number; size: number }[] = [];
  doc.forEach((node, offset) => starts.push({ pos: offset + 1, size: node.content.size }));
  const found: Decoration[] = [];
  for (const t of tags) {
    const element = starts[t.element];
    // A tag the editor hasn't caught up with yet is drawn on the next pass.
    if (!element || t.to > element.size) continue;
    found.push(Decoration.inline(element.pos + t.from, element.pos + t.to, { class: "bd-tag", "data-tag": t.category }));
  }
  return DecorationSet.create(doc, found);
}

export const BreakdownTags = Extension.create<{ doc: Y.Doc | null }>({
  name: "breakdownTags",
  addOptions: () => ({ doc: null }),
  addProseMirrorPlugins() {
    const ydoc = this.options.doc;
    if (!ydoc) return [];
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => decorations(ydoc, state.doc),
          // Drawn afresh when asked, and when the sync plugin brings content
          // in from the Y.Doc (the first render, or someone else's edit).
          apply: (tr, set, _old, state) =>
            tr.getMeta(key) || (tr.docChanged && tr.getMeta(ySyncPluginKey)) ? decorations(ydoc, state.doc) : set.map(tr.mapping, tr.doc),
        },
        props: { decorations: (state) => key.getState(state) },
        view: (view) => {
          // Redraw once the Y.Doc settles after any change: a tag added or
          // removed, or text edited here or by someone else.
          let pending = false;
          let live = true;
          const redraw = (transaction: Y.Transaction) => {
            // The sync plugin opens a transaction on every editor update, even
            // when nothing changes; redrawing on those would never stop.
            if (pending || transaction.changed.size === 0) return;
            pending = true;
            queueMicrotask(() => {
              pending = false;
              if (live) view.dispatch(view.state.tr.setMeta(key, true).setMeta("addToHistory", false));
            });
          };
          ydoc.on("afterTransaction", redraw);
          return {
            destroy: () => {
              live = false;
              ydoc.off("afterTransaction", redraw);
            },
          };
        },
      }),
    ];
  },
});

/** The selection as an element and offsets inside it, or null when it spans elements. */
export function selectionRange(state: EditorState): TextRange | null {
  const { $from, $to } = state.selection;
  if ($from.depth !== 1 || $to.depth !== 1 || $from.index(0) !== $to.index(0)) return null;
  return { element: $from.index(0), from: $from.parentOffset, to: $to.parentOffset };
}
