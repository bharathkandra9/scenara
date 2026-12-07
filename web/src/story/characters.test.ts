import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { writeScreenplay } from "../editor/model";
import { MemoryStore } from "../local/browserStore";
import { BrowserWorkspace } from "../local/browserWorkspace";
import { addCharacter, addedCharacters, characterRole, profileFragment, removeCharacter, storyCharacters } from "./characters";
import { projectScreenplays, scriptCharacters } from "./scripts";

describe("characters added by hand", () => {
  it("are known by their bare name, and keep their profile when removed and added again", () => {
    const doc = new Y.Doc();
    expect(addCharacter(doc, "  Rosa (V.O.) ")).toBe("ROSA");
    expect(addCharacter(doc, "(O.S.)")).toBe("");
    const role = doc.getXmlFragment(profileFragment("ROSA", "role"));
    const p = new Y.XmlElement("paragraph");
    p.insert(0, [new Y.XmlText("The landlord")]);
    role.insert(0, [p]);
    expect(addedCharacters(doc)).toEqual(["ROSA"]);
    removeCharacter(doc, "ROSA");
    expect(addedCharacters(doc)).toEqual([]);
    addCharacter(doc, "rosa");
    expect(characterRole(doc, "ROSA")).toBe("The landlord");
  });

  it("merge with the screenplays' characters, speakers first", () => {
    const script = [
      { name: "MAYA", speeches: 9, scenes: 4, screenplays: ["Draft 1"] },
      { name: "BEN", speeches: 3, scenes: 2, screenplays: ["Draft 1"] },
    ];
    expect(storyCharacters(script, ["ZED", "BEN", "ANA"]).map((c) => [c.name, c.added, c.appearance?.speeches])).toEqual([
      ["MAYA", false, 9], ["BEN", true, 3], ["ANA", true, undefined], ["ZED", true, undefined],
    ]);
  });
});

describe("scriptCharacters", () => {
  it("adds up speeches across a project's screenplays, skipping stories", async () => {
    const ws = new BrowserWorkspace(new MemoryStore(), {} as never);
    const p = await ws.createProject("Night Shift");
    const write = async (title: string, elements: { type: "character" | "dialogue" | "scene_heading"; text: string }[]) => {
      const d = await ws.createDocument(p.id, title);
      const doc = new Y.Doc();
      writeScreenplay(doc, { elements });
      await ws.appendUpdate(d.id, Y.encodeStateAsUpdate(doc));
    };
    await write("Draft 1", [
      { type: "scene_heading", text: "INT. BOOTH - NIGHT" },
      { type: "character", text: "MAYA" }, { type: "dialogue", text: "Late." },
      { type: "character", text: "BEN" }, { type: "dialogue", text: "No." },
    ]);
    await write("Draft 2", [{ type: "character", text: "Maya (V.O.)" }, { type: "dialogue", text: "Run." }]);
    await ws.createDocument(p.id, "Story", "story");

    expect(scriptCharacters(await projectScreenplays(ws, p.id))).toEqual([
      { name: "MAYA", speeches: 2, scenes: 2, screenplays: ["Draft 1", "Draft 2"] },
      { name: "BEN", speeches: 1, scenes: 1, screenplays: ["Draft 1"] },
    ]);
  });
});
