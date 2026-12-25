import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCrew, resetCrew } from "@/lib/server/crews";
import { resetStats, tallyOf } from "@/lib/server/stats";
import { act, ANSWER_MS, BLUFF_INTRO_MS, BLUFF_REVEAL_MS, cleanName, createRoom, INTRO_MS, joinRoom, joinScreen, peek, PICK_MS, REVEAL_MS, RoomError, roomSummary, SCORES_MS, subscribe, WAGER_MS } from "@/lib/server/rooms";
import { readingMs } from "@/lib/engine";
import { EXTRA_BUZZ_MS, EXTRA_MS, DEFAULT_SETTINGS, MAX_PLAYERS, REACTIONS, type Answer, type Format, type GameSettings, type RoomEvent, type RoomView } from "@/lib/types";

// Online rooms, driven the way browsers drive them: join, open the live feed,
// send actions. The clock is faked so a whole game runs in milliseconds, and
// the questions come from the small test library (tests/setup.ts).

/** The crew every room here plays as, unless a test says otherwise. */
const CREW = "c0ffee0001";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-24T20:00:00Z"));
  resetCrew(CREW);
  resetStats();
});
afterEach(() => {
  vi.useRealTimers();
});

interface Seat {
  pid: string;
  token: string;
  events: RoomEvent[];
  view: RoomView;
  send: (type: string, extra?: Record<string, unknown>) => void;
  leaveFeed: () => void;
}

function watch(code: string, pid: string, token: string): Seat {
  const events: RoomEvent[] = [];
  const leaveFeed = subscribe(code, pid, token, (e) => events.push(e));
  const view = () => {
    const states = events.filter((e) => e.type === "state");
    return (states[states.length - 1] as { state: RoomView }).state;
  };
  return {
    pid,
    token,
    events,
    get view() {
      return view();
    },
    send: (type, extra = {}) => {
      // On the buzzer a question appears a word at a time first; a player buzzes once it has.
      const reading = type === "buzz" ? view()?.reading : null;
      if (reading && reading.until > Date.now()) vi.advanceTimersByTime(reading.until - Date.now());
      return act(code, { pid, token, type, ...extra });
    },
    leaveFeed,
  };
}
const sit = (code: string, name: string) => {
  const { pid, token } = joinRoom(code, name);
  return watch(code, pid, token);
};

// Twists off unless a test asks: plain scores are easier to reason about.
const PLAIN: Partial<GameSettings> = { speed: false, joker: false, pick: false, wager: false, questions: 10 };

function room(names: string[], settings: Partial<GameSettings> = {}, format: Format = "all", crew = CREW) {
  const code = createRoom({ format, crew });
  const seats = names.map((n) => sit(code, n));
  seats[0].send("settings", { ...PLAIN, ...settings });
  return { code, seats, host: seats[0] };
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const me = (seat: Seat) => seat.view.players.find((p) => p.id === seat.pid)!;

/** Starts the game and runs the clock to the first question. */
async function begin(r: ReturnType<typeof room>) {
  r.host.send("start");
  await tick(INTRO_MS);
  expect(r.host.view.phase).toBe("question");
  // A buzzer question appears a word at a time before its clock starts.
  const reading = r.host.view.reading;
  if (reading) await tick(reading.until - Date.now());
}

/** The right answer to the question on the table, straight from the server's memory. */
function truth(code: string): Answer {
  const { question, staged } = peek(code)!;
  if (question.type === "tf") return question.a as boolean;
  if (question.type === "num") return question.a as number;
  if (question.type === "order") return staged.order;
  return staged.right;
}
function wrong(code: string): Answer {
  const { question, staged } = peek(code)!;
  if (question.type === "tf") return !question.a;
  if (question.type === "num") return (question.a as number) + 5000;
  if (question.type === "order") return [...staged.order].reverse();
  return (staged.right + 1) % 4;
}

const errorCode = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return err instanceof RoomError ? err.code : `not a RoomError: ${err}`;
  }
  return "no error";
};

describe("creating and joining", () => {
  it("makes a four-letter code without I or O, for the chosen format", () => {
    for (let i = 0; i < 30; i++) expect(createRoom()).toMatch(/^[A-HJ-NP-Z]{4}$/);
    expect(roomSummary(createRoom({ format: "buzz" })).format).toBe("buzz");
    expect(roomSummary(createRoom({ format: "nonsense" })).format).toBe("all");
    expect(errorCode(() => roomSummary("QQQQ"))).toBe("not-found");
  });

  it("seats the first player as host and gives everyone a colour of their own", () => {
    const { seats, host } = room(["Hamada", "Mokhtar", "Salma"]);
    expect(host.view.hostId).toBe(host.pid);
    expect(new Set(host.view.players.map((p) => p.color)).size).toBe(3);
    expect(seats[1].view.you).toBe(seats[1].pid);
    expect(seats[1].view.role).toBe("player");
  });

  it("tidies names and refuses empty ones", () => {
    expect(cleanName("  Hamada   Emad  ")).toBe("Hamada Emad");
    expect(cleanName("x".repeat(40))).toHaveLength(16);
    expect(errorCode(() => cleanName("   "))).toBe("bad-name");
    expect(errorCode(() => cleanName(7))).toBe("bad-name");
  });

  it("stops at ten players", () => {
    const code = createRoom();
    for (let i = 0; i < MAX_PLAYERS; i++) joinRoom(code, `P${i}`);
    expect(roomSummary(code).full).toBe(true);
    expect(errorCode(() => joinRoom(code, "Late"))).toBe("full");
  });

  it("refuses actions and feeds without the player's own token", () => {
    const { code, host } = room(["Hamada", "Mokhtar"]);
    expect(errorCode(() => act(code, { pid: host.pid, token: "nope", type: "start" }))).toBe("forbidden");
    expect(errorCode(() => subscribe(code, host.pid, "nope", () => {}))).toBe("forbidden");
    expect(errorCode(() => act(code, { pid: host.pid, token: host.token, type: "dance" }))).toBe("bad-request");
  });

  it("lets only the host change settings, and only valid ones stick", () => {
    const { seats, host } = room(["Hamada", "Mokhtar"]);
    expect(errorCode(() => seats[1].send("settings", { questions: 40 }))).toBe("forbidden");
    host.send("settings", { questions: 40, seconds: 30, mix: "hard", cats: ["a-film", "made-up"], types: ["mc", "tf", "nope"], teams: 7, speed: true });
    const s = seats[1].view.settings;
    expect(s).toMatchObject({ questions: 40, seconds: 30, mix: "hard", cats: ["a-film"], types: ["mc", "tf"], teams: 0, speed: true });
    expect(seats[1].view.stock).toEqual({ total: 12, fresh: 12 });
  });

  it("asks 10, 20, 30 or 40 questions, five to a round, and nothing in between", () => {
    const { host } = room(["Hamada"]);
    expect(host.view).toMatchObject({ rounds: 2, perRound: 5 });
    host.send("settings", { questions: 40 });
    expect(host.view.rounds).toBe(8);
    host.send("settings", { questions: 25 });
    host.send("settings", { questions: "30" });
    expect(host.view.settings.questions).toBe(40);
  });

  it("starts from the defaults the README promises", () => {
    expect(createRoom()).toBeTruthy();
    expect(DEFAULT_SETTINGS).toMatchObject({ questions: 20, seconds: 20, speed: true, joker: true, pick: true, wager: true, teams: 0 });
  });
});

describe("keeping secrets", () => {
  it("never sends the answer before the reveal", async () => {
    for (const type of ["mc", "tf", "num", "order", "odd", "fill", "emoji", "pic"]) {
      const r = room(["Hamada", "Mokhtar"], { types: [type as never] });
      await begin(r);
      const view = r.seats[1].view;
      const sent = JSON.stringify(view);
      expect(view.sol).toBeNull();
      expect(view.q!.type).toBe(type);
      expect(sent).not.toContain('"right"');
      expect(sent).not.toContain("secret-name");
      const { question } = peek(r.code)!;
      if (type === "num") expect(sent).not.toContain(String(question.a));
      if (type === "pic") {
        expect(view.q!.img).toMatch(/^\/api\/img\/[\w-]{10,}$/);
        // Every phone starts zoomed in on the same spot of the photo.
        expect(view.q!.spot).toEqual({ x: expect.any(Number), y: expect.any(Number) });
        expect(r.host.view.q!.spot).toEqual(view.q!.spot);
      }
      // Other players' answers stay private too.
      r.host.send("answer", { answer: truth(r.code) });
      expect(r.seats[1].view.players.find((p) => p.id === r.host.pid)).toMatchObject({ answered: true, answer: null, correct: null, delta: 0 });
      r.seats[1].send("answer", { answer: wrong(r.code) });
      expect(r.seats[1].view.phase).toBe("reveal");
      expect(r.seats[1].view.sol!.right).toEqual(truth(r.code));
    }
  });

  it("shows a 'who am I?' clue by clue, and the options only to a player who commits", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["who"], seconds: 20 });
    await begin(r);
    const [a, b] = r.seats;
    expect(a.view.q).toMatchObject({ clueCount: 4, options: null, points: 150 });
    expect(a.view.q!.clues).toHaveLength(1);
    await tick(8000 + 450);
    expect(a.view.q!.clues).toHaveLength(2);
    expect(a.view.q!.points).toBe(120);
    a.send("lock");
    expect(a.view.q!.options).toHaveLength(4);
    expect(a.view.yours.locked).toBe(true);
    expect(b.view.q!.options).toBeNull();
    expect(JSON.stringify(b.view)).not.toContain("Right fx-");
  });
});

