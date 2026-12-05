import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { ApiClient, Me, Project } from "../../api/client";
import type { Platform } from "../../platform";
import { useAsync, type AsyncState } from "../useAsync";

export interface AppContextValue {
  api: ApiClient;
  platform: Platform;
  me: Me;
  /** Whether this server has accounts and sharing (the hosted service). */
  accounts: boolean;
  /** Every project the user can see, shared by the sidebar and the projects page. */
  projects: AsyncState<Project[]>;
  /** Reloads the project list after a change. */
  refreshProjects: () => void;
  /** Opens the keyboard shortcuts sheet. */
  showShortcuts: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export interface AppProviderProps {
  api: ApiClient;
  platform: Platform;
  me: Me;
  showShortcuts: () => void;
  children: ReactNode;
}

export function AppProvider({ api, platform, me, showShortcuts, children }: AppProviderProps) {
  const [projects, reload] = useAsync(() => api.listProjects(), [api]);
  const refreshProjects = useCallback(() => reload(), [reload]);
  const value = useMemo<AppContextValue>(
    () => ({ api, platform, me, accounts: me.accounts && !!me.user, projects, refreshProjects, showShortcuts }),
    [api, platform, me, projects, refreshProjects, showShortcuts],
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
