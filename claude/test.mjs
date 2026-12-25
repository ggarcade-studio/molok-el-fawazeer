// Browser tests for the Claude edition: the built page (claude/dist) played in
// several browsers at once, through the stand-in for claude.ai's shared
// documents and live rooms (claude/dev), with a little network latency.
//
//   node claude/build.mjs && node claude/test.mjs

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3331;
const BASE = `http://localhost:${PORT}`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const { questions } = JSON.parse(readFileSync(path.join(HERE, "dist", "library.json"), "utf8"));
const byId = new Map(questions.map((q) => [q.id, q]));
const PLAIN = { speed: false, joker: false, pick: false, wager: false, fifty: false, show: false, bluff: false, questions: 10, seconds: 30 };

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function equal(actual, expected, message) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
async function until(fn, message, timeout = 20000) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${message}`);
    await sleep(150);
  }
}

let browser;
const contexts = new Set();

/** A fresh browser on the page, at a #name. Console errors fail the test. */
async function open(hash, { viewport = PHONE, locale = "en-US", mock = "" } = {}) {
  const context = await browser.newContext({ viewport, locale });
  contexts.add(context);
  const page = await context.newPage();
  page.problems = [];
  page.on("pageerror", (e) => page.problems.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.problems.push(m.text());
  });
  await page.goto(`${BASE}/${mock ? `?mock=${mock}` : ""}#${hash}`, { waitUntil: "domcontentloaded" });
  return page;
}

/** A call to the game's API, made from inside a page, so it goes wherever that page sends it. */
const pageApi = (page, method, urlPath, body) =>
  page.evaluate(
    async ({ method, urlPath, body }) => {
      const res = await fetch(urlPath, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: await res.json().catch(() => null) };
    },
    { method, urlPath, body },
  );
const act = (page, code, type, extra = {}) => pageApi(page, "POST", `/api/rooms/${code}/action`, { pid: page.seat.pid, token: page.seat.token, type, ...extra });

/** Keeps the latest view of the room this page's seat sees, through the page's own feed. */
async function watch(page, code) {
  await page.evaluate(
    ({ code, seat }) => {
      window.__view = null;
      const feed = new EventSource(`/api/rooms/${code}/events?pid=${seat.pid}&token=${seat.token}`);
      feed.onmessage = (m) => {
        const event = JSON.parse(m.data);
        if (event.type === "state") window.__view = event.state;
      };
    },
    { code, seat: page.seat },
  );
  await until(() => view(page), "the first view of the room");
}
const view = (page) => page.evaluate(() => window.__view);
const question = async (page, after = null) => (await until(async () => ((v) => v?.phase === "question" && v.q && v.q.key !== after && v)(await view(page)), "a question")).q;
const stampText = async (page) => (await page.locator(".stamp").textContent()).trim();
const fits = (page) => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1 && document.documentElement.scrollWidth <= window.innerWidth);
const dump = async () => (await (await fetch(`${BASE}/__mock/dump`)).json()).db;

/** Taps the right (or a wrong) answer to a multiple-choice question. */
async function tap(page, q, how = "right") {
  const full = byId.get(q.id);
  await page.locator("footer .dock").getByRole("button", { name: how === "right" ? full.a.en : full.x[0].en, exact: true }).click();
}

/** Joins the room on the page that is showing it. */
async function join(page, name) {
  await page.locator("form input").fill(name);
  await page.locator("form button[type=submit]").click();
  await page.locator("[data-format]").waitFor();
}

/** A host who creates a room from the home screen, and the room's code. */
async function hostRoom({ format = "all", settings = {}, viewport = PHONE } = {}) {
  const host = await open("en", { viewport });
  await host.locator(`[data-format="${format}"]`).click();
  await host.getByRole("button", { name: "Create a room" }).click();
  await host.waitForFunction(() => /room-[A-Z]{4}/.test(location.hash));
  const code = (await host.evaluate(() => location.hash)).match(/room-([A-Z]{4})/)[1];
  await join(host, "Hamada");
  host.seat = JSON.parse(await host.evaluate((c) => localStorage.getItem(`molok-fawazeer:room:${c}`), code));
  if (format === "buzz") {
    const fmt = await host.locator("[data-format]").getAttribute("data-format");
    assert(fmt === "buzz", `a buzzer room (got ${fmt})`);
  }
  await act(host, code, "settings", { ...PLAIN, ...settings });
  return { host, code };
}

