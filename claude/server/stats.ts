import type { Difficulty } from "@/lib/types";

// The Claude edition does not learn from play: answers are not counted, and
// every question keeps the difficulty it was written with. Same calls as
// src/lib/server/stats.ts, doing nothing.

export const MIN_ANSWERS = 12;

export function flushStats() {}

export function recordAnswers(id: string, results: { correct: boolean; pick?: string }[]) {
  void id;
  void results;
}

export const statsVersion = () => 0;

export const tallyOf = (id: string): null => {
  void id;
  return null;
};

export function earnedDifficulty(id: string): Difficulty | null {
  void id;
  return null;
}

export function resetStats() {}