describe("everyone answers", () => {
  it("scores a right answer, a wrong one and a missed one", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["mc"] });
    await begin(r);
    const [a, b, c] = r.seats;
    a.send("answer", { answer: truth(r.code) });
    b.send("answer", { answer: wrong(r.code) });
    expect(a.view.phase).toBe("question");
    await tick(20_000 + 450);
    expect(a.view.phase).toBe("reveal");
    expect(me(a)).toMatchObject({ correct: true, delta: 100, score: 100, streak: 1 });
    expect(me(b)).toMatchObject({ correct: false, delta: 0, score: 0, streak: 0 });
    expect(me(c)).toMatchObject({ correct: null, delta: 0, answer: null });
  });

  it("reveals as soon as everyone present has answered, and moves on by itself", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    const first = r.host.view.q!.key;
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    expect(r.host.view.phase).toBe("reveal");
    expect(r.host.view.nextAt - r.host.view.now).toBe(REVEAL_MS);
    await tick(REVEAL_MS + 50);
    expect(r.host.view.phase).toBe("question");
    expect(r.host.view.q!.key).not.toBe(first);
    expect(r.host.view.qIndex).toBe(1);
  });

  it("ignores a second answer and an answer after the bell", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    const right = truth(r.code);
    r.host.send("answer", { answer: wrong(r.code) });
    r.host.send("answer", { answer: right });
    expect(r.host.view.yours.answer).not.toEqual(right);
    await tick(20_000 + 450);
    r.seats[1].send("answer", { answer: right });
    expect(me(r.seats[1]).correct).toBeNull();
    expect(errorCode(() => r.host.send("answer", { answer: 9 }))).toBe("no error"); // too late to matter
  });

  it("refuses an answer of the wrong shape", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    expect(errorCode(() => r.host.send("answer", { answer: 7 }))).toBe("bad-request");
    expect(errorCode(() => r.host.send("answer", { answer: true }))).toBe("bad-request");
    expect(r.host.view.yours.answer).toBeNull();
  });

  it("pays more for a fast answer and for answers in a row", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], speed: true });
    await begin(r);
    r.host.send("answer", { answer: truth(r.code) }); // at once: full speed bonus
    await tick(10_000);
    r.seats[1].send("answer", { answer: truth(r.code) }); // halfway
    expect(me(r.host).delta).toBe(150);
    expect(me(r.seats[1]).delta).toBe(125);
    await tick(REVEAL_MS + 50);
    r.host.send("answer", { answer: truth(r.code) });
    r.seats[1].send("answer", { answer: wrong(r.code) });
    expect(me(r.host)).toMatchObject({ delta: 160, streak: 2 }); // 100 + 50 speed + 10 streak
    expect(me(r.seats[1]).streak).toBe(0);
  });

  it("doubles with the joker, charges 100 for a miss, and gives two per game", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], joker: true });
    await begin(r);
    expect(r.host.view.yours.jokers).toBe(2);
    r.host.send("answer", { answer: truth(r.code), joker: true });
    r.seats[1].send("answer", { answer: wrong(r.code), joker: true });
    expect(me(r.host)).toMatchObject({ delta: 200, joker: true });
    expect(me(r.seats[1])).toMatchObject({ delta: 0, score: 0, joker: true }); // never below zero
    await tick(REVEAL_MS + 50);
    r.host.send("answer", { answer: wrong(r.code), joker: true });
    r.seats[1].send("answer", { answer: truth(r.code) });
    expect(me(r.host)).toMatchObject({ delta: -100, score: 100 });
    expect(r.host.view.yours.jokers).toBe(0);
    await tick(REVEAL_MS + 50);
    r.host.send("answer", { answer: truth(r.code), joker: true }); // none left: a plain answer
    r.seats[1].send("answer", { answer: truth(r.code) });
    expect(me(r.host)).toMatchObject({ delta: 100, joker: false });
  });

  it("true or false is worth 60 on a shorter clock", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["tf"] });
    await begin(r);
    expect(r.host.view.span).toBe(12_000);
    expect(r.host.view.q!.points).toBe(60);
    r.host.send("answer", { answer: truth(r.code) });
    r.seats[1].send("answer", { answer: wrong(r.code) });
    expect(me(r.host).delta).toBe(60);
  });

  it("closest number: the nearest guess wins, spot on earns a bonus", async () => {
    const r = room(["A", "B", "C", "D"], { types: ["num"] });
    await begin(r);
    const answer = truth(r.code) as number;
    const [a, b, c, d] = r.seats;
    a.send("answer", { answer });
    b.send("answer", { answer: answer + 3 });
    c.send("answer", { answer: answer - 40 });
    d.send("answer", { answer: answer + 900 });
    expect(me(a)).toMatchObject({ rank: 1, correct: true, delta: 150 });
    expect(me(b)).toMatchObject({ rank: 2, correct: false, delta: 60 });
    expect(me(c)).toMatchObject({ rank: 3, delta: 0 }); // four players: two places pay
    expect(me(d)).toMatchObject({ rank: 4, delta: 0 });
    expect(a.view.sol!.right).toBe(answer);
  });

  it("put in order: all four right is 100, otherwise 20 for each one in place", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["order"] });
    await begin(r);
    const order = truth(r.code) as number[];
    expect(r.host.view.span).toBe(30_000);
    r.seats[0].send("answer", { answer: order });
    r.seats[1].send("answer", { answer: [order[1], order[0], order[2], order[3]] });
    r.seats[2].send("answer", { answer: [...order].reverse() });
    expect(me(r.seats[0])).toMatchObject({ correct: true, delta: 100 });
    expect(me(r.seats[1])).toMatchObject({ correct: false, delta: 40 });
    expect(me(r.seats[2])).toMatchObject({ correct: false, delta: 0 });
    expect(r.host.view.sol!.values).toHaveLength(4);
  });

  it("who am I: commit early for more points, and a late commit still gets its ten seconds", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["who"], seconds: 20 });
    await begin(r);
    const [a, b, c] = r.seats;
    a.send("lock"); // first clue: 150
    a.send("answer", { answer: truth(r.code) });
    await tick(8450 * 3); // now on the last clue
    expect(b.view.q!.clues).toHaveLength(4);
    b.send("lock");
    await tick(8500); // the question's own clock has run out, but b is still choosing
    expect(b.view.phase).toBe("question");
    b.send("answer", { answer: truth(r.code) });
    await tick(2000);
    expect(a.view.phase).toBe("reveal");
    expect(me(a)).toMatchObject({ correct: true, delta: 150 });
    expect(me(b)).toMatchObject({ correct: true, delta: 60 });
    expect(me(c)).toMatchObject({ correct: null, delta: 0 });
    expect(a.view.sol!.clues).toHaveLength(4);
  });

  it("who am I: answering without committing is ignored, and committing then freezing is a miss", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["who"], seconds: 20 });
    await begin(r);
    r.host.send("answer", { answer: truth(r.code) });
    expect(r.host.view.yours.answer).toBeNull();
    r.seats[1].send("lock");
    await tick(ANSWER_MS + 500);
    r.seats[1].send("answer", { answer: truth(r.code) }); // too slow
    expect(r.seats[1].view.yours.answer).toBeNull();
    await tick(24_000); // past the last clue
    expect(r.host.view.phase).toBe("reveal");
    expect(me(r.seats[1])).toMatchObject({ correct: false, delta: 0 });
  });

  it("does not wait for a player who has gone offline", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["mc"] });
    await begin(r);
    r.seats[2].leaveFeed();
    r.seats[0].send("answer", { answer: truth(r.code) });
    r.seats[1].send("answer", { answer: truth(r.code) });
    expect(r.host.view.phase).toBe("reveal");
    expect(r.host.view.players.find((p) => p.id === r.seats[2].pid)!.online).toBe(false);
  });
});

