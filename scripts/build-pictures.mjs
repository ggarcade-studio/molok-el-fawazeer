// Builds the picture questions ("who is this?", "which landmark is this?",
// "what dish is this?") from the topic list in scripts/data/topics.json: the
// 4,125 Wikipedia topics, with photos, gathered for the higher-or-lower game.
//
//   npm run questions:pictures
//
// A topic becomes a question only if Wikidata agrees with it twice over:
//  - what it is (a person and their trade, a city, a landmark, a dish), which
//    also picks the wrong answers: the same kind of thing, the same gender for
//    people, from the same part of the world and about as well known;
//  - its photo: the picture on the Wikipedia article must be the very image
//    Wikidata holds for that subject, so a logo or a crowd scene never slips in.
//
// The result is questions/packs/pictures.json with its check record. It asks
// Wikimedia about 200 questions the first time (one at a time, cached in
// scripts/.cache), and nothing after that.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CHECKED_DIR, hashQuestion, LIMITS, PACKS_DIR, ROOT, validateQuestion } from "./lib/schema.mjs";
import { apiGet, CACHE, sparql } from "./lib/wiki.mjs";

const topics = JSON.parse(readFileSync(path.join(ROOT, "scripts", "data", "topics.json"), "utf8"));
const STORE = path.join(CACHE, "..", "pictures");
mkdirSync(STORE, { recursive: true });
const today = new Date().toISOString().slice(0, 10);

const load = (name) => {
  try {
    return JSON.parse(readFileSync(path.join(STORE, name), "utf8"));
  } catch {
    return {};
  }
};
const save = (name, data) => writeFileSync(path.join(STORE, name), JSON.stringify(data));

/** The file name inside a Wikimedia thumbnail address, as Commons spells it. */
function fileOf(url) {
  const match = decodeURIComponent(url.split("?")[0]).match(/\/thumb\/[0-9a-f]\/[0-9a-f]{2}\/([^/]+)\//);
  return match ? match[1].replace(/_/g, " ") : null;
}

// ---- 1. candidates: a free photo (on Commons, not a drawing) and a name in both languages ----

const PHOTO = /\.(jpe?g|webp)$/i; // PNG and SVG are mostly logos, crests and maps
const candidates = topics.filter((t) => {
  if (!t.ar || !t.en) return false;
  if (!["stars", "sports", "places", "food", "culture"].includes(t.c)) return false;
  return t.ar.length <= LIMITS.option && t.en.length <= LIMITS.option;
});
console.log(`${candidates.length} topics have a name in both languages`);

/** The article's own photo, if it is a free one on Commons. A local upload is usually a non-free poster or logo. */
const leadPhoto = (t) => {
  if (!t.img || !t.img.includes("/wikipedia/commons/")) return null;
  const file = fileOf(t.img);
  return file && PHOTO.test(file) ? file : null;
};

// ---- 2. each topic's Wikidata id ----

const qids = load("qids.json");
{
  const todo = candidates.filter((t) => !(t.en in qids)).map((t) => t.en);
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40);
    console.log(`  Wikidata ids: ${i + batch.length} of ${todo.length}`);
    const data = await apiGet("en.wikipedia.org", { action: "query", prop: "pageprops", ppprop: "wikibase_item", redirects: "1", titles: batch.join("|") });
    const renamed = new Map();
    for (const step of [...(data.query?.normalized ?? []), ...(data.query?.redirects ?? [])]) renamed.set(step.from, step.to);
    const follow = (title) => {
      let hops = 0;
      while (renamed.has(title) && hops++ < 5) title = renamed.get(title);
      return title;
    };
    const byTitle = new Map((data.query?.pages ?? []).map((p) => [p.title, p.pageprops?.wikibase_item ?? null]));
    for (const title of batch) qids[title] = byTitle.get(follow(title)) ?? null;
    save("qids.json", qids);
  }
}

