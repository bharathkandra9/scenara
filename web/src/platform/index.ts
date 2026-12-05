import { isTauri } from "@tauri-apps/api/core";
import type { Platform } from "./platform";

export type { Platform, OpenedFile, FileFilter } from "./platform";

/**
 * Picks the adapter for where the app is running. The desktop adapter is
 * loaded only inside Tauri, so the web bundle does not carry it.
 */
export async function detectPlatform(): Promise<Platform> {
  if (isTauri()) {
    const { createDesktopPlatform } = await import("./desktop");
    return createDesktopPlatform();
  }
  const { createWebPlatform } = await import("./web");
  return createWebPlatform(import.meta.env.VITE_API_BASE ?? "");
}
