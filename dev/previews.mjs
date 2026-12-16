// Screenshots of every screen, to compare the look before and after a change.
//
//   npm run build
//   node dev/previews.mjs previews/before     (or previews/after, or any folder)
//   THEME=molok node dev/previews.mjs previews/after-molok    (the Molok look; Classic by default)
//
// Each screen is taken twice: on a phone (390 × 844) in Arabic, and on a laptop
// (1280 wide) in English, as <folder>/<nn>-<screen>-ar.jpg and -en.jpg. It
// plays real games with bots against the built game on a spare port, with a
// throwaway data folder and drawn placeholder photos, so it never touches a
// game that is running. previews/ is kept out of Git.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEXT = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const OUT = path.resolve(ROOT, process.argv[2] ?? "previews/now");
const ONLY = process.argv[3] ?? ""; // run only the screens whose name contains this
const THEME = process.env.THEME === "molok" ? "molok" : "classic"; // the look to take, as a player would choose it
const PORT = 3320;
const BASE = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

// The two ways each screen is seen, and the few labels the script presses.
const PASSES = [
  { lang: "ar", locale: "ar-EG", viewport: { width: 390, height: 844 }, names: ["حمادة", "مختار", "سلمى", "كريم"], text: { start: "يلا نبدأ", ready: "جاهز", nextTurn: "اللي بعده", player: "لاعب", judge: "مين الحكم؟" } },
  { lang: "en", locale: "en-US", viewport: { width: 1280, height: 800 }, names: ["Hamada", "Mokhtar", "Salma", "Karim"], text: { start: "Start the game", ready: "Ready", nextTurn: "Next player", player: "Player", judge: "Who is the judge?" } },
];

const server = spawn(process.execPath, [NEXT, "start", "-p", String(PORT)], {
  cwd: ROOT,
  stdio: "ignore",
  env: { ...process.env, MOLOK_DATA_DIR: mkdtempSync(path.join(tmpdir(), "molok-previews-")), MOLOK_FAKE_IMAGES: "1" },
});

async function until(fn, what, timeout = 30000) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

