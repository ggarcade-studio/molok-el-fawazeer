import { dispatch } from "./routes";
import { CLIENT, runtime, writer, type NamedRoom } from "./runtime";

// How phones reach a room when there is no game server.
//
// The page that opens a room hosts it: the room lives in that page, run by the
// same code the server runs (src/lib/server/rooms.ts), and that page answers
// everyone's requests. The others reach it through the page's shared
// documents:
//
//   games/<CODE>              who hosts the room, so others can find it
//   games/<CODE>/in/<page>    each page's latest requests to the host
//   games/<CODE>/live/feed    the host's answers, and each player's live view
//
// A request also goes over the room's live channel (topic "rq", answered on
// "rs"), which is quicker but may drop a message; the documents are the
// reliable path, and the host answers each request once.
//
// The screens are unchanged: they call fetch("/api/…") and open
// EventSource("/api/rooms/…/events") as they do with the real server, and
// install() below routes those calls here.

interface Req {
  id: string;
  t: number; // when it was sent, by the sender's clock
  k: "http" | "sub" | "unsub";
  m?: string; // method
  p?: string; // path
  b?: string; // body
  of?: string; // for unsub: the id of the sub request
}

interface Reply {
  id: string;
  s: number;
  b: string;
}

/** One player's live view as the host last saw it. */
interface SubOut {
  s: string | null; // the latest "state" event
  sn: number; // bumped with every new state
  e: { n: number; d: string }[]; // the last few other events (reactions, "gone")
  en: number;
  x: string | null; // why the host refused the feed, if it did
  end: boolean;
}

interface Feed {
  host: string;
  subs: Record<string, SubOut>;
  replies: Record<string, Reply[]>;
}

const STALE_REQUEST_MS = 60_000;
const REPLY_TIMEOUT_MS = 9000;
const ROOM_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const json = (body: unknown, status = 200) => Response.json(body, { status });
let counter = 0;
const newId = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const roomName = (code: string) => `g-${code.toLowerCase()}`;

/** Reads a server-sent-events stream and hands on each event. */
async function pump(res: Response, sink: { message(data: string): void; named(event: string, data: string): void; end(): void }) {
  const reader = res.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let at: number;
        while ((at = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          let event = "message";
          const data: string[] = [];
          for (const line of block.split("\n")) {
            if (line.startsWith("event: ")) event = line.slice(7);
            else if (line.startsWith("data: ")) data.push(line.slice(6));
          }
          if (!data.length) continue; // a keep-alive comment
          if (event === "message") sink.message(data.join("\n"));
          else sink.named(event, data.join("\n"));
        }
      }
    } catch {
      // the feed was closed
    }
  }
  sink.end();
}

// ---------------------------------------------------------------- hosting

class Hosted {
  private feed: Feed = { host: CLIENT, subs: {}, replies: {} };
  private handled = new Map<string, Set<string>>(); // page → request ids answered
  private streams = new Map<string, { client: string; abort: AbortController }>();
  private lastSeen = new Map<string, number>(); // page → when it last showed it was there
  private inRoom = new Set<string>(); // pages seen in the live room at least once
  private here = new Set<string>(); // pages in the live room now
  private named: NamedRoom | null = null;
  private stops: (() => void)[] = [];
  private saveFeed: (body: Record<string, unknown>) => void;

  constructor(readonly code: string) {
    this.saveFeed = writer(() => runtime.db?.doc(`games/${code}/live/feed`) ?? null, 120);
  }

  async start() {
    const db = runtime.db;
    if (!db) return;
    await db.doc(`games/${this.code}`).set({ code: this.code, host: CLIENT, at: Date.now() });
    this.touch();
    this.stops.push(
      db.collection(`games/${this.code}/in`).onSnapshot(
        (snap) => {
          for (const doc of snap.docs) {
            const data = doc.data();
            if (!data || !Array.isArray(data.reqs)) continue;
            this.lastSeen.set(doc.id, Math.max(this.lastSeen.get(doc.id) ?? 0, Date.now()));
            for (const req of data.reqs) this.handle(doc.id, req as Req);
          }
        },
        () => {},
      ),
    );
    if (runtime.room) {
      try {
        const named = await runtime.room.join(roomName(this.code));
        this.named = named;
        await named.presence({ c: CLIENT, host: this.code });
        this.stops.push(
          named.on("rq", (msg) => {
            const data = msg.data as { c?: unknown; q?: unknown } | undefined;
            if (data && typeof data.c === "string" && data.q && typeof data.q === "object") this.handle(data.c, data.q as Req);
          }),
          named.onPeers(({ peers }) => {
            const now = Date.now();
            this.here = new Set();
            for (const peer of peers) {
              const c = peer.presence?.c;
              if (typeof c !== "string") continue;
              this.here.add(c);
              this.inRoom.add(c);
              this.lastSeen.set(c, now);
            }
          }),
        );
      } catch {
        this.named = null;
      }
    }
    const check = setInterval(() => void this.checkUp(), 4000);
    this.stops.push(() => clearInterval(check));
  }

