import type { Rules } from "./rules";
import type { Element } from "./types";
import { fields, toUpper, trimSpace, width } from "./unicode";

// Port of internal/screenplay/text.go, following spec/README.md.

/** An element's text as printed: trimmed, parentheticals bracketed, capitals as the rules ask. */
export function displayText(rules: Rules, e: Element): string {
  let text = trimSpace(e.text);
  if (e.type === "parenthetical" && text !== "") {
    if (!text.startsWith("(")) text = "(" + text;
    if (!text.endsWith(")")) text += ")";
  }
  if (rules.elements[e.type].uppercase) text = toUpper(text);
  return text;
}

/** Word-wraps text to a width in code points, keeping explicit line breaks. */
export function wrap(text: string, lineWidth: number): string[] {
  return text.split("\n").flatMap((paragraph) => wrapParagraph(paragraph, lineWidth));
}

function wrapParagraph(paragraph: string, lineWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  let length = 0;
  const flush = () => {
    lines.push(current);
    current = "";
    length = 0;
  };
  for (let word of fields(paragraph)) {
    while (width(word) > lineWidth) {
      if (length > 0) flush();
      const chars = [...word];
      current += chars.slice(0, lineWidth).join("");
      flush();
      word = chars.slice(lineWidth).join("");
    }
    const wordLength = width(word);
    if (length > 0 && length + 1 + wordLength > lineWidth) flush();
    if (length > 0) {
      current += " ";
      length++;
    }
    current += word;
    length += wordLength;
  }
  if (length > 0 || lines.length === 0) flush();
  return lines;
}
