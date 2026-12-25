// Builds the photo questions of scripts/data/photos.txt ("which animal is
// this?", "who painted this?", "which country is this in?").
//
//   node scripts/build-photos.mjs
//
// The photo is always the one Wikidata holds for the article's subject (P18),
// so it shows what the answer says. A list with "use: P8972 P154" takes the first
// of those pictures instead (a logo), and "use: P242" the map of a country. Where the list asks for it, Wikidata also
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
    lists.push({ cat, kind, q: null, check: null, use: ["P18"], rows: [] });
  } else if (line.startsWith("q:")) {
    const [ar, en] = line.slice(2).split("|").map((t) => t.trim());
    lists.at(-1).q = { ar, en };
  } else if (line.startsWith("check:")) lists.at(-1).check = line.slice(6).trim();
  else if (line.startsWith("use:")) lists.at(-1).use = line.slice(4).trim().split(/\s+/);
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

// The other pictures a list may use: logos and maps.
const more = load("photo-more.json");
{
  const need = lists.filter((l) => l.use[0] !== "P18").flatMap((l) => l.rows.map((r) => r.title)).filter((t) => facts[t]?.qid && !(t in more));
  for (let i = 0; i < need.length; i += 50) {
    const batch = need.slice(i, i + 50);
    console.log(`  logos and maps: ${i + batch.length} of ${need.length}`);
    const found = await sparql(`SELECT ?item ?p ?v WHERE { VALUES ?item { ${batch.map((t) => `wd:${facts[t].qid}`).join(" ")} } VALUES ?p { wdt:P154 wdt:P8972 wdt:P242 } ?item ?p ?v . }`);
    for (const t of batch) {
      more[t] = {};
      for (const row of found) if (row.item.value.endsWith(`/${facts[t].qid}`)) (more[t][row.p.value.split("/").pop()] ??= []).push(decodeURIComponent(row.v.value.split("/Special:FilePath/")[1] ?? "").replace(/_/g, " "));
    }
    save("photo-more.json", more);
  }
}

const PHOTO = /\.(jpe?g|webp|png|tiff?)$/i;
/** The picture a row uses: for a logo or a map a drawing is what it is. */
const fileFor = (list, title) => (list.use[0] === "P18" ? facts[title]?.P18.find((f) => PHOTO.test(f)) : list.use.flatMap((p) => more[title]?.[p] ?? []).find((f) => PHOTO.test(f) || /\.svg$/i.test(f)));
const thumbs = load("thumbs.json");
{
  const todo = [...new Set(lists.flatMap((l) => l.rows.map((r) => fileFor(l, r.title))).filter((f) => f && !(f in thumbs)))];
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
const ALIKE = [
  ["Alpaca", "Llama"], ["Leopard", "Jaguar"], ["Cheetah", "Leopard"], ["Cheetah", "Jaguar"], ["Asterias", "Sea urchin"], ["Lute", "Oud"], ["Trumpet", "French horn"], ["Tuba", "French horn"], ["Violin", "Cello"], ["Mandolin", "Oud"], ["Flute", "Clarinet"], ["Ruby", "Amethyst"], ["Venus", "Mercury"], ["Mercury", "The Moon"], ["Crocodile", "Komodo dragon"], ["Edvard Munch", "Vincent van Gogh"],
  ["Fiat 124", "Lada Riva"], ["Fiat 124", "Fiat 1300"], ["Manti", "Khinkali"], ["Harpsichord", "Piano"], ["Duck", "Mandarin duck"], ["Cobra", "King cobra"], ["Camel", "Bactrian camel"], ["African buffalo", "Water buffalo"], ["Gazelle", "Impala"], ["Radish", "Turnip"], ["Radish", "Daikon"], ["Shrimp", "Mantis shrimp"], ["Squid", "Cuttlefish"], ["Manatee", "Dugong"], ["Kimono", "Yukata"], ["Fedora", "Panama hat"], ["Tornado", "Waterspout"], ["Judo", "Aikido"], ["Judo", "Karate"], ["Karate", "Taekwondo"], ["Boxing", "Muay Thai"], ["Luge", "Skeleton"], ["Felucca", "Dhow"], ["Enceladus", "Mimas"], ["Ceres", "Mimas"], ["Ceres", "Enceladus"], ["Akita", "Shiba Inu"], ["Greyhound", "Saluki"], ["Ukulele", "Classical guitar"], ["Basketball", "Netball"], ["Rose", "Carnation"], ["Porto", "Lisbon"], ["Crow", "Magpie"], ["Dim sum", "Khinkali"], ["Crêpe", "Dosa"], ["Naan", "Lahmacun"], ["Sashimi", "Gimbap"], ["Quartz", "Halite"], ["Donkey", "Horse"], ["Chess", "Draughts"], ["Go", "Shogi"], ["Microsoft", "Windows"], ["Blue whale", "Sperm whale"], ["Frog", "Glass frog"], ["Frog", "Cane toad"], ["Alligator", "Gharial"],
];
const alike = (a, b) => ALIKE.some(([x, y]) => (a === x && b === y) || (a === y && b === x));

const questions = [];
const checked = {};
const left = [];
const used = new Set(); // one question for each photo: a city's photo may be of its tower
for (const list of lists) {
  const { cat, kind, q, check, rows } = list;
  const answers = [...new Map(rows.map((r) => [loose(r.en), { ar: r.ar, en: r.en }])).values()];
  let kept = 0;
  for (const r of rows) {
    const fact = facts[r.title];
    const file = fact && fileFor(list, r.title);
    const thumb = file && thumbs[file];
    const no = (why) => left.push(`${kind}: ${r.title}: ${why}`);
    if (!fact?.qid) { no("no such article"); continue; }
    if (!thumb) { no("no photo"); continue; }
    if (used.has(file)) { no("photo used already"); continue; }
    if (askedPhotos.has(thumb.url.split("?")[0]) || (!check && list.use[0] === "P18" && askedThings.has(loose(r.en)))) { no("already in pictures.json"); continue; }
    if (TURNED_DOWN.has(r.title)) { no("turned down"); continue; }
    if ((thumb.w < (/^مين د[هي]/.test(q.ar) ? 300 : 400) && !/\.svg$/i.test(file)) || thumb.h / thumb.w < 0.45 || thumb.h / thumb.w > 2.2) { no(`awkward shape ${thumb.w}x${thumb.h}`); continue; }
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
    used.add(file);
    checked[item.id] = { h: hashQuestion(item), at: today, src: [{ wiki: "wd", title: fact.qid, rev: 0, snip: `image (${list.use.join("/")}) = ${file}${check ? `; ${check} = ${r.en}` : ""}` }] };
    kept++;
  }
  console.log(`${cat} ${kind}: ${kept} of ${rows.length}`);
}
questions.sort((a, b) => (a.id < b.id ? -1 : 1));
writeFileSync(path.join(PACKS_DIR, "photos.json"), JSON.stringify({ pack: "photos", about: "Built by scripts/build-photos.mjs from scripts/data/photos.txt and Wikidata. Do not edit by hand.", questions }, null, 1) + "\n");
writeFileSync(path.join(CHECKED_DIR, "photos.json"), JSON.stringify(checked, null, 1) + "\n");
for (const line of left) console.log(`left out  ${line}`);
console.log(`${questions.length} photo questions written to questions/packs/photos.json`);
