// Removes questions from their packs by id, for ones that turned out to be
// wrong, ambiguous or dated.
//
//   node scripts/drop-questions.mjs a-film-1-014 a-music-1-029
//   node scripts/drop-questions.mjs --flagged      everything players reported in a game
//
// Players report a question with the flag button at the reveal; those ids are
// kept in data/flagged.json and are not asked again. Run with --flagged to take
// them out of the packs for good, then `npm run questions:verify` and
// `npm run questions:build`.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readPacks, ROOT } from "./lib/schema.mjs";

const args = process.argv.slice(2);
const ids = new Set(args.filter((a) => !a.startsWith("--")));
if (args.includes("--flagged")) {
  try {
    for (const id of Object.keys(JSON.parse(readFileSync(path.join(ROOT, "data", "flagged.json"), "utf8")))) ids.add(id);
  } catch {
    console.log("Nothing has been reported yet (no data/flagged.json).");
  }
}
if (!ids.size) {
  console.error("Usage: node scripts/drop-questions.mjs <question id> [...]   or   --flagged");
  process.exit(1);
}

let dropped = 0;
for (const pack of readPacks()) {
  if (pack.error || pack.name === "pictures") continue;
  const kept = pack.questions.filter((q) => !ids.has(q.id));
  if (kept.length === pack.questions.length) continue;
  for (const q of pack.questions) if (ids.has(q.id)) console.log(`dropped ${q.id}`);
  dropped += pack.questions.length - kept.length;
  const data = JSON.parse(readFileSync(pack.file, "utf8"));
  writeFileSync(pack.file, JSON.stringify(Array.isArray(data) ? kept : { ...data, questions: kept }, null, 2) + "\n");
}
console.log(`${dropped} of ${ids.size} found and dropped. Now run: npm run questions:verify && npm run questions:build`);
