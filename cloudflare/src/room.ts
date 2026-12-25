// One Durable Object per room code (env.ROOM.idFromName(code)). It does on
// Cloudflare what src/lib/server/rooms.ts does on the Node server, with the
// same rules (src/lib/server/room-engine.ts): seats the players, runs the
// clock, keeps the answers until the reveal, decides who buzzed first and scores.
//
// Everything the room needs is kept in its storage, so the object can sleep
// between moves while the phones stay connected (hibernatable WebSockets) and
// wake up where it left off. One alarm does all the timed work: whatever the
// room's clock is waiting for (room.due), handing the room on when the host has
// gone, noticing phones that went quiet, and deleting the room once nobody uses it.
//
// Photos: when a round opens, the room fetches that round's photos from
// Wikimedia (two at a time) and keeps them in its storage until it is deleted.
// A photo that cannot be had swaps its question for another, as on Node. Phones
// get them through the Worker (/api/img/<code>/<key>), under random keys.

import { DurableObject } from "cloudflare:workers";
import * as engine from "../../src/lib/server/room-engine";
import { EMPTY_ROOM_MS, HOST_GRACE_MS, ROOM_IDLE_MS, RoomError, type Room as RoomState } from "../../src/lib/server/room-engine";
import type { RoomEvent } from "../../src/lib/types";
import * as data from "./data";
import { fetchPhoto, PHOTO_CONCURRENCY, type Photo } from "./photos";

const ROOM_KEY = "room";
const photoKey = (url: string) => `photo:${url}`;
/** How old this isolate's copy of the reported questions and earned difficulties may be. A game's start always reads them again. */
const LIBRARY_FRESH_MS = 10 * 60 * 1000;
/**
 * A phone not heard from for this long (no keep-alive ping, no message) has
 * gone without closing its connection: it is closed and shown offline. Phones
 * ping every 30 s. The check runs when the oldest phone's silence would reach
 * the limit, but never sooner than one step away.
 */
const SILENT_MS = 90_000;
const PRESENCE_STEP_MS = 20_000;
/** An alarm may go off a moment early; what is due this close is done now. */
const EARLY_MS = 5;
/** Photo keys kept per room; the oldest go first. */
const MAX_KEYS = 120;
/** The largest message a phone may send, as the Node server's request bodies. */
export const MAX_MESSAGE_CHARS = 12_000;

/** What the Worker hands back to the browser: an HTTP status and a JSON body. */
export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

/** Shorter waits for the local checks, set through the Worker's test-only routes and kept with the room. */
export interface Timing {
  hostGraceMs?: number;
  emptyMs?: number;
  silentMs?: number;
  stepMs?: number;
  /** The load replay's compressed clock: a pause (round intro, reveal, standings) lasts at most this long. */
  pauseMs?: number;
}

/** Billable work, counted by this code for the local load replay (one row per key read or written). */
export interface Meter {
  requests: number;
  messages: number;
  alarms: number;
  rowsRead: number;
  rowsWritten: number;
}

interface Stored {
  room: RoomState;
  /** The host whose last connection closed, and when; "" while the host is here. */
  hostAway: string;
  hostAwayAt: number;
  /** When the last connection closed; 0 while anyone is connected. */
  emptySince: number;
  /** Photo key → photo address, for /api/img. */
  keys: Record<string, string>;
  /** Photo address → kept in storage (true), or could not be fetched (false). */
  photos: Record<string, boolean>;
  /** Only in local checks. */
  timing?: Timing;
}

/** Each room's meter, kept by the isolate so it survives the object sleeping (local checks only read it). */
const meters = new Map<string, Meter>();

/** Kept on each socket, so it survives the object sleeping. */
interface Attachment {
  /** Whose seat this is; null until the phone has said so in its first message. */
  pid: string | null;
  role: "player" | "screen" | null;
  /** When the phone last sent a message (its keep-alive pings are timed by the runtime). */
  at: number;
}

/** Messages to a phone besides the room's own events. */
type Outgoing = RoomEvent | { type: "refused"; reason: string };

/** What one call into the room rules did, besides changing the room. */
interface Effects {
  changed: boolean;
  reacts: RoomEvent[];
  dismissed: string[];
}

const ok: Reply = { status: 200, body: { ok: true } };
const fail = (error: string, status: number): Reply => ({ status, body: { error } });
const asReply = (err: unknown): Reply => {
  if (err instanceof RoomError) return fail(err.code, err.status);
  throw err;
};

