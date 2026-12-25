// Checks of the Cloudflare Worker, its room and deal Durable Objects and D1.
//
//   npm run test:cloudflare                  build, then check the Worker on the local
//                                            Cloudflare runtime (never the account)
//   npm run test:cloudflare -- --no-build    reuse the last build
//   npm run check:deploy                     after a deploy: the live site, https://fawazeer.molok.gg
//   FAWAZEER_BASE_URL=https://… npm run check:deploy    another address, such as a branch Preview
//
// Locally, test-only routes (switched on with --var FAWAZEER_TEST_HOOKS:1, never
// deployed) show the question on the table and shorten the room's waits, and
// photos are drawn placeholders. Against a deployed site only safe checks run;
// they write one throwaway room, which its players leave and which deletes
// itself 10 minutes later, and one one-phone deal of two questions, whose two
// photos are fetched from Wikimedia and deleted 6 hours later. Every check runs
// even if one fails.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildCloudflare, startWorker, stopWorker, workerArgs } from "../../scripts/cloudflare.mjs";
import { http, Phone } from "./phone.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const WRANGLER = path.join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const args = process.argv.slice(2);
const REMOTE = args.includes("--remote");
const PORT = 3212;
const LOCAL_VARS = ["--var", "FAWAZEER_TEST_HOOKS:1", "--var", "MOLOK_FAKE_IMAGES:1"];
const LIBRARY = JSON.parse(readFileSync(path.join(ROOT, "src", "data", "library.json"), "utf8")).questions;

const checks = [];
const check = (name, fn, { remote = false } = {}) => checks.push({ name, fn, remote });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits until a buzzer question has appeared in full: the server takes no buzz before that. */
const afterReading = (phone) => sleep(phone.state.reading ? Math.max(0, phone.state.reading.until - phone.state.now) + 200 : 0);
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function equal(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message}: expected ${e}, got ${a}`);
}
async function until(fn, message, timeout = 10_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn().catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting: ${message}`);
    await sleep(100);
  }
}

let base;
let worker;
let state;

const newRoom = async (format = "all") => (await http(base, "POST", "/api/rooms", { format })).json.code;
const timing = (code, values) => http(base, "POST", `/api/test/rooms/${code}/timing?${new URLSearchParams(values)}`);
const peek = async (code) => (await http(base, "GET", `/api/test/rooms/${code}/peek`)).json;
// Twists off, a short game: plain scores are easier to check.
const PLAIN = { speed: false, joker: false, pick: false, wager: false, fifty: false, show: false, bluff: false, questions: 10, seconds: 30 };

/** The right answer to the question on the table, from the room's own memory (a test-only route). */
async function truth(code) {
  const { question, staged } = await peek(code);
  if (question.type === "tf" || question.type === "num") return question.a;
  if (question.type === "order") return staged.order;
  return staged.right;
}

/** A room with seated, connected phones; the first is the host. */
async function room(names, format = "all") {
  const code = await newRoom(format);
  const phones = [];
  for (const name of names) {
    const phone = new Phone(base, name);
    await phone.join(code);
    await phone.connect();
    phones.push(phone);
  }
  await until(async () => phones.every((p) => p.state?.players.length === names.length && p.state.players.every((x) => x.online)), "everyone to see everyone");
  return { code, phones };
}

/** A query against the local copy of the database, through Wrangler (local mode only). */
function d1(sql) {
  const result = spawnSync(process.execPath, [WRANGLER, "d1", "execute", "DB", "--local", "--persist-to", state, "--json", "--command", sql], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
  });
  if (result.status !== 0) throw new Error(`d1 query failed: ${result.stderr}`);
  return JSON.parse(result.stdout)[0].results;
}

// ======================================================================
// Pages and API, locally and live
// ======================================================================

