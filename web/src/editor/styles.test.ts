import { describe, expect, it } from "vitest";
import { loadRules } from "../engine";
import { elementCss } from "./styles";

describe("element styles", () => {
  it("are derived from the rules, not restated", () => {
    const rules = loadRules(1);
    const css = elementCss(rules);
    const character = rules.elements.character;
    expect(css).toContain(`[data-type="character"] { margin-left: ${character.indent}ch; width: ${character.width}ch`);
    expect(css).toContain(`[data-type="transition"] { margin-left: ${rules.elements.transition.indent}ch`);
    expect(css).toContain("text-align: right");
  });
});
