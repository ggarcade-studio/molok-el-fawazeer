// Takes the screenshots in demo/ by playing a real game in a real browser.
//
//   npm run build
//   node dev/shots.mjs            every screenshot, into demo/
//   node dev/shots.mjs out-dir    somewhere else (handy for checking a change)
//
// It starts the built game on a spare port with a throwaway data folder, so
// it never touches your crews or a game that is running.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEXT = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, "demo"));
const PORT = 3311;
const BASE = `http://localhost:${PORT}`;
const PHONE = { width: 390, height: 844 };
const library = JSON.parse(readFileSync(path.join(ROOT, "src", "data", "library.json"), "utf8")).questions;
const byId = new Map(library.map((q) => [q.id, q]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, [NEXT, "start", "-p", String(PORT)], {
  cwd: ROOT,
  stdio: "ignore",
  env: { ...process.env, MOLOK_DATA_DIR: mkdtempSync(path.join(tmpdir(), "molok-shots-")) },
});

async function until(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error("timed out");
    await sleep(150);
  }
}

async function post(urlPath, body = {}) {
  const res = await fetch(BASE + urlPath, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return res.json();
}

let browser;
try {
  await until(async () => (await fetch(`${BASE}/en`)).ok);
  for (const channel of ["msedge", "chrome"]) {
    try {
      browser = await chromium.launch({ channel });
      break;
    } catch {
      // try the next one
    }
  }
  if (!browser) throw new Error("No Edge or Chrome found.");

  const open = async (urlPath, viewport = PHONE, locale = "ar-EG") => {
    const context = await browser.newContext({ viewport, locale, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.goto(BASE + urlPath, { waitUntil: "networkidle" });
    return page;
  };
  const shot = async (page, name) => {
    await sleep(700);
    await page.screenshot({ path: path.join(OUT, name), type: "jpeg", quality: 82 });
    console.log(`  ${name}`);
  };

  /** Bots that sit in a room and answer through the API. */
  async function bots(code, names) {
    const seats = [];
    for (const name of names) {
      const seat = await post(`/api/rooms/${code}/join`, { name });
      // A bot counts as present only while its live feed is open.
      const feed = await fetch(`${BASE}/api/rooms/${code}/events?pid=${seat.pid}&token=${seat.token}`);
      seats.push({ ...seat, name, feed });
    }
    return seats;
  }
  const act = (code, seat, type, extra = {}) => post(`/api/rooms/${code}/action`, { pid: seat.pid, token: seat.token, type, ...extra });

  /** A room with a browser as the host and three bots, playing only the given types. */
  async function game(format, types, settings = {}, lang = "ar") {
    const { code } = await post("/api/rooms", { format });
    const page = await open(`/${lang}/room/${code}`, PHONE, lang === "ar" ? "ar-EG" : "en-US");
    await page.locator("input").fill(lang === "ar" ? "حمادة" : "Hamada");
    await page.locator("form button[type=submit]").click();
    await page.locator("[data-format]").waitFor();
    const others = await bots(code, lang === "ar" ? ["مختار", "سلمى", "كريم"] : ["Mokhtar", "Salma", "Karim"]);
    const seat = JSON.parse(await page.evaluate((c) => localStorage.getItem(`molok-fawazeer:room:${c}`), code));
    await act(code, seat, "settings", { types, pick: false, wager: false, questions: 10, seconds: 30, ...settings });
    return { code, page, others, seat };
  }
  const start = async (g) => {
    await act(g.code, g.seat, "start");
    await g.page.locator(".qcard").waitFor({ timeout: 15000 });
  };
  /** The right option's position on this page, read from the library by the question's text. */
  const rightIndex = async (page) => {
    const id = await page.evaluate(() => document.querySelector(".qcard")?.getAttribute("data-q"));
    return id;
  };
  void rightIndex;
  void byId;

  console.log(`Screenshots into ${OUT}`);

  // 1. Home, on a phone and on a laptop.
  const home = await open("/ar");
  await shot(home, "1-home.jpg");
  const wide = await open("/en", { width: 1280, height: 800 }, "en-US");
  await shot(wide, "2-home-desktop.jpg");

  // 2. Lobby.
  const lobby = await game("all", []);
  await lobby.page.evaluate(() => window.scrollTo(0, 0));
  await shot(lobby.page, "3-lobby.jpg");
  // A guest's lobby: the host's choices as a summary, and the question language.
  const guest = await open(`/ar/room/${lobby.code}`);
  await guest.locator("input").fill("سلمى");
  await guest.locator("form button[type=submit]").click();
  await guest.locator("[data-summary]").waitFor();
  await guest.locator("[data-summary]").evaluate((el) => el.previousElementSibling?.scrollIntoView({ block: "start" }));
  await shot(guest, "3b-lobby-guest.jpg");

  // 3. A four-choice question, then its reveal.
  const mc = await game("all", ["mc"]);
  await start(mc);
  await shot(mc.page, "4-question.jpg");
  await mc.page.locator(".opt").first().click();
  for (const bot of mc.others) await act(mc.code, bot, "answer", { answer: Math.floor(Math.random() * 4) });
  await mc.page.locator(".answer-band").waitFor();
  await shot(mc.page, "5-reveal.jpg");

  // 4. The other ways of asking.
  for (const [type, file] of [
    ["who", "6-who-am-i.jpg"],
    ["order", "7-order.jpg"],
    ["num", "8-closest-number.jpg"],
    ["fill", "9-proverb.jpg"],
    ["emoji", "10-emoji.jpg"],
    ["pic", "11-picture.jpg"],
  ]) {
    if (!library.some((q) => q.type === type)) continue;
    const g = await game("all", [type]);
    await start(g);
    if (type === "who") await sleep(13000); // let a second clue appear
    if (type === "pic") await sleep(9000); // partway through the zoom
    if (type === "order") {
      await g.page.locator(".order-item").nth(1).click();
      await g.page.locator(".order-item").nth(3).click();
    }
    if (type === "num") for (const d of ["1", "8", "7"]) await g.page.locator(".keypad .key", { hasText: new RegExp(`^${d}$`) }).click();
    await shot(g.page, file);
  }

  // 5. The buzzer.
  const buzz = await game("buzz", ["mc"]);
  await start(buzz);
  await shot(buzz.page, "12-buzzer.jpg");
  await sleep(6200); // the question appears a word at a time before the buzzer opens
  await act(buzz.code, buzz.others[0], "buzz");
  await buzz.page.locator(".dock .clock").waitFor();
  await shot(buzz.page, "13-someone-buzzed.jpg");

  // 5b. A 50:50, and the show round on the phone of the player judging it.
  const fifty = await game("all", ["mc"], { fifty: true });
  await start(fifty);
  await fifty.page.getByRole("button", { name: /50:50|حذف إجابتين/ }).click();
  await fifty.page.locator(".opts .opt-gone").nth(1).waitFor();
  await shot(fifty.page, "17-fifty-fifty.jpg");

  const show = await game("buzz", ["mc"], { questions: 20, show: true });
  await start(show);
  const everyone = [show.seat, ...show.others];
  for (let i = 0; i < 80 && !(await show.page.locator(".say-big").count()); i++) {
    // Each player buzzes in turn and tries a different option, so somebody gets it; then the host moves on.
    await sleep(6200); // once the question has appeared and the buzzer is open
    for (const [n, seat] of everyone.entries()) {
      await act(show.code, seat, "buzz");
      await act(show.code, seat, "answer", { answer: n });
    }
    await act(show.code, show.seat, "next");
    await sleep(200);
  }
  // The players take turns to judge: play on until it is the host's turn.
  for (let i = 0; i < 6 && !(await show.page.getByText("إنت الحكم").count()); i++) {
    await sleep(6200);
    for (const seat of show.others) await act(show.code, seat, "buzz"); // the judge's buzz does not count
    for (const seat of show.others) await act(show.code, seat, "rule", { verdict: true }).catch(() => {}); // only the judge's does
    await act(show.code, show.seat, "next");
    await sleep(600);
  }
  await sleep(6200);
  for (const seat of show.others) await act(show.code, seat, "buzz");
  await show.page.locator(".dock-note", { hasText: "صح ولا غلط" }).waitFor();
  await shot(show.page, "18-show-round-judge.jpg");

  // 6. The big screen, and the final standings.
  const tv = await game("all", ["mc"], {}, "en");
  const screen = await open(`/en/room/${tv.code}/screen`, { width: 1280, height: 720 }, "en-US");
  await shot(screen, "14-big-screen-lobby.jpg");
  await start(tv);
  await screen.locator(".qcard").waitFor();
  await shot(screen, "15-big-screen-question.jpg");
  await act(tv.code, tv.seat, "stop");
  await tv.page.locator(".confetti").waitFor();
  await shot(tv.page, "16-standings.jpg");
} finally {
  await browser?.close().catch(() => {});
  server.kill();
}
process.exit(0);