check(
  "pages: the game is served by Cloudflare, and a link without a language goes to one",
  async () => {
    const page = await fetch(`${base}/en`);
    equal(page.status, 200, "/en");
    assert((await page.text()).includes('lang="en"'), "/en is in English");
    if (REMOTE) assert(page.headers.get("server") === "cloudflare" && page.headers.get("cf-ray"), "served through Cloudflare");
    const to = async (urlPath, headers) => (await fetch(base + urlPath, { redirect: "manual", headers })).headers.get("location");
    equal(await to("/", { "Accept-Language": "en-US,en;q=0.9" }), "/en", "English browser");
    equal(await to("/", { "Accept-Language": "ar-EG,ar;q=0.9" }), "/ar", "Arabic browser");
    equal(await to("/", { "Accept-Language": "ar", Cookie: "lang=en" }), "/en", "a saved choice wins");
    equal(await to("/room/ABCD?x=1", { "Accept-Language": "en" }), "/en/room/ABCD?x=1", "a shared room link keeps its query");
  },
  { remote: true },
);

check(
  "pages: one room page and one big-screen page answer for every code; other unknown pages are a 404",
  async () => {
    for (const urlPath of ["/ar/room/ABCD", "/en/room/zzzz", "/ar/room/ABCD/screen"]) {
      const res = await fetch(base + urlPath, { redirect: "manual" });
      equal(res.status, 200, urlPath);
      assert((await res.text()).includes(urlPath.startsWith("/ar") ? 'dir="rtl"' : 'dir="ltr"'), `${urlPath} is a page in its language`);
    }
    // What the app fetches when it moves to a room without reloading.
    equal((await fetch(`${base}/ar/room/ABCD.txt`)).status, 200, "the room page's data");
    equal((await fetch(`${base}/ar/room/ABCD/screen.txt`)).status, 200, "the big screen's data");
    equal((await fetch(`${base}/ar/room/ABCD/__next.%24d%24lang.room.%24d%24code.__PAGE__.txt`)).status, 200, "the room page's prefetch file");
    equal((await fetch(`${base}/manifest.webmanifest`)).status, 200, "the app manifest");
    const missing = await fetch(`${base}/en/nope`);
    equal(missing.status, 404, "an unknown page");
    assert((missing.headers.get("content-type") ?? "").includes("text/html"), "the 404 is a page");
  },
  { remote: true },
);

check(
  "api: health, crews, and a JSON 404 for unknown rooms and paths",
  async () => {
    const health = (await http(base, "GET", "/api/health")).json;
    assert(health.ok && health.questions > 2000, `health ${JSON.stringify(health)}`);
    // A made-up crew: the answer is about it alone, and nothing is saved by asking.
    const crews = (await http(base, "GET", "/api/crews?crew=c0ffee0001&types=mc")).json;
    equal(crews.crews.map((c) => c.id), ["c0ffee0001"], "no other crew is listed");
    equal((await http(base, "GET", "/api/crews")).json.crews.length, 1, "nor when none is named");
    assert(crews.stock.total > 0 && crews.stock.fresh <= crews.stock.total, `stock ${JSON.stringify(crews.stock)}`);
    // Codes are never made with I or O, so OOOO never exists.
    equal(await http(base, "GET", "/api/rooms/OOOO").then((r) => [r.status, r.json]), [404, { error: "not-found" }], "an unknown room");
    equal((await http(base, "GET", "/api/nope")).status, 404, "an unknown API path");
    equal((await http(base, "GET", "/api/rooms/TOOLONG")).status, 404, "a malformed code");
    equal((await http(base, "GET", "/api/img/OOOO/nothing")).status, 404, "a photo of an unknown room");
  },
  { remote: true },
);

check(
  "online: two phones in a throwaway room see each other within 2 seconds",
  async () => {
    const code = await newRoom();
    assert(/^[A-HJ-NP-Z]{4}$/.test(code), `odd code ${code}`);
    const host = new Phone(base, "check host");
    const guest = new Phone(base, "check guest");
    await host.join(code);
    await host.connect();
    const started = Date.now();
    const seen = host.nextState((s) => s.players.length === 2, 2000);
    await guest.join(code);
    await seen;
    console.log(`        the second player reached the host in ${Date.now() - started} ms (room ${code})`);
    await guest.connect();
    for (const phone of [guest, host]) phone.send({ type: "leave" });
    await host.close();
    await guest.close();
    if (REMOTE) console.log(`        both players left; room ${code} deletes itself within 10 minutes`);
  },
  { remote: true },
);

