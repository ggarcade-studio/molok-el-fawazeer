import { BLUFF_SIZE, bluffPool, cleanLie, FOOL_POINTS, layBluff, lieProblem, TRUTH_POINTS, type LieProblem } from "../bluff";
import {
  BUZZ_PENALTY,
  fiftyFifty,
  JOKER_PENALTY,
  judge,
  lieSecondsFor,
  maxBet,
  offerCategories,
  pickRound,
  present,
  rankClosest,
  readingMs,
  scoreAnswer,
  scoreBuzz,
  secondsFor,
  solve,
  showRound,
  specialRounds,
  stage,
  startSpot,
  stockOf,
  streakBonus,
  validAnswer,
  type Staged,
} from "../engine";
import {
  BLUFF_CATEGORY,
  CATEGORY_IDS,
  DEFAULT_SETTINGS,
  FORMATS,
  EXTRA_BUZZ_MS,
  EXTRA_MS,
  JOKERS_PER_GAME,
  QUESTION_CHOICES,
  ROUND_SIZE,
  roundsOf,
  MAX_PLAYERS,
  MIX_IDS,
  QTYPES,
  REACTIONS,
  SECOND_CHOICES,
  helpSets,
  isHalfTime,
  isLang,
  MIX_CATEGORY,
  SHOW_CATEGORY,
  TEAM_CHOICES,
  type Answer,
  type Bi,
  type Format,
  type GameSettings,
  type Lang,
  type Mix,
  type Question,
  type RoomPhase,
  type RoomView,
  type Solution,
} from "../types";
import showPrompts from "../../data/show.json";

// The rules of an online room: players, teams, the round loop, the clock, the
// buzzer and the scoring, and what each player may see. The server keeps the
// answers here until the reveal.
//
// A room is plain data, so it can be kept anywhere and picked up again: in the
// Node server's memory (rooms.ts, which the claude.ai build runs too), or in a
// Cloudflare Durable Object's storage while the object sleeps between moves
// (cloudflare/src/room.ts). Nothing here waits on a timer. A room says when it
// next needs the clock (`due`), and whoever holds it calls `fireDue` then.
// What lives outside the room (the questions, what each crew has seen, photos,
// the live connections) comes through `setRoomDeps`.

export const PICK_MS = 15_000;
export const INTRO_MS = 3500;
/** The bluff round's title card says how it works. */
export const BLUFF_INTRO_MS = 7000;
export const WAGER_MS = 15_000;
export const REVEAL_MS = 7000;
/** The reveal of a bluff question has more to read: who wrote what, and who fell for it. */
export const BLUFF_REVEAL_MS = 12_000;
export const SCORES_MS = 7000;
/** After buzzing (or committing to a "who am I?"), how long you have to pick an answer. */
export const ANSWER_MS = 10_000;
/** After a wrong buzz the others get at least this long. */
const RESUME_MIN_MS = 4000;
const GRACE_MS = 400;
/** A host whose last connection closed gets this long to come back before the room is handed on. */
export const HOST_GRACE_MS = 15_000;
/** A room nobody has touched for this long is closed, players or not. */
export const ROOM_IDLE_MS = 3 * 60 * 60 * 1000;
/** A room with nobody connected is closed after this long. */
export const EMPTY_ROOM_MS = 10 * 60 * 1000;
const MAX_SCREENS = 4;
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, they read as 1 and 0

export interface Player {
  id: string;
  token: string;
  name: string;
  color: number;
  team: number;
  score: number;
  streak: number;
  jokers: number;
  streams: number; // open live connections
  // this question
  answer: Answer | null;
  answeredAt: number;
  lockedAt: number; // "who am I?": when they committed to answering
  lockClue: number;
  lockUntil: number;
  armed: boolean; // joker in play
  correct: boolean | null;
  delta: number;
  out: boolean; // buzzed wrong
  rank: number | null;
  bet: number | null;
  fifty: number; // 50:50s left this game
  cut: number[]; // options a 50:50 took off this player's phone
  extra: number; // "extra time" left this game
  extraUntil: number; // this question: their own deadline, once they took extra time
  peeks: number; // peeks left this game
  peeked: boolean; // this question: they are seeing how the others answered
  // A room saved before the bluff round existed has none of these: read them with "??".
  lang?: Lang; // the language this phone shows questions in
  lie?: string | null; // this question: the answer they made up
  lieNote?: LieProblem | null; // this question: why their last try was sent back
}

/** The question on the table. */
export interface Live {
  s: Staged;
  key: string;
  mode: Format;
  wager: boolean;
  startedAt: number;
  clue: number;
  /** When the clock (or the current clue) runs out. */
  stepAt: number;
  span: number;
  buzzBy: string | null;
  buzzUntil: number;
  /** Clock left when someone buzzed, given back if they get it wrong. */
  pausedLeft: number;
  gone: number[];
  img: string | null;
  spot: { x: number; y: number } | null;
  /** A tie-break: only these players answer. */
  tiebreak: string[] | null;
  /** A show-round prompt: the player who judges it (and does not buzz on it). */
  judge: string | null;
  /** On the buzzer: when the question has appeared in full and the buzzer opens (startedAt otherwise). */
  openAt: number;
  /** A bluff question: the language its answers are in and, once the vote is open, who made each option up. */
  bluff?: { lang: Lang; authors: string[][] | null };
}

/** What the clock does next, and when. */
export interface Due {
  at: number;
  /**
   * goOn: a pause ends (round intro, reveal, standings) or a hold lifts;
   * pick: nobody chose the category in time; wager: the betting time is up;
   * step: the question's clock (or the current clue) runs out; reveal: the
   * last late "who am I?" answer is in; buzz: the player who buzzed (pid) ran
   * out of time; vote: the time to make an answer up is over.
   */
  what: "goOn" | "pick" | "wager" | "step" | "reveal" | "buzz" | "vote";
  pid?: string;
}

/** A room as plain data: Maps, Sets, arrays and numbers, no functions. */
export interface Room {
  code: string;
  format: Format;
  crew: string;
  hostId: string;
  players: Map<string, Player>;
  screens: Map<string, string>; // big screens: id → token
  settings: GameSettings;
  stock: { total: number; fresh: number };
  phase: RoomPhase;
  game: number; // counts games played in this room
  round: number;
  qIndex: number;
  cat: string | null;
  played: string[];
  roundQs: Question[];
  used: Set<string>;
  pick: { by: string; choices: string[]; until: number } | null;
  live: Live | null;
  sol: Solution | null;
  teamScores: number[];
  deadline: number; // for the pick and wager clocks
  span: number;
  nextAt: number;
  hold: boolean;
  /** Held because everyone left; lifts itself when someone comes back. */
  emptyHold: boolean;
  /** This game's tie-break has been played. */
  tiebroken: boolean;
  /** A pause is waiting to carry on; what comes next follows from the phase (see carryOn). */
  paused: boolean;
  /** The language of the bluff round being played (see bluffLang). */
  bluffLang?: Lang;
  /** The next thing the clock does. */
  due: Due | null;
  touchedAt: number;
}

