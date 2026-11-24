import { joinScreen } from "@/lib/server/rooms";
import { respond } from "@/lib/server/respond";

// A seat for a big screen: a TV or laptop that shows the game but does not play.
export async function POST(_request: Request, ctx: RouteContext<"/api/rooms/[code]/screen">) {
  const { code } = await ctx.params;
  return respond(() => joinScreen(code));
}
