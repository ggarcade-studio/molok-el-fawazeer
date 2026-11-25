import "server-only";
import { randomBytes } from "node:crypto";
import {
  BUZZ_PENALTY,
  fiftyFifty,
  JOKER_PENALTY,
  judge,
  maxBet,
  offerCategories,
  pickRound,
  present,
  rankClosest,
  scoreAnswer,
  scoreBuzz,
  secondsFor,
  solve,
  showRound,
  stage,
  stockOf,
  streakBonus,
  validAnswer,
  type Staged,
} from "../engine";
import {
  CATEGORY_IDS,
  DEFAULT_SETTINGS,
  FORMATS,
  JOKERS_PER_GAME,
  QUESTION_CHOICES,
  ROUND_SIZE,
  roundsOf,
  MAX_PLAYERS,
  MIX_IDS,
  QTYPES,
  REACTIONS,
  SECOND_CHOICES,
  SHOW_CATEGORY,
  TEAM_CHOICES,
  type Answer,
  type Bi,
  type Format,
  type GameSettings,
  type Mix,
  type Question,
  type RoomEvent,
  type RoomPhase,
  type RoomView,
  type Solution,
} from "../types";
import { getCrew, markSeen } from "./crews";
import { flagQuestion } from "./flags";
import { imageKey, isWarm, warm } from "./images";
import { library } from "./library";
import { recordAnswers } from "./stats";
import showPrompts from "../../data/show.json";

// Online rooms live in this server's memory. That is all a party needs: one
// Node process (your PC behind a tunnel, or any always-on host) holds every
// room, runs the clock, decides who buzzed first and keeps the answers secret
// until the reveal.
//
// It does mean rooms are lost on restart, and that the game cannot be spread
// over several serverless instances without moving this store to a database.
// What each crew has already been asked is kept on disk (see crews.ts).

export const PICK_MS = 15_000;
export const INTRO_MS = 3500;
export const WAGER_MS = 15_000;
export const REVEAL_MS = 7000;
export const SCORES_MS = 7000;
/** After buzzing (or committing to a "who am I?"), how long you have to pick an answer. */
export const ANSWER_MS = 10_000;
/** After a wrong buzz the others get at least this long. */
const RESUME_MIN_MS = 4000;
const GRACE_MS = 400;
const HOST_GRACE_MS = 15_000;
const ROOM_IDLE_MS = 3 * 60 * 60 * 1000;
const EMPTY_ROOM_MS = 10 * 60 * 1000;
const MAX_ROOMS = 500;
const MAX_SCREENS = 4;
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, they read as 1 and 0

interface Player {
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
}

/** The question on the table. */
interface Live {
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
  fx: "zoom" | "blur" | null;
  /** A tie-break: only these players answer. */
  tiebreak: string[] | null;
}

type Listener = (event: RoomEvent) => void;

interface Room {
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
  pending: (() => void) | null; // what happens when the current pause ends
  timer: ReturnType<typeof setTimeout> | null;
  listeners: Map<Listener, string>; // listener → player or screen id
  touchedAt: number;
}

// Next.js can load this module more than once (one copy per route in dev), so
// the rooms hang off globalThis to stay shared.
const store = globalThis as unknown as { __molokRooms?: Map<string, Room>; __molokSweep?: ReturnType<typeof setInterval> };
const rooms: Map<string, Room> = (store.__molokRooms ??= new Map());

if (!store.__molokSweep) {
  store.__molokSweep = setInterval(sweep, 60_000);
  store.__molokSweep.unref?.();
}

function sweep() {
  const now = Date.now();
  for (const room of rooms.values()) {
    const idle = now - room.touchedAt;
    const empty = room.listeners.size === 0;
    if (idle > ROOM_IDLE_MS || (empty && idle > EMPTY_ROOM_MS)) closeRoom(room);
  }
}

function closeRoom(room: Room) {
  if (room.timer) clearTimeout(room.timer);
  for (const listener of room.listeners.keys()) listener({ type: "gone" });
  rooms.delete(room.code);
}

const newId = () => randomBytes(9).toString("base64url");