describe("a whole game", () => {
  it("plays two rounds of five, shows standings between rounds, and ends", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc", "tf", "fill"] });
    await begin(r);
    const asked: string[] = [];
    const cats: string[] = [];
    for (let round = 0; round < 2; round++) {
      cats.push(r.host.view.cat!);
      for (let i = 0; i < 5; i++) {
        expect(r.host.view).toMatchObject({ phase: "question", round, qIndex: i, rounds: 2, perRound: 5 });
        asked.push(r.host.view.q!.id);
        r.host.send("answer", { answer: truth(r.code) });
        r.seats[1].send("answer", { answer: wrong(r.code) });
        await tick(REVEAL_MS + 50);
      }
      if (round < 1) {
        expect(r.host.view.phase).toBe("scores");
        await tick(SCORES_MS + 50);
        expect(r.host.view.phase).toBe("intro");
        await tick(INTRO_MS + 50);
      }
    }
    expect(r.host.view.phase).toBe("done");
    expect(new Set(asked).size).toBe(10);
    expect(new Set(cats).size).toBe(2); // a different category each round
    expect(me(r.host).score).toBeGreaterThan(me(r.seats[1]).score);
    expect(r.host.view.q).toBeNull();
  });

  it("remembers what the crew has seen, across games and across rooms", async () => {
    const play = async (r: ReturnType<typeof room>) => {
      await begin(r);
      const ids: string[] = [];
      while (r.host.view.phase !== "done") {
        if (r.host.view.phase === "question") {
          ids.push(r.host.view.q!.id);
          // Different scores, so the game ends without a tie-break.
          r.seats.forEach((s, i) => s.send("answer", { answer: i === 0 ? truth(r.code) : wrong(r.code) }));
        }
        await tick(REVEAL_MS + 50);
      }
      return ids;
    };
    const settings = { types: ["mc" as const] };
    const first = await play(room(["Hamada", "Mokhtar"], settings));
    expect(first).toHaveLength(10);
    expect(getCrew(CREW).seen.size).toBe(10);

    // A new room, the same crew: the eight left unseen come first, then old ones return.
    const again = room(["Hamada", "Mokhtar"], settings);
    expect(again.host.view.stock).toEqual({ total: 18, fresh: 8 });
    const second = await play(again);
    const fresh = second.filter((id) => !first.includes(id));
    expect(fresh).toHaveLength(8);
    expect(getCrew(CREW).seen.size).toBe(18);
    expect(again.host.view.stock.fresh).toBe(0);
  });

  it("lets the host skip a pause, freeze the game and end it early", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    expect(errorCode(() => r.seats[1].send("next"))).toBe("forbidden");
    r.host.send("hold");
    expect(r.host.view.hold).toBe(true);
    await tick(60_000);
    expect(r.host.view.phase).toBe("reveal"); // still frozen
    r.host.send("hold");
    await tick(1600);
    expect(r.host.view).toMatchObject({ phase: "question", qIndex: 1, hold: false });
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    r.host.send("next");
    expect(r.host.view).toMatchObject({ phase: "question", qIndex: 2 });
    expect(errorCode(() => r.seats[1].send("stop"))).toBe("forbidden");
    r.host.send("stop");
    expect(r.host.view.phase).toBe("done");
    r.host.send("lobby");
    expect(r.host.view.phase).toBe("lobby");
  });

  it("can start again from the final standings with clean scores", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    r.host.send("stop");
    expect(me(r.host).score).toBe(100);
    r.host.send("start");
    expect(r.host.view).toMatchObject({ phase: "intro", round: 0 });
    expect(me(r.host).score).toBe(0);
  });

  it("welcomes a latecomer mid-game", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    const late = sit(r.code, "Salma");
    expect(late.view.phase).toBe("question");
    expect(late.view.q!.options).toHaveLength(4);
    late.send("answer", { answer: truth(r.code) });
    r.seats.forEach((s) => s.send("answer", { answer: wrong(r.code) }));
    expect(me(late).score).toBe(100);
  });
});

/** Plays every question until the game reaches `phase`, answering with `how(seatIndex)`. */
async function playUntil(r: ReturnType<typeof room>, done: () => boolean, how: (i: number) => "right" | "wrong") {
  for (let guard = 0; guard < 60 && !done(); guard++) {
    const view = r.host.view;
    if (view.phase === "question" && view.q?.type !== "say") {
      r.seats.forEach((s, i) => s.send("answer", { answer: how(i) === "right" ? truth(r.code) : wrong(r.code) }));
    }
    if (done()) break;
    await tick(Math.max(REVEAL_MS, SCORES_MS, INTRO_MS) + 50);
  }
}

describe("the 50:50", () => {
  it("takes two wrong options off one player's phone, once a game", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], fifty: true });
    await begin(r);
    const [a, b] = r.seats;
    expect(a.view.yours.fifty).toBe(1);
    a.send("fifty");
    const cut = a.view.yours.cut;
    expect(cut).toHaveLength(2);
    expect(cut).not.toContain(truth(r.code));
    expect(a.view.q!.gone).toEqual(cut);
    expect(b.view.q!.gone).toEqual([]); // the other phone keeps all four
    expect(a.view.yours.fifty).toBe(0);
    expect(errorCode(() => a.send("answer", { answer: cut[0] }))).toBe("bad-request");
    a.send("answer", { answer: truth(r.code) });
    b.send("answer", { answer: truth(r.code) });
    expect(me(a).delta).toBe(100); // no cost beyond using it up
    await tick(REVEAL_MS + 50);
    a.send("fifty");
    expect(a.view.yours.cut).toEqual([]);
  });

  it("is off when the host switches it off, and does nothing on true or false", async () => {
    const off = room(["Hamada", "Mokhtar"], { types: ["mc"], fifty: false });
    await begin(off);
    off.host.send("fifty");
    expect(off.host.view.yours).toMatchObject({ fifty: 0, cut: [] });
    const tf = room(["Hamada", "Mokhtar"], { types: ["tf"], fifty: true });
    await begin(tf);
    tf.host.send("fifty");
    expect(tf.host.view.yours).toMatchObject({ fifty: 1, cut: [] });
  });

  it("works for the player who buzzed, and only after the buzz", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], fifty: true }, "buzz");
    await begin(r);
    r.host.send("fifty");
    expect(r.host.view.yours.cut).toEqual([]);
    r.host.send("buzz");
    r.host.send("fifty");
    expect(r.host.view.q!.gone).toHaveLength(2);
  });
});

describe("a tie at the top", () => {
  it("is played off with one closest-number question between the tied players", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["mc"] });
    await begin(r);
    await playUntil(r, () => r.host.view.q?.type === "num", (i) => (i < 2 ? "right" : "wrong"));
    const [a, b, c] = r.seats;
    expect(a.view.phase).toBe("question");
    expect([...a.view.tiebreak!].sort()).toEqual([a.pid, b.pid].sort());
    c.send("answer", { answer: truth(r.code) }); // not in it
    expect(c.view.yours.answer).toBeNull();
    a.send("answer", { answer: truth(r.code) });
    b.send("answer", { answer: (truth(r.code) as number) + 500 });
    expect(a.view.phase).toBe("reveal");
    expect([me(a).delta, me(b).delta, me(c).delta]).toEqual([150, 0, 0]); // closest, and spot on
    await tick(REVEAL_MS + 50);
    expect(a.view.phase).toBe("done");
    expect(me(a).score).toBeGreaterThan(me(b).score);
  });

  it("is not played when the scores differ, with teams, or when the host ends the game", async () => {
    const apart = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(apart);
    await playUntil(apart, () => apart.host.view.phase === "done", (i) => (i === 0 ? "right" : "wrong"));
    expect(apart.host.view.tiebreak).toBeNull();
    const teams = room(["A", "B", "C", "D"], { types: ["mc"], teams: 2 });
    await begin(teams);
    await playUntil(teams, () => teams.host.view.phase === "done", () => "right");
    expect(teams.host.view.phase).toBe("done");
    const stopped = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(stopped);
    stopped.host.send("stop");
    expect(stopped.host.view.phase).toBe("done");
  });
});

