import { describe, expect, it } from "vitest";
import {
  answerText,
  backwards,
  fiftyFifty,
  localValue,
  showRound,
  basePoints,
  judge,
  maxBet,
  offerCategories,
  pickRound,
  present,
  rankClosest,
  readingMs,
  READ_MS_PER_WORD,
  scoreAnswer,
  scoreBuzz,
  secondsFor,
  seeded,
  solve,
  specialRounds,
  stage,
  startSpot,
  stockOf,
  validAnswer,
  WHO_POINTS,
} from "@/lib/engine";
import { library } from "@/lib/server/library";
import { helpSets, isHalfTime, MIXES, QTYPES, QUESTION_CHOICES, roundsOf, type Bi, type Question } from "@/lib/types";

const pool = () => library();
const one = (type: string, cat = "a-film") => pool().find((q) => q.type === type && q.cat === cat)!;

describe("a buzzer question appearing a word at a time", () => {
  const ask = (ar: string, en: string, extra: Partial<Question> = {}) => ({ ...one("mc"), q: { ar, en }, ...extra }) as Question;
  it("takes a word-time for each word of the longer language", () => {
    const q = ask("مين كتب رواية الثلاثية اللي فيها بين القصرين؟", "Who wrote the trilogy that begins with Palace Walk, set in old Cairo?");
    expect(readingMs(q)).toBe(400 + 13 * READ_MS_PER_WORD); // the English has 13 words, the Arabic 8
  });
  it("gives a short question at least 1.2 s and a long one at most 6 s", () => {
    expect(readingMs(ask("مين ده؟", "Who is this?"))).toBe(1200);
    expect(readingMs(ask("كلمة ".repeat(40), "word ".repeat(40)))).toBe(6000);
  });
  it("counts the emoji line or the show round's word as one more, and a 'who am I?' by its first clue", () => {
    const plain = readingMs(ask("أنهي فيلم ده؟ قول اسمه", "Which film is this? Say its name"));
    expect(readingMs(ask("أنهي فيلم ده؟ قول اسمه", "Which film is this? Say its name", { emoji: "🦁👑" }))).toBe(plain + READ_MS_PER_WORD);
    const who = { ...one("who"), q: undefined, clues: [{ ar: "أنا ممثل مصري مشهور جدا وكوميدي", en: "I am a very famous Egyptian comic actor" }, { ar: "x", en: "x" }] } as Question;
    expect(readingMs(who)).toBe(400 + 8 * READ_MS_PER_WORD);
  });
});

