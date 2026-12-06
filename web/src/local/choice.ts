// Remembers that someone chose to work without an account in this browser,
// so the sign-in page does not ask again on every visit.

const key = "scenara.workspace";

export function chosenBrowserWorkspace(): boolean {
  try {
    return localStorage.getItem(key) === "browser";
  } catch {
    return false;
  }
}

export function chooseBrowserWorkspace(chosen: boolean): void {
  try {
    if (chosen) localStorage.setItem(key, "browser");
    else localStorage.removeItem(key);
  } catch {
    // Not remembered: the sign-in page asks again next time.
  }
}