/** What a room needs from wherever it runs. */
export interface RoomDeps {
  /** The questions this crew may be asked: all but the ones it reported. */
  library(crew: string): Question[];
  /** The questions a crew has been asked: id → when. */
  seen(crew: string): Map<string, number>;
  markSeen(crew: string, ids: string[]): void;
  /** This crew reported a question: it is not asked it again. Other crews still are. */
  flagQuestion(crew: string, id: string): void;
  recordAnswers(id: string, results: { correct: boolean; pick?: string }[]): void;
  /** A fresh address for a photo that says nothing about what is in it. */
  imageKey(url: string): string;
  /** True when the photo has been fetched and can be shown at once. */
  isWarm(url: string): boolean;
  /** Fetches a photo ahead of time. */
  warm(url: string): void;
  /** Sends everyone connected the room as they are allowed to see it. */
  broadcast(room: Room): void;
  react(room: Room, from: string, emoji: string): void;
  /** A removed player's connections are told the room is gone for them, and closed. */
  dismiss(room: Room, pid: string): void;
}

let deps: RoomDeps;

/** Each platform hands its stores and connections to the rooms once, before the first room opens. */
export function setRoomDeps(given: RoomDeps) {
  deps = given;
}

/** Sends everyone connected the room as they are allowed to see it. */
export const broadcast = (room: Room) => deps.broadcast(room);

/** A random id, 12 characters of base64url. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** Four letters for a room. Whoever keeps the rooms checks it is free. */
export function randomCode(): string {
  let code = "";
  for (let j = 0; j < 4; j++) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
  return code;
}

export class RoomError extends Error {
  constructor(
    public code: "not-found" | "full" | "bad-name" | "forbidden" | "bad-request" | "busy",
    public status = 400,
  ) {
    super(code);
  }
}

const seenBy = (room: Room) => deps.seen(room.crew);
const library = (room: Room) => deps.library(room.crew);

function refreshStock(room: Room) {
  room.stock = stockOf(library(room), room.settings.cats, room.settings.types, seenBy(room));
}

/** An empty room for one format and one crew (a code the caller has checked). Whoever joins first becomes the host. */
export function newRoom(code: string, rawFormat: unknown, crew: string): Room {
  const format: Format = FORMATS.includes(rawFormat as Format) ? (rawFormat as Format) : "all";
  const room: Room = {
    code,
    format,
    crew,
    hostId: "",
    players: new Map(),
    screens: new Map(),
    settings: { ...DEFAULT_SETTINGS },
    stock: { total: 0, fresh: 0 },
    phase: "lobby",
    game: 0,
    round: 0,
    qIndex: 0,
    cat: null,
    played: [],
    roundQs: [],
    used: new Set(),
    pick: null,
    live: null,
    sol: null,
    teamScores: [],
    deadline: 0,
    span: 0,
    nextAt: 0,
    hold: false,
    emptyHold: false,
    tiebroken: false,
    paused: false,
    due: null,
    touchedAt: Date.now(),
  };
  refreshStock(room);
  return room;
}

/** What the join screen needs to know before asking for a name. */
export function roomSummary(room: Room) {
  return { code: room.code, format: room.format, phase: room.phase, players: room.players.size, full: room.players.size >= MAX_PLAYERS };
}

export function cleanName(input: unknown): string {
  if (typeof input !== "string") throw new RoomError("bad-name");
  const name = input.replace(/\s+/g, " ").trim().slice(0, 16);
  if (!name) throw new RoomError("bad-name");
  return name;
}

function smallestTeam(room: Room): number {
  if (!room.settings.teams) return -1;
  const sizes = Array.from({ length: room.settings.teams }, (_, t) => [...room.players.values()].filter((p) => p.team === t).length);
  return sizes.indexOf(Math.min(...sizes));
}

export function joinRoom(room: Room, rawName: unknown): { pid: string; token: string } {
  const name = cleanName(rawName);
  if (room.players.size >= MAX_PLAYERS) throw new RoomError("full", 409);

  const taken = new Set([...room.players.values()].map((p) => p.color));
  let color = 0;
  while (taken.has(color)) color++;

  const player: Player = {
    id: newId(),
    token: newId(),
    name,
    color,
    team: smallestTeam(room),
    score: 0,
    streak: 0,
    jokers: 0,
    streams: 0,
    answer: null,
    answeredAt: 0,
    lockedAt: 0,
    lockClue: 0,
    lockUntil: 0,
    armed: false,
    correct: null,
    delta: 0,
    out: false,
    rank: null,
    bet: null,
    fifty: 0,
    cut: [],
    extra: 0,
    extraUntil: 0,
    peeks: 0,
    peeked: false,
    lang: "ar",
    lie: null,
    lieNote: null,
  };
  giveHelps(room, player);
  room.players.set(player.id, player);
  if (!room.hostId || !room.players.has(room.hostId)) room.hostId = player.id;
  room.touchedAt = Date.now();
  broadcast(room);
  return { pid: player.id, token: player.token };
}

/** A seat for a big screen (a TV or laptop that shows the game but does not play). */
export function joinScreen(room: Room): { pid: string; token: string } {
  if (room.screens.size >= MAX_SCREENS) room.screens.delete(room.screens.keys().next().value!);
  const pid = `screen-${newId()}`;
  const token = newId();
  room.screens.set(pid, token);
  room.touchedAt = Date.now();
  return { pid, token };
}

function auth(room: Room, pid: unknown, token: unknown): Player {
  const player = typeof pid === "string" ? room.players.get(pid) : undefined;
  if (!player || player.token !== token) throw new RoomError("forbidden", 403);
  return player;
}

/** Whose seat a pid and token open: a player's or a big screen's. Anything else is refused. */
export function seatOf(room: Room, pid: unknown, token: unknown): "player" | "screen" {
  if (typeof pid === "string" && typeof token === "string" && token !== "" && room.screens.get(pid) === token) return "screen";
  auth(room, pid, token);
  return "player";
}

const present_ = (room: Room) => [...room.players.values()].filter((p) => p.streams > 0);

// ---- what each player is allowed to see ----