describe("laying a question out", () => {
  it("shuffles the four options and remembers where the right one went", () => {
    const q = one("mc");
    const seen = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const s = stage(q, seeded(seed));
      expect(s.options).toHaveLength(4);
      expect(s.options![s.right]).toEqual(q.a);
      seen.add(s.right);
    }
    expect(seen.size).toBe(4);
  });

  it("never shows things to order already in the right order", () => {
    const q = one("order");
    for (let seed = 1; seed <= 40; seed++) {
      const s = stage(q, seeded(seed));
      expect(s.items!.map((i) => i.en)).not.toEqual(q.items!.map((i) => i.en));
      // Reading the shown items in the stored order gives back the right sequence.
      expect(s.order.map((seat) => s.items![seat].en)).toEqual(q.items!.map((i) => i.en));
    }
  });

  it("presents a question without its answer", () => {
    for (const type of QTYPES) {
      const s = stage(one(type), seeded(7));
      const shown = present(s, { key: "k", mode: "all", showOptions: type !== "who", img: type === "pic" ? "/api/img/abc" : null });
      const text = JSON.stringify(shown);
      expect(text).not.toContain('"right"');
      expect(text).not.toContain("secret-name");
      if (type === "num") expect(text).not.toContain(String(s.q.a));
      if (type === "tf") expect(shown).not.toHaveProperty("a");
      if (type === "order") expect(text).not.toContain("19");
    }
  });

  it("shows a 'who am I?' one clue at a time, and its options only on request", () => {
    const s = stage(one("who"), seeded(3));
    const first = present(s, { key: "k", mode: "all", showOptions: false, clue: 0 });
    expect(first.clues).toHaveLength(1);
    expect(first.clueCount).toBe(4);
    expect(first.options).toBeNull();
    expect(first.points).toBe(WHO_POINTS[0]);
    const third = present(s, { key: "k", mode: "all", showOptions: true, clue: 2 });
    expect(third.clues).toHaveLength(3);
    expect(third.options).toHaveLength(4);
    expect(third.points).toBe(WHO_POINTS[2]);
  });

  it("solves each type in the terms the screen needs", () => {
    const mc = stage(one("mc"), seeded(1));
    expect(solve(mc).right).toBe(mc.right);
    expect(solve(mc).text).toEqual(mc.q.a);
    const order = stage(one("order"), seeded(1));
    const solved = solve(order);
    expect(solved.right).toEqual(order.order);
    // Each shown item carries its own value.
    order.items!.forEach((item, seat) => expect(solved.values![seat]).toBe(order.q.items!.find((i) => i.en === item.en)!.v));
    expect(solve(stage(one("odd"))).note).toEqual(one("odd").why);
    expect(solve(stage(one("who"))).clues).toHaveLength(4);
    expect(solve(stage(one("num"))).right).toBe(one("num").a);
  });

  it("puts answers into words", () => {
    expect(answerText({ ...one("tf"), a: true }).en).toBe("True");
    expect(answerText({ ...one("tf"), a: false }).ar).toBe("غلط");
    expect(answerText({ ...one("num"), a: 12345, unit: { ar: "متر", en: "metres" } }).en).toBe("12,345 metres");
    // A year is not written with a thousands separator.
    expect(answerText({ ...one("num"), a: 1969, unit: undefined }).en).toBe("1969");
  });
});

describe("judging", () => {
  it("accepts only answers of the right shape", () => {
    const mc = stage(one("mc"));
    expect(validAnswer(mc, 0)).toBe(true);
    expect(validAnswer(mc, 4)).toBe(false);
    expect(validAnswer(mc, 1.5)).toBe(false);
    expect(validAnswer(mc, "1")).toBe(false);
    expect(validAnswer(stage(one("tf")), true)).toBe(true);
    expect(validAnswer(stage(one("tf")), 1)).toBe(false);
    expect(validAnswer(stage(one("num")), 250)).toBe(true);
    expect(validAnswer(stage(one("num")), -1)).toBe(false);
    expect(validAnswer(stage(one("num")), 1e12)).toBe(false);
    const order = stage(one("order"));
    expect(validAnswer(order, [3, 1, 0, 2])).toBe(true);
    expect(validAnswer(order, [0, 0, 1, 2])).toBe(false);
    expect(validAnswer(order, [0, 1, 2])).toBe(false);
  });

  it("knows right from wrong, and counts places for an order", () => {
    const mc = stage(one("mc"), seeded(5));
    expect(judge(mc, mc.right).correct).toBe(true);
    expect(judge(mc, (mc.right + 1) % 4).correct).toBe(false);
    const tf = stage(one("tf"));
    expect(judge(tf, tf.q.a as boolean).correct).toBe(true);
    expect(judge(tf, !tf.q.a).correct).toBe(false);
    const order = stage(one("order"), seeded(5));
    expect(judge(order, order.order)).toEqual({ correct: true, hits: 4 });
    const swapped = [order.order[1], order.order[0], order.order[2], order.order[3]];
    expect(judge(order, swapped)).toEqual({ correct: false, hits: 2 });
  });
});