describe("the show round", () => {
  it("comes halfway through a longer game, and the players take turns to judge what is said out loud", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["mc"], questions: 20, show: true });
    await begin(r);
    await playUntil(r, () => r.host.view.cat === "x-show", () => "right");
    expect(r.host.view).toMatchObject({ round: 2, rounds: 4 });
    if (r.host.view.phase === "intro") await tick(INTRO_MS + 50);
    const kinds: string[] = [];
    const judges: string[] = [];
    for (let i = 0; i < 5; i++) {
      const { question } = peek(r.code)!;
      kinds.push(question.kind!);
      // This prompt's judge, the same on every phone; the other two play it.
      const judgeId = r.host.view.judge!;
      judges.push(judgeId);
      const judge = r.seats.find((s) => s.pid === judgeId)!;
      const [a, b] = r.seats.filter((s) => s !== judge);
      for (const seat of r.seats) expect(seat.view.judge).toBe(judgeId);
      expect(a.view.q).toMatchObject({ type: "say", mode: "buzz", kind: question.kind, options: null });
      // Only the judge sees what to judge by.
      expect(a.view.yours.judge).toBeNull();
      expect(b.view.yours.judge).toBeNull();
      expect(judge.view.yours.judge).toEqual({ key: question.a ?? null });
      if (question.kind === "backwards") {
        const { en } = question.a as { en: string };
        for (const giveaway of [en, en.toLowerCase().replace(/ /g, "-")]) expect(JSON.stringify(a.view)).not.toContain(giveaway);
      }
      // The judge does not buzz, and nobody types an answer.
      judge.send("buzz");
      expect(judge.view.buzz).toBeNull();
      a.send("answer", { answer: true });
      expect(a.view.phase).toBe("question");
      const before = [me(a).score, me(b).score];
      a.send("buzz");
      expect(errorCode(() => a.send("rule", { verdict: true }))).toBe("forbidden");
      expect(errorCode(() => b.send("rule", { verdict: true }))).toBe("forbidden");
      judge.send("rule", { verdict: false });
      expect(me(a)).toMatchObject({ out: true, score: before[0] - 50 });
      expect(a.view.phase).toBe("question"); // open to the others
      b.send("buzz");
      judge.send("rule", { verdict: true });
      expect(b.view.phase).toBe("reveal");
      expect(me(b).score).toBe(before[1] + 100);
      await tick(REVEAL_MS + 50);
    }
    expect(kinds.sort()).toEqual(["backwards", "backwards", "song", "song", "three"]);
    // Everyone judged, the host included, and nobody judged twice in a row.
    expect(new Set(judges)).toEqual(new Set(r.seats.map((s) => s.pid)));
    for (let i = 1; i < judges.length; i++) expect(judges[i]).not.toBe(judges[i - 1]);
    // Made up fresh: nothing from the show round is remembered as seen.
    expect([...getCrew(CREW).seen.keys()].some((id) => id.startsWith("show-"))).toBe(false);
  });

  it("gives a singer longer than a reader, and a silent judge's room times out as a miss", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], questions: 20, show: true });
    await begin(r);
    await playUntil(r, () => r.host.view.cat === "x-show", () => "right");
    if (r.host.view.phase === "intro") await tick(INTRO_MS + 50);
    const { question } = peek(r.code)!;
    const speaker = r.seats.find((s) => s.pid !== r.host.view.judge)!;
    speaker.send("buzz");
    expect(r.host.view.buzz!.until - r.host.view.now).toBe(question.kind === "backwards" ? ANSWER_MS : ANSWER_MS * 1.5);
    await tick(ANSWER_MS * 1.5 + 500);
    expect(me(speaker).out).toBe(true);
  });

  it("lets the host rule when a prompt's judge has left, so the round goes on", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["mc"], questions: 20, show: true });
    await begin(r);
    await playUntil(r, () => r.host.view.cat === "x-show", () => "right");
    if (r.host.view.phase === "intro") await tick(INTRO_MS + 50);
    // Play on until a prompt is judged by someone other than the host.
    while (r.host.view.judge === r.host.pid) {
      const speaker = r.seats.find((s) => s.pid !== r.host.pid)!;
      speaker.send("buzz");
      r.host.send("rule", { verdict: true });
      await tick(REVEAL_MS + 50);
    }
    const judge = r.seats.find((s) => s.pid === r.host.view.judge)!;
    const speaker = r.seats.find((s) => s !== judge && s !== r.host)!;
    expect(errorCode(() => r.host.send("rule", { verdict: true }))).not.toBe("forbidden"); // nothing to rule on yet
    judge.leaveFeed();
    expect(r.host.view.judge).toBe(r.host.pid);
    expect(r.host.view.yours.judge).not.toBeNull(); // the host now sees what to judge by
    speaker.send("buzz");
    const before = me(speaker).score;
    r.host.send("rule", { verdict: true });
    expect(me(speaker).score).toBe(before + 100);
  });

  it("is left out of a ten-question game, and when switched off", async () => {
    const short = room(["Hamada", "Mokhtar"], { types: ["mc"], questions: 10, show: true });
    await begin(short);
    const cats: (string | null)[] = [];
    await playUntil(short, () => (cats.push(short.host.view.cat), short.host.view.phase === "done"), (i) => (i === 0 ? "right" : "wrong"));
    expect(cats.filter(Boolean).length).toBeGreaterThan(3);
    const off = room(["Hamada", "Mokhtar"], { types: ["mc"], questions: 20, show: false });
    await begin(off);
    let sawShow = false;
    await playUntil(off, () => (sawShow ||= off.host.view.cat === "x-show") || off.host.view.phase === "done", (i) => (i === 0 ? "right" : "wrong"));
    expect(sawShow).toBe(false);
    expect(cats).not.toContain("x-show");
  });
});

