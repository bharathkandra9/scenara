// Runs the web app in a browser against a local hosted service: the Go
// server on PostgreSQL, with the development sign-in provider, where anyone
// can sign in as anyone. Vite proxies /api and /auth to the server, so the
// browser sees one origin, as in production.
//
// The database is the PostgreSQL in ../compose.yaml, started here with
// Docker. To use another one, set SCENARA_DEV_DATABASE_URL.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
// Matches compose.yaml; a development-only password on a local-only port.
const composeDatabaseUrl = "postgres://scenara:scenara@127.0.0.1:54320/scenara_dev?sslmode=disable";

let databaseUrl = process.env.SCENARA_DEV_DATABASE_URL;
if (!databaseUrl) {
  console.log("Starting the development database (docker compose)…");
  const up = spawnSync("docker", ["compose", "up", "-d", "--wait", "postgres"], { cwd: repoRoot, stdio: "inherit" });
  if (up.error || up.status !== 0) {
    console.error("Could not start the database with Docker. Is Docker running? Or set SCENARA_DEV_DATABASE_URL to another PostgreSQL.");
    process.exit(1);
  }
  databaseUrl = composeDatabaseUrl;
}
const site = "http://localhost:1420";
const serverAddr = "127.0.0.1:8787";
const idpAddr = "127.0.0.1:9400";
// Only the local development provider accepts this; it is not a real secret.
const clientSecret = "local-development-only";

const children = [];
const start = (args, env = {}) => {
  const child = spawn(args[0], args.slice(1), { cwd: repoRoot, stdio: "inherit", env: { ...process.env, ...env } });
  children.push(child);
  child.on("exit", (code) => {
    if (!stopping) {
      console.error(`${args.join(" ")} exited with code ${code}`);
      stop();
    }
  });
  return child;
};

let stopping = false;
const stop = () => {
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// Build first and run the binaries: stopping `go run` does not stop the
// program it started, which would leave it holding its port.
const binDir = mkdtempSync(join(tmpdir(), "scenara-dev-"));
process.on("exit", () => rmSync(binDir, { recursive: true, force: true }));
for (const cmd of ["scenara-dev-idp", "scenara-server"]) {
  const build = spawnSync("go", ["build", "-o", join(binDir, cmd), `./cmd/${cmd}`], { cwd: repoRoot, stdio: "inherit" });
  if (build.status !== 0) {
    console.error(`Could not build ${cmd}.`);
    process.exit(1);
  }
}

start([join(binDir, "scenara-dev-idp"), "-addr", idpAddr, "-client-secret", clientSecret, "-redirect-uri", `${site}/auth/callback`]);
await waitFor(`http://${idpAddr}/.well-known/openid-configuration`);
start([join(binDir, "scenara-server")], {
  SCENARA_SERVER_LISTEN_ADDR: serverAddr,
  SCENARA_SERVER_PUBLIC_URL: site,
  SCENARA_SERVER_DATABASE_URL: databaseUrl,
  SCENARA_SERVER_OIDC_ISSUER: `http://${idpAddr}`,
  SCENARA_SERVER_OIDC_CLIENT_ID: "scenara-dev",
  SCENARA_SERVER_OIDC_CLIENT_SECRET: clientSecret,
});
await waitFor(`http://${serverAddr}/readyz`);
const vite = spawn("pnpm", ["exec", "vite"], {
  stdio: "inherit",
  env: { ...process.env, SCENARA_DEV_SERVER_URL: `http://${serverAddr}` },
});
children.push(vite);
vite.on("exit", (code) => {
  stop();
  process.exitCode = code ?? 0;
});

async function waitFor(url) {
  for (let attempt = 0; attempt < 240 && !stopping; attempt++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  if (!stopping) {
    console.error(`${url} did not come up`);
    stop();
  }
  process.exit(1);
}
