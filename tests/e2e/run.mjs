// End-to-end tests: builds the game, starts it, and plays it in a real browser.
//
//   npm run test:e2e                 build, start on a spare port, run every test
//   npm run test:e2e -- --no-build   reuse the last build
//   npm run test:e2e -- buzzer       only tests whose name contains "buzzer"
//   npm run test:e2e -- --cloudflare the Cloudflare build instead, on the local
//                                    Cloudflare runtime (scripts/cloudflare.mjs)
//
// Uses the Edge or Chrome already installed on this computer (through
// playwright-core), so there is no browser to download. The server runs with
// a throwaway data folder and drawn placeholder photos, so the tests touch
// neither your crews nor Wikimedia. A failing test saves a screenshot to
// tests/e2e/failures/.

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { buildCloudflare, startWorker, stopWorker } from "../../scripts/cloudflare.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const NEXT = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const args = process.argv.slice(2);
const CLOUDFLARE = args.includes("--cloudflare");
// --part=2/4 runs the second quarter of the tests on a port of its own, so the quarters can run side by side
// (build once first: `npm run build`, then each part with --no-build).
const [part, parts] = (args.find((a) => a.startsWith("--part="))?.slice(7) ?? "1/1").split("/").map(Number);
const PORT = (CLOUDFLARE ? 3211 : 3210) + (part - 1) * 10;
const BASE = `http://${CLOUDFLARE ? "127.0.0.1" : "localhost"}:${PORT}`;
const only = args.find((a) => !a.startsWith("--"));
const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 360, height: 640 };
const DESKTOP = { width: 1280, height: 760 };

/** The real library, to know the right answer to whatever the server asks. */
const LIBRARY = JSON.parse(readFileSync(path.join(ROOT, "src", "data", "library.json"), "utf8")).questions;
const byId = new Map(LIBRARY.map((q) => [q.id, q]));
const TYPES = [...new Set(LIBRARY.map((q) => q.type))];

// ---------- a very small test harness ----------

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function equal(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message}: expected ${e}, got ${a}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, message, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error(`timed out waiting: ${message}`);
    await sleep(80);
  }
}

// ---------- server and browser ----------

let server;
let worker;
let workerState;
let browser;
const openContexts = new Set();
const openFeeds = new Set();

async function startServer() {
  if (CLOUDFLARE) {
    if (!args.includes("--no-build")) {
      console.log("Building the Cloudflare version…");
      buildCloudflare();
    }
    // A fresh store for rooms and the database each run, and drawn photos.
    workerState = mkdtempSync(path.join(tmpdir(), "molok-e2e-cf-"));
    worker = (await startWorker(PORT, workerState, { extra: ["--var", "MOLOK_FAKE_IMAGES:1"] })).child;
    return;
  }
  if (!args.includes("--no-build")) {
    console.log("Building…");
    const built = spawnSync(process.execPath, [NEXT, "build"], { cwd: ROOT, stdio: "pipe" });
    if (built.status !== 0) {
      console.error(String(built.stdout) + String(built.stderr));
      throw new Error("the build failed");
    }
  }
  server = spawn(process.execPath, [NEXT, "start", "-p", String(PORT)], {
    cwd: ROOT,
    stdio: "pipe",
    env: { ...process.env, MOLOK_DATA_DIR: mkdtempSync(path.join(tmpdir(), "molok-e2e-")), MOLOK_FAKE_IMAGES: "1" },
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  await until(async () => (await fetch(`${BASE}/en`)).ok, `the server did not start:\n${log}`, 30000);
}

async function startBrowser() {
  for (const channel of ["msedge", "chrome"]) {
    try {
      browser = await chromium.launch({ channel });
      return;
    } catch {
      // try the next one
    }
  }
  throw new Error("No Edge or Chrome found to run the tests in.");
}

/** A fresh browser profile with one page. Console errors fail the test that opened it. */
async function open(urlPath, { viewport = DESKTOP, locale = "en-US" } = {}) {
  const context = await browser.newContext({ viewport, locale });
  openContexts.add(context);
  const page = await context.newPage();
  page.problems = [];
  page.on("pageerror", (e) => page.problems.push(String(e)));
  page.on("console", (m) => {
    // A live feed that closes when a test leaves a room is not a fault.
    if (m.type() === "error" && !/Failed to load resource|EventSource|WebSocket/.test(m.text())) page.problems.push(m.text());
  });
  await page.goto(BASE + urlPath, { waitUntil: "networkidle" });
  return page;
}

// ---------- API helpers ----------

async function api(method, urlPath, body) {
  const res = await fetch(BASE + urlPath, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // no JSON body
  }
  return { status: res.status, json };
}
/** A crew's code, as a phone makes one for itself. */
const newCrew = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, "0")).join("");
/** The crew a browser page plays as. */
const crewOn = (page) => page.evaluate(() => localStorage.getItem("molok-fawazeer:crew"));
const newRoom = async (format = "all", crew = undefined) => (await api("POST", "/api/rooms", { format, crew })).json.code;
const joinApi = async (code, name) => (await api("POST", `/api/rooms/${code}/join`, { name })).json;
const act = (code, seat, type, extra = {}) => api("POST", `/api/rooms/${code}/action`, { pid: seat.pid, token: seat.token, type, ...extra });

/** Opens a seat's live feed. `feed.view` is always the latest state; `feed.raw` is everything received. */
async function watch(code, seat) {
  if (CLOUDFLARE) return watchSocket(code, seat);
  const controller = new AbortController();
  const res = await fetch(`${BASE}/api/rooms/${code}/events?pid=${seat.pid}&token=${seat.token}`, { signal: controller.signal });
  const feed = { view: null, raw: "", events: [], close: () => controller.abort() };
  openFeeds.add(feed);
  (async () => {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        feed.raw += value;
        buffer += value;
        let cut;
        while ((cut = buffer.indexOf("\n\n")) >= 0) {
          const line = buffer
            .slice(0, cut)
            .split("\n")
            .find((l) => l.startsWith("data: "));
          buffer = buffer.slice(cut + 2);
          if (!line) continue;
          const event = JSON.parse(line.slice(6));
          feed.events.push(event);
          if (event.type === "state") feed.view = event.state;
        }
      }
    } catch {
      // closed
    }
  })();
  await until(() => feed.view, "the first state on a live feed");
  return feed;
}

/** The Cloudflare build's live feed: the room's WebSocket, as src/lib/room-socket.ts opens it. */
async function watchSocket(code, seat) {
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/rooms/${code}/ws`);
  const feed = { view: null, raw: "", events: [], refused: null, close: () => ws.close(1000) };
  openFeeds.add(feed);
  ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "hello", pid: seat.pid, token: seat.token })));
  ws.addEventListener("message", (msg) => {
    if (msg.data === "pong") return;
    feed.raw += `${msg.data}\n`;
    const event = JSON.parse(msg.data);
    if (event.type === "refused") feed.refused = event.reason;
    feed.events.push(event);
    if (event.type === "state") feed.view = event.state;
  });
  await until(() => feed.view || feed.refused, "the first state on a live feed");
  return feed;
}

/** A player who exists only through the API: joined, with a live feed open. */
async function bot(code, name) {
  const seat = await joinApi(code, name);
  return { ...seat, name, feed: await watch(code, seat) };
}

// Twists off unless a test asks for them, and a short game.
const PLAIN = { speed: false, joker: false, pick: false, wager: false, bluff: false, questions: 10, seconds: 30 };

// ---------- answers ----------

/** The right (or a wrong) answer to a question, in the form the API takes. */
function answerFor(q, how = "right") {
  const full = byId.get(q.id);
  assert(full, `question ${q.id} is not in the library`);
  const right = how === "right";
  if (q.type === "tf") return right ? full.a : !full.a;
  if (q.type === "num") return right ? full.a : full.a + 5000;
  if (q.type === "order") {
    const seats = full.items.map((item) => q.items.findIndex((shown) => shown.en === item.en));
    return right ? seats : [...seats].reverse();
  }
  const text = right ? full.a.en : full.x[0].en;
  const at = q.options.findIndex((o) => o.en === text);
  assert(at >= 0, `option "${text}" is not on the table for ${q.id}`);
  return at;
}

/** Answers the question on a page the way a player would, by tapping. English pages only. */
async function tapAnswer(page, q, how = "right") {
  const right = how === "right";
  const dock = page.locator("footer .dock");
  if (q.type === "say") return dock.getByRole("button", { name: right ? "Right" : "Wrong", exact: true }).click();
  const full = byId.get(q.id);
  if (q.type === "tf") return dock.getByRole("button", { name: (right ? full.a : !full.a) ? "True" : "False", exact: true }).click();
  if (q.type === "num") {
    for (const digit of String(right ? full.a : full.a + 5000)) await dock.locator(".keypad .key", { hasText: new RegExp(`^${digit}$`) }).click();
    return dock.getByRole("button", { name: "Send", exact: true }).click();
  }
  if (q.type === "order") {
    const items = right ? full.items : [...full.items].reverse();
    // Exact names: "PlayStation" must not also match "PlayStation 2".
    for (const item of items) await dock.locator(".order-item").filter({ has: page.getByText(item.en, { exact: true }) }).click();
    return dock.getByRole("button", { name: "Done", exact: true }).click();
  }
  if (q.type === "who" && (await dock.getByRole("button", { name: /I know!/ }).count())) await dock.getByRole("button", { name: /I know!/ }).click();
  await dock.getByRole("button", { name: right ? full.a.en : full.x[0].en, exact: true }).click();
}

// ---------- rooms in a browser ----------

/** Opens a room in a browser and joins it. Returns the page, with its seat and a live feed of its own. */
async function seatInBrowser(code, name, options = {}) {
  const page = await open(`/room/${code}`, options);
  await page.locator("form input").fill(name);
  await page.locator("form button[type=submit]").click();
  await page.locator("[data-format]").waitFor();
  page.seat = JSON.parse(await page.evaluate((c) => localStorage.getItem(`molok-fawazeer:room:${c}`), code));
  page.feed = await watch(code, page.seat);
  return page;
}

/** A room with a browser as host. `settings` go on top of the plain defaults. */
async function hostRoom({ format = "all", settings = {}, name = "Hamada", crew, ...options } = {}) {
  const code = await newRoom(format, crew);
  const host = await seatInBrowser(code, name, options);
  await act(code, host.seat, "settings", { ...PLAIN, ...settings });
  return { code, host };
}

/** Starts the game and waits for the first question to reach the host's feed. */
async function start(code, host) {
  await act(code, host.seat, "start");
  return question(host);
}
/** The question on the table, once it is there (optionally a different one from `after`). */
const question = async (page, after = null) => (await until(() => page.feed.view.phase === "question" && page.feed.view.q && page.feed.view.q.key !== after && page.feed.view, "a question", 20000)).q;
const phase = (page, wanted, timeout = 20000) => until(() => page.feed.view.phase === wanted && page.feed.view, `phase "${wanted}" (now "${page.feed.view.phase}")`, timeout);
const skip = (code, host) => act(code, host.seat, "next");
/**
 * Buzzes for a browser page (with its seat) or a bot as soon as the buzzer is
 * open: a buzzer question appears a word at a time first, and the server
 * ignores a buzz before the last word.
 */
async function buzzWhenOpen(code, who) {
  const seat = who.seat ?? who;
  await until(async () => {
    await act(code, seat, "buzz");
    await sleep(150);
    return who.feed.view.buzz?.by === seat.pid;
  }, "the buzzer to open and take the buzz");
}
const stampText = async (page) => (await page.locator(".stamp").textContent()).trim();
const myScore = async (page) => Number((await page.locator(".player-chip-turn [data-score]").textContent()).replace(/[^\d-]/g, ""));
const fits = (page) => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1 && document.documentElement.scrollWidth <= window.innerWidth);
const lobbyNames = (page) => page.locator("li[data-player] .truncate").allTextContents();

// ======================================================================
// the API
// ======================================================================

test("api: creating a room gives a four-letter code and remembers its format", async () => {
  for (const format of ["all", "buzz"]) {
    const res = await api("POST", "/api/rooms", { format });
    equal(res.status, 200, "status");
    assert(/^[A-HJ-NP-Z]{4}$/.test(res.json.code), `odd code ${res.json.code}`);
    const info = await api("GET", `/api/rooms/${res.json.code}`);
    equal([info.json.format, info.json.phase, info.json.players, info.json.full], [format, "lobby", 0, false], "a new room");
  }
  equal((await api("GET", `/api/rooms/${(await api("POST", "/api/rooms", {})).json.code}`)).json.format, "all", "the default format");
});

test("api: an unknown room is a 404 everywhere", async () => {
  equal((await api("GET", "/api/rooms/QQQQ")).status, 404, "summary");
  equal((await api("POST", "/api/rooms/QQQQ/join", { name: "x" })).status, 404, "join");
  equal((await api("POST", "/api/rooms/QQQQ/screen")).status, 404, "screen");
  equal((await api("POST", "/api/rooms/QQQQ/action", { pid: "a", token: "b", type: "start" })).status, 404, "action");
});

test("api: joining needs a real name, and bad requests are refused", async () => {
  const code = await newRoom();
  equal((await api("POST", `/api/rooms/${code}/join`, { name: "   " })).status, 400, "blank name");
  equal((await api("POST", `/api/rooms/${code}/join`, "{not json")).status, 400, "broken JSON");
  equal((await api("POST", `/api/rooms/${code}/join`, "[1]")).status, 400, "not an object");
  equal((await api("POST", `/api/rooms/${code}/join`, { name: "x".repeat(20000) })).status, 400, "too large");
  const seat = await joinApi(code, "  Hamada   Emad ");
  assert(seat.pid && seat.token, "a seat");
  const feed = await watch(code, seat);
  equal(feed.view.players[0].name, "Hamada Emad", "the tidied name");
});

test("api: actions need the player's own token", async () => {
  const code = await newRoom();
  const seat = await joinApi(code, "Hamada");
  equal((await act(code, { pid: seat.pid, token: "nope" }, "start")).status, 403, "wrong token");
  equal((await act(code, seat, "dance")).status, 400, "unknown action");
  const guest = await joinApi(code, "Mokhtar");
  equal((await act(code, guest, "start")).status, 403, "a guest starting the game");
  equal((await act(code, guest, "settings", { questions: 40 })).status, 403, "a guest changing settings");
});

test("api: the live feed refuses a wrong token", async () => {
  const code = await newRoom();
  const seat = await joinApi(code, "Hamada");
  if (CLOUDFLARE) {
    equal((await watch(code, { pid: seat.pid, token: "wrong" })).refused, "forbidden", "a refusal");
    return;
  }
  const res = await fetch(`${BASE}/api/rooms/${code}/events?pid=${seat.pid}&token=wrong`);
  const text = await res.text();
  assert(text.includes("event: refused"), `expected a refusal, got ${text.slice(0, 80)}`);
});

test("api: the answer never reaches a player before the reveal, in any kind of question", async () => {
  for (const type of TYPES) {
    const code = await newRoom();
    const a = await bot(code, "Hamada");
    const b = await bot(code, "Mokhtar");
    await act(code, a, "settings", { ...PLAIN, types: [type] });
    await act(code, a, "start");
    const view = await until(() => b.feed.view.phase === "question" && b.feed.view, `a ${type} question`);
    const full = byId.get(view.q.id);
    equal(view.q.type, type, "the type asked");
    equal(view.sol, null, `${type}: a solution before the reveal`);
    const sent = b.feed.raw;
    assert(!sent.includes('"right"'), `${type}: the feed names the right answer`);
    assert(!sent.includes("wikimedia"), `${type}: the feed shows a photo's real address`);
    assert(!("a" in view.q) && !("x" in view.q) && !("note" in view.q), `${type}: the question carries its answer`);
    // A long number cannot be anything else; a short one would match scores and counters.
    if (type === "num" && full.a >= 100000) assert(!sent.includes(String(full.a)), "the number is in the feed");
    if (type === "who") {
      equal(view.q.clues.length, 1, "clues shown at the start");
      equal(view.q.options, null, "options before committing");
      assert(!sent.includes(full.a.en), "the feed names who it is");
    }
    if (type === "order") assert(!full.items.some((item) => sent.includes(`"${item.v}"`)), "the values are in the feed");
    if (type === "tf" && full.note) assert(!sent.includes(full.note.en), "the note is in the feed");
    // One player answering tells the other nothing.
    if (type === "who") await act(code, a, "lock");
    await act(code, a, "answer", { answer: answerFor(a.feed.view.q, "right") });
    await sleep(150);
    const other = b.feed.view.players.find((p) => p.id === a.pid);
    equal([other.answered, other.answer, other.correct], [true, null, null], `${type}: what the other player sees`);
    if (type === "who") await act(code, b, "lock");
    await until(() => b.feed.view.q?.options !== null || type !== "who", "options after committing");
    await act(code, b, "answer", { answer: answerFor(b.feed.view.q, "wrong") });
    const revealed = await until(() => b.feed.view.phase === "reveal" && b.feed.view, `${type}: the reveal`);
    assert(revealed.sol !== null, "the solution at the reveal");
    equal(revealed.players.find((p) => p.id === a.pid).correct, true, `${type}: the right answer is judged right`);
    equal(revealed.players.find((p) => p.id === b.pid).correct, false, `${type}: the wrong answer is judged wrong`);
  }
});

