import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { elementTypes, loadRules, type ElementType, type Rules } from "../engine";
import { toUpper } from "../engine/unicode";

// Keyboard behaviour from the format spec: Enter and Tab move between
// element types as rules.elements[type].onEnter and .onTab say, and a
// line typed as action that starts with a scene heading prefix becomes a
// scene heading. Mod-1 to Mod-7 set the type directly.

export interface BehaviourOptions {
  rules: Rules;
}

/** The type of the element holding the cursor. */
export function currentType(editor: Editor): ElementType {
  const node = editor.state.selection.$from.node(1);
  return (node?.attrs.type as ElementType | undefined) ?? "action";
}

export function setType(editor: Editor, type: ElementType): boolean {
  return editor.commands.updateAttributes("element", {
    type,
    // Attributes only some types carry are cleared when the type changes.
    ...(type === "scene_heading" ? {} : { sceneNumber: null }),
    ...(type === "character" ? {} : { dual: false }),
  });
}

/** The type Shift-Tab returns to: the one whose Tab leads to this one. */
export function previousOnTab(rules: Rules, type: ElementType): ElementType | undefined {
  return elementTypes.find((t) => rules.elements[t].onTab === type);
}

function enter(editor: Editor, rules: Rules): boolean {
  const { selection } = editor.state;
  const element = selection.$from.node(1);
  const type = currentType(editor);
  // Enter on an empty element that is not action turns it into action,
  // the usual way out of a speech or a heading.
  if (selection.empty && element && element.content.size === 0 && type !== "action") {
    return setType(editor, "action");
  }
  const atEnd = selection.empty && selection.$from.parentOffset === selection.$from.parent.content.size;
  const next = atEnd ? rules.elements[type].onEnter : type;
  return editor
    .chain()
    .splitBlock()
    .updateAttributes("element", { type: next, sceneNumber: null, dual: false })
    .run();
}

export const ScreenplayBehaviour = Extension.create<BehaviourOptions>({
  name: "screenplayBehaviour",

  addOptions() {
    return { rules: loadRules() };
  },

  addKeyboardShortcuts() {
    const rules = this.options.rules;
    const shortcuts: Record<string, () => boolean> = {
      Enter: () => enter(this.editor, rules),
      "Shift-Enter": () => this.editor.commands.insertContent({ type: "lineBreak" }),
      Tab: () => setType(this.editor, rules.elements[currentType(this.editor)].onTab),
      "Shift-Tab": () => {
        const previous = previousOnTab(rules, currentType(this.editor));
        return previous ? setType(this.editor, previous) : true; // keep focus in the editor
      },
    };
    elementTypes.forEach((type, i) => {
      shortcuts[`Mod-${i + 1}`] = () => setType(this.editor, type);
    });
    return shortcuts;
  },

  addProseMirrorPlugins() {
    const prefixes = this.options.rules.editor.sceneHeadingPrefixes.map((p) => toUpper(p));
    return [
      new Plugin({
        key: new PluginKey("sceneHeadingDetection"),
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const $from = state.selection.$from;
          if ($from.depth < 1) return null;
          const element = $from.node(1);
          if (element.attrs.type !== "action") return null;
          const text = toUpper(element.textContent);
          if (!prefixes.some((p) => text.startsWith(p + " "))) return null;
          return state.tr.setNodeMarkup($from.before(1), undefined, { ...element.attrs, type: "scene_heading" });
        },
      }),
    ];
  },
});