describe("scoring", () => {
  it("pays 100 for a right answer, 60 for true/false, plus up to half again for speed", () => {
    expect(basePoints("mc")).toBe(100);
    expect(basePoints("tf")).toBe(60);
    expect(scoreAnswer({ type: "mc", correct: true, timeLeft: 0 })).toBe(100);
    expect(scoreAnswer({ type: "mc", correct: true, timeLeft: 1 })).toBe(150);
    expect(scoreAnswer({ type: "mc", correct: true, timeLeft: 0.5 })).toBe(125);
    expect(scoreAnswer({ type: "tf", correct: true, timeLeft: 1 })).toBe(90);
    expect(scoreAnswer({ type: "mc", correct: false, timeLeft: 1 })).toBe(0);
  });

  it("adds 10 per answer in a row, up to 50", () => {
    expect(scoreAnswer({ type: "mc", correct: true, streak: 1 })).toBe(110);
    expect(scoreAnswer({ type: "mc", correct: true, streak: 3 })).toBe(130);
    expect(scoreAnswer({ type: "mc", correct: true, streak: 9 })).toBe(150);
  });

  it("leaves the bonuses out when they are switched off", () => {
    expect(scoreAnswer({ type: "mc", correct: true, timeLeft: 1, streak: 4, bonuses: false })).toBe(100);
  });

  it("doubles with a joker and takes 100 for a miss", () => {
    expect(scoreAnswer({ type: "mc", correct: true, timeLeft: 0.5, joker: true })).toBe(250);
    expect(scoreAnswer({ type: "mc", correct: false, joker: true })).toBe(-100);
    expect(scoreAnswer({ type: "order", correct: false, hits: 2, joker: true })).toBe(-100);
  });

  it("pays a 'who am I?' by the clue, never by the clock", () => {
    expect(WHO_POINTS).toEqual([150, 120, 90, 60]);
    WHO_POINTS.forEach((points, clue) => expect(scoreAnswer({ type: "who", correct: true, clue, timeLeft: 1 })).toBe(points));
    expect(scoreAnswer({ type: "who", correct: false, clue: 0 })).toBe(0);
  });

  it("gives part of the points for an order that is partly right", () => {
    expect(scoreAnswer({ type: "order", correct: false, hits: 2 })).toBe(40);
    expect(scoreAnswer({ type: "order", correct: false, hits: 0 })).toBe(0);
    expect(scoreAnswer({ type: "order", correct: true, hits: 4, timeLeft: 0 })).toBe(100);
  });

  it("scores a buzz without a speed bonus", () => {
    expect(scoreBuzz({ type: "mc" })).toBe(100);
    expect(scoreBuzz({ type: "mc", streak: 2 })).toBe(120);
    expect(scoreBuzz({ type: "who", clue: 1 })).toBe(120);
    expect(scoreBuzz({ type: "mc", joker: true })).toBe(200);
    expect(scoreBuzz({ type: "mc", streak: 2, bonuses: false })).toBe(100);
  });

  it("ranks the closest numbers: 100, 60, 30 for the top half, 50 more for spot on", () => {
    const six = [
      { id: "a", value: 100 },
      { id: "b", value: 90 },
      { id: "c", value: 120 },
      { id: "d", value: 150 },
      { id: "e", value: 10 },
      { id: "f", value: 500 },
    ];
    const ranks = rankClosest(six, 100);
    expect(ranks.get("a")).toEqual({ rank: 1, points: 150, exact: true });
    expect(ranks.get("b")).toEqual({ rank: 2, points: 60, exact: false });
    expect(ranks.get("c")).toEqual({ rank: 3, points: 30, exact: false });
    expect(ranks.get("d")!.points).toBe(0);
    expect(ranks.get("f")!.rank).toBe(6);
  });

  it("gives equal guesses the same place, and only the closest scores at a small table", () => {
    const tied = rankClosest([{ id: "a", value: 90 }, { id: "b", value: 110 }, { id: "c", value: 300 }, { id: "d", value: 400 }], 100);
    expect(tied.get("a")).toEqual(tied.get("b"));
    expect(tied.get("a")!.points).toBe(100);
    expect(tied.get("c")!.rank).toBe(3);
    const two = rankClosest([{ id: "a", value: 5 }, { id: "b", value: 50 }], 60);
    expect(two.get("b")!.points).toBe(100);
    expect(two.get("a")!.points).toBe(0);
  });

  it("lets you bet half your points, and at least 100", () => {
    expect(maxBet(0)).toBe(100);
    expect(maxBet(150)).toBe(100);
    expect(maxBet(1000)).toBe(500);
    expect(maxBet(1290)).toBe(640);
  });

  it("gives each type its own clock", () => {
    expect(secondsFor("mc", 20)).toBe(20);
    expect(secondsFor("tf", 20)).toBe(12);
    expect(secondsFor("num", 20)).toBe(25);
    expect(secondsFor("order", 20)).toBe(30);
    expect(secondsFor("who", 20)).toBe(8);
    expect(secondsFor("who", 10)).toBe(6);
  });
});

