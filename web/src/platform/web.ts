import type { FileFilter, OpenedFile, Platform } from "./platform";

// The web adapter: same-origin requests to the hosted service, and the
// browser's file input and downloads for files.

export function createWebPlatform(apiBase: string): Platform {
  return {
    kind: "web",
    transport: {
      fetch(path, init = {}) {
        return fetch(apiBase + path, { ...init, credentials: "same-origin" });
      },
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
