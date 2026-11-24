import { createRoom } from "@/lib/server/rooms";
import { readBody, respond } from "@/lib/server/respond";

// Opens an empty room for one format (everyone answers, or buzzer) and one
// crew. Whoever joins first becomes the host.
export async function POST(request: Request) {
  return respond(async () => {
    const body = await readBody(request);
    return { code: createRoom({ format: body.format, crew: body.crew }) };
  });
}
