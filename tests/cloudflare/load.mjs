// Load replay: one busy day of ملوك الفوازير, played on the local Cloudflare
// runtime on a compressed clock, then compared with the Workers Free plan's
// daily limits. The limits are shared by every game on the account, so it adds
// ملوك السوق's and ملوك التريند's figures and prints them together.
//
//   npm run check:load                 build, then replay
//   npm run check:load -- --no-build   reuse the last build
//
// Local only: the test hooks (--var FAWAZEER_TEST_HOOKS:1) exist nowhere else,
// and photos are drawn placeholders. Run it after any change to the Worker or
// the rooms. Durable Object duration cannot be measured locally: it is worked
// out from the game's real timings (see durationEstimate).

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { buildCloudflare, startWorker, stopWorker } from "../../scripts/cloudflare.mjs";
import { http, Phone, sent } from "./phone.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const args = process.argv.slice(2);
const PORT = 3213;
const LIBRARY = new Map(JSON.parse(readFileSync(path.join(ROOT, "src", "data", "library.json"), "utf8")).questions.map((q) => [q.id, q]));

/**
 * Workers Free plan daily limits, read 2026-12-02/03 from developers.cloudflare.com
 * (workers/platform/limits, durable-objects/platform/pricing, d1/platform/pricing).
 * Incoming WebSocket messages count 20 to one Durable Object request; outgoing
 * messages and keep-alive pings answered by the runtime are free; alarms count as
 * requests. D1 has its own rows-read and rows-written limits.
 */
const LIMITS = { workerRequests: 100_000, objectRequests: 100_000, rowsRead: 5_000_000, rowsWritten: 100_000, durationGbS: 13_000, d1RowsRead: 5_000_000, d1RowsWritten: 100_000, logEvents: 200_000 };

/**
 * The other games on the account (gg-arcade/deploy/cloudflare.md, "Shared
 * free-plan budget"): ملوك السوق's real use (owner's dashboard, Dec 2) and
 * ملوك التريند's load replay. Neither uses D1. ملوك التريند's duration was not measured.
 */
const OTHERS = { workerRequests: 4_760, objectRequests: 6_959, rowsRead: 7_400, rowsWritten: 7_280, durationGbS: 11, d1RowsRead: 0, d1RowsWritten: 0 };

/**
 * The day, a planning assumption for a busy party night, as for ملوك التريند:
 * 20 online rooms of 6 phones (14 where everyone answers, 6 on the buzzer),
 * each playing 2 games of 20 questions with the default twists (category pick,
 * secret bet, show round, bluff round); 3 reactions a round; every phone opens the site and
 * the room link once and one phone refreshes once a game; 60 games on one phone
 * of 20 questions each. Phones ping every 30 s.
 */
const DAY = { rooms: 20, buzzerRooms: 6, phones: 6, games: 2, questions: 20, reactionsPerRound: 3, refreshesPerGame: 1, onePhoneGames: 60, onePhoneQuestions: 20 };
/** Real game timings for the duration estimate: seconds a question takes to answer on average, and the waits the host does not skip. */
const REAL = { lieS: 25, voteS: 15, bluffRevealS: 12, answerS: 12, pickS: 6, wagerS: 8, introS: 3.5, revealS: 7, scoresS: 7, onePhoneTurnS: 25 };
/** A Durable Object stays in memory, and is billed, until 10 s after its last event; it is billed for 128 MB. */
const IDLE_TAIL_S = 10;
const GB = 128 / 1024;
/** Minutes a room spends with phones connected but no clock running (lobby, between games), when only the presence check wakes it, about once a minute. */
const QUIET_MINUTES_PER_ROOM = 6;
const MAX_DELAY_MS = 2000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** How long until a buzzer question has appeared in full and the buzzer opens. */
const readingLeft = (s) => (s.reading ? Math.max(0, s.reading.until - s.now) + 50 : 0);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
let base;
const delays = [];