// ---- 3. what Wikidata says each one is ----

const facts = load("facts.json");
{
  const todo = [...new Set(candidates.map((t) => qids[t.en]).filter((q) => q && !(q in facts)))];
  for (let i = 0; i < todo.length; i += 150) {
    const batch = todo.slice(i, i + 150);
    console.log(`  Wikidata facts: ${i + batch.length} of ${todo.length}`);
    const rows = await sparql(`
      SELECT ?item ?p ?v WHERE {
        VALUES ?item { ${batch.map((q) => `wd:${q}`).join(" ")} }
        VALUES ?p { wdt:P31 wdt:P21 wdt:P18 wdt:P106 }
        ?item ?p ?v .
      }`);
    for (const q of batch) facts[q] = { is: [], gender: null, images: [], jobs: [] };
    for (const row of rows) {
      const q = row.item.value.split("/").pop();
      const prop = row.p.value.split("/").pop();
      const value = row.v.value;
      const id = value.split("/").pop();
      if (prop === "P31") facts[q].is.push(id);
      else if (prop === "P21") facts[q].gender = id;
      else if (prop === "P106") facts[q].jobs.push(id);
      else if (prop === "P18") facts[q].images.push(decodeURIComponent(value.split("/Special:FilePath/")[1] ?? "").replace(/_/g, " "));
    }
    save("facts.json", facts);
  }
}

// ---- 4. sort them into kinds ----

const MALE = "Q6581097";
const FEMALE = "Q6581072";
const JOBS = { footballer: ["Q937857"] };
const CITY = ["Q515", "Q1549591", "Q5119", "Q1637706", "Q174844", "Q200250", "Q208511", "Q3957", "Q15284", "Q1093829", "Q902814", "Q133442", "Q702492", "Q747074", "Q484170", "Q2264924", "Q7930989", "Q51929311", "Q1066984", "Q15221373", "Q2974842", "Q21518270", "Q1907114", "Q12813115"];
const COUNTRY = ["Q6256", "Q3624078", "Q7275", "Q35657", "Q5107", "Q82794", "Q10864048", "Q34876", "Q107390", "Q15310171", "Q23442", "Q33837", "Q9430", "Q165", "Q4022", "Q8502", "Q46831", "Q8514"];

// What a person is known for, read from Wikipedia's one-line description
// ("Egyptian actor and singer (born 1940)"). Wikidata lists every trade a
// person ever had (Henry VIII as a composer, Shakespeare as an actor), so the
// description decides, and whichever trade it names first wins.
const TRADES = [
  ["footballer", /\bfootballer\b|soccer player/],
  ["coach", /football (manager|coach)|\bcoach\b/],
  ["athlete", /tennis|basketball|boxer|racing driver|formula one|swimmer|sprinter|\bathlete|wrestler|martial artist|golfer|cricketer|chess|cyclist|gymnast|handball|squash|weightlifter|\brunner|skier|skater|fencer|judoka|olympic/],
  ["singer", /singer|rapper|musician|songwriter|composer|vocalist|pianist|guitarist|drummer|\bdj\b/],
  ["actor", /\bactor|actress|comedian|filmmaker|film director|presenter|television host|entertainer/],
  ["leader", /president|\bking\b|\bqueen\b|prime minister|politician|emperor|pharaoh|sultan|caliph|\bruler|monarch|statesman|\bgeneral\b|dictator|chancellor|revolutionary|military (leader|commander|officer)|\bemir\b|conqueror/],
  ["figure", /writer|novelist|\bpoet|playwright|\bauthor|physicist|scientist|mathematician|astronomer|chemist|inventor|biologist|philosopher|painter|sculptor|explorer|economist|architect|physician|polymath|naturalist|psychologist/],
];
// Places and foods whose photo could not be "it": whole regions, seas and rivers, businesses.
const NOT_A_SIGHT = /planet|natural satellite|\bstar\b|galaxy|solar system|\bpole\b|southernmost|northernmost|country|sovereign|continent|region|governorate|province|\bstate\b|emirate|\bgulf\b|\bsea\b|ocean|\briver|desert|\breef|strait|peninsula|\blake\b|mountain|\bisland|canal|valley|plateau|\bbay\b|archipelago|district|neighbou?rhood|street|airport|university|company|airline|\bclub\b/;
const NOT_A_DISH = /restaurant|chain|company|brand|corporation|franchise|manufacturer|cuisine|retailer|\bstore\b/;
const NOT_A_PHOTO = /satellite|\bmap\b|nasa|modis|landsat|from space|locator|orthographic|relief|\biss\d|logo|flag|coat of arms|emblem|diagram/i;

