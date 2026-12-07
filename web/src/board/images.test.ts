import { describe, expect, it, vi } from "vitest";
import { MemoryStore } from "../local/browserStore";
import { BrowserWorkspace } from "../local/browserWorkspace";
import { fitWithin, ProjectImages } from "./images";

const png = (body: string) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), body], { type: "image/png" });

describe("frame images", () => {
  it("scales to fit, never up", () => {
    expect(fitWithin(4000, 3000, 1920)).toEqual({ width: 1920, height: 1440 });
    expect(fitWithin(1000, 4000, 1920)).toEqual({ width: 480, height: 1920 });
    expect(fitWithin(800, 600, 1920)).toEqual({ width: 800, height: 600 });
  });

  it("fetches an image from the account the first time, then keeps it here", async () => {
    const here = new BrowserWorkspace(new MemoryStore(), {} as never);
    const account = new BrowserWorkspace(new MemoryStore(), {} as never);
    const local = await here.createProject("Night Reel");
    const remote = await account.createProject("Night Reel");
    const hash = (await account.putImage(remote.id, png("drawn by someone else"))).hash;

    const images = new ProjectImages({ api: here, project: local.id }, { api: account, project: remote.id });
    const blob = await images.blob(hash);
    expect(await blob.text()).toContain("drawn by someone else");
    // The copy is made in the background (it hashes the picture first).
    await vi.waitFor(async () => expect((await here.listImages(local.id)).map((i) => i.hash)).toEqual([hash]));

    // New images go to both.
    const added = await images.add(png("drawn here"));
    await vi.waitFor(async () => expect((await account.listImages(remote.id)).map((i) => i.hash)).toContain(added));
  });

  it("says an image is missing when neither copy has it", async () => {
    const here = new BrowserWorkspace(new MemoryStore(), {} as never);
    const p = await here.createProject("Night Reel");
    const images = new ProjectImages({ api: here, project: p.id });
    await expect(images.blob("0".repeat(64))).rejects.toMatchObject({ code: "not_found" });
  });
});
