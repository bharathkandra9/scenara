import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { paginate, pagePlainText } from "./paginate";
import { loadRules } from "./rules";
import type { Page, Screenplay } from "./types";

// The fixtures the Go engine is tested against (internal/screenplay,
// TestConformanceFixtures). Both engines must produce them exactly.
const dir = fileURLToPath(new URL("../../../spec/conformance/v1", import.meta.url));
const names = readdirSync(dir)
  .filter((f) => f.endsWith(".screenplay.json"))
  .map((f) => f.replace(/\.screenplay\.json$/, ""));

const read = (file: string) => readFileSync(join(dir, file), "utf8");

describe("conformance with the Go engine (spec/conformance/v1)", () => {
  it("has fixtures", () => {
    expect(names.length).toBeGreaterThan(0);
  });

  for (const name of names) {
    it(name, () => {
      const screenplay = JSON.parse(read(`${name}.screenplay.json`)) as Screenplay;
      const want = JSON.parse(read(`${name}.pages.json`)) as Page[];
      const got = paginate(loadRules(1), screenplay.elements);

      expect(got).toEqual(want);

      const text = got.map((p) => `=== page ${p.number} (${p.rows.length} lines) ===\n${pagePlainText(p)}`).join("");
      expect(text).toBe(read(`${name}.pages.golden`));
    });
  }
});

interface CorpusEntry {
  seed: number;
  screenplay: Screenplay;
  pages: Page[];
}

describe("conformance on the generated corpus (spec/conformance/v1/generated.corpus.json)", () => {
  const corpus = JSON.parse(read("generated.corpus.json")) as CorpusEntry[];
  const rules = loadRules(1);

  it("has entries", () => {
    expect(corpus.length).toBeGreaterThan(0);
  });

  for (const entry of corpus) {
    it(`seed ${entry.seed}`, () => {
      expect(paginate(rules, entry.screenplay.elements)).toEqual(entry.pages);
    });
  }
});