const attachmentOf = (ws: WebSocket) => (ws.deserializeAttachment() as Attachment | null) ?? { pid: null, role: null, at: 0 };

function send(ws: WebSocket, message: Outgoing) {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // the socket is closing
  }
}

/** Marks a socket as no one's, so it is never counted twice or sent the room again. */
function forget(ws: WebSocket) {
  try {
    ws.serializeAttachment({ pid: null, role: null, at: 0 } satisfies Attachment);
  } catch {
    // already closed
  }
}

function close(ws: WebSocket, code: number, reason: string) {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}

// The room rules reach the stores and the connections through these. Each call
// into the rules runs without waiting, so `current` is the room being run.
let current: { room: Room; effects: Effects } | null = null;
let db: D1Database | null = null;
const database = () => {
  if (!db) throw new Error("no database");
  return db;
};

engine.setRoomDeps({
  library: data.libraryFor,
  seen: data.seenBy,
  markSeen: (crew, ids) => data.markSeen(database(), crew, ids),
  flagQuestion: (crew, id) => data.flagQuestion(database(), crew, id),
  recordAnswers: (id, results) => data.recordAnswers(database(), id, results),
  imageKey: (url) => current!.room.imageKey(url),
  isWarm: (url) => current!.room.isWarm(url),
  warm: (url) => current!.room.warm(url),
  broadcast: () => {
    if (current) current.effects.changed = true;
  },
  react: (_room, from, emoji) => current?.effects.reacts.push({ type: "react", from, emoji }),
  dismiss: (_room, pid) => current?.effects.dismissed.push(pid),
});

