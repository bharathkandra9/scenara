import { Cloud, CloudOff, Folder, HardDrive, Keyboard, LayoutGrid, LogIn, LogOut, Monitor, Moon, PanelLeft, Settings, Sun, Users } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactElement } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Avatar } from "../components/Avatar";
import { Logo } from "../components/Logo";
import { Button, IconButton } from "../components/Button";
import { modKey } from "../components/Kbd";
import { Menu, MenuItem, MenuLabel, MenuRadio, MenuSeparator } from "../components/Menu";
import { Skeleton } from "../components/Feedback";
import { useToast } from "../components/Toast";
import { SyncSignInDialog } from "../dialogs/SyncSignInDialog";
import { errorMessage } from "../useAsync";
import { useApp } from "./context";
import { useHotkey } from "./hotkeys";
import { useTheme, type ThemePreference } from "./theme";

type SidebarState = "open" | "closed" | "mobile-open";

const sidebarKey = "scenara.sidebar";
const narrowQuery = "(max-width: 900px)";
const recentLimit = 8;

const themeOptions: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match system", icon: Monitor },
];

function initialSidebar(): SidebarState {
  try {
    return localStorage.getItem(sidebarKey) === "closed" ? "closed" : "open";
  } catch {
    return "open";
  }
}

/** Remembers whether the sidebar is shown, and lets the top bar toggle it. */
function useSidebar(): [SidebarState, () => void, () => void] {
  const [state, setState] = useState(initialSidebar);
  const toggle = useCallback(() =>
    setState((s) => {
      // On a narrow screen the sidebar opens over the page and closing it
      // returns to the saved wide-screen choice, which it leaves alone.
      if (matchMedia(narrowQuery).matches) return s === "mobile-open" ? initialSidebar() : "mobile-open";
      const next: SidebarState = s === "open" ? "closed" : "open";
      try {
        localStorage.setItem(sidebarKey, next);
      } catch {
        // Not remembered; still toggled.
      }
      return next;
    }), []);
  // Back on a wide screen, an open overlay gives way to the saved choice.
  const settle = useCallback(() => setState((s) => (s === "mobile-open" ? initialSidebar() : s)), []);
  return [state, toggle, settle];
}

interface SidebarControl {
  /** Whether the sidebar is shown beside the page (not as an overlay). */
  docked: boolean;
  toggle: () => void;
}

const SidebarContext = createContext<SidebarControl>({ docked: true, toggle: () => {} });

/** The application frame: sidebar navigation beside the current page. */
export function Shell() {
  const [sidebar, toggle, settle] = useSidebar();
  const location = useLocation();
  useHotkey("mod+.", toggle);
  const [narrow, setNarrow] = useState(() => matchMedia(narrowQuery).matches);
  useEffect(() => {
    const query = matchMedia(narrowQuery);
    const update = () => {
      setNarrow(query.matches);
      if (!query.matches) settle();
    };
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [settle]);
  const control = useMemo(() => ({ docked: sidebar === "open" && !narrow, toggle }), [sidebar, narrow, toggle]);

  // Escape closes the overlay sidebar, as it does a dialog.
  useEffect(() => {
    if (sidebar !== "mobile-open") return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && toggle();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebar, toggle]);

  // Close the overlay sidebar on small screens after navigating.
  useEffect(() => {
    if (sidebar === "mobile-open") toggle();
    // Only on navigation.
  }, [location.pathname]);

  return (
    <SidebarContext.Provider value={control}>
      <div className="shell" data-sidebar={sidebar}>
        <Sidebar onCollapse={toggle} />
        {sidebar === "mobile-open" && narrow && <div className="sidebar-backdrop" aria-hidden onClick={toggle} />}
        <div className="main">
          <Outlet />
        </div>
      </div>
    </SidebarContext.Provider>
  );
}

function Sidebar({ onCollapse }: { onCollapse: () => void }) {
  const { projects, accounts } = useApp();
  const recent = useMemo(
    () => projects.status === "ready" ? [...projects.value].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, recentLimit) : [],
    [projects],
  );
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="sidebar-header">
        <Link to="/" className="brand" aria-label="SCENARA home">
          <Logo height={24} label="SCENARA" />
        </Link>
        <IconButton icon={PanelLeft} label="Hide sidebar" keys={[modKey, "."]} size="sm" onClick={onCollapse} tooltipSide="right" />
      </div>
      <div className="sidebar-section">
        <NavLink to="/" end className={({ isActive }) => (isActive ? "nav-item active" : "nav-item")}>
          <LayoutGrid size={16} aria-hidden />
          <span>All projects</span>
        </NavLink>
      </div>
      <div className="sidebar-scroll">
        <div className="sidebar-section">
          <div className="sidebar-heading">Recent</div>
          {projects.status === "loading" && [0, 1, 2].map((i) => <div key={i} style={{ padding: "6px 8px" }}><Skeleton width={`${70 - i * 12}%`} height="0.75rem" /></div>)}
          {projects.status === "ready" && recent.length === 0 && <p className="sidebar-empty">Projects you open appear here.</p>}
          {recent.map((p) => (
            <NavLink key={p.id} to={`/projects/${encodeURIComponent(p.id)}`} className={({ isActive }) => (isActive ? "nav-item active" : "nav-item")} title={p.title}>
              {accounts && p.role !== "owner" ? <Users size={15} aria-label="Shared with you" /> : <Folder size={15} aria-hidden />}
              <span>{p.title}</span>
            </NavLink>
          ))}
        </div>
      </div>
      <div className="sidebar-footer">
        <SyncCard />
        <AccountMenu />
      </div>
    </nav>
  );
}

