import { dealHand, DEAL_BODY_CHARS } from "@/lib/deal";
import { getCrew } from "@/lib/server/crews";
import { imageKey, warm } from "@/lib/server/images";
import { libraryFor } from "@/lib/server/library";
import { readBody, respond } from "@/lib/server/respond";

// Deals the questions for a game played on one phone, answers included (there
// is no second screen to keep them from). Unseen questions first, as online. A
// long game is dealt in parts (see src/lib/deal.ts).
export async function POST(request: Request) {
  return respond(async () => {
    const body = await readBody(request, DEAL_BODY_CHARS);
    const crew = getCrew(body.crew);
    const dealt = dealHand(libraryFor(crew.id), body, crew.seen);
    // The first photos must be ready before play starts; the rest load while it goes on.
    const ready = await Promise.all(dealt.map((q, i) => (!q.img ? true : i < 15 ? warm(q.img) : (void warm(q.img), true))));
    const questions = dealt.filter((_, i) => ready[i]).map((q) => (q.img ? { ...q, img: `/api/img/${imageKey(q.img)}` } : q));
    return { questions };
  });
}
