import { getCrew, markSeen } from "@/lib/server/crews";
import { library } from "@/lib/server/library";
import { readBody, respond } from "@/lib/server/respond";
import { recordAnswers } from "@/lib/server/stats";

// A one-phone game reports the questions it asked, so the crew is not asked
// them again next time, and how each was answered, so the library learns.
export async function POST(request: Request) {
  return respond(async () => {
    const body = await readBody(request);
    const known = new Set(library().map((q) => q.id));
    const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string" && known.has(id)).slice(0, 200) : [];
    if (ids.length) markSeen(getCrew(body.crew).id, ids);
    const results = Array.isArray(body.results) ? body.results.slice(0, 200) : [];
    let counted = 0;
    for (const r of results) {
      if (!r || typeof r !== "object" || typeof r.id !== "string" || !known.has(r.id) || typeof r.correct !== "boolean") continue;
      recordAnswers(r.id, [{ correct: r.correct, pick: typeof r.pick === "string" ? r.pick : undefined }]);
      counted++;
    }
    return { ok: true, marked: ids.length, counted };
  });
}
