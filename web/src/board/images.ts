import { useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { maxImageBytes, sniffImage } from "../api/imageBytes";
import type { WorkspaceApi } from "../api/workspace";

/** Where a project's images are kept: a workspace and the project's id in it. */
export interface ImagePlace {
  api: WorkspaceApi;
  project: string;
}

/**
 * A project's images, for showing and adding storyboard frames.
 *
 * Images live in the project's workspace (the server, this computer, or
 * this browser). On the desktop, a project synced with an account also has
 * a mirror there: new images go to both, and an image another person added
 * is fetched from the account the first time it is shown, then kept here.
 * Anything missed is copied when the project is next reconciled.
 *
 * Images are cached as object URLs for as long as this lives; dispose()
 * releases them.
 */
export class ProjectImages {
  private readonly urls = new Map<string, Promise<string>>();

  constructor(private readonly home: ImagePlace, private readonly mirror?: ImagePlace) {}

  /** Stores an image and returns its hash. */
  async add(image: Blob): Promise<string> {
    const info = await this.home.api.putImage(this.home.project, image);
    // The account's copy is a convenience: reconciling copies it if this fails.
    if (this.mirror) void this.mirror.api.putImage(this.mirror.project, image).catch(() => undefined);
    if (!this.urls.has(info.hash)) this.urls.set(info.hash, Promise.resolve(URL.createObjectURL(image)));
    return info.hash;
  }

  /** An image's bytes. */
  async blob(hash: string): Promise<Blob> {
    try {
      return await this.home.api.getImage(this.home.project, hash);
    } catch (e) {
      if (!this.mirror || !(e instanceof ApiError && e.code === "not_found")) throw e;
      const image = await this.mirror.api.getImage(this.mirror.project, hash);
      void this.home.api.putImage(this.home.project, image).catch(() => undefined); // keep it here from now on
      return image;
    }
  }

  /** A URL to show an image with. A failed load is not remembered, so it can be tried again. */
  url(hash: string): Promise<string> {
    let url = this.urls.get(hash);
    if (!url) {
      url = this.blob(hash).then((b) => URL.createObjectURL(b));
      this.urls.set(hash, url);
      url.catch(() => this.urls.delete(hash));
    }
    return url;
  }

  dispose(): void {
    for (const url of this.urls.values()) void url.then((u) => URL.revokeObjectURL(u), () => undefined);
    this.urls.clear();
  }
}

export type ImageState = { status: "loading" } | { status: "ready"; url: string } | { status: "missing" } | { status: "failed" };

/** Shows an image: its URL once loaded, or why it can't be shown. */
export function useImage(images: ProjectImages, hash: string): ImageState {
  const [state, setState] = useState<ImageState>({ status: "loading" });
  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    images.url(hash).then(
      (url) => active && setState({ status: "ready", url }),
      (e: unknown) => active && setState({ status: e instanceof ApiError && e.code === "not_found" ? "missing" : "failed" }),
    );
    return () => { active = false; };
  }, [images, hash]);
  return state;
}

/** The longest side a frame's picture is kept at: sharp on a large screen and in print, a few hundred kilobytes. */
export const frameMaxSide = 1920;

/** The size to scale an image to so it fits within max on both sides, never enlarging it. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Thrown when a file can't be used as a frame. */
export class UnusableImage extends Error {}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new UnusableImage("The picture could not be saved."))), type, quality));
}

/**
 * Turns a picture someone chose into one to store: scaled to frameMaxSide,
 * as a JPEG, or as a PNG when it is a PNG already (drawings stay crisp).
 * Any format the browser can show is accepted, and its orientation is applied.
 */
export async function prepareImage(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new UnusableImage("This file isn't a picture that can be shown.");
  }
  try {
    const keepPng = sniffImage(new Uint8Array(await file.slice(0, 8).arrayBuffer())) === "image/png";
    if (keepPng && bitmap.width <= frameMaxSide && bitmap.height <= frameMaxSide && file.size <= maxImageBytes) {
      return new Blob([file], { type: "image/png" });
    }
    const size = fitWithin(bitmap.width, bitmap.height, frameMaxSide);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new UnusableImage("The picture could not be prepared.");
    if (!keepPng) {
      ctx.fillStyle = "#fff"; // JPEG has no transparency
      ctx.fillRect(0, 0, size.width, size.height);
    }
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    let out = keepPng ? await toBlob(canvas, "image/png") : await toBlob(canvas, "image/jpeg", 0.85);
    if (out.size > maxImageBytes) out = await toBlob(canvas, "image/jpeg", 0.75);
    if (out.size > maxImageBytes) throw new UnusableImage("This picture is too detailed to store, even scaled down.");
    return out;
  } finally {
    bitmap.close();
  }
}
