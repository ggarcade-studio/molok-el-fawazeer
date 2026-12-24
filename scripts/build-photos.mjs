// Builds the photo questions of scripts/data/photos.txt ("which animal is
// this?", "who painted this?", "which country is this in?").
//
//   node scripts/build-photos.mjs
//
// The photo is always the one Wikidata holds for the article's subject (P18),
// so it shows what the answer says. Where the list asks for it, Wikidata also
// has to name the same painter or country. Everything read is kept in
// scripts/.cache, so a second run asks for nothing.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CHECKED_DIR, hashQuestion, loose, PACKS_DIR, ROOT, validateQuestion } from "./lib/schema.mjs";
import { apiGet, CACHE, sparql } from "./lib/wiki.mjs";

const STORE = path.join(CACHE, "..", "pictures");
mkdirSync(STORE, { recursive: true });
const load = (name) => {
  try {
    return JSON.parse(readFileSync(path.join(STORE, name), "utf8"));
  } catch {
    return {};
  }
};
const save = (name, data) => writeFileSync(path.join(STORE, name), JSON.stringify(data));
const today = new Date().toISOString().slice(0, 10);

// ---- 1. the list ----

const lists = [];
for (const raw of readFileSync(path.join(ROOT, "scripts", "data", "photos.txt"), "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || (line.startsWith("#") && !line.startsWith("##"))) continue;
  if (line.startsWith("##")) {
    const [cat, kind] = line.slice(2).trim().split(/\s+/);
    lists.push({ cat, kind, q: null, check: null, rows: [] });
  } else if (line.startsWith("q:")) {
    const [ar, en] = line.slice(2).split("|").map((t) => t.trim());
    lists.at(-1).q = { ar, en };
  } else if (line.startsWith("check:")) lists.at(-1).check = line.slice(6).trim();
  else {
    const [d, ar, en, title, name] = line.split("|").map((t) => t.trim());
    lists.at(-1).rows.push({ d: Number(d), ar, en, title: title || en, name });
  }
}
const rows = lists.flatMap((l) => l.rows);

// ---- 2. Wikidata's entry for each article, its photo, its painter and country ----

const facts = load("photo-facts.json");
{
  const todo = [...new Set(rows.map((r) => r.title))].filter((t) => !(t in facts));
  for (let i = 0; i < todo.length; i += 50) {
    const batch = todo.slice(i, i + 50);
    console.log(`  Wikidata ids: ${i + batch.length} of ${todo.length}`);
    const data = await apiGet("en.wikipedia.org", { action: "query", prop: "pageprops", ppprop: "wikibase_item", redirects: "1", titles: batch.join("|") });
    const renamed = new Map([...(data.query?.normalized ?? []), ...(data.query?.redirects ?? [])].map((s) => [s.from, s.to]));
    const follow = (t) => {
      for (let hops = 0; renamed.has(t) && hops < 5; hops++) t = renamed.get(t);
      return t;
    };
    const byTitle = new Map((data.query?.pages ?? []).map((p) => [p.title, p.pageprops?.wikibase_item ?? null]));
    const ids = new Map(batch.map((t) => [t, byTitle.get(follow(t)) ?? null]));
    const wanted = [...new Set([...ids.values()].filter(Boolean))];
    const found = await sparql(`
      SELECT ?item ?p ?v ?label WHERE {
        VALUES ?item { ${wanted.map((q) => `wd:${q}`).join(" ")} }
        VALUES ?p { wdt:P18 wdt:P170 wdt:P17 }
        ?item ?p ?v .
        OPTIONAL { ?v rdfs:label ?label . FILTER(LANG(?label) = "en") }
      }`);
    for (const [title, qid] of ids) {
      facts[title] = { qid, P18: [], P170: [], P17: [] };
      for (const row of found) {
        if (!qid || !row.item.value.endsWith(`/${qid}`)) continue;
        const p = row.p.value.split("/").pop();
        facts[title][p].push(p === "P18" ? decodeURIComponent(row.v.value.split("/Special:FilePath/")[1] ?? "").replace(/_/g, " ") : (row.label?.value ?? ""));
      }
    }
    save("photo-facts.json", facts);
  }
}

const PHOTO = /\.(jpe?g|webp|png|tiff?)$/i;
const thumbs = load("thumbs.json");
{
  const todo = [...new Set(rows.map((r) => facts[r.title]?.P18.find((f) => PHOTO.test(f))).filter((f) => f && !(f in thumbs)))];
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40);
    console.log(`  photo addresses: ${i + batch.length} of ${todo.length}`);
    const data = await apiGet("commons.wikimedia.org", { action: "query", prop: "imageinfo", iiprop: "url|size", iiurlwidth: "500", titles: batch.map((f) => `File:${f}`).join("|") });
    const renamed = new Map((data.query?.normalized ?? []).map((s) => [s.from, s.to]));
    const byTitle = new Map((data.query?.pages ?? []).map((p) => [p.title, p.imageinfo?.[0] ?? null]));
    for (const file of batch) {
      const info = byTitle.get(renamed.get(`File:${file}`) ?? `File:${file}`);
      thumbs[file] = info?.thumburl ? { url: info.thumburl, w: info.width, h: info.height } : null;
    }
    save("thumbs.json", thumbs);
  }
}