const post = async (urlPath, body = {}) =>
  (await fetch(BASE + urlPath, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();

let browser;
let count = 0;
try {
  await until(async () => (await fetch(`${BASE}/api/health`)).ok, "the game to start");
  for (const channel of ["msedge", "chrome"]) {
    try {
      browser = await chromium.launch({ channel });
      break;
    } catch {
      // try the next one
    }
  }
  if (!browser) throw new Error("No Edge or Chrome found.");

  for (const pass of PASSES) {
    const { lang, text } = pass;
    const contexts = [];
    const open = async (urlPath) => {
      const context = await browser.newContext({ viewport: pass.viewport, locale: pass.locale, deviceScaleFactor: 1 });
      if (THEME === "molok") await context.addInitScript(() => localStorage.setItem("molok-fawazeer:theme", "molok"));
      contexts.push(context);
      const page = await context.newPage();
      await page.goto(BASE + urlPath, { waitUntil: "networkidle" });
      return page;
    };
    const n = { value: 0 };
    const shot = async (page, name, { full = false } = {}) => {
      n.value++;
      if (ONLY && !name.includes(ONLY)) return;
      await sleep(600);
      const file = `${String(n.value).padStart(2, "0")}-${name}-${lang}.jpg`;
      await page.screenshot({ path: path.join(OUT, file), type: "jpeg", quality: 85, fullPage: full });
      count++;
      console.log(`  ${file}`);
    };

    // A room with bots in it, through the API; `seat` is a page's own seat once it has joined.
    const act = (code, seat, type, extra = {}) => post(`/api/rooms/${code}/action`, { pid: seat.pid, token: seat.token, type, ...extra });
    const bot = async (code, name) => {
      const seat = await post(`/api/rooms/${code}/join`, { name });
      const feed = await fetch(`${BASE}/api/rooms/${code}/events?pid=${seat.pid}&token=${seat.token}`); // present while its feed is open
      return { ...seat, feed };
    };
    const seatIn = async (page, code, name) => {
      await page.locator("form input").fill(name);
      await page.locator("form button[type=submit]").click();
      await page.locator("[data-format]").waitFor();
      return JSON.parse(await page.evaluate((c) => localStorage.getItem(`molok-fawazeer:room:${c}`), code));
    };
    const newRoom = async (format, settings) => {
      const { code } = await post("/api/rooms", { format });
      const host = await open(`/${lang}/room/${code}`);
      const seat = await seatIn(host, code, pass.names[0]);
      await act(code, seat, "settings", { speed: true, joker: true, fifty: true, time: true, peek: true, pick: false, wager: false, show: false, questions: 10, seconds: 30, ...settings });
      return { code, host, seat };
    };
    const question = (page) => page.locator(".qcard").waitFor({ timeout: 20000 });

    console.log(`${lang}, ${pass.viewport.width} wide:`);

    // ---- home and the one-phone game ----
    await shot(await open(`/${lang}`), "home");

    const party = await open(`/${lang}/party`);
    await shot(party, "party-setup", { full: true });
    for (const [i, name] of pass.names.slice(1, 3).entries()) await party.getByRole("textbox", { name: `${text.player} ${i + 1}`, exact: true }).fill(name);
    await party.locator('[data-type="mc"]').click();
    await party.getByRole("button", { name: text.start, exact: true }).click();
    await party.getByRole("button", { name: text.ready, exact: true }).waitFor();
    await shot(party, "party-handover");
    await party.getByRole("button", { name: text.ready, exact: true }).click();
    await question(party);
    await shot(party, "party-question");
    await party.locator("footer .dock .opt").first().click();
    await party.locator(".stamp").waitFor();
    await shot(party, "party-reveal");

    const judged = await open(`/${lang}/party`);
    await judged.locator('[data-party-mode="judge"]').click();
    await judged.getByLabel(text.judge).fill(pass.names[0]);
    await shot(judged, "party-judge-setup");
    for (const [i, name] of pass.names.slice(1, 4).entries()) {
      if (i === 2) await judged.locator("main button.btn-ghost, main button.btn").filter({ hasText: lang === "ar" ? "ضيف لاعب" : "Add a player" }).first().click();
      await judged.getByRole("textbox", { name: `${text.player} ${i + 1}`, exact: true }).fill(name);
    }
    await judged.getByRole("button", { name: text.start, exact: true }).click();
    await question(judged);
    await shot(judged, "party-judge-question");
    await judged.locator("[data-winner]").first().click();
    await shot(judged, "party-judge-picked");

    // ---- an online room: joining, the lobby, a question, the help tools, the reveal ----
    const room = await newRoom("all", { types: ["mc"] });
    const join = await open(`/${lang}/room/${room.code}`);
    await join.locator("form input").waitFor();
    await shot(join, "join");
    const guestSeat = await seatIn(join, room.code, pass.names[1]);
    const bots = [await bot(room.code, pass.names[2])];
    await sleep(500);
    await shot(room.host, "lobby-host", { full: true });
    await shot(join, "lobby-guest", { full: true });
    await act(room.code, room.seat, "start");
    await room.host.locator(".interlude").waitFor();
    await shot(room.host, "round-intro");
    await question(room.host);
    await shot(room.host, "question");
    await act(room.code, bots[0], "answer", { answer: 0 });
    await room.host.locator('[data-help="peek"]').click();
    await room.host.locator('[data-help="fifty"]').click();
    await room.host.locator(".peek-count").first().waitFor();
    await shot(room.host, "help-tools-used");
    await room.host.locator("footer .dock .opt:not([disabled])").first().click();
    await shot(room.host, "answered-waiting");
    await act(room.code, guestSeat, "answer", { answer: 1 });
    await room.host.locator(".stamp").waitFor();
    await shot(room.host, "reveal");
    await shot(join, "reveal-other-player");
    await room.host.locator("header button", { hasText: room.code }).click();
    await room.host.getByRole("dialog").waitFor();
    await shot(room.host, "room-menu");
    await room.host.keyboard.press("Escape").catch(() => {});
    await room.host.getByRole("dialog").locator("button").last().click();
    // The rest of the round, to the standings between rounds.
    await until(async () => {
      const seats = [room.seat, guestSeat, bots[0]];
      for (const [i, seat] of seats.entries()) await act(room.code, seat, "answer", { answer: i % 4 });
      await act(room.code, room.seat, "next");
      return (await room.host.locator(".interlude").count()) && !(await room.host.locator(".qcard").count());
    }, "the standings after the first round", 60000);
    await sleep(300);
    await shot(room.host, "round-standings");
    await act(room.code, room.seat, "stop");
    await room.host.locator(".confetti").waitFor();
    await shot(room.host, "final-standings");
    await shot(join, "final-standings-other-player");

    // ---- the big screen ----
    const tv = await newRoom("all", { types: ["mc"] });
    await bot(tv.code, pass.names[1]);
    const screen = await open(`/${lang}/room/${tv.code}/screen`);
    await sleep(500);
    await shot(screen, "big-screen-lobby");
    await act(tv.code, tv.seat, "start");
    await question(screen);
    await shot(screen, "big-screen-question");

    // ---- other ways of asking ----
    for (const type of ["pic", "order", "num", "who", "tf", "emoji"]) {
      const r = await newRoom("all", { types: [type] });
      await bot(r.code, pass.names[1]);
      await act(r.code, r.seat, "start");
      await question(r.host);
      if (type === "pic") await sleep(4000); // part way through the photo's reveal
      if (type === "num") for (const d of ["1", "9", "7"]) await r.host.locator(".keypad .key", { hasText: new RegExp(`^${d}$`) }).click();
      await shot(r.host, `question-${type}`);
    }

    // ---- the buzzer ----
    const buzz = await newRoom("buzz", { types: ["mc"] });
    const buzzBot = await bot(buzz.code, pass.names[1]);
    await act(buzz.code, buzz.seat, "start");
    await question(buzz.host);
    await sleep(300);
    await shot(buzz.host, "buzzer-reading");
    await buzz.host.locator(".buzzer:not([disabled])").waitFor({ timeout: 10000 });
    await shot(buzz.host, "buzzer-open");
    await until(async () => (await act(buzz.code, buzzBot, "buzz"), await buzz.host.locator(".dock .clock").count()), "the bot's buzz");
    await shot(buzz.host, "buzzer-someone-else");

    // ---- the show round, judged on a phone ----
    const show = await newRoom("all", { types: ["mc"], questions: 20, show: true });
    const other = await open(`/${lang}/room/${show.code}`);
    const otherSeat = await seatIn(other, show.code, pass.names[1]);
    await act(show.code, show.seat, "start");
    await until(async () => {
      if (await show.host.locator(".say-big").count()) return true;
      for (const seat of [show.seat, otherSeat]) await act(show.code, seat, "answer", { answer: 0 });
      await act(show.code, show.seat, "next");
      return false;
    }, "the show round", 120000);
    await sleep(500);
    const hostJudges = (await show.host.locator("[data-judge-key], .dock-note").filter({ hasText: lang === "ar" ? "إنت الحكم" : "You're the judge" }).count()) > 0;
    const [judgePage, speakerPage, speakerSeat] = hostJudges ? [show.host, other, otherSeat] : [other, show.host, show.seat];
    await until(async () => (await act(show.code, speakerSeat, "buzz"), await speakerPage.locator(".dock").filter({ hasText: "🎤" }).count()), "a buzz in the show round");
    await shot(judgePage, "show-round-judge");
    await shot(speakerPage, "show-round-speaker");

    for (const context of contexts) await context.close().catch(() => {});
  }
  console.log(`${count} screenshots in ${path.relative(ROOT, OUT)}`);
} finally {
  await browser?.close().catch(() => {});
  server.kill();
}
process.exit(0);
