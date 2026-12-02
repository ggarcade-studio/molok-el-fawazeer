// Builds ملوك الفوازير as a page for claude.ai (the Claude edition).
//
//   node claude/build.mjs                         builds the site first (for its stylesheet), then the page
//   node claude/build.mjs --skip-next             uses the stylesheet from the last `npm run build`
//   node claude/build.mjs --share <url>           the published page's address, for invite links and QR codes
//
// Writes claude/dist/:
//   page.html          what is published: the page's content (claude.ai wraps it in <html><head><body>)
//   index.html         the same, wrapped the way claude.ai wraps it, for testing locally
//   library.json       the questions, fetched by the page when it opens
//   photos/NN.json     every picture question's photo, packed: photo name → data: URL
//
// Photos come from data/photos, the server's photo cache (fill it with
// scripts/fetch-photos.mjs). A picture question whose photo is not there is
// left out of the game.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import sharp from "sharp";
import { chunkOf, PHOTO_CHUNKS, photoKey } from "./photo-key.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const SRC = path.join(ROOT, "src");
const OUT = path.join(HERE, "dist");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback = "") => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const SHARE = option("--share");
const PHOTO_DIR = path.join(process.env.MOLOK_DATA_DIR ?? path.join(ROOT, "data"), "photos");

// --- 1. The stylesheet, as the site builds it -----------------------------
if (!flag("--skip-next")) {
  console.log("building the site for its stylesheet…");
  execFileSync(process.execPath, [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "build"], { cwd: ROOT, stdio: "inherit" });
}
const cssDir = path.join(ROOT, ".next", "static", "chunks");
const cssFile = readdirSync(cssDir)
  .filter((f) => f.endsWith(".css"))
  .map((f) => path.join(cssDir, f))
  .sort((a, b) => statSync(b).size - statSync(a).size)[0];
if (!cssFile) throw new Error("No stylesheet in .next: run `npm run build` first.");
let css = readFileSync(cssFile, "utf8");
// The site serves its fonts itself; a page on claude.ai loads them from Google Fonts instead.
const fontVars = [...css.matchAll(/--font-(lalezar|alexandria):([^;}]+)/g)].map(([, name, value]) => `--font-${name}:${value}`);
css = css.replace(/@font-face\{[^}]*url\(\.\.\/media\/[^}]*\}/g, "");
if (fontVars.length < 2) throw new Error("Could not find the font variables in the stylesheet.");

// --- 2. Photos -------------------------------------------------------------
const { questions } = JSON.parse(readFileSync(path.join(SRC, "data", "library.json"), "utf8"));
const urls = [...new Set(questions.map((q) => q.img).filter(Boolean))];
const chunks = Array.from({ length: PHOTO_CHUNKS }, () => ({}));
const packed = [];
let missing = 0;
for (const url of urls) {
  const file = path.join(PHOTO_DIR, createHash("sha1").update(url).digest("hex").slice(0, 24));
  if (!existsSync(file)) {
    missing++;
    continue;
  }
  try {
    const webp = await sharp(readFileSync(file)).resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true }).webp({ quality: 68 }).toBuffer();
    const key = photoKey(url);
    chunks[chunkOf(key)][key] = `data:image/webp;base64,${webp.toString("base64")}`;
    packed.push(key);
  } catch (err) {
    console.warn(`  could not pack ${url}: ${err.message}`);
    missing++;
  }
}
console.log(`photos: ${packed.length} packed, ${missing} missing`);