export class Room extends DurableObject<Env> {
  private stored: Stored | null = null;
  /** When the alarm is set for; undefined until read again after waking up. */
  private alarmAt: number | null | undefined;
  /** One change at a time, in the order they arrive. */
  private queue: Promise<unknown> = Promise.resolve();
  private photoQueue: string[] = [];
  private photoBusy = new Set<string>();
  private meter: Meter;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    db = env.DB;
    const id = ctx.id.toString();
    if (!meters.has(id)) meters.set(id, { requests: 0, messages: 0, alarms: 0, rowsRead: 0, rowsWritten: 0 });
    this.meter = meters.get(id)!;
    // Keep-alive pings are answered by the runtime without waking the object, and are not charged.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // Runs again after every wake-up: one row read.
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<Stored>(ROOM_KEY);
      this.meter.rowsRead++;
      this.stored = stored ?? null;
      if (this.stored) this.recount(this.stored.room);
    });
  }

  // ---- called by the Worker ----

  /** Opens an empty room under this code for one format and crew, unless one is already here. */
  async create(code: string, format: unknown, crew: string): Promise<Reply> {
    this.meter.requests++;
    return this.exclusive(async () => {
      if (this.stored) return fail("taken", 409);
      await data.loadLibrary(this.env.DB, LIBRARY_FRESH_MS);
      await data.loadCrew(this.env.DB, crew, 0);
      // Nobody is connected yet, so an unused room goes the way of an empty one.
      this.stored = { room: engine.newRoom(code, format, crew), hostAway: "", hostAwayAt: 0, emptySince: Date.now(), keys: {}, photos: {} };
      await this.save();
      return { status: 200, body: { code } };
    });
  }

  /** Lets the join screen say "room not found" or "room is full" before asking for a name. */
  summary(): Reply {
    this.meter.requests++;
    if (!this.stored) return fail("not-found", 404);
    return { status: 200, body: engine.roomSummary(this.stored.room) };
  }

  async join(rawName: unknown): Promise<Reply> {
    this.meter.requests++;
    return this.change((room) => ({ status: 200, body: engine.joinRoom(room, rawName) }));
  }

  /** A seat for a big screen: a TV or laptop that shows the game but does not play. */
  async screen(): Promise<Reply> {
    this.meter.requests++;
    return this.change((room) => ({ status: 200, body: engine.joinScreen(room) }), { save: true });
  }

  /** A move sent over HTTP, for when a phone's socket is not open. */
  async act(body: Record<string, unknown>): Promise<Reply> {
    this.meter.requests++;
    return this.change((room) => {
      engine.act(room, body);
      return ok;
    }, { fresh: body.type === "start" || body.type === "lobby" });
  }

  /** A photo for a picture question, by the key the room gave it. */
  async photo(key: string): Promise<Photo | null> {
    this.meter.requests++;
    const url = this.stored?.keys[key];
    if (!url || !this.stored?.photos[url]) return null;
    this.meter.rowsRead++;
    return (await this.ctx.storage.get<Photo>(photoKey(url))) ?? null;
  }

  /** A phone's live connection. It says whose seat it is in its first message, so the secret never sits in a URL or a log. */
  async fetch(request: Request): Promise<Response> {
    this.meter.requests++;
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return Response.json({ error: "websocket required" }, { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid: null, role: null, at: Date.now() } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- test-only, reached through the Worker's /api/test routes in local checks ----

  metrics(): Meter {
    return { ...this.meter };
  }

  async setTiming(timing: Timing): Promise<Reply> {
    return this.exclusive(async () => {
      if (!this.stored) return fail("not-found", 404);
      this.stored.timing = timing;
      await this.save();
      return { status: 200, body: { ok: true, timing } };
    });
  }

  /** The question on the table, answer included, for checks that play a room. */
  peek(): { question: unknown; staged: unknown } | null {
    const live = this.stored?.room.live;
    return live ? { question: live.s.q, staged: live.s } : null;
  }

  private ms(key: keyof Timing, fallback: number): number {
    return this.stored?.timing?.[key] ?? fallback;
  }

  // ---- the phones' sockets ----

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    this.meter.messages++;
    const attachment = attachmentOf(ws);
    ws.serializeAttachment({ ...attachment, at: Date.now() } satisfies Attachment); // the phone was heard
    if (typeof message !== "string" || message.length > MAX_MESSAGE_CHARS) return;
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(message);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    const { pid, role } = attachment;
    if (msg.type === "hello") {
      if (!pid) await this.hello(ws, msg);
      return;
    }
    if (!pid || role !== "player") return;
    await this.change(
      (room) => {
        engine.act(room, { ...msg, pid, token: room.players.get(pid)?.token });
        return ok;
      },
      { fresh: msg.type === "start" || msg.type === "lobby" },
    ).catch(() => {});
  }

  async webSocketClose(ws: WebSocket, code: number) {
    close(ws, code === 1005 || code === 1006 ? 1000 : code, "closing");
    await this.disconnected(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.disconnected(ws);
  }

  private async hello(ws: WebSocket, msg: Record<string, unknown>) {
    if (!this.stored) return this.refuse(ws, "not-found");
    const pid = typeof msg.pid === "string" ? msg.pid : "";
    const reply = await this.change((room) => {
      const role = engine.seatOf(room, pid, msg.token);
      ws.serializeAttachment({ pid, role, at: Date.now() } satisfies Attachment);
      engine.arrive(room, pid);
      const stored = this.stored!;
      stored.emptySince = 0;
      if (stored.hostAway === pid) stored.hostAway = "";
      // A player's arrival changes what everyone sees; a screen only needs the room itself.
      if (role === "player") engine.broadcast(room);
      else send(ws, { type: "state", state: engine.viewFor(room, pid) });
      return ok;
    });
    if (reply.status !== 200) this.refuse(ws, String(reply.body.error));
  }

  private refuse(ws: WebSocket, reason: string) {
    send(ws, { type: "refused", reason });
    forget(ws);
    close(ws, 4000, reason);
  }

  private async disconnected(ws: WebSocket) {
    const { pid, role } = attachmentOf(ws);
    forget(ws); // counted once, even if an error and a close both arrive
    if (!pid || !this.stored) return;
    await this.change((room) => {
      this.departed(room, pid, role);
      return ok;
    }).catch(() => {});
  }

  /** One of a seat's connections has gone (closed, or silent too long). */
  private departed(room: RoomState, pid: string, role: Attachment["role"]) {
    const stored = this.stored!;
    if (this.openSockets().length === 0) stored.emptySince = Date.now();
    if (role !== "player") return;
    // The host dropped. A page refresh comes back within seconds, so the room is
    // handed on only if they are still gone after a grace period (see alarm()).
    if (engine.depart(room, pid)) {
      stored.hostAway = pid;
      stored.hostAwayAt = Date.now();
    }
    engine.broadcast(room);
  }

  // ---- the clock ----

  async alarm() {
    this.meter.requests++;
    this.meter.alarms++;
    this.alarmAt = null; // this one has gone off
    await this.exclusive(async () => {
      const stored = this.stored;
      if (!stored) return;
      const now = Date.now();
      // Nobody is using the room any more: it is deleted.
      const empty = this.openSockets().length === 0 && stored.emptySince && now >= stored.emptySince + this.ms("emptyMs", EMPTY_ROOM_MS);
      if (now >= stored.room.touchedAt + ROOM_IDLE_MS || empty) return this.remove();

      // Phones that went quiet without closing are closed and shown offline.
      const silent = this.closeSilent(now);
      await this.run(
        (room) => {
          for (const { pid, role } of silent) if (pid) this.departed(room, pid, role);
          // The host is still gone after the grace period: someone who is here takes the room over.
          if (stored.hostAway && now >= stored.hostAwayAt + this.ms("hostGraceMs", HOST_GRACE_MS)) {
            if (engine.handOver(room, stored.hostAway)) engine.broadcast(room);
            stored.hostAway = "";
          }
          for (let i = 0; i < 5 && room.due && room.due.at <= Date.now() + EARLY_MS; i++) engine.fireDue(room);
        },
        { save: silent.length > 0 },
      );
      await this.schedule();
    });
  }

  /** Closes the connections not heard from within the silence limit; returns whose they were. */
  private closeSilent(now: number): Attachment[] {
    const silent: Attachment[] = [];
    const limit = this.ms("silentMs", SILENT_MS);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN || now - this.lastHeard(ws) < limit) continue;
      silent.push(attachmentOf(ws));
      forget(ws);
      close(ws, 4001, "silent"); // a phone that is still there reconnects
    }
    return silent;
  }

  /** When a phone was last heard: its last keep-alive ping (answered by the runtime) or its last message. */
  private lastHeard(ws: WebSocket): number {
    return Math.max(attachmentOf(ws).at, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
  }

  /** Sets the one alarm for the earliest thing waiting on the clock. */
  private async schedule() {
    const stored = this.stored;
    if (!stored) return;
    const now = Date.now();
    const times = [stored.room.touchedAt + ROOM_IDLE_MS];
    if (stored.emptySince) times.push(stored.emptySince + this.ms("emptyMs", EMPTY_ROOM_MS));
    if (stored.hostAway) times.push(stored.hostAwayAt + this.ms("hostGraceMs", HOST_GRACE_MS));
    if (stored.room.due) times.push(stored.room.due.at);
    // The presence check, while any phone is connected.
    let oldest = Infinity;
    for (const ws of this.openSockets()) oldest = Math.min(oldest, this.lastHeard(ws));
    if (oldest !== Infinity) times.push(Math.max(oldest + this.ms("silentMs", SILENT_MS), now + this.ms("stepMs", PRESENCE_STEP_MS)));

    const at = Math.min(...times);
    if (this.alarmAt === undefined) {
      this.alarmAt = await this.ctx.storage.getAlarm();
      this.meter.rowsRead++;
    }
    // An alarm that goes off early is harmless (alarm() looks again and sets the next one),
    // so it is only moved when something must happen sooner: fewer writes.
    if (this.alarmAt === null || at < this.alarmAt) {
      await this.ctx.storage.setAlarm(at);
      this.meter.rowsWritten++;
      this.alarmAt = at;
    }
  }

  // ---- running the rules ----

  /** Runs one change after any before it has finished. */
  private exclusive<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  /** A change from outside (a phone, the Worker): turns the room's refusals into replies. */
  private change(apply: (room: RoomState) => Reply, opts: { fresh?: boolean; save?: boolean } = {}): Promise<Reply> {
    return this.exclusive(async () => {
      if (!this.stored) return fail("not-found", 404);
      try {
        return await this.run(apply, opts);
      } catch (err) {
        return asReply(err);
      }
    });
  }

  /**
   * Calls into the room rules (which never wait), then saves the room if it
   * changed, tells the phones, starts fetching any photos the round needs and
   * sends what the game learned to D1. `fresh` reads the crew's seen questions
   * and the reported ones again first, as a game starts.
   */
  private async run<T>(apply: (room: RoomState) => T, opts: { fresh?: boolean; save?: boolean } = {}): Promise<T> {
    const stored = this.stored!;
    const room = stored.room;
    await data.loadLibrary(this.env.DB, opts.fresh ? 0 : LIBRARY_FRESH_MS);
    await data.loadCrew(this.env.DB, room.crew, opts.fresh ? 0 : Infinity);
    const due = room.due;
    const effects: Effects = { changed: false, reacts: [], dismissed: [] };
    current = { room: this, effects };
    let result: T | undefined;
    let error: unknown = null;
    try {
      result = apply(room);
    } catch (err) {
      error = err;
    } finally {
      current = null;
    }
    const pauseMs = stored.timing?.pauseMs;
    if (pauseMs && room.due?.what === "goOn") room.due.at = Math.min(room.due.at, Date.now() + pauseMs);
    if (effects.changed || opts.save || room.due !== due) await this.save();
    for (const pid of effects.dismissed) this.dismiss(pid);
    if (effects.changed) this.broadcast();
    for (const event of effects.reacts) for (const ws of this.openSockets()) if (attachmentOf(ws).pid) send(ws, event);
    this.pumpPhotos();
    await data.flush(this.env.DB);
    if (error) throw error;
    return result as T;
  }

  /** After waking up, a seat counts as here only if it has a socket open now (a restart closes them all). */
  private recount(room: RoomState) {
    const open = new Map<string, number>();
    for (const ws of this.openSockets()) {
      const { pid } = attachmentOf(ws);
      if (pid) open.set(pid, (open.get(pid) ?? 0) + 1);
    }
    for (const player of room.players.values()) player.streams = open.get(player.id) ?? 0;
  }

  private async save() {
    const stored = this.stored;
    if (!stored) return;
    await this.ctx.storage.put(ROOM_KEY, stored);
    this.meter.rowsWritten++;
    await this.schedule();
  }

  /** Deletes the room, its photos included, and tells anyone still connected. */
  private async remove() {
    for (const ws of this.ctx.getWebSockets()) {
      send(ws, { type: "gone" });
      forget(ws);
      close(ws, 1000, "gone");
    }
    this.meter.rowsWritten += 2 + Object.values(this.stored?.photos ?? {}).filter(Boolean).length;
    this.stored = null;
    this.alarmAt = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // ---- photos ----

  /** A fresh, meaningless address for a photo: the Worker serves /api/img/<code>/<key>. */
  imageKey(url: string): string {
    const stored = this.stored!;
    const key = engine.newId();
    stored.keys[key] = url;
    const keys = Object.keys(stored.keys);
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_KEYS))) delete stored.keys[old];
    return `${stored.room.code}/${key}`;
  }

  isWarm(url: string): boolean {
    return this.stored?.photos[url] === true;
  }

  /** Fetches a photo ahead of its question, unless it is here or on its way. */
  warm(url: string) {
    if (!this.stored || url in this.stored.photos || this.photoBusy.has(url) || this.photoQueue.includes(url)) return;
    this.photoQueue.push(url);
  }

  private pumpPhotos() {
    while (this.photoBusy.size < PHOTO_CONCURRENCY && this.photoQueue.length) {
      const url = this.photoQueue.shift()!;
      this.photoBusy.add(url);
      void this.fetchOne(url);
    }
  }

  private async fetchOne(url: string) {
    const photo = await fetchPhoto(url, this.env as Env & { MOLOK_CONTACT?: string; MOLOK_FAKE_IMAGES?: string });
    await this.exclusive(async () => {
      this.photoBusy.delete(url);
      const stored = this.stored;
      if (!stored) return;
      if (photo) {
        await this.ctx.storage.put(photoKey(url), photo);
        this.meter.rowsWritten++;
      }
      stored.photos[url] = Boolean(photo);
      this.pumpPhotos();
      // Saved once the round's photos are all in: one write instead of one per photo.
      if (!this.photoBusy.size && !this.photoQueue.length) await this.save();
    });
  }

  // ---- who is here ----

  private openSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN && attachmentOf(ws).pid);
  }

  /** Sends everyone the room as they are allowed to see it. */
  private broadcast() {
    const stored = this.stored;
    if (!stored) return;
    for (const ws of this.openSockets()) {
      const { pid } = attachmentOf(ws);
      if (pid) send(ws, { type: "state", state: engine.viewFor(stored.room, pid) });
    }
  }

  /** A removed player's connections are told the room is gone for them, and closed. */
  private dismiss(pid: string) {
    for (const ws of this.ctx.getWebSockets()) {
      if (attachmentOf(ws).pid !== pid) continue;
      send(ws, { type: "gone" });
      forget(ws);
      close(ws, 1000, "gone");
    }
  }
}