export function viewFor(room: Room, pid: string): RoomView {
  const me = room.players.get(pid);
  const live = room.live;
  const asking = room.phase === "question" && live;
  const writing = room.phase === "write" && live;
  const revealed = room.phase === "reveal" && live;
  const open = Boolean(revealed) || room.phase === "scores" || room.phase === "done";

  let q = null;
  if (asking) {
    const type = live.s.q.type;
    // On the buzzer with teams, the one who buzzed answers for the team, and
    // the rest of the team sees what they are choosing from.
    const buzzer = live.buzzBy ? room.players.get(live.buzzBy) : undefined;
    const teammate = Boolean(buzzer && me && buzzer.id !== me.id && buzzer.team >= 0 && me.team === buzzer.team);
    // Options stay hidden until they are yours to pick from: in a buzzer
    // question only the player who buzzed (and their team) sees them, and in
    // "who am I?" only a player who has committed to answering.
    const showOptions = live.mode === "buzz" ? live.buzzBy === pid || teammate : type === "who" ? Boolean(me?.lockedAt) : true;
    // A 50:50 takes options off this player's phone only (and the team's, for the one answering for it).
    const cut = (teammate ? buzzer?.cut : me?.cut) ?? [];
    q = present(live.s, { key: live.key, mode: live.mode, showOptions, gone: [...live.gone, ...cut], clue: live.clue, img: live.img, spot: live.spot, wager: live.wager });
  } else if (writing) {
    q = present(live.s, { key: live.key, mode: live.mode, showOptions: false });
  } else if (revealed) {
    q = present(live.s, { key: live.key, mode: live.mode, showOptions: true, gone: live.gone, clue: 99, img: live.img, spot: null, wager: live.wager });
  }

  return {
    code: room.code,
    format: room.format,
    phase: room.phase,
    you: me ? pid : "",
    role: me ? "player" : "screen",
    hostId: room.hostId,
    settings: room.settings,
    stock: room.stock,
    round: room.round,
    rounds: roundsOf(room.settings.questions),
    qIndex: Math.max(0, room.qIndex),
    perRound: room.roundQs.length || ROUND_SIZE,
    cat: room.cat,
    pick: room.phase === "pick" ? room.pick : null,
    q,
    sol: revealed ? room.sol : null,
    deadline: asking || writing ? live.stepAt : room.deadline,
    span: asking || writing ? live.span : room.span,
    buzz: asking && live.buzzBy ? { by: live.buzzBy, until: live.buzzUntil } : null,
    tiebreak: (asking || revealed) && live.tiebreak ? live.tiebreak : null,
    judge: (asking || revealed) && live.judge ? (asking ? rulerOf(room) : live.judge) : null,
    reading: asking && live.openAt > live.startedAt ? { from: live.startedAt, until: live.openAt } : null,
    bluff: (asking || writing || revealed) && live.bluff ? { lang: live.bluff.lang, authors: revealed ? live.bluff.authors : null } : null,
    nextAt: room.nextAt,
    hold: room.hold,
    now: Date.now(),
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      team: p.team,
      score: p.score,
      streak: p.streak,
      online: p.streams > 0,
      answered: room.phase === "wager" ? p.bet !== null : writing ? Boolean(p.lie) : p.answer !== null || p.correct !== null,
      out: p.out,
      answer: open ? p.answer : null,
      correct: open ? p.correct : null,
      delta: open ? p.delta : 0,
      joker: open ? p.armed : false,
      rank: open ? p.rank : null,
    })),
    teamScores: room.settings.teams ? room.teamScores : null,
    yours: {
      answer: me?.answer ?? null,
      locked: Boolean(me?.lockedAt),
      lockUntil: me?.lockUntil ?? 0,
      armed: me?.armed ?? false,
      jokers: me?.jokers ?? 0,
      bet: me?.bet ?? null,
      maxBet: maxBet(me?.score ?? 0),
      fifty: me?.fifty ?? 0,
      cut: me?.cut ?? [],
      extra: me?.extra ?? 0,
      extraUntil: me?.extraUntil ?? 0,
      peeks: me?.peeks ?? 0,
      peek: asking && me?.peeked ? peekOf(room, me.id) : null,
      // A show-round prompt's judge, and only they, sees what to judge by.
      judge: asking && live.s.q.type === "say" && me && pid === rulerOf(room) ? { key: (live.s.q.a as Bi | undefined) ?? null } : null,
      lang: me?.lang ?? "ar",
      lie: me?.lie ?? null,
      lieNote: me?.lieNote ?? null,
      own: (asking || revealed) && live.bluff?.authors && me ? ownOption(live, me.id) : null,
    },
  };
}

/** Which option of a bluff question this player made up. */
function ownOption(live: Live, pid: string): number | null {
  const at = live.bluff?.authors?.findIndex((by) => by.includes(pid)) ?? -1;
  return at < 0 ? null : at;
}

/** How the other players who have answered so far split over the options (true then false for a true-or-false). */
function peekOf(room: Room, pid: string): number[] {
  const live = room.live!;
  const slots = live.s.q.type === "tf" ? 2 : (live.s.options?.length ?? 0);
  const counts = Array.from({ length: slots }, () => 0);
  for (const p of room.players.values()) {
    if (p.id === pid || p.answer === null) continue;
    const at = live.s.q.type === "tf" ? (p.answer === true ? 0 : 1) : (p.answer as number);
    if (Number.isInteger(at) && at >= 0 && at < slots) counts[at]++;
  }
  return counts;
}

// ---- live connections ----

/**
 * A player's phone has connected (a seat already checked with seatOf). A
 * player may have several connections open; they count as here while any is.
 */
export function arrive(room: Room, pid: string) {
  const player = room.players.get(pid);
  room.touchedAt = Date.now();
  if (!player) return;
  player.streams++;
  // Someone is back in a room that stopped because everyone had gone.
  if (room.emptyHold && room.paused) {
    room.emptyHold = false;
    room.hold = false;
    room.nextAt = Date.now() + 1500;
    setTimer(room, 1500, "goOn");
  }
}

/**
 * One of a player's connections has closed. Returns true when it was the
 * host's last: a page refresh comes back within seconds, so whoever holds
 * the room calls handOver a little later (HOST_GRACE_MS).
 */
export function depart(room: Room, pid: string): boolean {
  const player = room.players.get(pid);
  if (player) player.streams = Math.max(0, player.streams - 1);
  // Nobody waits for a player who left.
  settleIfReady(room);
  return Boolean(player && player.streams === 0 && room.hostId === pid);
}

/** The host who dropped is still gone: someone who is here takes the room over. True when it changed hands. */
export function handOver(room: Room, formerHost: string): boolean {
  const host = room.players.get(formerHost);
  if (room.hostId !== formerHost || (host && host.streams > 0)) return false;
  const heir = [...room.players.values()].find((p) => p.streams > 0);
  if (!heir) return false;
  room.hostId = heir.id;
  return true;
}

// ---- the clock ----

function setTimer(room: Room, ms: number, what: Due["what"], pid?: string) {
  room.due = { at: Date.now() + Math.max(0, ms), what, ...(pid !== undefined && { pid }) };
}

function clearTimer(room: Room) {
  room.due = null;
}

/** Does what the clock was waiting for. Whoever holds the room calls this at `room.due.at`. */
export function fireDue(room: Room) {
  const due = room.due;
  if (!due) return;
  room.due = null;
  switch (due.what) {
    case "goOn":
      return goOn(room);
    case "pick":
      if (room.phase === "pick" && room.pick) openRound(room, room.pick.choices[Math.floor(Math.random() * room.pick.choices.length)]);
      return;
    case "wager":
      if (room.phase === "wager") askQuestion(room, true);
      return;
    case "step":
      return step(room);
    case "reveal":
      return reveal(room);
    case "buzz":
      return buzzMissed(room, due.pid ?? "", null);
    case "vote":
      return openVote(room);
  }
}

/** A pause the host can skip or freeze: the round intro, the reveal, the standings. */
function pause(room: Room, ms: number) {
  room.paused = true;
  room.nextAt = Date.now() + ms;
  if (room.hold) clearTimer(room);
  else setTimer(room, ms, "goOn");
}