describe("the bluff round", () => {
  /** A room of phones that show questions in English (the test library's answers are in Latin letters), at the bluff round's first question. */
  async function bluffing(names: string[], settings: Partial<GameSettings> = {}) {
    const r = room(names, { types: ["tf"], questions: 20, show: false, mixed: false, bluff: true, ...settings });
    r.seats.forEach((s) => s.send("lang", { lang: "en" }));
    await begin(r);
    await playUntil(r, () => r.host.view.cat === "x-bluff", () => "right");
    if (r.host.view.phase === "intro") await tick(BLUFF_INTRO_MS + 50);
    return r;
  }
  const at = (seat: Seat, text: string) => seat.view.q!.options!.findIndex((o) => o.en === text);

  it("asks everyone for a false answer, then puts the real one among them", async () => {
    const r = await bluffing(["Hamada", "Mokhtar", "Salma"]);
    const [a, b, c] = r.seats;
    expect(a.view).toMatchObject({ phase: "write", round: 1, perRound: 3, bluff: { lang: "en", authors: null } });
    expect(a.view.q).toMatchObject({ type: "bluff", options: null });
    const real = (peek(r.code)!.question.a as { en: string }).en;
    for (const seat of r.seats) expect(JSON.stringify(seat.view)).not.toContain(real);

    a.send("lie", { text: "  the   Blue whale. " });
    expect(a.view.yours.lie).toBe("the Blue whale");
    // The others see that it is written, not what it says.
    expect(b.view.players.map((p) => p.answered)).toEqual([true, false, false]);
    expect(JSON.stringify(b.view)).not.toContain("Blue whale");
    a.send("lie", { text: "Something else" }); // one each
    expect(a.view.yours.lie).toBe("the Blue whale");
    b.send("lie", { text: "Taha Hussein" });
    c.send("lie", { text: "1919" });

    // The vote opens as soon as everyone has written, every answer in the same style.
    expect(a.view.phase).toBe("question");
    expect(a.view.q!.options!.map((o) => o.en).sort()).toEqual([real.toUpperCase(), "1919", "BLUE WHALE", "TAHA HUSSEIN"].sort());
    expect(a.view.bluff!.authors).toBeNull(); // nobody is told who wrote what yet
    expect(a.view.yours.own).toBe(at(a, "BLUE WHALE"));
    expect(errorCode(() => a.send("answer", { answer: at(a, "BLUE WHALE") }))).toBe("bad-request");

    const before = r.seats.map((s) => me(s).score);
    a.send("answer", { answer: at(a, real.toUpperCase()) });
    b.send("answer", { answer: at(b, "BLUE WHALE") });
    c.send("answer", { answer: at(c, "BLUE WHALE") });
    expect(a.view.phase).toBe("reveal");
    // 100 for the real one and 50 for each rival fooled.
    expect(r.seats.map((s, i) => me(s).score - before[i])).toEqual([200, 0, 0]);
    expect(r.seats.map((s) => me(s).correct)).toEqual([true, false, false]);
    expect(a.view.bluff!.authors![at(a, "BLUE WHALE")]).toEqual([a.pid]);
    expect(a.view.bluff!.authors![at(a, real.toUpperCase())]).toEqual([]);
    expect(a.view.sol!.text.en).toBe(real);
  });

  it("sends back the real answer, the wrong language and an empty one, with the reason", async () => {
    const r = await bluffing(["Hamada", "Mokhtar"]);
    const [a] = r.seats;
    const real = (peek(r.code)!.question.a as { en: string }).en;
    for (const [text, note] of [[real.toLowerCase(), "truth"], ["الحوت الأزرق", "lang"], ["  ...  ", "empty"]]) {
      a.send("lie", { text });
      expect(a.view.yours).toMatchObject({ lie: null, lieNote: note });
    }
    expect(r.seats[1].view.yours.lieNote).toBeNull();
    a.send("lie", { text: "Banana" });
    expect(a.view.yours).toMatchObject({ lie: "Banana", lieNote: null });
  });

  it("shares an option between people who wrote the same thing, and fills up with the game's own", async () => {
    const r = await bluffing(["Hamada", "Mokhtar", "Salma"]);
    const [a, b, c] = r.seats;
    a.send("lie", { text: "The Nile" });
    b.send("lie", { text: "nile" });
    // Salma writes nothing: the vote opens when the time is up.
    expect(a.view.phase).toBe("write");
    await tick(41_000);
    expect(c.view.phase).toBe("question");
    expect(c.view.q!.options).toHaveLength(4);
    expect(b.view.yours.own).toBe(a.view.yours.own);
    const before = r.seats.map((s) => me(s).score);
    c.send("answer", { answer: at(c, "NILE") });
    await tick(26_000);
    expect(c.view.phase).toBe("reveal");
    expect(r.seats.map((s, i) => me(s).score - before[i])).toEqual([50, 50, 0]);
    expect(me(a).correct).toBeNull(); // did not vote
  });

  it("has three questions, remembers them, and carries on to the next round", async () => {
    const r = await bluffing(["Hamada", "Mokhtar"]);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      expect(r.host.view).toMatchObject({ phase: "write", qIndex: i });
      ids.push(r.host.view.q!.id);
      r.seats.forEach((s, n) => s.send("lie", { text: `Lie ${n}` }));
      r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
      expect(r.host.view.phase).toBe("reveal");
      await tick(BLUFF_REVEAL_MS + 50);
    }
    expect(r.host.view.phase).toBe("scores");
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(getCrew(CREW).seen.has(id)).toBe(true);
    // Answers made up by friends say nothing about how hard the question is.
    for (const id of ids) expect(tallyOf(id)).toBeNull();
  });

  it("pays nothing for fooling your own team, and allows no help tools", async () => {
    const r = await bluffing(["Hamada", "Mokhtar", "Salma", "Omar"], { teams: 2, joker: true, fifty: true, time: true, peek: true });
    const mates = (seat: Seat) => r.seats.filter((s) => s !== seat && me(s).team === me(seat).team);
    const a = r.seats[0];
    const mate = mates(a)[0];
    const rival = r.seats.find((s) => me(s).team !== me(a).team)!;
    r.seats.forEach((s, i) => s.send("lie", { text: `Lie ${i}` }));
    const tools = { ...a.view.yours };
    for (const tool of ["fifty", "time", "peek"]) a.send(tool);
    const before = me(a).score;
    mate.send("answer", { answer: at(mate, "LIE 0") });
    rival.send("answer", { answer: at(rival, "LIE 0"), joker: true });
    r.seats.filter((s) => s !== mate && s !== rival).forEach((s) => s.send("answer", { answer: truth(r.code), joker: true }));
    expect(a.view.phase).toBe("reveal");
    expect(me(a).score - before).toBe(150);
    expect(a.view.yours).toMatchObject({ jokers: tools.jokers, fifty: tools.fifty, extra: tools.extra, peeks: tools.peeks });
  });

  it("plays in the language most phones show, and goes without the round when too few questions suit it", async () => {
    // Arabic phones: none of the test library's answers are in Arabic letters.
    const r = room(["Hamada", "Mokhtar"], { types: ["tf"], questions: 20, show: false, mixed: false, bluff: true });
    await begin(r);
    const cats = new Set<string | null>();
    await playUntil(r, () => (cats.add(r.host.view.cat), r.host.view.phase === "done"), (i) => (i === 0 ? "right" : "wrong"));
    expect(cats.has("x-bluff")).toBe(false);
    // Two English phones to one Arabic: English.
    const mixed = room(["Hamada", "Mokhtar", "Salma"], { types: ["tf"], questions: 20, show: false, bluff: true });
    mixed.seats.slice(1).forEach((s) => s.send("lang", { lang: "en" }));
    await begin(mixed);
    await playUntil(mixed, () => mixed.host.view.cat === "x-bluff", () => "right");
    if (mixed.host.view.phase === "intro") await tick(BLUFF_INTRO_MS + 50);
    expect(mixed.host.view.bluff!.lang).toBe("en");
    // And not at all when the host has it off.
    const off = room(["Hamada", "Mokhtar"], { types: ["tf"], questions: 20, show: false, bluff: false });
    off.seats.forEach((s) => s.send("lang", { lang: "en" }));
    await begin(off);
    const seen = new Set<string | null>();
    await playUntil(off, () => (seen.add(off.host.view.cat), off.host.view.phase === "done"), (i) => (i === 0 ? "right" : "wrong"));
    expect(seen.has("x-bluff")).toBe(false);
  });

  it("does not wait for someone who leaves while writing or voting", async () => {
    const r = await bluffing(["Hamada", "Mokhtar", "Salma"]);
    const [a, b, c] = r.seats;
    a.send("lie", { text: "One" });
    b.send("lie", { text: "Two" });
    c.leaveFeed();
    expect(a.view.phase).toBe("question");
    a.send("answer", { answer: truth(r.code) });
    b.leaveFeed();
    expect(a.view.phase).toBe("reveal");
  });
});

describe("a long game", () => {
  it("runs to 60 questions with a mixed round, a half-time break and more help tools", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc", "tf"], questions: 60, show: false, mixed: true, joker: true, fifty: true, time: true, peek: true });
    expect(r.host.view.yours).toMatchObject({ jokers: 4, fifty: 2, extra: 2, peeks: 2 });
    await begin(r);
    expect(r.host.view.rounds).toBe(12);
    let asked = 0;
    let breaks = 0;
    let last = "";
    for (let guard = 0; r.host.view.phase !== "done" && guard < 900; guard++) {
      const v = r.host.view;
      if (v.q && v.q.key !== last && v.phase === "question") {
        last = v.q.key;
        asked++;
      }
      if (v.phase === "question") {
        r.seats[0].send("answer", { answer: truth(r.code) });
        r.seats[1].send("answer", { answer: wrong(r.code) });
      } else if (v.phase === "scores" && v.hold) {
        // Half-time waits for the host, however long that takes.
        breaks++;
        expect(v.round).toBe(5);
        await tick(10 * 60_000);
        expect(r.host.view.phase).toBe("scores");
        r.host.send("hold");
        await tick(1600);
      } else await tick(1000);
    }
    expect(r.host.view.phase).toBe("done");
    expect(breaks).toBe(1);
    // The little test library runs out before sixty; what matters is that it never stops short of that.
    expect(asked).toBeGreaterThan(20);
  });

  it("can be cut short by the host at any point, standings kept", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc", "tf"], questions: 100 });
    await begin(r);
    r.seats[0].send("answer", { answer: truth(r.code) });
    r.seats[1].send("answer", { answer: wrong(r.code) });
    r.host.send("stop");
    expect(r.host.view.phase).toBe("done");
    expect(me(r.host).score).toBeGreaterThan(0);
  });

  it("has a mixed round only when it is on and there are topics enough", async () => {
    const seen = async (settings: Partial<GameSettings>) => {
      const r = room(["Hamada", "Mokhtar"], { types: ["mc", "tf"], questions: 30, show: false, ...settings });
      await begin(r);
      const cats = new Set<string | null>();
      await playUntil(r, () => (cats.add(r.host.view.cat), r.host.view.phase === "done"), (i) => (i === 0 ? "right" : "wrong"));
      return cats.has("x-mix");
    };
    expect(await seen({ mixed: true })).toBe(true);
    expect(await seen({ mixed: false })).toBe(false);
    expect(await seen({ mixed: true, cats: ["a-film", "w-geo"] })).toBe(false);
  });
});

describe("learning from play", () => {
  it("counts how each question was answered, and which option was picked", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    const { question, staged } = peek(r.code)!;
    r.seats[0].send("answer", { answer: truth(r.code) });
    r.seats[1].send("answer", { answer: wrong(r.code) });
    const tally = tallyOf(question.id)!;
    expect(tally).toMatchObject({ n: 2, r: 1 });
    expect(tally.picks).toEqual({ [staged.options![staged.right].en]: 1, [staged.options![wrong(r.code) as number].en]: 1 });
  });
});

