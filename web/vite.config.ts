import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// Set by scripts/dev-with-sidecar.mjs: proxy the API to a local sidecar.
const devSidecarUrl = process.env.SCENARA_DEV_SIDECAR_URL;
const devSidecarToken = process.env.SCENARA_DEV_SIDECAR_TOKEN;
// Set by scripts/dev-with-server.mjs: proxy the API, its WebSockets and
// sign-in to a local hosted service, as if served from one origin.
const devServerUrl = process.env.SCENARA_DEV_SERVER_URL;

interface ProxyRequest {
  setHeader(name: string, value: string): void;
}
interface IncomingRequest {
  headers: Record<string, string | string[] | undefined>;
}

function devProxy() {
  if (devServerUrl) {
    return { "/api": { target: devServerUrl, ws: true }, "/auth": { target: devServerUrl } };
  }
  if (devSidecarUrl) {
    return {
      "/api": {
        target: devSidecarUrl,
        // The token goes only on the app's own requests. Browsers mark them
        // same-origin; another site's page, or another program on this
        // computer, gets no access to the sidecar through this proxy.
        configure: (proxy: { on(event: "proxyReq", fn: (proxyReq: ProxyRequest, req: IncomingRequest) => void): void }) => {
          proxy.on("proxyReq", (proxyReq, req) => {
            if (req.headers["sec-fetch-site"] === "same-origin") proxyReq.setHeader("Authorization", `Bearer ${devSidecarToken}`);
          });
        },
      },
    };
  }
  return {};
}

// The same build serves the web app and the Tauri desktop shell.
export default defineConfig({
  plugins: [react()],
  // Tauri expects a fixed dev port and must see Vite's errors in its own log.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // The format spec and conformance fixtures live in ../spec.
    fs: { allow: [repoRoot] },
    proxy: devProxy(),
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2023",
    sourcemap: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
