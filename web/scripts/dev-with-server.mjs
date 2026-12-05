// Runs the web app in a browser against a local hosted service: the Go
// server on PostgreSQL, with the development sign-in provider, where anyone
// can sign in as anyone. Vite proxies /api and /auth to the server, so the
// browser sees one origin, as in production.
//
// Needs SCENARA_DEV_DATABASE_URL: a PostgreSQL database the server may
// create its tables in.
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const databaseUrl = process.env.SCENARA_DEV_DATABASE_URL;
if (!databaseUrl) {
  console.error("Set SCENARA_DEV_DATABASE_URL to a PostgreSQL database, such as postgres://localhost/scenara_dev");
  process.exit(1);
}

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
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

start(["go", "run", "./cmd/scenara-dev-idp", "-addr", idpAddr, "-client-secret", clientSecret, "-redirect-uri", `${site}/auth/callback`]);
await waitFor(`http://${idpAddr}/.well-known/openid-configuration`);
start(["go", "run", "./cmd/scenara-server"], {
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
