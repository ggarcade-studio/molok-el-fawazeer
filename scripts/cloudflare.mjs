// The Cloudflare version of the game, on this computer.
//
//   npm run cloudflare                  build, then serve it at http://localhost:8794
//   npm run cloudflare -- --no-build    serve the last build
//   npm run cloudflare -- --port 8795   another port
//   npm run cloudflare -- --reset       forget the rooms and the database kept from earlier runs first
//   npm run cloudflare -- --real-photos fetch photos from Wikimedia instead of drawing placeholders
//   npm run build:cloudflare            only build: the static export in out/
//
// It runs in Cloudflare's local runtime (`wrangler dev --local`) on 127.0.0.1,
// with rooms and a local copy of the D1 database (its tables made from
// cloudflare/migrations) kept in .wrangler/fawazeer-localhost. It never signs
// in to Cloudflare and never touches the account. The static export shares
// .next/ with the Node build, so run `npm run build` again before `npm start`.

import { spawn, spawnSync } from "node:child_process";
import { readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
const NEXT = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const WRANGLER = path.join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
export const STATE = path.join(ROOT, ".wrangler", "fawazeer-localhost");
const QUIET_ENV = { WRANGLER_SEND_METRICS: "false", CI: "1" };

/** Everything Cloudflare serves: the static export in out/. */
export function buildCloudflare() {
  const result = spawnSync(process.execPath, [NEXT, "build"], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, MOLOK_TARGET: "cloudflare", NEXT_TELEMETRY_DISABLED: "1" },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
  flattenSegmentFiles(path.join(ROOT, "out"));
}

/**
 * The app prefetches each page's parts from files named like
 * `__next.$d$lang.party.__PAGE__.txt`. On Windows, Next.js 16.4 writes them as
 * folders instead (`__next.$d$lang/party/__PAGE__.txt`, from a backslash in
 * a path), so every prefetch would miss. This gives them their real names. A
 * build on Linux, as on Cloudflare, has nothing to fix.
 */
function flattenSegmentFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith("__next.")) {
      flattenSegmentFiles(full);
      continue;
    }
    for (const file of readdirSync(full, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      const inner = path.relative(full, path.join(file.parentPath, file.name));
      renameSync(path.join(full, inner), path.join(dir, `${entry.name}.${inner.split(path.sep).join(".")}`));
    }
    rmSync(full, { recursive: true, force: true });
  }
}

/** Makes or updates the tables of the local database in `persist` (cloudflare/migrations). */
export function migrateLocal(persist) {
  const result = spawnSync(process.execPath, [WRANGLER, "d1", "migrations", "apply", "DB", "--local", "--persist-to", persist], {
    cwd: ROOT,
    stdio: "pipe",
    encoding: "utf8",
    env: { ...process.env, ...QUIET_ENV },
  });
  if (result.status !== 0) throw new Error(`could not set up the local database:\n${result.stdout}\n${result.stderr}`);
}

/** `wrangler dev` in local mode only: no remote bindings, bound to 127.0.0.1, rooms and database kept in `persist`. */
export function workerArgs(port, persist, extra = []) {
  return [WRANGLER, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", persist, "--show-interactive-dev-session=false", ...extra];
}

/** Starts the local Worker and resolves once it answers. */
export async function startWorker(port, persist, { quiet = true, extra = [] } = {}) {
  migrateLocal(persist);
  const child = spawn(process.execPath, workerArgs(port, persist, extra), {
    cwd: ROOT,
    env: { ...process.env, ...QUIET_ENV },
    stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  let log = "";
  child.stdout?.on("data", (d) => (log += d));
  child.stderr?.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (const end = Date.now() + 90_000; Date.now() < end; ) {
    if (child.exitCode !== null) throw new Error(`the local Worker stopped (exit ${child.exitCode}):\n${log.slice(-2000)}`);
    try {
      if ((await fetch(`${base}/api/host-info`)).ok) return { child, base, log: () => log };
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stopWorker(child);
  throw new Error(`the local Worker did not start within 90 seconds:\n${log.slice(-2000)}`);
}

export function stopWorker(child) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "build") return buildCloudflare();
  const portAt = args.indexOf("--port");
  const port = portAt >= 0 ? Number(args[portAt + 1]) : 8794;
  if (!args.includes("--no-build")) buildCloudflare();
  if (args.includes("--reset")) rmSync(STATE, { recursive: true, force: true });
  // Placeholders unless asked: real photos need Wikimedia, and the contact it asks for (MOLOK_CONTACT, see cloudflare/src/photos.ts).
  const extra = args.includes("--real-photos") ? [] : ["--var", "MOLOK_FAKE_IMAGES:1"];
  const { child } = await startWorker(port, STATE, { quiet: false, extra });
  console.log(`\nملوك الفوازير on the local Cloudflare runtime: http://localhost:${port}/`);
  console.log("Rooms and the database are kept in .wrangler/fawazeer-localhost; Cloudflare itself is never used. Ctrl+C stops it.");
  const stop = () => {
    stopWorker(child);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  child.on("exit", (code) => process.exit(code ?? 0));
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) await main();
