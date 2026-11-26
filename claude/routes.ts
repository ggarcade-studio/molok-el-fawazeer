import * as crews from "@/app/api/crews/route";
import * as deal from "@/app/api/deal/route";
import * as health from "@/app/api/health/route";
import * as action from "@/app/api/rooms/[code]/action/route";
import * as events from "@/app/api/rooms/[code]/events/route";
import * as join from "@/app/api/rooms/[code]/join/route";
import * as room from "@/app/api/rooms/[code]/route";
import * as screen from "@/app/api/rooms/[code]/screen/route";
import * as rooms from "@/app/api/rooms/route";
import * as seen from "@/app/api/seen/route";

// The game server's own request handlers (src/app/api), run inside the page.
// A request is answered here when it concerns this page: a room it hosts, or
// anything that is not a room (crews, a one-phone deal). claude/relay.ts
// decides which; this only matches the path to its handler.

const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function dispatch(method: string, path: string, body?: string, signal?: AbortSignal): Promise<Response> {
  const url = new URL(path, "http://molok.local");
  const request = new Request(url, {
    method,
    body: method === "GET" || method === "HEAD" ? undefined : (body ?? ""),
    headers: { "Content-Type": "application/json" },
    signal,
  });
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "rooms", "ABCD", "join"]
  const ctx = (code: string) => ({ params: Promise.resolve({ code }) });
  try {
    switch (parts[1]) {
      case "rooms": {
        if (parts.length === 2 && method === "POST") return await rooms.POST(request);
        const code = parts[2] ?? "";
        if (parts.length === 3 && method === "GET") return await room.GET(request, ctx(code));
        if (parts[3] === "join" && method === "POST") return await join.POST(request, ctx(code));
        if (parts[3] === "action" && method === "POST") return await action.POST(request, ctx(code));
        if (parts[3] === "screen" && method === "POST") return await screen.POST(request, ctx(code));
        if (parts[3] === "events" && method === "GET") return await events.GET(request, ctx(code));
        break;
      }
      case "crews":
        return method === "POST" ? await crews.POST(request) : await crews.GET(request);
      case "deal":
        if (method === "POST") return await deal.POST(request);
        break;
      case "seen":
        if (method === "POST") return await seen.POST(request);
        break;
      case "health":
        return await health.GET();
      case "host-info":
        return json({ addresses: [] });
    }
  } catch (err) {
    console.error(err);
    return json({ error: "server" }, 500);
  }
  return json({ error: "not-found" }, 404);
}
