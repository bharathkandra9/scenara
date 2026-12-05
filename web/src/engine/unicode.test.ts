import { describe, expect, it } from "vitest";
import { fields, toUpper, trimSpace, width } from "./unicode";

// Cases where JavaScript's built-ins differ from the Go functions these mirror.
describe("Go-compatible string helpers", () => {
  it("trims what Go's TrimSpace trims", () => {
    expect(trimSpace("\u0085 a 　")).toBe("a"); // NEL is space in Go, not in JS trim()
    expect(trimSpace("﻿a﻿")).toBe("﻿a﻿"); // BOM is not space in Go
  });

  it("splits fields on Go's white space", () => {
    expect(fields(" a b c\u0085d ")).toEqual(["a", "b", "c", "d"]);
    expect(fields("a﻿b")).toEqual(["a﻿b"]);
  });

  it("upper-cases one code point at a time", () => {
    expect(toUpper("straße café")).toBe("STRAßE CAFÉ"); // JS would give STRASSE
  });

  it("counts code points", () => {
    expect(width("日本😀")).toBe(3);
  });
});
