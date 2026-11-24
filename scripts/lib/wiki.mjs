// Reading Wikipedia politely: many articles per request, one request at a
// time (even when several scripts run at once), and every article kept in
// scripts/.cache so nothing is fetched twice.
//
// Anonymous scripts may make about 10 requests a minute. No contact address is
// sent unless you set WIKI_CONTACT yourself, which Wikimedia rewards with a
// faster pace:   WIKI_CONTACT="you@example.com" npm run questions:verify

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT, WIKIS } from "./schema.mjs";

const contact = process.env.WIKI_CONTACT?.trim();
const UA = contact ? `MolokTriviaGame/1.0 (${contact})` : "MolokTriviaGame/1.0 (question check script)";
const PACE_MS = contact ? 700 : 6500;
export const CACHE = path.join(ROOT, "scripts", ".cache", "wiki");
const LOCK = path.join(CACHE, ".lock");
const LAST = path.join(CACHE, ".last");
const BATCH = 40;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(CACHE, { recursive: true });

// ---- one request at a time, across every script that is running ----

async function takeTurn() {
  for (;;) {
    try {
      mkdirSync(LOCK);
    } catch {
      // Someone else holds it. A lock older than two minutes was left by a crash.
      try {
        if (Date.now() - statSync(LOCK).mtimeMs > 120_000) rmdirSync(LOCK);
      } catch {
        // it was just released
      }
      await sleep(250 + Math.random() * 250);
      continue;
    }
    let last = 0;
    try {
      last = Number(readFileSync(LAST, "utf8")) || 0;
    } catch {
      // first request ever
    }
    const wait = last + PACE_MS - Date.now();
    if (wait > 0) await sleep(wait);
    return;
  }
}

function endTurn() {
  try {
    writeFileSync(LAST, String(Date.now()));
  } catch {
    // the pace is kept by the next reader's own clock
  }
  try {
    rmdirSync(LOCK);
  } catch {
    // already gone
  }
}