function newCode(): string {
  for (let i = 0; i < 50; i++) {
    let code = "";
    for (let j = 0; j < 4; j++) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error("no free room code");
}

export class RoomError extends Error {
  constructor(
    public code: "not-found" | "full" | "bad-name" | "forbidden" | "bad-request" | "busy",
    public status = 400,
  ) {
    super(code);
  }
}

const seenBy = (room: Room) => getCrew(room.crew).seen;

function refreshStock(room: Room) {
  room.stock = stockOf(library(), room.settings.cats, room.settings.types, seenBy(room));
}

/** Opens an empty room for one format. Whoever joins first becomes the host. */
export function createRoom(input: { format?: unknown; crew?: unknown } = {}): string {
  if (rooms.size >= MAX_ROOMS) {
    sweep();
    if (rooms.size >= MAX_ROOMS) throw new RoomError("busy", 503);
  }
  const format: Format = FORMATS.includes(input.format as Format) ? (input.format as Format) : "all";
  const code = newCode();
  const room: Room = {
    code,
    format,
    crew: getCrew(input.crew).id,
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
    pending: null,
    timer: null,
    listeners: new Map(),
    touchedAt: Date.now(),
  };
  refreshStock(room);
  rooms.set(code, room);
  return code;
}

function getRoom(code: string): Room {
  const room = rooms.get(code.toUpperCase());
  if (!room) throw new RoomError("not-found", 404);
  return room;
}

export function roomSummary(code: string) {
  const room = getRoom(code);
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

export function joinRoom(code: string, rawName: unknown): { pid: string; token: string } {
  const room = getRoom(code);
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
    jokers: room.settings.joker ? JOKERS_PER_GAME : 0,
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
    fifty: room.settings.fifty ? 1 : 0,
    cut: [],
  };
  room.players.set(player.id, player);
  if (!room.hostId || !room.players.has(room.hostId)) room.hostId = player.id;
  room.touchedAt = Date.now();
  broadcast(room);
  return { pid: player.id, token: player.token };
}

/** A seat for a big screen (a TV or laptop that shows the game but does not play). */
export function joinScreen(code: string): { pid: string; token: string } {
  const room = getRoom(code);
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

const present_ = (room: Room) => [...room.players.values()].filter((p) => p.streams > 0);

// ---- what each player is allowed to see ----

function viewFor(room: Room, pid: string): RoomView {
  const me = room.players.get(pid);
  const live = room.live;
  const asking = room.phase === "question" && live;
  const revealed = room.phase === "reveal" && live;
  const open = Boolean(revealed) || room.phase === "scores" || room.phase === "done";

  let q = null;
  if (asking) {
    const type = live.s.q.type;
    // Options stay hidden until they are yours to pick from: in a buzzer
    // question only the player who buzzed sees them, and in "who am I?" only
    // a player who has committed to answering.
    const showOptions = live.mode === "buzz" ? live.buzzBy === pid : type === "who" ? Boolean(me?.lockedAt) : true;
    // A 50:50 takes options off this player's phone only.
    q = present(live.s, { key: live.key, mode: live.mode, showOptions, gone: [...live.gone, ...(me?.cut ?? [])], clue: live.clue, img: live.img, fx: live.fx, wager: live.wager });
  } else if (revealed) {
    q = present(live.s, { key: live.key, mode: live.mode, showOptions: true, gone: live.gone, clue: 99, img: live.img, fx: null, wager: live.wager });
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
    deadline: asking ? live.stepAt : room.deadline,
    span: asking ? live.span : room.span,
    buzz: asking && live.buzzBy ? { by: live.buzzBy, until: live.buzzUntil } : null,
    tiebreak: (asking || revealed) && live.tiebreak ? live.tiebreak : null,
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
      answered: room.phase === "wager" ? p.bet !== null : p.answer !== null || p.correct !== null,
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
      // In the show round the host judges, and only the host sees what to judge by.
      judge: asking && live.s.q.type === "say" && me && pid === room.hostId ? { key: (live.s.q.a as Bi | undefined) ?? null } : null,
    },
  };
}

function broadcast(room: Room) {
  for (const [listener, pid] of room.listeners) listener({ type: "state", state: viewFor(room, pid) });
}

// ---- live connection ----

export function subscribe(code: string, pid: string, token: string, listener: Listener): () => void {
  const room = getRoom(code);
  const screen = room.screens.get(pid) === token && token !== "";
  const player = screen ? null : auth(room, pid, token);
  room.listeners.set(listener, pid);
  room.touchedAt = Date.now();
  if (player) player.streams++;
  // Someone is back in a room that stopped because everyone had gone.
  if (player && room.emptyHold && room.pending) {
    room.emptyHold = false;
    room.hold = false;
    room.nextAt = Date.now() + 1500;
    setTimer(room, 1500, () => goOn(room));
  }
  listener({ type: "state", state: viewFor(room, pid) });
  if (player) broadcast(room);

  return () => {
    room.listeners.delete(listener);
    if (!player) return;
    player.streams = Math.max(0, player.streams - 1);
    if (!rooms.has(room.code)) return;
    // The host dropped. A page refresh comes back within seconds, so wait a
    // little before handing the room to someone who is still here.
    if (player.streams === 0 && room.hostId === player.id) {
      setTimeout(() => {
        if (!rooms.has(room.code) || player.streams > 0 || room.hostId !== player.id) return;
        const heir = [...room.players.values()].find((p) => p.streams > 0);
        if (!heir) return;
        room.hostId = heir.id;
        broadcast(room);
      }, HOST_GRACE_MS).unref?.();
    }
    // Nobody waits for a player who left.
    settleIfReady(room);
    broadcast(room);
  };
}

// ---- timers ----

function setTimer(room: Room, ms: number, fn: () => void) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = setTimeout(
    () => {
      room.timer = null;
      if (rooms.has(room.code)) fn();
    },
    Math.max(0, ms),
  );
}

