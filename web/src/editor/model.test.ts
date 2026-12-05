import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { Screenplay } from "../engine";
import { ydocToScreenplay, writeScreenplay } from "./model";

const dir = fileURLToPath(new URL("../../../spec/conformance/v1", import.meta.url));
const fixtures = readdirSync(dir).filter((f) => f.endsWith(".screenplay.json"));

/** Writes into one Y.Doc, ships it as an update into another, and reads it back. */
function roundTrip(s: Screenplay): Screenplay {
  const source = new Y.Doc();
  writeScreenplay(source, s);
  const target = new Y.Doc();
  Y.applyUpdate(target, Y.encodeStateAsUpdate(source));
  return ydocToScreenplay(target);
}

describe("screenplay ⇄ Yjs document mapping (ADR 0002)", () => {
  for (const file of fixtures) {
    it(`round-trips ${file}`, () => {
      const s = JSON.parse(readFileSync(join(dir, file), "utf8")) as Screenplay;
      expect(roundTrip(s)).toEqual(s);
    });
  }

  it("keeps line breaks, scene numbers, dual cues and the title page", () => {
    const s: Screenplay = {
      titlePage: [{ key: "Title", value: "The Last Reel" }],
      elements: [
        { type: "scene_heading", text: "INT. BOOTH - NIGHT", sceneNumber: "12A" },
        { type: "action", text: "Two lines\nof action." },
        { type: "character", text: "MAYA" },
        { type: "dialogue", text: "Hi." },
        { type: "character", text: "BEN", dual: true },
        { type: "dialogue", text: "" },
      ],
    };
    expect(roundTrip(s)).toEqual(s);
  });

  it("gives an empty screenplay one empty action", () => {
    expect(roundTrip({ elements: [] })).toEqual({ elements: [{ type: "action", text: "" }] });
  });
});
