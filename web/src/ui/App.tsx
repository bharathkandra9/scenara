import { RefreshCw, WifiOff } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { createBrowserRouter, createHashRouter, RouterProvider } from "react-router";
import type { ApiClient, Me } from "../api/client";
import type { WorkspaceApi } from "../api/workspace";
import type { BrowserWorkspace } from "../local/browserWorkspace";
import { chooseBrowserWorkspace, chosenBrowserWorkspace } from "../local/choice";
import type { Platform } from "../platform";
import { AppProvider, type WorkspaceMode } from "./app/context";
import { useHotkey } from "./app/hotkeys";
import { Shell } from "./app/Shell";
import { useTheme } from "./app/theme";
import { Button, Spinner } from "./components/Button";
import { ShortcutsDialog } from "./dialogs/ShortcutsDialog";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ProjectPage } from "./pages/ProjectPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { MoveToAccountPage } from "./pages/MoveToAccountPage";
import { RouteError } from "./pages/RouteError";
import { returnTo, signInPath } from "./pages/signIn";
import { SignInPage } from "./pages/SignInPage";
import { errorMessage, useAsync } from "./useAsync";

export interface AppProps {
  api: ApiClient;
  platform: Platform;
}

const routes = [
  {
    element: <Shell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <ProjectsPage /> },
      { path: "projects/:projectId", element: <ProjectPage /> },
      {
        path: "projects/:projectId/documents/:documentId",
        // The editor and its libraries load when a screenplay is first opened.
        lazy: async () => ({ Component: (await import("./pages/DocumentPage")).DocumentPage }),
        hydrateFallbackElement: <div className="boot"><Spinner size={22} label="Opening screenplay" /></div>,
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export function App({ api, platform }: AppProps) {
  useTheme(); // applies the saved theme, following the system if asked
  const [me, retry] = useAsync(() => api.me(), [api]);
  const [browserChosen, setBrowserChosen] = useState(chosenBrowserWorkspace);

  if (me.status === "loading") {
    return <div className="boot"><Spinner size={22} label="Starting SCENARA" /></div>;
  }
  if (me.status === "failed") {
    return (
      <main className="center-state" style={{ height: "100%" }}>
        <div>
          <span className="empty-icon"><WifiOff size={22} aria-hidden /></span>
          <h1 style={{ fontSize: "var(--text-xl)" }}>Can’t reach SCENARA</h1>
          <p>{platform.kind === "desktop" ? "The app’s local service did not respond." : "Check your connection, then try again."}</p>
          <p className="subtle" style={{ fontSize: "var(--text-sm)" }}>{errorMessage(me.error)}</p>
          <Button icon={RefreshCw} onClick={retry}>Try again</Button>
        </div>
      </main>
    );
  }
  if (platform.kind === "desktop") return <Workspace api={api} platform={platform} me={me.value} mode="desktop" />;

  if (me.value.accounts && !me.value.user) {
    if (browserChosen) return <BrowserApp server={api} platform={platform} me={me.value} />;
    return (
      <SignInPage platform={platform} info={me.value.signIn}
        onStartWithoutAccount={() => {
          chooseBrowserWorkspace(true);
          setBrowserChosen(true);
        }} />
    );
  }
  if (location.pathname === signInPath) {
    // Already signed in (another tab, or the back button): carry on.
    location.replace(returnTo(location));
    return <div className="boot"><Spinner size={22} label="Signing in" /></div>;
  }
  return <AccountApp api={api} platform={platform} me={me.value} />;
}

interface WorkspaceProps {
  api: WorkspaceApi;
  platform: Platform;
  me: Me;
  mode: WorkspaceMode;
}

/** The app itself, over whichever workspace. */
function Workspace({ api, platform, me, mode }: WorkspaceProps) {
  const [shortcuts, setShortcuts] = useState(false);
  const showShortcuts = useMemo(() => () => setShortcuts(true), []);
  useHotkey("?", showShortcuts);
  const router = useMemo(
    // The desktop serves files from the app bundle, where only the hash can carry the route.
    () => (platform.routing === "hash" ? createHashRouter(routes) : createBrowserRouter(routes)),
    [platform],
  );
  return (
    <AppProvider api={api} platform={platform} me={me} mode={mode} showShortcuts={showShortcuts}>
      <RouterProvider router={router} />
      <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
    </AppProvider>
  );
}

/** Opens this browser's workspace. Null where the browser cannot store it. */
async function openBrowserWorkspace(server: ApiClient): Promise<BrowserWorkspace | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    // Loaded only when needed: most visits are signed in with nothing in the browser.
    const [{ IndexedDbStore }, { BrowserWorkspace }] = await Promise.all([import("../local/browserStore"), import("../local/browserWorkspace")]);
    return new BrowserWorkspace(await IndexedDbStore.open(), server);
  } catch {
    return null;
  }
}

/** Working without an account: the workspace is this browser's storage. */
function BrowserApp({ server, platform, me }: { server: ApiClient; platform: Platform; me: Me }) {
  const [browser] = useAsync(() => openBrowserWorkspace(server), [server]);
  const browserMe = useMemo<Me>(() => ({ ...me, user: null, accounts: false, live: false }), [me]);
  if (browser.status === "loading") return <div className="boot"><Spinner size={22} label="Starting SCENARA" /></div>;
  if (browser.status === "failed" || browser.value === null) {
    return (
      <main className="center-state" style={{ height: "100%" }}>
        <div>
          <h1 style={{ fontSize: "var(--text-xl)" }}>This browser can’t keep your work</h1>
          <p>It does not allow sites to store data, as in some private windows. Sign in to keep your work in an account.</p>
          <Button variant="primary" onClick={() => { chooseBrowserWorkspace(false); location.reload(); }}>Sign in instead</Button>
        </div>
      </main>
    );
  }
  return <Workspace api={browser.value} platform={platform} me={browserMe} mode="browser" />;
}

/**
 * Signed in. If this browser holds work made before signing in, it is moved
 * into the account first.
 */
function AccountApp({ api, platform, me }: { api: ApiClient; platform: Platform; me: Me }) {
  const [pending, recheck] = useAsync(async () => {
    const browser = await openBrowserWorkspace(api);
    return browser && !(await browser.isEmpty()) ? browser : null;
  }, [api]);
  const [skipped, setSkipped] = useState(false);
  const done = useCallback(() => {
    chooseBrowserWorkspace(false);
    setSkipped(true);
    recheck();
  }, [recheck]);

  if (pending.status === "loading") return <div className="boot"><Spinner size={22} label="Starting SCENARA" /></div>;
  if (pending.status === "ready" && pending.value && !skipped) {
    return <MoveToAccountPage browser={pending.value} account={api} email={me.user?.email ?? ""} onDone={done} />;
  }
  return <Workspace api={api} platform={platform} me={me} mode="account" />;
}