describe("choosing what to ask", () => {
  const options = (extra: Partial<Parameters<typeof pickRound>[1]> = {}) => ({ cat: "a-film", n: 5, mix: "normal" as const, cats: [], types: [], seen: new Map<string, number>(), used: new Set<string>(), rand: seeded(11), ...extra });

  it("fills a round from its category, easy to hard", () => {
    const round = pickRound(pool(), options());
    expect(round).toHaveLength(5);
    expect(round.every((q) => q.cat === "a-film")).toBe(true);
    expect(round.map((q) => q.d)).toEqual(MIXES.normal);
    expect(new Set(round.map((q) => q.id)).size).toBe(5);
  });

  it("follows the difficulty mix", () => {
    expect(pickRound(pool(), options({ mix: "easy" })).map((q) => q.d)).toEqual(MIXES.easy);
    expect(pickRound(pool(), options({ mix: "hard" })).map((q) => q.d)).toEqual(MIXES.hard);
  });

  it("varies the ways of asking within a round", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const round = pickRound(pool(), options({ rand: seeded(seed) }));
      expect(new Set(round.map((q) => q.type)).size).toBeGreaterThanOrEqual(4);
    }
  });

  it("keeps to the allowed types and never repeats within a game", () => {
    const used = new Set<string>();
    const all: Question[] = [];
    for (let i = 0; i < 3; i++) {
      const round = pickRound(pool(), options({ types: ["mc", "tf"], used, rand: seeded(i + 1) }));
      round.forEach((q) => used.add(q.id));
      all.push(...round);
    }
    expect(all.every((q) => q.type === "mc" || q.type === "tf")).toBe(true);
    expect(new Set(all.map((q) => q.id)).size).toBe(all.length);
  });

  it("asks unseen questions first, then the ones seen longest ago", () => {
    const film = pool().filter((q) => q.cat === "a-film" && q.type === "mc");
    const seen = new Map(film.slice(0, 4).map((q, i) => [q.id, 1000 + i] as const));
    const fresh = film.slice(4).map((q) => q.id);
    const round = pickRound(pool(), options({ types: ["mc"], n: 2, seen }));
    expect(round.every((q) => fresh.includes(q.id))).toBe(true);

    // Everything seen: the oldest come back, the newest stay away.
    const allSeen = new Map(film.map((q, i) => [q.id, 1000 + i] as const));
    const again = pickRound(pool(), options({ types: ["mc"], n: 2, seen: allSeen, cats: ["a-film"] }));
    expect(again).toHaveLength(2);
    expect(again.every((q) => allSeen.get(q.id)! < 1000 + film.length - 1)).toBe(true);
  });

  it("borrows from other categories when one runs short", () => {
    const round = pickRound(pool(), options({ types: ["who"], n: 5, mix: "easy" }));
    expect(round).toHaveLength(5);
    expect(round.filter((q) => q.cat === "a-film").length).toBeGreaterThan(0);
    expect(round.every((q) => q.type === "who")).toBe(true);
  });

  it("ends a wager round on a question with one clear pick", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const round = pickRound(pool(), options({ wagerLast: true, rand: seeded(seed) }));
      expect(["mc", "pic", "fill", "odd", "emoji", "tf"]).toContain(round[4].type);
    }
  });

  it("offers categories that have not been played, and only allowed ones", () => {
    const base = { cats: [], types: [], played: [], seen: new Map<string, number>(), used: new Set<string>(), count: 3, per: 5, rand: seeded(2) };
    expect(offerCategories(pool(), base).sort()).toEqual(["a-film", "w-geo", "w-science"]);
    expect(offerCategories(pool(), { ...base, played: ["a-film"], count: 2 })).not.toContain("a-film");
    expect(offerCategories(pool(), { ...base, cats: ["w-geo"] })).toEqual(["w-geo"]);
    expect(offerCategories(pool(), { ...base, used: new Set(pool().map((q) => q.id)) })).toEqual([]);
  });

  it("brings a category back only when the others have had as many turns, and never straight after itself", () => {
    const base = { cats: [], types: [], seen: new Map<string, number>(), used: new Set<string>(), count: 1, per: 5 };
    for (let seed = 1; seed <= 20; seed++) {
      const played: string[] = [];
      for (let round = 0; round < 12; round++) played.push(offerCategories(pool(), { ...base, played, rand: seeded(seed * 100 + round) })[0]);
      for (const cat of ["a-film", "w-geo", "w-science"]) expect(played.filter((c) => c === cat)).toHaveLength(4);
      for (let i = 1; i < played.length; i++) expect(played[i]).not.toBe(played[i - 1]);
    }
  });

  it("offers an Arab topic and a world one whenever both are there", () => {
    const many = ["a-film", "a-tv", "a-food", "a-geo", "a-music", "w-geo"].flatMap((cat) => pool().slice(0, 5).map((q, i) => ({ ...q, id: `${cat}-${i}`, cat })));
    const base = { cats: [], types: [], played: [], seen: new Map<string, number>(), used: new Set<string>(), count: 3, per: 5 };
    for (let seed = 1; seed <= 20; seed++) {
      const offer = offerCategories(many, { ...base, rand: seeded(seed) });
      expect(offer).toHaveLength(3);
      expect(offer).toContain("w-geo");
    }
  });

  it("puts every question of a mixed round on a topic of its own", () => {
    const cats = ["a-film", "a-tv", "a-food", "w-geo", "w-music", "w-science"];
    const many = cats.flatMap((cat) => pool().map((q, i) => ({ ...q, id: `${cat}-${i}`, cat })));
    for (let seed = 1; seed <= 20; seed++) {
      const round = pickRound(many, options({ cat: null, spread: true, rand: seeded(seed) }));
      expect(new Set(round.map((q) => q.cat)).size).toBe(5);
    }
    // Fewer topics than questions: still a full round.
    expect(pickRound(many, options({ cat: null, spread: true, cats: ["a-film", "w-geo"] }))).toHaveLength(5);
  });

  it("asks one question of a shape in a round, while there is anything else as hard", () => {
    // Two of every three questions, at each difficulty, are of one shape.
    const like = [1, 2, 3].flatMap((d) => pool().slice(0, 12).map((q, i) => ({ ...q, id: `x-${d}-${i}`, d: d as Question["d"], cat: "a-film", ...(i % 3 ? { set: "brand-country" } : {}) })));
    for (let seed = 1; seed <= 20; seed++) expect(pickRound(like, options({ rand: seeded(seed) })).filter((q) => q.set).length).toBeLessThanOrEqual(1);
    const all = like.map((q) => ({ ...q, set: "brand-country" }));
    expect(pickRound(all, options())).toHaveLength(5);
  });

  it("spreads the special rounds through a game, and never on the first or last round", () => {
    expect(specialRounds(2)).toEqual({ show: [], mixed: [], bluff: [] });
    expect(specialRounds(4)).toEqual({ show: [2], mixed: [], bluff: [1] });
    expect(specialRounds(6)).toEqual({ show: [3], mixed: [1], bluff: [4] });
    expect(specialRounds(8)).toEqual({ show: [4], mixed: [2], bluff: [6] });
    expect(specialRounds(12)).toEqual({ show: [4, 8], mixed: [2, 6], bluff: [5, 10] });
    expect(specialRounds(20)).toEqual({ show: [5, 10, 15], mixed: [3, 8, 13], bluff: [7, 12, 17] });
    for (const n of QUESTION_CHOICES) {
      const rounds = roundsOf(n);
      const { show, mixed, bluff } = specialRounds(rounds);
      const all = [...show, ...mixed, ...bluff];
      expect(new Set(all).size, `${n} questions`).toBe(all.length);
      for (const r of all) expect(r > 0 && r < rounds - 1, `${n} questions: round ${r}`).toBe(true);
      expect(all.length, `${n} questions: at least half ordinary rounds`).toBeLessThanOrEqual(rounds / 2);
    }
  });

  it("gives more help tools, and a break, in a long game only", () => {
    expect(QUESTION_CHOICES.map(helpSets)).toEqual([1, 1, 1, 1, 2, 2, 2, 3]);
    const breaks = (rounds: number) => Array.from({ length: rounds }, (_, i) => i).filter((i) => isHalfTime(i, rounds));
    expect(breaks(8)).toEqual([]);
    expect(breaks(12)).toEqual([5]);
    expect(breaks(20)).toEqual([9]);
  });

  it("counts what fits the settings and what is still unseen", () => {
    const total = pool().length;
    expect(stockOf(pool(), [], [], new Map())).toEqual({ total, fresh: total });
    const film = stockOf(pool(), ["a-film"], ["mc"], new Map([[one("mc").id, 1]]));
    expect(film).toEqual({ total: 6, fresh: 5 });
  });
});

