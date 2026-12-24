import showPrompts from "../data/show.json";
import { pickRound, showRound } from "./engine";
import { CATEGORY_IDS, DEAL_PART, MIX_IDS, QTYPES, type Mix, type QType, type Question } from "./types";

// Dealing the questions of a game played on one phone, for the server's
// /api/deal (src/app/api/deal/route.ts on Node, cloudflare/src/worker.ts on
// Cloudflare). Unseen questions first, five at a time so the difficulty rises
// and falls as it does online, and a show-round prompt in every fifth turn.
//
// A long game is dealt in parts of at most DEAL_PART questions: the phone asks
// again with the ids it already has (`used`) and how many it has (`from`), so
// no question repeats and the show-round turns stay one in five. A part costs
// a few milliseconds of work, within a Cloudflare Worker's limit per request.

/** The largest request body /api/deal takes: the ids a long game has already dealt fit in it. */
export const DEAL_BODY_CHARS = 24_000;
const MAX_USED = 400;

export function dealHand(pool: readonly Question[], body: Record<string, unknown>, seen: Map<string, number>): Question[] {
  const list = (value: unknown, known: string[]) => (Array.isArray(value) ? known.filter((k) => value.includes(k)) : []);
  const cats = list(body.cats, CATEGORY_IDS);
  // "Closest number" needs several guesses at once, so it is left out of a one-phone game.
  const wanted = list(body.types, QTYPES) as QType[];
  const types = (wanted.length ? wanted : QTYPES).filter((t) => t !== "num");
  const mix: Mix = MIX_IDS.includes(body.mix as Mix) ? (body.mix as Mix) : "normal";
  const n = Math.min(DEAL_PART, Math.max(2, Number(body.n) || 20));
  const from = Math.max(0, Math.floor(Number(body.from) || 0));
  const used = new Set<string>(Array.isArray(body.used) ? body.used.filter((id): id is string => typeof id === "string").slice(0, MAX_USED) : []);

  const dealt: Question[] = [];
  // Five at a time, so the difficulty rises and falls as it does online.
  while (dealt.length < n) {
    const hand = pickRound(pool, { cat: null, spread: true, n: Math.min(5, n - dealt.length), mix, cats, types, seen, used });
    if (!hand.length) break;
    for (const q of hand) {
      used.add(q.id);
      dealt.push(q);
    }
  }
  // Show-round prompts, said out loud and judged by the table: one in every five turns.
  if (body.show !== false && from + dealt.length >= 10) {
    for (let at = (((4 - from) % 5) + 5) % 5; at < dealt.length; at += 5) {
      const [prompt] = showRound(pool, showPrompts, { game: Math.floor((from + at) / 5), used });
      if (prompt) dealt.splice(at, 1, prompt);
    }
  }
  return dealt;
}