  /** Ends the feeds of pages that have gone, and clears up when the room has closed. */
  private async checkUp() {
    const now = Date.now();
    // onPeers reports changes only: a page still in the live room is still here.
    for (const c of this.here) this.lastSeen.set(c, now);
    for (const stream of this.streams.values()) {
      const seen = this.lastSeen.get(stream.client) ?? 0;
      const limit = this.inRoom.has(stream.client) ? 15_000 : 50_000;
      if (now - seen > limit) stream.abort.abort();
    }
    const res = await dispatch("GET", `/api/rooms/${this.code}`);
    if (res.status === 404) await this.close();
  }

  private handle(client: string, req: Req) {
    if (!req || typeof req.id !== "string" || !/^[a-z0-9_]{1,40}$/.test(client)) return;
    let done = this.handled.get(client);
    if (!done) this.handled.set(client, (done = new Set()));
    if (done.has(req.id)) return;
    done.add(req.id);
    if (done.size > 80) done.delete(done.values().next().value as string);
    this.lastSeen.set(client, Date.now());
    if (typeof req.t === "number" && Date.now() - req.t > STALE_REQUEST_MS) return; // left over from earlier
    if (req.k === "http" && typeof req.m === "string" && typeof req.p === "string") void this.http(client, req);
    else if (req.k === "sub" && typeof req.p === "string") this.sub(client, req);
    else if (req.k === "unsub" && typeof req.of === "string") this.streams.get(`${client}_${req.of}`)?.abort.abort();
  }

  private async http(client: string, req: Req) {
    if (!req.p!.startsWith(`/api/rooms/${this.code}`)) return this.reply(client, { id: req.id, s: 403, b: '{"error":"forbidden"}' });
    const res = await dispatch(req.m!, req.p!, typeof req.b === "string" ? req.b : undefined);
    this.reply(client, { id: req.id, s: res.status, b: await res.text() });
  }

  private sub(client: string, req: Req) {
    if (!req.p!.startsWith(`/api/rooms/${this.code}/events`)) return this.reply(client, { id: req.id, s: 403, b: "{}" });
    const sid = `${client}_${req.id}`;
    const abort = new AbortController();
    const out: SubOut = { s: null, sn: 0, e: [], en: 0, x: null, end: false };
    this.streams.set(sid, { client, abort });
    this.feed.subs[sid] = out;
    void dispatch("GET", req.p!, undefined, abort.signal).then((res) =>
      pump(res, {
        message: (data) => {
          if (data.startsWith('{"type":"state"')) {
            out.s = data;
            out.sn++;
          } else {
            out.e = [...out.e.slice(-5), { n: ++out.en, d: data }];
          }
          this.touch();
        },
        named: (event, data) => {
          if (event === "refused") {
            out.x = data;
            this.touch();
          }
        },
        end: () => {
          this.streams.delete(sid);
          out.end = true;
          this.touch();
          // Keep the last view a little while for a slow phone, then let it go.
          setTimeout(() => {
            if (this.feed.subs[sid] === out) {
              delete this.feed.subs[sid];
              this.touch();
            }
          }, 20_000);
        },
      }),
    );
    this.reply(client, { id: req.id, s: 200, b: "{}" });
  }

  private reply(client: string, reply: Reply) {
    this.feed.replies[client] = [...(this.feed.replies[client] ?? []).slice(-4), reply];
    this.touch();
    if (this.named && reply.b.length < 3000) void this.named.emit("rs", { c: client, r: reply }).catch(() => {});
  }

  private touch() {
    this.saveFeed({ host: CLIENT, at: Date.now(), subs: this.feed.subs, replies: this.feed.replies });
  }

  async close() {
    hosting.delete(this.code);
    this.stops.forEach((stop) => stop());
    for (const stream of this.streams.values()) stream.abort.abort();
    void this.named?.leave().catch(() => {});
    await removeRoomDocs(this.code);
  }
}

async function removeRoomDocs(code: string) {
  const db = runtime.db;
  if (!db) return;
  try {
    const inbox = await db.collection(`games/${code}/in`).get();
    for (const doc of inbox.docs) await db.doc(`games/${code}/in/${doc.id}`).delete();
    await db.doc(`games/${code}/live/feed`).delete();
    await db.doc(`games/${code}`).delete();
  } catch {
    // tidied next time
  }
}

const hosting = new Map<string, Hosted>();