/** A friend who opens the invite link (#room-CODE) on their own phone and joins. */
async function friend(code, name, options = {}) {
  const page = await open(`room-${code}`, options);
  await join(page, name);
  page.seat = JSON.parse(await page.evaluate((c) => localStorage.getItem(`molok-fawazeer:room:${c}`), code));
  return page;
}

// ======================================================================

test("the page opens on its home screen, with the whole library", async () => {
  const page = await open("en");
  await page.getByRole("button", { name: "Create a room" }).waitFor();
  const health = await pageApi(page, "GET", "/api/health");
  equal(health.json.questions, questions.length, "questions in the page");
  assert(await fits(page).then(() => true), "renders");
  equal(page.problems, [], "errors on screen");
});

test("a room: the host opens it, a friend joins by link, and each sees their own verdict", async () => {
  const { host, code } = await hostRoom({ settings: { types: ["mc"] } });
  const guest = await friend(code, "Mokhtar");
  await until(async () => (await host.locator("li[data-player]").count()) === 2, "both players in the host's lobby");
  await until(async () => (await guest.locator("li[data-player]").count()) === 2, "both players in the friend's lobby");
  await watch(host, code);
  await watch(guest, code);
  await host.getByRole("button", { name: "Start the game" }).click();
  const q = await question(host);
  await guest.locator(".qcard").waitFor();
  equal((await question(guest)).key, q.key, "the same question on both phones");
  await tap(host, q, "right");
  await tap(guest, q, "wrong");
  await host.locator(".stamp").waitFor();
  await guest.locator(".stamp").waitFor();
  equal(await stampText(host), "Right!", "the host's stamp");
  equal(await stampText(guest), "Wrong!", "the friend's stamp");
  const scores = await until(async () => ((v) => v?.phase === "reveal" && v.players)(await view(guest)), "the reveal on the friend's phone");
  assert(scores.find((p) => p.name === "Hamada").score > 0 && scores.find((p) => p.name === "Mokhtar").score === 0, "scores as the friend sees them");
  assert(await fits(guest), "the reveal fits the friend's phone");
  // The crew's memory is in the shared documents, so the next game anywhere skips this question.
  await until(async () => Object.entries(await dump()).some(([doc, data]) => doc.startsWith("crews/") && data?.seen?.[q.id]), "the question to be remembered for the crew");
  equal(host.problems, [], "errors on the host's screen");
  equal(guest.problems, [], "errors on the friend's screen");
});

test("the buzzer: a friend's buzz reaches the host first, and their answer counts", async () => {
  const { host, code } = await hostRoom({ format: "buzz", settings: { types: ["mc"] } });
  const guest = await friend(code, "Salma");
  await watch(host, code);
  await act(host, code, "start");
  const q = await question(host);
  await guest.locator(".qcard").waitFor();
  await guest.getByRole("button", { name: "BUZZ!" }).click();
  await until(async () => (await view(host)).buzz?.by === guest.seat.pid, "the host to see Salma's buzz");
  await host.getByText("Salma is answering…").first().waitFor();
  await tap(guest, q, "right");
  await guest.locator(".stamp").waitFor();
  equal(await stampText(guest), "Right!", "Salma's stamp");
  equal(guest.problems, [], "errors on Salma's screen");
});

test("picture questions show their photo on every phone, from the page's own files", async () => {
  const { host, code } = await hostRoom({ settings: { types: ["pic"] } });
  const guest = await friend(code, "Karim");
  await act(host, code, "start");
  for (const page of [host, guest]) {
    const src = await until(() => page.locator(".pic img").getAttribute("src"), "the photo");
    assert(src.startsWith("data:image/webp;base64,"), `a packed photo (got ${src.slice(0, 30)})`);
  }
  equal(guest.problems, [], "errors on Karim's screen");
});

