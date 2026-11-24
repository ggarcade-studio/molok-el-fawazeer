import { connection } from "next/server";
import { stockOf } from "@/lib/engine";
import { addCrew, getCrew, listCrews, resetCrew } from "@/lib/server/crews";
import { library } from "@/lib/server/library";
import { readBody, respond } from "@/lib/server/respond";
import { CATEGORY_IDS, QTYPES, type QType } from "@/lib/types";

// Crews are the groups of friends whose seen questions the server remembers.
// GET lists them with the size of the library; with ?crew=&cats=&types= it
// also says how many questions fit those choices and how many are unseen.
export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const pick = (name: string, known: string[]) => (url.searchParams.get(name) ?? "").split(",").filter((v) => known.includes(v));
  const all = library();
  const crew = getCrew(url.searchParams.get("crew"));
  const stock = stockOf(all, pick("cats", CATEGORY_IDS), pick("types", QTYPES) as QType[], crew.seen);
  return Response.json({ crews: listCrews(), total: all.length, crew: crew.id, stock }, { headers: { "Cache-Control": "no-store" } });
}

// POST {name} adds a crew; POST {reset: id} forgets what a crew has seen.
export async function POST(request: Request) {
  return respond(async () => {
    const body = await readBody(request);
    if (typeof body.reset === "string") return { ok: resetCrew(body.reset), crews: listCrews() };
    const crew = addCrew(body.name);
    if (!crew) return Response.json({ error: "bad-request" }, { status: 400 });
    return { crew, crews: listCrews() };
  });
}
