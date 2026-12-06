import { RefreshCw, WifiOff } from "lucide-react";
import { useMemo, useState } from "react";
import { createBrowserRouter, createHashRouter, RouterProvider } from "react-router";
import type { ApiClient } from "../api/client";
import type { Platform } from "../platform";
import { AppProvider } from "./app/context";
import { useHotkey } from "./app/hotkeys";
import { Shell } from "./app/Shell";
import { useTheme } from "./app/theme";
import { Button, Spinner } from "./components/Button";
import { ShortcutsDialog } from "./dialogs/ShortcutsDialog";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ProjectPage } from "./pages/ProjectPage";
import { ProjectsPage } from "./pages/ProjectsPage";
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
  const [shortcuts, setShortcuts] = useState(false);
  const showShortcuts = useMemo(() => () => setShortcuts(true), []);
  useHotkey("?", showShortcuts, me.status === "ready");

  const router = useMemo(
    // The desktop serves files from the app bundle, where only the hash can carry the route.
    () => (platform.routing === "hash" ? createHashRouter(routes) : createBrowserRouter(routes)),
    [platform],
  );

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
  if (me.value.accounts && !me.value.user) return <SignInPage platform={platform} info={me.value.signIn} />;
  if (platform.kind === "web" && location.pathname === signInPath) {
    // Already signed in (another tab, or the back button): carry on.
    location.replace(returnTo(location));
    return <div className="boot"><Spinner size={22} label="Signing in" /></div>;
  }

  return (
    <AppProvider api={api} platform={platform} me={me.value} showShortcuts={showShortcuts}>
      <RouterProvider router={router} />
      <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
    </AppProvider>
  );
}