describe("the values shown at an ordering reveal", () => {
  it("read naturally in Arabic and stay as written in English", () => {
    expect(localValue("~2686 BC", "ar")).toBe("حوالي 2686 ق.م");
    expect(localValue("AD 80", "ar")).toBe("80 م");
    expect(localValue("c. 1455", "ar")).toBe("حوالي 1455");
    expect(localValue("7 Jan", "ar")).toBe("7 يناير");
    expect(localValue("Aug–Sept", "ar")).toBe("أغسطس–سبتمبر");
    expect(localValue("May–June", "ar")).toBe("مايو–يونيو");
    expect(localValue("4,806 m", "ar")).toBe("4,806 متر");
    expect(localValue("7.26 kg", "ar")).toBe("7.26 كجم");
    expect(localValue("800 g", "ar")).toBe("800 جم");
    expect(localValue("119,099 km²", "ar")).toBe("119,099 كم²");
    expect(localValue("1998", "ar")).toBe("1998");
    expect(localValue("~2686 BC", "en")).toBe("~2686 BC");
  });
});

describe("the show round", () => {
  const prompts = { song: [{ ar: "قلب", en: "heart" }, { ar: "ليل", en: "night" }], three: [{ ar: "فواكه", en: "fruits" }] };

  it("writes names backwards, letter by letter", () => {
    expect(backwards("مصر")).toBe("رصم");
    expect(backwards("salah")).toBe("halas");
  });

  it("makes five prompts: names to read backwards, songs to sing and three things to name", () => {
    const round = showRound(pool(), prompts, { game: 1, used: new Set(), rand: seeded(4) });
    expect(round).toHaveLength(5);
    expect(round.every((q) => q.type === "say" && q.cat === "x-show")).toBe(true);
    expect(round.map((q) => q.kind).sort()).toEqual(["backwards", "backwards", "song", "song", "three"]);
    for (const q of round.filter((x) => x.kind === "backwards")) {
      // The answer is a real, well-known name from the library, and the card shows it reversed.
      expect(q.big!.ar).toBe(backwards((q.a as Bi).ar));
      expect(q.big!.en).toBe(backwards((q.a as Bi).en.toLowerCase()));
      expect(pool().some((p) => p.type === "pic" && (p.a as Bi).en === (q.a as Bi).en)).toBe(true);
    }
    expect(round.find((q) => q.kind === "three")!.big).toEqual(prompts.three[0]);
    expect(new Set(round.map((q) => q.id)).size).toBe(5);
  });

  it("never reuses a name already played, and presents the prompt without its answer", () => {
    const used = new Set<string>();
    const first = showRound(pool(), prompts, { game: 1, used, rand: seeded(1) });
    const second = showRound(pool(), prompts, { game: 2, used, rand: seeded(2) });
    const names = [...first, ...second].filter((q) => q.kind === "backwards").map((q) => (q.a as Bi).en);
    expect(new Set(names).size).toBe(names.length);
    // Nor a song word or a "name three", while there are others.
    const said = [...first, ...second].filter((q) => q.kind !== "backwards").map((q) => q.id);
    const enough = new Set(prompts.song.map((p) => p.en)).size >= 4 && new Set(prompts.three.map((p) => p.en)).size >= 2;
    if (enough) expect(new Set(said).size).toBe(said.length);
    const shown = present(stage(first[0]), { key: "k", mode: "buzz", showOptions: false });
    expect(shown).toMatchObject({ type: "say", kind: first[0].kind, big: first[0].big, options: null });
    if (first[0].kind === "backwards") expect(JSON.stringify(shown)).not.toContain((first[0].a as Bi).en);
  });

  it("is judged by the verdict, and scores like any buzz", () => {
    const s = stage(showRound(pool(), prompts, { game: 1, used: new Set(), rand: seeded(3) })[0]);
    expect(judge(s, true).correct).toBe(true);
    expect(judge(s, false).correct).toBe(false);
    expect(scoreBuzz({ type: "say", streak: 1 })).toBe(110);
  });
});

