"use client";

// A room's live connection in the Cloudflare build: one WebSocket per open room
// page, to the room's Durable Object (cloudflare/src/room.ts). The Node server
// sends server-sent events instead (see components/useRoom.ts). Moves travel
// over the same socket while it is open, which costs a fraction of an HTTP request.

import type { RoomEvent } from "./types";

export interface RoomSocketHandlers {
  event: (event: RoomEvent) => void;
  lost: (lost: boolean) => void;
  /** The room refused this seat: the room is gone ("not-found") or the seat is no longer valid. */
  refused: (reason: string) => void;
}

/** A keep-alive every 30 s, answered by Cloudflare without waking the room, keeps quiet sockets from being closed. */
const PING_MS = 30_000;
const MAX_RETRY_MS = 10_000;

/** The open socket of each room, for sendOverSocket. */
const sockets = new Map<string, WebSocket>();

/** The room's live feed for one seat (a player's or a big screen's), over a WebSocket. Returns a function that closes it. */
export function connectRoomSocket(code: string, seat: { pid: string; token: string }, on: RoomSocketHandlers): () => void {
  let socket: WebSocket | null = null;
  let stopped = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;

  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    clearInterval(ping);
    if (socket && sockets.get(code) === socket) sockets.delete(code);
    socket?.close(1000);
  };

  const connect = () => {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${scheme}//${location.host}/api/rooms/${code}/ws`);
    socket = ws;
    ws.onopen = () => {
      // The seat's secret goes in the first message, never in the address.
      ws.send(JSON.stringify({ type: "hello", pid: seat.pid, token: seat.token }));
      sockets.set(code, ws);
      failures = 0;
      on.lost(false);
      ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), PING_MS);
    };
    ws.onmessage = (msg) => {
      if (msg.data === "pong") return;
      let event: RoomEvent | { type: "refused"; reason: string };
      try {
        event = JSON.parse(msg.data);
      } catch {
        return;
      }
      if (event.type === "refused") {
        stop();
        on.refused(event.reason);
        return;
      }
      if (event.type === "gone") stop();
      on.event(event);
    };
    ws.onclose = () => {
      clearInterval(ping);
      if (sockets.get(code) === ws) sockets.delete(code);
      if (stopped) return;
      // Try again, waiting a little longer each time, as an EventSource would.
      on.lost(true);
      retry = setTimeout(connect, Math.min(MAX_RETRY_MS, 1000 * 2 ** failures++));
    };
  };

  connect();
  return stop;
}

/** Sends a move over the room's open socket. False when there is none, so the caller can use HTTP instead. */
export function sendOverSocket(code: string, message: Record<string, unknown>): boolean {
  const ws = sockets.get(code);
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(message));
  return true;
}