describe("an empty room", () => {
  it("waits for someone to come back instead of using up the crew's questions", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    // A big screen watches; it is not a player, so the room still counts as empty.
    const seat = joinScreen(r.code);
    const screen = watch(r.code, seat.pid, seat.token);
    await begin(r);
    r.seats.forEach((s) => s.leaveFeed());
    await tick(60_000);
    // The question on the table ran out, and the room stopped there.
    expect(screen.view).toMatchObject({ phase: "reveal", qIndex: 0, hold: true });
    expect(getCrew(CREW).seen.size).toBe(0);
    const back = watch(r.code, r.host.pid, r.host.token);
    expect(back.view.hold).toBe(false);
    await tick(1600);
    expect(back.view).toMatchObject({ phase: "question", qIndex: 1 });
  });
});

describe("reporting a question", () => {
  it("lets the host pull a wrong question, which that crew is then never asked again", async () => {
    const REPORTERS = "c0ffee0002";
    const settings = { types: ["emoji" as const], cats: ["a-film"] };
    const r = room(["Hamada", "Mokhtar"], settings, "all", REPORTERS);
    expect(r.host.view.stock.total).toBe(6);
    await begin(r);
    const bad = r.host.view.q!.id;
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    expect(errorCode(() => r.seats[1].send("flag"))).toBe("forbidden");
    r.host.send("flag");
    expect(r.host.view.stock.total).toBe(5);
    r.host.send("stop");

    // The crew starts over, so "unseen first" cannot hide it: it still never comes up.
    resetCrew(REPORTERS);
    const next = room(["Hamada", "Mokhtar"], settings, "all", REPORTERS);
    expect(next.host.view.stock).toEqual({ total: 5, fresh: 5 });
    await begin(next);
    const asked: string[] = [];
    for (let i = 0; i < 5; i++) {
      asked.push(next.host.view.q!.id);
      next.seats.forEach((s) => s.send("answer", { answer: truth(next.code) }));
      await tick(REVEAL_MS + 50);
    }
    expect(asked).not.toContain(bad);

    // Only for the crew that reported it: any stranger can host a game, and must not empty everyone's library.
    expect(room(["Salma", "Omar"], settings, "all", "c0ffee0003").host.view.stock.total).toBe(6);
  });
});

describe("last place picks the category", () => {
  it("asks whoever is last, and plays what they choose", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], pick: true });
    await begin(r);
    for (let i = 0; i < 5; i++) {
      r.host.send("answer", { answer: truth(r.code) });
      r.seats[1].send("answer", { answer: wrong(r.code) });
      await tick(REVEAL_MS + 50);
    }
    await tick(SCORES_MS + 50);
    const view = r.host.view;
    expect(view.phase).toBe("pick");
    expect(view.pick!.by).toBe(r.seats[1].pid);
    expect(view.pick!.choices).toHaveLength(2); // three categories, one already played
    expect(view.pick!.choices).not.toContain(view.cat);
    expect(errorCode(() => r.host.send("pick", { cat: view.pick!.choices[0] }))).toBe("forbidden");
    expect(errorCode(() => r.seats[1].send("pick", { cat: "w-nowhere" }))).toBe("bad-request");
    r.seats[1].send("pick", { cat: view.pick!.choices[1] });
    expect(r.host.view).toMatchObject({ phase: "intro", cat: view.pick!.choices[1], round: 1 });
  });

  it("picks for them when they take too long, or leave", async () => {
    const toPick = async () => {
      const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["mc"], pick: true });
      await begin(r);
      for (let i = 0; i < 5; i++) {
        r.host.send("answer", { answer: truth(r.code) });
        r.seats[1].send("answer", { answer: truth(r.code) });
        r.seats[2].send("answer", { answer: wrong(r.code) });
        await tick(REVEAL_MS + 50);
      }
      await tick(SCORES_MS + 50);
      expect(r.host.view.phase).toBe("pick");
      expect(r.host.view.pick!.by).toBe(r.seats[2].pid);
      return r;
    };
    const slow = await toPick();
    const offered = slow.host.view.pick!.choices;
    await tick(PICK_MS + 450);
    expect(slow.host.view.phase).toBe("intro");
    expect(offered).toContain(slow.host.view.cat);

    const gone = await toPick();
    gone.seats[2].send("leave");
    expect(gone.host.view.phase).toBe("intro");
  });

  it("skips the pick when only one category is left", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], pick: true, cats: ["a-film", "w-geo"] });
    await begin(r);
    for (let i = 0; i < 5; i++) {
      r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
      await tick(REVEAL_MS + 50);
    }
    await tick(SCORES_MS + 50);
    expect(r.host.view.phase).toBe("intro");
    expect(r.host.view.round).toBe(1);
  });
});

describe("the final wager", () => {
  async function toWager(r: ReturnType<typeof room>) {
    await begin(r);
    for (let n = 0; n < 9; n++) {
      if (r.host.view.phase !== "question") await tick(SCORES_MS + INTRO_MS + 100);
      r.host.send("answer", { answer: truth(r.code) });
      r.seats[1].send("answer", { answer: wrong(r.code) });
      await tick(REVEAL_MS + 50);
    }
    expect(r.host.view.phase).toBe("wager");
  }

  it("takes secret bets before the last question, then pays or charges them", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc", "tf"], wager: true });
    await toWager(r);
    const [a, b] = r.seats;
    const before = me(a).score;
    expect(a.view.q).toBeNull(); // the question is not shown yet
    expect(a.view.yours.maxBet).toBe(Math.max(100, Math.floor(before / 20) * 10));
    expect(b.view.yours.maxBet).toBe(100); // even with nothing, you may bet 100
    expect(errorCode(() => a.send("bet", { amount: a.view.yours.maxBet + 10 }))).toBe("bad-request");
    expect(errorCode(() => a.send("bet", { amount: -5 }))).toBe("bad-request");
    a.send("bet", { amount: a.view.yours.maxBet });
    expect(b.view.players.find((p) => p.id === a.pid)!.answered).toBe(true);
    expect(JSON.stringify(b.view)).not.toContain('"bet":' + a.view.yours.maxBet);
    b.send("bet", { amount: 100 });
    expect(a.view.phase).toBe("question");
    expect(a.view.q!.wager).toBe(true);
    const bet = a.view.yours.bet!;
    const base = a.view.q!.points;
    a.send("answer", { answer: truth(r.code) });
    b.send("answer", { answer: truth(r.code) });
    expect(me(a).score).toBe(before + base + bet);
    expect(me(b).score).toBe(base + 100);
    await tick(REVEAL_MS + 50);
    expect(a.view.phase).toBe("done");
  });

  it("starts the question when the betting time runs out, and a wrong answer loses the bet", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"], wager: true });
    await toWager(r);
    const before = me(r.host).score;
    r.host.send("bet", { amount: 200 });
    await tick(WAGER_MS + 450);
    expect(r.host.view.phase).toBe("question");
    r.host.send("answer", { answer: wrong(r.code) });
    r.seats[1].send("answer", { answer: truth(r.code) });
    expect(me(r.host).score).toBe(before - 200);
    expect(me(r.seats[1]).delta).toBe(100); // no bet, plain points
  });
});

