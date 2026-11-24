import { getCrew, markSeen } from "@/lib/server/crews";
import { library } from "@/lib/server/library";
import { readBody, respond } from "@/lib/server/respond";

// A one-phone game reports the questions it asked, so the crew is not asked
// them again next time.
export async function POST(request: Request) {
  return respond(async () => {
    const body = await readBody(request);
    const known = new Set(library().map((q) => q.id));
    const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string" && known.has(id)).slice(0, 200) : [];
    if (ids.length) markSeen(getCrew(body.crew).id, ids);
    return { ok: true, marked: ids.length };
  });
}