/** Opens a room in this page and tells the others where to find it. */
async function openRoom(body?: string): Promise<Response> {
  const db = runtime.db;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await dispatch("POST", "/api/rooms", body);
    if (!res.ok || !db) return res;
    const { code } = (await res.clone().json()) as { code: string };
    // Another page may host a room with the same code; then pick another.
    const taken = await db
      .doc(`games/${code}`)
      .get()
      .catch(() => null);
    const owner = taken?.exists ? taken.data() : null;
    if (owner && owner.host !== CLIENT && Date.now() - Number(owner.at) < ROOM_MAX_AGE_MS) continue;
    const hosted = new Hosted(code);
    hosting.set(code, hosted);
    await hosted.start();
    return res;
  }
  return json({ error: "busy" }, 503);
}

/** Clears rooms this tab hosted before a reload (they ended with it), and rooms over a day old. */
export async function tidyRooms() {
  const db = runtime.db;
  if (!db) return;
  try {
    const games = await db.collection("games").get();
    for (const doc of games.docs) {
      const data = doc.data() ?? {};
      if ((data.host === CLIENT && !hosting.has(doc.id)) || Date.now() - Number(data.at ?? 0) > ROOM_MAX_AGE_MS) await removeRoomDocs(doc.id);
    }
  } catch {
    // tidied next time
  }
}

// ---------------------------------------------------------------- joining

class Guest {
  private reqs: Req[] = [];
  private waiting = new Map<string, (reply: Reply) => void>();
  private watchers = new Map<string, (out: SubOut | undefined) => void>();
  private feed: Feed | null = null;
  private named: NamedRoom | null = null;
  private saveIn: (body: Record<string, unknown>) => void;
  private hostPresent = false;
  private hostLeftAt = Date.now(); // a grace period while the live room connects
  private beat: ReturnType<typeof setInterval> | null = null;

  constructor(
    readonly code: string,
    readonly host: string,
  ) {
    this.saveIn = writer(() => runtime.db?.doc(`games/${code}/in/${CLIENT}`) ?? null);
  }

  async start() {
    const db = runtime.db!;
    db.doc(`games/${this.code}/live/feed`).onSnapshot(
      (snap) => {
        const data = snap.data() as Feed | undefined;
        if (!data) return;
        this.feed = data;
        for (const reply of data.replies?.[CLIENT] ?? []) this.settle(reply);
        for (const [sid, watch] of this.watchers) watch(data.subs?.[sid]);
      },
      () => {},
    );
    if (runtime.room) {
      try {
        const named = await runtime.room.join(roomName(this.code));
        this.named = named;
        await named.presence({ c: CLIENT });
        named.on("rs", (msg) => {
          const data = msg.data as { c?: unknown; r?: Reply } | undefined;
          if (data?.c === CLIENT && data.r && typeof data.r.id === "string") this.settle(data.r);
        });
        named.onPeers(({ peers }) => {
          const present = peers.some((p) => p.presence?.c === this.host);
          if (this.hostPresent && !present) this.hostLeftAt = Date.now();
          this.hostPresent = present;
        });
      } catch {
        this.named = null;
      }
    }
    // Without the live room, the host learns this page is still here from a beat in its inbox.
    if (!this.named) this.beat = setInterval(() => this.saveIn({ reqs: this.reqs, at: Date.now() }), 15_000);
  }

  /** False once the host's page has been away from the live room for a while. */
  hostHere(): boolean {
    return !this.named || this.hostPresent || Date.now() - this.hostLeftAt < 10_000;
  }

  private settle(reply: Reply) {
    const done = this.waiting.get(reply.id);
    if (!done) return;
    this.waiting.delete(reply.id);
    done(reply);
  }

  send(req: Omit<Req, "id" | "t">, wait = true): Promise<Reply | null> & { id: string } {
    const full: Req = { ...req, id: newId(), t: Date.now() };
    this.reqs = [...this.reqs.slice(-7), full];
    this.saveIn({ reqs: this.reqs, at: Date.now() });
    void this.named?.emit("rq", { c: CLIENT, q: full }).catch(() => {});
    const promise = new Promise<Reply | null>((resolve) => {
      if (!wait) return resolve(null);
      const timer = setTimeout(() => {
        this.waiting.delete(full.id);
        resolve(null);
      }, REPLY_TIMEOUT_MS);
      this.waiting.set(full.id, (reply) => {
        clearTimeout(timer);
        resolve(reply);
      });
      // The answer may already be in the feed (a quick host).
      for (const reply of this.feed?.replies?.[CLIENT] ?? []) if (reply.id === full.id) this.settle(reply);
    });
    return Object.assign(promise, { id: full.id });
  }

  watch(sid: string, fn: (out: SubOut | undefined) => void): () => void {
    this.watchers.set(sid, fn);
    fn(this.feed?.subs?.[sid]);
    return () => this.watchers.delete(sid);
  }
}

const guests = new Map<string, Promise<Guest | null>>();