/** What comes after a pause, which depends on what is paused. */
function carryOn(room: Room) {
  room.paused = false;
  room.hold = false;
  if (room.phase === "intro") nextQuestion(room);
  else if (room.phase === "reveal") {
    if (room.live?.tiebreak) finish(room);
    else nextQuestion(room);
  } else if (room.phase === "scores") {
    room.round++;
    beginRound(room);
  }
}

/**
 * The end of a pause: carry on, unless everyone has gone. A room nobody is
 * in waits, rather than asking questions to an empty table and using up the
 * crew's unseen ones; it picks up again when someone comes back.
 */
function goOn(room: Room) {
  if (!room.paused) return;
  if (!present_(room).length) {
    room.hold = true;
    room.emptyHold = true;
    broadcast(room);
    return;
  }
  carryOn(room);
}

// ---- the game loop ----

const lastRound = (room: Room) => room.round >= roundsOf(room.settings.questions) - 1;

function startGame(room: Room) {
  room.game++;
  room.round = 0;
  room.tiebroken = false;
  room.played = [];
  room.used = new Set();
  room.hold = false;
  room.teamScores = Array.from({ length: room.settings.teams }, () => 0);
  for (const p of room.players.values()) {
    p.score = 0;
    p.streak = 0;
    giveHelps(room, p);
    resetForQuestion(p);
    p.bet = null;
  }
  beginRound(room);
}

/** The help tools a player starts a game with: more of each in a long game. */
function giveHelps(room: Room, p: Player) {
  const { joker, fifty, time, peek, questions } = room.settings;
  const sets = helpSets(questions);
  p.jokers = joker ? JOKERS_PER_GAME * sets : 0;
  p.fifty = fifty ? sets : 0;
  p.extra = time ? sets : 0;
  p.peeks = peek ? sets : 0;
}

function resetForQuestion(p: Player) {
  p.answer = null;
  p.answeredAt = 0;
  p.lockedAt = 0;
  p.lockClue = 0;
  p.lockUntil = 0;
  p.armed = false;
  p.correct = null;
  p.delta = 0;
  p.out = false;
  p.rank = null;
  p.cut = [];
  p.extraUntil = 0;
  p.peeked = false;
  p.lie = null;
  p.lieNote = null;
}

/** Who chooses the next category: the lowest scorer who is here (of the last team, with teams). */
function lastPlace(room: Room): Player | null {
  let pool = present_(room);
  if (!pool.length) return null;
  if (room.settings.teams) {
    const teams = [...new Set(pool.map((p) => p.team))].filter((t) => t >= 0);
    if (teams.length) {
      const last = teams.sort((a, b) => (room.teamScores[a] ?? 0) - (room.teamScores[b] ?? 0))[0];
      pool = pool.filter((p) => p.team === last);
    }
  }
  return pool.reduce((low, p) => (p.score <= low.score ? p : low), pool[0]);
}

/** A show round is due, and the host has them on. */
function isShowRound(room: Room): boolean {
  return room.settings.show && room.players.size >= 2 && specialRounds(roundsOf(room.settings.questions)).show.includes(room.round);
}

/** A mixed round is due, the host has them on, and there are topics enough to mix. */
function isMixedRound(room: Room): boolean {
  const topics = room.settings.cats.length || CATEGORY_IDS.length;
  return room.settings.mixed && topics >= ROUND_SIZE && specialRounds(roundsOf(room.settings.questions)).mixed.includes(room.round);
}

/** A bluff round is due, the host has them on, and there are two people to fool each other. */
function isBluffRound(room: Room): boolean {
  return Boolean(room.settings.bluff) && present_(room).length >= 2 && specialRounds(roundsOf(room.settings.questions)).bluff.includes(room.round);
}

/**
 * The language of a bluff round. Every answer in it is in one language, since
 * the real one would stand out among answers typed in another: the one most
 * phones here show questions in, or the host's when it is a tie.
 */
function bluffLang(room: Room): Lang {
  const here = present_(room);
  const english = here.filter((p) => p.lang === "en").length;
  if (english * 2 === here.length) return room.players.get(room.hostId)?.lang ?? "ar";
  return english * 2 > here.length ? "en" : "ar";
}

/** A bluff round: false when the chosen topics have too few questions that suit it. */
function openBluffRound(room: Room): boolean {
  const lang = bluffLang(room);
  const pool = bluffPool(library(room), lang, room.settings);
  const picked = pickRound(pool, { cat: null, spread: true, n: BLUFF_SIZE, mix: "hard", cats: [], types: [], seen: seenBy(room), used: room.used });
  if (picked.length < BLUFF_SIZE) return false;
  for (const q of picked) room.used.add(q.id);
  room.pick = null;
  room.roundQs = picked.map((q) => ({ ...q, type: "bluff" }));
  room.bluffLang = lang;
  room.cat = BLUFF_CATEGORY.id;
  room.qIndex = -1;
  room.live = null;
  room.sol = null;
  room.phase = "intro";
  pause(room, BLUFF_INTRO_MS);
  broadcast(room);
  return true;
}

/** A round said out loud: for each prompt one player judges (see judgeFor) and everyone else buzzes. */
function openShowRound(room: Room): boolean {
  const prompts = showRound(library(room), showPrompts, { game: room.game, used: room.used });
  if (prompts.length < 3) return false;
  room.pick = null;
  room.roundQs = prompts;
  room.cat = SHOW_CATEGORY.id;
  room.qIndex = -1;
  room.live = null;
  room.sol = null;
  room.phase = "intro";
  pause(room, INTRO_MS);
  broadcast(room);
  return true;
}

function beginRound(room: Room) {
  if (isShowRound(room) && openShowRound(room)) return;
  if (isBluffRound(room) && openBluffRound(room)) return;
  if (isMixedRound(room)) return openRound(room, MIX_CATEGORY.id);
  const per = ROUND_SIZE;
  const choices = offerCategories(library(room), { cats: room.settings.cats, types: room.settings.types, played: room.played, seen: seenBy(room), used: room.used, count: 3, per });
  if (!choices.length) return finish(room);
  const picker = room.settings.pick && room.round > 0 && choices.length > 1 && room.players.size > 1 ? lastPlace(room) : null;
  if (!picker) return openRound(room, choices[0]);
  room.phase = "pick";
  room.live = null;
  room.sol = null;
  room.paused = false;
  room.pick = { by: picker.id, choices, until: Date.now() + PICK_MS };
  room.deadline = room.pick.until;
  room.span = PICK_MS;
  setTimer(room, PICK_MS + GRACE_MS, "pick");
  broadcast(room);
}