function kindOf(topic, fact) {
  const about = (topic.den ?? "").toLowerCase();
  if (fact.is.includes("Q5")) {
    if (fact.gender !== MALE && fact.gender !== FEMALE) return null;
    let trade = null;
    let first = Infinity;
    for (const [name, words] of TRADES) {
      const at = about.search(words);
      if (at >= 0 && at < first) [trade, first] = [name, at];
    }
    // Wikidata has to agree, where it has a clear say.
    if (trade === "footballer" && !fact.jobs.some((j) => JOBS.footballer.includes(j))) return null;
    if (!trade) return null;
    const gender = fact.gender === MALE ? "m" : "f";
    if (trade !== "leader" && trade !== "figure") return `${trade}:${gender}`;
    // Rulers and thinkers: the ancients are never offered beside the moderns.
    const year = Number((about.match(/\b(1[0-9]{3}|20[0-9]{2})\b/) ?? [])[1] ?? 0);
    return `${trade}:${gender}:${year >= 1850 && !/\bbc\b/.test(about) ? "modern" : "old"}`;
  }
  if (topic.c === "food") return NOT_A_DISH.test(about) ? null : "food";
  if (topic.c === "places") {
    if (fact.is.some((i) => COUNTRY.includes(i))) return null;
    if (fact.is.some((i) => CITY.includes(i)) || /\b(city|capital|town|metropolis)\b/.test(about)) return "city";
    return NOT_A_SIGHT.test(about) ? null : "landmark";
  }
  return null;
}

// The photo is always one Wikidata holds for the subject: the article's own
// photo when the two agree, otherwise Wikidata's, at a size Commons will serve.
const thumbs = load("thumbs.json");
const chosen = new Map(); // topic id → { kind, file, url }
{
  const wanted = [];
  for (const topic of candidates) {
    const fact = facts[qids[topic.en]];
    if (!fact) continue;
    const kind = kindOf(topic, fact);
    if (!kind) continue;
    const lead = leadPhoto(topic);
    if (lead && NOT_A_PHOTO.test(lead)) continue;
    if (lead && fact.images.includes(lead)) chosen.set(topic.id, { kind, file: lead, url: topic.img.split("?")[0] });
    else {
      const file = fact.images.find((f) => PHOTO.test(f) && !NOT_A_PHOTO.test(f));
      if (!file) continue;
      chosen.set(topic.id, { kind, file, url: null });
      if (!(file in thumbs)) wanted.push(file);
    }
  }
  for (let i = 0; i < wanted.length; i += 40) {
    const batch = wanted.slice(i, i + 40);
    console.log(`  photo addresses: ${i + batch.length} of ${wanted.length}`);
    const data = await apiGet("commons.wikimedia.org", { action: "query", prop: "imageinfo", iiprop: "url|size", iiurlwidth: "500", titles: batch.map((f) => `File:${f}`).join("|") });
    const renamed = new Map((data.query?.normalized ?? []).map((step) => [step.from, step.to]));
    const byTitle = new Map((data.query?.pages ?? []).map((p) => [p.title, p.imageinfo?.[0] ?? null]));
    for (const file of batch) {
      const info = byTitle.get(renamed.get(`File:${file}`) ?? `File:${file}`);
      thumbs[file] = info?.thumburl ? { url: info.thumburl, w: info.width, h: info.height } : null;
    }
    save("thumbs.json", thumbs);
  }
}