check(
  "one phone: a deal of picture questions, each photo served under the deal's own random address",
  async () => {
    const started = Date.now();
    const { status, json } = await http(base, "POST", "/api/deal", { types: ["pic"], n: 2, show: false });
    equal(status, 200, "the deal");
    console.log(`        dealt ${json.questions.length} picture questions in ${Date.now() - started} ms (photos fetched first)`);
    assert(json.questions.length >= 1, "at least one picture question survived");
    for (const q of json.questions) {
      assert(/^\/api\/img\/d-[0-9a-f]{16}\/[\w-]{12}$/.test(q.img), `odd photo address ${q.img}`);
      const res = await fetch(base + q.img);
      equal(res.status, 200, "the photo");
      assert((res.headers.get("content-type") ?? "").startsWith("image/"), "an image");
      await res.arrayBuffer();
    }
  },
  { remote: true },
);

// ======================================================================
// Local only: the runtime, the rooms' rules and timers, D1
// ======================================================================

check("local: the runtime runs on 127.0.0.1 in local mode, and rooms are stored only in this run's folder", async () => {
  const command = workerArgs(PORT, state);
  assert(command.includes("--local") && !command.includes("--remote"), "local mode only");
  equal(command[command.indexOf("--ip") + 1], "127.0.0.1", "bound to this computer");
  await newRoom();
  const files = readdirSync(state, { recursive: true }).filter((f) => statSync(path.join(state, f)).isFile());
  assert(files.length > 0, "the room was stored in the run's own folder");
});

check("local: the answer and the players' secrets never reach a phone before the reveal; photos go by random key", async () => {
  const { code, phones } = await room(["Hamada", "Mokhtar"]);
  const [host, guest] = phones;
  host.send({ type: "settings", ...PLAIN, types: ["pic"] });
  await guest.stateWhen((s) => s.settings.types.length === 1);
  host.send({ type: "start" });
  const asked = await guest.stateWhen((s) => s.phase === "question", 8000);
  equal(asked.sol, null, "no solution during the question");
  assert(/^\/api\/img\/[A-Z]{4}\/[\w-]{12}$/.test(asked.q.img), `odd photo address ${asked.q.img}`);
  const photo = await fetch(base + asked.q.img);
  equal(photo.status, 200, "the photo");
  equal((await fetch(`${base}/api/img/${code}/nothing-here`)).status, 404, "an unknown key");
  const right = await truth(code);
  host.send({ type: "answer", answer: right });
  const answered = await guest.nextState((s) => s.players.some((p) => p.answered));
  assert(answered.players.every((p) => p.answer === null && p.correct === null), "nobody's answer is shown before the reveal");
  guest.send({ type: "answer", answer: (right + 1) % 4 });
  const shown = await guest.stateWhen((s) => s.phase === "reveal");
  equal(shown.sol.right, right, "the solution at the reveal");
  const before = JSON.stringify([...host.events, ...guest.events].filter((e) => e.type === "state" && e.state.phase === "question"));
  assert(!before.includes('"sol":{'), "a solution was sent during the question");
  const everything = JSON.stringify([...host.events, ...guest.events]);
  for (const phone of phones) assert(!everything.includes(phone.seat.token), "a seat's secret was sent to a phone");
  for (const phone of phones) await phone.close();
});

