import "server-only";
import type { Staged } from "../engine";
import type { Question, RoomEvent } from "../types";
import { flagQuestion, getCrew, markSeen } from "./crews";
import { imageKey, isWarm, warm } from "./images";
import { libraryFor } from "./library";
import * as engine from "./room-engine";
import { EMPTY_ROOM_MS, HOST_GRACE_MS, randomCode, ROOM_IDLE_MS, RoomError, type Room } from "./room-engine";
import { recordAnswers } from "./stats";

export { ANSWER_MS, BLUFF_INTRO_MS, BLUFF_REVEAL_MS, cleanName, INTRO_MS, PICK_MS, REVEAL_MS, RoomError, SCORES_MS, WAGER_MS } from "./room-engine";

// Online rooms live in this server's memory. That is all a party needs: one
// Node process (your PC behind a tunnel, or any always-on host) holds every
// room, runs the clock, decides who buzzed first and keeps the answers secret
// until the reveal. The rules themselves are in room-engine.ts; this keeps
// the rooms, their live feeds and one timer per room.
//
// It does mean rooms are lost on restart, and that the game cannot be spread
// over several serverless instances (the Cloudflare build keeps each room in a
// Durable Object instead). What each crew has already been asked is kept on
// disk (see crews.ts).

const MAX_ROOMS = 500;

type Listener = (event: RoomEvent) => void;

/** A room and what this server keeps beside it: its live feeds and its timer. */
interface Held {
  room: Room;
  listeners: Map<Listener, string>; // listener → player or screen id
  timer: ReturnType<typeof setTimeout> | null;
  /** The moment the timer was set for, so it is only set again when that changes. */
  armed: Room["due"];
}

// Next.js can load this module more than once (one copy per route in dev), so
// the rooms hang off globalThis to stay shared.
const store = globalThis as unknown as { __molokRooms?: Map<string, Held>; __molokSweep?: ReturnType<typeof setInterval> };
const rooms: Map<string, Held> = (store.__molokRooms ??= new Map());

const heldOf = (room: Room) => rooms.get(room.code);

function send(held: Held | undefined, pid: string | null, event: RoomEvent) {
  if (!held) return;
  for (const [listener, id] of held.listeners) if (pid === null || id === pid) listener(event);
}

engine.setRoomDeps({
  library: libraryFor,
  seen: (crew) => getCrew(crew).seen,
  markSeen,
  flagQuestion,
  recordAnswers,
  imageKey,
  isWarm,
  warm: (url) => void warm(url),
  broadcast(room) {
    const held = heldOf(room);
    if (!held) return;
    for (const [listener, pid] of held.listeners) listener({ type: "state", state: engine.viewFor(room, pid) });
  },
  react: (room, from, emoji) => send(heldOf(room), null, { type: "react", from, emoji }),
  dismiss(room, pid) {
    const held = heldOf(room);
    if (!held) return;
    for (const [listener, id] of held.listeners) {
      if (id !== pid) continue;
      listener({ type: "gone" });
      held.listeners.delete(listener);
    }
  },
});

if (!store.__molokSweep) {
  store.__molokSweep = setInterval(sweep, 60_000);
  store.__molokSweep.unref?.();
}

function sweep() {
  const now = Date.now();
  for (const held of rooms.values()) {
    const idle = now - held.room.touchedAt;
    const empty = held.listeners.size === 0;
    if (idle > ROOM_IDLE_MS || (empty && idle > EMPTY_ROOM_MS)) closeRoom(held);
  }
}

function closeRoom(held: Held) {
  if (held.timer) clearTimeout(held.timer);
  held.timer = null;
  send(held, null, { type: "gone" });
  rooms.delete(held.room.code);
}

/** Keeps the room's one timer set for the moment its clock next needs to act. */
function sync(held: Held) {
  const due = held.room.due;
  if (due === held.armed) return;
  if (held.timer) clearTimeout(held.timer);
  held.timer = null;
  held.armed = due;
  if (!due) return;
  held.timer = setTimeout(
    () => {
      held.timer = null;
      held.armed = null;
      if (rooms.get(held.room.code) !== held) return;
      engine.fireDue(held.room);
      sync(held);
    },
    Math.max(0, due.at - Date.now()),
  );
}

/** Runs a change to a room, then sets its timer for whatever the change left waiting. */
function change<T>(code: string, run: (room: Room, held: Held) => T): T {
  const held = rooms.get(code.toUpperCase());
  if (!held) throw new RoomError("not-found", 404);
  try {
    return run(held.room, held);
  } finally {
    sync(held);
  }
}

function newCode(): string {
  for (let i = 0; i < 50; i++) {
    const code = randomCode();
    if (!rooms.has(code)) return code;
  }
  throw new Error("no free room code");
}

/** Opens an empty room for one format. Whoever joins first becomes the host. */
export function createRoom(input: { format?: unknown; crew?: unknown } = {}): string {
  if (rooms.size >= MAX_ROOMS) {
    sweep();
    if (rooms.size >= MAX_ROOMS) throw new RoomError("busy", 503);
  }
  const room = engine.newRoom(newCode(), input.format, getCrew(input.crew).id);
  rooms.set(room.code, { room, listeners: new Map(), timer: null, armed: null });
  return room.code;
}

export function roomSummary(code: string) {
  return change(code, (room) => engine.roomSummary(room));
}

export function joinRoom(code: string, rawName: unknown): { pid: string; token: string } {
  return change(code, (room) => engine.joinRoom(room, rawName));
}

/** A seat for a big screen (a TV or laptop that shows the game but does not play). */
export function joinScreen(code: string): { pid: string; token: string } {
  return change(code, (room) => engine.joinScreen(room));
}

export function subscribe(code: string, pid: string, token: string, listener: Listener): () => void {
  const held = rooms.get(code.toUpperCase());
  const player = change(code, (room, held) => {
    const player = engine.seatOf(room, pid, token) === "player";
    held.listeners.set(listener, pid);
    engine.arrive(room, pid);
    listener({ type: "state", state: engine.viewFor(room, pid) });
    if (player) engine.broadcast(room);
    return player;
  });

  return () => {
    if (!held) return;
    held.listeners.delete(listener);
    if (!player || rooms.get(held.room.code) !== held) return;
    change(code, (room) => {
      // The host dropped. A page refresh comes back within seconds, so wait a
      // little before handing the room to someone who is still here.
      if (engine.depart(room, pid)) {
        setTimeout(() => {
          if (rooms.get(room.code) !== held) return;
          change(code, (room) => {
            if (engine.handOver(room, pid)) engine.broadcast(room);
          });
        }, HOST_GRACE_MS).unref?.();
      }
      engine.broadcast(room);
    });
  };
}

export function act(code: string, body: Record<string, unknown>) {
  change(code, (room) => engine.act(room, body));
}

/** Tests only: the full question on the table, answer included. */
export function peek(code: string): { question: Question; staged: Staged } | null {
  const live = rooms.get(code.toUpperCase())?.room.live;
  return live ? { question: live.s.q, staged: live.s } : null;
}
