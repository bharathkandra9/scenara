import type { ElementType } from "../engine";

/** The names people see for each screenplay element type. */
export const elementLabels: Record<ElementType, string> = {
  scene_heading: "Scene heading",
  action: "Action",
  character: "Character",
  parenthetical: "Parenthetical",
  dialogue: "Dialogue",
  transition: "Transition",
  shot: "Shot",
};