describe("help tools: extra time and a peek", () => {
  it("extra time gives one player ten more seconds of their own when everyone answers", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    const [host, guest] = r.seats;
    const deadline = host.view.deadline;
    expect(host.view.yours.extra).toBe(1);
    host.send("time");
    expect(host.view.yours).toMatchObject({ extra: 0, extraUntil: deadline + EXTRA_MS });
    expect(guest.view.yours.extraUntil).toBe(0); // only theirs
    host.send("time"); // once a game
    expect(host.view.yours.extraUntil).toBe(deadline + EXTRA_MS);
    guest.send("answer", { answer: wrong(r.code) });
    // Past the shared clock, the question waits for the one with extra time.
    await tick(deadline - Date.now() + 2000);
    expect(host.view.phase).toBe("question");
    host.send("answer", { answer: truth(r.code) });
    expect(host.view.phase).toBe("reveal");
    expect(me(host)).toMatchObject({ correct: true });
  });

  it("extra time runs out like the clock: no answer means no points", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    r.host.send("time");
    r.seats[1].send("answer", { answer: truth(r.code) });
    await tick(r.host.view.yours.extraUntil - Date.now() + 1500);
    expect(r.host.view.phase).toBe("reveal");
    expect(me(r.host).correct).toBeNull();
  });

  it("extra time after a buzz adds five seconds to the answer", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] }, "buzz");
    await begin(r);
    r.seats[1].send("buzz");
    const until = r.host.view.buzz!.until;
    r.host.send("time"); // not the one answering
    expect(r.host.view.buzz!.until).toBe(until);
    r.seats[1].send("time");
    expect(r.host.view.buzz!.until).toBe(until + EXTRA_BUZZ_MS);
    await tick(until - Date.now() + 1000); // past the old limit, inside the new one
    expect(r.host.view.buzz).toMatchObject({ by: r.seats[1].pid });
    r.seats[1].send("answer", { answer: truth(r.code) });
    expect(me(r.seats[1]).correct).toBe(true);
  });

  it("a peek shows how the others who answered split over the options, live, and only to that player", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"], { types: ["mc"] });
    await begin(r);
    const [a, b, c] = r.seats;
    const right = truth(r.code) as number;
    const other = (right + 1) % 4;
    a.send("answer", { answer: right });
    expect(b.view.yours.peek).toBeNull();
    b.send("peek");
    expect(b.view.yours.peeks).toBe(0);
    expect(b.view.yours.peek![right]).toBe(1);
    expect(b.view.yours.peek!.reduce((x, y) => x + y, 0)).toBe(1);
    expect(c.view.yours.peek).toBeNull(); // nobody else sees it
    c.send("answer", { answer: other });
    expect(b.view.yours.peek![other]).toBe(1); // it follows the answers as they come in
    b.send("answer", { answer: right });
    await tick(REVEAL_MS + 50);
    expect(b.view.yours.peek).toBeNull(); // only for that question
    b.send("peek"); // once a game
    expect(b.view.yours.peek).toBeNull();
  });

  it("can be switched off, and leave the buzzer, numbers and a tie-break alone", async () => {
    const off = room(["Hamada", "Mokhtar"], { types: ["mc"], time: false, peek: false });
    await begin(off);
    expect(off.host.view.yours).toMatchObject({ extra: 0, peeks: 0 });
    off.host.send("time");
    off.host.send("peek");
    expect(off.host.view.yours).toMatchObject({ extraUntil: 0, peek: null });
    const num = room(["Hamada", "Mokhtar"], { types: ["num"] });
    await begin(num);
    num.host.send("peek"); // nothing to split over
    expect(num.host.view.yours.peek).toBeNull();
    const buzz = room(["Hamada", "Mokhtar"], { types: ["mc"] }, "buzz");
    await begin(buzz);
    buzz.host.send("peek"); // a peek is for questions everyone answers
    expect(buzz.host.view.yours.peeks).toBe(1);
  });
});

describe("the buzzer", () => {
  const buzzRoom = (names: string[], settings: Partial<GameSettings> = {}) => room(names, { types: ["mc"], ...settings }, "buzz");

  it("lets the question appear a word at a time, and opens the buzzer only after the last word", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"]);
    r.host.send("start");
    await tick(INTRO_MS);
    const view = r.host.view;
    expect(view.phase).toBe("question");
    const { question } = peek(r.code)!;
    expect(view.reading).toEqual({ from: view.now, until: view.now + readingMs(question) });
    // The clock starts once the question has appeared.
    expect(view.deadline).toBe(view.reading!.until + view.span);
    // A buzz before the last word is not taken, however fast.
    act(r.code, { pid: r.seats[1].pid, token: r.seats[1].token, type: "buzz" });
    expect(r.host.view.buzz).toBeNull();
    await tick(view.reading!.until - Date.now() - 50);
    act(r.code, { pid: r.seats[1].pid, token: r.seats[1].token, type: "buzz" });
    expect(r.host.view.buzz).toBeNull();
    await tick(50);
    act(r.code, { pid: r.seats[1].pid, token: r.seats[1].token, type: "buzz" });
    expect(r.host.view.buzz).toMatchObject({ by: r.seats[1].pid });
  });

  it("shows questions whole when everyone answers", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    expect(r.host.view.reading).toBeNull();
    expect(r.host.view.deadline - r.host.view.now).toBe(r.host.view.span);
  });

  it("hides the options until someone buzzes, and shows them only to that player", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar", "Salma"]);
    await begin(r);
    const [a, b] = r.seats;
    expect(a.view.q).toMatchObject({ mode: "buzz", options: null });
    b.send("buzz");
    expect(a.view.buzz).toMatchObject({ by: b.pid });
    expect(a.view.buzz!.until - a.view.now).toBe(ANSWER_MS);
    expect(b.view.q!.options).toHaveLength(4);
    expect(a.view.q!.options).toBeNull();
    a.send("buzz"); // too late
    expect(a.view.buzz!.by).toBe(b.pid);
    a.send("answer", { answer: truth(r.code) }); // not yours to answer
    expect(a.view.phase).toBe("question");
  });

  it("gives a right answer its points and ends the question", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"]);
    await begin(r);
    r.seats[1].send("buzz");
    r.seats[1].send("answer", { answer: truth(r.code) });
    expect(r.host.view.phase).toBe("reveal");
    expect(me(r.seats[1])).toMatchObject({ correct: true, delta: 100, streak: 1 });
    expect(me(r.host)).toMatchObject({ correct: null, delta: 0 });
  });

  it("costs 50 for a wrong answer, rules that option out and opens the question to the others", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar", "Salma"]);
    await begin(r);
    const [a, b, c] = r.seats;
    r.seats.forEach((s) => s.send("answer", { answer: 0 })); // nobody has buzzed: ignored
    await tick(5000);
    a.send("buzz");
    const miss = wrong(r.code) as number;
    a.send("answer", { answer: miss });
    expect(a.view.phase).toBe("question");
    expect(a.view.buzz).toBeNull();
    expect(me(a)).toMatchObject({ out: true, score: 0 });
    expect(b.view.q!.gone).toEqual([miss]);
    expect(b.view.deadline - b.view.now).toBe(15_000); // the clock picks up where it stopped
    a.send("buzz"); // out for this question
    expect(a.view.buzz).toBeNull();
    b.send("buzz");
    expect(errorCode(() => b.send("answer", { answer: miss }))).toBe("bad-request");
    b.send("answer", { answer: truth(r.code) });
    expect(me(b)).toMatchObject({ correct: true, delta: 100 });
    expect(me(c).delta).toBe(0);
    expect(a.view.phase).toBe("reveal");
  });

  it("really takes the 50 from someone who has points", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"]);
    await begin(r);
    r.host.send("buzz");
    r.host.send("answer", { answer: truth(r.code) });
    await tick(REVEAL_MS + 50);
    r.host.send("buzz");
    r.host.send("answer", { answer: wrong(r.code) });
    expect(me(r.host)).toMatchObject({ score: 50, streak: 0 });
    r.seats[1].send("buzz");
    const left = [0, 1, 2, 3].filter((i) => i !== truth(r.code) && !r.host.view.q!.gone.includes(i));
    r.seats[1].send("answer", { answer: left[0] });
    expect(r.host.view.phase).toBe("reveal"); // everyone is out
    expect(me(r.host).delta).toBe(-50);
    expect(r.host.view.players.every((p) => p.correct === false)).toBe(true);
  });

  it("counts running out of time after buzzing as a wrong answer", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"]);
    await begin(r);
    r.host.send("buzz");
    await tick(ANSWER_MS + 450);
    expect(r.host.view.buzz).toBeNull();
    expect(me(r.host)).toMatchObject({ out: true });
    expect(r.host.view.phase).toBe("question");
  });

  it("ends with no winner when nobody buzzes", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"]);
    await begin(r);
    await tick(20_000 + 450);
    expect(r.host.view.phase).toBe("reveal");
    expect(r.host.view.players.every((p) => p.correct === null && p.delta === 0)).toBe(true);
  });

  it("ends a true-or-false after one wrong answer, since that gives it away", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar", "Salma"], { types: ["tf"] });
    await begin(r);
    r.host.send("buzz");
    expect(r.host.view.buzz!.until - r.host.view.now).toBe(6000);
    r.host.send("answer", { answer: wrong(r.code) });
    expect(r.host.view.phase).toBe("reveal");
  });

  it("stops after three wrong answers, when one option is left", async () => {
    const r = buzzRoom(["A", "B", "C", "D", "E"]);
    await begin(r);
    const { staged } = peek(r.code)!;
    const misses = [0, 1, 2, 3].filter((i) => i !== staged.right);
    for (let i = 0; i < 3; i++) {
      r.seats[i].send("buzz");
      r.seats[i].send("answer", { answer: misses[i] });
    }
    expect(r.host.view.phase).toBe("reveal");
  });

  it("plays 'who am I?' on the buzzer: the clues stop while someone answers", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"], { types: ["who"], seconds: 20 });
    await begin(r);
    await tick(8450); // second clue
    expect(r.host.view.q!.clues).toHaveLength(2);
    r.host.send("buzz");
    await tick(5000);
    expect(r.host.view.q!.clues).toHaveLength(2); // frozen
    r.host.send("answer", { answer: truth(r.code) });
    expect(me(r.host)).toMatchObject({ correct: true, delta: 120 });
  });

  it("plays 'closest number' and 'put in order' with everyone answering", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"], { types: ["num"] });
    await begin(r);
    expect(r.host.view.q!.mode).toBe("all");
    r.host.send("buzz");
    expect(r.host.view.buzz).toBeNull();
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    expect(r.host.view.phase).toBe("reveal");
  });

  it("uses the joker on a buzz: double if right, minus 100 if wrong", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar"], { joker: true });
    await begin(r);
    r.host.send("buzz", { joker: true });
    r.host.send("answer", { answer: truth(r.code) });
    expect(me(r.host)).toMatchObject({ delta: 200, joker: true });
    await tick(REVEAL_MS + 50);
    r.host.send("buzz", { joker: true });
    r.host.send("answer", { answer: wrong(r.code) });
    expect(me(r.host).score).toBe(100);
  });

  it("moves on if the player who buzzed disappears", async () => {
    const r = buzzRoom(["Hamada", "Mokhtar", "Salma"]);
    await begin(r);
    r.seats[1].send("buzz");
    r.seats[1].send("leave");
    expect(r.host.view.buzz).toBeNull();
    expect(r.host.view.phase).toBe("question");
    r.host.send("buzz");
    expect(r.host.view.buzz!.by).toBe(r.host.pid);
  });
});

