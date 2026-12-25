// ملوك الفوازير on Cloudflare. The pages are plain files (the static export in
// out/), which Cloudflare serves without running this Worker. Everything else
// comes here: the API the Node server's route handlers answer (src/app/api/),
// the room page for every room code, and the language redirect that
// src/proxy.ts does on the Node server. Each room is a Durable Object
// (room.ts); what the game remembers between nights is in D1 (data.ts).
//
// The main module may export only the handler and the Durable Object class: the
// runtime treats every export as an entry point.

import { crewCookie, crewIdFrom, crewIdsIn, crewsInCookie } from "../../src/lib/crew-id";
import { DEAL_BODY_CHARS, dealHand } from "../../src/lib/deal";
import { stockOf } from "../../src/lib/engine";
import { langRedirect } from "../../src/lib/lang-redirect";
import { randomCode } from "../../src/lib/server/room-engine";
import { CATEGORY_IDS, QTYPES, type QType } from "../../src/lib/types";
import * as data from "./data";
import { Deal } from "./deal";
import { MAX_MESSAGE_CHARS, Room, type Reply, type Timing } from "./room";

export { Deal, Room };

const ROOM_CODE = /^[A-Z]{4}$/;
/** A one-phone deal's photo holder: "d-" and 16 hex digits. */
const DEAL_ID = /^d-[0-9a-f]{16}$/;
/** The first questions of a deal whose photos must be ready before play starts, as on the Node server. */
const DEAL_READY = 15;
/** Set only by `wrangler dev --var FAWAZEER_TEST_HOOKS:1` in the local checks; never deployed. */
interface TestVars {
  FAWAZEER_TEST_HOOKS?: string;
}
/** Requests that reached this Worker instance (static files never do); read by the load replay. */
let workerRequests = 0;
/** A room that does not answer within 8 seconds is reported as busy rather than left hanging. */
const STORAGE_TIMEOUT_MS = 8000;
/** How old this isolate's copy of the questions taken out of play and earned difficulties may be. */
const LIBRARY_FRESH_MS = 10 * 60 * 1000;
/** How old this isolate's copy of a crew's seen questions may be for the home page's count. */
const SEEN_FRESH_MS = 30 * 1000;
/** How long Cloudflare's cache keeps a photo the Worker has served. Rooms keep their own copy as long as they exist. */
const PHOTO_CACHE_S = 6 * 60 * 60;
const NO_STORE = { "Cache-Control": "no-store" };

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

