// What the game remembers between nights, in D1 (tables in cloudflare/migrations/):
// the questions each crew has seen, reported questions, and how each question
// has been answered. The same jobs as src/lib/server/crews.ts, flags.ts and
// stats.ts on the Node server, and the question library as library.ts gives it.
//
// The room rules ask for these without waiting (src/lib/server/room-engine.ts),
// so each isolate keeps a copy in memory: whoever calls into the rules first
// loads what they need (loadLibrary, loadSeen), and writes are queued and sent
// to D1 in one batch afterwards (flush).

import libraryFile from "../../src/data/library.json";
import type { CrewInfo, Difficulty, Question } from "../../src/lib/types";

export const DEFAULT_CREW = "main";
const MAX_CREWS = 30;
/** Answers a question needs before its difficulty follows the table (as src/lib/server/stats.ts). */
const MIN_ANSWERS = 12;

const ALL = (libraryFile as unknown as { questions: Question[] }).questions;
const KNOWN = new Set(ALL.map((q) => q.id));
const LABEL = new Map(ALL.map((q) => [q.id, q.d]));

/** Rows D1 reports reading and writing, from each query's own figures; read by the local load replay. */
export const d1Meter = { queries: 0, rowsRead: 0, rowsWritten: 0 };
function metered<T extends D1Result | D1Result[]>(result: T): T {
  for (const one of Array.isArray(result) ? result : [result]) {
    d1Meter.queries++;
    d1Meter.rowsRead += one.meta?.rows_read ?? 0;
    d1Meter.rowsWritten += one.meta?.rows_written ?? 0;
  }
  return result;
}

export const validCrewId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{1,24}$/.test(id);
export const isQuestion = (id: unknown): id is string => typeof id === "string" && KNOWN.has(id);

// ---- the library: every question, less the reported ones, at the difficulty each has earned ----

let flagged = new Set<string>();
let earned = new Map<string, Difficulty>();
let libraryLoadedAt = 0;
let playable: Question[] | null = null;

/** Reads the reported questions and the earned difficulties again, if this isolate's copy is older than maxAgeMs. */
export async function loadLibrary(db: D1Database, maxAgeMs: number): Promise<void> {
  if (libraryLoadedAt && Date.now() - libraryLoadedAt < maxAgeMs) return;
  const [flags, moved] = metered(await db.batch<Record<string, unknown>>([
    db.prepare("SELECT question FROM flagged"),
    db.prepare("SELECT question, earned FROM stats WHERE earned IS NOT NULL AND earned <> label"),
  ]));
  flagged = new Set(flags.results.map((row) => String(row.question)));
  earned = new Map(moved.results.map((row) => [String(row.question), Number(row.earned) as Difficulty]));
  libraryLoadedAt = Date.now();
  playable = null;
}

export function library(): Question[] {
  playable ??= ALL.filter((q) => !flagged.has(q.id)).map((q) => {
    const d = earned.get(q.id);
    return d && d !== q.d ? { ...q, d } : q;
  });
  return playable;
}

// ---- crews ----

/** What each crew has seen, as far as this isolate knows: crew → (question → when). */
const seenCache = new Map<string, { seen: Map<string, number>; at: number }>();

/** Reads what a crew has seen, if this isolate's copy is older than maxAgeMs. One row read per question seen. */
export async function loadSeen(db: D1Database, crew: string, maxAgeMs: number): Promise<Map<string, number>> {
  const hit = seenCache.get(crew);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.seen;
  const { results } = metered(await db.prepare("SELECT question, at FROM seen WHERE crew = ?").bind(crew).all<{ question: string; at: number }>());
  const seen = new Map(results.map((row) => [row.question, Number(row.at)]));
  seenCache.set(crew, { seen, at: Date.now() });
  return seen;
}

/** What a crew has seen; loadSeen must have run first. */
export function seenBy(crew: string): Map<string, number> {
  let hit = seenCache.get(crew);
  if (!hit) {
    hit = { seen: new Map(), at: 0 };
    seenCache.set(crew, hit);
  }
  return hit.seen;
}

/** The crew with this id, or the default crew when it is unknown (as getCrew on the Node server). */
export async function resolveCrew(db: D1Database, id: unknown): Promise<string> {
  if (!validCrewId(id) || id === DEFAULT_CREW) return DEFAULT_CREW;
  const { results } = metered(await db.prepare("SELECT id FROM crews WHERE id = ?").bind(id).all<{ id: string }>());
  return results[0]?.id ?? DEFAULT_CREW;
}