describe("the 50:50", () => {
  it("takes away two wrong options, never the right one or one already gone", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = stage(one("mc"), seeded(seed));
      const cut = fiftyFifty(s, [], seeded(seed + 100));
      expect(cut).toHaveLength(2);
      expect(cut).not.toContain(s.right);
      const gone = [0, 1, 2, 3].find((i) => i !== s.right)!;
      expect(fiftyFifty(s, [gone], seeded(seed))).not.toContain(gone);
    }
    // Nothing to take on true or false, or with one wrong option left.
    expect(fiftyFifty(stage(one("tf")), [])).toEqual([]);
    const s = stage(one("mc"));
    expect(fiftyFifty(s, [0, 1, 2, 3].filter((i) => i !== s.right).slice(0, 2))).toEqual([]);
  });
});

describe("flags", () => {
  it("are shown whole, and photos fill the frame", () => {
    const flag = present(stage({ ...one("pic"), kind: "flag" }), { key: "k", mode: "all", showOptions: true, img: "/api/img/x" });
    const photo = present(stage({ ...one("pic"), kind: "singer" }), { key: "k", mode: "all", showOptions: true, img: "/api/img/x" });
    expect([flag.whole, photo.whole]).toEqual([true, false]);
  });
});

describe("where a photo starts zoomed in", () => {
  it("is one of the photo's own spots, and not always the same one", () => {
    const q: Question = { ...one("pic"), spots: [[20, 30], [70, 40], [50, 60]] };
    const seen = new Set(Array.from({ length: 200 }, () => `${startSpot(q).x},${startSpot(q).y}`.split(",")[0]));
    expect([...seen].sort()).toEqual(["20", "50", "70"]);
  });

  it("is somewhere near the middle when the photo was never measured", () => {
    for (let i = 0; i < 200; i++) {
      const { x, y } = startSpot(one("pic"));
      expect(x >= 30 && x <= 70 && y >= 25 && y <= 60, `${x},${y}`).toBe(true);
    }
  });
});

describe("the test library itself", () => {
  it("has every type in every category", () => {
    for (const cat of ["a-film", "w-geo", "w-science"]) for (const type of QTYPES) expect(pool().some((q) => q.cat === cat && q.type === type)).toBe(true);
    const sample = one("mc").a as Bi;
    expect(sample.ar).toBeTruthy();
  });
});