function openRound(room: Room, cat: string) {
  const per = ROUND_SIZE;
  const mixed = cat === MIX_CATEGORY.id;
  room.pick = null;
  room.roundQs = pickRound(library(room), {
    cat: mixed ? null : cat,
    spread: mixed,
    n: per,
    mix: room.settings.mix,
    cats: room.settings.cats,
    types: room.settings.types,
    seen: seenBy(room),
    used: room.used,
    wagerLast: room.settings.wager && lastRound(room),
  });
  if (!room.roundQs.length) return finish(room);
  room.cat = cat;
  if (!mixed) room.played.push(cat);
  for (const q of room.roundQs) {
    room.used.add(q.id);
    if (q.img) deps.warm(q.img);
  }
  room.qIndex = -1;
  room.live = null;
  room.sol = null;
  room.phase = "intro";
  pause(room, INTRO_MS);
  broadcast(room);
}

function nextQuestion(room: Room) {
  room.qIndex++;
  if (room.qIndex >= room.roundQs.length) return endRound(room);

  // A photo that could not be fetched: ask something else instead.
  const planned = room.roundQs[room.qIndex];
  if (planned.img && !deps.isWarm(planned.img)) {
    const others = (room.settings.types.length ? room.settings.types : QTYPES).filter((t) => t !== "pic");
    const [swap] = pickRound(library(room), { cat: room.cat === MIX_CATEGORY.id ? null : room.cat, n: 1, mix: room.settings.mix, cats: room.settings.cats, types: others, seen: seenBy(room), used: room.used });
    if (swap) {
      room.roundQs[room.qIndex] = swap;
      room.used.add(swap.id);
    }
  }

  const final = lastRound(room) && room.qIndex === room.roundQs.length - 1;
  if (final && room.settings.wager) {
    for (const p of room.players.values()) {
      resetForQuestion(p);
      p.bet = null;
    }
    room.live = null;
    room.sol = null;
    room.paused = false;
    room.phase = "wager";
    room.deadline = Date.now() + WAGER_MS;
    room.span = WAGER_MS;
    setTimer(room, WAGER_MS + GRACE_MS, "wager");
    broadcast(room);
    return;
  }
  askQuestion(room, false);
}

function askQuestion(room: Room, wager: boolean, tiebreak: string[] | null = null) {
  const q = room.roundQs[room.qIndex];
  if (q.type === "bluff") return askForLies(room, q);
  const now = Date.now();
  // "Closest number" and "put in order" are for everyone at once, and so are the
  // wager and a tie-break. The show round is always on the buzzer: one voice at a time.
  const mode: Format = q.type === "say" ? "buzz" : room.format === "buzz" && !wager && !tiebreak && q.type !== "num" && q.type !== "order" ? "buzz" : "all";
  const span = secondsFor(q.type, room.settings.seconds) * 1000;
  const key = q.img ? deps.imageKey(q.img) : null;
  // On the buzzer the question appears a word at a time; the buzzer, and its clock, start after the last word.
  const openAt = mode === "buzz" ? now + readingMs(q) : now;
  room.live = {
    s: stage(q),
    key: `${room.game}:${room.round}:${room.qIndex}`,
    mode,
    wager,
    startedAt: now,
    clue: 0,
    stepAt: openAt + span,
    span,
    buzzBy: null,
    buzzUntil: 0,
    pausedLeft: 0,
    gone: [],
    img: key ? `/api/img/${key}` : null,
    spot: key ? startSpot(q) : null,
    tiebreak,
    judge: q.type === "say" ? judgeFor(room) : null,
    openAt,
  };
  room.sol = null;
  room.paused = false;
  for (const p of room.players.values()) resetForQuestion(p);
  room.phase = "question";
  setTimer(room, openAt - now + span + GRACE_MS, "step");
  broadcast(room);
}

/** A bluff question goes up without its answers: everyone makes one up first. */
function askForLies(room: Room, q: Question) {
  const now = Date.now();
  const span = lieSecondsFor(room.settings.seconds) * 1000;
  room.live = {
    s: { q, options: null, right: -1, items: null, order: [] },
    key: `${room.game}:${room.round}:${room.qIndex}`,
    mode: "all",
    wager: false,
    startedAt: now,
    clue: 0,
    stepAt: now + span,
    span,
    buzzBy: null,
    buzzUntil: 0,
    pausedLeft: 0,
    gone: [],
    img: null,
    spot: null,
    tiebreak: null,
    judge: null,
    openAt: now,
    bluff: { lang: room.bluffLang ?? "ar", authors: null },
  };
  room.sol = null;
  room.paused = false;
  for (const p of room.players.values()) resetForQuestion(p);
  room.phase = "write";
  setTimer(room, span + GRACE_MS, "vote");
  broadcast(room);
}

/** Everyone has made an answer up, or the time is over: the real one goes in among them and the vote opens. */
function openVote(room: Room) {
  const live = room.live;
  if (room.phase !== "write" || !live?.bluff) return;
  const lies = [...room.players.values()].flatMap((p) => (p.lie ? [{ by: p.id, text: p.lie }] : []));
  const { options, right, authors } = layBluff(live.s.q, live.bluff.lang, lies);
  live.s = { ...live.s, options, right };
  live.bluff.authors = authors;
  live.span = secondsFor("bluff", room.settings.seconds) * 1000;
  live.startedAt = Date.now();
  live.openAt = live.startedAt;
  live.stepAt = live.startedAt + live.span;
  room.phase = "question";
  setTimer(room, live.span + GRACE_MS, "step");
  broadcast(room);
}

/** What a vote earned: finding the real answer, and every rival who picked the one you made up. (Your own team is no rival.) */
function bluffPoints(room: Room, live: Live, p: Player): number {
  const own = ownOption(live, p.id);
  const fooled = own === null ? 0 : [...room.players.values()].filter((o) => o.id !== p.id && o.answer === own && (p.team < 0 || o.team !== p.team)).length;
  return (p.answer !== null && judge(live.s, p.answer).correct ? TRUTH_POINTS : 0) + fooled * FOOL_POINTS;
}

/** The clock ran out: show the next clue, or end the question. */
function step(room: Room) {
  const live = room.live;
  if (room.phase !== "question" || !live) return;
  const q = live.s.q;
  if (q.type === "who" && live.clue < (q.clues?.length ?? 1) - 1) {
    live.clue++;
    live.stepAt = Date.now() + live.span;
    setTimer(room, live.span + GRACE_MS, "step");
    broadcast(room);
    return;
  }
  // Anyone who committed to a "who am I?" at the last second, or took extra time, still gets their time to answer.
  const ownDeadline = (p: Player) => Math.max(p.lockedAt ? p.lockUntil : 0, p.extraUntil || 0);
  const waiting = [...room.players.values()].filter((p) => p.answer === null && ownDeadline(p) > Date.now() && p.streams > 0);
  if (live.mode === "all" && waiting.length) {
    setTimer(room, Math.max(...waiting.map(ownDeadline)) - Date.now() + GRACE_MS, "reveal");
    return;
  }
  reveal(room);
}

function gain(p: Player, points: number) {
  // Scores never drop below zero.
  const before = p.score;
  p.score = Math.max(0, p.score + points);
  p.delta += p.score - before;
}

