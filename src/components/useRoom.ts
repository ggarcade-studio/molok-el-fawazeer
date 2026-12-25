"use client";

// A room's live feed, shared by a player's phone and the big screen: the
// latest view of the room, the gap between the server's clock and this
// device's, reactions floating by, and the sounds everyone hears together.

import { useCallback, useEffect, useRef, useState } from "react";
import { drop } from "@/lib/http";
import { noteReveal } from "@/lib/recap";
import { connectRoomSocket, sendOverSocket } from "@/lib/room-socket";
import { play } from "@/lib/sound";
import type { RoomEvent, RoomView } from "@/lib/types";
import type { Floating } from "./Parts";

/** The Cloudflare build talks to each room over a WebSocket; the Node server (and the claude.ai build) send server-sent events. */
const ON_CLOUDFLARE = process.env.MOLOK_TARGET === "cloudflare";

export interface Seat {
  pid: string;
  token: string;
}

function soundsFor(prev: RoomView | null, next: RoomView) {
  if (!prev) return;
  const me = next.players.find((p) => p.id === next.you);
  if (prev.phase !== next.phase) {
    if (next.phase === "intro") play("round");
    else if (next.phase === "pick" || next.phase === "wager" || next.phase === "write") play("ask");
    // A bluff question's answers are on the table.
    else if (next.phase === "question" && prev.phase === "write") play("reveal");
    else if (next.phase === "done") play("win");
    else if (next.phase === "reveal") {
      // Your own verdict on your phone; a drum roll on the big screen.
      if (next.role === "screen") play("reveal");
      else if (me?.correct === true) play("right");
      else if (me?.correct === false || next.q?.mode === "all") play("wrong");
      else play("reveal");
    }
  }
  if (next.phase !== "question" || !next.q) return;
  if (prev.q?.key !== next.q.key) play("ask");
  else if (next.q.clues.length > (prev.q?.clues.length ?? 0)) play("clue");
  if (next.buzz && !prev.buzz) play("buzz");
  if (!next.buzz && prev.buzz && prev.phase === "question") play("wrong");
}

export function useRoom(code: string, seat: Seat | null, handlers: { onGone: () => void; onRefused: (reason: string) => void }) {
  const [view, setViewState] = useState<RoomView | null>(null);
  const [offset, setOffset] = useState(0); // server clock minus this device's clock
  const [lost, setLost] = useState(false);
  const [floating, setFloating] = useState<Floating[]>([]);
  const viewRef = useRef<RoomView | null>(null);
  const floatId = useRef(0);
  const handlerRef = useRef(handlers);
  useEffect(() => {
    handlerRef.current = handlers;
  });

  useEffect(() => {
    if (!seat) return;
    let close = () => {};
    const onEvent = (event: RoomEvent) => {
      if (event.type === "state") {
        soundsFor(viewRef.current, event.state);
        noteReveal(event.state); // here and not in the page, which can miss an answer the host skips past
        viewRef.current = event.state;
        setOffset(event.state.now - Date.now());
        setViewState(event.state);
        setLost(false);
      } else if (event.type === "react") {
        const from = viewRef.current?.players.find((p) => p.id === event.from);
        const id = ++floatId.current;
        setFloating((list) => [...list.slice(-11), { id, emoji: event.emoji, name: from?.name ?? "", left: 8 + ((id * 37) % 72) }]);
        setTimeout(() => setFloating((list) => list.filter((f) => f.id !== id)), 2700);
      } else if (event.type === "gone") {
        close();
        viewRef.current = null;
        setViewState(null);
        handlerRef.current.onGone();
      }
    };
    // The server refused this seat: the room is gone, or the seat is no longer valid.
    const onRefused = (reason: string) => {
      close();
      viewRef.current = null;
      setViewState(null);
      handlerRef.current.onRefused(reason);
    };

    if (ON_CLOUDFLARE) {
      close = connectRoomSocket(code, seat, { event: onEvent, lost: setLost, refused: onRefused });
      return close;
    }
    const source = new EventSource(`/api/rooms/${code}/events?pid=${encodeURIComponent(seat.pid)}&token=${encodeURIComponent(seat.token)}`);
    close = () => source.close();
    source.onopen = () => setLost(false);
    source.onerror = () => setLost(true);
    source.onmessage = (msg) => onEvent(JSON.parse(msg.data) as RoomEvent);
    source.addEventListener("refused", (msg) => onRefused(JSON.parse((msg as MessageEvent).data).reason));
    return close;
  }, [seat, code]);

  const send = useCallback(
    async (type: string, extra: Record<string, unknown> = {}) => {
      if (!seat) return;
      if (ON_CLOUDFLARE && sendOverSocket(code, { type, ...extra })) return;
      try {
        const res = await fetch(`/api/rooms/${code}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...seat, type, ...extra }),
        });
        drop(res);
      } catch {
        // the live feed will show whether it went through
      }
    },
    [seat, code],
  );

  /** Shows a change at once; the server's copy follows a moment later. */
  const setView = useCallback((next: RoomView) => {
    viewRef.current = next;
    setViewState(next);
  }, []);

  return { view, setView, offset, lost, floating, send };
}