async function withTimeout(run: () => Promise<Response>): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Response>((resolve) => {
    timer = setTimeout(() => resolve(json({ error: "busy" }, 503)), STORAGE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([run(), timeout]);
  } catch (err) {
    console.error(`call failed: ${err instanceof Error ? err.message : String(err)}`);
    return json({ error: "busy" }, 503);
  } finally {
    clearTimeout(timer);
  }
}

const reply = (run: () => Promise<Reply>) =>
  withTimeout(async () => {
    const { status, body } = await run();
    return json(body, status);
  });

/** A JSON object from a request body, at most as long as the Node server allows. */
async function readBody(request: Request, maxChars = MAX_MESSAGE_CHARS): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > maxChars) return null;
  try {
    const body: unknown = text ? JSON.parse(text) : {};
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const roomOf = (env: Env, code: string) => env.ROOM.get(env.ROOM.idFromName(code));

/** Opens an empty room under a free code. Whoever joins first becomes the host. */
async function createRoom(request: Request, env: Env): Promise<Response> {
  const body = await readBody(request);
  if (!body) return json({ error: "bad-request" }, 400);
  const crew = crewIdFrom(body.crew);
  for (let i = 0; i < 10; i++) {
    const code = randomCode();
    const { status, body: answer } = await roomOf(env, code).create(code, body.format, crew);
    if (status !== 409) return json(answer, status);
  }
  return json({ error: "busy" }, 503);
}

/**
 * Crews are the groups of friends whose seen questions the game remembers. Each
 * is known only by its code, so this never lists crews: a phone asks about the
 * ones it has the codes of (as src/app/api/crews/route.ts on the Node server).
 * POST {name} makes a crew; POST {reset: code} forgets what a crew has seen.
 */
async function crews(request: Request, env: Env, url: URL): Promise<Response> {
  const db = env.DB;
  if (request.method === "POST") {
    const body = await readBody(request);
    if (!body) return json({ error: "bad-request" }, 400);
    if (typeof body.reset === "string") return json({ ok: await data.resetCrew(db, body.reset) });
    const crew = await data.addCrew(db, body.name);
    return crew ? json({ crew }) : json({ error: "bad-request" }, 400);
  }
  await data.loadLibrary(db, LIBRARY_FRESH_MS);
  const pick = (name: string, known: string[]) => (url.searchParams.get(name) ?? "").split(",").filter((v) => known.includes(v));
  const crew = crewIdFrom(url.searchParams.get("crew"));
  const mine = crewIdsIn(`${crew},${url.searchParams.get("mine") ?? ""}`, ",");
  const { seen } = await data.loadCrew(db, crew, SEEN_FRESH_MS);
  const all = data.libraryFor(crew);
  const stock = stockOf(all, pick("cats", CATEGORY_IDS), pick("types", QTYPES) as QType[], seen);
  const known = await data.crewsWith(db, mine, crew);
  // Someone has made, or played as, a crew with this code. A mistyped code is one nobody has.
  const exists = Boolean(known[0].name) || seen.size > 0;
  const answer = json({ crews: known, total: all.length, crew, exists, stock });
  // The phone's crews, kept in a cookie too: a browser may clear a page's own storage after a week without a visit.
  if (url.searchParams.has("mine") && crewsInCookie(request.headers.get("Cookie")).join() !== mine.join()) answer.headers.append("Set-Cookie", crewCookie(mine, url.protocol === "https:"));
  return answer;
}

/**
 * Deals the questions for a game played on one phone, answers included (there is
 * no second screen to keep them from), in parts (src/lib/deal.ts). The deal's
 * photos are fetched and kept by a Deal object of its own; the first ones must be
 * ready before play starts, and a question whose photo cannot be had is left out.
 */
async function deal(request: Request, env: Env): Promise<Response> {
  const body = await readBody(request, DEAL_BODY_CHARS);
  if (!body) return json({ error: "bad-request" }, 400);
  await data.loadLibrary(env.DB, LIBRARY_FRESH_MS);
  const crew = crewIdFrom(body.crew);
  const { seen } = await data.loadCrew(env.DB, crew, SEEN_FRESH_MS);
  const dealt = dealHand(data.libraryFor(crew), body, seen);
  const urls = dealt.map((q) => q.img).filter((url): url is string => Boolean(url));
  if (!urls.length) return json({ questions: dealt });
  const id = `d-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  const readyFirst = dealt.slice(0, DEAL_READY).filter((q) => q.img).length;
  const { keys, failed } = await env.DEAL.get(env.DEAL.idFromName(id)).hold(urls, readyFirst);
  const keyOf = new Map(urls.map((url, i) => [url, keys[i]]));
  const missing = new Set(failed);
  const questions = dealt.filter((q) => !q.img || !missing.has(q.img)).map((q) => (q.img ? { ...q, img: `/api/img/${id}/${keyOf.get(q.img)}` } : q));
  return json({ questions });
}

/**
 * A one-phone game reports the questions it asked, so the crew is not asked
 * them again next time, and how each was answered, so the library learns.
 */
async function seen(request: Request, env: Env): Promise<Response> {
  const body = await readBody(request);
  if (!body) return json({ error: "bad-request" }, 400);
  const crew = crewIdFrom(body.crew);
  const ids = Array.isArray(body.ids) ? body.ids.filter(data.isQuestion).slice(0, 200) : [];
  if (ids.length) data.markSeen(env.DB, crew, ids);
  const results = Array.isArray(body.results) ? (body.results.slice(0, 200) as unknown[]) : [];
  let counted = 0;
  for (const r of results) {
    if (!r || typeof r !== "object") continue;
    const { id, correct, pick } = r as Record<string, unknown>;
    if (!data.isQuestion(id) || typeof correct !== "boolean") continue;
    data.recordAnswers(env.DB, id, [{ correct, pick: typeof pick === "string" ? pick : undefined }]);
    counted++;
  }
  await data.flush(env.DB);
  return json({ ok: true, marked: ids.length, counted });
}

/** A photo for a picture question, by its holder (a room's code or a deal's id) and key. Cloudflare's cache spares asking the holder again. */
async function photo(request: Request, env: Env, ctx: ExecutionContext, holder: string, key: string): Promise<Response> {
  const cacheKey = new Request(new URL(`/api/img/${holder}/${key}`, request.url).toString());
  const cache = caches.default;
  let type: string;
  let body: ArrayBuffer | ReadableStream | null;
  const hit = await cache.match(cacheKey);
  if (hit) {
    type = hit.headers.get("Content-Type") ?? "application/octet-stream";
    body = hit.body;
  } else {
    const found = DEAL_ID.test(holder) ? await env.DEAL.get(env.DEAL.idFromName(holder)).photo(key) : await roomOf(env, holder).photo(key);
    if (!found) return new Response(null, { status: 404, headers: NO_STORE });
    type = found.type;
    body = found.body;
    const copy = new Response(found.body.slice(0), { headers: { "Content-Type": type, "Cache-Control": `public, max-age=${PHOTO_CACHE_S}` } });
    ctx.waitUntil(cache.put(cacheKey, copy).catch(() => {}));
  }
  return new Response(body, {
    headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });
}

/** Local checks only: counters for the load replay, shorter waits, and the question on the table. */
async function testRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === "/api/test/metrics") return json({ workerRequests, d1: data.d1Meter });
  const [, , , section, rawCode, action] = url.pathname.split("/");
  const code = (rawCode ?? "").toUpperCase();
  if (section !== "rooms" || !ROOM_CODE.test(code)) return json({ error: "not-found" }, 404);
  const room = roomOf(env, code);
  if (action === "metrics") return withTimeout(async () => json(await room.metrics()));
  if (action === "peek") return withTimeout(async () => json(await room.peek()));
  if (action === "timing" && request.method === "POST") {
    const timing: Timing = {};
    for (const key of ["hostGraceMs", "emptyMs", "silentMs", "stepMs", "pauseMs"] as const) {
      const value = Number(url.searchParams.get(key));
      if (value > 0) timing[key] = value;
    }
    return reply(() => room.setTiming(timing));
  }
  return json({ error: "not-found" }, 404);
}

async function api(request: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const { method } = request;
  if (url.pathname.startsWith("/api/test/") && (env as TestVars).FAWAZEER_TEST_HOOKS === "1") return testRoute(request, env, url);
  workerRequests++;
  if (url.pathname === "/api/health" && method === "GET") {
    await data.loadLibrary(env.DB, LIBRARY_FRESH_MS);
    return json({ ok: true, questions: data.library().length });
  }
  // The Node server lists this computer's Wi-Fi addresses for the lobby's link; a Worker has none.
  if (url.pathname === "/api/host-info" && method === "GET") return json({ addresses: [] });
  if (url.pathname === "/api/crews" && (method === "GET" || method === "POST")) return withTimeout(() => crews(request, env, url));
  if (url.pathname === "/api/rooms" && method === "POST") return withTimeout(() => createRoom(request, env));
  if (url.pathname === "/api/deal" && method === "POST") return withTimeout(() => deal(request, env));
  if (url.pathname === "/api/seen" && method === "POST") return withTimeout(() => seen(request, env));

  const [, , section, rawCode, action, ...rest] = url.pathname.split("/");
  const code = (rawCode ?? "").toUpperCase();
  if (section === "img" && action && !rest.length && method === "GET") {
    const holder = DEAL_ID.test(rawCode ?? "") ? rawCode : ROOM_CODE.test(rawCode ?? "") ? rawCode : null;
    return holder ? withTimeout(() => photo(request, env, ctx, holder, action)) : json({ error: "not-found" }, 404);
  }
  if (section === "rooms" && rawCode && !rest.length) {
    if (!ROOM_CODE.test(code)) return json({ error: "not-found" }, 404);
    const room = roomOf(env, code);
    if (action === undefined && method === "GET") return reply(() => room.summary());
    if (action === "ws" && method === "GET") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "websocket required" }, 426);
      return withTimeout(() => room.fetch(request));
    }
    if (action === "screen" && method === "POST") return reply(() => room.screen());
    if ((action === "join" || action === "action") && method === "POST") {
      const body = await readBody(request);
      if (!body) return json({ error: "bad-request" }, 400);
      return action === "join" ? reply(() => room.join(body.name)) : reply(() => room.act(body));
    }
  }
  return json({ error: "not-found" }, 404);
}

function cookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return undefined;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return api(request, env, ctx, url);
    workerRequests++;

    // One room page serves every code: /ar/room/ABCD (and its big screen,
    // /ar/room/ABCD/screen), and the .txt and __next files the app fetches when
    // it moves there, come from /ar/room/_. ("$" in those names is sent encoded,
    // which spares a redirect to the encoded name.)
    const room = /^\/(ar|en)\/room\/[^/.]+(\/screen)?(\.txt|\/__next\..+)?$/.exec(url.pathname);
    if (room) {
      const rest = (room[3] ?? "").replace(/\$/g, "%24");
      return env.ASSETS.fetch(new Request(new URL(`/${room[1]}/room/_${room[2] ?? ""}${rest}${url.search}`, url), request));
    }

    const target = langRedirect(url.pathname, cookie(request, "lang"), request.headers.get("Accept-Language"));
    // A relative address, as the Node server sends.
    if (target) return new Response(null, { status: 307, headers: { Location: target + url.search, ...NO_STORE } });

    // Anything else is not a page.
    const page = await env.ASSETS.fetch(new Request(new URL("/404", url), request));
    return new Response(page.body, { status: 404, headers: page.headers });
  },
} satisfies ExportedHandler<Env>;
