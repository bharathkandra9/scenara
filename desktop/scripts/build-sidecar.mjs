// Builds the Go sidecar for the host platform into the path Tauri's
// bundle.externalBin expects: binaries/scenara-sidecar-<target triple>.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(desktop);

const triple = process.env.TAURI_ENV_TARGET_TRIPLE ??
  execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();
const extension = triple.includes("windows") ? ".exe" : "";
const out = join(desktop, "src-tauri", "binaries", `scenara-sidecar-${triple}${extension}`);
mkdirSync(dirname(out), { recursive: true });

const goTarget = {
  "aarch64-apple-darwin": ["darwin", "arm64"],
  "x86_64-apple-darwin": ["darwin", "amd64"],
  "x86_64-pc-windows-msvc": ["windows", "amd64"],
  "aarch64-pc-windows-msvc": ["windows", "arm64"],
  "x86_64-unknown-linux-gnu": ["linux", "amd64"],
  "aarch64-unknown-linux-gnu": ["linux", "arm64"],
}[triple];
if (!goTarget) throw new Error(`no Go target for ${triple}`);

execFileSync("go", ["build", "-trimpath", "-ldflags=-s -w", "-o", out, "./cmd/scenara-sidecar"], {
  cwd: repoRoot,
  stdio: "inherit",
  // CGO off: one static binary per platform (ARCHITECTURE.md Section 2.7).
  env: { ...process.env, CGO_ENABLED: "0", GOOS: goTarget[0], GOARCH: goTarget[1] },
});
console.log(`built ${out}`);
