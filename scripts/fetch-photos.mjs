// Downloads every photo the picture questions use into data/photos, the same
// cache the server reads, so the Claude edition can pack them into its page.
//
//   MOLOK_CONTACT=<your web page or email> node scripts/fetch-photos.mjs
//
// Wikimedia asks scripts to say who runs them (its User-Agent policy) and
// throttles those that do not, so MOLOK_CONTACT goes into the User-Agent
// header. Without it the download is slow and may stall.
//
// One photo at a time with a pause between them. A 429 from Wikimedia slows it
// to about ten a minute and honours Retry-After. Photos already kept are skipped,
// so it can be stopped and started again.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(process.env.MOLOK_DATA_DIR ?? path.join(ROOT, "data"), "photos");
const CONTACT = process.env.MOLOK_CONTACT?.trim();
const UA = `MolokTriviaGame/1.0 (${CONTACT ? `${CONTACT}; ` : ""}party game photo cache) node/${process.versions.node}`;
if (!CONTACT) console.log("No MOLOK_CONTACT set: Wikimedia may throttle this download.");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { questions } = JSON.parse(readFileSync(path.join(ROOT, "src", "data", "library.json"), "utf8"));
const urls = [...new Set(questions.map((q) => q.img).filter(Boolean))];
const fileFor = (url) => path.join(DIR, createHash("sha1").update(url).digest("hex").slice(0, 24));
const todo = urls.filter((u) => !existsSync(fileFor(u)));
mkdirSync(DIR, { recursive: true });
console.log(`${urls.length} photos, ${urls.length - todo.length} kept already, ${todo.length} to fetch`);

let gap = 1000;
const failed = [];
for (const [i, url] of todo.entries()) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      if (attempt < 2) {
        await sleep(5000);
        continue;
      }
      failed.push(`${url} (${err.message})`);
      break;
    }
    if (res.status === 429 || res.status === 503) {
      const wait = Math.max(Number(res.headers.get("retry-after")) * 1000 || 0, 60_000);
      gap = 6000;
      console.log(`  ${res.status}: waiting ${Math.round(wait / 1000)}s, then about ten a minute`);
      await sleep(wait);
      if (attempt < 5) continue;
    }
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) {
      failed.push(`${url} (${res.status} ${type})`);
      break;
    }
    const body = Buffer.from(await res.arrayBuffer());
    writeFileSync(fileFor(url), body);
    writeFileSync(`${fileFor(url)}.type`, type);
    break;
  }
  if ((i + 1) % 50 === 0) console.log(`  ${i + 1}/${todo.length}`);
  await sleep(gap);
}
console.log(`done; ${failed.length} could not be fetched`);
for (const f of failed) console.log(`  ${f}`);