/** An answer to the question as a phone sees it: right about half the time. */
function answerFor(q) {
  const full = LIBRARY.get(q.id);
  const right = Math.random() < 0.55;
  if (q.type === "tf") return right ? full.a : !full.a;
  if (q.type === "num") return right ? full.a : Math.round(full.a * 1.3);
  if (q.type === "order") {
    const seats = full.items.map((item) => q.items.findIndex((shown) => shown.en === item.en));
    return right ? seats : [...seats].reverse();
  }
  const open = q.options.map((_, i) => i).filter((i) => !q.gone.includes(i));
  const at = q.options.findIndex((o) => o.en === full.a.en);
  const misses = open.filter((i) => i !== at);
  return right || !misses.length ? at : pick(misses);
}

/** A phone that plays whatever the room asks, at once: picks topics, bets, answers, buzzes, and judges a show-round prompt when it is its turn. */
function autoplay(phone) {
  const acted = new Set();
  const once = (key, fn) => {
    if (acted.has(key)) return;
    acted.add(key);
    fn();
  };
  phone.onState = (s) => {
    const q = s.q;
    const me = s.players.find((p) => p.id === s.you);
    if (s.phase === "pick" && s.pick?.by === s.you) once(`pick:${s.pick.until}`, () => phone.send({ type: "pick", cat: pick(s.pick.choices) }));
    else if (s.phase === "wager" && s.yours.bet === null) once(`wager:${s.deadline}`, () => phone.send({ type: "bet", amount: Math.random() < 0.5 ? s.yours.maxBet : 0 }));
    else if (s.phase === "write" && s.yours.lie === null) once(`lie:${q.key}`, () => phone.send({ type: "lie", text: `كدبة ${phone.name.replace(/\D/g, "")}` }));
    else if (s.phase === "question" && q) {
      if (q.type === "bluff") {
        if (s.yours.answer === null) once(`vote:${q.key}`, () => phone.send({ type: "answer", answer: pick(q.options.map((_, i) => i).filter((i) => i !== s.yours.own)) }));
      } else if (q.type === "say") {
        if (s.judge === s.you && s.buzz) once(`rule:${q.key}:${s.buzz.by}`, () => phone.send({ type: "rule", verdict: Math.random() < 0.7 }));
        else if (s.judge !== s.you && !s.buzz && !me?.out) once(`buzz:${q.key}:${q.gone.length}:${s.players.filter((p) => p.out).length}`, () => setTimeout(() => phone.send({ type: "buzz" }), readingLeft(s)));
      } else if (q.mode === "buzz") {
        if (s.buzz?.by === s.you && q.options) once(`answer:${q.key}:${q.gone.length}`, () => phone.send({ type: "answer", answer: answerFor(q) }));
        else if (!s.buzz && !me?.out) once(`buzz:${q.key}:${q.gone.length}`, () => setTimeout(() => phone.send({ type: "buzz" }), readingLeft(s) + Math.random() * 30));
      } else if (q.type === "who" && !s.yours.locked) once(`lock:${q.key}`, () => phone.send({ type: "lock" }));
      else if (s.yours.answer === null && (q.type !== "who" || q.options)) {
        once(`answer:${q.key}`, () => {
          const sentAt = performance.now();
          phone.send({ type: "answer", answer: answerFor(q) });
          phone.answeredAt = { key: q.key, sentAt };
        });
      }
    }
  };
}

/** Wraps a phone so every new room state reaches its autoplay, and times how fast its answers reach the host. */
function watch(phone, host) {
  const original = phone.events.push.bind(phone.events);
  phone.events.push = (event) => {
    const n = original(event);
    if (event.type === "state") {
      phone.onState?.(event.state);
      if (phone === host) {
        for (const other of host.others ?? []) {
          const a = other.answeredAt;
          if (a && event.state.q?.key === a.key && event.state.players.find((p) => p.id === other.seat.pid)?.answered) {
            delays.push(performance.now() - a.sentAt);
            other.answeredAt = null;
          }
        }
      }
    }
    return n;
  };
}

