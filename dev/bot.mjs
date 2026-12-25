// Bot players for testing online rooms without a house full of friends.
//
//   npm run bots -- ABCD            three bots join room ABCD
//   npm run bots -- ABCD 6          six bots
//   npm run bots -- ABCD 3 http://localhost:3000
//
// Each bot joins and plays whatever the room asks: it answers every question
// after a short random wait (right about half the time, since it peeks at the
// library on disk), buzzes in buzzer games, commits to a "who am I?" on a
// random clue, makes an answer up in a bluff round, bets on the last question, picks a topic when it is last, and
// now and then sends a reaction. Stop them with Ctrl+C.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [code = "", countArg = "3", base = "http://localhost:3000"] = process.argv.slice(2);
if (!/^[A-Za-z]{4}$/.test(code)) {
  console.error("Usage: npm run bots -- <ROOM CODE> [how many] [server address]");
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const library = new Map(JSON.parse(readFileSync(path.join(ROOT, "src", "data", "library.json"), "utf8")).questions.map((q) => [q.id, q]));
const NAMES = ["عمر", "ليلى", "مصطفى", "سلمى", "كريم", "نور", "Hassan", "Mariam", "يوسف"];
const REACTIONS = ["😂", "🔥", "😱", "👑", "يا حلاوة!", "حرام عليك!", "عاش!", "يا خسارة!"];
const LIES = { ar: ["الكابتن ماجد", "نابليون", "بطيخ", "جدتي", "المريخ", "عبد الحليم", "سمك مشوي", "1973", "الديناصورات", "طنطا"], en: ["Captain Tsubasa", "Napoleon", "A watermelon", "My grandma", "Mars", "Elvis", "Grilled fish", "1973", "Dinosaurs", "Tanta"] };
const room = `${base}/api/rooms/${code.toUpperCase()}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chance = (p) => Math.random() < p;

async function post(urlPath, body) {
  const res = await fetch(`${room}/${urlPath}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${urlPath}: ${res.status} ${await res.text()}`);
  return res.json();
}

/** An answer to the question as this bot sees it: the right one, or a plausible miss. */
function answerFor(q, right) {
  const full = library.get(q.id);
  if (!full) return q.type === "tf" ? chance(0.5) : q.type === "num" ? 100 : q.type === "order" ? [0, 1, 2, 3] : 0;
  if (q.type === "tf") return right ? full.a : !full.a;
  if (q.type === "num") return right ? full.a : Math.max(0, Math.round(full.a * (0.5 + Math.random())));
  if (q.type === "order") {
    const seats = full.items.map((item) => q.items.findIndex((shown) => shown.en === item.en));
    return right ? seats : [...seats].sort(() => Math.random() - 0.5);
  }
  const open = q.options.map((_, i) => i).filter((i) => !q.gone.includes(i));
  const at = q.options.findIndex((o) => o.en === full.a.en);
  const misses = open.filter((i) => i !== at);
  return right || !misses.length ? at : misses[Math.floor(Math.random() * misses.length)];
}

async function runBot(name) {
  const seat = await post("join", { name });
  console.log(`${name} joined`);
  const act = (type, extra = {}) => post("action", { ...seat, type, ...extra }).catch(() => {});
  const res = await fetch(`${room}/events?pid=${seat.pid}&token=${seat.token}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let done = ""; // the last thing this bot acted on, so it acts once
  const once = (key, fn) => {
    if (done === key) return;
    done = key;
    fn();
  };

  for (;;) {
    const { value, done: closed } = await reader.read();
    if (closed) break;
    buffer += value;
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const line = block.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      const event = JSON.parse(line.slice(6));
      if (event.type === "gone") return console.log(`${name} was removed`);
      if (event.type !== "state") continue;
      const s = event.state;
      const me = s.players.find((p) => p.id === s.you);
      const q = s.q;

      if (s.phase === "pick" && s.pick?.by === s.you) {
        once(`pick:${s.round}`, () => sleep(1500 + Math.random() * 3000).then(() => act("pick", { cat: s.pick.choices[Math.floor(Math.random() * s.pick.choices.length)] })));
      } else if (s.phase === "wager" && s.yours.bet === null) {
        once("wager", () => sleep(1000 + Math.random() * 4000).then(() => act("bet", { amount: chance(0.5) ? s.yours.maxBet : 0 })));
      } else if (s.phase === "write" && s.yours.lie === null) {
        // Another word if the last one was sent back.
        const list = LIES[s.bluff.lang];
        once(`lie:${q.key}:${s.yours.lieNote}`, () => sleep(1500 + Math.random() * 6000).then(() => act("lie", { text: list[Math.floor(Math.random() * list.length)] })));
      } else if (s.phase === "question" && q?.type === "bluff") {
        if (s.yours.answer === null) {
          const open = q.options.map((_, i) => i).filter((i) => i !== s.yours.own);
          once(`vote:${q.key}`, () => sleep(1500 + Math.random() * 5000).then(() => act("answer", { answer: open[Math.floor(Math.random() * open.length)] })));
        }
      } else if (s.phase === "question" && q) {
        const joker = s.yours.jokers > 0 && chance(0.12);
        if (q.mode === "buzz") {
          // Buzz if nobody has; once the choices are ours, answer.
          if (s.buzz?.by === s.you && q.options) once(`answer:${q.key}:${q.gone.length}`, () => sleep(800 + Math.random() * 2500).then(() => act("answer", { answer: answerFor(q, chance(0.6)) })));
          // The buzzer opens once the question has appeared a word at a time.
          else if (!s.buzz && !me?.out) once(`buzz:${q.key}:${q.gone.length}:${q.clues.length}`, () => sleep((s.reading ? Math.max(0, s.reading.until - s.now) : 0) + 500 + Math.random() * 5000).then(() => act("buzz", { joker })));
        } else if (q.type === "who" && !s.yours.locked) {
          // Commit on a random clue: later is likelier.
          if (chance(0.25 + 0.2 * q.clues.length)) once(`lock:${q.key}`, () => sleep(500 + Math.random() * 2000).then(() => act("lock", { joker })));
        } else if (s.yours.answer === null && (q.type !== "who" || q.options)) {
          once(`answer:${q.key}`, () =>
            sleep(900 + Math.random() * 5000).then(async () => {
              await act("answer", { answer: answerFor(q, chance(0.55)), joker });
              if (chance(0.2)) await act("react", { emoji: REACTIONS[Math.floor(Math.random() * REACTIONS.length)] });
            }),
          );
        }
      } else if (s.phase === "done") {
        once(`done:${me?.score}`, () => console.log(`${name} finished with ${me?.score ?? 0}`));
      }
    }
  }
  console.log(`${name} lost the connection`);
}

const count = Math.max(1, Math.min(9, Number(countArg) || 3));
try {
  await Promise.all(NAMES.slice(0, count).map((name, i) => sleep(i * 300).then(() => runBot(name))));
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
