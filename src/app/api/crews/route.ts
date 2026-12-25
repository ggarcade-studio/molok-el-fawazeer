import { connection } from "next/server";
import { crewCookie, crewIdFrom, crewIdsIn, crewsInCookie } from "@/lib/crew-id";
import { stockOf } from "@/lib/engine";
import { addCrew, crewExists, crewsWith, getCrew, resetCrew } from "@/lib/server/crews";
import { libraryFor } from "@/lib/server/library";
import { readBody, respond } from "@/lib/server/respond";
import { CATEGORY_IDS, QTYPES, type QType } from "@/lib/types";

// Crews are the groups of friends whose seen questions the server remembers.
// Each is known only by its code, so this never lists crews: a phone asks about
// the ones it has the codes of.
//
// GET ?crew=<code> says how many questions there are, how many fit ?cats=&types=
// and how many of those the crew has not seen, and whether the crew exists (a
// mistyped code does not). &mine=<codes, comma-separated> adds the names of the
// phone's other crews, and keeps the list in a cookie for it.
export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const pick = (name: string, known: string[]) => (url.searchParams.get(name) ?? "").split(",").filter((v) => known.includes(v));
  const crew = getCrew(crewIdFrom(url.searchParams.get("crew")));
  const mine = crewIdsIn(`${crew.id},${url.searchParams.get("mine") ?? ""}`, ",");
  const all = libraryFor(crew.id);
  const stock = stockOf(all, pick("cats", CATEGORY_IDS), pick("types", QTYPES) as QType[], crew.seen);
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (url.searchParams.has("mine") && crewsInCookie(request.headers.get("Cookie")).join() !== mine.join()) headers["Set-Cookie"] = crewCookie(mine, url.protocol === "https:");
  return Response.json({ crews: crewsWith(mine), total: all.length, crew: crew.id, exists: crewExists(crew.id), stock }, { headers });
}

// POST {name} makes a crew; POST {reset: code} forgets what a crew has seen.
export async function POST(request: Request) {
  return respond(async () => {
    const body = await readBody(request);
    if (typeof body.reset === "string") return { ok: resetCrew(body.reset) };
    const crew = addCrew(body.name);
    if (!crew) throw new SyntaxError("a crew needs a name");
    return { crew };
  });
}
