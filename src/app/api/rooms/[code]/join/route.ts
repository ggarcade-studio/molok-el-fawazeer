import { joinRoom } from "@/lib/server/rooms";
import { readBody, respond } from "@/lib/server/respond";

export async function POST(request: Request, ctx: RouteContext<"/api/rooms/[code]/join">) {
  const { code } = await ctx.params;
  return respond(async () => {
    const body = await readBody(request);
    return joinRoom(code, body.name);
  });
}