check("local: the buzzer: options only for whoever buzzed, a wrong answer costs 50 and opens the question to the others", async () => {
  const { code, phones } = await room(["Hamada", "Mokhtar", "Salma"], "buzz");
  const [host, a, b] = phones;
  host.send({ type: "settings", ...PLAIN, types: ["mc"] });
  await a.stateWhen((s) => s.settings.types.length === 1);
  host.send({ type: "start" });
  await a.stateWhen((s) => s.phase === "question", 8000);
  equal(a.state.q.options, null, "no options before a buzz");
  const right = await truth(code);
  assert(a.state.reading?.until > a.state.reading?.from, "a buzzer question appears a word at a time");
  a.send({ type: "buzz" });
  await sleep(300);
  equal(a.state.buzz, null, "a buzz before the question has appeared is not taken");
  await afterReading(a);
  a.send({ type: "buzz" });
  const buzzed = await a.stateWhen((s) => s.buzz?.by === a.seat.pid);
  equal(buzzed.q.options.length, 4, "the buzzer sees the options");
  const others = await b.stateWhen((s) => s.buzz?.by === a.seat.pid);
  equal(others.q.options, null, "the others do not");
  a.send({ type: "answer", answer: (right + 1) % 4 });
  const reopened = await b.stateWhen((s) => s.buzz === null && s.q.gone.length === 1);
  assert(reopened.players.find((p) => p.id === a.seat.pid).out, "the wrong buzzer is out");
  b.send({ type: "buzz" });
  await b.stateWhen((s) => s.buzz?.by === b.seat.pid);
  b.send({ type: "answer", answer: right });
  const shown = await host.stateWhen((s) => s.phase === "reveal");
  equal(shown.players.find((p) => p.id === b.seat.pid).score, 100, "the right buzz scores 100");
  equal(shown.players.find((p) => p.id === a.seat.pid).score, 0, "the wrong one cannot drop below zero");
  for (const phone of phones) await phone.close();
});

check("local: the show round comes halfway through, and the players take turns to judge what is said out loud", async () => {
  const { code, phones } = await room(["Hamada", "Mokhtar"]);
  const [host, guest] = phones;
  host.send({ type: "settings", ...PLAIN, questions: 20, show: true, types: ["tf"] });
  await guest.stateWhen((s) => s.settings.questions === 20 && s.settings.show);
  host.send({ type: "start" });
  // Two rounds of true or false, answered at once and skipped through by the host.
  for (let asked = 0; asked < 40; asked++) {
    const s = await host.stateWhen((v) => v.phase === "question" || v.phase === "intro" || v.phase === "reveal" || v.phase === "scores", 8000);
    if (s.phase === "question" && s.q.type === "say") break;
    if (s.phase === "question") {
      const right = await truth(code);
      for (const phone of phones) phone.send({ type: "answer", answer: right });
      await host.nextState((v) => v.phase === "reveal");
    } else {
      host.send({ type: "next" });
      await host.nextState((v) => v.phase !== s.phase || v.qIndex !== s.qIndex);
    }
  }
  const say = await guest.stateWhen((s) => s.phase === "question" && s.q?.type === "say", 8000);
  equal(say.round, 2, "the middle round of four");
  // One of the two judges this prompt; the other buzzes and says it out loud.
  const [judge, speaker] = say.judge === host.seat.pid ? [host, guest] : [guest, host];
  assert(say.judge === host.seat.pid || say.judge === guest.seat.pid, "a player judges the prompt");
  await afterReading(speaker);
  speaker.send({ type: "buzz" });
  await judge.stateWhen((s) => s.buzz?.by === speaker.seat.pid);
  const before = judge.state.players.find((p) => p.id === speaker.seat.pid).score;
  judge.send({ type: "rule", verdict: true });
  const shown = await judge.stateWhen((s) => s.phase === "reveal");
  assert(shown.players.find((p) => p.id === speaker.seat.pid).score > before, "the judge's yes scores");
  for (const phone of phones) await phone.close();
});

