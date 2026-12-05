import type { FileFilter, OpenedFile, Platform } from "./platform";

// The web adapter: same-origin requests to the hosted service, signed in
// with its session cookie, and the browser's file input and downloads.

/** Where the hosted service starts and ends a sign-in (outside the API). */
const loginPath = "/auth/login";
const logoutPath = "/auth/logout";

export function createWebPlatform(apiBase: string): Platform {
  const signIn = () => {
    const returnTo = location.pathname + location.search;
    location.assign(`${loginPath}?returnTo=${encodeURIComponent(returnTo)}`);
  };
  return {
    kind: "web",
    routing: "browser",
    transport: {
      async fetch(path, init = {}) {
        const response = await fetch(apiBase + path, { ...init, credentials: "same-origin" });
        // The session ended (expired, or signed out elsewhere): sign in again.
        // /me answers without a session, so this never loops.
        if (response.status === 401) signIn();
        return response;
      },
    },
    liveUrl(path: string) {
      const url = new URL(apiBase + path, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return url.href;
    },
    signIn,
    async signOut() {
      await fetch(logoutPath, { method: "POST", credentials: "same-origin" });
      location.assign("/");
    },
    openTextFile(filter: FileFilter) {
      return new Promise<OpenedFile | null>((resolve, reject) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = filter.extensions.map((e) => `.${e}`).join(",");
        input.addEventListener("change", () => {
          const file = input.files?.[0];
          if (!file) return resolve(null);
          file.text().then((text) => resolve({ name: file.name, text }), reject);
        });
        input.addEventListener("cancel", () => resolve(null));
        input.click();
      });
    },
    async saveTextFile(suggestedName: string, _filter: FileFilter, text: string) {
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = suggestedName;
        link.click();
      } finally {
        // Give the browser time to start the download before revoking.
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
      return true;
    },
  };
}
