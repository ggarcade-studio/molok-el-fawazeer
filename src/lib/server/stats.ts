import "server-only";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Difficulty } from "../types";

// How each question has actually gone at the table, across every crew: how
// often it was answered, how often rightly, and which option people picked.
// Two things come of it:
//  - once enough people have answered a question, its difficulty follows what
//    happened (a "hard" one everybody gets plays as easy, and the other way);
//  - `npm run questions:stats` lists questions that look wrong, such as an easy
//    one nobody gets, or one where most people pick the same wrong option.
// Kept in data/stats.json, written a moment after it changes.

interface Tally {
  n: number; // answers
  r: number; // right answers
  picks?: Record<string, number>; // option (in English) → times picked
}

/** Answers a question needs before its difficulty follows the table. */
export const MIN_ANSWERS = 12;
const SAVE_AFTER_MS = 2000;

const file = () => path.join(process.env.MOLOK_DATA_DIR ?? path.join(process.cwd(), "data"), "stats.json");
const store = globalThis as unknown as { __molokStats?: { file: string; tallies: Map<string, Tally>; version: number; timer: ReturnType<typeof setTimeout> | null } };

function state() {
  if (store.__molokStats?.file !== file()) {
    let tallies = new Map<string, Tally>();
    try {
      tallies = new Map(Object.entries(JSON.parse(readFileSync(file(), "utf8")) as Record<string, Tally>));
    } catch {
      // nothing played yet
    }
    store.__molokStats = { file: file(), tallies, version: 0, timer: null };
  }
  return store.__molokStats;
}

/** Writes the tallies to disk now. */
export function flushStats() {
  const s = state();
  if (s.timer) clearTimeout(s.timer);
  s.timer = null;
  try {
    mkdirSync(path.dirname(s.file), { recursive: true });
    const tmp = `${s.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(s.tallies)));
    renameSync(tmp, s.file);
  } catch (err) {
    console.error("could not save the question stats:", err);
  }
}

/** Counts answers to one question. `pick` is the chosen option's English text, for options. */
export function recordAnswers(id: string, results: { correct: boolean; pick?: string }[]) {
  if (!results.length) return;
  const s = state();
  const tally = s.tallies.get(id) ?? { n: 0, r: 0 };
  for (const result of results) {
    tally.n++;
    if (result.correct) tally.r++;
    if (result.pick !== undefined) {
      tally.picks ??= {};
      const key = result.pick.slice(0, 60);
      tally.picks[key] = (tally.picks[key] ?? 0) + 1;
    }
  }
  s.tallies.set(id, tally);
  s.version++;
  if (!s.timer) {
    s.timer = setTimeout(flushStats, SAVE_AFTER_MS);
    s.timer.unref?.();
  }
}

/** Changes whenever a tally does, so the library knows to look again. */
export const statsVersion = () => state().version;

export const tallyOf = (id: string): Tally | null => state().tallies.get(id) ?? null;

/** The difficulty a question has earned at the table, once enough people have answered it. */
export function earnedDifficulty(id: string): Difficulty | null {
  const tally = state().tallies.get(id);
  if (!tally || tally.n < MIN_ANSWERS) return null;
  const rate = tally.r / tally.n;
  return rate >= 0.7 ? 1 : rate >= 0.35 ? 2 : 3;
}

/** Tests only: forget everything. */
export function resetStats() {
  const s = state();
  if (s.timer) clearTimeout(s.timer);
  s.timer = null;
  s.tallies.clear();
  s.version++;
}
