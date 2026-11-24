import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Question } from "../types";
import { flaggedCount, isFlagged } from "./flags";

// The question library. It is read from disk on the server and never bundled
// into a page, so the answers stay here until the room reveals them.
//
// The file is built by `npm run questions:build` from the packs that passed
// their checks. MOLOK_LIBRARY points tests at a library of their own.
// Questions the players reported during a game are left out.

let cache: { file: string; all: Question[]; flagged: number; playable: Question[] } | null = null;

export function library(): Question[] {
  const file = process.env.MOLOK_LIBRARY ?? path.join(process.cwd(), "src", "data", "library.json");
  if (cache?.file !== file) {
    const data = JSON.parse(readFileSync(file, "utf8")) as { questions: Question[] };
    cache = { file, all: data.questions, flagged: -1, playable: [] };
  }
  if (cache.flagged !== flaggedCount()) {
    cache.flagged = flaggedCount();
    cache.playable = cache.all.filter((q) => !isFlagged(q.id));
  }
  return cache.playable;
}
