// Prints a pack for proof-reading: each question in both languages, its
// answers, and the sentence from its source that the checker matched, so a
// person can read down the page and spot what is wrong, unclear or dated.
//
//   npm run questions:review -- questions/packs/a-film-2.json
//   npm run questions:review -- questions/packs/a-film-2.json a-film-2-014    one question

import { readChecked, readPacks } from "./lib/schema.mjs";

const args = process.argv.slice(2);
const files = args.filter((a) => a.endsWith(".json"));
const only = new Set(args.filter((a) => !a.endsWith(".json")));
if (!files.length) {
  console.error("Usage: npm run questions:review -- questions/packs/<pack>.json [question id ...]");
  process.exit(1);
}

const both = (text) => (text ? `${text.en}  |  ${text.ar}` : "");
const answerText = (q) => (q.type === "tf" ? { en: String(q.a), ar: q.a ? "صح" : "غلط" } : q.type === "num" ? { en: `${q.a} ${q.unit?.en ?? ""}`.trim(), ar: `${q.a} ${q.unit?.ar ?? ""}`.trim() } : q.a);
for (const pack of readPacks(files)) {
  if (pack.error) {
    console.log(`${pack.name}: cannot be read: ${pack.error}`);
    continue;
  }
  const checked = readChecked(pack.name);
  for (const q of pack.questions) {
    if (only.size && !only.has(q.id)) continue;
    const lines = [`### ${q.id}  (${q.type}, difficulty ${q.d})`];
    if (q.type === "who") q.clues.forEach((c, i) => lines.push(`clue ${i + 1}: ${both(c)}`));
    else lines.push(`Q: ${both(q.q)}`);
    if (q.emoji) lines.push(`emoji: ${q.emoji}`);
    if (q.type === "order") q.items.forEach((item, i) => lines.push(`${i + 1}. ${both(item)}  = ${item.v}`));
    else lines.push(`ANSWER: ${both(answerText(q))}`);
    if (q.x) lines.push(`wrong: ${q.x.map((x) => `${x.en} / ${x.ar}`).join(";  ")}`);
    if (q.why) lines.push(`why: ${both(q.why)}`);
    if (q.note) lines.push(`note: ${both(q.note)}`);
    const record = checked[q.id];
    if (!record) lines.push("SOURCE: not checked yet");
    else for (const s of record.src) lines.push(`source ${s.wiki}:${s.title}${s.snip ? `\n  …${s.snip}…` : ""}`);
    console.log(lines.join("\n") + "\n");
  }
}
