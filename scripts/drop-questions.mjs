// Removes questions from their packs by id, for ones that turned out to be
// wrong, ambiguous or dated.
//
//   node scripts/drop-questions.mjs a-film-1-014 a-music-1-029
//   node scripts/drop-questions.mjs --flagged      everything reported on this computer's server
//
// Players report a question with the flag button at the reveal; it is kept with
// their crew (data/crews/) and that crew is not asked it again. Look at what was
// reported before running this with --flagged, which takes all of it out of the
// packs for everyone, along with data/flagged.json; then `npm run questions:verify`
// and `npm run questions:build`.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readPacks, ROOT } from "./lib/schema.mjs";

const args = process.argv.slice(2);
const ids = new Set(args.filter((a) => !a.startsWith("--")));
if (args.includes("--flagged")) {
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(path.join(ROOT, "data", file), "utf8"));
    } catch {
      return {};
    }
  };
  let crews = [];
  try {
    crews = readdirSync(path.join(ROOT, "data", "crews")).filter((f) => f.endsWith(".json"));
  } catch {
    // no crew has played here
  }
  for (const flagged of [read("flagged.json"), ...crews.map((f) => read(path.join("crews", f)).flagged ?? {})]) for (const id of Object.keys(flagged)) ids.add(id);
  if (!ids.size) console.log("Nothing has been reported yet.");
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
