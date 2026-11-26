import type { Question } from "@/lib/types";
import { flaggedCount, isFlagged } from "./flags";

// The Claude edition's question library: the same call as
// src/lib/server/library.ts. The page fetches library.json, published beside
// it, before the game starts (see claude/main.tsx), so every phone holds the
// questions. Reported questions are left out.

let all: Question[] = [];
let cache: { flagged: number; playable: Question[] } | null = null;

export function setLibrary(questions: Question[]) {
  all = questions;
  cache = null;
}

export function library(): Question[] {
  if (cache?.flagged !== flaggedCount()) cache = { flagged: flaggedCount(), playable: all.filter((q) => !isFlagged(q.id)) };
  return cache.playable;
}