/** One room's evening: create, join, two games, reactions, refreshes. */
async function playRoom(n) {
  const format = n < DAY.buzzerRooms ? "buzz" : "all";
  const phones = Array.from({ length: DAY.phones }, (_, i) => new Phone(base, `R${n} P${i}`));
  const [host] = phones;
  host.others = phones.slice(1);
  for (let i = 0; i < phones.length; i++) await http(base, "GET", "/"); // everyone opens the site
  const code = (await http(base, "POST", "/api/rooms", { format })).json.code;
  await http(base, "POST", `/api/test/rooms/${code}/timing?pauseMs=40`);
  for (const phone of phones) {
    await http(base, "GET", `/en/room/${code}`); // the room link (the page is served by the Worker)
    await http(base, "GET", `/api/rooms/${code}`); // "is there a seat?"
    await phone.join(code);
    watch(phone, host);
    autoplay(phone);
    await phone.connect();
  }
  await host.stateWhen((s) => s.players.length === DAY.phones);
  host.send({ type: "settings", questions: DAY.questions });
  await phones[1].stateWhen((s) => s.settings.questions === DAY.questions);

  for (let game = 0; game < DAY.games; game++) {
    // Reactions once a round, and one phone refreshing in the second round, seen from the host's phone.
    let lastRound = -1;
    const play = host.onState;
    host.onState = (s) => {
      play(s);
      if (s.phase !== "question" || s.round === lastRound) return;
      lastRound = s.round;
      for (let r = 0; r < DAY.reactionsPerRound; r++) phones[(s.round + r) % phones.length].send({ type: "react", emoji: "🔥" });
      if (s.round === 1) {
        for (let i = 0; i < DAY.refreshesPerGame; i++) {
          const phone = phones[(game + i + 1) % phones.length];
          void phone
            .close()
            .then(() => http(base, "GET", `/en/room/${code}`))
            .then(() => phone.connect());
        }
      }
    };
    host.send({ type: "start" });
    await host.stateWhen((s) => s.phase === "done", 180_000).catch(() => {
      throw new Error(`room ${code} did not finish game ${game + 1}: ${host.state?.phase}`);
    });
    host.onState = play;
    if (game + 1 < DAY.games) {
      host.send({ type: "lobby" });
      await host.stateWhen((s) => s.phase === "lobby");
    }
    phones.forEach((p) => p.ping()); // the 30-second keep-alives of a game
  }
  // Read while the room is still awake: its counters live in memory and go when it sleeps.
  const meter = (await http(base, "GET", `/api/test/rooms/${code}/metrics`)).json;
  for (const phone of phones) phone.send({ type: "leave" });
  for (const phone of phones) await phone.close();
  return meter;
}

/** One game on one phone: the deal (with its photos), the photos as the turns show them, and a report after each turn. */
async function playOnePhone() {
  const { json } = await http(base, "POST", "/api/deal", { n: DAY.onePhoneQuestions });
  let photos = 0;
  for (const q of json.questions) {
    if (q.img) {
      photos++;
      await http(base, "GET", q.img);
    }
    if (q.type !== "say") await http(base, "POST", "/api/seen", { crew: "c0ffee0001", ids: [q.id], results: [{ id: q.id, correct: Math.random() < 0.5 }] });
  }
  return { photos, questions: json.questions.length };
}

/**
 * Durable Object duration for the day, worked out from the real game clock: a
 * room is busy from the start of a game to its end (something happens at least
 * every 10 s, so it never sleeps), plus the 10 s it stays in memory after; in a
 * lobby it sleeps and only the presence check wakes it, about once a minute. A
 * one-phone deal's object wakes to fetch its photos and for each photo shown.
 */
