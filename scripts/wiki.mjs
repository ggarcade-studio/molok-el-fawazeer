// Look inside a Wikipedia article the way the verifier sees it. For writing
// questions: find how the article words a fact, then quote it as evidence.
//
//   node scripts/wiki.mjs "en:Cairo Tower"                  the start of the article
//   node scripts/wiki.mjs "en:Cairo Tower" height 187       where those words appear
//   node scripts/wiki.mjs "ar:برج القاهرة" ارتفاع
//   node scripts/wiki.mjs "en:Cairo Tower" "ar:برج القاهرة"   several articles in one request
//
// Wikis: en, ar, arz (Egyptian Arabic), enq and arq (Wikiquote).

import { WIKIS } from "./lib/schema.mjs";
import { findEvidence, getPages, plain, snippets } from "./lib/wiki.mjs";

const args = process.argv.slice(2);
const isPage = (a) => /^[a-z]+:/.test(a) && Object.hasOwn(WIKIS, a.split(":")[0]);
const targets = args.filter(isPage).map((a) => [a.slice(0, a.indexOf(":")), a.slice(a.indexOf(":") + 1)]);
const terms = args.filter((a) => !isPage(a));
if (!targets.length) {
  console.error('Usage: node scripts/wiki.mjs "en:Article title" [words to look for ...]');
  process.exit(1);
}

const pages = await getPages(targets);
for (const [wiki, title] of targets) {
  const page = pages.get(`${wiki}:${title}`);
  console.log(`\n=== ${wiki}:${title}`);
  if (!page || page.missing) {
    console.log("No article with that exact title. Check the spelling, or try the other language.");
    continue;
  }
  if (page.title !== title) console.log(`(redirects to "${page.title}")`);
  if (!terms.length) {
    console.log(plain(page.text).slice(0, 3200));
    continue;
  }
  for (const term of terms) {
    const found = snippets(page.text, term);
    console.log(`\n"${term}": ${found.length ? "" : "not in the article"}`);
    for (const s of found) console.log(`  …${s}…`);
  }
  if (terms.length > 1) {
    const together = findEvidence(page.text, terms);
    console.log(together.ok ? `\nTogether: yes\n  …${together.snippet}…` : `\nTogether: no${together.missing.length ? "" : ` (${together.apart} characters apart)`}`);
  }
}
