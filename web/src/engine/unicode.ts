// String helpers that behave exactly like the Go functions the domain
// engine uses, so both engines lay text out identically. JavaScript's own
// trim(), split(/\s+/) and toUpperCase() differ from Go at the edges.

/** Go's unicode.IsSpace: Latin-1 spaces, NEL, and categories Zs, Zl, Zp. */
export function isSpace(char: string): boolean {
  const c = char.codePointAt(0) ?? 0;
  if (c <= 0xff) {
    return c === 0x09 || c === 0x0a || c === 0x0b || c === 0x0c || c === 0x0d ||
      c === 0x20 || c === 0x85 || c === 0xa0;
  }
  return c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 ||
    c === 0x202f || c === 0x205f || c === 0x3000;
}

/** Go's strings.TrimSpace. */
export function trimSpace(s: string): string {
  const chars = [...s];
  let start = 0;
  let end = chars.length;
  while (start < end && isSpace(chars[start]!)) start++;
  while (end > start && isSpace(chars[end - 1]!)) end--;
  return chars.slice(start, end).join("");
}

/** Go's strings.Fields: the words between runs of white space. */
export function fields(s: string): string[] {
  const words: string[] = [];
  let word = "";
  for (const char of s) {
    if (isSpace(char)) {
      if (word !== "") words.push(word);
      word = "";
    } else {
      word += char;
    }
  }
  if (word !== "") words.push(word);
  return words;
}

/**
 * Go's strings.ToUpper: one code point at a time, never changing the
 * length. Where JavaScript's full case mapping would produce several
 * characters (ß to SS), the character is kept, as Go keeps it.
 */
export function toUpper(s: string): string {
  let out = "";
  for (const char of s) {
    const upper = char.toUpperCase();
    out += [...upper].length === 1 ? upper : char;
  }
  return out;
}

/** Width in Unicode code points (ADR 0001, decision 4). */
export function width(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}
