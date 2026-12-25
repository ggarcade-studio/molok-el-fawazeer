// The rules of the game as pure functions: laying a question out, judging an
// answer, scoring, and choosing what to ask next. The room server uses them
// for online games and the browser uses them for a game on one phone.

import {
  CATEGORIES,
  isOptionType,
  MIXES,
  type Answer,
  type Bi,
  type Format,
  type Mix,
  type PublicQuestion,
  type QType,
  type Question,
  type Solution,
} from "./types";

export type Rand = () => number;

export function shuffled<T>(list: readonly T[], rand: Rand = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A repeatable random source, for tests and for shuffles that must not change on re-render. */
export function seeded(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const formatNumber = (n: number) => Math.round(n).toLocaleString("en-US");

const MONTHS_AR: Record<string, string> = { jan: "يناير", feb: "فبراير", mar: "مارس", apr: "أبريل", may: "مايو", jun: "يونيو", jul: "يوليو", aug: "أغسطس", sep: "سبتمبر", oct: "أكتوبر", nov: "نوفمبر", dec: "ديسمبر" };

/** A value from a "put in order" reveal ("~2686 BC", "7 Jan", "4,806 m") for an Arabic reader. */
export function localValue(value: string, lang: "ar" | "en"): string {
  if (lang === "en") return value;
  return value
    .replace(/\bc\.\s*/g, "حوالي ")
    .replace(/~\s*/g, "حوالي ")
    .replace(/\bAD\s*(\d[\d,]*)/g, "$1 م")
    .replace(/\bBC\b/g, "ق.م")
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/g, (month) => MONTHS_AR[month.slice(0, 3).toLowerCase()])
    .replace(/km²/g, "كم²")
    .replace(/(\d)\s*kg\b/g, "$1 كجم")
    .replace(/(\d)\s*g\b/g, "$1 جم")
    .replace(/(\d)\s*m\b/g, "$1 متر");
}

// ---------- laying a question out ----------

/** A question with its options (or items) shuffled and the right answer's place remembered. */
export interface Staged {
  q: Question;
  options: Bi[] | null;
  /** Where the right option landed. */
  right: number;
  items: Bi[] | null;
  /** For "put in order": the shown positions of the items, in the right sequence. */
  order: number[];
}

export function stage(q: Question, rand: Rand = Math.random): Staged {
  if (isOptionType(q.type)) {
    const all = shuffled([q.a as Bi, ...(q.x ?? [])], rand);
    return { q, options: all, right: all.indexOf(q.a as Bi), items: null, order: [] };
  }
  if (q.type === "order") {
    const items = q.items ?? [];
    let seats = items.map((_, i) => i);
    // Never show them already in the right order.
    for (let tries = 0; tries < 8; tries++) {
      seats = shuffled(seats, rand);
      if (seats.some((from, i) => from !== i)) break;
    }
    const shown = seats.map((from) => ({ ar: items[from].ar, en: items[from].en }));
    const order = items.map((_, rank) => seats.indexOf(rank));
    return { q, options: null, right: -1, items: shown, order };
  }
  return { q, options: null, right: -1, items: null, order: [] };
}

/** The answer in words. */
export function answerText(q: Question): Bi {
  // The show round: the real name for a backwards one, otherwise the prompt itself.
  if (q.type === "say") return (q.a as Bi | undefined) ?? q.big ?? { ar: "", en: "" };
  if (q.type === "tf") return q.a ? { ar: "صح", en: "True" } : { ar: "غلط", en: "False" };
  if (q.type === "num") {
    const n = formatNumber(q.a as number);
    // A year reads better without a thousands separator.
    const plain = !q.unit && (q.a as number) >= 1000 && (q.a as number) <= 2100 ? String(q.a) : n;
    return { ar: q.unit ? `${plain} ${q.unit.ar}` : plain, en: q.unit ? `${plain} ${q.unit.en}` : plain };
  }
  if (q.type === "order") {
    const items = q.items ?? [];
    return { ar: items.map((i) => i.ar).join(" ← "), en: items.map((i) => i.en).join(" → ") };
  }
  return q.a as Bi;
}

export function solve(s: Staged): Solution {
  const q = s.q;
  let right: Answer;
  if (q.type === "tf") right = q.a as boolean;
  else if (q.type === "num") right = q.a as number;
  else if (q.type === "order") right = s.order;
  else right = s.right;
  return {
    right,
    text: answerText(q),
    note: (q.type === "odd" ? q.why : q.note) ?? null,
    values: q.type === "order" && s.items ? s.items.map((_, shownAt) => q.items![s.order.indexOf(shownAt)].v) : null,
    clues: q.type === "who" ? (q.clues ?? []) : null,
    src: q.src.map(({ wiki, title }) => ({ wiki, title })),
  };
}

/** Where this photo starts zoomed in: one of its good spots at random, so a photo that comes back starts somewhere else. */
export function startSpot(q: Question): { x: number; y: number } {
  const spots = q.spots ?? [];
  const [x, y] = spots.length ? spots[Math.floor(Math.random() * spots.length)] : [30 + Math.random() * 40, 25 + Math.random() * 35];
  return { x: Math.round(x), y: Math.round(y) };
}

/** What a browser may see of a question while it is being asked. */
export function present(
  s: Staged,
  o: { key: string; mode: Format; showOptions: boolean; gone?: number[]; clue?: number; img?: string | null; spot?: PublicQuestion["spot"]; wager?: boolean },
): PublicQuestion {
  const q = s.q;
  const clue = o.clue ?? 0;
  return {
    key: o.key,
    id: q.id,
    cat: q.cat,
    d: q.d,
    type: q.type,
    mode: o.mode,
    text: q.q ?? null,
    options: o.showOptions ? s.options : null,
    gone: o.gone ?? [],
    items: s.items,
    clues: q.type === "who" ? (q.clues ?? []).slice(0, clue + 1) : [],
    clueCount: q.type === "who" ? (q.clues ?? []).length : 0,
    emoji: q.emoji ?? null,
    img: o.img ?? null,
    spot: o.spot ?? null,
    whole: q.kind === "flag" || q.kind === "map" || q.kind === "logo",
    kind: q.type === "say" ? (q.kind ?? null) : null,
    big: q.big ?? null,
    unit: q.unit ?? null,
    points: q.type === "who" ? WHO_POINTS[Math.min(clue, WHO_POINTS.length - 1)] : basePoints(q.type),
    wager: o.wager ?? false,
  };
}

// ---------- judging ----------

/** Is this a well-formed answer for the question? Guards what arrives from a browser. */
export function validAnswer(s: Staged, answer: unknown): answer is Answer {
  const type = s.q.type;
  if (type === "tf" || type === "say") return typeof answer === "boolean";
  if (type === "num") return typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer <= 9_999_999_999;
  if (type === "order") {
    if (!Array.isArray(answer) || answer.length !== s.order.length) return false;
    return [...answer].sort().every((v, i) => v === i);
  }
  return typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer < (s.options?.length ?? 0);
}

/** Right or wrong, and for "put in order" how many items sit in the right place. */
export function judge(s: Staged, answer: Answer): { correct: boolean; hits: number } {
  const type = s.q.type;
  // The show round: the answer is the judges' verdict.
  if (type === "say") return { correct: answer === true, hits: 0 };
  if (type === "tf") return { correct: answer === s.q.a, hits: 0 };
  if (type === "num") return { correct: answer === s.q.a, hits: 0 };
  if (type === "order") {
    const given = answer as number[];
    const hits = s.order.filter((seat, i) => given[i] === seat).length;
    return { correct: hits === s.order.length, hits };
  }
  return { correct: answer === s.right, hits: 0 };
}

// ---------- scoring ----------

/** "Who am I?" pays less with every clue you needed. */
export const WHO_POINTS = [150, 120, 90, 60];
export const BUZZ_PENALTY = 50;
export const JOKER_PENALTY = 100;
const CLOSEST_POINTS = [100, 60, 30];
const BULLSEYE = 50;

export const basePoints = (type: QType) => (type === "tf" ? 60 : type === "who" ? WHO_POINTS[0] : 100);

/** How long a question lasts, from the room's base time. For "who am I?" this is the time per clue. */
export function secondsFor(type: QType, base: number): number {
  if (type === "tf") return Math.round(base * 0.6);
  if (type === "num") return base + 5;
  if (type === "order") return base + 10;
  if (type === "who") return Math.max(6, Math.round(base * 0.4));
  // The vote of a bluff question: up to eleven answers to read.
  if (type === "bluff") return base + 5;
  return base;
}

/** How long everyone has to make an answer up in a bluff round: typing takes longer than tapping. */
export const lieSecondsFor = (base: number) => base * 2;

export const streakBonus = (streakBefore: number) => Math.min(50, 10 * Math.max(0, streakBefore));

export interface ScoreInput {
  type: QType;
  correct: boolean;
  /** Items in the right place, for "put in order". */
  hits?: number;
  /** Which clue was showing when the player committed, for "who am I?". */
  clue?: number;
  /** Share of the clock left when they answered, 0 to 1. */
  timeLeft?: number;
  /** Right answers in a row before this one. */
  streak?: number;
  joker?: boolean;
  /** Speed and streak bonuses are switched on. */
  bonuses?: boolean;
}

/** Points for one answer when everyone answers. A joker doubles a right answer and costs 100 on a wrong one. */
export function scoreAnswer({ type, correct, hits = 0, clue = 0, timeLeft = 0, streak = 0, joker = false, bonuses = true }: ScoreInput): number {
  if (!correct) {
    if (joker) return -JOKER_PENALTY;
    return type === "order" ? hits * 20 : 0;
  }
  let points = type === "who" ? WHO_POINTS[Math.min(clue, WHO_POINTS.length - 1)] : basePoints(type);
  if (bonuses) {
    // "Who am I?" already pays for speed through its clues.
    if (type !== "who") points += Math.round(basePoints(type) * 0.5 * Math.min(1, Math.max(0, timeLeft)));
    points += streakBonus(streak);
  }
  return joker ? points * 2 : points;
}

/** Points for a right answer after buzzing: no speed bonus, the buzz was the speed. */
export function scoreBuzz({ type, clue = 0, streak = 0, joker = false, bonuses = true }: Omit<ScoreInput, "correct">): number {
  const points = (type === "who" ? WHO_POINTS[Math.min(clue, WHO_POINTS.length - 1)] : basePoints(type)) + (bonuses ? streakBonus(streak) : 0);
  return joker ? points * 2 : points;
}

/**
 * Closest number wins: 100 for the closest, then 60 and 30, for the top half
 * of the table at most. Equal guesses share a place. Spot on earns 50 more.
 */
export function rankClosest(guesses: { id: string; value: number }[], truth: number): Map<string, { rank: number; points: number; exact: boolean }> {
  const out = new Map<string, { rank: number; points: number; exact: boolean }>();
  const places = Math.min(CLOSEST_POINTS.length, Math.max(1, Math.ceil(guesses.length / 2)));
  const sorted = [...guesses].sort((a, b) => Math.abs(a.value - truth) - Math.abs(b.value - truth));
  let rank = 0;
  sorted.forEach((g, i) => {
    if (i === 0 || Math.abs(g.value - truth) !== Math.abs(sorted[i - 1].value - truth)) rank = i + 1;
    const exact = g.value === truth;
    out.set(g.id, { rank, points: (rank <= places ? CLOSEST_POINTS[rank - 1] : 0) + (exact ? BULLSEYE : 0), exact });
  });
  return out;
}

/**
 * A 50:50: two wrong options to take off one player's phone, never ones
 * already ruled out. Empty when there is nothing to take away.
 */
export function fiftyFifty(s: Staged, gone: number[], rand: Rand = Math.random): number[] {
  if (!s.options) return [];
  const wrong = s.options.map((_, i) => i).filter((i) => i !== s.right && !gone.includes(i));
  if (wrong.length < 2) return [];
  return shuffled(wrong, rand).slice(0, 2).sort();
}

/** The most a player may bet on the last question: half their points, and never less than 100. */
export const maxBet = (score: number) => Math.max(100, Math.floor(score / 20) * 10);

// ---------- choosing what to ask ----------

// How often each way of asking comes up, when all are allowed.
const TYPE_WEIGHT: Record<QType, number> = { mc: 3, pic: 2.2, tf: 1.4, fill: 1.4, odd: 1.3, who: 1.2, num: 1.1, order: 1.1, emoji: 1, say: 0, bluff: 0 };
/** Types that suit a bet on the last question: one clear pick, no partial credit. */
const WAGER_TYPES: QType[] = ["mc", "pic", "fill", "odd", "emoji", "tf"];

export interface PickOptions {
  /** The round's category. Null picks from every allowed category. */
  cat: string | null;
  n: number;
  mix: Mix;
  /** Allowed categories and types; empty means all. */
  cats: string[];
  types: QType[];
  /** Question id → when this crew last saw it. */
  seen: Map<string, number>;
  /** Already asked in this game. */
  used: Set<string>;
  /** The last one must suit a wager. */
  wagerLast?: boolean;
  /** Every question on a topic of its own, as far as there are topics. */
  spread?: boolean;
  rand?: Rand;
}

function weightedType(byType: Map<QType, Question[]>, usedTypes: QType[], rand: Rand): QType {
  let total = 0;
  const weights: [QType, number][] = [];
  for (const type of byType.keys()) {
    const again = usedTypes.filter((t) => t === type).length;
    // A round should feel varied: a type already used is unlikely, except plain multiple choice.
    const w = TYPE_WEIGHT[type] * (again === 0 ? 1 : type === "mc" && again === 1 ? 0.45 : 0.05);
    weights.push([type, w]);
    total += w;
  }
  let roll = rand() * total;
  for (const [type, w] of weights) {
    roll -= w;
    if (roll <= 0) return type;
  }
  return weights[weights.length - 1][0];
}

/**
 * Picks the questions of one round. Unseen questions always come first; when
 * the crew has seen everything that fits, the ones seen longest ago come back.
 */
export function pickRound(pool: readonly Question[], o: PickOptions): Question[] {
  const rand = o.rand ?? Math.random;
  const levels = MIXES[o.mix];
  const picked: Question[] = [];
  const taken = new Set<string>();
  // What this round may ask at all, worked out once: the library is walked once
  // per call rather than several times per question, which keeps dealing a long
  // one-phone game within a Cloudflare Worker's CPU limit.
  const open = pool.filter((q) => !o.used.has(q.id) && (o.types.length === 0 || o.types.includes(q.type)));
  const inCats = (q: Question) => o.cats.length === 0 || o.cats.includes(q.cat);
  // The unseen ones by difficulty, in library order: most picks are made from these alone.
  const freshByLevel = new Map<number, Question[]>();
  for (const q of open) {
    if (o.seen.has(q.id)) continue;
    let level = freshByLevel.get(q.d);
    if (!level) freshByLevel.set(q.d, (level = []));
    level.push(q);
  }

  for (let slot = 0; slot < o.n; slot++) {
    const want = levels[Math.min(levels.length - 1, Math.floor((slot * levels.length) / o.n))];
    const wager = Boolean(o.wagerLast) && slot === o.n - 1;
    const fits = (q: Question) => !taken.has(q.id) && (!wager || WAGER_TYPES.includes(q.type));
    const inRound = (q: Question) => (o.cat === null ? inCats(q) && !(o.spread && picked.some((p) => p.cat === q.cat)) : q.cat === o.cat);
    let choice: Question | null = null;
    // The usual case, found quickly: an unseen question of the wanted difficulty in
    // the round's own topic. It is exactly what the full search below would choose from.
    const quick = (freshByLevel.get(want) ?? []).filter((q) => fits(q) && inRound(q));
    let allowedList: Question[] | undefined;
    let fittingList: Question[] | undefined;
    const allowed = () => (allowedList ??= taken.size ? open.filter((q) => !taken.has(q.id)) : open);
    const fitting = () => (fittingList ??= wager ? allowed().filter((q) => WAGER_TYPES.includes(q.type)) : allowed());
    // Nearest first: the round's category, then any allowed category, then anything
    // at all. Each is made only when the ones before it are not enough.
    const scopeList: (() => Question[])[] = [() => fitting().filter(inRound), () => (o.cats.length === 0 ? fitting() : fitting().filter(inCats)), fitting, allowed];
    const made: Question[][] = [];
    const scopeAt = (i: number) => (made[i] ??= scopeList[i]());
    // An unseen question from another allowed topic beats a repeat from the
    // round's own: nothing comes back while anything that fits is unseen. (The
    // last two scopes ignore the chosen topics, so they are only a last resort.)
    const freshScope = quick.length ? 0 : ([0, 1].find((i) => scopeAt(i).some((q) => !o.seen.has(q.id))) ?? -1);
    for (const scope of quick.length ? [quick] : freshScope >= 0 ? [made[freshScope]] : [0, 1, 2, 3].map(scopeAt)) {
      if (!scope.length) continue;
      let tier: Question[] | undefined = quick.length ? quick : undefined;
      if (!tier) {
        const fresh = scope.filter((q) => !o.seen.has(q.id));
        tier = [fresh.filter((q) => q.d === want), fresh.filter((q) => Math.abs(q.d - want) === 1), fresh].find((t) => t.length > 0);
      }
      if (!tier) {
        // Everything here has been seen: bring back what was seen longest ago.
        const stale = [...scope].sort((a, b) => (o.seen.get(a.id) ?? 0) - (o.seen.get(b.id) ?? 0));
        const oldest = stale.slice(0, Math.max(8, Math.ceil(stale.length / 4)));
        tier = oldest.filter((q) => q.d === want);
        if (!tier.length) tier = oldest;
      }
      // One question of a shape is enough for a round ("which country is this brand from?").
      const sets = new Set(picked.map((p) => p.set).filter(Boolean));
      const unlike = sets.size ? tier.filter((q) => !q.set || !sets.has(q.set)) : tier;
      const byType = new Map<QType, Question[]>();
      for (const q of unlike.length ? unlike : tier) {
        if (!byType.has(q.type)) byType.set(q.type, []);
        byType.get(q.type)!.push(q);
      }
      const type = weightedType(byType, picked.map((p) => p.type), rand);
      const options = byType.get(type)!;
      choice = options[Math.floor(rand() * options.length)];
      break;
    }
    if (!choice) break;
    picked.push(choice);
    taken.add(choice.id);
  }
  return picked;
}

/** Up to `count` categories to offer for the next round: ones not played yet, with unseen questions, first. */
export function offerCategories(
  pool: readonly Question[],
  o: { cats: string[]; types: QType[]; played: string[]; seen: Map<string, number>; used: Set<string>; count: number; per: number; rand?: Rand },
): string[] {
  const rand = o.rand ?? Math.random;
  const fresh = new Map<string, number>();
  const any = new Set<string>();
  for (const q of pool) {
    if (o.used.has(q.id)) continue;
    if (o.cats.length && !o.cats.includes(q.cat)) continue;
    if (o.types.length && !o.types.includes(q.type)) continue;
    any.add(q.cat);
    if (!o.seen.has(q.id)) fresh.set(q.cat, (fresh.get(q.cat) ?? 0) + 1);
  }
  // The ones played least this game: a category comes back only when nothing else
  // is left, and never straight after itself.
  const times = (cat: string) => o.played.filter((c) => c === cat).length;
  const least = Math.min(...[...any].map(times));
  let open = [...any].filter((cat) => times(cat) === least);
  if (open.length > 1) open = open.filter((cat) => cat !== o.played.at(-1));
  const rank = (cat: string) => ((fresh.get(cat) ?? 0) >= o.per ? 0 : 1);
  const ranked = shuffled(open, rand).sort((a, b) => rank(a) - rank(b));
  const offer = ranked.slice(0, o.count);
  // A real choice: when both are in play, an Arab topic and a world one.
  const group = (cat: string) => CATEGORIES.find((c) => c.id === cat)?.group;
  if (offer.length > 1 && offer.every((cat) => group(cat) === group(offer[0]))) {
    const last = offer[offer.length - 1];
    const other = ranked.slice(o.count).find((cat) => group(cat) !== group(last) && rank(cat) === rank(last));
    if (other) offer[offer.length - 1] = other;
  }
  return offer;
}

/**
 * Which rounds of a game are special (counted from 0). The show round comes
 * halfway through a game of four rounds or more, and a long game has one for
 * every six rounds, evenly spread. A mixed round comes two rounds before each,
 * in games of six rounds or more, and a bluff round two rounds after, or as near
 * to that as there is room: never the last round, which has the bet.
 */
export function specialRounds(rounds: number): { show: number[]; mixed: number[]; bluff: number[] } {
  if (rounds < 4) return { show: [], mixed: [], bluff: [] };
  const count = Math.max(1, Math.floor(rounds / 6));
  const show = Array.from({ length: count }, (_, i) => Math.floor((rounds * (i + 1)) / (count + 1)));
  const mixed = rounds >= 6 ? show.map((round) => round - 2) : [];
  const free = (round: number) => round < rounds - 1 && !show.includes(round) && !mixed.includes(round);
  const bluff = show.map((round) => [round + 2, round + 1, round - 1].find(free)).filter((round) => round !== undefined);
  return { show, mixed, bluff };
}

const trimmed = new WeakMap<object, { pool: readonly Question[]; size: number; left: Question[] }>();

/** A library less the questions one crew has reported. The same array comes back until either changes, so what is worked out from it can be kept. */
export function withoutFlagged(pool: Question[], flagged: Map<string, number>): Question[] {
  if (!flagged.size) return pool;
  const hit = trimmed.get(flagged);
  if (hit && hit.pool === pool && hit.size === flagged.size) return hit.left;
  const left = pool.filter((q) => !flagged.has(q.id));
  trimmed.set(flagged, { pool, size: flagged.size, left });
  return left;
}

/** How many questions fit the settings, and how many of those are still unseen. */
export function stockOf(pool: readonly Question[], cats: string[], types: QType[], seen: Map<string, number>): { total: number; fresh: number } {
  let total = 0;
  let fresh = 0;
  for (const q of pool) {
    if (cats.length && !cats.includes(q.cat)) continue;
    if (types.length && !types.includes(q.type)) continue;
    total++;
    if (!seen.has(q.id)) fresh++;
  }
  return { total, fresh };
}

// ---------- the show round ----------

export interface ShowPrompts {
  song: Bi[];
  three: Bi[];
}

/** A name written backwards, letter by letter, the way the game shows have it. */
export const backwards = (text: string) => [...text].reverse().join("");

/** How long each word takes to appear on a buzzer question, about the pace of reading it. */
export const READ_MS_PER_WORD = 260;

/**
 * On the buzzer a question appears a word at a time, and the buzzer opens
 * after the last word, so nobody can buzz before reading it. This is how long
 * that takes: a word-time for each word of the longer language (the first
 * clue of a "who am I?"), and one more for an emoji line or a show-round word,
 * which appear last. At least 1.2 s, at most 6 s.
 */
export function readingMs(q: Question): number {
  const words = (text?: string) => (text ? text.split(/\s+/).filter(Boolean).length : 0);
  const text = q.type === "who" ? q.clues?.[0] : q.q;
  const count = Math.max(words(text?.ar), words(text?.en)) + (q.emoji || q.big ? 1 : 0);
  return Math.min(6000, Math.max(1200, 400 + count * READ_MS_PER_WORD));
}

const SHOW_PLAN = ["backwards", "song", "three", "backwards", "song"] as const;
const READABLE_AR = /^[\u0621-\u064A ]{3,14}$/;
const READABLE_EN = /^[A-Za-z ]{3,14}$/;

/**
 * Five prompts said out loud, the players taking turns to judge: names to read backwards
 * (well-known names from the library's picture questions, so the answer is
 * certain), songs to sing with a given word, and three things to name.
 */
export function showRound(pool: readonly Question[], prompts: ShowPrompts, o: { used: Set<string>; rand?: Rand }): Question[] {
  const rand = o.rand ?? Math.random;
  const names = shuffled(
    pool.filter((q) => q.type === "pic" && q.d === 1 && ["flag", "footballer", "singer", "actor", "city"].includes(q.kind ?? "") && READABLE_AR.test((q.a as Bi).ar) && READABLE_EN.test((q.a as Bi).en)),
    rand,
  );
  // A long game has several of these rounds: a word already sung does not come back.
  const idOf = (kind: string, prompt: Bi) => `show-${kind}-${prompt.en.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  // A backwards name goes by a number made from the question it came from, so a phone
  // that is dealt a game in parts can say it had it; the question's own id would give the name away.
  const backwardsId = (from: Question) => `show-backwards-${[...from.id].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
  const unused = (kind: string, list: Bi[]) => {
    const left = list.filter((prompt) => !o.used.has(idOf(kind, prompt)));
    return shuffled(left.length ? left : list, rand);
  };
  const songs = unused("song", prompts.song);
  const threes = unused("three", prompts.three);
  const order = shuffled([...SHOW_PLAN], rand);
  const out: Question[] = [];
  order.forEach((kind) => {
    if (kind === "backwards") {
      const name = names.find((q) => !o.used.has(q.id) && !o.used.has(backwardsId(q)));
      if (!name) return;
      o.used.add(name.id);
      o.used.add(backwardsId(name));
      const real = name.a as Bi;
      out.push({ id: backwardsId(name), cat: "x-show", d: 1, type: "say", kind, q: { ar: "الاسم ده مكتوب بالعكس. هو مين؟", en: "This name is written backwards. What is it?" }, big: { ar: backwards(real.ar), en: backwards(real.en.toLowerCase()) }, a: real, src: name.src });
    } else {
      const list = kind === "song" ? songs : threes;
      const prompt = list.shift();
      if (!prompt) return;
      o.used.add(idOf(kind, prompt));
      const q = kind === "song" ? { ar: "غنّي حتة من أغنية فيها كلمة", en: "Sing a bit of a song with the word" } : { ar: "قول تلاتة:", en: "Name three:" };
      out.push({ id: idOf(kind, prompt), cat: "x-show", d: 1, type: "say", kind, q, big: prompt, src: [] });
    }
  });
  return out;
}
