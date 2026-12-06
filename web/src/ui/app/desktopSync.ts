import { useCallback, useEffect, useMemo, useState } from "react";
import type { Platform } from "../../platform";
import { DesktopSyncClient, type SyncAccount, type SyncLinks } from "../../sync/desktopSync";

/** The desktop's sync with a SCENARA server, as the UI sees it. */
export interface DesktopSync {
  client: DesktopSyncClient;
  /** Undefined until first loaded. */
  account: SyncAccount | undefined;
  links: SyncLinks;
  signedIn: boolean;
  /** Reloads the account and links, after signing in or out or linking. */
  refresh: () => Promise<void>;
  liveUrl: (path: string) => string;
}

const noLinks: SyncLinks = { projects: {}, documents: {} };
/** How often to check on a sign-in under way in the browser. */
const signInPollMs = 1_500;

export function useDesktopSync(platform: Platform): DesktopSync | undefined {
  const sync = platform.sync;
  const client = useMemo(() => (sync ? new DesktopSyncClient(sync.transport) : undefined), [sync]);
  const [account, setAccount] = useState<SyncAccount>();
  const [links, setLinks] = useState<SyncLinks>(noLinks);

  const refresh = useCallback(async () => {
    if (!client) return;
    const [a, l] = await Promise.all([client.account(), client.links()]);
    setAccount(a);
    setLinks(l);
  }, [client]);

  useEffect(() => {
    // Sync is optional: if the sidecar cannot say, the app works unsynced.
    refresh().catch(() => setAccount({ account: null, defaultServer: "", signIn: { status: "" } }));
  }, [refresh]);

  const waiting = account?.signIn.status === "waiting";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refresh().catch(() => {}), signInPollMs);
    return () => clearInterval(timer);
  }, [waiting, refresh]);

  return useMemo(
    () =>
      client && sync
        ? { client, account, links, signedIn: !!account?.account?.signedIn, refresh, liveUrl: (path: string) => sync.liveUrl(path) }
        : undefined,
    [client, sync, account, links, refresh],
  );
}