const pool = [];
const skipped = { noWikidata: 0, noPhoto: 0, noKind: 0 };
for (const topic of candidates) {
  const qid = qids[topic.en];
  const fact = qid ? facts[qid] : null;
  if (!fact) {
    skipped.noWikidata++;
    continue;
  }
  const pick = chosen.get(topic.id);
  if (!pick) {
    if (kindOf(topic, fact)) skipped.noPhoto++;
    else skipped.noKind++;
    continue;
  }
  let url = pick.url;
  if (!url) {
    // Too small to fill a phone, or a strip too wide or too tall to read.
    const thumb = thumbs[pick.file];
    if (!thumb || thumb.w < 400 || thumb.h / thumb.w < 0.45 || thumb.h / thumb.w > 2.2) {
      skipped.noPhoto++;
      continue;
    }
    url = thumb.url;
  }
  pool.push({ topic, qid, kind: pick.kind, file: pick.file, url, group: `${pick.kind}/${topic.o}` });
}
console.log(`${pool.length} have a confirmed photo and a kind (${skipped.noPhoto} without a usable photo, ${skipped.noKind} of no usable kind, ${skipped.noWikidata} not on Wikidata)`);

// ---- 5. write the questions ----

const ASK = {
  m: { ar: "مين ده؟", en: "Who is this?" },
  f: { ar: "مين دي؟", en: "Who is this?" },
  food: { ar: "إيه الأكلة دي؟", en: "What food is this?" },
  city: { ar: "أنهي مدينة دي؟", en: "Which city is this?" },
  landmark: { ar: "إيه المكان ده؟", en: "What place is this?" },
};
const CATEGORY = {
  footballer: { arab: "a-football", global: "w-football" },
  athlete: { arab: "w-sport", global: "w-sport" },
  singer: { arab: "a-music", global: "w-music" },
  actor: { arab: "a-film", global: "w-film" },
  coach: { arab: "a-football", global: "w-football" },
  leader: { arab: "a-history", global: "w-history" },
  figure: { arab: "a-life", global: "w-general" },
  food: { arab: "a-food", global: "a-food" },
  city: { arab: "a-geo", global: "w-geo" },
  landmark: { arab: "a-geo", global: "w-geo" },
};

/** A fixed pseudo-random number from a string, so a rebuild writes the same questions. */
const dice = (text) => parseInt(createHash("sha1").update(text).digest("hex").slice(0, 8), 16) / 0xffffffff;
const loose = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The most questions any one kind may contribute (say, world dishes). */
const PER_KIND = 70;
const PER_KIND_OF = { city: 40, food: 60 };

const groups = new Map();
for (const entry of pool) {
  if (!groups.has(entry.group)) groups.set(entry.group, []);
  groups.get(entry.group).push(entry);
}

