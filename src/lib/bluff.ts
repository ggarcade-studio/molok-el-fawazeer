// The bluff round (جولة الفبركة) as pure functions: which questions suit it,
// what counts as a made-up answer, and laying the made-up ones out among the
// real one so that nothing but the words gives it away.

import { shuffled, type Rand } from "./engine";
import type { Bi, Lang, Mix, Question } from "./types";

/** Questions in a bluff round: each takes about as long as two ordinary ones. */
export const BLUFF_SIZE = 3;
/** The longest made-up answer. */
export const LIE_MAX = 40;
/** For finding the real answer. */
export const TRUTH_POINTS = 100;
/** For each rival who picked the answer you made up. */
export const FOOL_POINTS = 50;
/** There are always at least this many answers to choose from: the game adds its own when few people wrote one. */
const MIN_OPTIONS = 4;

/** Why a made-up answer was sent back: nothing in it, the wrong language, or it is the real answer. */
export type LieProblem = "empty" | "lang" | "truth";

const LATIN = /[A-Za-z]/;
const ARABIC = /[\u0600-\u06FF]/;
/** A question that only makes sense beside its own choices. */
const NEEDS_CHOICES = /\b(these|following)\b/i;
/**
 * Dull to bluff on, since every answer is one short list everyone knows (a
 * country, a sport, who won which cup), or open to argument, since a made-up answer may be true as
 * well (what a god was the god of). By the words of the question or by its shape.
 */
const SHORT_LIST = /\b(which|what) (arab |european )?(country|continent|national team|club|city|sport|language|currency)\b|the match in/i;
const SHORT_LIST_SETS = /country|city|sport|capital|currency|continent|nickname|winner|measures|^(god-of|god-animal|roman-greek|myth-people|animal-class|animal-home|egypt-place|arab-place|arab-club-place|landmark-arab|place-in|player-abroad|stadium-club|model-maker|element|chemical-name)$/;

// ---------- which questions ----------

/** Worked out once for each library and language: it reads every question. */
const pools = new WeakMap<readonly Question[], Partial<Record<Lang, Question[]>>>();

/** Can this question be asked with nothing to choose from, and answered in a few words of this language? */
export function bluffable(q: Question, lang: Lang): boolean {
  // Easy ones are no fun (everyone knows the answer), and a riddle's answer is a sentence.
  if ((q.type !== "mc" && q.type !== "fill") || q.d < 2 || q.cat === "w-riddles" || !q.q) return false;
  if (NEEDS_CHOICES.test(q.q.en) || SHORT_LIST.test(q.q.en) || (q.set && SHORT_LIST_SETS.test(q.set))) return false;
  // In Arabic a name left in Latin letters would stand out from what people type.
  const reads = (answer: string) => answer.length <= LIE_MAX && !(lang === "ar" && LATIN.test(answer));
  const answer = (q.a as Bi)[lang];
  return answer.length <= 28 && !/[()]/.test(answer) && reads(answer) && (q.x ?? []).filter((wrong) => reads(wrong[lang])).length >= 2;
}

/** The questions a bluff round may ask in this language, within the chosen topics. */
export function bluffPool(library: readonly Question[], lang: Lang, o: { cats: string[]; mix: Mix }): Question[] {
  let kept = pools.get(library);
  if (!kept) pools.set(library, (kept = {}));
  const suited = (kept[lang] ??= library.filter((q) => bluffable(q, lang)));
  return suited.filter((q) => (o.cats.length === 0 || o.cats.includes(q.cat)) && (o.mix !== "easy" || q.d === 2));
}

// ---------- the words ----------

const westernDigits = (text: string) => text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

