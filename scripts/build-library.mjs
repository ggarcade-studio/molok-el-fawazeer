// Gathers every checked question into src/data/library.json, the file the
// game reads. A question gets in only if it is well formed and its check
// record matches it exactly as it is written now.
//
//   npm run questions:build
//
// Run `npm run questions:verify` first; this script never goes online.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CATEGORIES, hashQuestion, headline, LIBRARY_FILE, loose, readChecked, readPacks, validateQuestion } from "./lib/schema.mjs";

const packs = readPacks();
// Where each photo can start zoomed in (scripts/photo-spots.mjs).
const SPOTS_FILE = fileURLToPath(new URL("../questions/spots.json", import.meta.url));
const spots = existsSync(SPOTS_FILE) ? JSON.parse(readFileSync(SPOTS_FILE, "utf8")) : {};
const questions = [];
const left = { malformed: 0, unchecked: 0, repeated: 0 };
const ids = new Set();
const asked = new Set();

for (const pack of packs) {
  if (pack.error) {
    console.log(`${pack.name}: cannot be read: ${pack.error}`);
    continue;
  }
  const checked = readChecked(pack.name);
  let kept = 0;
  for (const q of pack.questions) {
    if (validateQuestion(q, pack.name).length) {
      left.malformed++;
      continue;
    }
    const record = checked[q.id];
    if (!record || record.h !== hashQuestion(q)) {
      left.unchecked++;
      continue;
    }
    const key = loose(headline(q)) + (q.type === "pic" ? q.img : q.type === "emoji" ? q.emoji : "");
    if (ids.has(q.id) || asked.has(key)) {
      left.repeated++;
      continue;
    }
    ids.add(q.id);
    asked.add(key);
    // The game needs to know where a fact was checked, not the evidence itself.
    const src = record.src.map((s) => ({ wiki: s.wiki, title: s.title, rev: s.rev }));
    questions.push({ ...q, ...(spots[q.id] ? { spots: spots[q.id] } : {}), src, at: record.at });
    kept++;
  }
  console.log(`${pack.name}: ${kept} of ${pack.questions.length}`);
}

questions.sort((a, b) => (a.id < b.id ? -1 : 1));
writeFileSync(LIBRARY_FILE, JSON.stringify({ count: questions.length, questions }) + "\n");

const table = {};
for (const cat of CATEGORIES) table[cat.id] = { total: 0, easy: 0, medium: 0, hard: 0 };
const kinds = {};
for (const q of questions) {
  const row = table[q.cat];
  row.total++;
  row[q.d === 1 ? "easy" : q.d === 2 ? "medium" : "hard"]++;
  kinds[q.type] = (kinds[q.type] ?? 0) + 1;
}
console.table(table);
console.table(kinds);
console.log(`\n${questions.length} questions in the library.`);
console.log(`Left out: ${left.unchecked} not checked against a source, ${left.malformed} malformed, ${left.repeated} repeated.`);
