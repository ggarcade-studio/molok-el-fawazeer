import categories from "@/data/categories.json";
import type { LieProblem } from "./bluff";

export type Lang = "ar" | "en";
export const LANGS: Lang[] = ["ar", "en"];
export const isLang = (v: string): v is Lang => v === "ar" || v === "en";

/** A piece of text in both languages. */
export interface Bi {
  ar: string;
  en: string;
}

// ---- the library ----

export interface Category {
  id: string;
  group: "arab" | "world";
  icon: string;
  ar: string;
  en: string;
}
export const CATEGORIES = categories as Category[];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
/** The topics folded into a few groups, for choosing them in the lobby. Every topic is in one group. */
export interface TopicGroup extends Bi {
  id: string;
  icon: string;
  cats: string[];
}
export const TOPIC_GROUPS: TopicGroup[] = [
  { id: "sport", icon: "⚽", ar: "رياضة", en: "Sport", cats: ["a-football", "w-football", "w-sport"] },
  { id: "screen", icon: "🎬", ar: "أفلام ومزيكا وألعاب", en: "Screen, music & games", cats: ["a-film", "a-tv", "a-music", "w-film", "w-tv", "w-music", "w-cartoon", "w-games"] },
  { id: "places", icon: "🏺", ar: "تاريخ وجغرافيا", en: "History & geography", cats: ["a-history", "a-pharaohs", "a-geo", "w-history", "w-geo", "w-flags"] },
  { id: "science", icon: "🔬", ar: "علوم وحيوانات وفضاء", en: "Science, animals & space", cats: ["w-science", "w-animals", "w-space", "w-body"] },
  { id: "life", icon: "🍲", ar: "أكل وحياة يومية", en: "Food & daily life", cats: ["a-food", "w-food", "a-life", "a-ramadan", "a-proverbs", "w-brands", "w-cars"] },
  { id: "culture", icon: "🧩", ar: "ثقافة وألغاز", en: "Culture & riddles", cats: ["w-riddles", "w-general", "w-art", "w-myths", "w-words"] },
];
/** The show round is a round of its own, not a topic in the library. */
export const SHOW_CATEGORY: Category = { id: "x-show", group: "world", icon: "🎤", ar: "جولة الشو", en: "Show round" };
/** A mixed round: five questions, each on a different topic. */
export const MIX_CATEGORY: Category = { id: "x-mix", group: "world", icon: "🍹", ar: "جولة كوكتيل", en: "Mixed round" };
/** The bluff round: everyone makes an answer up, then looks for the real one. */
export const BLUFF_CATEGORY: Category = { id: "x-bluff", group: "world", icon: "🤥", ar: "جولة الفبركة", en: "Bluff round" };
const SPECIAL = [SHOW_CATEGORY, MIX_CATEGORY, BLUFF_CATEGORY];
export const categoryOf = (id: string | null) => CATEGORIES.find((c) => c.id === id) ?? SPECIAL.find((c) => c.id === id) ?? null;

/**
 * The ways of asking:
 *  mc     pick one of four            tf     true or false
 *  num    closest number wins         order  put four things in order
 *  odd    find the odd one out        who    "who am I?", clues one at a time
 *  fill   complete the proverb/title  emoji  a title spelled in emoji
 *  pic    name what is in a photo
 *  say    the show round: buzz, say it out loud, a player judges
 *         (not in the library; made up fresh for each game)
 *  bluff  the bluff round: write a false answer, then vote for the real one
 *         (a library question of four choices or a gap, asked another way)
 */
export type QType = "mc" | "tf" | "num" | "order" | "odd" | "who" | "fill" | "emoji" | "pic" | "say" | "bluff";
export const QTYPES: QType[] = ["mc", "pic", "tf", "fill", "odd", "who", "num", "order", "emoji"];
/** Types answered by picking one of four options. */
export const OPTION_TYPES: QType[] = ["mc", "odd", "who", "fill", "emoji", "pic"];
export const isOptionType = (type: QType) => OPTION_TYPES.includes(type);

export type Difficulty = 1 | 2 | 3;

/** One question as the library stores it, answer included. Never sent to a browser mid-question. */
export interface Question {
  id: string;
  cat: string;
  d: Difficulty;
  type: QType;
  q?: Bi;
  a?: Bi | boolean | number;
  x?: Bi[];
  note?: Bi;
  why?: Bi;
  unit?: Bi;
  items?: (Bi & { v: string })[];
  clues?: Bi[];
  emoji?: string;
  img?: string;
  /** Picture questions: good spots to start zoomed in on, [x, y] in percent of the photo (scripts/photo-spots.mjs). */
  spots?: [number, number][];
  /** Picture questions: what is in the photo (singer, city, flag…). Show round: backwards, song or three. */
  kind?: string;
  /** Show round: the word or category shown big on the card. */
  big?: Bi;
  /** Questions of one shape ("which country is this brand from?") share a name, and a round asks one of them at most. */
  set?: string;
  src: { wiki: string; title: string; rev?: number }[];
  at?: string;
}

