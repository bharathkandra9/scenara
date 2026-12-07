import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { writeScreenplay } from "../editor/model";
import { MemoryStore } from "../local/browserStore";
import { BrowserWorkspace } from "../local/browserWorkspace";
import { addedProfiles, addProfile, locationName, profileEntries, profileFragment, profileSummary, removeProfile } from "./profiles";
import { projectScreenplays, scriptCharacters, scriptLocations } from "./scripts";

describe("profiles added by hand", () => {
  it("are known by their bare name, and keep their profile when removed and added again", () => {
    const doc = new Y.Doc();
    expect(addProfile(doc, "character", "  Rosa (V.O.) ")).toBe("ROSA");
    expect(addProfile(doc, "character", "(O.S.)")).toBe("");
    expect(addProfile(doc, "location", "  the  old mill ")).toBe("THE OLD MILL");
    const role = doc.getXmlFragment(profileFragment("character", "ROSA", "role"));
    const p = new Y.XmlElement("paragraph");
    p.insert(0, [new Y.XmlText("The landlord")]);
    role.insert(0, [p]);
    expect(addedProfiles(doc, "character")).toEqual(["ROSA"]);
    expect(addedProfiles(doc, "location")).toEqual(["THE OLD MILL"]);
    removeProfile(doc, "character", "ROSA");
    expect(addedProfiles(doc, "character")).toEqual([]);
    addProfile(doc, "character", "rosa");
    expect(profileSummary(doc, "character", "ROSA")).toBe("The landlord");
  });

  it("keep the fragment names character profiles already use", () => {
    expect(profileFragment("character", "MAYA", "role")).toBe("story.character.MAYA.role");
  });

  it("merge with the screenplays' entries, those in the script first", () => {
    const script = [
      { name: "MAYA", speeches: 9, scenes: 4, screenplays: ["Draft 1"] },
      { name: "BEN", speeches: 3, scenes: 2, screenplays: ["Draft 1"] },
    ];
    expect(profileEntries(script, ["ZED", "BEN", "ANA"]).map((c) => [c.name, c.added, c.appearance?.speeches])).toEqual([
      ["MAYA", false, 9], ["BEN", true, 3], ["ANA", true, undefined], ["ZED", true, undefined],
    ]);
  });
});

describe("locationName", () => {
  it("gives the same location as the Go engine's statistics", () => {
    // Answers from screenplay.location in internal/screenplay/stats.go.
    const fromGo: Record<string, string> = {"":"","  INT  MY   HOUSE  -  LATER ":"MY   HOUSE","EST. CITY SKYLINE":"CITY SKYLINE","FLASHBACK":"FLASHBACK","I/E VAN - DAY":"VAN","INT. BAR – CONTINUOUS":"BAR","INT. KITCHEN - NIGHT":"KITCHEN","INT. LAB-DAY":"LAB-DAY","INT. ROOM - NIGHT - 1987":"ROOM","INT./EXT. CAR - MOVING":"CAR","INTERIOR DESIGN STUDIO":"INTERIOR DESIGN STUDIO","ext. street — dawn":"STREET"};
    for (const [heading, want] of Object.entries(fromGo)) expect([heading, locationName(heading)]).toEqual([heading, want]);
  });
});

describe("reading a project's screenplays", () => {
  it("adds up characters and locations across screenplays, skipping stories", async () => {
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
      { type: "scene_heading", text: "EXT. STREET - NIGHT" },
      { type: "scene_heading", text: "INT. BOOTH - LATER" },
    ]);
    await write("Draft 2", [
      { type: "scene_heading", text: "int. booth - day" },
      { type: "character", text: "Maya (V.O.)" }, { type: "dialogue", text: "Run." },
    ]);
    await ws.createDocument(p.id, "Story", "story");

    const screenplays = await projectScreenplays(ws, p.id);
    expect(scriptCharacters(screenplays)).toEqual([
      { name: "MAYA", speeches: 2, scenes: 2, screenplays: ["Draft 1", "Draft 2"] },
      { name: "BEN", speeches: 1, scenes: 1, screenplays: ["Draft 1"] },
    ]);
    expect(scriptLocations(screenplays)).toEqual([
      { name: "BOOTH", scenes: 3, screenplays: ["Draft 1", "Draft 2"] },
      { name: "STREET", scenes: 1, screenplays: ["Draft 1"] },
    ]);
  });
});