/** What someone typed, tidied: letters, digits and plain punctuation, one space between words. */
export function cleanLie(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return westernDigits(raw.slice(0, 200).normalize("NFC"))
    .replace(/[^\p{L}\p{M}\p{N}\-'’.,&:%/+]+/gu, " ")
    .replace(/^[\s\-'’.,&:/]+|[\s\-'’.,&:/]+$/g, "")
    .slice(0, LIE_MAX)
    .trim();
}

/**
 * One way of writing for every answer on the table, so a hamza, a capital
 * letter or a full stop does not show which one came from the library.
 */
export function level(text: string, lang: Lang): string {
  const clean = cleanLie(text);
  if (lang === "en") return clean.replace(/^(the|an?)\s+(?=\S)/i, "").toUpperCase();
  return clean.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا");
}

/** The words of an answer for comparing: no "the" or ال, no accents, and spellings people mix up made one. */
function words(text: string, lang: Lang): string[] {
  return level(text, lang)
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ء/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .map((w) => (lang === "ar" && w.length > 4 ? w.replace(/^ال/, "") : w))
    .filter((w) => w && w !== "the" && w !== "of");
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const sameWords = (a: string, b: string, lang: Lang) => words(a, lang).join("") === words(b, lang).join("");

/** Is this the real answer, spelled a little differently or cut short? */
export function isTruth(lie: string, truth: string, lang: Lang): boolean {
  const a = words(lie, lang);
  const b = words(truth, lang);
  const [x, y] = [a.join(""), b.join("")];
  if (!x || !y) return false;
  if (x === y) return true;
  // A year or a number is another answer, however close.
  if (/\d/.test(x) || /\d/.test(y)) return false;
  // Part of the name, or the name and more.
  const [few, many] = a.length <= b.length ? [a, b] : [b, a];
  if (few.some((w) => w.length >= 3) && few.every((w) => many.includes(w))) return true;
  // A slip of the finger in a long enough word. (Vitamin C is not vitamin D.)
  const slip = (one: string, other: string) => one === other || editDistance(one, other) <= (other.length >= 9 ? 2 : other.length >= 5 ? 1 : 0);
  return a.length === b.length && a.every((w, i) => slip(w, b[i]));
}

/** What is wrong with a made-up answer (already tidied), if anything. */
export function lieProblem(lie: string, q: Question, lang: Lang): LieProblem | null {
  if (!/[\p{L}\p{N}]/u.test(lie)) return "empty";
  // Every answer is in the round's one language, or the real one would stand out.
  if (lang === "ar" ? LATIN.test(lie) : ARABIC.test(lie)) return "lang";
  return isTruth(lie, (q.a as Bi)[lang], lang) ? "truth" : null;
}

// ---------- the vote ----------

export interface BluffTable {
  options: Bi[];
  /** Where the real answer is. */
  right: number;
  /** Who made each option up: nobody for the real one and the game's own. */
  authors: string[][];
}

/** The real answer and the made-up ones, shuffled. Two people who wrote the same thing share an option. */
export function layBluff(q: Question, lang: Lang, lies: { by: string; text: string }[], rand: Rand = Math.random): BluffTable {
  const truth = (q.a as Bi)[lang];
  const table: { text: string; by: string[]; real: boolean }[] = [{ text: truth, by: [], real: true }];
  for (const lie of lies) {
    const same = table.find((o) => !o.real && sameWords(o.text, lie.text, lang));
    if (same) same.by.push(lie.by);
    else table.push({ text: lie.text, by: [lie.by], real: false });
  }
  for (const wrong of shuffled(q.x ?? [], rand)) {
    if (table.length >= MIN_OPTIONS) break;
    const text = wrong[lang];
    if (text.length > LIE_MAX || (lang === "ar" && LATIN.test(text))) continue;
    if (!table.some((o) => sameWords(o.text, text, lang))) table.push({ text, by: [], real: false });
  }
  const laid = shuffled(table, rand);
  return {
    options: laid.map((o) => ({ ar: level(o.text, lang), en: level(o.text, lang) })),
    right: laid.findIndex((o) => o.real),
    authors: laid.map((o) => o.by),
  };
}