describe("teams", () => {
  it("spreads players over the teams and lets them switch in the lobby", () => {
    const r = room(["A", "B", "C", "D", "E"], { teams: 2 });
    expect(r.host.view.players.map((p) => p.team)).toEqual([0, 1, 0, 1, 0]);
    const late = sit(r.code, "F");
    expect(me(late).team).toBe(1); // the smaller team
    late.send("team", { team: 0 });
    expect(me(late).team).toBe(0);
    expect(errorCode(() => late.send("team", { team: 5 }))).toBe("bad-request");
    expect(errorCode(() => late.send("shuffle"))).toBe("forbidden");
    r.host.send("shuffle");
    const sizes = [0, 1].map((t) => r.host.view.players.filter((p) => p.team === t).length);
    expect(sizes).toEqual([3, 3]);
    r.host.send("settings", { teams: 0 });
    expect(r.host.view.players.every((p) => p.team === -1)).toBe(true);
    expect(r.host.view.teamScores).toBeNull();
  });

  it("everyone answers: a team earns the average of its members", async () => {
    const r = room(["A", "B", "C"], { teams: 2, types: ["mc"] }); // teams: A+C against B
    await begin(r);
    r.seats[0].send("answer", { answer: truth(r.code) });
    r.seats[1].send("answer", { answer: truth(r.code) });
    r.seats[2].send("answer", { answer: wrong(r.code) });
    expect(r.host.view.teamScores).toEqual([50, 100]);
    expect(me(r.seats[0]).score).toBe(100); // personal scores are still kept
  });

  it("buzzer: one member answers for the team, and a miss shuts the whole team out", async () => {
    const r = room(["A", "B", "C", "D"], { teams: 2, types: ["mc"] }, "buzz"); // A+C against B+D
    await begin(r);
    const [a, b, c, d] = r.seats;
    a.send("buzz");
    a.send("answer", { answer: wrong(r.code) });
    expect(me(c).out).toBe(true);
    c.send("buzz");
    expect(a.view.buzz).toBeNull();
    d.send("buzz");
    d.send("answer", { answer: truth(r.code) });
    expect(a.view.teamScores).toEqual([0, 100]);
    expect(me(b).delta).toBe(0);
  });

  it("buzzer: when one member buzzes, the rest of the team sees the choices too, and only they answer", async () => {
    const r = room(["A", "B", "C", "D"], { teams: 2, types: ["mc"], fifty: true }, "buzz"); // A+C against B+D
    await begin(r);
    const [a, b, c, d] = r.seats;
    a.send("buzz");
    a.send("fifty");
    expect(a.view.q?.options).toHaveLength(4);
    expect(c.view.q?.options).toEqual(a.view.q?.options); // the teammate sees what A is choosing from
    expect(c.view.q?.gone).toEqual(a.view.q?.gone); // A's 50:50 included
    expect(c.view.q?.gone).toHaveLength(2);
    expect(b.view.q?.options).toBeNull(); // the other team does not
    expect(d.view.q?.options).toBeNull();
    c.send("answer", { answer: truth(r.code) }); // only the one who buzzed answers
    expect(a.view.phase).toBe("question");
    a.send("answer", { answer: truth(r.code) });
    expect(a.view.teamScores).toEqual([100, 0]);
  });
});

describe("people coming and going", () => {
  it("lets the host remove a player, who is told", () => {
    const r = room(["Hamada", "Mokhtar"]);
    expect(errorCode(() => r.seats[1].send("kick", { target: r.host.pid }))).toBe("forbidden");
    r.host.send("kick", { target: r.seats[1].pid });
    expect(r.seats[1].events.at(-1)).toEqual({ type: "gone" });
    expect(r.host.view.players).toHaveLength(1);
  });

  it("passes the room on when the host leaves, at once or after a dropped connection", async () => {
    const r = room(["Hamada", "Mokhtar", "Salma"]);
    r.host.send("leave");
    expect(r.seats[1].view.hostId).toBe(r.seats[1].pid);
    r.seats[1].leaveFeed();
    await tick(5000);
    expect(r.seats[2].view.hostId).toBe(r.seats[1].pid); // a refresh would be back by now
    await tick(11_000);
    expect(r.seats[2].view.hostId).toBe(r.seats[2].pid);
  });

  it("puts a returning player back in their seat with their score", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    await begin(r);
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    r.seats[1].leaveFeed();
    const back = watch(r.code, r.seats[1].pid, r.seats[1].token);
    expect(me(back)).toMatchObject({ score: 100, online: true });
    expect(back.view.phase).toBe("reveal");
  });

  it("carries reactions to everyone, and only the known ones", () => {
    const r = room(["Hamada", "Mokhtar"]);
    r.seats[1].send("react", { emoji: REACTIONS[0] });
    expect(r.host.events.at(-1)).toEqual({ type: "react", from: r.seats[1].pid, emoji: REACTIONS[0] });
    expect(errorCode(() => r.seats[1].send("react", { emoji: "<script>" }))).toBe("bad-request");
  });

  it("lets a player rename themselves", () => {
    const r = room(["Hamada", "Mokhtar"]);
    r.seats[1].send("rename", { name: "  Mokhtar the Great, king of trivia " });
    expect(me(r.seats[1]).name).toBe("Mokhtar the Grea");
  });
});

describe("the big screen", () => {
  it("watches without playing, and sees no more than a player would", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] }, "buzz");
    const seat = joinScreen(r.code);
    const screen = watch(r.code, seat.pid, seat.token);
    expect(screen.view).toMatchObject({ role: "screen", you: "" });
    expect(screen.view.players).toHaveLength(2); // a screen is not a player
    expect(errorCode(() => screen.send("start"))).toBe("forbidden");
    await begin(r);
    expect(screen.view.q!.options).toBeNull();
    expect(screen.view.sol).toBeNull();
    r.host.send("buzz");
    expect(screen.view.buzz!.by).toBe(r.host.pid);
    expect(screen.view.q!.options).toBeNull(); // only the buzzer sees them
    r.host.send("answer", { answer: truth(r.code) });
    expect(screen.view.sol).not.toBeNull();
    expect(screen.view.q!.options).toHaveLength(4);
  });

  it("does not hold up a question that everyone has answered", async () => {
    const r = room(["Hamada", "Mokhtar"], { types: ["mc"] });
    const seat = joinScreen(r.code);
    const screen = watch(r.code, seat.pid, seat.token);
    await begin(r);
    expect(screen.view.q!.options).toHaveLength(4);
    r.seats.forEach((s) => s.send("answer", { answer: truth(r.code) }));
    expect(screen.view.phase).toBe("reveal");
    expect(errorCode(() => subscribe(r.code, seat.pid, "wrong", () => {}))).toBe("forbidden");
  });
});
