// The shape of a question, and the rules every question has to pass before it
// is allowed into the game. Used by the scripts and by the library tests.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PACKS_DIR = path.join(ROOT, "questions", "packs");
export const CHECKED_DIR = path.join(ROOT, "questions", "checked");
export const LIBRARY_FILE = path.join(ROOT, "src", "data", "library.json");

export const CATEGORIES = JSON.parse(readFileSync(path.join(ROOT, "src", "data", "categories.json"), "utf8"));
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

/** Every way of asking. The four-option kinds share one shape (see OPTION_TYPES). */
export const TYPES = ["mc", "tf", "num", "order", "odd", "who", "fill", "emoji", "pic"];
export const OPTION_TYPES = ["mc", "odd", "who", "fill", "emoji", "pic"];

/** Where a fact may be checked. */
export const WIKIS = {
  en: "en.wikipedia.org",
  ar: "ar.wikipedia.org",
  arz: "arz.wikipedia.org",
  enq: "en.wikiquote.org",
  arq: "ar.wikiquote.org",
};

// Long text does not fit one phone screen, so every field has a ceiling.
export const LIMITS = { q: 150, option: 42, note: 150, clue: 120, item: 38, unit: 16, value: 14 };

const ARABIC = /[؀-ۿ]/;

/** Works out a sum such as "(3 + 4) * 2", or null when it is not one. */
export function calculate(sum) {
  if (typeof sum !== "string" || !/^[\d\s+\-*/%().]+$/.test(sum)) return null;
  try {
    const value = Function(`"use strict"; return (${sum});`)();
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Loose form used to compare two answers: case, accents, tashkeel and punctuation ignored. */
export function loose(text) {
  return String(text)
    .normalize("NFKD")
    .replace(/[̀-ًͯ-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function bi(errors, value, where, max, { arabic = true } = {}) {
  if (!value || typeof value !== "object" || typeof value.ar !== "string" || typeof value.en !== "string") {
    errors.push(`${where}: needs {"ar": "...", "en": "..."}`);
    return;
  }
  for (const lang of ["ar", "en"]) {
    const text = value[lang];
    if (!text.trim()) errors.push(`${where}.${lang}: is empty`);
    if (text !== text.trim()) errors.push(`${where}.${lang}: has spaces at the ends`);
    if (text.length > max) errors.push(`${where}.${lang}: ${text.length} characters, the limit is ${max}`);
    if (/\s{2,}|\n/.test(text)) errors.push(`${where}.${lang}: has a line break or doubled spaces`);
  }
  if (ARABIC.test(value.en)) errors.push(`${where}.en: contains Arabic letters`);
  if (arabic && !ARABIC.test(value.ar)) errors.push(`${where}.ar: has no Arabic letters`);
}

function options(errors, q, where = "x") {
  bi(errors, q.a, "a", LIMITS.option, { arabic: false });
  if (!Array.isArray(q[where]) || q[where].length !== 3) {
    errors.push(`${where}: needs exactly three wrong answers`);
    return;
  }
  q[where].forEach((o, i) => bi(errors, o, `${where}[${i}]`, LIMITS.option, { arabic: false }));
  for (const lang of ["ar", "en"]) {
    const all = [q.a, ...q[where]].map((o) => loose(o?.[lang] ?? ""));
    if (new Set(all).size !== all.length) errors.push(`options: two of them read the same in ${lang}`);
  }
}

/** Every problem with one question, as plain sentences. An empty list means it is well formed. */
export function validateQuestion(q, packName = "") {
  const errors = [];
  if (!q || typeof q !== "object") return ["not an object"];
  if (typeof q.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(q.id)) errors.push("id: lowercase letters, digits and dashes only");
  else if (packName && !q.id.startsWith(`${packName}-`)) errors.push(`id: must start with the pack name "${packName}-"`);
  if (!CATEGORY_IDS.includes(q.cat)) errors.push(`cat: "${q.cat}" is not a category`);
  if (![1, 2, 3].includes(q.d)) errors.push("d: difficulty must be 1 (easy), 2 (medium) or 3 (hard)");
  if (!TYPES.includes(q.type)) return [...errors, `type: "${q.type}" is not a question type`];

  const known = new Set(["id", "cat", "d", "type", "src", "note", "set"]);
  const allow = (...keys) => keys.forEach((k) => known.add(k));

  // Questions of one shape ("which country is this brand from?") share a "set".
  if (q.set !== undefined && !/^[a-z]+(-[a-z]+)*$/.test(q.set)) errors.push("set: a short name in lowercase letters and dashes");

  switch (q.type) {
    case "mc":
    case "fill":
    case "emoji":
    case "pic":
    case "odd":
      allow("q", "a", "x");
      bi(errors, q.q, "q", LIMITS.q);
      options(errors, q);
      if (q.type === "fill" && q.q && !(q.q.ar?.includes("___") && q.q.en?.includes("___"))) errors.push('q: a "fill" question shows the gap as ___ in both languages');
      // "a ___" or "an ___" rules out every option that starts the other way.
      const article = q.q?.en?.match(/(an?) ___/i);
      if (article && Array.isArray(q.x) && q.a?.en) {
        const vowel = (text) => /^[aeiou]/i.test(String(text).trim());
        if ([q.a, ...q.x].some((o) => vowel(o?.en ?? "") !== (article[1].toLowerCase() === "an"))) errors.push('q: "' + article[1] + ' ___" gives some options away; write "a(n) ___" or reword');
      }
      if (q.type === "emoji") {
        allow("emoji");
        if (typeof q.emoji !== "string" || !q.emoji.trim() || /[A-Za-z؀-ۿ]/.test(q.emoji) || [...q.emoji].length > 16) errors.push("emoji: 1 to 16 emoji and no letters");
      }
      if (q.type === "pic") {
        allow("img", "kind");
        if (typeof q.img !== "string" || !/^https:\/\/[a-z.]*wikimedia\.org\//.test(q.img)) errors.push("img: needs a Wikimedia image address");
      }
      if (q.type === "odd") {
        allow("why");
        bi(errors, q.why, "why", LIMITS.note);
      }
      break;
    case "tf":
      allow("q", "a");
      bi(errors, q.q, "q", LIMITS.q);
      if (typeof q.a !== "boolean") errors.push("a: true or false");
      if (q.a === false && !q.note) errors.push("note: a false statement needs a note that says what is true");
      break;
    case "num":
      allow("q", "a", "unit");
      bi(errors, q.q, "q", LIMITS.q);
      if (!Number.isInteger(q.a) || q.a < 0 || q.a > 9_999_999_999) errors.push("a: a whole number from 0 to 9,999,999,999");
      if (q.unit !== undefined) bi(errors, q.unit, "unit", LIMITS.unit, { arabic: false });
      break;
    case "order":
      allow("q", "items");
      bi(errors, q.q, "q", LIMITS.q);
      if (!Array.isArray(q.items) || q.items.length !== 4) errors.push("items: exactly four, in the right order");
      else {
        q.items.forEach((item, i) => {
          bi(errors, item, `items[${i}]`, LIMITS.item, { arabic: false });
          if (typeof item?.v !== "string" || !item.v.trim() || item.v.length > LIMITS.value) errors.push(`items[${i}].v: the value shown at the reveal (a year, a height), as short text`);
        });
        for (const lang of ["ar", "en"]) {
          const all = q.items.map((o) => loose(o?.[lang] ?? ""));
          if (new Set(all).size !== all.length) errors.push(`items: two of them read the same in ${lang}`);
        }
        const values = q.items.map((o) => o?.v);
        if (new Set(values).size !== values.length) errors.push("items: two share the same value, so the order is not certain");
      }
      break;
    case "who":
      allow("clues", "a", "x");
      if (!Array.isArray(q.clues) || q.clues.length !== 4) errors.push("clues: exactly four, hardest first");
      else q.clues.forEach((c, i) => bi(errors, c, `clues[${i}]`, LIMITS.clue));
      options(errors, q);
      break;
  }

  if (q.note !== undefined) bi(errors, q.note, "note", LIMITS.note);
  for (const key of Object.keys(q)) if (!known.has(key)) errors.push(`${key}: unknown field for a "${q.type}" question`);

  // ---- the source ----
  if (!Array.isArray(q.src) || q.src.length < 1 || q.src.length > 4) errors.push("src: one to four sources");
  else {
    q.src.forEach((s, i) => {
      if (s?.wiki === "wd") {
        // Picture questions are built from Wikidata by scripts/build-pictures.mjs.
        if (q.type !== "pic") errors.push(`src[${i}]: only picture questions may cite Wikidata directly`);
        if (!/^Q\d+$/.test(s.title ?? "")) errors.push(`src[${i}].title: a Wikidata id such as Q42`);
        return;
      }
      if (s?.wiki === "puzzle") {
        // A riddle or a sum has no article to cite: its proof is its own working.
        if (q.cat !== "w-riddles") errors.push(`src[${i}]: only a riddle may be its own source`);
        if (typeof s.title !== "string" || !s.title.trim()) errors.push(`src[${i}].title: how the answer is reached, in a few words`);
        if (s.calc !== undefined && calculate(s.calc) === null) errors.push(`src[${i}].calc: a sum made of numbers, + - * / % and brackets`);
        if (!q.note && q.type !== "odd") errors.push("note: a riddle explains its answer at the reveal");
        return;
      }
      if (!Object.hasOwn(WIKIS, s?.wiki)) errors.push(`src[${i}].wiki: one of ${Object.keys(WIKIS).join(", ")}`);
      if (typeof s?.title !== "string" || !s.title.trim()) errors.push(`src[${i}].title: the article's exact title`);
      if (!Array.isArray(s?.ev) || s.ev.length < 2 || s.ev.length > 5 || s.ev.some((e) => typeof e !== "string" || loose(e).length < 2)) {
        errors.push(`src[${i}].ev: two to five short pieces of text that appear close together in the article`);
      }
    });
    // An article whose title is the answer (a singer's own page) shows the answer by being it.
    const evidence = q.src.flatMap((s) => (Array.isArray(s?.ev) ? [...s.ev, ...(q.set ? [String(s.title ?? "").replace(/\s*\(.*\)$/, "")] : [])] : [])).map(loose);
    const cited = (text) => {
      const want = loose(text);
      return evidence.some((e) => e.includes(want) || (e.length >= 3 && want.includes(e)));
    };
    const wd = q.src.every((s) => s?.wiki === "wd" || s?.wiki === "puzzle");
    // A sum has to come out at the answer.
    for (const s of q.src) {
      const sum = s?.wiki === "puzzle" && s.calc !== undefined ? calculate(s.calc) : null;
      if (sum === null) continue;
      const said = q.type === "num" ? q.a : Number(String(q.a?.en ?? "").match(/-?\d[\d,]*(\.\d+)?/)?.[0].replace(/,/g, ""));
      if (Math.abs(sum - said) > 1e-9) errors.push(`src: ${s.calc} comes to ${sum}, not ${said}`);
    }
    // The evidence has to contain the answer itself, not just words around it.
    if (!wd && ["mc", "fill", "emoji"].includes(q.type) && q.a?.en) {
      const digits = /^\d+$/.test(loose(q.a.en).replace(/\s/g, ""));
      if (!digits && loose(q.a.en).length > 3 && !cited(q.a.en) && !cited(q.a.ar)) errors.push("src: no piece of evidence contains the right answer as the source writes it");
    }
    if (!wd && q.type === "num" && Number.isInteger(q.a) && !evidence.some((e) => /\d/.test(e))) errors.push("src: the evidence for a number question must include the number");
    if (!wd && q.type === "order" && Array.isArray(q.items)) {
      for (const item of q.items) {
        const digits = String(item?.v ?? "").replace(/[^\d]/g, "");
        if (digits && !evidence.some((e) => e.replace(/\s/g, "").includes(digits))) errors.push(`src: no evidence contains the value "${item.v}"`);
      }
    }
  }
  return errors;
}

/** A fingerprint of everything in a question. Any edit changes it, and the question must be checked again. */
export function hashQuestion(q) {
  const sorted = (value) => {
    if (Array.isArray(value)) return value.map(sorted);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted(value[k])]));
    return value;
  };
  return createHash("sha1").update(JSON.stringify(sorted(q))).digest("hex").slice(0, 16);
}

/** Reads every pack file: [{ name, file, questions }]. A broken file is reported, not thrown. */
export function readPacks(only = []) {
  const files = only.length ? only.map((f) => path.resolve(f)) : readdirSync(PACKS_DIR).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(PACKS_DIR, f));
  return files.map((file) => {
    const name = path.basename(file, ".json");
    try {
      const data = JSON.parse(readFileSync(file, "utf8"));
      const questions = Array.isArray(data) ? data : data.questions;
      if (!Array.isArray(questions)) throw new Error('expected {"questions": [...]}');
      return { name, file, questions, error: null };
    } catch (err) {
      return { name, file, questions: [], error: String(err.message ?? err) };
    }
  });
}

/** The check record of a pack: { [question id]: { h, at, src: [...] } }. */
export function readChecked(name) {
  try {
    return JSON.parse(readFileSync(path.join(CHECKED_DIR, `${name}.json`), "utf8"));
  } catch {
    return {};
  }
}

/** The main text of a question in English, for messages and for spotting repeats. */
export function headline(q) {
  if (q.type === "who") return `Who am I? ${q.a?.en ?? ""}`;
  return q.q?.en ?? "";
}

/**
 * What makes two questions the same one. Many share their wording ("who is
 * this?", "which of these is not a Pixar film?", "put these in order"), so a
 * photo, an emoji puzzle or a list is told apart by what it shows.
 */
export function askedKey(q) {
  if (q?.type === "pic") return String(q.img);
  const listed = q?.type === "odd" ? [q.a, ...(q.x ?? [])] : q?.type === "order" ? (q.items ?? []) : [];
  return [loose(headline(q)), q?.type === "emoji" ? q.emoji : "", ...listed.map((o) => loose(o?.en ?? "")).sort()].join("|");
}
