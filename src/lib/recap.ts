// The questions of the game this browser is playing, kept as each answer is
// shown, for the list on the final screen. Only this browser has it: it lists
// what you saw and what you answered, and starts over with the next game.

import { formatNumber } from "./engine";
import { readStored, writeStored } from "./storage";
import { STRINGS } from "./strings";
import type { Answer, Bi, PublicQuestion, RoomView } from "./types";

export interface RecapItem {
  key: string;
  cat: string;
  q: Bi;
  a: Bi;
  /** Null when you did not answer. */
  ok: boolean | null;
  /** What you chose, when it was wrong and can be put in words. */
  mine: Bi | null;
}
interface Recap {
  code: string;
  game: string;
  items: RecapItem[];
}

const both = (text: string): Bi => ({ ar: text, en: text });
const gameOf = (key: string) => key.split(":")[0];

function read(): Recap | null {
  try {
    const kept = JSON.parse(readStored("recap") ?? "null") as Recap | null;
    return kept && Array.isArray(kept.items) ? kept : null;
  } catch {
    return null;
  }
}

/** The question in one line: the last clue of a "who am I?", the emoji of a title in emoji. */
function headline(q: PublicQuestion, clues: Bi[] | null): Bi {
  const last = clues?.at(-1);
  if (q.type === "who" && last) return last;
  const extra = q.emoji ? both(q.emoji) : q.big;
  const text = q.text ?? both("");
  return extra ? { ar: `${text.ar} ${extra.ar}`.trim(), en: `${text.en} ${extra.en}`.trim() } : text;
}

function inWords(q: PublicQuestion, answer: Answer | null): Bi | null {
  if (typeof answer === "boolean") return q.type === "tf" ? (answer ? { ar: STRINGS.ar.tfTrue, en: STRINGS.en.tfTrue } : { ar: STRINGS.ar.tfFalse, en: STRINGS.en.tfFalse }) : null;
  if (typeof answer !== "number") return null;
  return q.type === "num" ? both(formatNumber(answer)) : (q.options?.[answer] ?? null);
}

/** Keeps the question on the table once its answer shows. Called on every view; a question counts once. */
export function noteReveal(view: RoomView) {
  const { q, sol } = view;
  const me = view.players.find((p) => p.id === view.you);
  if (!q || !sol || !me) return;
  const kept = read();
  const game = gameOf(q.key);
  const items = kept?.code === view.code && kept.game === game ? kept.items : [];
  if (items.some((item) => item.key === q.key)) return;
  const wrong = me.correct === false;
  items.push({ key: q.key, cat: q.cat, q: headline(q, sol.clues), a: sol.text, ok: me.correct, mine: wrong ? inWords(q, view.yours.answer) : null });
  writeStored("recap", JSON.stringify({ code: view.code, game, items } satisfies Recap));
}

/** The room the home page offers a way back to, if it is still this one. */
export function forgetRoom(code: string) {
  if (lastRoom(readStored("lastroom")) === code) writeStored("lastroom", null);
}

const ROOM_LIFE_MS = 6 * 60 * 60 * 1000;
/** The room this browser last had a seat in, today. */
export function lastRoom(raw: string | null): string | null {
  if (!raw) return null; // always so on the server, which must not read the clock while it prerenders
  try {
    const kept = JSON.parse(raw) as { code: string; at: number } | null;
    return kept && /^[A-Z]{4}$/.test(kept.code) && Date.now() - kept.at < ROOM_LIFE_MS ? kept.code : null;
  } catch {
    return null;
  }
}

/** The questions of the game that just ended in this room. */
export function recapOf(raw: string | null, code: string): RecapItem[] {
  if (!raw) return [];
  const kept = read();
  return kept?.code === code ? kept.items : [];
}
