import { useCallback, useEffect, useState } from "react";

export type ThemePreference = "light" | "dark" | "system";

const storageKey = "scenara.theme";
const darkQuery = "(prefers-color-scheme: dark)";

export function storedTheme(): ThemePreference {
  try {
    const value = localStorage.getItem(storageKey);
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch {
    // Storage can be unavailable (private modes, sandboxed webviews).
  }
  return "system";
}

/** Sets data-theme on <html>. Called before the first render too, so the page does not flash. */
export function applyTheme(preference: ThemePreference): void {
  const dark = preference === "dark" || (preference === "system" && matchMedia(darkQuery).matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** The theme preference, remembered on this device and following the system when set to "system". */
export function useTheme(): [ThemePreference, (preference: ThemePreference) => void] {
  const [preference, setPreference] = useState(storedTheme);

  useEffect(() => {
    applyTheme(preference);
    if (preference !== "system") return;
    const query = matchMedia(darkQuery);
    const follow = () => applyTheme("system");
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, [preference]);

  const update = useCallback((next: ThemePreference) => {
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // Not remembered, but still applied for this session.
    }
    setPreference(next);
  }, []);

  return [preference, update];
}
