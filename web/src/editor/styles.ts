import { elementTypes, type Rules } from "../engine";

// The editor's element styles, generated from the format rules so the
// screen matches the page: a 12-point monospace face is 10 characters per
// inch, so a rule's character columns become `ch` units, and blank lines
// become multiples of the 1em line height.

export function elementCss(rules: Rules, scope = ".sp-editor"): string {
  return elementTypes
    .map((type) => {
      const r = rules.elements[type];
      const declarations = [
        `margin-left: ${r.indent}ch`,
        `width: ${r.width}ch`,
        `margin-top: ${r.spaceBefore}em`,
        `text-align: ${r.align}`,
        `text-transform: ${r.uppercase ? "uppercase" : "none"}`,
      ];
      return `${scope} .sp-element[data-type="${type}"] { ${declarations.join("; ")}; }`;
    })
    .join("\n");
}

/** The width of the text area, in characters. */
export function pageWidthCh(rules: Rules): number {
  return rules.page.width;
}
