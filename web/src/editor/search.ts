import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

// Find and replace in the editor. Matching follows the Go engine
// (internal/screenplay/search.go): the text is literal, never a pattern;
// case is ignored unless asked; whole words use ASCII word boundaries.

export interface SearchQuery {
  text: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

/** A match, as document positions. */
export interface SearchMatch {
  from: number;
  to: number;
}

/** Where the search stands: how many matches, and which one is current (-1 for none). */
export interface SearchStatus {
  count: number;
  current: number;
}

export function searchPattern(query: SearchQuery): RegExp | null {
  if (query.text === "") return null;
  let source = query.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (query.wholeWord) source = `\\b${source}\\b`;
  return new RegExp(source, query.caseSensitive ? "g" : "gi");
}

/**
 * Every match in document order. Each element is searched on its own, with
 * its line breaks as "\n", so a match never spans two elements. Every
 * character and every line break is one position, so an offset in the
 * element's text maps straight onto the document.
 */
export function findMatches(doc: PMNode, query: SearchQuery): SearchMatch[] {
  const pattern = searchPattern(query);
  if (!pattern) return [];
  const matches: SearchMatch[] = [];
  doc.forEach((element, offset) => {
    let text = "";
    element.forEach((child) => {
      text += child.isText ? child.text! : "\n";
    });
    const start = offset + 1; // inside the element
    for (const m of text.matchAll(pattern)) {
      if (m[0].length === 0) continue;
      matches.push({ from: start + m.index, to: start + m.index + m[0].length });
    }
  });
  return matches;
}

interface SearchState {
  query: SearchQuery;
  matches: SearchMatch[];
  current: number;
}

type SearchMeta =
  | { set: SearchQuery }
  | { current: number }
  /** After a replacement: the current match becomes the first at or after this position. */
  | { after: number };

export const searchKey = new PluginKey<SearchState>("search");

const empty: SearchState = { query: { text: "" }, matches: [], current: -1 };

function firstFrom(matches: SearchMatch[], pos: number): number {
  if (matches.length === 0) return -1;
  const i = matches.findIndex((m) => m.from >= pos);
  return i < 0 ? 0 : i;
}

export function searchStatus(state: EditorState): SearchStatus {
  const s = searchKey.getState(state) ?? empty;
  return { count: s.matches.length, current: s.current };
}

/** Highlights matches and keeps them up to date as the document changes, from any writer. */
export const Search = Extension.create({
  name: "search",
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchKey,
        state: {
          init: () => empty,
          apply(tr: Transaction, prev: SearchState, _old, state): SearchState {
            const meta = tr.getMeta(searchKey) as SearchMeta | undefined;
            if (meta && "set" in meta) {
              const matches = findMatches(state.doc, meta.set);
              return { query: meta.set, matches, current: firstFrom(matches, state.selection.from) };
            }
            if (meta && "current" in meta) return { ...prev, current: meta.current };
            if (!tr.docChanged && !(meta && "after" in meta)) return prev;
            if (prev.query.text === "") return prev;
            const matches = findMatches(state.doc, prev.query);
            if (meta && "after" in meta) return { ...prev, matches, current: firstFrom(matches, meta.after) };
            // Someone typed: keep the current match where it was, if it still is one.
            const kept = prev.matches[prev.current];
            const at = kept ? tr.mapping.map(kept.from) : 0;
            return { ...prev, matches, current: firstFrom(matches, at) };
          },
        },
        props: {
          decorations(state) {
            const s = searchKey.getState(state);
            if (!s || s.matches.length === 0) return DecorationSet.empty;
            return DecorationSet.create(state.doc, s.matches.map((m, i) =>
              Decoration.inline(m.from, m.to, { class: i === s.current ? "search-match current" : "search-match" })));
          },
        },
      }),
    ];
  },
});

/** Selects the match and scrolls to it. */
function reveal(tr: Transaction, match: SearchMatch | undefined): Transaction {
  if (!match) return tr;
  return tr.setSelection(TextSelection.create(tr.doc, match.from, match.to)).scrollIntoView();
}

/** The transactions that drive a search; the editor dispatches them. */
export const searchCommands = {
  set(state: EditorState, query: SearchQuery): Transaction {
    const tr = state.tr.setMeta(searchKey, { set: query } satisfies SearchMeta).setMeta("addToHistory", false);
    const matches = findMatches(state.doc, query);
    return reveal(tr, matches[firstFrom(matches, state.selection.from)]);
  },

  /** Moves to the next match, or the previous one with step -1, wrapping round. */
  move(state: EditorState, step: 1 | -1): Transaction | null {
    const s = searchKey.getState(state) ?? empty;
    if (s.matches.length === 0) return null;
    const current = (Math.max(s.current, step === 1 ? -1 : 0) + step + s.matches.length) % s.matches.length;
    return reveal(state.tr.setMeta(searchKey, { current } satisfies SearchMeta), s.matches[current]);
  },

  /** Replaces the current match and moves on to the next one. */
  replace(state: EditorState, replacement: string): Transaction | null {
    const s = searchKey.getState(state) ?? empty;
    const match = s.matches[s.current];
    if (!match) return null;
    const tr = replacement === "" ? state.tr.delete(match.from, match.to) : state.tr.insertText(replacement, match.from, match.to);
    // Carry on after the new text, so a replacement that still matches,
    // such as "cat" with "cats", is not found again.
    tr.setMeta(searchKey, { after: match.from + replacement.length } satisfies SearchMeta);
    const next = findMatches(tr.doc, s.query);
    return reveal(tr, next[firstFrom(next, match.from + replacement.length)]);
  },

  /** Replaces every match in one change, which one undo reverts. */
  replaceAll(state: EditorState, replacement: string): { tr: Transaction; count: number } | null {
    const s = searchKey.getState(state) ?? empty;
    if (s.matches.length === 0) return null;
    const tr = state.tr;
    // From the end, so earlier positions stay valid.
    for (const m of [...s.matches].reverse()) {
      if (replacement === "") tr.delete(m.from, m.to);
      else tr.insertText(replacement, m.from, m.to);
    }
    return { tr, count: s.matches.length };
  },

  clear(state: EditorState): Transaction {
    return state.tr.setMeta(searchKey, { set: { text: "" } } satisfies SearchMeta).setMeta("addToHistory", false);
  },
};
