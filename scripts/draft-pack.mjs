// Turns a plain text draft into a question pack, and finds the evidence in the
// source articles by itself, so writing a question takes a few short lines
// instead of a page of JSON.
//
//   node scripts/draft-pack.mjs drafts/w-animals-1.txt          writes questions/packs/w-animals-1.json
//   node scripts/draft-pack.mjs drafts/w-animals-1.txt --only=12,15   prints only those
//
// A draft is blocks that start with "== type difficulty". Each text is written
// "Arabic | English"; lists are separated by " ; ":
//
//   == mc 1
//   q: أنهي حيوان أسرع على الأرض؟ | Which land animal is the fastest?
//   a: الفهد الصياد | Cheetah
//   x: الأسد | Lion ; الغزال | Gazelle ; الحصان | Horse
//   n: بيوصل لسرعة 100 كم في الساعة. | It can pass 100 km/h.
//   s: Cheetah | fastest land animal
//
//   tf     a: true or false (a false one needs n:)
//   num    a: 206    u: عضمة | bones
//   order  four "i: Arabic | English | value | Article title" lines, in the right order
//   odd    w: why the odd one out is odd (Arabic | English)
//   who    four "c:" lines, hardest first, then a: and x:
//   fill   q: with ___ in both languages
//   emoji  e: 🦁👑
//   table  many questions of one shape (see "table" below)
//
// "s:" names the article ("Cheetah", or "ar:عادل إمام"), then, if you like,
// words the article uses to state the fact. The answer is added by itself.
// With no words the script looks for the place in the article that has the
// answer beside the most words of the question, and prints it: READ IT, the
// match proves the words are there, not that the fact is right.
//
// It also prints "repeat?" when the library already has a question like it.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CATEGORY_IDS, headline, loose, PACKS_DIR, readPacks, validateQuestion } from "./lib/schema.mjs";
import { findEvidence, getPages, plain, WINDOW } from "./lib/wiki.mjs";

const [draft, ...flags] = process.argv.slice(2);
if (!draft) {
  console.log("node scripts/draft-pack.mjs <draft.txt>");
  process.exit(1);
}
const only = flags.find((f) => f.startsWith("--only="))?.slice(7).split(",").map(Number);
const pack = path.basename(draft, ".txt");
const cat = CATEGORY_IDS.find((id) => pack.startsWith(`${id}-`));
if (!cat) throw new Error(`the file name must start with a category id: ${CATEGORY_IDS.join(", ")}`);

const bad = [];
const bi = (text, n) => {
  const [ar, en, ...rest] = text.split("|").map((t) => t.trim());
  if (en === undefined) {
    // One form for both languages: a number, a formula, a name written in Latin letters.
    return { ar, en: ar };
  }
  if (rest.length) bad.push(`${n}: more than one "|" in "${text.slice(0, 60)}"`);
  return { ar, en };
};
const source = (text) => {
  const [title, ...ev] = text.split("|").map((t) => t.trim()).filter(Boolean);
  const named = title.match(/^(en|ar|arz|enq|arq):\s*(.+)$/);
  return { wiki: named ? named[1] : "en", title: named ? named[2] : title, ev };
};

// ---- 1. read the draft ----

