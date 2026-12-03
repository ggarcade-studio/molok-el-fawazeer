import "server-only";
import { RoomError } from "./rooms";

/** Runs a room operation and turns its outcome into a JSON response. */
export async function respond(run: () => unknown | Promise<unknown>): Promise<Response> {
  try {
    const result = await run();
    return Response.json(result ?? { ok: true });
  } catch (err) {
    if (err instanceof RoomError) return Response.json({ error: err.code }, { status: err.status });
    if (err instanceof SyntaxError) return Response.json({ error: "bad-request" }, { status: 400 });
    console.error(err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

export async function readBody(request: Request, maxChars = 12000): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > maxChars) throw new SyntaxError("too large");
  const body = text ? JSON.parse(text) : {};
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new SyntaxError("not an object");
  return body as Record<string, unknown>;
}