function clearTimer(room: Room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
}

/** A pause the host can skip or freeze: the round intro, the reveal, the standings. */
function pause(room: Room, ms: number, then: () => void) {
  room.pending = () => {
    room.pending = null;
    room.hold = false;
    then();
  };
  room.nextAt = Date.now() + ms;
  if (room.hold) clearTimer(room);
  else setTimer(room, ms, () => goOn(room));
}

/**
 * The end of a pause: carry on, unless everyone has gone. A room nobody is
 * in waits, rather than asking questions to an empty table and using up the
 * crew's unseen ones; it picks up again when someone comes back.
 */
function goOn(room: Room) {
  if (!room.pending) return;
  if (!present_(room).length) {
    room.hold = true;
    room.emptyHold = true;
    broadcast(room);
    return;
  }
  room.pending();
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
    p.jokers = room.settings.joker ? JOKERS_PER_GAME : 0;
    p.fifty = room.settings.fifty ? 1 : 0;
    resetForQuestion(p);
    p.bet = null;
  }
  beginRound(room);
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

/** The middle round of a game of four rounds or more, when the host has the show round on. */
function isShowRound(room: Room): boolean {
  const rounds = roundsOf(room.settings.questions);
  return room.settings.show && rounds >= 4 && room.round === Math.floor(rounds / 2) && room.players.size >= 2;
}

/** A round said out loud: the host judges, everyone else buzzes. */
function openShowRound(room: Room): boolean {
  const prompts = showRound(library(), showPrompts, { game: room.game, used: room.used });
  if (prompts.length < 3) return false;
  room.pick = null;
  room.roundQs = prompts;
  room.cat = SHOW_CATEGORY.id;
  room.qIndex = -1;
  room.live = null;
  room.sol = null;
  room.phase = "intro";
  pause(room, INTRO_MS, () => nextQuestion(room));
  broadcast(room);
  return true;
}

function beginRound(room: Room) {
  if (isShowRound(room) && openShowRound(room)) return;
  const per = ROUND_SIZE;
  const choices = offerCategories(library(), { cats: room.settings.cats, types: room.settings.types, played: room.played, seen: seenBy(room), used: room.used, count: 3, per });
  if (!choices.length) return finish(room);
  const picker = room.settings.pick && room.round > 0 && choices.length > 1 && room.players.size > 1 ? lastPlace(room) : null;
  if (!picker) return openRound(room, choices[0]);
  room.phase = "pick";
  room.live = null;
  room.sol = null;
  room.pending = null;
  room.pick = { by: picker.id, choices, until: Date.now() + PICK_MS };
  room.deadline = room.pick.until;
  room.span = PICK_MS;
  setTimer(room, PICK_MS + GRACE_MS, () => openRound(room, choices[Math.floor(Math.random() * choices.length)]));
  broadcast(room);
}

