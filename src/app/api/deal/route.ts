import { pickRound, showRound } from "@/lib/engine";
import { getCrew } from "@/lib/server/crews";
import { imageKey, warm } from "@/lib/server/images";
import { library } from "@/lib/server/library";
import { readBody, respond } from "@/lib/server/respond";
import showPrompts from "@/data/show.json";
import { CATEGORY_IDS, MIX_IDS, QTYPES, type Mix, type QType, type Question } from "@/lib/types";

// Deals the questions for a game played on one phone, answers included (there
// is no second screen to keep them from). Unseen questions first, as online.
export async function POST(request: Request) {
  return respond(async () => {
    const body = await readBody(request);
    const list = (value: unknown, known: string[]) => (Array.isArray(value) ? known.filter((k) => value.includes(k)) : []);
    const cats = list(body.cats, CATEGORY_IDS);
    // "Closest number" needs several guesses at once, so it is left out of a one-phone game.
    const wanted = list(body.types, QTYPES) as QType[];
    const types = (wanted.length ? wanted : QTYPES).filter((t) => t !== "num");
    const mix: Mix = MIX_IDS.includes(body.mix as Mix) ? (body.mix as Mix) : "normal";
    const n = Math.min(400, Math.max(2, Number(body.n) || 20));
    const seen = getCrew(body.crew).seen;

    const used = new Set<string>();
    const dealt: Question[] = [];
    // Five at a time, so the difficulty rises and falls as it does online.
    while (dealt.length < n) {
      const hand = pickRound(library(), { cat: null, n: Math.min(5, n - dealt.length), mix, cats, types, seen, used });
      if (!hand.length) break;
      for (const q of hand) {
        used.add(q.id);
        dealt.push(q);
      }
    }
    // Show-round prompts, said out loud and judged by the table: one in every five turns.
    if (body.show !== false && dealt.length >= 10) {
      let game = 0;
      for (let at = 4; at < dealt.length; at += 5) {
        const [prompt] = showRound(library(), showPrompts, { game: game++, used });
        if (prompt) dealt.splice(at, 1, prompt);
      }
    }
    // The first photos must be ready before play starts; the rest load while it goes on.
    const ready = await Promise.all(dealt.map((q, i) => (!q.img ? true : i < 15 ? warm(q.img) : (void warm(q.img), true))));
    const questions = dealt.filter((_, i) => ready[i]).map((q) => (q.img ? { ...q, img: `/api/img/${imageKey(q.img)}` } : q));
    return { questions };
  });
}
