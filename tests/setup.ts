// Runs before every unit test file. Tests get a small library of their own
// (so they do not change as real questions are added), a throwaway data
// folder, and drawn placeholders instead of photos fetched from Wikimedia.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Question } from "@/lib/types";

const dir = mkdtempSync(path.join(tmpdir(), "molok-test-"));
mkdirSync(dir, { recursive: true });

export const FIXTURE_CATS = ["a-film", "w-geo", "w-science"];
const TYPES = ["mc", "tf", "num", "order", "odd", "who", "fill", "emoji", "pic"] as const;

function make(cat: string, type: (typeof TYPES)[number], d: 1 | 2 | 3, n: number): Question {
  const id = `fx-${cat}-${type}-${d}-${n}`;
  const bi = (text: string) => ({ ar: `${text} ع`, en: text });
  const base = { id, cat, d, type, src: [{ wiki: "en", title: "Test", rev: 1 }] };
  const options = { a: bi(`Right ${id}`), x: [bi(`Wrong A ${id}`), bi(`Wrong B ${id}`), bi(`Wrong C ${id}`)] };
  switch (type) {
    case "tf":
      return { ...base, q: bi(`Statement ${id}`), a: n % 2 === 0, note: bi("The truth") };
    case "num":
      return { ...base, q: bi(`How many ${id}`), a: 1000 + n * 10 + d, unit: bi("things") };
    case "order":
      return { ...base, q: bi(`Order ${id}`), items: [1, 2, 3, 4].map((v) => ({ ...bi(`Item ${v}`), v: String(1900 + v * 10) })) };
    case "who":
      return { ...base, clues: [1, 2, 3, 4].map((c) => bi(`Clue ${c} ${id}`)), ...options };
    case "odd":
      return { ...base, q: bi(`Odd ${id}`), ...options, why: bi("Because") };
    case "emoji":
      return { ...base, q: bi(`Emoji ${id}`), emoji: "🦁👑", ...options };
    case "pic":
      return { ...base, q: bi(`Who is this ${id}`), img: `https://upload.wikimedia.org/secret-name-${id}.jpg`, ...options };
    case "fill":
      return { ...base, q: bi(`Fill ___ ${id}`), ...options };
    default:
      return { ...base, q: bi(`Question ${id}`), ...options, note: bi("A note") };
  }
}

const questions: Question[] = [];
for (const cat of FIXTURE_CATS) for (const type of TYPES) for (const d of [1, 2, 3] as const) for (const n of [0, 1]) questions.push(make(cat, type, d, n));

// Well-known names for the show round to write backwards (it uses easy picture questions).
for (const [ar, en] of [
  ["عمرو دياب", "Amr Diab"],
  ["محمد صلاح", "Mohamed Salah"],
  ["الإسكندرية", "Alexandria"],
  ["المغرب", "Morocco"],
]) {
  const id = `fx-name-${en.toLowerCase().replace(/ /g, "-")}`;
  questions.push({
    id,
    cat: "w-science",
    d: 1,
    type: "pic",
    kind: "singer",
    q: { ar: "مين ده؟ ع", en: "Who is this?" },
    img: `https://upload.wikimedia.org/secret-name-${id}.jpg`,
    a: { ar, en },
    x: [
      { ar: `غلط أ ${id}`, en: `Wrong A ${id}` },
      { ar: `غلط ب ${id}`, en: `Wrong B ${id}` },
      { ar: `غلط ج ${id}`, en: `Wrong C ${id}` },
    ],
    src: [{ wiki: "wd", title: "Q1" }],
  });
}

const file = path.join(dir, "library.json");
writeFileSync(file, JSON.stringify({ count: questions.length, questions }));

process.env.MOLOK_LIBRARY = file;
process.env.MOLOK_DATA_DIR = path.join(dir, "data");
process.env.MOLOK_FAKE_IMAGES = "1";
