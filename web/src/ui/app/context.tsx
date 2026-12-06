import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Me, Project } from "../../api/client";
import type { WorkspaceApi } from "../../api/workspace";
import type { Platform } from "../../platform";
import { useAsync, type AsyncState } from "../useAsync";
import { useDesktopSync, type DesktopSync } from "./desktopSync";

/**
 * Where the work lives (ADR 0006): in the account on the hosted service,
 * in this browser before signing in, or on this computer, optionally
 * synced with an account.
 */
export type WorkspaceMode = "account" | "browser" | "desktop";

export interface AppContextValue {
  api: WorkspaceApi;
  platform: Platform;
  me: Me;
  mode: WorkspaceMode;
  /** Whether this server has accounts and sharing (the hosted service, signed in). */
  accounts: boolean;
  /** The desktop's sync with a server. Desktop only. */
  desktop: DesktopSync | undefined;
  /** Every project the user can see, shared by the sidebar and the projects page. */
  projects: AsyncState<Project[]>;
  /** Reloads the project list after a change. */
  refreshProjects: () => void;
  /** Opens the keyboard shortcuts sheet. */
  showShortcuts: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export interface AppProviderProps {
  api: WorkspaceApi;
  platform: Platform;
  me: Me;
  mode: WorkspaceMode;
  showShortcuts: () => void;
  children: ReactNode;
}

export function AppProvider({ api, platform, me, mode, showShortcuts, children }: AppProviderProps) {
  const [projects, reload] = useAsync(() => api.listProjects(), [api]);
  const refreshProjects = useCallback(() => reload(), [reload]);
  const desktop = useDesktopSync(platform);
  const value = useMemo<AppContextValue>(
    () => ({ api, platform, me, mode, accounts: me.accounts && !!me.user, desktop, projects, refreshProjects, showShortcuts }),
    [api, platform, me, mode, desktop, projects, refreshProjects, showShortcuts],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp needs an AppProvider");
  return value;
}

/** Runs an action, tracking whether it is in flight. */
export function useBusy(): [boolean, <T>(action: () => Promise<T>) => Promise<T>] {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(action: () => Promise<T>) => {
    setBusy(true);
    try {
      return await action();
    } finally {
      setBusy(false);
    }
  }, []);
  return [busy, run];
}