test("api: photos are served under a random address, and an unknown one is a 404", async () => {
  if (!TYPES.includes("pic")) return;
  const code = await newRoom();
  const a = await bot(code, "Hamada");
  await act(code, a, "settings", { ...PLAIN, types: ["pic"] });
  await act(code, a, "start");
  const view = await until(() => a.feed.view.phase === "question" && a.feed.view, "a picture question");
  // On Cloudflare the room's code comes first: the room keeps its photos.
  assert((CLOUDFLARE ? /^\/api\/img\/[A-Z]{4}\/[\w-]{12,}$/ : /^\/api\/img\/[\w-]{12,}$/).test(view.q.img), `odd photo address ${view.q.img}`);
  const res = await fetch(BASE + view.q.img);
  equal(res.status, 200, "the photo");
  assert((res.headers.get("content-type") ?? "").startsWith("image/"), "an image");
  equal((await fetch(`${BASE}/api/img/${CLOUDFLARE ? `${code}/` : ""}nothing-here`)).status, 404, "an unknown key");
});

test("api: crews remember what they have seen, and a one-phone deal avoids it", async () => {
  const stranger = newCrew();
  const before = (await api("GET", `/api/crews?crew=${stranger}`)).json;
  equal([before.total, before.exists], [LIBRARY.length, false], "the library size, and a crew nobody has played as");
  const made = (await api("POST", "/api/crews", { name: "  Test   crew " })).json.crew;
  equal(made.name, "Test crew", "the tidied crew name");
  equal((await api("POST", "/api/crews", { name: " " })).status, 400, "a crew without a name");

  // By default a one-phone deal mixes in show-round prompts, one turn in five.
  const mixed = (await api("POST", "/api/deal", { crew: made.id, cats: ["a-proverbs"], n: 10 })).json.questions;
  equal(mixed.filter((q) => q.type === "say").length, 2, "show-round turns in a deal of ten");
  const dealt = (await api("POST", "/api/deal", { crew: made.id, cats: ["a-proverbs"], n: 10, show: false })).json.questions;
  equal(dealt.length, 10, "questions dealt");
  assert(dealt.every((q) => q.cat === "a-proverbs"), "only the chosen category");
  assert(dealt.every((q) => q.type !== "num"), "no closest-number question on one phone");
  equal(new Set(dealt.map((q) => q.id)).size, 10, "no repeats within a deal");

  const ids = dealt.map((q) => q.id);
  equal((await api("POST", "/api/seen", { crew: made.id, ids: [...ids, "made-up-id"] })).json.marked, 10, "marked seen");
  const after = (await api("GET", `/api/crews?crew=${made.id}&cats=a-proverbs`)).json;
  equal(after.stock.total - after.stock.fresh, 10, "seen in this category");
  equal(after.crews.find((c) => c.id === made.id).seen, 10, "seen by the crew");
  // Asked for by name: on Cloudflare only the chosen crew's count is worked out (see cloudflare/src/data.ts).
  equal((await api("GET", `/api/crews?crew=${stranger}`)).json.stock.fresh, LIBRARY.length, "another crew is untouched");

  const again = (await api("POST", "/api/deal", { crew: made.id, cats: ["a-proverbs"], n: 10, show: false })).json.questions;
  assert(!again.some((q) => ids.includes(q.id)), "a second deal repeats a question the crew has seen");

  equal((await api("POST", "/api/crews", { reset: made.id })).json.ok, true, "reset");
  equal((await api("GET", `/api/crews?crew=${made.id}`)).json.crews.find((c) => c.id === made.id).seen, 0, "seen after a reset");
});

test("api: a crew is private: it is never listed, and only its code opens it", async () => {
  const made = (await api("POST", "/api/crews", { name: "Secret crew" })).json;
  assert(/^[0-9a-f]{10}$/.test(made.crew.id), `odd crew code ${made.crew.id}`);
  assert(!("crews" in made), "making a crew lists the others");
  for (const path of ["/api/crews", "/api/crews?crew=main", `/api/crews?crew=${newCrew()}`, "/api/crews?crew=nope&mine=main,nope"]) {
    const res = (await api("GET", path)).json;
    assert(!JSON.stringify(res).includes("Secret crew") && !JSON.stringify(res).includes(made.crew.id), `${path} gives the crew away`);
    equal(res.crews.length, 1, `${path}: only the crew asked about`);
  }
  // Two requests that name no crew are two crews, not one that strangers share.
  const [one, two] = [(await api("GET", "/api/crews")).json.crew, (await api("GET", "/api/crews")).json.crew];
  assert(one !== two, "a shared default crew");
  const opened = (await api("GET", `/api/crews?crew=${made.crew.id}`)).json;
  equal([opened.exists, opened.crews[0].name], [true, "Secret crew"], "the crew, by its code");
  // A phone's list of crews goes in a cookie, for when the browser clears the page's own storage.
  const res = await fetch(`${BASE}/api/crews?crew=${made.crew.id}&mine=${one}`);
  assert((res.headers.get("set-cookie") ?? "").startsWith(`molok-crews=${made.crew.id}.${one};`), `cookie ${res.headers.get("set-cookie")}`);
});

test("api: a question the host reports is gone for that crew, and no other", async () => {
  const [ours, theirs] = [newCrew(), newCrew()];
  const code = await newRoom("all", ours);
  const host = await bot(code, "Hamada");
  await act(code, host, "settings", { ...PLAIN, types: ["tf"] });
  await act(code, host, "start");
  const { q } = await until(() => host.feed.view.phase === "question" && host.feed.view, "a question");
  await act(code, host, "answer", { answer: answerFor(q, "right") });
  await until(() => host.feed.view.phase === "reveal", "the reveal");
  await act(code, host, "flag");
  const total = async (crew) => (await api("GET", `/api/crews?crew=${crew}`)).json.total;
  await until(async () => (await total(ours)) === LIBRARY.length - 1, "one question fewer for the crew that reported it", 35_000);
  equal(await total(theirs), LIBRARY.length, "another crew's library");
});

test("api: the host's network addresses are listed for the lobby link", async () => {
  const res = await api("GET", "/api/host-info");
  equal(res.status, 200, "status");
  assert(Array.isArray(res.json.addresses), "addresses");
  for (const address of res.json.addresses) assert(/^\d+\.\d+\.\d+\.\d+$/.test(address), `odd address ${address}`);
});

// ======================================================================
// pages
// ======================================================================

test("pages: a link without a language goes to the visitor's language", async () => {
  const english = await open("/", { locale: "en-US" });
  assert(english.url().endsWith("/en"), `English browser landed on ${english.url()}`);
  const arabic = await open("/", { locale: "ar-EG" });
  assert(arabic.url().endsWith("/ar"), `Arabic browser landed on ${arabic.url()}`);
  const room = await open("/room/QQQQ", { locale: "ar-EG" });
  assert(room.url().endsWith("/ar/room/QQQQ"), `a shared room link landed on ${room.url()}`);
  const screen = await open("/room/QQQQ/screen", { locale: "en-US" });
  assert(screen.url().endsWith("/en/room/QQQQ/screen"), `a big-screen link landed on ${screen.url()}`);
});

