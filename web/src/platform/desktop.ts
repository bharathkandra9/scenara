import { invoke } from "@tauri-apps/api/core";
import type { Transport } from "../api/client";
import type { FileFilter, OpenedFile, Platform } from "./platform";

// The desktop adapter: talks to the Go sidecar the Tauri shell launched,
// with the per-launch token, and uses the shell's native file dialogs.

interface SidecarConnection {
  url: string;
  token: string;
}

export async function createDesktopPlatform(): Promise<Platform> {
  const connection = await invoke<SidecarConnection>("sidecar_connection");
  const transport: Transport = {
    fetch(path, init = {}) {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${connection.token}`);
      return fetch(connection.url + path, { ...init, headers });
    },
  };
  return {
    kind: "desktop",
    routing: "hash",
    transport,
    sync: {
      transport,
      // A browser WebSocket cannot send headers, so the sidecar token goes
      // in the query; the sidecar removes it before forwarding.
      liveUrl(path: string) {
        const url = new URL(`/sync/v1/remote${path}`, connection.url);
        url.protocol = "ws:";
        url.searchParams.set("access_token", connection.token);
        return url.href;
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
    // The sidecar has one user and no other writers to hear from; synced
    // documents hear from the server through sync.liveUrl.
    liveUrl: () => null,
    // Signing in to sync goes through the sidecar (sync), not these.
    signIn() {
      throw new Error("the desktop signs in to sync through the sidecar");
    },
    signOut() {
      return Promise.reject(new Error("the desktop signs in to sync through the sidecar"));
    },
  };
}