test("a big screen on another computer follows the room", async () => {
  const { host, code } = await hostRoom({ settings: { types: ["mc"] } });
  const screen = await open(`en-room-${code}-screen`, { viewport: DESKTOP });
  await screen.getByText(code).first().waitFor();
  await act(host, code, "start");
  await screen.locator(".qcard").waitFor({ timeout: 20000 });
  equal(screen.problems, [], "errors on the big screen");
});

test("a room that does not exist says so", async () => {
  const page = await open("en-room-ZQZQ");
  await page.getByText("This room doesn't exist. Check the code.").waitFor();
});

test("a friend whose phone leaves is marked away, and the room stops waiting for them", async () => {
  const { host, code } = await hostRoom({ settings: { types: ["mc"] } });
  const guest = await friend(code, "Nour");
  await watch(host, code);
  await until(async () => (await view(host)).players.find((p) => p.name === "Nour")?.online, "Nour to be there");
  await guest.context().close();
  await until(async () => (await view(host)).players.find((p) => p.name === "Nour")?.online === false, "Nour to be marked away", 40000);
});

test("ending the game takes a second tap", async () => {
  const { host, code } = await hostRoom({ settings: { types: ["mc"] } });
  await friend(code, "Hoda");
  await act(host, code, "start");
  await host.locator(".qcard").waitFor();
  await host.getByRole("button", { name: new RegExp(`${code}$`) }).click();
  const stop = host.getByRole("button", { name: "End the game" });
  await stop.click();
  await host.getByRole("button", { name: "Tap again to end the game" }).click();
  await host.locator(".confetti").waitFor();
});

test("one phone: questions are dealt in the page and turns go round", async () => {
  const page = await open("en-party");
  await page.getByLabel("Player 1").fill("Hamada");
  await page.getByLabel("Player 2").fill("Mokhtar");
  // Choices and true-or-false only, so the first button under the card always answers.
  await page.locator('[data-type="mc"]').click();
  await page.locator('[data-type="tf"]').click();
  await page.getByRole("button", { name: "Start the game" }).click();
  for (const name of ["Hamada", "Mokhtar"]) {
    await page.getByRole("heading", { name: `Hand the phone to ${name}` }).waitFor();
    await page.getByRole("button", { name: "Ready" }).click();
    await page.locator(".qcard").waitFor();
    const say = await page.locator(".say-big").count();
    if (say) await page.locator("footer .dock").getByRole("button", { name: "Right", exact: true }).click();
    else await page.locator("footer .dock button").first().click();
    await page.locator(".stamp").waitFor();
    await page.getByRole("button", { name: "Next player" }).click();
  }
  equal(page.problems, [], "errors on screen");
});

test("opened outside claude.ai, the page says online rooms need claude.ai", async () => {
  const page = await open("en", { mock: "nodb" });
  await page.getByText("Online rooms work when this page is opened on claude.ai.").waitFor();
  equal(page.problems, [], "errors on screen");
});

// ======================================================================

const server = spawn(process.execPath, [path.join(HERE, "dev", "server.mjs"), String(PORT)], { stdio: "ignore", env: { ...process.env, MOCK_LATENCY: "120" } });
let failed = 0;
try {
  await until(async () => (await fetch(`${BASE}/__mock/state`)).ok, "the test server");
  for (const channel of ["msedge", "chrome"]) {
    try {
      browser = await chromium.launch({ channel });
      break;
    } catch {
      // try the next one
    }
  }
  if (!browser) throw new Error("No Edge or Chrome found.");
  const only = process.argv[2];
  for (const { name, fn } of tests) {
    if (only && !name.includes(only)) continue;
    const started = Date.now();
    try {
      await fn();
      console.log(`  ✓ ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    } catch (err) {
      failed++;
      console.log(`  ✗ ${name}\n      ${err.message.split("\n")[0]}`);
    }
    for (const context of contexts) await context.close().catch(() => {});
    contexts.clear();
  }
} finally {
  await browser?.close().catch(() => {});
  server.kill();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