function reveal(room: Room) {
  const live = room.live;
  if (room.phase !== "question" || !live) return;
  clearTimer(room);
  const q = live.s.q;
  const bonuses = room.settings.speed;

  if (live.mode === "all") {
    // In a tie-break only the tied players answer, and only they are ranked.
    const counted = [...room.players.values()].filter((p) => !live.tiebreak || live.tiebreak.includes(p.id));
    const ranks = q.type === "num" ? rankClosest(counted.filter((p) => p.answer !== null).map((p) => ({ id: p.id, value: p.answer as number })), q.a as number) : null;
    for (const p of counted) {
      let points = 0;
      if (q.type === "bluff") {
        // Bluffing is a game of its own: no speed, no double, and it leaves a streak as it was.
        p.correct = p.answer === null ? null : judge(live.s, p.answer).correct;
        gain(p, bluffPoints(room, live, p));
        continue;
      }
      if (p.answer === null) {
        // Committing to a "who am I?" and then freezing counts as a miss.
        p.correct = p.lockedAt ? false : null;
        if (p.armed) points = -JOKER_PENALTY;
      } else if (ranks) {
        const place = ranks.get(p.id)!;
        p.rank = place.rank;
        p.correct = place.rank === 1;
        points = p.armed ? (p.correct ? (place.points + (bonuses ? streakBonus(p.streak) : 0)) * 2 : -JOKER_PENALTY) : place.points + (p.correct && bonuses ? streakBonus(p.streak) : 0);
      } else {
        const verdict = judge(live.s, p.answer);
        p.correct = verdict.correct;
        points = scoreAnswer({
          type: q.type,
          correct: verdict.correct,
          hits: verdict.hits,
          clue: p.lockClue,
          timeLeft: (live.stepAt - p.answeredAt) / live.span,
          streak: p.streak,
          joker: p.armed,
          bonuses,
        });
      }
      if (live.wager && p.bet) points += p.correct ? p.bet : -p.bet;
      gain(p, points);
      p.streak = p.correct ? p.streak + 1 : 0;
    }
  }
  // In a buzzer question the points moved as each buzz was settled.

  if (room.settings.teams) {
    for (let t = 0; t < room.settings.teams; t++) {
      const members = [...room.players.values()].filter((p) => p.team === t);
      const active = members.filter((p) => p.streams > 0 || p.answer !== null);
      const sum = active.reduce((total, p) => total + p.delta, 0);
      // Everyone answers: the team earns its members' average, so team size does
      // not matter. Buzzer: one member answered for the team.
      const earned = live.mode === "all" ? Math.round(sum / Math.max(1, active.length)) : sum;
      room.teamScores[t] = Math.max(0, (room.teamScores[t] ?? 0) + earned);
    }
  }

  // How it went, so the library can learn which questions are easy, hard or wrong.
  if (q.type !== "say" && q.type !== "num" && q.type !== "order" && q.type !== "bluff") {
    const results = [...room.players.values()]
      .filter((p) => p.answer !== null && p.correct !== null)
      .map((p) => ({ correct: Boolean(p.correct), pick: typeof p.answer === "number" ? live.s.options?.[p.answer]?.en : String(p.answer) }));
    deps.recordAnswers(q.id, results);
  }
  // A question nobody was there for has not been seen; the show round is made up fresh each time.
  if (q.type !== "say" && (present_(room).length || [...room.players.values()].some((p) => p.answer !== null))) deps.markSeen(room.crew, [q.id]);
  room.sol = solve(live.s);
  room.phase = "reveal";
  pause(room, q.type === "bluff" ? BLUFF_REVEAL_MS : REVEAL_MS);
  broadcast(room);
}

/**
 * A tie at the top at the end of a game: the tied players play off one
 * "closest number" question. Not with teams, and only once a game.
 */
function startTiebreak(room: Room): boolean {
  if (room.tiebroken || room.settings.teams) return false;
  const here = present_(room);
  const top = Math.max(0, ...here.map((p) => p.score));
  const tied = here.filter((p) => p.score === top);
  if (top === 0 || tied.length < 2) return false;
  const [question] = pickRound(library(room), { cat: null, n: 1, mix: room.settings.mix, cats: room.settings.cats, types: ["num"], seen: seenBy(room), used: room.used });
  if (!question || question.type !== "num") return false;
  room.tiebroken = true;
  room.used.add(question.id);
  room.roundQs = [question];
  room.qIndex = 0;
  askQuestion(room, false, tied.map((p) => p.id));
  return true;
}

function endRound(room: Room) {
  if (lastRound(room)) return startTiebreak(room) || finish(room);
  room.phase = "scores";
  room.live = null;
  room.sol = null;
  // Halfway through a long game everyone gets a break: it waits for the host.
  if (isHalfTime(room.round, roundsOf(room.settings.questions))) room.hold = true;
  pause(room, SCORES_MS);
  broadcast(room);
}

function finish(room: Room) {
  clearTimer(room);
  room.paused = false;
  room.hold = false;
  room.pick = null;
  room.live = null;
  room.sol = null;
  room.phase = "done";
  refreshStock(room);
  broadcast(room);
}

/** Moves on as soon as everyone who is here has done their part. */
function settleIfReady(room: Room) {
  const here = present_(room);
  if (!here.length) return;
  if (room.phase === "wager" && here.every((p) => p.bet !== null)) return askQuestion(room, true);
  if (room.phase === "write" && here.every((p) => p.lie)) return openVote(room);
  const live = room.live;
  if (room.phase !== "question" || !live) return;
  if (live.mode === "all") {
    const answering = live.tiebreak ? here.filter((p) => live.tiebreak!.includes(p.id)) : here;
    if (answering.every((p) => p.answer !== null)) reveal(room);
    return;
  }
  // Buzzer: the one answering left, or nobody is left who may buzz.
  if (live.buzzBy && !here.some((p) => p.id === live.buzzBy)) return buzzMissed(room, live.buzzBy, null);
  if (!live.buzzBy && mayBuzz(room).every((p) => p.out)) reveal(room);
}

// ---- the buzzer ----

/** Who may buzz: everyone here, except a show-round prompt's judge. */
const mayBuzz = (room: Room) => present_(room).filter((p) => !(room.live?.judge && p.id === room.live.judge));

/**
 * Who judges a show-round prompt: the players take turns, host included, in
 * the order they joined, so nobody sits out more than their share. A new game
 * starts the turns one place further along.
 */
function judgeFor(room: Room): string {
  const here = present_(room);
  if (!here.length) return room.hostId;
  return here[(room.qIndex + room.game) % here.length].id;
}

/**
 * Who rules on the answer being said out loud: the prompt's judge, or the host
 * when the judge has left (and is not the one answering), so a prompt never
 * waits on someone who is gone.
 */
function rulerOf(room: Room): string | null {
  const live = room.live;
  if (!live?.judge) return null;
  if ((room.players.get(live.judge)?.streams ?? 0) > 0) return live.judge;
  return room.hostId !== live.buzzBy ? room.hostId : null;
}