test("pages: Arabic is right-to-left, English left-to-right, and the switch keeps your place", async () => {
  const page = await open("/ar/party");
  equal(await page.locator("html").getAttribute("dir"), "rtl", "Arabic direction");
  await page.getByRole("link", { name: "English" }).click();
  await page.waitForURL("**/en/party");
  equal(await page.locator("html").getAttribute("dir"), "ltr", "English direction");
  equal(await page.locator("html").getAttribute("lang"), "en", "language");
  equal(page.problems, [], "errors on screen");
});

test("pages: the game can be added to a phone's home screen", async () => {
  const res = await fetch(`${BASE}/manifest.webmanifest`);
  equal(res.status, 200, "the manifest");
  const manifest = await res.json();
  equal([manifest.name, manifest.display, manifest.start_url], ["ملوك الفوازير", "standalone", "/"], "what it says");
  const page = await open("/en");
  equal(await page.locator('link[rel="manifest"]').count(), 1, "pages point to it");
});

test("pages: nothing scrolls sideways on a phone, in either language", async () => {
  for (const lang of ["ar", "en"]) {
    for (const where of ["", "/party"]) {
      const page = await open(`/${lang}${where}`, { viewport: SMALL_PHONE });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 0, `/${lang}${where} is ${overflow}px too wide`);
      equal(page.problems, [], `errors on /${lang}${where}`);
    }
  }
});

// ======================================================================
// home
// ======================================================================

test("home: both formats are offered before a room exists, each with a line on how it plays", async () => {
  const page = await open("/en", { viewport: PHONE });
  const formats = page.getByRole("radio");
  equal(await formats.count(), 2, "formats on offer");
  const all = page.getByRole("radio", { name: /Everyone answers/ });
  const buzz = page.getByRole("radio", { name: /Buzzer/ });
  assert((await all.textContent()).includes("everyone answers before the clock runs out"), "how 'everyone answers' plays");
  assert((await buzz.textContent()).includes("First to buzz gets to answer"), "how the buzzer plays");
  equal(await all.getAttribute("aria-checked"), "true", "the default choice");
  // The choice sits above the button that makes the room.
  const choiceY = (await buzz.boundingBox()).y;
  const buttonY = (await page.getByRole("button", { name: "Create a room" }).boundingBox()).y;
  assert(choiceY < buttonY, "the format choice comes before the create button");
  await buzz.click();
  equal(await buzz.getAttribute("aria-checked"), "true", "buzzer chosen");
  equal(await all.getAttribute("aria-checked"), "false", "the other one released");
});

test("home: the Theme button switches between Classic and Molok at once, and the choice is remembered", async () => {
  const page = await open("/en", { viewport: PHONE });
  const theme = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  equal(await theme(), null, "Classic by default");
  const classic = await background();
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  await page.getByRole("radio", { name: "Molok" }).click();
  equal(await theme(), "molok", "Molok at once, without a reload");
  assert((await background()) !== classic, "the page changes colour");
  equal(await page.getByRole("radio", { name: "Molok" }).count(), 0, "the choices close");
  await page.reload({ waitUntil: "networkidle" });
  equal(await theme(), "molok", "remembered after a reload");
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  equal(await page.getByRole("radio", { name: "Molok" }).getAttribute("aria-checked"), "true", "shown as the one chosen");
  await page.getByRole("radio", { name: "Classic" }).click();
  equal(await theme(), null, "back to Classic");
  equal(await background(), classic, "with Classic's colours");
});

