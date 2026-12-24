// Checks every question's facts against its source.
//
// Each question names a Wikipedia article and two to five pieces of evidence
// (the answer as the article writes it, plus the words that tie it to the
// question). This script reads the article and passes the question only if
// all the evidence appears close together in it. What passed, in which
// revision of the article, and the sentence that matched are written to
// questions/checked/<pack>.json. A question that is edited afterwards has to
// pass again, and only questions with a valid check make it into the game.
//
//   npm run questions:verify                       every pack
//   npm run questions:verify -- questions/packs/a-film-1.json
//
// Articles are cached in scripts/.cache, so a second run is instant.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CHECKED_DIR, hashQuestion, headline, readChecked, readPacks, validateQuestion } from "./lib/schema.mjs";
import { findEvidence, getPages, WINDOW } from "./lib/wiki.mjs";

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith("--"));
const quiet = args.includes("--quiet");
const packs = readPacks(files);
const today = new Date().toISOString().slice(0, 10);

const wanted = [];
for (const pack of packs) {
  for (const q of pack.questions) {
    for (const s of Array.isArray(q?.src) ? q.src : []) if (s?.wiki && s.wiki !== "wd" && s.wiki !== "puzzle" && s.title) wanted.push([s.wiki, s.title]);
  }
}
const pages = await getPages(wanted, { log: (line) => console.log(line) });

let passed = 0;
let failed = 0;
mkdirSync(CHECKED_DIR, { recursive: true });

for (const pack of packs) {
  if (pack.error) {
    console.log(`${pack.name}: cannot be read: ${pack.error}`);
    failed++;
    continue;
  }
  const before = readChecked(pack.name);
  const checked = {};
  let packFailed = 0;
  for (const q of pack.questions) {
    const problems = validateQuestion(q, pack.name).map((e) => `shape: ${e}`);
    const hash = hashQuestion(q);
    // Picture questions are checked by the script that builds them from Wikidata.
    if (!problems.length && q.src.every((s) => s.wiki === "wd")) {
      if (before[q.id]?.h === hash) {
        checked[q.id] = before[q.id];
        passed++;
      } else {
        failed++;
        packFailed++;
        console.log(`\nFAIL ${q.id}: built from Wikidata but has no check record; run npm run questions:pictures`);
      }
      continue;
    }
    const sources = [];
    if (!problems.length) {
      for (const s of q.src) {
        // A riddle's working was checked above (validateQuestion does the sum).
        if (s.wiki === "puzzle") {
          sources.push({ wiki: s.wiki, title: s.title, rev: 0, snip: s.calc ?? s.title });
          continue;
        }
        const page = pages.get(`${s.wiki}:${s.title}`);
        if (!page || page.missing) {
          problems.push(`no article called "${s.title}" on ${s.wiki}`);
          continue;
        }
        const found = findEvidence(page.text, s.ev);
        if (found.ok) sources.push({ wiki: s.wiki, title: page.title, rev: page.rev, snip: found.snippet });
        else if (found.missing.length) problems.push(`"${s.title}" (${s.wiki}) does not contain: ${found.missing.map((m) => `"${m}"`).join(", ")}`);
        else problems.push(`"${s.title}" (${s.wiki}) has every piece of evidence, but ${found.apart} characters apart (the limit is ${WINDOW}): they are not about the same thing`);
      }
    }
    if (problems.length) {
      failed++;
      packFailed++;
      console.log(`\nFAIL ${q.id}  ${headline(q).slice(0, 70)}`);
      for (const p of problems) console.log(`   - ${p}`);
    } else {
      passed++;
      // Keep the first date a question passed unchanged while it stays the same.
      const same = before[q.id]?.h === hash && JSON.stringify(before[q.id].src.map((s) => s.rev)) === JSON.stringify(sources.map((s) => s.rev));
      checked[q.id] = same ? before[q.id] : { h: hash, at: today, src: sources };
      if (!quiet && !same) console.log(`ok   ${q.id}  …${sources[0].snip.slice(0, 110)}…`);
    }
  }
  writeFileSync(path.join(CHECKED_DIR, `${pack.name}.json`), JSON.stringify(checked, null, 1) + "\n");
  console.log(`\n${pack.name}: ${pack.questions.length - packFailed} of ${pack.questions.length} checked against their sources`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