/**
 * Every crew, the default first. How many questions a crew has seen is only
 * counted for `counted` (the one the home page has chosen), the only count it
 * shows; counting every crew would read every row of `seen`.
 */
export async function listCrews(db: D1Database, counted: string): Promise<CrewInfo[]> {
  const { results } = metered(await db.prepare("SELECT id, name FROM crews").all<{ id: string; name: string }>());
  const crews = [{ id: DEFAULT_CREW, name: "" }, ...results.filter((c) => c.id !== DEFAULT_CREW)];
  return crews
    .sort((a, b) => Number(b.id === DEFAULT_CREW) - Number(a.id === DEFAULT_CREW) || a.id.localeCompare(b.id))
    .map((c) => ({ id: c.id, name: c.name, seen: c.id === counted ? seenBy(c.id).size : 0 }));
}

export async function addCrew(db: D1Database, rawName: unknown): Promise<CrewInfo | null> {
  if (typeof rawName !== "string") return null;
  const name = rawName.replace(/\s+/g, " ").trim().slice(0, 24);
  if (!name) return null;
  const { results } = metered(await db.prepare("SELECT COUNT(*) AS n FROM crews").all<{ n: number }>());
  if ((results[0]?.n ?? 0) + 1 >= MAX_CREWS) return null; // the default crew counts too
  const id = Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, "0")).join("");
  metered(await db.prepare("INSERT INTO crews (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, Date.now()).run());
  return { id, name, seen: 0 };
}

/** Forgets everything a crew has seen. One row written per question it had seen. */
export async function resetCrew(db: D1Database, id: unknown): Promise<boolean> {
  if (!validCrewId(id)) return false;
  if (id !== DEFAULT_CREW && (await resolveCrew(db, id)) !== id) return false;
  metered(await db.prepare("DELETE FROM seen WHERE crew = ?").bind(id).run());
  seenCache.set(id, { seen: new Map(), at: Date.now() });
  return true;
}

// ---- writes, queued while the room rules run and sent together ----

let queued: D1PreparedStatement[] = [];

export function markSeen(db: D1Database, crew: string, ids: string[]) {
  const now = Date.now();
  const seen = seenBy(crew);
  for (const id of ids) {
    seen.set(id, now);
    queued.push(db.prepare("INSERT INTO seen (crew, question, at) VALUES (?1, ?2, ?3) ON CONFLICT (crew, question) DO UPDATE SET at = excluded.at").bind(crew, id, now));
  }
}

export function flagQuestion(db: D1Database, id: string) {
  flagged.add(id);
  playable = null;
  queued.push(db.prepare("INSERT INTO flagged (question, at) VALUES (?, ?) ON CONFLICT (question) DO NOTHING").bind(id, Date.now()));
}

/** Counts answers to one question; `pick` is the chosen option's English text, for options. */
export function recordAnswers(db: D1Database, id: string, results: { correct: boolean; pick?: string }[]) {
  const label = LABEL.get(id);
  if (!results.length || label === undefined) return;
  const right = results.filter((r) => r.correct).length;
  queued.push(
    db
      .prepare(
        `INSERT INTO stats (question, n, r, label) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (question) DO UPDATE SET n = n + excluded.n, r = r + excluded.r, label = excluded.label,
           earned = CASE WHEN n + excluded.n >= ${MIN_ANSWERS} THEN
             CASE WHEN (r + excluded.r) * 10 >= (n + excluded.n) * 7 THEN 1 WHEN (r + excluded.r) * 20 >= (n + excluded.n) * 7 THEN 2 ELSE 3 END END`,
      )
      .bind(id, results.length, right, label),
  );
  const picks = new Map<string, number>();
  for (const r of results) if (r.pick !== undefined) picks.set(r.pick.slice(0, 60), (picks.get(r.pick.slice(0, 60)) ?? 0) + 1);
  for (const [pick, n] of picks) {
    queued.push(db.prepare("INSERT INTO picks (question, pick, n) VALUES (?1, ?2, ?3) ON CONFLICT (question, pick) DO UPDATE SET n = n + excluded.n").bind(id, pick, n));
  }
}

/** Sends the queued writes to D1 in one batch. */
export async function flush(db: D1Database): Promise<void> {
  if (!queued.length) return;
  const batch = queued;
  queued = [];
  try {
    metered(await db.batch(batch));
  } catch (err) {
    console.error(`could not save to D1: ${err instanceof Error ? err.message : String(err)}`);
  }
}
