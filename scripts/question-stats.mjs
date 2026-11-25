// What real games say about the questions. Reads the answers the server has
// counted (data/stats.json) and lists the questions worth a second look:
//
//  - likely wrong: most people picked the same wrong option
//  - harder than labelled: an "easy" question few people get
//  - easier than labelled: a "hard" question nearly everybody gets
//
//   npm run questions:stats
//   npm run questions:stats -- --all      every question with enough answers
//
// The game already plays each question at the difficulty it has earned, once
// enough people have answered it. This report is for fixing the packs:
// `npm run questions:review -- <pack> <id>` shows a question beside its
// source, and `node scripts/drop-questions.mjs <id>` takes one out.

import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./lib/schema.mjs";

const MIN = 6; // answers before a question is judged at all
const all = process.argv.includes("--all");
const dataDir = process.env.MOLOK_DATA_DIR ?? path.join(ROOT, "data");

let tallies = {};
try {
  tallies = JSON.parse(readFileSync(path.join(dataDir, "stats.json"), "utf8"));
} catch {
  console.log(`No answers counted yet (${path.join(dataDir, "stats.json")} does not exist). Play a few games first.`);
  process.exit(0);
}
const library = new Map(JSON.parse(readFileSync(path.join(ROOT, "src", "data", "library.json"), "utf8")).questions.map((q) => [q.id, q]));

const label = { 1: "easy", 2: "medium", 3: "hard" };
const rows = [];
for (const [id, t] of Object.entries(tallies)) {
  const q = library.get(id);
  if (!q || t.n < MIN) continue;
  const rate = t.r / t.n;
  const right = q.type === "tf" ? String(q.a) : q.a?.en;
  const wrongPicks = Object.entries(t.picks ?? {}).filter(([pick]) => pick !== right).sort((a, b) => b[1] - a[1]);
  const [topWrong, topWrongCount] = wrongPicks[0] ?? [null, 0];
  const problems = [];
  if (topWrong && topWrongCount / t.n >= 0.5) problems.push(`likely wrong: ${Math.round((100 * topWrongCount) / t.n)}% picked "${topWrong}"`);
  if (q.d === 1 && rate < 0.3) problems.push(`harder than labelled: only ${Math.round(rate * 100)}% right on an easy question`);
  if (q.d === 3 && rate > 0.85) problems.push(`easier than labelled: ${Math.round(rate * 100)}% right on a hard question`);
  if (problems.length || all) rows.push({ id, q, t, rate, problems });
}

rows.sort((a, b) => b.problems.length - a.problems.length || a.rate - b.rate);
const text = (q) => (q.q?.en ?? q.a?.en ?? "").slice(0, 80);
console.log(`${Object.keys(tallies).length} questions have been answered; ${rows.length} ${all ? "with enough answers" : "worth a look"} (at least ${MIN} answers).\n`);
for (const { id, q, t, rate, problems } of rows) {
  console.log(`${id}  (${label[q.d]}, ${t.n} answers, ${Math.round(rate * 100)}% right)  ${text(q)}`);
  for (const p of problems) console.log(`   - ${p}`);
}