const questions = [];
const checked = {};
const table = {};
for (const [group, members] of groups) {
  // Best known first. A group too small to offer three good wrong answers is left out.
  members.sort((a, b) => b.topic.v - a.topic.v);
  if (members.length < 8) continue;
  members.forEach((entry, rank) => {
    const { topic, qid, kind, file, url } = entry;
    // Only the best known of each kind are asked: the rest are too obscure to be
    // fun (they still serve as wrong answers), and no kind should swamp its category.
    const asked = Math.min(PER_KIND_OF[kind] ?? PER_KIND, Math.ceil(members.length * 0.9));
    if (rank >= asked || topic.v < 1500) return;
    // Difficulty is fame among the ones that are asked.
    const share = rank / asked;
    const d = share < 0.4 ? 1 : share < 0.75 ? 2 : 3;

    // Wrong answers: neighbours in fame, shuffled, never the same name twice.
    const near = members
      .map((other, at) => ({ other, gap: Math.abs(at - rank) }))
      .filter(({ other, gap }) => gap > 0 && gap <= 14 && loose(other.topic.en) !== loose(topic.en) && loose(other.topic.ar) !== loose(topic.ar))
      .sort((a, b) => dice(topic.id + a.other.topic.id) - dice(topic.id + b.other.topic.id));
    const wrong = [];
    for (const { other } of near) {
      if (wrong.some((w) => loose(w.en) === loose(other.topic.en) || loose(w.ar) === loose(other.topic.ar))) continue;
      wrong.push({ ar: other.topic.ar, en: other.topic.en });
      if (wrong.length === 3) break;
    }
    if (wrong.length < 3) return;

    const [trade, gender] = kind.split(":");
    const q = {
      id: `pictures-${topic.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
      cat: CATEGORY[trade][topic.o],
      d,
      type: "pic",
      kind: trade,
      img: url,
      q: ASK[gender ?? trade],
      a: { ar: topic.ar, en: topic.en },
      x: wrong,
      src: [{ wiki: "wd", title: qid }],
    };
    const problems = validateQuestion(q, "pictures");
    if (problems.length) return console.log(`  left out ${q.id}: ${problems[0]}`);
    questions.push(q);
    checked[q.id] = { h: hashQuestion(q), at: today, src: [{ wiki: "wd", title: qid, rev: 0, snip: `image (P18) = ${file}` }] };
    table[group] = (table[group] ?? 0) + 1;
  });
}

// ---- 6. flags: every UN member state, and Palestine, straight from Wikidata ----

const flagData = load("flags.json");
if (!flagData.rows) {
  console.log("  Wikidata: the flags of the world");
  flagData.rows = await sparql(`
    SELECT ?c ?flag ?en ?ar ?links (GROUP_CONCAT(DISTINCT ?cont; separator=" ") AS ?conts) ?arab WHERE {
      { ?c wdt:P463 wd:Q1065 } UNION { VALUES ?c { wd:Q219060 } }
      FILTER NOT EXISTS { ?c wdt:P576 ?gone }
      ?c wdt:P41 ?flag; wikibase:sitelinks ?links.
      ?enArticle schema:about ?c; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?en.
      ?arArticle schema:about ?c; schema:isPartOf <https://ar.wikipedia.org/>; schema:name ?ar.
      OPTIONAL { ?c wdt:P30 ?cont }
      BIND(EXISTS { ?c wdt:P463 wd:Q7172 } AS ?arab)
    } GROUP BY ?c ?flag ?en ?ar ?links ?arab`);
  save("flags.json", flagData);
}

// Article titles that read oddly as an answer.
const COUNTRY_NAMES = {
  "Kingdom of the Netherlands": { en: "Netherlands", ar: "هولندا" },
  "Republic of Ireland": { en: "Ireland", ar: "أيرلندا" },
  "Danish Realm": { en: "Denmark", ar: "الدنمارك" },
  "State of Palestine": { en: "Palestine", ar: "فلسطين" },
  Palestine: { en: "Palestine", ar: "فلسطين" },
};
// Wikidata still lists the seat Taiwan held until 1971; the rule here is today's members.
const NOT_MEMBERS = new Set(["Q865"]);
const countries = new Map();
for (const row of flagData.rows) {
  const qid = row.c.value.split("/").pop();
  if (NOT_MEMBERS.has(qid)) continue;
  const file = decodeURIComponent(row.flag.value.split("/Special:FilePath/")[1] ?? "").replace(/_/g, " ");
  const bare = (title) => title.replace(/\s*\([^)]*\)$/, "");
  const named = COUNTRY_NAMES[row.en.value] ?? { en: bare(row.en.value), ar: bare(row.ar.value) };
  const entry = countries.get(qid) ?? { qid, files: new Set(), ...named, links: Number(row.links.value), conts: new Set((row.conts?.value ?? "").split(" ").filter(Boolean).map((u) => u.split("/").pop())), arab: row.arab.value === "true" };
  entry.files.add(file);
  countries.set(qid, entry);
}
// A country with two current flags on Wikidata is left out: which one would be "it"?
const oneFlag = [...countries.values()].filter((c) => {
  if (c.files.size === 1) return c.en.length <= LIMITS.option && c.ar.length <= LIMITS.option;
  console.log(`  no flag question for ${c.en}: Wikidata lists ${c.files.size} flags`);
  return false;
});
// Two entries sharing a flag (a kingdom and its main country): keep the better known.
const byFlag = new Map();
for (const c of oneFlag) {
  c.file = [...c.files][0];
  const other = byFlag.get(c.file);
  if (!other || c.links > other.links) byFlag.set(c.file, c);
}
const flags = [...byFlag.values()].sort((a, b) => b.links - a.links);
// Near copies are never offered side by side: that would be a trick, not a question.
const TWINS = [
  ["Chad", "Romania"],
  ["Indonesia", "Monaco"],
  ["Luxembourg", "Netherlands"],
  ["Ireland", "Ivory Coast"],
  ["Jordan", "Palestine"],
  ["Australia", "New Zealand"],
];
const twins = (a, b) => TWINS.some(([x, y]) => (a.en === x && b.en === y) || (a.en === y && b.en === x));
const neighbours = (a, b) => (a.arab && b.arab) || (!a.arab && !b.arab && [...a.conts].some((c) => b.conts.has(c)));

flags.forEach((country, rank) => {
  const share = rank / flags.length;
  const d = share < 0.35 ? 1 : share < 0.7 ? 2 : 3;
  // Wrong answers: from the same part of the world (Arab flags against Arab flags), close in fame.
  const near = flags
    .map((other, at) => ({ other, gap: Math.abs(at - rank) }))
    .filter(({ other }) => other !== country && neighbours(country, other) && !twins(country, other))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 12)
    .sort((a, b) => dice(country.qid + a.other.qid) - dice(country.qid + b.other.qid));
  if (near.length < 3) return console.log(`  no flag question for ${country.en}: too few neighbours to choose from`);
  const q = {
    id: `pictures-flag-${country.en.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
    cat: "w-flags",
    d,
    type: "pic",
    kind: "flag",
    img: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(country.file.replace(/ /g, "_"))}?width=500`,
    q: { ar: "علم أنهي دولة ده؟", en: "Which country's flag is this?" },
    a: { ar: country.ar, en: country.en },
    x: near.slice(0, 3).map(({ other }) => ({ ar: other.ar, en: other.en })),
    src: [{ wiki: "wd", title: country.qid }],
  };
  const problems = validateQuestion(q, "pictures");
  if (problems.length) return console.log(`  left out ${q.id}: ${problems[0]}`);
  questions.push(q);
  checked[q.id] = { h: hashQuestion(q), at: today, src: [{ wiki: "wd", title: country.qid, rev: 0, snip: `flag image (P41) = ${country.file}` }] };
  table["flag"] = (table["flag"] ?? 0) + 1;
});

questions.sort((a, b) => (a.id < b.id ? -1 : 1));
writeFileSync(path.join(PACKS_DIR, "pictures.json"), JSON.stringify({ pack: "pictures", about: "Built by scripts/build-pictures.mjs from scripts/data/topics.json and Wikidata. Do not edit by hand.", questions }, null, 1) + "\n");
mkdirSync(CHECKED_DIR, { recursive: true });
writeFileSync(path.join(CHECKED_DIR, "pictures.json"), JSON.stringify(checked, null, 1) + "\n");
console.table(table);
console.log(`${questions.length} picture questions written to questions/packs/pictures.json`);
