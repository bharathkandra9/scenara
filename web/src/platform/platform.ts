import type { Transport } from "../api/client";

// The differences between the desktop app and the web app live behind
// this interface (ARCHITECTURE.md Section 2.7). Everything else in the
// frontend is shared and must not check which platform it runs on.

export interface OpenedFile {
  name: string;
  text: string;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface Platform {
  readonly kind: "desktop" | "web";
  /** Reaches the backend: the local sidecar on desktop, the hosted service on the web. */
  readonly transport: Transport;
  /**
   * How the app keeps its route in the URL: the path on the web, where the
   * server answers any path with the app, or the hash where it cannot.
   */
  readonly routing: "browser" | "hash";
  /** Asks the user for a text file. Resolves to null if they cancel. */
  openTextFile(filter: FileFilter): Promise<OpenedFile | null>;
  /** Saves text where the user chooses. Resolves to false if they cancel. */
  saveTextFile(suggestedName: string, filter: FileFilter, text: string): Promise<boolean>;
  /**
   * The WebSocket URL for an API path, such as a document's live feed, or
   * null where WebSockets to the backend are not offered.
   */
  liveUrl(path: string): string | null;
  /**
   * The desktop's way to a SCENARA server, through the sidecar
   * (api/desktop-sync.yaml): requests to the sidecar's /sync/v1 endpoints,
   * and the WebSocket URL for a server API path. Desktop only.
   */
  readonly sync?: {
    readonly transport: Transport;
    liveUrl(path: string): string;
  };
  /** Sends the user to the identity provider, coming back to returnTo (a path). Web only. */
  signIn(returnTo: string): void;
  /** Ends the session and shows the sign-in page. Web only. */
  signOut(): Promise<void>;
}
