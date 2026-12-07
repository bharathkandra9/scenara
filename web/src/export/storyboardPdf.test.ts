import { describe, expect, it } from "vitest";
import { ascii85 } from "./pdf";
import { storyboardPdf, type StoryboardScene } from "./storyboardPdf";

const jpeg = { width: 160, height: 90, jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]) };

function scene(n: number, frames: number): StoryboardScene {
  const number = String(n);
  return {
    number,
    heading: `INT. BOOTH ${number} - NIGHT`,
    shots: [{ number: `${number}A`, framing: "CU · Push in", description: "Maya threads the reel", frames: Array.from({ length: frames }, (_, i) => ({ image: i === 1 ? undefined : jpeg, caption: i === 2 ? "Her hands (shaking)" : "" })) }],
  };
}

describe("storyboard PDF", () => {
  it("encodes ASCII85 as the PDF reference does", () => {
    expect(ascii85(new TextEncoder().encode("Man "))).toBe("9jqo^~>");
    expect(ascii85(new Uint8Array([0, 0, 0, 0, 1]))).toBe("z!<~>");
    expect(ascii85(new Uint8Array([]))).toBe("~>");
  });

  it("lays frames out scene by scene, embedding each picture", () => {
    const pdf = storyboardPdf("Night Shift", [scene(1, 3), scene(2, 0), scene(3, 7)]);
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toMatch(/\/MediaBox \[0 0 792 612\]/);
    // Every frame shows the same picture, so it is stored once; the
    // second frame of each scene has none.
    expect(pdf.match(/\/Subtype \/Image/g)).toHaveLength(1);
    expect(pdf.match(/\/Im1 Do/g)).toHaveLength(8);
    expect(pdf).toContain("(1   INT. BOOTH 1 - NIGHT)");
    expect(pdf).not.toContain("INT. BOOTH 2"); // no frames, left out
    expect(pdf).toContain("(Picture unavailable)");
    expect(pdf).toContain("(Her hands \\(shaking\\))");
    expect(pdf).toContain("(1A \\(1/3\\))");
    // The description shows once, under the shot's first frame.
    expect(pdf.match(/\(Maya threads the reel\)/g)).toHaveLength(2);
    expect(Number(pdf.match(/\/Count (\d+)/)![1])).toBeGreaterThan(1);
    expect([...pdf].every((c) => c.charCodeAt(0) < 128)).toBe(true);
  });

  it("is a valid empty document when there is nothing to show", () => {
    expect(storyboardPdf("Night Shift", [])).toMatch(/\/Count 1/);
  });
});