// ---- 3. the questions ----

const dice = (text) => [...text].reduce((h, c) => (Math.imul(h ^ c.codePointAt(0), 16777619)) >>> 0, 2166136261);
const slug = (text) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const SAME = { "czech republic": "czechia", "united arab emirates": "united arab emirates", china: "people s republic of china", "hokusai": "katsushika hokusai" };
// Photos looked at by hand and turned down: too small a subject, a drawing, or one that gives the answer in writing.
const TURNED_DOWN = new Set(readFileSync(path.join(ROOT, "scripts", "data", "photos-no.txt"), "utf8").split(/\r?\n/).map((t) => t.trim()).filter((t) => t && !t.startsWith("#")));

// Already asked by scripts/build-pictures.mjs: the same photo, or the same thing under another photo.
const asked = JSON.parse(readFileSync(path.join(PACKS_DIR, "pictures.json"), "utf8")).questions;
const askedPhotos = new Set(asked.map((q) => q.img.split("?")[0]));
const askedThings = new Set(asked.map((q) => loose(q.a.en)));

// Too alike in a photo to be offered side by side.
const ALIKE = [["Alpaca", "Llama"], ["Leopard", "Jaguar"], ["Cheetah", "Leopard"], ["Cheetah", "Jaguar"], ["Asterias", "Sea urchin"], ["Lute", "Oud"], ["Trumpet", "French horn"], ["Tuba", "French horn"], ["Violin", "Cello"], ["Mandolin", "Oud"], ["Flute", "Clarinet"], ["Ruby", "Amethyst"], ["Venus", "Mercury"], ["Mercury", "The Moon"], ["Crocodile", "Komodo dragon"], ["Edvard Munch", "Vincent van Gogh"]];
const alike = (a, b) => ALIKE.some(([x, y]) => (a === x && b === y) || (a === y && b === x));

const questions = [];
const checked = {};
const left = [];
for (const { cat, kind, q, check, rows } of lists) {
  const answers = [...new Map(rows.map((r) => [loose(r.en), { ar: r.ar, en: r.en }])).values()];
  let kept = 0;
  for (const r of rows) {
    const fact = facts[r.title];
    const file = fact?.P18.find((f) => PHOTO.test(f));
    const thumb = file && thumbs[file];
    const no = (why) => left.push(`${kind}: ${r.title}: ${why}`);
    if (!fact?.qid) { no("no such article"); continue; }
    if (!thumb) { no("no photo"); continue; }
    if (askedPhotos.has(thumb.url.split("?")[0]) || (!check && askedThings.has(loose(r.en)))) { no("already in pictures.json"); continue; }
    if (TURNED_DOWN.has(r.title)) { no("turned down"); continue; }
    if (thumb.w < 400 || thumb.h / thumb.w < 0.45 || thumb.h / thumb.w > 2.2) { no(`awkward shape ${thumb.w}x${thumb.h}`); continue; }
    if (check) {
      const said = fact[check].map(loose);
      const want = loose(r.en);
      if (!said.some((s) => s === want || s.includes(want) || s === SAME[want])) { no(`Wikidata says ${fact[check].join(", ") || "nothing"}, not ${r.en}`); continue; }
    }
    const wrong = answers.filter((a) => loose(a.en) !== loose(r.en) && loose(a.ar) !== loose(r.ar) && !alike(a.en, r.en)).sort((a, b) => dice(r.title + a.en) - dice(r.title + b.en)).slice(0, 3);
    const thing = r.title.replace(/\s*\([^)]*\)$/, "");
    const item = {
      id: `photos-${kind}-${slug(r.title)}`,
      cat,
      d: r.d,
      type: "pic",
      kind,
      img: thumb.url,
      q,
      a: { ar: r.ar, en: r.en },
      x: wrong,
      ...(r.name ? { note: { ar: `${r.name}.`, en: `${thing}.` } } : {}),
      src: [{ wiki: "wd", title: fact.qid }],
    };
    const problems = validateQuestion(item, "photos");
    if (problems.length) { no(problems[0]); continue; }
    questions.push(item);
    checked[item.id] = { h: hashQuestion(item), at: today, src: [{ wiki: "wd", title: fact.qid, rev: 0, snip: `image (P18) = ${file}${check ? `; ${check} = ${r.en}` : ""}` }] };
    kept++;
  }
  console.log(`${cat} ${kind}: ${kept} of ${rows.length}`);
}
questions.sort((a, b) => (a.id < b.id ? -1 : 1));
writeFileSync(path.join(PACKS_DIR, "photos.json"), JSON.stringify({ pack: "photos", about: "Built by scripts/build-photos.mjs from scripts/data/photos.txt and Wikidata. Do not edit by hand.", questions }, null, 1) + "\n");
writeFileSync(path.join(CHECKED_DIR, "photos.json"), JSON.stringify(checked, null, 1) + "\n");
for (const line of left) console.log(`left out  ${line}`);
console.log(`${questions.length} photo questions written to questions/packs/photos.json`);
