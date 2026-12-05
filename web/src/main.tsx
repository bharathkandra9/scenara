import "@fontsource-variable/inter";
import "@fontsource/courier-prime/400.css";
import "@fontsource/courier-prime/700.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiClient } from "./api/client";
import { detectPlatform } from "./platform";
import { App } from "./ui/App";
import { applyTheme, storedTheme } from "./ui/app/theme";
import { ToastProvider } from "./ui/components/Toast";
import { TooltipProvider } from "./ui/components/Tooltip";

// Set the theme before the first paint, so dark mode does not flash light.
applyTheme(storedTheme());

const root = createRoot(document.getElementById("root")!);

detectPlatform().then(
  (platform) => {
    root.render(
      <StrictMode>
        <TooltipProvider delayDuration={400} skipDelayDuration={200}>
          <ToastProvider>
            <App api={new ApiClient(platform.transport)} platform={platform} />
          </ToastProvider>
        </TooltipProvider>
      </StrictMode>,
    );
  },
  (error: unknown) => {
    root.render(
      <main className="center-state" style={{ height: "100%" }}>
        <div>
          <h1 style={{ fontSize: "var(--text-xl)" }}>SCENARA could not start</h1>
          <p>{error instanceof Error ? error.message : String(error)}</p>
        </div>
      </main>,
    );
  },
);