/** What a player sends back: an option's position, true/false, a number, or an order. */
export type Answer = number | boolean | number[];

// ---- a game ----

/** all: everyone answers on their own phone against the clock. buzz: first to buzz answers. */
export type Format = "all" | "buzz";
export const FORMATS: Format[] = ["all", "buzz"];

/** Every round is five questions on one topic. */
export const ROUND_SIZE = 5;
/** How many questions a game asks: two to twenty rounds. */
export const QUESTION_CHOICES = [10, 20, 30, 40, 50, 60, 80, 100];
export const roundsOf = (questions: number) => Math.max(1, Math.round(questions / ROUND_SIZE));
/** In a long game every help tool comes back: a set of them for every 40 questions. */
export const helpSets = (questions: number) => Math.max(1, Math.ceil(questions / 40));
/** A game this many rounds long stops for a break halfway. */
export const BREAK_ROUNDS = 12;
export const isHalfTime = (round: number, rounds: number) => rounds >= BREAK_ROUNDS && round + 1 === Math.floor(rounds / 2);
/** About how long a game of this many questions takes, in minutes. */
export const minutesFor = (questions: number) => Math.round((questions * 1.15) / 5) * 5;

/** How hard the questions run. Each is the difficulty of the five questions in a round, in order. */
export type Mix = "easy" | "normal" | "hard";
export const MIXES: Record<Mix, Difficulty[]> = {
  easy: [1, 1, 1, 2, 2],
  normal: [1, 1, 2, 2, 3],
  hard: [1, 2, 2, 3, 3],
};
export const MIX_IDS: Mix[] = ["easy", "normal", "hard"];

export interface GameSettings {
  teams: number; // 0 = everyone for themselves, otherwise 2 to 4 teams
  questions: number; // one of QUESTION_CHOICES
  seconds: number; // for a four-option question; other types scale from it
  mix: Mix;
  cats: string[]; // empty = every category
  types: QType[]; // empty = every way of asking
  speed: boolean; // speed and streak bonuses
  joker: boolean; // two doubles per player
  pick: boolean; // last place picks the next category
  wager: boolean; // secret bet on the last question
  fifty: boolean; // one 50:50 per player per game (more in a long one, see helpSets)
  time: boolean; // one "extra time" per player per game
  peek: boolean; // one peek at how the others answered, per player per game
  show: boolean; // a show round said out loud, the players taking turns to judge, in games of 20 questions or more
  mixed: boolean; // a round where every question is on a different topic, in games of 30 questions or more
  bluff: boolean; // a round where everyone makes answers up and votes for the real one, in games of 20 questions or more
}

export const DEFAULT_SETTINGS: GameSettings = {
  teams: 0,
  questions: 20,
  seconds: 20,
  mix: "normal",
  cats: [],
  types: [],
  speed: true,
  joker: true,
  pick: true,
  wager: true,
  fifty: true,
  time: true,
  peek: true,
  show: true,
  mixed: true,
  bluff: true,
};
export const SECOND_CHOICES = [15, 20, 30];
export const TEAM_CHOICES = [0, 2, 3, 4];
export const MAX_PLAYERS = 10;
export const JOKERS_PER_GAME = 2;
/** "Extra time": this much more for one player when everyone answers, and this much more after a buzz. */
export const EXTRA_MS = 10_000;
export const EXTRA_BUZZ_MS = 5000;
/** A one-phone game is dealt this many questions at a time at most (see src/lib/deal.ts). */
export const DEAL_PART = 60;

/** Team colours and names. Mint and tomato are kept for right and wrong. */
export const TEAMS: { color: string; ar: string; en: string }[] = [
  { color: "#ffc42e", ar: "الدهبي", en: "Gold" },
  { color: "#62ccf2", ar: "السماوي", en: "Sky" },
  { color: "#c9a3ff", ar: "البنفسجي", en: "Violet" },
  { color: "#ff86cf", ar: "الوردي", en: "Pink" },
];

// ---- a question on its way to a browser ----