function durationEstimate(onePhone) {
  const rounds = DAY.questions / 5;
  // One round is a bluff round: three questions, each written, voted on and read out.
  const bluffS = 3 * (REAL.lieS + REAL.voteS + REAL.bluffRevealS);
  const gameS = rounds * REAL.introS + (DAY.questions - 5) * (REAL.answerS + REAL.revealS) + bluffS + (rounds - 1) * (REAL.scoresS + REAL.pickS) + REAL.wagerS + IDLE_TAIL_S;
  const rooms = DAY.rooms * (DAY.games * gameS + QUIET_MINUTES_PER_ROOM * IDLE_TAIL_S);
  const deals = onePhone.games * IDLE_TAIL_S + onePhone.photos * IDLE_TAIL_S;
  return { gameS, gbS: Math.ceil((rooms + deals) * GB), roomsGbS: Math.ceil(rooms * GB), dealsGbS: Math.ceil(deals * GB) };
}

const pct = (n, limit) => `${((100 * n) / limit).toFixed(1)}%`;
const col = (text, width) => String(text).padEnd(width);

async function main() {
  if (!args.includes("--no-build") || !existsSync(path.join(ROOT, "out"))) buildCloudflare();
  const state = mkdtempSync(path.join(tmpdir(), "fawazeer-load-"));
  const { child, base: url } = await startWorker(PORT, state, { extra: ["--var", "FAWAZEER_TEST_HOOKS:1", "--var", "MOLOK_FAKE_IMAGES:1"] });
  base = url;
  let ok = true;
  try {
    const before = (await http(base, "GET", "/api/test/metrics")).json;
    const started = performance.now();
    const meters = await Promise.all(Array.from({ length: DAY.rooms }, (_, i) => playRoom(i)));
    const onePhone = { games: 0, photos: 0, questions: 0 };
    for (let i = 0; i < DAY.onePhoneGames; i++) {
      const game = await playOnePhone();
      onePhone.games++;
      onePhone.photos += game.photos;
      onePhone.questions += game.questions;
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    await sleep(500);
    const after = (await http(base, "GET", "/api/test/metrics")).json;
    const workerRequests = after.workerRequests - before.workerRequests;
    const d1Read = after.d1.rowsRead - before.d1.rowsRead;
    const d1Written = after.d1.rowsWritten - before.d1.rowsWritten;
    const total = meters.reduce((sum, m) => Object.fromEntries(Object.keys(sum).map((k) => [k, sum[k] + m[k]])), { requests: 0, messages: 0, alarms: 0, rowsRead: 0, rowsWritten: 0 });

    // The presence check while phones sit in a lobby: about one wake-up a minute, one alarm row each.
    const quietWakes = DAY.rooms * QUIET_MINUTES_PER_ROOM;
    // One-phone deals: one call to hold the photos, one per photo shown (Cloudflare's cache is
    // not counted on, as it may not work on workers.dev), two rows per photo (it and the deal's
    // record), the record and the alarm, and one row read per photo served.
    const dealRequests = onePhone.games + onePhone.photos;
    const dealRowsWritten = onePhone.games * 2 + onePhone.photos * 2;
    const objectRequests = total.requests + Math.ceil(total.messages / 20) + quietWakes + dealRequests;
    const rowsWritten = total.rowsWritten + quietWakes + dealRowsWritten;
    // Locally a room stays in memory; deployed, a room that slept reads its one row again when it wakes.
    const rowsRead = total.requests + total.messages + quietWakes + onePhone.photos * 2;
    const duration = durationEstimate(onePhone);
    // Workers Logs keep one event per Worker run and per Durable Object run (every message is a run).
    const logEvents = workerRequests + total.requests + total.messages + quietWakes + dealRequests;

    const sorted = delays.slice().sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    console.log(`\nReplayed ${DAY.rooms} rooms (${DAY.buzzerRooms} on the buzzer) x ${DAY.phones} phones x ${DAY.games} games of ${DAY.questions} questions, plus ${onePhone.games} one-phone games (${onePhone.questions} questions, ${onePhone.photos} photos), in ${seconds} s.`);
    console.log(`Phones sent ${sent.http} HTTP requests, opened ${sent.sockets} sockets, sent ${sent.messages} messages and ${sent.pings} pings (${sent.pongs} answered by the runtime).`);
    console.log(`Measured in rooms: ${total.requests} calls (${total.alarms} of them alarms), ${total.messages} messages, ${total.rowsWritten} rows written. D1: ${after.d1.queries - before.d1.queries} queries, ${d1Read} rows read, ${d1Written} rows written (D1's own figures).`);
    console.log(`Duration, from the real game clock: a ${DAY.questions}-question game keeps its room busy about ${Math.round(duration.gameS / 60)} minutes; rooms ${duration.roomsGbS} GB-s, one-phone deals ${duration.dealsGbS} GB-s.`);
    console.log(`Answer delay to the host: p95 ${p95.toFixed(1)} ms, max ${(sorted.at(-1) ?? 0).toFixed(1)} ms over ${sorted.length} answers (localhost; phone networks add to this).`);

    const rows = [
      ["Worker requests", workerRequests, OTHERS.workerRequests, LIMITS.workerRequests],
      ["Durable Object requests", objectRequests, OTHERS.objectRequests, LIMITS.objectRequests],
      ["DO rows written", rowsWritten, OTHERS.rowsWritten, LIMITS.rowsWritten],
      ["DO rows read (worst case)", rowsRead, OTHERS.rowsRead, LIMITS.rowsRead],
      ["DO duration GB-s (estimate)", duration.gbS, OTHERS.durationGbS, LIMITS.durationGbS],
      ["D1 rows written", d1Written, OTHERS.d1RowsWritten, LIMITS.d1RowsWritten],
      ["D1 rows read", d1Read, OTHERS.d1RowsRead, LIMITS.d1RowsRead],
      ["Workers Logs events", logEvents, null, LIMITS.logEvents],
    ];
    console.log(`\n  ${col("Free plan, per day", 30)}${col("this game", 18)}${col("other two games", 18)}${col("together", 18)}limit`);
    for (const [name, mine, others, limit] of rows) {
      const both = mine + (others ?? 0);
      console.log(`  ${col(name, 30)}${col(`${mine} (${pct(mine, limit)})`, 18)}${col(others === null ? "not known" : others, 18)}${col(`${both} (${pct(both, limit)})`, 18)}${limit}`);
    }
    console.log("\n  DO requests = calls + messages / 20 + presence wake-ups + one-phone photo holders. DO rows count one per key read or written.");
    console.log("  Static files (pages, scripts, fonts, styles) are free and never run the Worker; room pages, photos and links without /ar or /en do.");

    const checks = [
      [workerRequests + OTHERS.workerRequests <= LIMITS.workerRequests * 0.5, "all three games together stay under half the daily Worker requests"],
      [objectRequests + OTHERS.objectRequests <= LIMITS.objectRequests * 0.5, "all three games together stay under half the daily Durable Object requests"],
      [rowsWritten + OTHERS.rowsWritten <= LIMITS.rowsWritten * 0.5, "all three games together stay under half the daily Durable Object rows written"],
      [rowsRead + OTHERS.rowsRead <= LIMITS.rowsRead * 0.5, "all three games together stay under half the daily Durable Object rows read"],
      [duration.gbS + OTHERS.durationGbS <= LIMITS.durationGbS * 0.5, "the estimated duration stays under half the daily GB-s"],
      [d1Written <= LIMITS.d1RowsWritten * 0.5 && d1Read <= LIMITS.d1RowsRead * 0.5, "D1 stays under half its daily rows read and written"],
      [logEvents <= LIMITS.logEvents * 0.5, "this game's log events stay under half the daily Workers Logs limit"],
      [p95 <= MAX_DELAY_MS, "answers reach the host within 2 seconds at the 95th percentile"],
      [sent.pongs >= sent.pings - DAY.rooms * DAY.phones, "pings are answered by the runtime"],
    ];
    console.log("");
    for (const [passed, name] of checks) {
      console.log(`  ${passed ? "PASS" : "FAIL"}  ${name}`);
      if (!passed) ok = false;
    }
  } finally {
    stopWorker(child);
    for (let i = 0; i < 20 && existsSync(state); i++) {
      try {
        rmSync(state, { recursive: true, force: true });
      } catch {
        await sleep(500);
      }
    }
  }
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
