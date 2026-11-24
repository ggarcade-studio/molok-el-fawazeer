import { RoomError, subscribe } from "@/lib/server/rooms";
import type { RoomEvent } from "@/lib/types";

// The live feed of a room, as server-sent events. Each player keeps one open
// and receives the room as they are allowed to see it whenever it changes.
export async function GET(request: Request, ctx: RouteContext<"/api/rooms/[code]/events">) {
  const { code } = await ctx.params;
  const url = new URL(request.url);
  const pid = url.searchParams.get("pid") ?? "";
  const token = url.searchParams.get("token") ?? "";

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        unsubscribe?.();
        unsubscribe = null;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      const send = (event: RoomEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          close();
          return;
        }
        if (event.type === "gone") close();
      };

      try {
        unsubscribe = subscribe(code, pid, token, send);
      } catch (err) {
        // Tell the browser why, then end the stream so it stops retrying.
        const reason = err instanceof RoomError ? err.code : "server";
        controller.enqueue(encoder.encode(`event: refused\ndata: ${JSON.stringify({ reason })}\n\n`));
        controller.close();
        return;
      }

      // A comment line every 15s keeps tunnels and proxies from closing a quiet feed.
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          close();
        }
      }, 15000);

      request.signal.addEventListener("abort", close);
    },
    cancel() {
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
      unsubscribe = null;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform stops compression from holding events back
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
