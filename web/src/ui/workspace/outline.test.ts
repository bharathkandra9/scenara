import { describe, expect, it } from "vitest";
import { characterList, characterName, runtimeLabel, sceneOutline, wordCount } from "./outline";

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

describe("characterName", () => {
  it("drops extensions and spacing and upper-cases, like the Go engine", () => {
    expect(characterName("Maya (V.O.)")).toBe("MAYA");
    expect(characterName("  ben   (cont'd) ")).toBe("BEN");
    expect(characterName("DR.  ROSE (O.S.) (CONT'D)")).toBe("DR. ROSE");
    expect(characterName("(V.O.)")).toBe("");
  });
});

describe("characterList", () => {
  it("counts speeches and scenes, most speeches first, then by name", () => {
    const list = characterList([
      { type: "character", text: "ANA" }, // before any heading
      { type: "dialogue", text: "Hi." },
      { type: "scene_heading", text: "INT. BOOTH - NIGHT" },
      { type: "character", text: "Maya" },
      { type: "dialogue", text: "Late." },
      { type: "character", text: "BEN" },
      { type: "dialogue", text: "No." },
      { type: "character", text: "MAYA (CONT'D)" },
      { type: "dialogue", text: "Very." },
      { type: "scene_heading", text: "EXT. STREET - NIGHT" },
      { type: "character", text: "MAYA (V.O.)" },
      { type: "dialogue", text: "Run." },
      { type: "character", text: "(O.S.)" },
      { type: "action", text: "MAYA runs." },
    ]);
    expect(list).toEqual([
      { name: "MAYA", speeches: 3, scenes: 2, cues: [3, 7, 10] },
      { name: "ANA", speeches: 1, scenes: 1, cues: [0] },
      { name: "BEN", speeches: 1, scenes: 1, cues: [5] },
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