check("local: a room in the middle of a question survives the runtime restarting", async () => {
  const { code, phones } = await room(["Hamada", "Mokhtar"]);
  const [host] = phones;
  host.send({ type: "settings", ...PLAIN, types: ["mc"] });
  await host.stateWhen((s) => s.settings.types.length === 1);
  host.send({ type: "start" });
  const asked = await host.stateWhen((s) => s.phase === "question", 8000);
  for (const phone of phones) await phone.close();
  stopWorker(worker);
  await sleep(1000);
  worker = (await startWorker(PORT, state, { extra: LOCAL_VARS })).child;
  equal((await http(base, "GET", `/api/rooms/${code}`)).json.phase, "question", "the room after a restart");
  const back = await phones[1].connect();
  equal(back.type, "state", "the saved seat still works");
  equal(back.state.q.key, asked.q.key, "the same question is on the table");
  const right = await truth(code);
  await phones[0].connect();
  for (const phone of phones) phone.send({ type: "answer", answer: right });
  await phones[0].stateWhen((s) => s.phase === "reveal");
  for (const phone of phones) await phone.close();
});

check("local: a phone that goes quiet without closing is closed and shown offline", async () => {
  const { code, phones } = await room(["Hamada", "Quiet"]);
  const [host, quiet] = phones;
  await timing(code, { silentMs: 1500, stepMs: 300 });
  const pinging = setInterval(() => host.ping(), 300); // the host's phone keeps pinging; the other says nothing
  try {
    const seen = await host.nextState((s) => s.players.find((p) => p.name === "Quiet")?.online === false, 8000);
    assert(seen.players.find((p) => p.name === "Hamada").online, "the pinging phone stays online");
    await until(async () => quiet.closed, "the quiet phone's socket to be closed");
    equal(quiet.closed.code, 4001, "closed as silent");
    const back = await quiet.connect();
    equal(back.type, "state", "a phone that was only quiet can come back");
  } finally {
    clearInterval(pinging);
  }
  for (const phone of phones) await phone.close();
});

check("local: the room passes on when the host stays gone, and not when the host comes back in time", async () => {
  const gone = await room(["Hamada", "Mokhtar"]);
  await timing(gone.code, { hostGraceMs: 1000 });
  const offline = gone.phones[1].nextState((s) => !s.players.find((p) => p.name === "Hamada").online);
  await gone.phones[0].close();
  equal((await offline).hostId, gone.phones[0].seat.pid, "the host keeps the room during the grace period");
  await gone.phones[1].stateWhen((s) => s.hostId === gone.phones[1].seat.pid, 5000);
  await gone.phones[1].close();

  const back = await room(["Hamada", "Mokhtar"]);
  await timing(back.code, { hostGraceMs: 1500 });
  await back.phones[0].close();
  await back.phones[0].connect();
  await sleep(2500);
  equal(back.phones[1].state.hostId, back.phones[0].seat.pid, "still the host after the grace period");
  for (const phone of back.phones) await phone.close();
});

check("local: a room with nobody connected is deleted with its photos, and one still in use is not", async () => {
  const empty = await room(["Hamada"]);
  const used = await room(["Mokhtar"]);
  empty.phones[0].send({ type: "settings", ...PLAIN, types: ["pic"] });
  await empty.phones[0].stateWhen((s) => s.settings.types.length === 1);
  empty.phones[0].send({ type: "start" });
  const asked = await empty.phones[0].stateWhen((s) => s.phase === "question", 8000);
  await timing(empty.code, { emptyMs: 1000 });
  await timing(used.code, { emptyMs: 1000 });
  await empty.phones[0].close();
  await until(async () => (await http(base, "GET", `/api/rooms/${empty.code}`)).status === 404, "the empty room to be deleted", 8000);
  equal((await http(base, "GET", `/api/rooms/${used.code}`)).status, 200, "the room in use");
  equal((await fetch(`${base}/api/img/${empty.code}/${asked.q.img.split("/").pop()}`)).status, 404, "the deleted room's photo");
  const late = await new Phone(base, "late").connect(empty.code, empty.phones[0].seat);
  equal(late, { type: "refused", reason: "not-found" }, "the deleted room turns a saved seat away");
  await used.phones[0].close();
});