/** Where the work is kept, and the way to start syncing it. */
function SyncCard() {
  const { mode, desktop, platform } = useApp();
  const location = useLocation();
  const [signingIn, setSigningIn] = useState(false);

  if (mode === "browser") {
    return (
      <div className="sync-card">
        <span className="sync-card-title"><HardDrive size={14} aria-hidden />Saved in this browser</span>
        <p>Sign in to sync across devices and write with others. Your work comes with you.</p>
        <Button size="sm" variant="primary" icon={LogIn} onClick={() => platform.signIn(location.pathname + location.search)}>Sign in</Button>
      </div>
    );
  }
  if (mode !== "desktop" || !desktop?.account || desktop.signedIn) return null;
  const paused = desktop.account.account !== null; // signed in before
  // The desktop is complete on its own. Sync is offered up front only when
  // a server is configured or was used before; otherwise it waits in
  // Preferences, for people who run their own server.
  if (!paused && !desktop.account.defaultServer) return null;
  return (
    <>
      <div className="sync-card">
        <span className="sync-card-title">
          {paused ? <CloudOff size={14} aria-hidden /> : <HardDrive size={14} aria-hidden />}
          {paused ? "Sync is paused" : "On this computer"}
        </span>
        <p>{paused ? "Sign in again to keep synced projects up to date." : "Sign in to sync projects across devices and write with others."}</p>
        <Button size="sm" variant="primary" icon={LogIn} onClick={() => setSigningIn(true)}>{paused ? "Sign in again" : "Sign in to sync"}</Button>
      </div>
      <SyncSignInDialog open={signingIn} onOpenChange={setSigningIn} />
    </>
  );
}

function AccountMenu() {
  const { me, accounts, mode, desktop, platform, showShortcuts } = useApp();
  const toast = useToast();
  const [syncing, setSyncing] = useState(false);
  const [theme, setTheme] = useTheme();
  const user = accounts ? me.user : desktop?.signedIn ? desktop.account?.account?.user ?? null : null;
  const server = desktop?.signedIn ? desktop.account?.account?.server : undefined;
  const trigger: ReactElement = user ? (
    <button className="account-trigger" aria-label="Account and preferences">
      <Avatar id={user.id} name={user.name || user.email} />
      <span>
        <span className="account-name">{user.name || user.email}</span>
        <span className="account-email">{user.email}</span>
      </span>
    </button>
  ) : (
    <button className="account-trigger" aria-label="Preferences">
      <span className="icon-btn icon-btn-sm" aria-hidden><Settings size={16} /></span>
      <span><span className="account-name">Preferences</span></span>
    </button>
  );

  const signOutOfSync = async () => {
    try {
      await desktop?.client.signOut();
      await desktop?.refresh();
      toast.success("Signed out", "Your projects stay on this computer.");
    } catch (e) {
      toast.error("Could not sign out", errorMessage(e));
    }
  };

  return (
    <>
    <Menu trigger={trigger} align="start" side="top" label="Account and preferences">
      {server && (
        <>
          <MenuLabel><Cloud size={12} aria-hidden /> Syncing with {new URL(server).host}</MenuLabel>
          <MenuSeparator />
        </>
      )}
      <MenuLabel>Theme</MenuLabel>
      <MenuRadio value={theme} onChange={setTheme} options={themeOptions} />
      <MenuSeparator />
      <MenuItem icon={Keyboard} onSelect={showShortcuts} keys={["?"]}>Keyboard shortcuts</MenuItem>
      {accounts && (
        <>
          <MenuSeparator />
          <MenuItem icon={LogOut} onSelect={() => void platform.signOut()}>Sign out</MenuItem>
        </>
      )}
      {mode === "desktop" && desktop?.signedIn && (
        <>
          <MenuSeparator />
          <MenuItem icon={LogOut} onSelect={() => void signOutOfSync()}>Sign out of sync</MenuItem>
        </>
      )}
      {mode === "desktop" && desktop?.account && !desktop.signedIn && (
        <>
          <MenuSeparator />
          <MenuItem icon={Cloud} onSelect={() => setSyncing(true)}>Sync with a server…</MenuItem>
        </>
      )}
    </Menu>
    {mode === "desktop" && <SyncSignInDialog open={syncing} onOpenChange={setSyncing} />}
    </>
  );
}

/** Shows the sidebar toggle in the top bar when the sidebar is hidden. */
export function SidebarToggle() {
  const { docked, toggle } = useContext(SidebarContext);
  if (docked) return null;
  return <IconButton icon={PanelLeft} label="Show or hide sidebar" keys={[modKey, "."]} size="sm" onClick={toggle} />;
}