function buzzMissed(room: Room, pid: string, answer: Answer | null) {
  const live = room.live;
  if (room.phase !== "question" || !live || live.buzzBy !== pid) return;
  const player = room.players.get(pid);
  if (player) {
    player.answer = answer;
    player.correct = false;
    gain(player, -(player.armed ? JOKER_PENALTY : BUZZ_PENALTY));
    player.streak = 0;
    // A wrong answer shuts the whole team out of this question.
    for (const mate of room.players.values()) if (mate.id === pid || (player.team >= 0 && mate.team === player.team)) mate.out = true;
  }
  if (typeof answer === "number" && live.s.options) live.gone.push(answer);
  live.buzzBy = null;

  // A wrong true-or-false gives the answer away; a show-round prompt stays open for the next voice.
  const optionsLeft = live.s.options ? live.s.options.length - live.gone.length : live.s.q.type === "say" ? Infinity : 1;
  const contenders = mayBuzz(room).filter((p) => !p.out);
  // One option left would give the answer away, and so does a wrong "true or false".
  if (optionsLeft <= 1 || !contenders.length) return reveal(room);

  live.stepAt = Date.now() + Math.max(live.pausedLeft, RESUME_MIN_MS);
  setTimer(room, live.stepAt - Date.now() + GRACE_MS, "step");
  broadcast(room);
}

function buzzAnswered(room: Room, player: Player, answer: Answer) {
  const live = room.live!;
  if (!judge(live.s, answer).correct) return buzzMissed(room, player.id, answer);
  player.answer = answer;
  player.correct = true;
  gain(player, scoreBuzz({ type: live.s.q.type, clue: live.clue, streak: player.streak, joker: player.armed, bonuses: room.settings.speed }));
  player.streak++;
  reveal(room);
}

// ---- actions from players ----

function applySettings(room: Room, input: Record<string, unknown>) {
  const next = { ...room.settings };
  if (TEAM_CHOICES.includes(input.teams as number)) next.teams = input.teams as number;
  if (QUESTION_CHOICES.includes(input.questions as number)) next.questions = input.questions as number;
  if (SECOND_CHOICES.includes(input.seconds as number)) next.seconds = input.seconds as number;
  if (MIX_IDS.includes(input.mix as Mix)) next.mix = input.mix as Mix;
  if (Array.isArray(input.cats)) {
    const cats = CATEGORY_IDS.filter((c) => (input.cats as unknown[]).includes(c));
    next.cats = cats.length === CATEGORY_IDS.length ? [] : cats;
  }
  if (Array.isArray(input.types)) {
    const types = QTYPES.filter((t) => (input.types as unknown[]).includes(t));
    next.types = types.length === QTYPES.length ? [] : types;
  }
  for (const flag of ["speed", "joker", "pick", "wager", "fifty", "time", "peek", "show", "mixed", "bluff"] as const) if (typeof input[flag] === "boolean") next[flag] = input[flag] as boolean;

  const teamsChanged = next.teams !== room.settings.teams;
  room.settings = next;
  if (teamsChanged) dealTeams(room, false);
  for (const p of room.players.values()) {
    giveHelps(room, p);
  }
  refreshStock(room);
}

/** Spreads the players evenly over the teams, in joining order or shuffled. */
function dealTeams(room: Room, shuffle: boolean) {
  const players = [...room.players.values()];
  if (shuffle) players.sort(() => Math.random() - 0.5);
  players.forEach((p, i) => (p.team = room.settings.teams ? i % room.settings.teams : -1));
  room.teamScores = Array.from({ length: room.settings.teams }, () => 0);
}

/** Puts the joker in play for this question, if the player has one left. */
function arm(room: Room, player: Player, wanted: unknown) {
  if (wanted !== true || player.armed || !room.settings.joker || player.jokers <= 0 || room.live?.wager) return;
  player.armed = true;
  player.jokers--;
}

function removePlayer(room: Room, player: Player) {
  room.players.delete(player.id);
  if (room.hostId === player.id) {
    const heir = [...room.players.values()].find((p) => p.streams > 0) ?? [...room.players.values()][0];
    room.hostId = heir?.id ?? "";
  }
  if (room.pick?.by === player.id) {
    // Whoever was choosing the category is gone: choose for them.
    const { choices } = room.pick;
    return openRound(room, choices[Math.floor(Math.random() * choices.length)]);
  }
  settleIfReady(room);
}

