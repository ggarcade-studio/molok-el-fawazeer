// Checks the shape of every question pack: both languages, the right number
// of answers, text short enough for a phone, a source with evidence.
//
//   npm run questions:check                      every pack
//   npm run questions:check -- questions/packs/a-film-1.json
//
// This does not go online. Checking the facts is `npm run questions:verify`.

import { headline, loose, readPacks, validateQuestion } from "./lib/schema.mjs";

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const packs = readPacks(files);
const all = files.length ? readPacks() : packs;

let bad = 0;
let total = 0;
const ids = new Map();
for (const pack of all) for (const q of pack.questions) ids.set(q?.id, (ids.get(q?.id) ?? 0) + 1);

// The same question asked twice, in this pack or another one. Picture
// questions all ask "who is this?", so they are told apart by their photo.
// Emoji ones all ask "which film is this?", so they are told apart by the emoji.
const askedKey = (q) => (q?.type === "pic" ? String(q.img) : loose(headline(q)) + (q?.type === "emoji" ? q.emoji : ""));
const asked = new Map();
for (const pack of all) {
  for (const q of pack.questions) {
    const key = askedKey(q);
    if (!key) continue;
    if (!asked.has(key)) asked.set(key, []);
    asked.get(key).push(q.id);
  }
}

for (const pack of packs) {
  if (pack.error) {
    console.log(`${pack.name}: cannot be read: ${pack.error}`);
    bad++;
    continue;
  }
  const kinds = {};
  const levels = { 1: 0, 2: 0, 3: 0 };
  let packBad = 0;
  for (const q of pack.questions) {
    total++;
    const errors = validateQuestion(q, pack.name);
    if (ids.get(q?.id) > 1) errors.push("id: used by more than one question");
    const twins = (asked.get(askedKey(q)) ?? []).filter((id) => id !== q.id);
    if (twins.length) errors.push(`repeat: the same question as ${twins.join(", ")}`);
    if (errors.length) {
      packBad++;
      console.log(`\n${q?.id ?? "(no id)"}  ${headline(q).slice(0, 70)}`);
      for (const e of errors) console.log(`   - ${e}`);
    }
    kinds[q.type] = (kinds[q.type] ?? 0) + 1;
    if (levels[q.d] !== undefined) levels[q.d]++;
  }
  bad += packBad;
  const mix = Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(", ");
  console.log(`\n${pack.name}: ${pack.questions.length} questions (${mix}); easy ${levels[1]}, medium ${levels[2]}, hard ${levels[3]}; ${packBad ? `${packBad} with problems` : "all well formed"}`);
}

console.log(`\n${total} questions in ${packs.length} pack${packs.length === 1 ? "" : "s"}, ${bad} with problems`);
process.exit(bad ? 1 : 0);
