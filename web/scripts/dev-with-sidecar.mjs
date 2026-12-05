// Runs the web app in a browser against a local Go sidecar, for working on
// the frontend before the hosted service exists. The sidecar's data lives
// in ../.data. Vite proxies /api to the sidecar and adds the token there,
// so the page itself never holds it.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

const sidecar = spawn("go", ["run", "./cmd/scenara-sidecar"], {
  cwd: repoRoot,
  env: {
    ...process.env,
    SCENARA_SIDECAR_ALLOWED_ORIGINS: "http://localhost:1420",
    SCENARA_SIDECAR_DATA_DIR: fileURLToPath(new URL("../../.data", import.meta.url)),
  },
  stdio: ["pipe", "pipe", "inherit"],
});

const handshake = await new Promise((resolve, reject) => {
  createInterface({ input: sidecar.stdout }).once("line", (line) => resolve(JSON.parse(line)));
  sidecar.once("exit", (code) => reject(new Error(`sidecar exited with code ${code}`)));
});

const vite = spawn("pnpm", ["exec", "vite"], {
  stdio: "inherit",
  env: { ...process.env, SCENARA_DEV_SIDECAR_URL: handshake.url, SCENARA_DEV_SIDECAR_TOKEN: handshake.token },
});

// Closing the sidecar's stdin stops it (internal/sidecar).
const stop = () => {
  sidecar.stdin.end();
  vite.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
vite.on("exit", (code) => {
  sidecar.stdin.end();
  process.exitCode = code ?? 0;
});