function guestOf(code: string): Promise<Guest | null> {
  let found = guests.get(code);
  if (!found) {
    found = (async () => {
      const snap = await runtime
        .db!.doc(`games/${code}`)
        .get()
        .catch(() => null);
      const data = snap?.exists ? snap.data() : null;
      if (!data || typeof data.host !== "string" || Date.now() - Number(data.at) > ROOM_MAX_AGE_MS) return null;
      const guest = new Guest(code, data.host);
      await guest.start();
      return guest;
    })();
    guests.set(code, found);
    // A room that was not there may open later: look again next time.
    void found.then((guest) => {
      if (!guest) guests.delete(code);
    });
  }
  return found;
}

// ---------------------------------------------------------------- routing

const roomOf = (path: string) => /^\/api\/rooms\/([A-Z]{4})(?:[/?]|$)/.exec(path)?.[1] ?? null;
const isRemote = (code: string | null): code is string => code !== null && !hosting.has(code) && runtime.db !== null;

async function route(method: string, path: string, body?: string): Promise<Response> {
  const code = roomOf(path);
  if (isRemote(code)) {
    const guest = await guestOf(code);
    if (!guest) return json({ error: "not-found" }, 404);
    const reply = await guest.send({ k: "http", m: method, p: path, b: body });
    if (!reply) return json({ error: "server" }, 504);
    return new Response(reply.b, { status: reply.s, headers: { "Content-Type": "application/json" } });
  }
  if (method === "POST" && path === "/api/rooms") return openRoom(body);
  return dispatch(method, path, body);
}

type Listener = (event: MessageEvent) => void;

/** EventSource for "/api/rooms/…/events": from this page when it hosts the room, otherwise through the host's feed. */
class RoomFeed {
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: Listener | null = null;
  readyState = 0;
  private listeners = new Map<string, Set<Listener>>();
  private stop: (() => void) | null = null;
  private closed = false;

  constructor(readonly url: string) {
    void this.begin();
  }

  addEventListener(type: string, fn: Listener) {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
  }

  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }

  close() {
    this.closed = true;
    this.readyState = 2;
    this.stop?.();
    this.stop = null;
  }

  private fire(type: string, data?: string) {
    if (this.closed) return;
    const event = type === "open" || type === "error" ? new Event(type) : new MessageEvent(type, { data });
    if (type === "open") {
      this.readyState = 1;
      this.onopen?.(event);
    } else if (type === "error") this.onerror?.(event);
    else if (type === "message") this.onmessage?.(event as MessageEvent);
    this.listeners.get(type)?.forEach((fn) => fn(event as MessageEvent));
  }

  private async begin() {
    const code = roomOf(this.url);
    if (!isRemote(code)) {
      const abort = new AbortController();
      this.stop = () => abort.abort();
      const res = await dispatch("GET", this.url, undefined, abort.signal);
      this.fire("open");
      void pump(res, { message: (d) => this.fire("message", d), named: (e, d) => this.fire(e, d), end: () => {} });
      return;
    }
    const guest = await guestOf(code);
    if (this.closed) return;
    if (!guest) return this.fire("refused", JSON.stringify({ reason: "not-found" }));
    const request = guest.send({ k: "sub", p: this.url });
    const sid = `${CLIENT}_${request.id}`;
    let sn = 0;
    let en = 0;
    let refused = false;
    let up = false;
    const unwatch = guest.watch(sid, (out) => {
      if (!out) return;
      if (out.x && !refused) {
        refused = true;
        return this.fire("refused", out.x);
      }
      if (out.sn > sn && out.s) {
        sn = out.sn;
        if (!up) {
          up = true;
          this.fire("open");
        }
        this.fire("message", out.s);
      }
      for (const event of out.e ?? []) {
        if (event.n > en) {
          en = event.n;
          this.fire("message", event.d);
        }
      }
    });
    // Say so when the host's page is away, and when it is back.
    const health = setInterval(() => {
      const here = guest.hostHere();
      if (here && !up && sn > 0) {
        up = true;
        this.fire("open");
      } else if (!here && up) {
        up = false;
        this.fire("error");
      }
    }, 2000);
    this.stop = () => {
      unwatch();
      clearInterval(health);
      guest.send({ k: "unsub", of: request.id }, false);
    };
    if (this.closed) this.stop();
    const ack = await request;
    if (!ack && !this.closed && sn === 0) this.fire("error");
  }
}

/** Routes the screens' calls to the game server ("/api/…") to the room's host, or to this page. */
export function install() {
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : null;
    if (!raw || !raw.startsWith("/api/")) return realFetch(input, init);
    const method = (init?.method ?? "GET").toUpperCase();
    return route(method, raw, typeof init?.body === "string" ? init.body : undefined);
  };
  (window as unknown as { EventSource: unknown }).EventSource = RoomFeed;
}
