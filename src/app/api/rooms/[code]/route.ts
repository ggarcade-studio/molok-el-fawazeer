import { roomSummary } from "@/lib/server/rooms";
import { respond } from "@/lib/server/respond";

// Lets the join screen say "room not found" or "room is full" before asking for a name.
export async function GET(_request: Request, ctx: RouteContext<"/api/rooms/[code]">) {
  const { code } = await ctx.params;
  return respond(() => roomSummary(code));
}