const blocks = [];
for (const raw of readFileSync(draft, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const head = line.match(/^==\s*(\w+)\s*(\d)?/);
  if (head) blocks.push({ type: head[1], d: Number(head[2]), lines: [] });
  else if (blocks.length) blocks.at(-1).lines.push(line);
  else bad.push(`text before the first "==": ${line.slice(0, 60)}`);
}

const questions = [];
for (const [i, b] of blocks.entries()) {
  const n = i + 1;
  if (b.type === "table") {
    questions.push(...table(b, n));
    continue;
  }
  const q = { id: "", cat, d: b.d, type: b.type };
  const src = [];
  for (const line of b.lines) {
    const m = line.match(/^([a-z]):\s*(.*)$/);
    if (!m) {
      bad.push(`${n}: cannot read "${line.slice(0, 60)}"`);
      continue;
    }
    const [, key, text] = m;
    if (key === "q") q.q = bi(text, n);
    else if (key === "a") q.a = b.type === "tf" ? /^true$/i.test(text) : b.type === "num" ? Number(text.replace(/,/g, "")) : bi(text, n);
    else if (key === "x") q.x = text.split(";").map((t) => t.trim()).filter(Boolean).map((t) => bi(t, n));
    else if (key === "n") q.note = bi(text, n);
    else if (key === "u") q.unit = bi(text, n);
    else if (key === "w") q.why = bi(text, n);
    else if (key === "e") q.emoji = text;
    else if (key === "c") (q.clues ??= []).push(bi(text, n));
    else if (key === "i") {
      const [ar, en, v, title, ...ev] = text.split("|").map((t) => t.trim());
      (q.items ??= []).push({ ar, en, v });
      if (title) src.push({ ...source([title, ...ev].join("|")), item: { ar, en, v } });
    } else if (key === "s") src.push(source(text));
    else if (key === "p") {
      const [title, calc] = text.split("|").map((t) => t.trim());
      src.push({ wiki: "puzzle", title, ...(calc ? { calc } : {}) });
    } else bad.push(`${n}: unknown line "${key}:"`);
  }
  questions.push({ n, q, src });
}

/**
 * Many questions of one shape. "q:" lines are the wordings, used in turn, with
 * {s} for the subject. "v:" lines are the possible answers, "key | Arabic |
 * English | words the article may use, …"; the wrong answers are other values,
 * from the same group when a value has one ("key@group"). Every other line is a
 * row: "difficulty | Arabic | English | key | Article title (if not the English name)".
 * End a row with "| !key,key" for answers that must never be offered beside it
 * (Athena, goddess of wisdom, was a goddess of war as well).
 * "k:" names the shape, so the game never asks two of it in one round. With a
 * "t:" line (a statement with {s} and {a}) every fourth row is true or false.
 */
function table(b, n) {
  const asks = b.lines.filter((l) => l.startsWith("q:")).map((l) => bi(l.slice(2), n));
  const one = (letter) => b.lines.find((l) => l.startsWith(`${letter}:`))?.slice(2);
  const [set, says] = [one("k")?.trim(), one("t") ? bi(one("t"), n) : null];
  if (!set) bad.push(`${n}: a table needs a "k:" line, a short name for its shape`);
  const values = new Map();
  for (const l of b.lines.filter((l) => l.startsWith("v:"))) {
    const [key, ar, en, ev] = l.slice(2).split("|").map((t) => t.trim());
    const [name, group] = key.split("@");
    values.set(name, { key: name, group, ar, en, ev: (ev ? ev.split(",") : [en]).map((t) => t.trim()) });
  }
  const dice = (text) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)) >>> 0, 7);
  const rows = b.lines.filter((l) => !/^[a-z]:/.test(l));
  return rows.map((row, i) => {
    const parts = row.split("|").map((t) => t.trim());
    const never = new Set(parts.filter((t) => t.startsWith("!")).flatMap((t) => t.slice(1).split(",").map((k) => k.trim())));
    const [d, ar, en, key, title] = parts.filter((t) => !t.startsWith("!"));
    const right = values.get(key);
    if (!right) {
      bad.push(`${n}: no value "${key}" for ${en}`);
      return { n, q: {}, src: [] };
    }
    const others = [...values.values()].filter((v) => v !== right && !never.has(v.key));
    const order = (list) => list.sort((p, r) => dice(en + p.key) - dice(en + r.key));
    const near = order(others.filter((v) => v.group && v.group === right.group));
    const wrong = [...near, ...order(others.filter((v) => !near.includes(v)))].slice(0, 3);
    const ask = asks[i % asks.length];
    const pick = ({ ar, en }) => ({ ar, en });
    const fill = (text, lang, value) => text.replace("{s}", lang === "ar" ? ar : en).replace("{a}", lang === "en" && /^(Netherlands|United|Czech Rep|Philippines)/.test(value.en) ? `the ${value.en}` : value[lang]);
    const truth = says && { ar: fill(says.ar, "ar", right), en: fill(says.en, "en", right) };
    const lie = i % 8 === 7;
    const said = says && i % 4 === 3 ? { id: "", cat, d: Number(d), type: "tf", set, q: lie ? { ar: fill(says.ar, "ar", wrong[0]), en: fill(says.en, "en", wrong[0]) } : truth, a: !lie, ...(lie ? { note: truth } : {}) } : null;
    const q = said ?? { id: "", cat, d: Number(d), type: "mc", set, q: { ar: ask.ar.replace("{s}", ar), en: ask.en.replace("{s}", en) }, a: pick(right), x: wrong.map(pick) };
    const from = source(title || en);
    // An Arabic article is searched for the answer in Arabic.
    const own = /^ar/.test(from.wiki) ? right.ar : right.en;
    return { n, q, src: [{ ...from, ev: [], subject: own === right.ar ? ar : en, any: [own, ...right.ev].filter((e) => loose(own).includes(loose(e)) || loose(e).includes(loose(own))) }], table: true };
  });
}

