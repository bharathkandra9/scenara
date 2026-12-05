import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// Set by scripts/dev-with-sidecar.mjs: proxy the API to a local sidecar.
const devSidecarUrl = process.env.SCENARA_DEV_SIDECAR_URL;
const devSidecarToken = process.env.SCENARA_DEV_SIDECAR_TOKEN;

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
    proxy: devSidecarUrl
      ? { "/api": { target: devSidecarUrl, headers: { Authorization: `Bearer ${devSidecarToken}` } } }
      : {},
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