export interface PublicQuestion {
  /** Changes with every question asked; ties a screen to one question. */
  key: string;
  id: string;
  cat: string;
  d: Difficulty;
  type: QType;
  /** How this question is played: everyone answers, or first to buzz. */
  mode: Format;
  text: Bi | null;
  /** The four options, shuffled. Null while they are hidden from this player. */
  options: Bi[] | null;
  /** Options already ruled out by a wrong buzz. */
  gone: number[];
  /** Things to put in order, shuffled. */
  items: Bi[] | null;
  /** "Who am I?" clues shown so far. */
  clues: Bi[];
  clueCount: number;
  emoji: string | null;
  img: string | null;
  /** Where a photo starts zoomed in before it pulls out with the clock, in percent of the photo. The same on every phone. */
  spot: { x: number; y: number } | null;
  /** Show the picture whole (a flag), not cropped to fill the frame. */
  whole: boolean;
  /** Show round: what kind of prompt, and the word or category shown big. */
  kind: string | null;
  big: Bi | null;
  unit: Bi | null;
  /** Points on offer right now. */
  points: number;
  /** The last question, with everyone's secret bet riding on it. */
  wager: boolean;
}

/** The answer, sent only once the question is over. */
export interface Solution {
  right: Answer;
  text: Bi;
  note: Bi | null;
  /** For "put in order": the value of each item, in the order the items were shown. */
  values: string[] | null;
  clues: Bi[] | null;
  src: { wiki: string; title: string }[];
}

// ---- an online room, as sent to each player ----

/** write: a bluff question is up and everyone is making an answer up; the vote is a "question". */
export type RoomPhase = "lobby" | "pick" | "intro" | "wager" | "write" | "question" | "reveal" | "scores" | "done";

export interface RoomPlayerView {
  id: string;
  name: string;
  color: number;
  team: number; // -1 without teams
  score: number;
  streak: number;
  online: boolean;
  answered: boolean;
  /** Buzzed wrong on this question and cannot buzz again. */
  out: boolean;
  // filled in at the reveal
  answer: Answer | null;
  correct: boolean | null;
  delta: number;
  joker: boolean;
  rank: number | null; // closest-number questions
}

export interface RoomView {
  code: string;
  format: Format;
  phase: RoomPhase;
  you: string; // empty on a big screen
  role: "player" | "screen";
  hostId: string;
  settings: GameSettings;
  /** Questions that fit the settings, and how many of them this crew has not seen. */
  stock: { total: number; fresh: number };
  round: number; // 0-based
  rounds: number;
  qIndex: number; // within the round
  perRound: number;
  cat: string | null;
  pick: { by: string; choices: string[]; until: number } | null;
  q: PublicQuestion | null;
  sol: Solution | null;
  /** When the clock (or the current clue) runs out, and how long it started at. */
  deadline: number;
  span: number;
  /** Buzzer games: who is answering now, and until when. */
  buzz: { by: string; until: number } | null;
  /** A tie at the top: the players playing it off. */
  tiebreak: string[] | null;
  /** A show-round prompt: who judges it, the one player who sees its answer and does not buzz on it. */
  judge: string | null;
  /** A buzzer question appearing a word at a time, on the server's clock: the buzzer opens at `until`. */
  reading: { from: number; until: number } | null;
  /** A bluff question: the language all its answers are in and, at the reveal, who made each option up (nobody: the real one, or the game's own). */
  bluff: { lang: Lang; authors: string[][] | null } | null;
  nextAt: number;
  hold: boolean;
  now: number;
  players: RoomPlayerView[];
  teamScores: number[] | null;
  yours: {
    answer: Answer | null;
    /** "Who am I?": committed to answering, the options are open. */
    locked: boolean;
    lockUntil: number;
    armed: boolean;
    jokers: number;
    bet: number | null;
    maxBet: number;
    /** 50:50s left, and the options this one removed for you. */
    fifty: number;
    cut: number[];
    /** "Extra time" left this game, and this player's own deadline once it is used on this question. */
    extra: number;
    extraUntil: number;
    /** Peeks left this game, and once used on this question how the others' answers so far split: one count per option (true then false for true or false). */
    peeks: number;
    peek: number[] | null;
    /** A show-round prompt's judge sees the answer to judge by, if there is one. */
    judge: { key: Bi | null } | null;
    /** The question language the server knows for this phone; a bluff round is played in the one most of the room reads. */
    lang: Lang;
    /** A bluff question: the answer you made up, what was wrong with the last try, and which option it became. */
    lie: string | null;
    lieNote: LieProblem | null;
    own: number | null;
  };
}

export type RoomEvent =
  | { type: "state"; state: RoomView }
  | { type: "react"; from: string; emoji: string }
  | { type: "gone" };

export const REACTIONS = ["😂", "🔥", "😱", "👑", "يا حلاوة!", "حرام عليك!", "عاش!", "يا خسارة!"];

/** A crew: the group of friends whose seen questions the server remembers. */
export interface CrewInfo {
  id: string;
  name: string;
  seen: number;
}