check("local: a removed player is told, closed, and their seat stops working", async () => {
  const { code, phones } = await room(["Hamada", "Mokhtar"]);
  const [host, guest] = phones;
  const gone = guest.next((e) => e.type === "gone");
  host.send({ type: "kick", target: guest.seat.pid });
  await gone;
  await until(async () => guest.closed, "the removed player's socket to close");
  equal(await guest.connect(), { type: "refused", reason: "forbidden" }, "the old seat");
  equal((await http(base, "POST", `/api/rooms/${code}/action`, { ...guest.seat, type: "react", emoji: "🔥" })).status, 403, "the old seat over HTTP");
  await host.close();
});

check("local: bad messages are ignored; moves work over HTTP without a socket; a big screen cannot play", async () => {
  const { code, phones } = await room(["Hamada", "Mokhtar"]);
  const [host, guest] = phones;
  host.ws.send(JSON.stringify({ type: "rename", name: "x".repeat(13_000) }));
  host.ws.send("{not json");
  host.ws.send(new Uint8Array([1, 2, 3]));
  host.send({ type: "rename", name: "Hamada 2" });
  await host.stateWhen((s) => s.players.some((p) => p.name === "Hamada 2"));
  assert(!host.closed, "the socket stays open");
  equal((await http(base, "POST", `/api/rooms/${code}/action`, { ...guest.seat, type: "rename", name: "Mokhtar 2" })).status, 200, "a move over HTTP");
  await host.stateWhen((s) => s.players.some((p) => p.name === "Mokhtar 2"));
  equal((await http(base, "POST", `/api/rooms/${code}/action`, { ...guest.seat, type: "start" })).status, 403, "only the host starts");
  equal((await http(base, "GET", `/api/rooms/${code}/ws`)).status, 426, "the socket path without an upgrade");
  const seat = (await http(base, "POST", `/api/rooms/${code}/screen`)).json;
  const screen = new Phone(base, "screen");
  const first = await screen.connect(code, seat);
  equal(first.state.role, "screen", "the big screen's view");
  screen.send({ type: "start" });
  await sleep(500);
  equal(host.state.phase, "lobby", "a big screen's move does nothing");
  for (const phone of [...phones, screen]) await phone.close();
});

check("local: a long one-phone game is dealt in parts without repeats, a show-round turn in every five", async () => {
  const dealt = [];
  for (let part = 0; part < 4; part++) {
    const { json } = await http(base, "POST", "/api/deal", { n: 60, from: dealt.length, used: dealt.filter((q) => q.type !== "say").map((q) => q.id) });
    dealt.push(...json.questions);
  }
  equal(dealt.length, 240, "questions dealt");
  const ids = dealt.filter((q) => q.type !== "say").map((q) => q.id);
  equal(new Set(ids).size, ids.length, "no repeats across the parts");
  assert(dealt.every((q, i) => (q.type === "say") === (i % 5 === 4)), "a show-round turn every fifth, and only then");
  assert(!dealt.some((q) => q.type === "num"), "no closest-number question on one phone");
  const pic = dealt.find((q) => q.img);
  equal((await fetch(base + pic.img)).status, 200, "a dealt photo");
  equal((await http(base, "POST", "/api/deal", { n: 5, used: Array(5000).fill("x".repeat(10)) })).status, 400, "a request too large");
});

