import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiClient } from "./api/client";
import { detectPlatform } from "./platform";
import { App } from "./ui/App";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);

detectPlatform().then(
  (platform) => {
    root.render(
      <StrictMode>
        <App api={new ApiClient(platform.transport)} platform={platform} />
      </StrictMode>,
    );
  },
  (error: unknown) => {
    root.render(
      <main className="fatal">
        <h1>SCENARA could not start</h1>
        <p>{error instanceof Error ? error.message : String(error)}</p>
      </main>,
    );
  },
);
