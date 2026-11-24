import { act } from "@/lib/server/rooms";
import { readBody, respond } from "@/lib/server/respond";

// Every move a player makes in a room: change settings, start, answer, react, leave.
export async function POST(request: Request, ctx: RouteContext<"/api/rooms/[code]/action">) {
  const { code } = await ctx.params;
  return respond(async () => {
    const body = await readBody(request);
    act(code, body);
  });
}
