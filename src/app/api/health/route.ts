import { connection } from "next/server";
import { library } from "@/lib/server/library";

// For hosts and containers to check the game is up. It is reachable without
// the site password, and says nothing private.
export async function GET() {
  await connection();
  return Response.json({ ok: true, questions: library().length }, { headers: { "Cache-Control": "no-store" } });
}
