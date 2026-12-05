import { describe, expect, it } from "vitest";
import { runtimeLabel, sceneOutline, wordCount } from "./outline";

describe("sceneOutline", () => {
  it("lists scene headings with their written or sequential numbers", () => {
    const scenes = sceneOutline([
      { type: "scene_heading", text: "INT. BOOTH - NIGHT" },
      { type: "action", text: "Dust." },
      { type: "scene_heading", text: "  EXT.   STREET  ", sceneNumber: "5A" },
      { type: "scene_heading", text: "" },
    ]);
    expect(scenes).toEqual([
      { index: 0, heading: "INT. BOOTH - NIGHT", number: "1" },
      { index: 2, heading: "EXT. STREET", number: "5A" },
      { index: 3, heading: "Untitled scene", number: "3" },
    ]);
  });
});

describe("wordCount", () => {
  it("counts words across elements, keeping contractions whole", () => {
    expect(wordCount([{ type: "action", text: "Ana doesn't stop — she runs." }, { type: "character", text: "BEN (V.O.)" }])).toBe(7);
  });
});

describe("runtimeLabel", () => {
  it("estimates a minute a page", () => {
    expect(runtimeLabel(0)).toBe("about 1 min");
    expect(runtimeLabel(42)).toBe("about 42 min");
    expect(runtimeLabel(120)).toBe("about 2 h");
    expect(runtimeLabel(95)).toBe("about 1 h 35 min");
  });
});