function openRound(room: Room, cat: string) {
  const per = ROUND_SIZE;
  room.pick = null;
  room.roundQs = pickRound(library(), {
    cat,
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
  room.played.push(cat);
  for (const q of room.roundQs) {
    room.used.add(q.id);
    if (q.img) void warm(q.img);
  }
  room.qIndex = -1;
  room.live = null;
  room.sol = null;
  room.phase = "intro";
  pause(room, INTRO_MS, () => nextQuestion(room));
  broadcast(room);
}

function nextQuestion(room: Room) {
  room.qIndex++;
  if (room.qIndex >= room.roundQs.length) return endRound(room);

  // A photo that could not be fetched: ask something else instead.
  const planned = room.roundQs[room.qIndex];
  if (planned.img && !isWarm(planned.img)) {
    const others = (room.settings.types.length ? room.settings.types : QTYPES).filter((t) => t !== "pic");
    const [swap] = pickRound(library(), { cat: room.cat, n: 1, mix: room.settings.mix, cats: room.settings.cats, types: others, seen: seenBy(room), used: room.used });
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
    room.pending = null;
    room.phase = "wager";
    room.deadline = Date.now() + WAGER_MS;
    room.span = WAGER_MS;
    setTimer(room, WAGER_MS + GRACE_MS, () => askQuestion(room, true));
    broadcast(room);
    return;
  }
  askQuestion(room, false);
}

function askQuestion(room: Room, wager: boolean, tiebreak: string[] | null = null) {
  const q = room.roundQs[room.qIndex];
  const now = Date.now();
  // "Closest number" and "put in order" are for everyone at once, and so are the
  // wager and a tie-break. The show round is always on the buzzer: one voice at a time.
  const mode: Format = q.type === "say" ? "buzz" : room.format === "buzz" && !wager && !tiebreak && q.type !== "num" && q.type !== "order" ? "buzz" : "all";
  const span = secondsFor(q.type, room.settings.seconds) * 1000;
  const key = q.img ? imageKey(q.img) : null;
  room.live = {
    s: stage(q),
    key: `${room.game}:${room.round}:${room.qIndex}`,
    mode,
    wager,
    startedAt: now,
    clue: 0,
    stepAt: now + span,
    span,
    buzzBy: null,
    buzzUntil: 0,
    pausedLeft: 0,
    gone: [],
    img: key ? `/api/img/${key}` : null,
    fx: key ? (Math.random() < 0.5 ? "zoom" : "blur") : null,
    tiebreak,
  };
  room.sol = null;
  room.pending = null;
  for (const p of room.players.values()) resetForQuestion(p);
  room.phase = "question";
  setTimer(room, span + GRACE_MS, () => step(room));
  broadcast(room);
}

/** The clock ran out: show the next clue, or end the question. */
function step(room: Room) {
  const live = room.live;
  if (room.phase !== "question" || !live) return;
  const q = live.s.q;
  if (q.type === "who" && live.clue < (q.clues?.length ?? 1) - 1) {
    live.clue++;
    live.stepAt = Date.now() + live.span;
    setTimer(room, live.span + GRACE_MS, () => step(room));
    broadcast(room);
    return;
  }
  // Anyone who committed to a "who am I?" at the last second still gets their time to pick.
  const waiting = [...room.players.values()].filter((p) => p.lockedAt && p.answer === null && p.lockUntil > Date.now() && p.streams > 0);
  if (live.mode === "all" && waiting.length) {
    setTimer(room, Math.max(...waiting.map((p) => p.lockUntil)) - Date.now() + GRACE_MS, () => reveal(room));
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
  if (q.type !== "say" && q.type !== "num" && q.type !== "order") {
    const results = [...room.players.values()]
      .filter((p) => p.answer !== null && p.correct !== null)
      .map((p) => ({ correct: Boolean(p.correct), pick: typeof p.answer === "number" ? live.s.options?.[p.answer]?.en : String(p.answer) }));
    recordAnswers(q.id, results);
  }
  // A question nobody was there for has not been seen; the show round is made up fresh each time.
  if (q.type !== "say" && (present_(room).length || [...room.players.values()].some((p) => p.answer !== null))) markSeen(room.crew, [q.id]);
  room.sol = solve(live.s);
  room.phase = "reveal";
  pause(room, REVEAL_MS, () => (live.tiebreak ? finish(room) : nextQuestion(room)));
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
  const [question] = pickRound(library(), { cat: null, n: 1, mix: room.settings.mix, cats: room.settings.cats, types: ["num"], seen: seenBy(room), used: room.used });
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
  pause(room, SCORES_MS, () => {
    room.round++;
    beginRound(room);
  });
  broadcast(room);
}

function finish(room: Room) {
  clearTimer(room);
  room.pending = null;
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

/** Who may buzz: everyone here, except the host in the show round, who judges it. */
const mayBuzz = (room: Room) => present_(room).filter((p) => !(room.live?.s.q.type === "say" && p.id === room.hostId));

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
  setTimer(room, live.stepAt - Date.now() + GRACE_MS, () => step(room));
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
  for (const flag of ["speed", "joker", "pick", "wager", "fifty", "show"] as const) if (typeof input[flag] === "boolean") next[flag] = input[flag] as boolean;

  const teamsChanged = next.teams !== room.settings.teams;
  room.settings = next;
  if (teamsChanged) dealTeams(room, false);
  for (const p of room.players.values()) {
    p.jokers = next.joker ? JOKERS_PER_GAME : 0;
    p.fifty = next.fifty ? 1 : 0;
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

export function act(code: string, body: Record<string, unknown>) {
  const room = getRoom(code);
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
      if (room.pending) {
        clearTimer(room);
        room.pending();
      }
      return;
    }
    case "hold": {
      // The host freezes the game between questions (the pizza has arrived).
      if (!isHost) throw new RoomError("forbidden", 403);
      if (!room.pending) return;
      room.hold = !room.hold;
      room.emptyHold = false;
      if (room.hold) clearTimer(room);
      else {
        room.nextAt = now + 1500;
        setTimer(room, 1500, () => goOn(room));
      }
      break;
    }
    case "flag": {
      // The host reports the question on the table as wrong or unclear: it is never asked again.
      if (!isHost) throw new RoomError("forbidden", 403);
      if (!live || (room.phase !== "reveal" && room.phase !== "question")) return;
      flagQuestion(live.s.q.id);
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
      // The show round's judge does not buzz.
      if (live.s.q.type === "say" && isHost) return;
      live.buzzBy = player.id;
      live.pausedLeft = Math.max(0, live.stepAt - now);
      // Singing a line or naming three takes longer than picking an option.
      const ms = live.s.q.type === "tf" ? ANSWER_MS * 0.6 : live.s.q.type === "say" && live.s.q.kind !== "backwards" ? ANSWER_MS * 1.5 : ANSWER_MS;
      live.buzzUntil = now + ms;
      arm(room, player, body.joker);
      setTimer(room, ms + GRACE_MS, () => buzzMissed(room, player.id, null));
      break;
    }
    case "rule": {
      // The host's call on a show-round answer said out loud.
      if (!isHost) throw new RoomError("forbidden", 403);
      if (room.phase !== "question" || !live || live.s.q.type !== "say" || !live.buzzBy) return;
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
      if (room.phase !== "question" || !live || live.tiebreak || !room.settings.fifty) return;
      if (player.fifty <= 0 || player.cut.length || player.answer !== null) return;
      if (live.mode === "buzz" ? live.buzzBy !== player.id : live.s.q.type === "who" && !player.lockedAt) return;
      const cut = fiftyFifty(live.s, live.gone);
      if (!cut.length) return;
      player.cut = cut;
      player.fifty--;
      break;
    }
    case "answer": {
      if (room.phase !== "question" || !live) return;
      if (live.s.q.type === "say") return; // said out loud, judged by the host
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
      if (live.s.q.type === "who") {
        if (!player.lockedAt || now > player.lockUntil + GRACE_MS) return;
      } else {
        if (now > live.stepAt + GRACE_MS) return;
        arm(room, player, body.joker);
      }
      player.answer = body.answer;
      player.answeredAt = Math.min(now, live.stepAt);
      broadcast(room);
      settleIfReady(room);
      return;
    }
    case "react": {
      if (typeof body.emoji !== "string" || !REACTIONS.includes(body.emoji)) throw new RoomError("bad-request");
      for (const listener of room.listeners.keys()) listener({ type: "react", from: player.id, emoji: body.emoji });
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
      for (const [listener, pid] of room.listeners) {
        if (pid === target.id) {
          listener({ type: "gone" });
          room.listeners.delete(listener);
        }
      }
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

/** Tests only: the full question on the table, answer included. */
export function peek(code: string): { question: Question; staged: Staged } | null {
  const live = rooms.get(code.toUpperCase())?.live;
  return live ? { question: live.s.q, staged: live.s } : null;
}