// --- 3. The script ---------------------------------------------------------
const swap = new Map(
  [
    ["lib/server/crews.ts", "server/crews.ts"],
    ["lib/server/flags.ts", "server/flags.ts"],
    ["lib/server/images.ts", "server/images.ts"],
    ["lib/server/library.ts", "server/library.ts"],
    ["lib/server/stats.ts", "server/stats.ts"],
    ["lib/photo.ts", "photo.ts"],
    ["lib/share.ts", "share.ts"],
  ].map(([from, to]) => [path.join(SRC, from).toLowerCase(), path.join(HERE, to)]),
);
const shim = (name) => path.join(HERE, "shims", name);
const edition = {
  name: "claude-edition",
  setup(build) {
    build.onResolve({ filter: /^next\/link$/ }, () => ({ path: shim("link.tsx") }));
    build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: shim("navigation.ts") }));
    build.onResolve({ filter: /^next\/server$/ }, () => ({ path: shim("next-server.ts") }));
    build.onResolve({ filter: /^server-only$/ }, () => ({ path: shim("empty.ts") }));
    build.onResolve({ filter: /^node:crypto$/ }, () => ({ path: shim("crypto.ts") }));
    // The server's file-based modules, swapped for ones that use the page's shared documents.
    build.onResolve({ filter: /^(\.|@\/)/ }, async (args) => {
      if (args.pluginData?.swapped) return undefined;
      const found = await build.resolve(args.path, { resolveDir: args.resolveDir, kind: args.kind, importer: args.importer, pluginData: { swapped: true } });
      if (found.errors.length) return undefined;
      const to = swap.get(found.path.toLowerCase());
      return to ? { path: to } : { path: found.path };
    });
  },
};
const bundle = await esbuild.build({
  entryPoints: [path.join(HERE, "main.tsx")],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "none",
  jsx: "automatic",
  tsconfig: path.join(ROOT, "tsconfig.json"),
  define: {
    "process.env.NODE_ENV": '"production"',
    // Rooms talk to the host's page through claude/relay.ts, which stands in for server-sent events.
    "process.env.MOLOK_TARGET": '"claude"',
    __PHOTO_KEYS__: JSON.stringify(packed),
    __SHARE_URL__: JSON.stringify(SHARE),
  },
  plugins: [edition],
  metafile: true,
  logLevel: "warning",
});
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
// Every server module must have been swapped: none of the file-based ones may be in the page.
const inputs = Object.keys(bundle.metafile.inputs).map((file) => path.resolve(ROOT, file).toLowerCase());
const leaked = [...swap.keys()].filter((file) => inputs.includes(file));
if (leaked.length) throw new Error(`Server modules got into the page: ${leaked.join(", ")}`);

// --- 4. The page -----------------------------------------------------------
const page = `<title>ملوك الفوازير</title>
<meta name="theme-color" content="#1c0f45">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alexandria:wght@300..800&family=Lalezar&display=swap">
<style>
/* ملوك الفوازير: a party quiz in the look of a hand-painted Egyptian cinema poster.
   Deliberately single-theme: royal purple at night, whatever the viewer's theme.
   The colour tokens are the site's own (src/app/globals.css, compiled below). */
:root{color-scheme:dark;${fontVars.join(";")}}
html{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
body{background:#1c0f45;color:#fff6e0;font-size:1rem}
.boot{min-height:70dvh;display:grid;place-items:center;font:2.5rem Lalezar,"Arial Black",sans-serif;color:#ffc42e;animation:boot 1.2s ease-in-out infinite alternate}
@keyframes boot{from{opacity:.45}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.boot{animation:none}}
${css}
</style>
<div id="root"><div class="boot">ملوك الفوازير</div></div>
<script>${script}</script>
`;

// What claude.ai wraps a published page in (the Artifact tool's skeleton), so local tests see the same page.
const SKELETON_HEAD =
  '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>';

rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, "photos"), { recursive: true });
writeFileSync(path.join(OUT, "page.html"), page);
writeFileSync(path.join(OUT, "index.html"), `${SKELETON_HEAD}\n${page}</body></html>`);
writeFileSync(path.join(OUT, "library.json"), JSON.stringify({ questions }));
let photoBytes = 0;
chunks.forEach((chunk, n) => {
  const text = JSON.stringify(chunk);
  photoBytes += text.length;
  writeFileSync(path.join(OUT, "photos", `${String(n).padStart(2, "0")}.json`), text);
});
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
console.log(`page ${mb(page.length)} (script ${mb(script.length)}, styles ${mb(css.length)}), library ${mb(statSync(path.join(OUT, "library.json")).size)}, photos ${mb(photoBytes)} in ${PHOTO_CHUNKS} files`);
console.log(`share link: ${SHARE || "(none yet; pass --share once the page is published)"}`);
