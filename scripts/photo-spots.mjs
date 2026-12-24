// Finds good places for a picture question to start from. A photo starts zoomed
// in on one spot and pulls out with the clock; a spot on an empty wall or plain
// sky would show nothing for seconds, so this picks up to five areas of each
// photo that have some detail in them, spread apart, and writes them to
// questions/spots.json (question id -> [[x, y], …], in percent of the photo).
//
//   npm run photos:fetch       (once: the photos it reads, in data/photos)
//   npm run photos:spots && npm run questions:build
//
// Photos already in the file are skipped; --all measures every one again.

import sharp from "sharp"; // comes with Next.js
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readPacks } from "./lib/schema.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PHOTOS = path.join(process.env.MOLOK_DATA_DIR ?? path.join(ROOT, "data"), "photos");
const OUT = path.join(ROOT, "questions", "spots.json");
const fileFor = (url) => path.join(PHOTOS, createHash("sha1").update(url).digest("hex").slice(0, 24));

const GRID = 60; // the photo is measured at this many points across its longer side
const VIEW = 0.24; // how much of the photo shows at the start (1 / 4.2)
const APART = 0.2;
const MOST = 5;

async function spotsOf(file) {
  const { data, info } = await sharp(file).flatten({ background: "#fff" }).resize(GRID, GRID, { fit: "inside" }).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels: c } = info;
  // Detail at a point: how much the colour changes to its right and below.
  const detail = new Float64Array(w * h);
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const at = (y * w + x) * c;
      let d = 0;
      for (let k = 0; k < 3; k++) d += Math.abs(data[at + k] - data[at + c + k]) + Math.abs(data[at + k] - data[at + w * c + k]);
      detail[y * w + x] = Math.min(d, 160); // one hard edge should not outweigh a busy area
    }
  const reach = (VIEW * Math.min(w, h)) / 2;
  const candidates = [];
  // A tall portrait is cropped from below on a phone, so its lower third is left out.
  const lowest = h > w * 1.05 ? 0.62 : 0.82;
  for (let fy = 0.14; fy <= lowest; fy += 0.04)
    for (let fx = 0.14; fx <= 0.861; fx += 0.04) {
      let sum = 0;
      let n = 0;
      for (let y = Math.max(0, Math.round(fy * h - reach)); y < Math.min(h - 1, fy * h + reach); y++) for (let x = Math.max(0, Math.round(fx * w - reach)); x < Math.min(w - 1, fx * w + reach); x++) {
        sum += detail[y * w + x];
        n++;
      }
      candidates.push({ x: fx, y: fy, score: sum / n });
    }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0].score;
  const chosen = [];
  for (const s of candidates) {
    if (chosen.length === MOST || (chosen.length >= 2 && s.score < best * 0.4)) break;
    if (chosen.every((t) => Math.hypot(t.x - s.x, t.y - s.y) >= APART)) chosen.push(s);
  }
  return chosen.map((s) => [Math.round(s.x * 100), Math.round(s.y * 100)]);
}

const kept = existsSync(OUT) && !process.argv.includes("--all") ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const pictures = readPacks().flatMap((p) => p.questions ?? []).filter((q) => q.img);
const spots = {};
let measured = 0;
const missing = [];
for (let i = 0; i < pictures.length; i += 16)
  await Promise.all(
    pictures.slice(i, i + 16).map(async (q) => {
      if (kept[q.id]) return void (spots[q.id] = kept[q.id]);
      try {
        spots[q.id] = await spotsOf(fileFor(q.img));
        measured++;
      } catch (e) {
        missing.push(`${q.id} (${e.code ?? e.message.split("\n")[0]})`);
      }
    }),
  );
const lines = Object.keys(spots).sort().map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(spots[id])}`);
writeFileSync(OUT, `{\n${lines.join(",\n")}\n}\n`);
console.log(`${measured} photos measured, ${lines.length} in questions/spots.json`);
if (missing.length) console.log(`No photo to measure for ${missing.length}: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}. Those start from a random spot near the middle.`);
