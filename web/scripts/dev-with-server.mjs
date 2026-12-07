// Runs the web app in a browser against a local hosted service: the Go
// server on PostgreSQL, with the development sign-in provider, where anyone
// can sign in as anyone. Vite proxies /api and /auth to the server, so the
// browser sees one origin, as in production.
//
// The database is the PostgreSQL in ../compose.yaml, started here with
// Docker. To use another one, set SCENARA_DEV_DATABASE_URL. Storyboard
// images go to the S3-compatible SeaweedFS there too; set
// SCENARA_DEV_NO_IMAGES=1 to run without image storage.
//
// Sign-in is with Google, using an OAuth client from the environment or
// ../.env.local (git-ignored); see the README:
//   SCENARA_DEV_GOOGLE_CLIENT_ID, SCENARA_DEV_GOOGLE_CLIENT_SECRET, and
//   optionally SCENARA_DEV_ALLOWED_EMAIL_DOMAINS (Workspace domains).
// --local-sign-in uses the local test provider instead, to work offline.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** Reads KEY=VALUE lines from ../.env.local; the environment wins. */
function localEnv() {
  const file = join(repoRoot, ".env.local");
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) values[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}
const env = { ...localEnv(), ...process.env };
// Matches compose.yaml; a development-only password on a local-only port.
const composeDatabaseUrl = "postgres://scenara:scenara@127.0.0.1:54320/scenara_dev?sslmode=disable";

const site = "http://localhost:1420";
const serverAddr = "127.0.0.1:8787";
const idpAddr = "127.0.0.1:9400";
// Only the local development provider accepts this; it is not a real secret.
const devClientSecret = "local-development-only";

const localSignIn = process.argv.includes("--local-sign-in");
const google = localSignIn
  ? undefined
  : { id: env.SCENARA_DEV_GOOGLE_CLIENT_ID, secret: env.SCENARA_DEV_GOOGLE_CLIENT_SECRET };
if (google && (!google.id || !google.secret)) {
  console.error(`
Sign-in uses Google, and no OAuth client is configured.

  1. In the Google Cloud console (APIs & Services > Credentials), create an
     OAuth client ID of type "Web application".
  2. Add ${site}/auth/callback as an authorised redirect URI.
  3. Put its credentials in ${join(repoRoot, ".env.local")}:

       SCENARA_DEV_GOOGLE_CLIENT_ID=....apps.googleusercontent.com
       SCENARA_DEV_GOOGLE_CLIENT_SECRET=...
       SCENARA_DEV_ALLOWED_EMAIL_DOMAINS=your-company.com   # optional

To work offline with the local test provider: pnpm dev:server --local-sign-in
`);
  process.exit(1);
}

// Matches compose.yaml and dev/seaweedfs-s3.json; development-only values.
const devImages = {
  SCENARA_SERVER_IMAGES_S3_ENDPOINT: "127.0.0.1:8333",
  SCENARA_SERVER_IMAGES_S3_INSECURE: "true",
  SCENARA_SERVER_IMAGES_S3_PATH_STYLE: "true",
  SCENARA_SERVER_IMAGES_S3_BUCKET: "scenara-dev",
  SCENARA_SERVER_IMAGES_S3_ACCESS_KEY_ID: "scenara",
  SCENARA_SERVER_IMAGES_S3_SECRET_ACCESS_KEY: "scenara-dev-secret",
};
let images = {};
if (!env.SCENARA_DEV_NO_IMAGES) {
  console.log("Starting image storage (docker compose)…");
  const up = spawnSync("docker", ["compose", "run", "--rm", "seaweedfs-buckets"], { cwd: repoRoot, stdio: "inherit" });
  if (up.error || up.status !== 0) {
    console.error("Could not start image storage with Docker. Is Docker running? Or set SCENARA_DEV_NO_IMAGES=1 to go without.");
    process.exit(1);
  }
  images = devImages;
}

let databaseUrl = env.SCENARA_DEV_DATABASE_URL;
if (!databaseUrl) {
  console.log("Starting the development database (docker compose)…");
  const up = spawnSync("docker", ["compose", "up", "-d", "--wait", "postgres"], { cwd: repoRoot, stdio: "inherit" });
  if (up.error || up.status !== 0) {
    console.error("Could not start the database with Docker. Is Docker running? Or set SCENARA_DEV_DATABASE_URL to another PostgreSQL.");
    process.exit(1);
  }
  databaseUrl = composeDatabaseUrl;
}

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
for (const cmd of google ? ["scenara-server"] : ["scenara-dev-idp", "scenara-server"]) {
  const build = spawnSync("go", ["build", "-o", join(binDir, cmd), `./cmd/${cmd}`], { cwd: repoRoot, stdio: "inherit" });
  if (build.status !== 0) {
    console.error(`Could not build ${cmd}.`);
    process.exit(1);
  }
}

const signIn = google
  ? { issuer: "https://accounts.google.com", clientId: google.id, secret: google.secret, name: "Google" }
  : { issuer: `http://${idpAddr}`, clientId: "scenara-dev", secret: devClientSecret, name: "Local test provider" };
if (google) {
  console.log("Signing in with Google.");
} else {
  console.log("Signing in with the local test provider (--local-sign-in).");
  start([join(binDir, "scenara-dev-idp"), "-addr", idpAddr, "-client-secret", devClientSecret, "-redirect-uri", `${site}/auth/callback`]);
  await waitFor(`http://${idpAddr}/.well-known/openid-configuration`);
}
start([join(binDir, "scenara-server")], {
  SCENARA_SERVER_LISTEN_ADDR: serverAddr,
  SCENARA_SERVER_PUBLIC_URL: site,
  SCENARA_SERVER_DATABASE_URL: databaseUrl,
  SCENARA_SERVER_OIDC_ISSUER: signIn.issuer,
  SCENARA_SERVER_OIDC_CLIENT_ID: signIn.clientId,
  SCENARA_SERVER_OIDC_CLIENT_SECRET: signIn.secret,
  SCENARA_SERVER_OIDC_PROVIDER_NAME: signIn.name,
  SCENARA_SERVER_ALLOWED_EMAIL_DOMAINS: env.SCENARA_DEV_ALLOWED_EMAIL_DOMAINS ?? "",
  ...images,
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
