import { invoke } from "@tauri-apps/api/core";
import type { FileFilter, OpenedFile, Platform } from "./platform";

// The desktop adapter: talks to the Go sidecar the Tauri shell launched,
// with the per-launch token, and uses the shell's native file dialogs.

interface SidecarConnection {
  url: string;
  token: string;
}

export async function createDesktopPlatform(): Promise<Platform> {
  const connection = await invoke<SidecarConnection>("sidecar_connection");
  return {
    kind: "desktop",
    routing: "hash",
    transport: {
      fetch(path, init = {}) {
        const headers = new Headers(init.headers);
        headers.set("Authorization", `Bearer ${connection.token}`);
        return fetch(connection.url + path, { ...init, headers });
      },
    },
    openTextFile(filter: FileFilter) {
      return invoke<OpenedFile | null>("open_text_file", { filterName: filter.name, extensions: filter.extensions });
    },
    saveTextFile(suggestedName: string, filter: FileFilter, text: string) {
      return invoke<boolean>("save_text_file", {
        suggestedName, filterName: filter.name, extensions: filter.extensions, text,
      });
    },
    // The desktop has one user, no accounts and no other writers to hear from.
    liveUrl: () => null,
    signIn() {
      throw new Error("the desktop app has no sign-in");
    },
    signOut() {
      return Promise.reject(new Error("the desktop app has no sign-in"));
    },
  };
}