// ---- 2. find the evidence ----

const COMMON = new Set("which what when where who whom whose that this these those with from into over under about their there they them then than have has had does did was were been being and the for are not its his her our your you one two three four many much more most less least only also some any all each both name named called known first last true false following country city year film series show game people person thing kind type made make makes used uses use after before between during while comes come came found brand company start started wrote writer gave car cars maker airline belongs flying novel book novels world famous".split(" "));
for (const w of "مين اللي أنهي انهي إيه ايه كام فين غنى أغنية بتاعة بتاع فيلم مسلسل بطل بطولة رواية كتب كتاب تأليف من في على عن مع دي ده كان كانت بلد مدينة نادي ملعب موجود موجودة".split(" ")) COMMON.add(w);
const words = (text) =>
  String(text ?? "")
    .replace(/[’']s\b/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !COMMON.has(w.toLowerCase()))
    .map((w) => ({ w, key: plain(w), weight: /^[A-Z0-9]/.test(w) ? 2 : 1 }));

/** The stretch of the article that has `answer` beside the most words of `about`. */
function bestEvidence(text, answers, about, title) {
  const body = plain(text);
  const terms = [...new Map(words(about).map((t) => [t.key, t])).values()].filter((t) => !answers.some((a) => plain(a).includes(t.key)));
  let best = null;
  for (const answer of answers) {
    const token = plain(answer);
    if (!token) continue;
    for (let at = body.indexOf(token), tries = 0; at >= 0 && tries < 400; at = body.indexOf(token, at + 1), tries++) {
      // Whole words only: "iran" is not in "tirana".
      if (/[\p{L}\p{N}]/u.test(body[at - 1] ?? " ") || (/^\d+$/.test(token) && /\d/.test(body[at + token.length] ?? " "))) continue;
      const from = Math.max(0, at - 200);
      const near = body.slice(from, at + token.length + 200);
      const found = [];
      let score = 0;
      for (const t of terms) {
        // "invented" also finds "inventor": the first six letters are enough.
        const stem = t.key.length > 6 ? t.key.slice(0, 6) : t.key;
        const hit = near.match(new RegExp(`(?<![\\p{L}\\p{N}])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\p{L}\\p{N}]*`, "u"));
        if (!hit) continue;
        found.push({ word: hit[0], weight: t.weight });
        score += t.weight;
      }
      // The opening of an article says what the subject is; a match there beats a passing mention.
      if (found.length && at < 4000) score += 1.5;
      if (!best || score > best.score) best = { score, answer, found };
    }
  }
  if (!best || !best.found.length) return null;
  const top = best.found.sort((a, b) => b.weight - a.weight).slice(0, 3).map((f) => f.word);
  return { ev: [best.answer, ...top], score: best.score, title };
}

const bare = (text) => text.replace(/^(the|a|an)\s+/i, "");
const wanted = questions.flatMap(({ src }) => src.filter((s) => s.wiki !== "puzzle").map((s) => [s.wiki, s.title]));
const pages = await getPages(wanted, { log: (line) => console.log(line) });

const library = readPacks().filter((p) => p.name !== pack).flatMap((p) => p.questions);
const content = (q) => new Set(words([headline(q), ...(q.clues ?? []).map((c) => c.en)].join(" ")).map((t) => t.key));
const known = library.filter((q) => q.type !== "pic").map((q) => ({ q, answer: loose(typeof q.a === "object" ? (q.a?.en ?? "") : String(q.a ?? "")), set: content(q) }));
const inDraft = [];

const kept = [];
const report = [];
questions.forEach(({ n, q, src, table }, at) => {
  const problems = [];
  const notes = [];
  const snips = [];
  q.id = `${pack}-${String(at + 1).padStart(3, "0")}`;
  const answers = src[0]?.any ? src[0].any : q.type === "tf" ? [] : q.type === "num" ? [String(q.a)] : q.a ? [q.a.en, bare(q.a.en ?? ""), q.a.ar] : [];
  q.src = src.map((s) => {
    if (s.wiki === "puzzle") return s;
    const page = pages.get(`${s.wiki}:${s.title}`);
    if (!page || page.missing) {
      problems.push(`no article called "${s.title}" on ${s.wiki}`);
      return { wiki: s.wiki, title: s.title, ev: s.ev };
    }
    let ev = s.ev;
    if (s.item) {
      const about = [s.item.en, s.item.ar, s.title, q.q?.en].join(" ");
      const found = ev.length >= 2 ? null : bestEvidence(page.text, [s.item.v.replace(/[^\d.,]/g, "") || s.item.v], `${about} ${ev.join(" ")}`, s.title);
      if (found) ev = found.ev;
      else if (ev.length < 2) problems.push(`"${s.title}" does not show the value ${s.item.v}`);
    } else {
      const cited = (list) => list.some((e) => answers.some((a) => a && (loose(e).includes(loose(a)) || loose(a).includes(loose(e)))));
      const options = s.any ?? answers.filter(Boolean);
      if (ev.length && options.length && src.length === 1 && !cited(ev)) {
        const body = plain(page.text);
        const said = options.find((o) => body.includes(plain(o)));
        if (said) ev = [said, ...ev];
      }
      // The article is about the answer itself (a singer's own page, for a song):
      // what it has to show is the subject, beside a word that says what it is.
      if (s.subject?.length > 2 && !ev.length && s.any.some((a) => loose(s.title.replace(/\s*\(.*\)$/, "")).includes(loose(a)))) {
        const body = plain(page.text);
        const token = plain(s.subject);
        for (let at = body.indexOf(token); at >= 0 && !ev.length; at = body.indexOf(token, at + 1)) {
          const near = body.slice(Math.max(0, at - 200), at + token.length + 200);
          const kind = ["اغنيه", "اغاني", "البوم", "غني", "فيلم", "مسلسل", "song", "single", "album"].find((w) => near.includes(w));
          if (kind) ev = [s.subject, kind];
        }
      }
      if (ev.length < 2) {
        const lang = /^ar/.test(s.wiki) ? "ar" : "en";
        const about = [q.type === "who" ? "" : (q.q?.[lang] ?? ""), ...(q.clues ?? []).map((c) => c[lang]), q.why?.[lang], q.note?.[lang], ev.join(" ")].join(" ");
        const found = bestEvidence(page.text, ev.length && !options.length ? ev : options.length ? options : [bare(s.title)], about, s.title);
        if (found) ev = [...new Set([...ev, ...found.ev])].slice(0, 5);
        else if (s.any) ev = [s.any.find((a) => plain(page.text).includes(plain(a))), bare(s.title.replace(/\s*\(.*\)$/, ""))].filter(Boolean);
      }
    }
    // Words that sit inside a longer piece of evidence add nothing.
    ev = [...new Set(ev)].filter((e, i, all) => !all.some((o, j) => j !== i && plain(o).includes(plain(e)) && (plain(o) !== plain(e) || j < i)));
    if (ev.length < 2 && ev[0]) {
      const lead = plain(bare(s.title.replace(/\s*\(.*\)$/, "")));
      if (!plain(ev[0]).includes(lead) && plain(page.text).includes(lead)) ev.push(bare(s.title.replace(/\s*\(.*\)$/, "")));
    }
    const got = ev.length ? findEvidence(page.text, ev) : { ok: false, missing: ["the answer"], apart: 0 };
    if (got.ok) snips.push(got.snippet.replace(/\s+/g, " ").slice(0, 230));
    else {
      problems.push(got.missing.length ? `"${s.title}" does not contain: ${got.missing.join(" / ")}` : `"${s.title}": the words are ${got.apart} characters apart (limit ${WINDOW})`);
      const near = bestEvidence(page.text, options_(q, s), [headline(q), ev.join(" ")].join(" "), s.title);
      if (near) {
        const seen = findEvidence(page.text, near.ev);
        if (seen.ok) problems.push(`   nearest: …${seen.snippet.slice(0, 230)}…`);
      }
    }
    return { wiki: s.wiki, title: s.title, ev };
  });
  problems.push(...validateQuestion(q, pack));

  // Something like it already asked?
  const mine = content(q);
  const answer = loose(typeof q.a === "object" ? (q.a?.en ?? "") : String(q.a ?? ""));
  for (const k of table ? known : [...known, ...inDraft]) {
    let shared = 0;
    for (const w of mine) if (k.set.has(w)) shared++;
    const share = shared / Math.max(1, Math.min(mine.size, k.set.size));
    const same = answer.length > 1 && !/^(true|false)$/.test(answer) && k.answer === answer;
    if ((same && share >= 0.34 && shared >= 1) || (q.type === "who" && same) || (!table && shared >= 3 && share >= 0.6)) notes.push(`repeat? ${k.q.id}: ${headline(k.q).slice(0, 90)} -> ${k.answer || "?"}`);
  }
  inDraft.push({ q, answer, set: mine });

  if (!problems.length) kept.push(q);
  report.push({ at: at + 1, n, q, problems, notes, snips });
});

// ---- 3. write the pack and say what needs a look ----

for (const r of report) {
  if (only && !only.includes(r.at)) continue;
  const answer = typeof r.q.a === "object" ? r.q.a?.en : (r.q.a ?? r.q.items?.map((i) => `${i.en} ${i.v}`).join(" < "));
  console.log(`${r.problems.length ? "FIX " : "ok  "}${String(r.at).padStart(3, "0")} ${headline(r.q).slice(0, 110)} => ${answer}`);
  for (const p of r.problems) console.log(`      ${p}`);
  if (!r.problems.length) for (const s of r.snips) console.log(`      …${s}…`);
  for (const note of [...new Set(r.notes)].slice(0, 3)) console.log(`      ${note}`);
}
for (const line of bad) console.log(`FIX block ${line}`);
const file = path.join(PACKS_DIR, `${pack}.json`);
const before = existsSync(file) ? " (replaced)" : "";
if (kept.length) writeFileSync(file, JSON.stringify({ pack, questions: kept }, null, 1) + "\n");
const kinds = {};
const levels = { 1: 0, 2: 0, 3: 0 };
for (const q of kept) {
  kinds[q.type] = (kinds[q.type] ?? 0) + 1;
  levels[q.d]++;
}
console.log(`\n${kept.length} of ${questions.length} written to questions/packs/${pack}.json${before}: ${Object.entries(kinds).map(([k, v]) => `${k} ${v}`).join(", ")}; easy ${levels[1]}, medium ${levels[2]}, hard ${levels[3]}. ${report.filter((r) => r.notes.length).length} may repeat, ${questions.length - kept.length} to fix.`);

function options_(q, s) {
  return s.any ?? (q.type === "num" ? [String(q.a)] : q.a && typeof q.a === "object" ? [q.a.en, bare(q.a.en), q.a.ar] : [bare(s.title)]);
}
