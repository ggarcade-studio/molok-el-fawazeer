import { withoutFlagged } from "@/lib/engine";
import type { Question } from "@/lib/types";
import { getCrew } from "./crews";

// The Claude edition's question library: the same call as
// src/lib/server/library.ts. The page fetches library.json, published beside
// it, before the game starts (see claude/main.tsx), so every phone holds the
// questions. The ones a crew reported are left out for that crew.

let all: Question[] = [];

export function setLibrary(questions: Question[]) {
  all = questions;
}

export const library = (): Question[] => all;

/** The questions a crew may be asked. */
export const libraryFor = (crew: string): Question[] => withoutFlagged(all, getCrew(crew).flagged);