test("home: on narrow phones the name and the buttons of the top bar never overlap, in either look or language", async () => {
  for (const width of [360, 390]) {
    for (const lang of ["ar", "en"]) {
      const page = await open(`/${lang}`, { viewport: { width, height: 740 } });
      for (const look of ["Classic", "Molok"]) {
        await page.evaluate((on) => (on ? document.documentElement.setAttribute("data-theme", "molok") : document.documentElement.removeAttribute("data-theme")), look === "Molok");
        await page.evaluate(() => document.fonts.ready);
        const gap = await page.evaluate(() => {
          const name = document.querySelector("header a span").getBoundingClientRect();
          const buttons = [...document.querySelectorAll("header > div a, header > div button")].map((b) => b.getBoundingClientRect());
          return Math.min(...buttons.map((b) => Math.max(b.left - name.right, name.left - b.right)));
        });
        assert(gap >= 2, `${look}, ${lang}, ${width} wide: ${gap.toFixed(1)}px between the name and the buttons`);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${look}, ${lang}, ${width} wide: the page scrolls sideways`);
      }
    }
  }
});

test("home: the chosen format makes that kind of room", async () => {
  for (const [name, format] of [
    [/Buzzer/, "buzz"],
    [/Everyone answers/, "all"],
  ]) {
    const page = await open("/en");
    await page.getByRole("radio", { name }).click();
    await page.getByRole("button", { name: "Create a room" }).click();
    await page.waitForURL("**/en/room/*");
    const code = page.url().split("/").pop();
    equal((await api("GET", `/api/rooms/${code}`)).json.format, format, "the room's format");
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Hamada");
    await page.getByRole("button", { name: "Join the room" }).click();
    equal(await page.locator("section[data-format]").getAttribute("data-format"), format, "the lobby's format card");
    equal(page.problems, [], "errors on screen");
  }
});

test("home: the room code field tidies what you type and only joins with four letters", async () => {
  const page = await open("/en");
  const field = page.getByLabel("Room code");
  const join = page.getByRole("button", { name: "Join", exact: true });
  await field.fill("ab1");
  equal(await field.inputValue(), "AB", "digits are dropped and letters capitalised");
  assert(await join.isDisabled(), "Join should wait for four letters");
  await field.fill("qqqq");
  await join.click();
  await page.waitForURL("**/en/room/QQQQ");
  await page.getByText("This room doesn't exist").waitFor();
});

test("home: shows a QR code and address for opening the game on a phone", async () => {
  const page = await open("/en");
  const qr = page.getByRole("img", { name: "Open the game on your phone" });
  await qr.waitFor();
  assert((await qr.getAttribute("src")).startsWith("data:image/png"), "the QR code is an image");
});

test("home: the sound switch is remembered", async () => {
  const page = await open("/en");
  const toggle = page.getByRole("button", { name: "Sound" });
  equal(await toggle.getAttribute("aria-pressed"), "true", "sound starts on");
  await toggle.click();
  equal(await toggle.getAttribute("aria-pressed"), "false", "sound off");
  await page.reload({ waitUntil: "networkidle" });
  equal(await page.getByRole("button", { name: "Sound" }).getAttribute("aria-pressed"), "false", "still off after a reload");
});

test("home: the crew shows how many questions are still new, and a new crew starts fresh", async () => {
  const page = await open("/en");
  const stock = page.locator("[data-stock]");
  await stock.waitFor();
  const [, total] = (await stock.getAttribute("data-stock")).split("/").map(Number);
  equal(total, LIBRARY.length, "the library size on the home page");
  await page.getByRole("button", { name: "New crew" }).click();
  await page.getByLabel("Crew name").fill("Thursday lot");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await until(async () => (await page.locator("#crew option:checked").textContent()) === "Thursday lot", "the new crew to be chosen");
  equal(await stock.getAttribute("data-stock"), `${LIBRARY.length}/${LIBRARY.length}`, "a new crew has seen nothing");
  equal(page.problems, [], "errors on screen");
});

test("home: every phone starts with a crew of its own, and the code opens it on another phone", async () => {
  const [mine, friend] = [await open("/en", { viewport: SMALL_PHONE }), await open("/en")];
  await mine.locator("[data-crew-code] button").waitFor();
  await friend.locator("[data-crew-code] button").waitFor();
  const [a, b] = [await crewOn(mine), await crewOn(friend)];
  assert(/^[0-9a-f]{10}$/.test(a) && a !== b, `crews ${a} and ${b}`);
  equal((await mine.locator("[data-crew-code] button").textContent()).trim(), `${a.slice(0, 5)}-${a.slice(5)}`.toUpperCase(), "the code on the page");
  await api("POST", "/api/seen", { crew: a, ids: LIBRARY.slice(0, 7).map((q) => q.id) });

  await friend.getByRole("button", { name: "I have a code" }).click();
  await friend.getByLabel("Crew code").fill("00000-00000");
  await friend.getByRole("button", { name: "Open", exact: true }).click();
  await friend.getByText("No crew has played with this code").waitFor();
  equal(await crewOn(friend), b, "a wrong code changes nothing");
  await friend.getByLabel("Crew code").fill(` ${a.slice(0, 5)} ${a.slice(5)}`);
  await friend.getByRole("button", { name: "Open", exact: true }).click();
  await until(async () => (await crewOn(friend)) === a, "the other phone's crew");
  await until(async () => (await friend.locator("[data-stock]").getAttribute("data-stock")) === `${LIBRARY.length - 7}/${LIBRARY.length}`, "what that crew has seen");
  equal(await friend.locator("#crew option").count(), 2, "both crews to choose from");

  // The browser clears the page's storage, but not the server's cookie: the crews are still there.
  await friend.evaluate(() => localStorage.clear());
  await friend.reload({ waitUntil: "networkidle" });
  await until(async () => (await crewOn(friend)) === a, "the crew to come back from the cookie");
  equal(await friend.locator("#crew option").count(), 2, "both crews after the storage was cleared");
  assert(await mine.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the crew box fits a small phone");
  equal([...mine.problems, ...friend.problems], [], "errors on screen");
});

// ======================================================================
// online: everyone answers
// ======================================================================

test("online: creating a room from the home page leads to the name form, then the lobby", async () => {
  const page = await open("/en");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL("**/en/room/*");
  await page.getByRole("heading", { name: "What's your name?" }).waitFor();
  await page.getByRole("button", { name: "Join the room" }).click();
  await page.getByText("Type a name to join.").waitFor();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Hamada");
  await page.getByRole("button", { name: "Join the room" }).click();
  await page.getByRole("button", { name: "Start the game" }).waitFor();
  const code = page.url().split("/").pop();
  equal((await page.locator(".bigcode").first().textContent()).trim(), code, "the code on the invite");
  assert((await page.getByRole("img", { name: "Room code" }).getAttribute("src")).startsWith("data:image/png"), "the invite QR code");
  assert((await page.locator(".panel", { hasText: "Got a big screen?" }).textContent()).includes(`/room/${code}/screen`), "the big-screen link");
  equal(page.problems, [], "errors on screen");
});

test("online: the lobby shows everyone, only the host can change settings or remove players", async () => {
  const { code, host } = await hostRoom();
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  await until(async () => (await lobbyNames(host)).length === 2, "both players in the host's list");
  equal(await lobbyNames(guest), ["Hamada", "Mokhtar"], "the guest's list");
  await guest.getByText("Waiting for Hamada to start…").waitFor();
  // A guest reads what the host chose instead of a form they cannot touch.
  await guest.locator("[data-summary]").getByText("10 questions").waitFor();
  equal(await guest.locator("fieldset").count(), 0, "a guest's lobby has no settings form");
  equal(await guest.getByRole("button", { name: "Start the game" }).count(), 0, "a guest has no start button");
  equal(await host.getByRole("radiogroup", { name: "How many questions" }).getByRole("radio").allTextContents().then((all) => all.map((s) => s.match(/^\d+/)[0])), ["10", "20", "30", "40", "50", "60", "80", "100"], "question counts on offer");
  await host.getByRole("radio", { name: "40 questions" }).click();
  await guest.locator("[data-summary]").getByText("40 questions").waitFor();
  // A long game says that the help tools come more than once, on every phone it is chosen on.
  equal(await host.locator("[data-help-sets]").count(), 0, "no such note for 40 questions");
  await host.getByRole("radio", { name: "100 questions" }).click();
  await host.locator("[data-help-sets]").getByText("times 3").waitFor();
  await guest.locator("[data-summary]").getByText("100 questions").waitFor();
  await host.getByRole("switch", { name: "Mixed round" }).click();
  await host.locator('[role=switch][aria-label="Mixed round"][aria-checked=false]').waitFor();
  await host.getByRole("radio", { name: "40 questions" }).click();
  await guest.locator("[data-summary]").getByText("40 questions").waitFor();
  equal(guest.feed.view.rounds, 8, "forty questions is eight rounds");
  // Narrowing the topics changes how many questions are on offer.
  const everything = await host.locator("p[data-stock]").getAttribute("data-stock");
  equal(await host.locator("[data-cat]").count(), 0, "the topics start folded into their groups");
  await host.getByRole("button", { name: "Pick from Food & daily life" }).click();
  await host.locator('[data-cat="a-proverbs"]').click();
  await until(async () => (await host.locator("p[data-stock]").getAttribute("data-stock")) !== everything, "the stock to follow the topics");
  const expected = LIBRARY.filter((q) => q.cat === "a-proverbs").length;
  equal(Number((await guest.locator("p[data-stock]").getAttribute("data-stock")).split("/")[1]), expected, "the guest's stock line");
  await host.getByRole("switch", { name: "Final bet" }).click();
  await until(() => guest.feed.view.settings.wager === true, "the twist switch to reach the guest");
  await host.getByRole("button", { name: "Remove Mokhtar" }).click();
  await guest.getByText("You're no longer in this room.").waitFor();
  equal(await lobbyNames(host), ["Hamada"], "the host's list");
});

test("online: the topics are folded into groups: a tap picks a whole one, its arrow opens it", async () => {
  const { code, host } = await hostRoom({ viewport: SMALL_PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  const cats = () => [...guest.feed.view.settings.cats].sort();
  const group = (id) => host.locator(`[data-topic-group="${id}"] > div > button`).first();
  const pressed = async (id, wanted) => until(async () => (await group(id).getAttribute("aria-pressed")) === wanted, `the ${id} group to be ${wanted}`);
  equal(await host.locator("[data-topic-group]").count(), 6, "groups");
  assert(await host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the groups should fit a small phone");

  await group("sport").click();
  await pressed("sport", "true");
  equal(cats(), ["a-football", "w-football", "w-sport"], "a whole group");
  await guest.locator("[data-summary]").getByText("Sport", { exact: true }).waitFor();
  // Letting go of one leaves the group part picked, and says how much of it is.
  await host.getByRole("button", { name: "Pick from Sport" }).click();
  await host.locator('[data-cat="w-sport"]').click();
  await pressed("sport", "mixed");
  await group("sport").getByText("2 of 3").waitFor();
  equal(cats(), ["a-football", "w-football"], "part of a group");
  // Opening another closes the first; what was picked stays.
  await host.getByRole("button", { name: "Pick from Culture & riddles" }).click();
  equal(await host.locator('[data-cat^="a-"], [data-cat="w-sport"]').count(), 0, "one group open at a time");
  await host.locator('[data-cat="w-riddles"]').click();
  await until(() => cats().length === 3, "a topic from another group");
  // A tap on a part-picked group picks the rest of it, and another lets it all go.
  await group("sport").click();
  await pressed("sport", "true");
  await group("sport").click();
  await pressed("sport", "false");
  equal(cats(), ["w-riddles"], "only the riddles left");
  // Every group picked is the same as all the topics.
  for (const [i, id] of ["sport", "screen", "places", "science", "life", "culture"].entries()) {
    await group(id).click();
    if (i < 5) await pressed(id, "true");
  }
  await until(() => cats().length === 0, "all the topics");
  equal(await host.getByRole("button", { name: "All", exact: true }).first().getAttribute("aria-pressed"), "true", "All is on");
  // The Egypt & Arab world and World buttons still cut across the groups.
  await host.getByRole("button", { name: "Egypt & Arab world" }).click();
  await until(() => cats().length === 11 && cats().every((id) => id.startsWith("a-")), "the Arab topics");
  await pressed("sport", "mixed");
  equal([...host.problems, ...guest.problems], [], "errors on screen");
});

test("online: a full game between two browsers, with jokers, reactions, a refresh and the invite", async () => {
  const crew = newCrew();
  const { code, host } = await hostRoom({ crew, settings: { types: ["mc", "tf", "fill"], joker: true, speed: true }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  await host.getByRole("button", { name: "Start the game" }).click();

  // The round's title card, then the first question.
  await host.locator(".interlude").getByText("Round 1").waitFor();
  let q = await question(host);
  await host.locator(".qcard").waitFor();
  await host.getByText("Round 1/2").waitFor();
  assert(await fits(host), "the question should fit one phone screen");
  equal(await host.locator(".clock").count(), 1, "a clock on the card");

  // Hamada doubles and is right; Mokhtar is wrong.
  await host.getByRole("button", { name: /Double ×2/ }).click();
  await tapAnswer(host, q, "right");
  await host.getByText("Double is on ×2").waitFor();
  await host.getByText("1 of 2 answered").waitFor();
  assert(await fits(host), "the waiting line should fit one phone screen");
  await tapAnswer(guest, q, "wrong");
  equal(await stampText(host), "Right!", "the host's stamp");
  equal(await stampText(guest), "Wrong!", "the guest's stamp");
  const first = await myScore(host);
  // Doubled, with up to half again for speed: true/false is worth 60, the others 100.
  const worth = q.type === "tf" ? 60 : 100;
  assert(first >= worth * 2 && first <= worth * 3, `a doubled right answer with a speed bonus should be ${worth * 2} to ${worth * 3}, got ${first}`);
  equal(await myScore(guest), 0, "a wrong answer scores nothing");
  await host.locator(".answer-band").getByText(byId.get(q.id).type === "tf" ? /True|False/ : byId.get(q.id).a.en).first().waitFor();
  assert(await fits(host), "the reveal should fit one phone screen");

  // A reaction floats up on the other phone.
  await guest.getByRole("button", { name: "Send a reaction" }).click();
  await guest.getByRole("button", { name: "🔥" }).click();
  await host.locator(".reaction").getByText("Mokhtar").waitFor();

  // The host need not wait: Next moves on.
  await host.getByRole("button", { name: "Next", exact: true }).click();
  q = await question(host, q.key);
  await host.getByText("Question 2/5").waitFor();

  // A refresh puts you back in your seat with your score.
  await host.reload({ waitUntil: "networkidle" });
  await host.locator(".qcard").waitFor();
  equal(await myScore(host), first, "the score after a refresh");

  // The room code opens the invite, for someone arriving late.
  await host.getByRole("button", { name: `Invite friends ${code}` }).click();
  await host.getByRole("dialog").getByRole("img", { name: "Room code" }).waitFor();
  await host.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  // Play the rest: Hamada always right, Mokhtar always wrong.
  for (let asked = 1; asked < 10; asked++) {
    await act(code, host.seat, "answer", { answer: answerFor(q, "right") });
    await act(code, guest.seat, "answer", { answer: answerFor(q, "wrong") });
    await phase(host, "reveal");
    await skip(code, host);
    if (asked % 5 === 4 && asked < 9) {
      // Between rounds: the standings, then the next round's card.
      await phase(host, "scores");
      await host.getByRole("heading", { name: "Standings" }).waitFor();
      assert(await fits(host), "the standings should fit one phone screen");
      await skip(code, host);
      await phase(host, "intro");
      await skip(code, host);
    }
    if (asked < 9) q = await question(host, q.key);
  }

  await host.getByRole("heading", { name: "Hamada is the king of trivia!" }).waitFor();
  await guest.getByText("Waiting for Hamada to start a new game…").waitFor();
  const rows = await host.locator("ol li").allTextContents();
  assert(rows[0].includes("Hamada") && rows[1].includes("Mokhtar"), `final order: ${rows.join(" | ")}`);
  equal(await host.locator(".confetti").count(), 1, "confetti for the winner");

  // The crew has now seen those ten.
  equal((await api("GET", `/api/crews?crew=${crew}`)).json.crews[0].seen, 10, "questions remembered as seen");

  // The final screen lists the game's questions: all right on one phone, all wrong with what was said on the other.
  equal((await host.locator("[data-recap-score]").textContent()).trim(), "10 right of 10", "the host's score in the list");
  equal((await guest.locator("[data-recap-score]").textContent()).trim(), "0 right of 10", "the guest's score in the list");
  await guest.locator(".recap summary").click();
  equal(await guest.locator('[data-recap="wrong"]').count(), 10, "every question is listed");
  const answers = await guest.locator(".recap li b").allTextContents();
  assert(answers.length === 10 && answers.every((a) => a.trim()), `with the right answer to each: ${answers.join(" | ")}`);
  const last = byId.get(q.id).a; // a name, a number, true or false, or nothing for things to put in order
  if (last?.en) equal(answers.at(-1).trim(), last.en, "the last question's answer");
  assert((await guest.locator(".recap").getByText(/^You said/).count()) > 0, "and what was said instead");

  await host.getByRole("button", { name: "Back to the room" }).click();
  await host.getByRole("button", { name: "Start the game" }).waitFor();
  equal(host.problems, [], "errors on the host's screen");
  equal(guest.problems, [], "errors on the guest's screen");
});

for (const type of ["num", "order", "who", "pic", "emoji", "odd", "fill", "tf", "mc"]) {
  test(`online: a "${type}" question can be read and answered on a small phone`, async () => {
    if (!TYPES.includes(type)) return console.log(`        (no "${type}" questions in the library yet)`);
    const { code, host } = await hostRoom({ settings: { types: [type] }, viewport: SMALL_PHONE });
    const rival = await bot(code, "Mokhtar");
    const q = await start(code, host);
    equal(q.type, type, "the type asked");
    await host.locator(".qcard").waitFor();
    assert(await fits(host), `a "${type}" question should fit a small phone without scrolling`);
    if (type === "pic") {
      const img = host.locator(".pic img");
      await img.waitFor();
      await until(() => img.evaluate((el) => el.complete && el.naturalWidth > 0), "the photo to load");
      assert(/fx-zoom/.test(await img.getAttribute("class")), "the photo starts zoomed in");
      const start = await img.evaluate((el, spot) => {
        const box = el.getBoundingClientRect();
        const frame = el.parentElement.getBoundingClientRect();
        const cover = Math.max(el.offsetWidth / el.naturalWidth, el.offsetHeight / el.naturalHeight);
        const across = (side, photo, at, anchor) => ((side - photo * cover) * anchor + (at / 100) * photo * cover) / side;
        const x = box.left + box.width * across(el.offsetWidth, el.naturalWidth, spot.x, 0.5) - frame.left;
        const y = box.top + box.height * across(el.offsetHeight, el.naturalHeight, spot.y, 0.22) - frame.top;
        return { zoom: box.width / frame.width, x: x / frame.width, y: y / frame.height, filter: getComputedStyle(el).filter };
      }, q.spot);
      assert(start.zoom > 3, `it starts well zoomed in (${start.zoom.toFixed(1)}×)`);
      assert(start.x > 0 && start.x < 1 && start.y > 0 && start.y < 1, `its spot is in view (${start.x.toFixed(2)}, ${start.y.toFixed(2)})`);
      equal(start.filter, "none", "and is never blurred");
    }
    if (type === "who") {
      equal(await host.locator(".clue:not(.clue-wait)").count(), 1, "clues showing at the start");
      equal(await host.locator(".opts").count(), 0, "choices before committing");
    }
    if (type === "emoji") assert((await host.locator(".emoji-line").textContent()).trim().length > 0, "the emoji");
    await tapAnswer(host, q, "right");
    await act(code, rival, type === "who" ? "lock" : "react", type === "who" ? {} : { emoji: "🔥" });
    await until(() => rival.feed.view.q?.options !== null || type !== "who", "the rival's options");
    await act(code, rival, "answer", { answer: answerFor(rival.feed.view.q, "wrong") });
    await host.locator(".stamp").waitFor();
    equal(await stampText(host), type === "num" ? "Closest!" : "Right!", "the stamp");
    assert((await myScore(host)) > 0, "points for a right answer");
    assert(await fits(host), `the reveal of a "${type}" question should fit a small phone`);
    if (type === "order") equal(await host.locator(".qcard .ranked li").count(), 4, "the right order on the card");
    if (type === "num") assert((await host.locator(".dock .ranked li").count()) >= 2, "everyone's numbers at the reveal");
    equal(host.problems, [], "errors on screen");
  });
}

test("online: each player picks the question language, and can switch it mid-game", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"] }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  // The guest's page is in English, but the questions on their phone in Arabic.
  await guest.getByRole("radio", { name: "عربي" }).click();
  const q = await start(code, host);
  const full = byId.get(q.id);
  await host.locator(".qcard").getByText(full.q.en).waitFor();
  await guest.locator(".qcard").getByText(full.q.ar).waitFor();
  await guest.locator("footer .opts").getByText(full.a.ar, { exact: true }).waitFor();
  equal(await guest.locator(".qcard h2").last().getAttribute("dir"), "rtl", "Arabic question text runs right to left");
  await guest.getByText("Round 1/2").waitFor(); // the rest of the page stays in English
  // Mid-game, one tap switches only this phone.
  await guest.getByRole("button", { name: "Question language" }).click();
  await guest.locator(".qcard").getByText(full.q.en).waitFor();
  await host.locator(".qcard").getByText(full.q.en).waitFor();
  await guest.getByRole("button", { name: "Question language" }).click();
  await guest.locator(".qcard").getByText(full.q.ar).waitFor();
  // The answer still counts, whatever language it was read in.
  await guest.locator("footer .opts").getByRole("button", { name: full.a.ar, exact: true }).click();
  await act(code, host.seat, "answer", { answer: answerFor(q, "wrong") });
  await guest.locator(".stamp").waitFor();
  equal(await stampText(guest), "Right!", "the stamp");
  await guest.locator(".answer-band .answer-text").getByText(full.a.ar).waitFor();
  // The choice is remembered on this phone.
  await guest.reload({ waitUntil: "networkidle" });
  await guest.locator(".qcard").waitFor();
  equal(await guest.getByRole("button", { name: "Question language" }).getAttribute("data-qlang"), "ar", "the remembered choice");
  equal(guest.problems, [], "errors on screen");
});

test("online: a flag round shows each flag whole", async () => {
  const { code, host } = await hostRoom({ settings: { cats: ["w-flags"] }, viewport: SMALL_PHONE });
  const q = await start(code, host);
  equal([q.type, q.whole], ["pic", true], "a flag question");
  await host.locator(".pic-whole img").waitFor();
  await host.locator(".qcard").getByText("Which country's flag is this?").waitFor();
  assert(await fits(host), "a flag question should fit a small phone");
  await tapAnswer(host, q, "right");
  equal(await stampText(host), "Right!", "the stamp");
});

test("online: things to order can be tapped even when one name contains another", async () => {
  // One of the games category's ordering questions is PlayStation, PlayStation 2, 3 and 4. This crew has seen all the others, so it comes up first.
  const crew = (await api("POST", "/api/crews", { name: "Order crew" })).json.crew.id;
  const others = LIBRARY.filter((q) => q.cat === "w-games" && q.type === "order" && q.id !== "w-games-1-030").map((q) => q.id);
  await api("POST", "/api/seen", { crew, ids: others });
  const { code, host } = await hostRoom({ crew, settings: { cats: ["w-games"], types: ["order"] }, viewport: PHONE });
  let q = await start(code, host);
  for (let i = 0; i < 5 && q.id !== "w-games-1-030"; i++) {
    await skip(code, host);
    await skip(code, host);
    q = await question(host, q.key);
  }
  equal(q.id, "w-games-1-030", "the PlayStation question comes up");
  await tapAnswer(host, q, "right");
  equal(await stampText(host), "Right!", "the stamp");
});

test("online: on a laptop the keys 1 to 4 answer, digits and Enter send a number, and Space buzzes", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"] } });
  await bot(code, "Mokhtar");
  const q = await start(code, host);
  await host.locator(".opts").waitFor();
  equal(await host.locator(".opts .keycap").count(), 4, "each answer shows its key");
  const key = String(q.options.findIndex((o) => o.en === byId.get(q.id).a.en) + 1);
  await host.keyboard.press("5"); // no such answer: nothing happens
  equal(await host.locator(".opt-mine").count(), 0, "nothing chosen yet");
  await host.keyboard.press(key);
  await until(() => host.feed.view.yours.answer === Number(key) - 1, "the key to send that answer");
  equal(host.problems, [], "errors on screen");

  const number = await hostRoom({ settings: { types: ["num"] }, name: "Salma" });
  await bot(number.code, "Karim");
  await start(number.code, number.host);
  await number.host.locator(".keypad").waitFor();
  for (const k of ["4", "7", "Backspace", "2"]) await number.host.keyboard.press(k);
  equal((await number.host.locator(".num-display").textContent()).trim().slice(0, 2), "42", "the digits typed");
  await number.host.keyboard.press("Enter");
  await until(() => number.host.feed.view.yours.answer === 42, "Enter to send the number");

  const buzz = await hostRoom({ format: "buzz", settings: { types: ["mc"] }, name: "Mona" });
  await bot(buzz.code, "Ali");
  await start(buzz.code, buzz.host);
  await buzz.host.locator(".buzzer[data-key]").waitFor({ timeout: 15000 });
  await buzz.host.keyboard.press("Space");
  await until(() => buzz.host.feed.view.buzz?.by === buzz.host.seat.pid, "Space to buzz");
});

test("home: a closed tab finds its way back to the room, until you leave it", async () => {
  const { code, host } = await hostRoom({ viewport: PHONE });
  await host.goto(`${BASE}/en`, { waitUntil: "networkidle" });
  const back = host.locator("[data-back-to-room]");
  await back.waitFor();
  assert((await back.textContent()).includes(code), "the room it goes back to");
  await back.click();
  await host.waitForURL(`**/en/room/${code}`);
  await host.getByRole("button", { name: "Start the game" }).waitFor();
  equal(await lobbyNames(host), ["Hamada"], "in the same seat, not a second one");
  await host.getByRole("button", { name: "Leave" }).click();
  await host.waitForURL("**/en");
  await host.waitForLoadState("networkidle");
  equal(await back.count(), 0, "no way back once you have left");
  equal(host.problems, [], "errors on screen");
});

test("online: the 50:50 takes two wrong answers off your phone only", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"], fifty: true }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  const q = await start(code, host);
  await host.getByRole("button", { name: /^50:50/ }).click();
  await until(async () => (await host.locator(".opts .opt-gone").count()) === 2, "two options to be struck out");
  const full = byId.get(q.id);
  assert(!(await host.getByRole("button", { name: full.a.en, exact: true }).isDisabled()), "the right answer stays");
  equal(await guest.locator(".opts .opt-gone").count(), 0, "the other phone keeps all four");
  const used = host.getByRole("button", { name: /^50:50/ });
  assert(await used.isDisabled(), "it is used up for this question");
  equal(await used.getAttribute("aria-pressed"), "true", "and shown as in play");
  await tapAnswer(host, q, "right");
  await act(code, guest.seat, "answer", { answer: answerFor(guest.feed.view.q, "wrong") });
  await host.locator(".stamp").waitFor();
  equal(await stampText(host), "Right!", "the stamp");
  assert(await fits(host), "the reveal should fit one phone screen");
  equal(host.problems, [], "errors on screen");
});

test("online: the show round, the players taking turns to judge from their phones", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"], questions: 20, show: true }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  let q = await start(code, host);
  // Two ordinary rounds first; the show round is the third of four.
  for (let asked = 0; asked < 10; asked++) {
    await act(code, host.seat, "answer", { answer: answerFor(q, "right") });
    await act(code, guest.seat, "answer", { answer: answerFor(q, "wrong") });
    await phase(host, "reveal");
    await skip(code, host);
    if (asked === 4 || asked === 9) {
      await phase(host, "scores");
      await skip(code, host);
    }
    if (asked < 9) q = await question(host, q.key);
  }
  await until(() => host.feed.view.cat === "x-show", "the show round");
  await host.locator(".interlude").getByText("Show round").waitFor();
  if (host.feed.view.phase === "intro") await skip(code, host);
  // Two prompts: one judged by each player, so the host plays one of them.
  const names = { [host.seat.pid]: "Hamada", [guest.seat.pid]: "Mokhtar" };
  const judged = [];
  for (let prompt = 0; prompt < 2; prompt++) {
    q = await question(host, prompt ? q.key : null);
    equal(q.type, "say", "a show-round prompt");
    const judgeId = host.feed.view.judge;
    judged.push(judgeId);
    const [judge, speaker] = judgeId === host.seat.pid ? [host, guest] : [guest, host];
    await judge.locator(".say-big").waitFor();
    await speaker.locator(".say-big").waitFor();
    // The judge does not buzz; the other player buzzes and says it out loud.
    await judge.getByText("You're the judge").waitFor();
    equal(await judge.getByRole("button", { name: "BUZZ!" }).count(), 0, "the judge has no buzzer");
    await speaker.locator(".qcard").getByText(`Judge: ${names[judgeId]}`).waitFor();
    if (q.kind === "backwards") await judge.locator("[data-judge-key]").waitFor();
    await speaker.getByRole("button", { name: "BUZZ!" }).click();
    await speaker.getByText("Say it out loud!").waitFor();
    await judge.getByText(`${names[speaker.seat.pid]} is answering. Right or wrong?`).waitFor();
    assert(await fits(judge), "the judge's screen should fit one phone");
    const before = speaker.feed.view.players.find((p) => p.id === speaker.seat.pid).score;
    await judge.getByRole("button", { name: "Right", exact: true }).click();
    await speaker.locator(".stamp").waitFor();
    equal(await stampText(speaker), "Right!", "the speaker's stamp");
    await until(() => speaker.feed.view.players.find((p) => p.id === speaker.seat.pid).score === before + 100, "the points for the speaker");
    assert(await fits(speaker), "the reveal should fit one phone screen");
    await skip(code, host);
  }
  equal(new Set(judged).size, 2, "each player judged one prompt, the host included");
  equal(host.problems, [], "errors on the host's screen");
  equal(guest.problems, [], "errors on the guest's screen");
});

/** Plays the first round (true or false) and stops at the bluff round's title card. */
async function toBluffRound(code, host, others) {
  let q = await start(code, host);
  for (let asked = 0; asked < 5; asked++) {
    await act(code, host.seat, "answer", { answer: answerFor(q, "right") });
    for (const other of others) await act(code, other.seat ?? other, "answer", { answer: answerFor(q, "wrong") });
    await phase(host, "reveal");
    await skip(code, host);
    if (asked < 4) q = await question(host, q.key);
  }
  await phase(host, "scores");
  await skip(code, host);
  await until(() => host.feed.view.cat === "x-bluff", "the bluff round");
}

test("online: the bluff round: everyone makes an answer up, then looks for the real one", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["tf"], questions: 20, show: false, bluff: true }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: SMALL_PHONE });
  const salma = await bot(code, "Salma"); // her phone shows Arabic; the other two make it an English round
  await toBluffRound(code, host, [guest, salma]);
  await host.locator("[data-bluff-rules]").getByText("Everyone makes up a false answer").waitFor();
  assert(await fits(guest), "the title card should fit a small phone");
  await skip(code, host);
  await phase(host, "write");
  const real = byId.get(host.feed.view.q.id).a.en;
  const box = (page) => page.getByRole("textbox", { name: "Your bluff" });
  const send = (page) => page.locator(".dock").getByRole("button", { name: "Send" }).click();

  // The real answer and another language come back with the reason.
  await host.locator(".qcard").getByText("Make up an answer they will believe").waitFor();
  await box(host).fill(real.toLowerCase());
  await send(host);
  await host.locator('[data-lie-note="truth"]').waitFor();
  await box(host).fill("الحوت الأزرق");
  equal(await host.locator("[data-lie-note]").count(), 0, "the last no is gone once you type again");
  await send(host);
  await host.locator('[data-lie-note="lang"]').waitFor();
  await box(host).fill("the blue whale");
  await send(host);
  await host.locator("[data-lie-sent]").getByText("the blue whale").waitFor();
  assert(await fits(guest), "writing should fit a small phone");
  assert(!salma.feed.raw.includes("blue whale") && !salma.feed.raw.includes(real), "an answer reached another player early");
  await box(guest).fill("Napoleon");
  await box(guest).press("Enter");
  await act(code, salma, "lie", { text: "A melon" });

  const voting = await phase(host, "question");
  equal(voting.q.options.length, 4, "three made-up answers and the real one");
  await host.locator(".bluff-opt").first().waitFor();
  assert(await host.locator(".bluff-opt", { hasText: "BLUE WHALE" }).isDisabled(), "you cannot vote for your own");
  equal(await host.locator("[data-help]").count(), 0, "no help tools in a bluff round");
  assert(await fits(guest), "the vote should fit a small phone");
  await host.locator(".bluff-opt").filter({ has: host.getByText(new RegExp(`^${real.replace(/^(the|an?) /i, "").replace(/[^A-Za-z0-9 ]/g, ".")}$`, "i")) }).click();
  await guest.locator(".bluff-opt", { hasText: "BLUE WHALE" }).click();
  await act(code, salma, "answer", { answer: voting.q.options.findIndex((o) => o.en === "BLUE WHALE") });

  await host.locator(".stamp").waitFor();
  equal([await stampText(host), await stampText(guest)], ["Right!", "Fooled!"], "the stamps");
  await host.locator('[data-fooled="2"]').getByText("Fooled 2").waitFor();
  equal(await host.locator('[data-bluff="lie"]').count(), 3, "every made-up answer is owned up to");
  await guest.locator('[data-bluff="lie"]', { hasText: "BLUE WHALE" }).getByText("Hamada").waitFor();
  equal(host.feed.view.players.find((p) => p.id === host.seat.pid).delta, 200, "100 for the real one and 50 for each player fooled");
  assert((await fits(host)) && (await fits(guest)), "the reveal should fit both phones");
  equal([...host.problems, ...guest.problems], [], "errors on screen");
});

test("online: a bluff round fits a small phone and a big screen with ten people at the table", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["tf"], questions: 20, show: false, bluff: true }, viewport: SMALL_PHONE });
  const bots = [];
  for (let i = 0; i < 9; i++) {
    bots.push(await bot(code, `Player ${i + 2}`));
    await act(code, bots[i], "lang", { lang: "en" });
  }
  const screen = await open(`/en/room/${code}/screen`, { viewport: { width: 1366, height: 768 } });
  await toBluffRound(code, host, bots);
  await skip(code, host);
  await phase(host, "write");
  await screen.getByText("0 of 10 have written theirs").waitFor();
  await act(code, host.seat, "lie", { text: "A fairly long answer that goes on a bit" });
  for (const [i, b] of bots.entries()) await act(code, b, "lie", { text: `${["Someone", "Something", "Somewhere"][i % 3]} quite long, number ${i + 2}` });
  const { q } = await phase(host, "question");
  equal(q.options.length, 11, "ten made-up answers and the real one");
  await host.locator(".bluff-opt").nth(10).waitFor();
  assert(await fits(host), "eleven answers should fit a small phone");
  const inView = (page) => page.locator(".bluff-opt").evaluateAll((all) => all.every((el) => { const r = el.getBoundingClientRect(); const d = el.closest(".dock").getBoundingClientRect(); return r.top >= d.top - 1 && r.bottom <= d.bottom + 8 && r.bottom <= innerHeight; }));
  assert(await inView(host), "every answer can be seen without scrolling");
  assert((await fits(screen)) && (await inView(screen)), "the big screen shows them all");
  const mine = q.options.findIndex((o) => o.en.startsWith("FAIRLY LONG"));
  for (const b of bots) await act(code, b, "answer", { answer: mine });
  await act(code, host.seat, "answer", { answer: (mine + 1) % 11 });
  await host.locator(".stamp").waitFor();
  await screen.locator('[data-bluff="real"]').waitFor();
  assert((await fits(host)) && (await fits(screen)), "the reveal should fit");
  equal([...host.problems, ...screen.problems], [], "errors on screen");
});

test("online: a tie at the top is played off with one closest-number question", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["tf"] }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  let q = await start(code, host);
  for (let asked = 0; asked < 10; asked++) {
    await act(code, host.seat, "answer", { answer: answerFor(q, "right") });
    await act(code, guest.seat, "answer", { answer: answerFor(q, "right") });
    await phase(host, "reveal");
    await skip(code, host);
    if (asked === 4) {
      await phase(host, "scores");
      await skip(code, host);
    }
    if (asked < 9) q = await question(host, q.key);
  }
  q = await question(host, q.key);
  equal(q.type, "num", "a closest-number tie-break");
  await host.locator(".qcard").getByText("A tie! Tie-break: Hamada · Mokhtar").waitFor();
  await tapAnswer(host, q, "right");
  await act(code, guest.seat, "answer", { answer: answerFor(q, "wrong") });
  await host.locator(".stamp").waitFor();
  equal(await stampText(host), "Closest!", "the stamp");
  await skip(code, host);
  await host.getByRole("heading", { name: "Hamada is the king of trivia!" }).waitFor();
});

test("online: the help bar shows every tool with what is left, and a peek and extra time work", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"], joker: true, fifty: true, time: true, peek: true }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  const q = await start(code, host);
  const bar = host.getByRole("group", { name: "Help tools" });
  await bar.waitFor();
  for (const [name, left] of [["Double ×2", 2], ["50:50", 1], ["Extra time", 1], ["Peek", 1]]) {
    const tool = bar.getByRole("button", { name: new RegExp(`^${name.replace(/[×]/g, ".")} · ${left} left$`) });
    assert(await tool.isEnabled(), `${name} can be used`);
  }
  assert(await fits(host), "the help bar should fit one phone screen");
  // Mokhtar answers first; Hamada peeks and sees his pick counted on that option.
  const guestPick = answerFor(q, "wrong");
  await act(code, guest.seat, "answer", { answer: guestPick });
  await bar.getByRole("button", { name: /^Peek/ }).click();
  const option = host.locator("footer .dock .opt").nth(guestPick);
  await option.getByText("👀 1").waitFor();
  equal(await host.locator("footer .dock .peek-count").count(), 4, "a count on every option");
  equal(await guest.locator(".peek-count").count(), 0, "nobody else sees the peek");
  // Extra time: ten more seconds of Hamada's own.
  await bar.getByRole("button", { name: /^Extra time/ }).click();
  await until(() => host.feed.view.yours.extraUntil === host.feed.view.deadline + 10_000, "Hamada's own deadline");
  equal(await bar.getByRole("button", { name: /^Extra time/ }).getAttribute("aria-pressed"), "true", "extra time shown as running");
  await tapAnswer(host, q, "right");
  equal(await stampText(host), "Right!", "the stamp");
  equal(host.problems, [], "errors on screen");
});

test("online: equal scores share first place, and both wear the crown", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"] }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  const q = await start(code, host);
  await act(code, host.seat, "answer", { answer: answerFor(q, "right") });
  await act(code, guest.seat, "answer", { answer: answerFor(q, "right") });
  await phase(host, "reveal");
  await act(code, host.seat, "stop");
  await host.getByRole("heading", { name: /It's a tie/ }).waitFor();
  equal(await host.locator('ol li[data-place="1"]').count(), 2, "both in first place");
  equal(await host.locator("ol li[data-place] svg").count(), 2, "both crowned");
  equal(host.problems, [], "errors on screen");
});

test("online: a question nobody answers ends with the time, and says so", async () => {
  if (!TYPES.includes("tf")) return;
  const { code, host } = await hostRoom({ settings: { types: ["tf"], seconds: 15 } });
  await start(code, host);
  await host.locator(".stamp").waitFor({ timeout: 15000 });
  equal(await stampText(host), "Time's up!", "the stamp");
  await host.getByText("No answer").waitFor();
  equal(await myScore(host), 0, "no points");
});

test("online: last place picks the next round's topic", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"], pick: true }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  let q = await start(code, host);
  for (let i = 0; i < 5; i++) {
    await act(code, host.seat, "answer", { answer: answerFor(q, "right") });
    await act(code, guest.seat, "answer", { answer: answerFor(q, "wrong") });
    await phase(host, "reveal");
    await skip(code, host);
    if (i < 4) q = await question(host, q.key);
  }
  await phase(host, "scores");
  await skip(code, host);
  const view = await phase(host, "pick");
  equal(view.pick.by, guest.seat.pid, "who picks");
  await host.getByText("Mokhtar is picking the round's topic…").waitFor();
  await guest.getByRole("heading", { name: "Pick the round's topic" }).waitFor();
  equal(await guest.locator("footer [data-cat]").count(), view.pick.choices.length, "topics on offer");
  equal(await host.locator("footer [data-cat]").count(), 0, "the leader does not get to pick");
  assert(await fits(guest), "the pick should fit one phone screen");
  const chosen = view.pick.choices[1];
  await guest.locator(`footer [data-cat="${chosen}"]`).click();
  const intro = await phase(host, "intro");
  equal([intro.cat, intro.round], [chosen, 1], "the round that follows");
});

test("online: the last question takes a secret bet from everyone", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"], wager: true }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  let q = await start(code, host);
  for (let asked = 0; asked < 9; asked++) {
    await act(code, host.seat, "answer", { answer: answerFor(q, "right") });
    await act(code, guest.seat, "answer", { answer: answerFor(q, "wrong") });
    await phase(host, "reveal");
    await skip(code, host);
    if (asked % 5 === 4) {
      await phase(host, "scores");
      await skip(code, host);
      await phase(host, "intro");
      await skip(code, host);
    }
    if (asked < 8) q = await question(host, q.key);
  }
  const view = await phase(host, "wager");
  equal(view.q, null, "the question stays hidden while bets are made");
  await host.getByRole("heading", { name: "Last question!" }).waitFor();
  assert(await fits(host), "the bet should fit one phone screen");
  const before = await myScore(host);
  equal(before, 900, "nine right answers");
  const max = view.yours.maxBet;
  equal(max, 450, "the most the leader may bet");
  await host.locator(`[data-bet="${max}"]`).click();
  await host.getByText(`You bet ${max}`).waitFor();
  equal(await guest.locator("[data-bet]").evaluateAll((els) => els.map((el) => el.dataset.bet)), ["0", "50", "100"], "with nothing to lose you may still bet 100");
  await guest.locator('[data-bet="100"]').click();
  q = await question(host, q.key);
  equal(q.wager, true, "the wager question");
  await host.locator(".qcard").getByText("Last question").waitFor();
  equal(await host.getByRole("button", { name: /Double ×2/ }).count(), 0, "no joker on top of a bet");
  await tapAnswer(host, q, "wrong");
  await tapAnswer(guest, q, "right");
  await host.locator(".stamp").waitFor();
  await guest.locator(".stamp").waitFor();
  equal(await myScore(host), before - max, "a wrong answer loses the bet");
  equal(await myScore(guest), 200, "a right answer wins the bet on top of the points");
  await skip(code, host);
  await host.getByRole("heading", { name: "Hamada is the king of trivia!" }).waitFor();
});

test("online: the host can pause the game and end it early", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"] } });
  const guest = await seatInBrowser(code, "Mokhtar");
  const q = await start(code, host);
  await tapAnswer(host, q, "right");
  await tapAnswer(guest, q, "right");
  await host.locator(".stamp").waitFor();
  equal(await guest.getByRole("button", { name: "Pause" }).count(), 0, "a guest cannot pause");
  await host.getByRole("button", { name: "Pause" }).click();
  await guest.getByText("The game is paused").waitFor();
  await sleep(1200);
  equal(host.feed.view.phase, "reveal", "still paused");
  await host.getByRole("button", { name: "Resume" }).click();
  await question(host, q.key);
  // Ending the game is in the room menu, and takes a second tap.
  await host.getByRole("button", { name: `Invite friends ${code}` }).click();
  await host.getByRole("button", { name: "End the game" }).click();
  await sleep(300);
  equal(host.feed.view.phase !== "done", true, "one tap does not end it");
  await host.getByRole("button", { name: "Tap again to end the game" }).click();
  await host.getByRole("heading", { name: /king of trivia|It's a tie/ }).waitFor();
  equal(host.problems, [], "errors on screen");
});

// ======================================================================
// online: the buzzer
// ======================================================================

test("buzzer: first to buzz answers, a wrong answer costs 50 and opens it to the others", async () => {
  const { code, host } = await hostRoom({ format: "buzz", settings: { types: ["mc"] }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  let q = await start(code, host);

  // Everyone sees the question and a buzzer, but no choices yet.
  equal(q.options, null, "choices in the feed before a buzz");
  for (const page of [host, guest]) {
    await page.getByRole("button", { name: "BUZZ!" }).waitFor();
    equal(await page.locator(".opts").count(), 0, "choices on screen before a buzz");
  }
  assert(await fits(host), "the buzzer should fit one phone screen");

  // Hamada buzzes and is right: 100 points.
  await host.getByRole("button", { name: "BUZZ!" }).click();
  await guest.getByText("Hamada is answering…").waitFor();
  equal(await guest.locator(".opts").count(), 0, "the choices are for the one who buzzed");
  await host.getByText("Answer quickly!").waitFor();
  equal(await host.locator(".opts .opt").count(), 4, "the buzzer's choices");
  q = host.feed.view.q;
  await tapAnswer(host, q, "right");
  await host.locator(".stamp").waitFor();
  equal(await stampText(host), "Right!", "the stamp");
  equal(await myScore(host), 100, "points for the buzz");
  equal(await guest.locator(".stamp").count(), 0, "no verdict for a player who did not buzz");
  await guest.locator(".qcard").getByText("👑 Hamada").waitFor();
  await skip(code, host);

  // Next question: Hamada buzzes and is wrong, Mokhtar steals it.
  q = await question(host, q.key);
  await host.getByRole("button", { name: "BUZZ!" }).click();
  await until(() => host.feed.view.q.options, "the choices");
  const miss = byId.get(q.id).x[0].en;
  await tapAnswer(host, host.feed.view.q, "wrong");
  await host.getByText("Wrong. Wait for the next question.").waitFor();
  equal(await myScore(host), 50, "a wrong buzz costs 50");
  await guest.getByText("Still up for grabs!").waitFor();
  await guest.getByRole("button", { name: "BUZZ!" }).click();
  await guest.getByText("Answer quickly!").waitFor();
  assert(await guest.getByRole("button", { name: miss, exact: true }).isDisabled(), "the wrong choice is ruled out");
  await tapAnswer(guest, guest.feed.view.q, "right");
  await guest.locator(".stamp").waitFor();
  equal(await stampText(guest), "Right!", "the steal");
  equal(await myScore(guest), 100, "points for the steal");
  equal(await stampText(host), "Wrong!", "the host's stamp");
  equal(host.problems, [], "errors on the host's screen");
  equal(guest.problems, [], "errors on the guest's screen");
});

test("buzzer: the question appears a word at a time, and the buzzer opens after the last word", async () => {
  const { code, host } = await hostRoom({ format: "buzz", settings: { types: ["mc"] }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  await act(code, host.seat, "start");
  await guest.locator(".qcard").waitFor({ timeout: 15000 });
  const { reading } = await until(() => guest.feed.view.phase === "question" && guest.feed.view, "the question");
  assert(reading && reading.until - reading.from >= 1200, "a buzzer question takes time to appear");
  // While it appears: some words still hidden, and a buzzer that cannot be pressed.
  await guest.locator('.qcard .rd-word[data-on="false"]').first().waitFor({ state: "attached" });
  const waiting = guest.getByRole("button", { name: "Read first" });
  await waiting.waitFor();
  assert(await waiting.isDisabled(), "the buzzer is shut while the question appears");
  // A buzz sent early, straight to the server, is not taken either.
  await act(code, guest.seat, "buzz");
  await sleep(200);
  equal(guest.feed.view.buzz, null, "an early buzz");
  // Then every word is there and the buzzer opens.
  await guest.getByRole("button", { name: "BUZZ!" }).click();
  await host.getByText("Mokhtar is answering…").waitFor();
  equal(await guest.locator('.qcard .rd-word[data-on="false"]').count(), 0, "every word shown");
  assert(await fits(guest), "it should fit one phone screen");
  equal(guest.problems, [], "errors on screen");
});

test("buzzer: nobody buzzing ends the question with no winner", async () => {
  const { code, host } = await hostRoom({ format: "buzz", settings: { types: ["tf"], seconds: 15 } });
  if (!TYPES.includes("tf")) return;
  await start(code, host);
  await host.locator(".qcard").getByText("Nobody got it").waitFor({ timeout: 25000 });
  equal(await host.locator(".stamp").count(), 0, "no stamp without a buzz");
  equal(await myScore(host), 0, "no points");
});

test("buzzer: 'who am I?' pays by the clue, and number questions go to everyone", async () => {
  if (!TYPES.includes("who") || !TYPES.includes("num")) return;
  const who = await hostRoom({ format: "buzz", settings: { types: ["who"], seconds: 15 }, viewport: PHONE });
  let q = await start(who.code, who.host);
  await who.host.getByRole("heading", { name: "Who am I?" }).waitFor();
  await until(() => who.host.feed.view.q.clues.length === 2, "the second clue", 20000);
  equal(await who.host.locator(".clue:not(.clue-wait)").count(), 2, "clues on screen");
  await who.host.getByRole("button", { name: "BUZZ!" }).click();
  await until(() => who.host.feed.view.q.options, "the choices");
  await tapAnswer(who.host, who.host.feed.view.q, "right");
  await who.host.locator(".stamp").waitFor();
  equal(await myScore(who.host), 120, "a right answer on the second clue");

  const num = await hostRoom({ format: "buzz", settings: { types: ["num"] }, viewport: PHONE });
  q = await start(num.code, num.host);
  equal(q.mode, "all", "a number question in a buzzer game");
  await num.host.locator(".qcard").getByText("Everyone answers").waitFor();
  equal(await num.host.getByRole("button", { name: "BUZZ!" }).count(), 0, "no buzzer for a number");
  await tapAnswer(num.host, q, "right");
  equal(await stampText(num.host), "Closest!", "the stamp");
});

// ======================================================================
// teams, the big screen, people coming and going
// ======================================================================

test("teams: players pick sides in the lobby and the teams share the score", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"], teams: 2 } });
  const guest = await seatInBrowser(code, "Mokhtar");
  const third = await bot(code, "Salma");
  await host.locator('[data-team="0"]').getByText("Salma").waitFor();
  equal(await host.locator('[data-team="1"] li').count(), 1, "the second team");
  // Salma is with Hamada; Mokhtar moves over to make it three against none, then back.
  await guest.locator('[data-team="0"]').getByRole("button", { name: "Join" }).click();
  await until(async () => (await host.locator('[data-team="0"] li').count()) === 3, "Mokhtar to change sides");
  await guest.locator('[data-team="1"]').getByRole("button", { name: "Join" }).click();
  await until(async () => (await host.locator('[data-team="1"] li').count()) === 1, "Mokhtar to go back");
  equal(await guest.getByRole("button", { name: "Shuffle teams" }).count(), 0, "only the host shuffles");

  const q = await start(code, host);
  await tapAnswer(host, q, "right");
  await act(code, third, "answer", { answer: answerFor(q, "wrong") });
  await tapAnswer(guest, q, "right");
  await phase(host, "reveal");
  // Team Gold: one right and one wrong, so half; Team Sky: one right.
  equal(host.feed.view.teamScores, [50, 100], "team scores");
  await host.locator('[data-team="0"]').getByText("50").waitFor();
  await act(code, host.seat, "stop");
  await host.getByRole("heading", { name: "Team Sky are the kings of trivia!" }).waitFor();
  equal(host.problems, [], "errors on screen");
});

test("teams on the buzzer: when a teammate buzzes, the rest of the team sees the choices", async () => {
  const { code, host } = await hostRoom({ format: "buzz", settings: { types: ["mc"], teams: 2 }, viewport: PHONE });
  const guest = await seatInBrowser(code, "Mokhtar", { viewport: PHONE });
  const rival = await bot(code, "Salma");
  // Mokhtar joins Hamada's team; Salma is the other team.
  await act(code, rival, "team", { team: 1 });
  await guest.locator('[data-team="0"]').getByRole("button", { name: "Join" }).click();
  await host.locator('[data-team="1"]').getByText("Salma").waitFor();
  await until(async () => (await host.locator('[data-team="0"] li').count()) === 2, "Mokhtar to join Hamada's team");
  const q = await start(code, host);
  await buzzWhenOpen(code, guest);
  const full = byId.get(q.id);
  // Hamada sees what Mokhtar is choosing from, and cannot pick for him.
  await host.getByText("Mokhtar is answering for your team").waitFor();
  const option = host.locator("footer .dock").getByRole("button", { name: full.a.en, exact: true });
  await option.waitFor();
  assert(await option.isDisabled(), "the teammate's choices are to read, not to tap");
  equal(rival.feed.view.q.options, null, "the other team sees no choices");
  assert(await fits(host), "the teammate's screen should fit one phone");
  await tapAnswer(guest, q, "right");
  await phase(host, "reveal");
  equal(host.feed.view.teamScores, [100, 0], "the team's points");
  equal(host.problems, [], "errors on Hamada's screen");
});

test("big screen: shows the invite, then the question and the answer, and takes no part", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"] } });
  const screen = await open(`/en/room/${code}/screen`);
  await screen.getByRole("heading", { name: "Join on your phones" }).waitFor();
  await screen.getByRole("img", { name: "Room code" }).waitFor();
  await screen.locator("li", { hasText: "Hamada" }).waitFor();
  equal(host.feed.view.players.length, 1, "a screen is not a player");

  const q = await start(code, host);
  await screen.locator(".qcard").waitFor();
  await screen.getByText(byId.get(q.id).q.en).waitFor();
  equal(await screen.locator(".opts .opt").count(), 4, "the choices, for everyone to read");
  assert(await screen.locator(".opts .opt").first().isDisabled(), "nobody answers on the screen");
  await screen.getByText("0 of 1 answered").waitFor();
  await screen.getByRole("heading", { name: "Standings" }).waitFor();
  await screen.locator("[data-mini-invite] img").waitFor(); // a QR code for latecomers, mid-game
  assert(await fits(screen), "the big screen should not scroll");
  equal(await screen.locator(".answer-band").count(), 0, "no answer before the reveal");

  await tapAnswer(host, q, "right");
  await screen.locator(".answer-band .answer-text").getByText(byId.get(q.id).a.en).waitFor();
  equal(await screen.locator(".opt-right").count(), 1, "the right choice marked");
  equal(await screen.locator(".stamp").count(), 0, "no personal verdict on the screen");
  await screen.locator("aside").getByText("100").first().waitFor();

  await act(code, host.seat, "stop");
  await screen.getByRole("heading", { name: "Hamada is the king of trivia!" }).waitFor();
  equal(screen.problems, [], "errors on the big screen");
});

test("big screen: in a buzzer game it shows who buzzed, not the choices", async () => {
  const { code, host } = await hostRoom({ format: "buzz", settings: { types: ["mc"] } });
  const screen = await open(`/en/room/${code}/screen`);
  await screen.getByText(/Buzzer:/).waitFor();
  await start(code, host);
  await screen.locator(".qcard").waitFor();
  equal(await screen.locator(".opts").count(), 0, "choices before a buzz");
  await host.getByRole("button", { name: "BUZZ!" }).click();
  await screen.locator(".qcard").getByText("Hamada is answering…").waitFor();
  equal(await screen.locator(".opts").count(), 0, "choices while someone answers");
  await tapAnswer(host, host.feed.view.q, "right");
  await screen.locator(".qcard").getByText("👑 Hamada").waitFor();
  equal(await screen.locator(".opts .opt").count(), 4, "the choices at the reveal");
});

test("online: someone can join a game that has already started", async () => {
  const { code, host } = await hostRoom({ settings: { types: ["mc"] } });
  await start(code, host);
  const late = await seatInBrowserMidGame(code, "Salma");
  await late.locator(".qcard").waitFor();
  equal(await late.locator(".opts .opt").count(), 4, "the latecomer can answer");
  await until(() => host.feed.view.players.length === 2, "the host to see the latecomer");
});

/** Joining mid-game lands on the question, not the lobby. */
async function seatInBrowserMidGame(code, name) {
  const page = await open(`/room/${code}`);
  await page.locator("form input").fill(name);
  await page.locator("form button[type=submit]").click();
  await page.locator("main header [data-progress]").waitFor();
  return page;
}

test("online: the room passes to another player when the host leaves", async () => {
  const { code, host } = await hostRoom();
  const guest = await seatInBrowser(code, "Mokhtar");
  await host.getByRole("button", { name: "Leave" }).click();
  await host.waitForURL("**/en");
  await guest.getByRole("button", { name: "Start the game" }).waitFor();
  equal(await lobbyNames(guest), ["Mokhtar"], "who is left");
});

test("online: a full room and a closed room say so", async () => {
  const code = await newRoom();
  for (let i = 0; i < 10; i++) await joinApi(code, `Player ${i + 1}`);
  const page = await open(`/room/${code}`);
  await page.getByText("This room is full (10 players).").waitFor();
  const missing = await open("/room/QQQQ");
  await missing.getByText("This room doesn't exist").waitFor();
  const screen = await open("/room/QQQQ/screen");
  await screen.getByText("This room doesn't exist.").waitFor();
});

test("online: plays in Arabic on a phone, right to left, on one screen", async () => {
  const code = await newRoom("all");
  const host = await seatInBrowser(code, "حمادة", { viewport: PHONE, locale: "ar-EG" });
  equal(await host.locator("html").getAttribute("dir"), "rtl", "direction");
  await act(code, host.seat, "settings", { ...PLAIN, types: ["mc"] });
  await host.getByRole("button", { name: "يلا نبدأ" }).click();
  const q = await question(host);
  await host.getByText("جولة 1/2").waitFor();
  const full = byId.get(q.id);
  await host.locator(".qcard").getByText(full.q.ar).waitFor();
  assert(await fits(host), "the game should fit one phone screen");
  await host.locator("footer .dock").getByRole("button", { name: full.a.ar, exact: true }).click();
  await host.locator(".stamp").waitFor();
  equal(await stampText(host), "صح!", "the verdict");
  await host.locator(".answer-band .answer-text").getByText(full.a.ar).waitFor();
  assert(await fits(host), "the reveal should fit one phone screen");
  equal(host.problems, [], "errors on screen");
});

// ======================================================================
// one phone
// ======================================================================

test("one phone: players can be added up to ten, removed down to two, and are remembered", async () => {
  const page = await open("/en/party");
  equal(await page.getByRole("textbox").count(), 2, "seats to start with");
  equal(await page.getByRole("button", { name: /^Remove/ }).count(), 0, "two is the minimum");
  for (let i = 0; i < 8; i++) await page.getByRole("button", { name: "Add a player" }).click();
  equal(await page.getByRole("textbox").count(), 10, "seats after adding");
  equal(await page.getByRole("button", { name: "Add a player" }).count(), 0, "ten is the maximum");
  for (let i = 0; i < 7; i++) await page.getByRole("button", { name: /^Remove/ }).last().click();
  await page.getByRole("textbox", { name: "Player 1", exact: true }).fill("Hamada");
  await page.getByRole("textbox", { name: "Player 2", exact: true }).fill("Mokhtar");
  equal(await page.locator('[data-type="num"]').count(), 0, "no closest-number choice on one phone");
  await page.getByRole("radio", { name: "10", exact: true }).click();
  await page.getByRole("button", { name: "Start the game" }).click();
  await page.getByRole("heading", { name: "Hand the phone to Hamada" }).waitFor();
  await page.goto(`${BASE}/en/party`, { waitUntil: "networkidle" });
  equal(await page.getByRole("textbox", { name: "Player 1", exact: true }).inputValue(), "Hamada", "the remembered name");
  equal(await page.getByRole("textbox").count(), 3, "the remembered seats");
});

test("one phone: turns go round, right answers score, and the crew remembers the questions", async () => {
  const page = await open("/en/party", { viewport: PHONE });
  // The questions as dealt, to know the right answers.
  let dealt = [];
  page.on("response", async (res) => {
    if (res.url().includes("/api/deal")) dealt = (await res.json()).questions;
  });
  await page.getByLabel("Player 1").fill("Hamada");
  await page.getByLabel("Player 2").fill("Mokhtar");
  await page.getByRole("radio", { name: "10", exact: true }).click();
  await page.locator('[data-type="mc"]').click();
  await page.locator('[data-type="tf"]').click();
  await page.locator('[data-type="order"]').click();
  const crew = await crewOn(page);
  await page.getByRole("button", { name: "Start the game" }).click();
  await until(() => dealt.length === 20, "twenty questions to be dealt");

  const scores = [0, 0];
  for (let turn = 0; turn < 20; turn++) {
    const seat = turn % 2;
    await page.getByRole("heading", { name: `Hand the phone to ${["Hamada", "Mokhtar"][seat]}` }).waitFor();
    assert(await fits(page), "the hand-over should fit one phone screen");
    equal(await page.locator(".qcard").count(), 0, "the question stays hidden until the player is ready");
    await page.getByRole("button", { name: "Ready" }).click();
    await page.locator(".qcard").waitFor();
    await page.getByText(`Turn ${Math.floor(turn / 2) + 1} of 10`).waitFor();
    assert(await fits(page), "the question should fit one phone screen");
    const q = dealt[turn];
    // Hamada knows everything, Mokhtar nothing.
    const how = seat === 0 ? "right" : "wrong";
    const shown = { id: q.id, type: q.type };
    await tapAnswer(page, shown, how);
    await page.locator(".stamp").waitFor();
    equal(await stampText(page), seat === 0 ? "Right!" : "Wrong!", `turn ${turn + 1}`);
    if (seat === 0) scores[0] += (q.type === "tf" ? 60 : 100) + Math.min(50, 10 * Math.floor(turn / 2));
    equal(Number(await page.locator(`[data-player="Hamada"] [data-score]`).textContent()), scores[0], "Hamada's score");
    equal(Number(await page.locator(`[data-player="Mokhtar"] [data-score]`).textContent()), 0, "Mokhtar's score");
    assert(await fits(page), "the reveal should fit one phone screen");
    await page.getByRole("button", { name: turn === 19 ? "Results" : "Next player" }).click();
  }
  await page.getByRole("heading", { name: "Hamada is the king of trivia!" }).waitFor();
  equal(await page.locator(".confetti").count(), 1, "confetti");
  // Show-round prompts are made up fresh, so only the library questions are remembered.
  const fromLibrary = dealt.filter((q) => q.type !== "say").length;
  assert(fromLibrary < 20, "a one-phone game mixes in show-round turns");
  await until(async () => (await api("GET", `/api/crews?crew=${crew}`)).json.crews[0].seen === fromLibrary, "the library questions to be remembered");
  await page.getByRole("button", { name: "Play again" }).click();
  await page.getByRole("heading", { name: "Hand the phone to Hamada" }).waitFor();
  equal(page.problems, [], "errors on screen");
});

test("one phone, one judge: the judge reads out, the others answer out loud, and the judge gives the points", async () => {
  const page = await open("/en/party", { viewport: PHONE });
  await page.locator('[data-party-mode="judge"]').click();
  await page.getByText("One person holds the phone and reads each question out loud").waitFor();
  await page.getByLabel("Who is the judge?").fill("Hamada");
  await page.getByLabel("Player 1").fill("Mokhtar");
  await page.getByLabel("Player 2").fill("Salma");
  await page.getByRole("radio", { name: "10", exact: true }).click();
  await page.locator('[data-type="mc"]').click();
  await page.getByRole("button", { name: "Start the game" }).click();
  await page.locator(".qcard").waitFor();
  await page.getByText("Judge: Hamada").waitFor();
  assert(await fits(page), "the judge's screen should fit one phone");
  // The answer stays hidden until the judge wants to check it.
  equal(await page.locator("[data-judge-key]").count(), 0, "the answer before the judge asks for it");
  await page.getByRole("button", { name: /Show the answer/ }).click();
  await page.locator("[data-judge-key]").waitFor();
  // Mokhtar got it: he earns the question's points, Salma nothing.
  const points = Number(await page.locator(".qcard .pill.gold").textContent());
  await page.locator('[data-winner="Mokhtar"]').click();
  await page.getByRole("button", { name: "Give the points" }).click();
  await page.locator(".qcard").getByText("👑 Mokhtar").waitFor();
  equal(Number(await page.locator('[data-player="Mokhtar"] [data-score]').textContent()), points, "Mokhtar's points");
  equal(Number(await page.locator('[data-player="Salma"] [data-score]').textContent()), 0, "Salma's points");
  assert(await fits(page), "the reveal should fit one phone");
  // Nobody gets the rest; the judge is not in the standings.
  for (let i = 1; i < 10; i++) {
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Nobody got it" }).click();
  }
  await page.getByRole("button", { name: "Results" }).click();
  await page.getByRole("heading", { name: "Mokhtar is the king of trivia!" }).waitFor();
  equal(await page.locator(".confetti").count(), 1, "confetti");
  equal(page.problems, [], "errors on screen");
});

test("one phone: 'who am I?' gives clues on request, each for fewer points", async () => {
  if (!TYPES.includes("who")) return;
  const page = await open("/en/party", { viewport: PHONE });
  let dealt = [];
  page.on("response", async (res) => {
    if (res.url().includes("/api/deal")) dealt = (await res.json()).questions;
  });
  await page.locator('[data-type="who"]').click();
  await page.getByRole("radio", { name: "10", exact: true }).click();
  await page.getByRole("button", { name: "Start the game" }).click();
  await page.getByRole("button", { name: "Ready" }).click();
  await page.getByRole("heading", { name: "Who am I?" }).waitFor();
  equal(await page.locator(".clue:not(.clue-wait)").count(), 1, "clues at the start");
  await page.getByText("Worth 150 points now").waitFor();
  await page.getByRole("button", { name: "Another clue" }).click();
  await page.getByRole("button", { name: "Another clue" }).click();
  equal(await page.locator(".clue:not(.clue-wait)").count(), 3, "clues after asking twice");
  await page.getByText("Worth 90 points now").waitFor();
  equal(await page.locator(".opts").count(), 0, "no choices until you commit");
  await tapAnswer(page, { id: dealt[0].id, type: "who" }, "right");
  await page.locator(".stamp").waitFor();
  equal(Number(await page.locator(`[data-player="Player 1"] [data-score]`).textContent()), 90, "points on the third clue");
  equal(await page.locator(".clue:not(.clue-wait)").count(), 4, "every clue at the reveal");
});

test("one phone: plays in Arabic", async () => {
  const page = await open("/ar/party", { viewport: PHONE, locale: "ar-EG" });
  let dealt = [];
  page.on("response", async (res) => {
    if (res.url().includes("/api/deal")) dealt = (await res.json()).questions;
  });
  await page.locator('[data-type="mc"]').click();
  await page.getByRole("radio", { name: "10", exact: true }).click();
  await page.getByRole("button", { name: "يلا نبدأ" }).click();
  await page.getByRole("heading", { name: "الموبايل مع لاعب 1" }).waitFor();
  await page.getByRole("button", { name: "جاهز" }).click();
  await page.locator(".qcard").getByText(dealt[0].q.ar).waitFor();
  await page.locator("footer .dock").getByRole("button", { name: dealt[0].a.ar, exact: true }).click();
  equal(await stampText(page), "صح!", "the verdict");
  assert(await fits(page), "the reveal should fit one phone screen");
  equal(page.problems, [], "errors on screen");
});

// ======================================================================
// run
// ======================================================================

let failed = 0;
try {
  await startServer();
  await startBrowser();
  const chosen = tests.filter((t, i) => (!only || t.name.includes(only)) && Math.floor((i * parts) / tests.length) === part - 1);
  console.log(`Running ${chosen.length} end-to-end tests against ${BASE} (${LIBRARY.length} questions, types: ${TYPES.join(", ")})\n`);
  for (const t of chosen) {
    const started = Date.now();
    try {
      await t.fn();
      console.log(`  ok    ${t.name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    } catch (err) {
      failed++;
      console.log(`  FAIL  ${t.name}\n        ${String(err.message ?? err).split("\n").join("\n        ")}`);
      const dir = path.join(ROOT, "tests", "e2e", "failures");
      mkdirSync(dir, { recursive: true });
      let n = 0;
      for (const context of openContexts) {
        for (const page of context.pages()) {
          await page.screenshot({ path: path.join(dir, `${t.name.replace(/[^a-z0-9]+/gi, "-").slice(0, 80)}-${++n}.png`) }).catch(() => {});
        }
      }
    }
    for (const feed of openFeeds) feed.close();
    openFeeds.clear();
    for (const context of openContexts) await context.close().catch(() => {});
    openContexts.clear();
  }
  console.log(`\n${chosen.length - failed} passed, ${failed} failed`);
} catch (err) {
  failed++;
  console.error(err);
} finally {
  await browser?.close().catch(() => {});
  server?.kill();
  if (worker) stopWorker(worker);
  // Windows lets go of the runtime's database files a moment after it stops.
  for (let i = 0; workerState && i < 20; i++) {
    try {
      rmSync(workerState, { recursive: true, force: true });
      break;
    } catch {
      await sleep(500);
    }
  }
}
process.exit(failed ? 1 : 0);
