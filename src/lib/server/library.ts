import "server-only";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withoutFlagged } from "../engine";
import type { Question } from "../types";
import { getCrew } from "./crews";
import { flaggedCount, isFlagged } from "./flags";
import { earnedDifficulty, statsVersion } from "./stats";

// The question library. It is read from disk on the server and never bundled
// into a page, so the answers stay here until the room reveals them.
//
// The file is built by `npm run questions:build` from the packs that passed
// their checks, and travels with the server build (the URL below tells the
// bundler to take this one file along). MOLOK_LIBRARY points tests at a
// library of their own.
//
// Questions taken out of play are left out (flags.ts, for everyone; and for one
// crew, the ones it reported), and a question that enough people have answered
// plays at the difficulty it has earned.

let cache: { file: string; all: Question[]; flagged: number; stats: number; playable: Question[] } | null = null;

/** The questions in play. */
export function library(): Question[] {
  const file = process.env.MOLOK_LIBRARY ?? fileURLToPath(new URL("../../data/library.json", import.meta.url));
  if (cache?.file !== file) {
    const data = JSON.parse(readFileSync(file, "utf8")) as { questions: Question[] };
    cache = { file, all: data.questions, flagged: -1, stats: -1, playable: [] };
  }
  if (cache.flagged !== flaggedCount() || cache.stats !== statsVersion()) {
    cache.flagged = flaggedCount();
    cache.stats = statsVersion();
    cache.playable = cache.all
      .filter((q) => !isFlagged(q.id))
      .map((q) => {
        const earned = earnedDifficulty(q.id);
        return earned && earned !== q.d ? { ...q, d: earned } : q;
      });
  }
  return cache.playable;
}

/** The questions a crew may be asked: those in play, less the ones it reported. */
export const libraryFor = (crew: string): Question[] => withoutFlagged(library(), getCrew(crew).flagged);