/** One paced request to a Wikimedia API, as JSON. */
export async function apiGet(host, params) {
  for (let attempt = 0; attempt < 10; attempt++) {
    await takeTurn();
    let res;
    try {
      res = await fetch(`https://${host}/w/api.php`, {
        method: "POST",
        headers: { "User-Agent": UA, "Api-User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ format: "json", formatversion: "2", ...params }).toString(),
      });
    } catch {
      endTurn();
      await sleep(4000 * (attempt + 1));
      continue;
    }
    endTurn();
    if (res.status === 429 || res.status === 503) {
      const retry = Number(res.headers.get("retry-after")) || 10 * (attempt + 1);
      console.error(`  Wikipedia asked us to wait ${retry}s`);
      await sleep((retry + 2) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} from ${host}`);
    return await res.json();
  }
  throw new Error(`gave up on ${host}`);
}

// ---- articles ----

const cacheFile = (wiki, title) => path.join(CACHE, wiki, `${createHash("sha1").update(title).digest("hex").slice(0, 20)}.json`);

function readCached(wiki, title) {
  try {
    return JSON.parse(readFileSync(cacheFile(wiki, title), "utf8"));
  } catch {
    return null;
  }
}

function writeCached(wiki, title, page) {
  mkdirSync(path.join(CACHE, wiki), { recursive: true });
  writeFileSync(cacheFile(wiki, title), JSON.stringify(page));
}

/**
 * Fetches articles, 40 to a request. `wanted` is a list of [wiki, title].
 * Returns a Map keyed "wiki:title" → { title, rev, text } or { missing: true }.
 */
export async function getPages(wanted, { log = () => {} } = {}) {
  const pages = new Map();
  const todo = new Map(); // wiki → titles still to fetch
  for (const [wiki, title] of wanted) {
    const key = `${wiki}:${title}`;
    if (pages.has(key)) continue;
    const hit = readCached(wiki, title);
    if (hit) pages.set(key, hit);
    else {
      pages.set(key, null);
      if (!todo.has(wiki)) todo.set(wiki, []);
      todo.get(wiki).push(title);
    }
  }

  for (const [wiki, titles] of todo) {
    const host = WIKIS[wiki];
    let queue = [...new Set(titles)];
    let size = BATCH;
    while (queue.length) {
      const batch = queue.slice(0, size);
      log(`  reading ${batch.length} article${batch.length > 1 ? "s" : ""} from ${host} (${queue.length - batch.length} more after this)`);
      const data = await apiGet(host, { action: "query", prop: "revisions", rvprop: "ids|content", rvslots: "main", redirects: "1", titles: batch.join("|") });
      const renamed = new Map(); // what we asked for → what the wiki calls it
      for (const step of [...(data.query?.normalized ?? []), ...(data.query?.redirects ?? [])]) renamed.set(step.from, step.to);
      const follow = (title) => {
        let seen = 0;
        while (renamed.has(title) && seen++ < 5) title = renamed.get(title);
        return title;
      };
      const byTitle = new Map((data.query?.pages ?? []).map((p) => [p.title, p]));
      const left = [];
      for (const title of batch) {
        const page = byTitle.get(follow(title));
        if (!page || page.missing || page.invalid) {
          const gone = { missing: true };
          writeCached(wiki, title, gone);
          pages.set(`${wiki}:${title}`, gone);
        } else if (!page.revisions) {
          left.push(title); // the answer was cut short; ask again
        } else {
          const found = { title: page.title, rev: page.revisions[0].revid, text: page.revisions[0].slots.main.content };
          writeCached(wiki, title, found);
          pages.set(`${wiki}:${title}`, found);
        }
      }
      queue = [...left, ...queue.slice(size)];
      // A cut-short answer means the batch was too heavy: ask for fewer next time.
      if (left.length) size = Math.max(1, Math.min(size, Math.ceil(left.length / 2)));
    }
  }
  return pages;
}

// ---- matching evidence against an article ----

/** Wikitext boiled down to plain lowercase words and numbers, in either language. */
export function plain(text) {
  return String(text)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<ref[^>/]*\/>/gi, " ")
    .replace(/<ref[\s\S]*?<\/ref>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&ndash;|&mdash;/g, " ")
    .normalize("NFKD")
    .replace(/[̀-ًͯ-ٰٟـ‎‏]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/(\d)[,٬](?=\d{3}\b)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const WINDOW = 500;

/**
 * Looks for every piece of evidence close together in an article.
 * Returns { ok, snippet } or { ok: false, missing: [...], apart }.
 */
export function findEvidence(articleText, evidence, window = WINDOW) {
  const text = plain(articleText);
  const tokens = evidence.map(plain);
  const hits = [];
  const missing = [];
  tokens.forEach((token, t) => {
    let from = 0;
    let found = false;
    for (;;) {
      const at = text.indexOf(token, from);
      if (at < 0) break;
      hits.push({ at, end: at + token.length, t });
      found = true;
      from = at + 1;
    }
    if (!found) missing.push(evidence[t]);
  });
  if (missing.length) return { ok: false, missing, apart: 0 };

  // The shortest stretch of text that holds one of each.
  hits.sort((a, b) => a.at - b.at);
  const count = new Array(tokens.length).fill(0);
  let have = 0;
  let best = null;
  let left = 0;
  for (let right = 0; right < hits.length; right++) {
    if (count[hits[right].t]++ === 0) have++;
    while (have === tokens.length) {
      const end = Math.max(...hits.slice(left, right + 1).map((h) => h.end));
      const span = end - hits[left].at;
      if (!best || span < best.span) best = { span, from: hits[left].at, to: end };
      if (--count[hits[left].t] === 0) have--;
      left++;
    }
  }
  if (!best || best.span > window) return { ok: false, missing: [], apart: best?.span ?? 0 };
  const from = Math.max(0, best.from - 50);
  const to = Math.min(text.length, best.to + 50);
  return { ok: true, snippet: text.slice(from, to).slice(0, 420) };
}

/** Up to `max` places where `term` appears, each with the words around it. */
export function snippets(articleText, term, max = 3, around = 170) {
  const text = plain(articleText);
  const token = plain(term);
  const out = [];
  let from = 0;
  while (out.length < max) {
    const at = text.indexOf(token, from);
    if (at < 0) break;
    out.push(text.slice(Math.max(0, at - around), at + token.length + around));
    from = at + token.length + around;
  }
  return out;
}

/** One paced question to Wikidata's query service. Returns the result rows. */
export async function sparql(query) {
  for (let attempt = 0; attempt < 8; attempt++) {
    await takeTurn();
    let res;
    try {
      res = await fetch("https://query.wikidata.org/sparql", {
        method: "POST",
        headers: { "User-Agent": UA, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ query }).toString(),
      });
    } catch {
      endTurn();
      await sleep(5000 * (attempt + 1));
      continue;
    }
    endTurn();
    if (res.status === 429 || res.status >= 500) {
      const retry = Number(res.headers.get("retry-after")) || 15 * (attempt + 1);
      console.error(`  Wikidata asked us to wait ${retry}s`);
      await sleep((retry + 2) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} from Wikidata: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()).results.bindings;
  }
  throw new Error("gave up on Wikidata");
}