/** One move from a seated player: change settings, start, answer, react, leave. */
export function act(room: Room, body: Record<string, unknown>) {
  const player = auth(room, body.pid, body.token);
  const isHost = room.hostId === player.id;
  const live = room.live;
  const now = Date.now();
  room.touchedAt = now;

  switch (body.type) {
    case "settings": {
      if (!isHost || room.phase !== "lobby") throw new RoomError("forbidden", 403);
      applySettings(room, body);
      break;
    }
    case "team": {
      if (room.phase !== "lobby" || !room.settings.teams) throw new RoomError("forbidden", 403);
      if (!Number.isInteger(body.team) || (body.team as number) < 0 || (body.team as number) >= room.settings.teams) throw new RoomError("bad-request");
      player.team = body.team as number;
      break;
    }
    case "shuffle": {
      if (!isHost || room.phase !== "lobby" || !room.settings.teams) throw new RoomError("forbidden", 403);
      dealTeams(room, true);
      break;
    }
    case "start": {
      if (!isHost || (room.phase !== "lobby" && room.phase !== "done")) throw new RoomError("forbidden", 403);
      startGame(room);
      return;
    }
    case "lobby": {
      if (!isHost || room.phase !== "done") throw new RoomError("forbidden", 403);
      room.phase = "lobby";
      refreshStock(room);
      break;
    }
    case "stop": {
      if (!isHost || room.phase === "lobby" || room.phase === "done") throw new RoomError("forbidden", 403);
      finish(room);
      return;
    }
    case "next": {
      // The host does not have to wait out a pause.
      if (!isHost) throw new RoomError("forbidden", 403);
      if (room.paused) {
        clearTimer(room);
        carryOn(room);
      }
      return;
    }
    case "hold": {
      // The host freezes the game between questions (the pizza has arrived).
      if (!isHost) throw new RoomError("forbidden", 403);
      if (!room.paused) return;
      room.hold = !room.hold;
      room.emptyHold = false;
      if (room.hold) clearTimer(room);
      else {
        room.nextAt = now + 1500;
        setTimer(room, 1500, "goOn");
      }
      break;
    }
    case "flag": {
      // The host reports the question on the table as wrong or unclear: this crew is never asked it again.
      if (!isHost) throw new RoomError("forbidden", 403);
      if (!live || (room.phase !== "reveal" && room.phase !== "question")) return;
      deps.flagQuestion(room.crew, live.s.q.id);
      refreshStock(room);
      break;
    }
    case "pick": {
      if (room.phase !== "pick" || !room.pick) return;
      if (room.pick.by !== player.id) throw new RoomError("forbidden", 403);
      if (typeof body.cat !== "string" || !room.pick.choices.includes(body.cat)) throw new RoomError("bad-request");
      clearTimer(room);
      openRound(room, body.cat);
      return;
    }
    case "bet": {
      if (room.phase !== "wager" || player.bet !== null) return;
      if (!Number.isInteger(body.amount) || (body.amount as number) < 0 || (body.amount as number) > maxBet(player.score)) throw new RoomError("bad-request");
      player.bet = body.amount as number;
      broadcast(room);
      settleIfReady(room);
      return;
    }
    case "lang": {
      // The language this phone shows questions in. It only matters to a bluff round.
      if (typeof body.lang !== "string" || !isLang(body.lang)) throw new RoomError("bad-request");
      if ((player.lang ?? "ar") === body.lang) return;
      player.lang = body.lang;
      break;
    }
    case "lie": {
      // A made-up answer in a bluff round. One that cannot be used comes back with the reason, for another try.
      if (room.phase !== "write" || !live?.bluff || player.lie || now > live.stepAt + GRACE_MS) return;
      const lie = cleanLie(body.text);
      player.lieNote = lieProblem(lie, live.s.q, live.bluff.lang);
      if (player.lieNote) break;
      player.lie = lie;
      broadcast(room);
      settleIfReady(room);
      return;
    }
    case "lock": {
      // "Who am I?" with everyone answering: commit now, at the points the current clue pays.
      if (room.phase !== "question" || !live || live.mode !== "all" || live.s.q.type !== "who") return;
      if (player.lockedAt || now > live.stepAt + GRACE_MS) return;
      player.lockedAt = now;
      player.lockClue = live.clue;
      player.lockUntil = now + ANSWER_MS;
      arm(room, player, body.joker);
      break;
    }
    case "buzz": {
      if (room.phase !== "question" || !live || live.mode !== "buzz") return;
      if (live.buzzBy || player.out || now > live.stepAt + GRACE_MS) return;
      // Not before the question has appeared in full.
      if (now < live.openAt) return;
      // A show-round prompt's judge does not buzz on it.
      if (live.judge === player.id) return;
      live.buzzBy = player.id;
      live.pausedLeft = Math.max(0, live.stepAt - now);
      // Singing a line or naming three takes longer than picking an option.
      const ms = live.s.q.type === "tf" ? ANSWER_MS * 0.6 : live.s.q.type === "say" && live.s.q.kind !== "backwards" ? ANSWER_MS * 1.5 : ANSWER_MS;
      live.buzzUntil = now + ms;
      arm(room, player, body.joker);
      setTimer(room, ms + GRACE_MS, "buzz", player.id);
      break;
    }
    case "rule": {
      // The judge's call on a show-round answer said out loud.
      if (room.phase !== "question" || !live || live.s.q.type !== "say" || !live.buzzBy) return;
      if (rulerOf(room) !== player.id) throw new RoomError("forbidden", 403);
      if (typeof body.verdict !== "boolean") throw new RoomError("bad-request");
      const speaker = room.players.get(live.buzzBy);
      if (!speaker) return;
      if (!body.verdict) return buzzMissed(room, speaker.id, false);
      speaker.answer = true;
      speaker.correct = true;
      gain(speaker, scoreBuzz({ type: "say", streak: speaker.streak, joker: speaker.armed, bonuses: room.settings.speed }));
      speaker.streak++;
      reveal(room);
      return;
    }
    case "fifty": {
      // Takes two wrong options off this player's phone, once a game.
      if (room.phase !== "question" || !live || live.tiebreak || live.bluff || !room.settings.fifty) return;
      if (player.fifty <= 0 || player.cut.length || player.answer !== null) return;
      if (live.mode === "buzz" ? live.buzzBy !== player.id : live.s.q.type === "who" && !player.lockedAt) return;
      const cut = fiftyFifty(live.s, live.gone);
      if (!cut.length) return;
      player.cut = cut;
      player.fifty--;
      break;
    }
    case "time": {
      // Extra time, once a game: ten more seconds of your own when everyone answers, five more after your buzz.
      // (A room saved before these existed has no count: no extra time.)
      if (room.phase !== "question" || !live || live.bluff || !room.settings.time || !(player.extra > 0)) return;
      if (live.mode === "buzz") {
        if (live.buzzBy !== player.id) return;
        live.buzzUntil += EXTRA_BUZZ_MS;
        setTimer(room, live.buzzUntil - now + GRACE_MS, "buzz", player.id);
      } else {
        if (player.answer !== null || (live.tiebreak && !live.tiebreak.includes(player.id))) return;
        if (live.s.q.type === "who") {
          if (!player.lockedAt) return;
          player.lockUntil += EXTRA_MS;
        } else {
          if (now > live.stepAt + GRACE_MS) return;
          player.extraUntil = Math.max(live.stepAt, now) + EXTRA_MS;
        }
      }
      player.extra--;
      break;
    }
    case "peek": {
      // A peek, once a game: how the others who have answered so far split over the options.
      if (room.phase !== "question" || !live || !room.settings.peek || !(player.peeks > 0) || player.peeked) return;
      if (live.mode !== "all" || live.tiebreak || live.bluff || player.answer !== null) return;
      if (!live.s.options && live.s.q.type !== "tf") return;
      if (live.s.q.type === "who" && !player.lockedAt) return;
      player.peeked = true;
      player.peeks--;
      break;
    }
    case "answer": {
      if (room.phase !== "question" || !live) return;
      if (live.s.q.type === "say") return; // said out loud, and the judge rules on it
      if (live.tiebreak && !live.tiebreak.includes(player.id)) return;
      if (typeof body.answer === "number" && player.cut.includes(body.answer)) throw new RoomError("bad-request");
      if (live.mode === "buzz") {
        if (live.buzzBy !== player.id) return;
        if (!validAnswer(live.s, body.answer)) throw new RoomError("bad-request");
        if (typeof body.answer === "number" && live.gone.includes(body.answer)) throw new RoomError("bad-request");
        buzzAnswered(room, player, body.answer);
        return;
      }
      if (player.answer !== null) return;
      if (!validAnswer(live.s, body.answer)) throw new RoomError("bad-request");
      // Nobody votes for the answer they made up.
      if (live.bluff && ownOption(live, player.id) === body.answer) throw new RoomError("bad-request");
      if (live.s.q.type === "who") {
        if (!player.lockedAt || now > player.lockUntil + GRACE_MS) return;
      } else {
        if (now > Math.max(live.stepAt, player.extraUntil || 0) + GRACE_MS) return;
        if (!live.bluff) arm(room, player, body.joker);
      }
      player.answer = body.answer;
      player.answeredAt = Math.min(now, live.stepAt);
      broadcast(room);
      settleIfReady(room);
      return;
    }
    case "react": {
      if (typeof body.emoji !== "string" || !REACTIONS.includes(body.emoji)) throw new RoomError("bad-request");
      deps.react(room, player.id, body.emoji);
      return;
    }
    case "rename": {
      player.name = cleanName(body.name);
      break;
    }
    case "kick": {
      if (!isHost || body.target === player.id) throw new RoomError("forbidden", 403);
      const target = typeof body.target === "string" ? room.players.get(body.target) : undefined;
      if (!target) return;
      deps.dismiss(room, target.id);
      removePlayer(room, target);
      break;
    }
    case "leave": {
      removePlayer(room, player);
      break;
    }
    default:
      throw new RoomError("bad-request");
  }
  broadcast(room);
}