check("local: what the game learns is kept in D1: seen questions, answers, reported questions and crews", async () => {
  const made = (await http(base, "POST", "/api/crews", { name: "Check crew" })).json.crew;
  const crewRoom = (await http(base, "POST", "/api/rooms", { format: "all", crew: made.id })).json.code;
  const host = new Phone(base, "Host");
  await host.join(crewRoom);
  await host.connect();
  host.send({ type: "settings", ...PLAIN, types: ["mc"] });
  await host.stateWhen((s) => s.settings.types.length === 1);
  host.send({ type: "start" });
  await host.stateWhen((s) => s.phase === "question", 8000);
  const { question } = await peek(crewRoom);
  // An earlier check may have been dealt this very question, so its answers are counted from here.
  const tallyOf = () => d1(`SELECT n, r FROM stats WHERE question = '${question.id}'`)[0] ?? { n: 0, r: 0 };
  const already = tallyOf();
  host.send({ type: "answer", answer: await truth(crewRoom) });
  await host.stateWhen((s) => s.phase === "reveal");
  host.send({ type: "flag" });
  await until(async () => d1(`SELECT crew FROM crew_flags WHERE question = '${question.id}'`).length === 1, "the reported question in D1");
  equal(d1(`SELECT crew FROM crew_flags WHERE question = '${question.id}'`)[0].crew, made.id, "reported by this crew alone");
  await host.close();
  equal(d1(`SELECT question FROM seen WHERE crew = '${made.id}'`).map((r) => r.question), [question.id], "seen by the crew");
  const tally = tallyOf();
  equal({ n: tally.n - already.n, r: tally.r - already.r }, { n: 1, r: 1 }, "the answer counted");
  assert(d1(`SELECT n FROM picks WHERE question = '${question.id}'`).length >= 1, "the option picked");
  equal((await http(base, "GET", "/api/health")).json.questions, LIBRARY.length, "the question is still in play for everyone else");
  equal((await http(base, "GET", `/api/crews?crew=${made.id}`)).json.total, LIBRARY.length - 1, "and gone for the crew that reported it");

  // A one-phone game's report, and a crew starting over.
  const other = LIBRARY.find((q) => q.type === "tf" && q.id !== question.id);
  equal((await http(base, "POST", "/api/seen", { crew: made.id, ids: [other.id, "made-up"], results: [{ id: other.id, correct: false }] })).json, { ok: true, marked: 1, counted: 1 }, "a one-phone report");
  equal((await http(base, "GET", `/api/crews?crew=${made.id}`)).json.crews.find((c) => c.id === made.id).seen, 2, "the crew's count");
  equal((await http(base, "POST", "/api/crews", { reset: made.id })).json.ok, true, "a reset");
  equal(d1(`SELECT COUNT(*) AS n FROM seen WHERE crew = '${made.id}'`)[0].n, 0, "nothing seen after a reset");
});

check("local: the static files hold no question, answer or photo address", async () => {
  const files = readdirSync(path.join(ROOT, "out"), { recursive: true }).filter((f) => statSync(path.join(ROOT, "out", f)).isFile());
  const text = files.map((f) => readFileSync(path.join(ROOT, "out", f), "utf8")).join("\n");
  equal(LIBRARY.filter((q) => text.includes(`"${q.id}"`)).length, 0, "question ids in the static files");
  assert(!text.includes("upload.wikimedia.org") && !text.includes("thumb.wikimedia.org"), "photo addresses in the static files");
});

// ======================================================================
// run
// ======================================================================

let failed = 0;
const chosen = checks.filter((c) => !REMOTE || c.remote);
try {
  if (REMOTE) {
    base = (process.env.FAWAZEER_BASE_URL || "https://fawazeer.molok.gg").replace(/\/$/, "");
  } else {
    if (!args.includes("--no-build") || !existsSync(path.join(ROOT, "out"))) buildCloudflare();
    state = mkdtempSync(path.join(tmpdir(), "fawazeer-check-"));
    ({ child: worker, base } = await startWorker(PORT, state, { extra: LOCAL_VARS }));
  }
  console.log(`Running ${chosen.length} checks against ${base}\n`);
  for (const c of chosen) {
    try {
      await c.fn();
      console.log(`  PASS  ${c.name}`);
    } catch (err) {
      failed++;
      console.log(`  FAIL  ${c.name}\n        ${String(err.message ?? err).split("\n").join("\n        ")}`);
    }
  }
  console.log(`\n${chosen.length - failed} passed, ${failed} failed`);
} catch (err) {
  failed++;
  console.error(err);
} finally {
  if (worker) stopWorker(worker);
  if (state) {
    // Windows lets go of the runtime's database files a moment after it stops.
    for (let i = 0; i < 20 && existsSync(state); i++) {
      try {
        rmSync(state, { recursive: true, force: true });
      } catch {
        await sleep(500);
      }
    }
  }
}
process.exit(failed ? 1 : 0);
