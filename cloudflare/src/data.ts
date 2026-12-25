// What the game remembers between nights, in D1 (tables in cloudflare/migrations/):
// the questions each crew has seen and the ones it reported, and how each question
// has been answered. The same jobs as src/lib/server/crews.ts, flags.ts and
// stats.ts on the Node server, and the question library as library.ts gives it.
//
// The room rules ask for these without waiting (src/lib/server/room-engine.ts),
// so each isolate keeps a copy in memory: whoever calls into the rules first
// loads what they need (loadLibrary, loadSeen), and writes are queued and sent
// to D1 in one batch afterwards (flush).

import libraryFile from "../../src/data/library.json";
import { isCrewId, newCrewId } from "../../src/lib/crew-id";
import { withoutFlagged } from "../../src/lib/engine";
import type { CrewInfo, Difficulty, Question } from "../../src/lib/types";

/** Named crews the database holds at most, so a script cannot fill it by making them. */
const MAX_CREWS = 20_000;
/** Crews this isolate keeps in memory; the one used longest ago makes room, and is read again next time. */
const MAX_LOADED = 60;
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

export const isQuestion = (id: unknown): id is string => typeof id === "string" && KNOWN.has(id);

// ---- the library: every question, less those taken out of play, at the difficulty each has earned ----

let flagged = new Set<string>();
let earned = new Map<string, Difficulty>();
let libraryLoadedAt = 0;
let playable: Question[] | null = null;

/** Reads the questions taken out of play and the earned difficulties again, if this isolate's copy is older than maxAgeMs. */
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

interface Crew {
  /** Question → when this crew was asked it. */
  seen: Map<string, number>;
  /** Question → when this crew reported it. */
  flagged: Map<string, number>;
  at: number;
}

/** What this isolate knows of each crew, the one used last at the end. */
const crewCache = new Map<string, Crew>();

function keep(id: string, crew: Crew): Crew {
  crewCache.delete(id);
  crewCache.set(id, crew);
  if (crewCache.size > MAX_LOADED) crewCache.delete(crewCache.keys().next().value!);
  return crew;
}

/** Reads what a crew has seen and reported, if this isolate's copy is older than maxAgeMs. One row read per question. */
export async function loadCrew(db: D1Database, id: string, maxAgeMs: number): Promise<Crew> {
  const hit = crewCache.get(id);
  // (One made by a write alone, at 0, has only what was written.)
  if (hit?.at && Date.now() - hit.at < maxAgeMs) return keep(id, hit);
  type Row = { question: string; at: number };
  const asked = db.prepare("SELECT question, at FROM seen WHERE crew = ?").bind(id);
  const reported = db.prepare("SELECT question, at FROM crew_flags WHERE crew = ?").bind(id);
  let rows: Row[][];
  try {
    rows = metered(await db.batch<Row>([asked, reported])).map((one) => one.results);
  } catch (err) {
    // A database that has not had migration 0002 yet: the game goes on, without what crews reported.
    if (!String(err).includes("crew_flags")) throw err;
    console.error("no crew_flags table: apply the D1 migrations");
    rows = [metered(await asked.all<Row>()).results, []];
  }
  const [seen, flagged] = rows.map((list) => new Map(list.map((row) => [row.question, Number(row.at)])));
  return keep(id, { seen, flagged, at: Date.now() });
}

/** What this isolate knows of a crew; loadCrew must have run first. */
const crewOf = (id: string): Crew => crewCache.get(id) ?? keep(id, { seen: new Map(), flagged: new Map(), at: 0 });

export const seenBy = (crew: string) => crewOf(crew).seen;

/** The questions a crew may be asked: those in play, less the ones it reported. */
export const libraryFor = (crew: string): Question[] => withoutFlagged(library(), crewOf(crew).flagged);

/**
 * The crews a phone has the codes of. How many questions a crew has seen is only
 * counted for `counted` (the one the page has chosen), the only count it shows;
 * counting the others would read every row they have in `seen`.
 */
export async function crewsWith(db: D1Database, ids: string[], counted: string): Promise<CrewInfo[]> {
  if (!ids.length) return [];
  const { results } = metered(await db.prepare(`SELECT id, name FROM crews WHERE id IN (${ids.map(() => "?").join(", ")})`).bind(...ids).all<{ id: string; name: string }>());
  const names = new Map(results.map((row) => [row.id, row.name]));
  return ids.map((id) => ({ id, name: names.get(id) ?? "", seen: id === counted ? seenBy(id).size : 0 }));
}

export async function addCrew(db: D1Database, rawName: unknown): Promise<CrewInfo | null> {
  if (typeof rawName !== "string") return null;
  const name = rawName.replace(/\s+/g, " ").trim().slice(0, 24);
  if (!name) return null;
  const { results } = metered(await db.prepare("SELECT COUNT(*) AS n FROM crews").all<{ n: number }>());
  if ((results[0]?.n ?? 0) >= MAX_CREWS) return null;
  const id = newCrewId();
  metered(await db.prepare("INSERT INTO crews (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, Date.now()).run());
  return { id, name, seen: 0 };
}

/** Forgets everything a crew has seen (but not the questions it reported). One row written per question it had seen. */
export async function resetCrew(db: D1Database, id: unknown): Promise<boolean> {
  if (!isCrewId(id)) return false;
  metered(await db.prepare("DELETE FROM seen WHERE crew = ?").bind(id).run());
  crewCache.delete(id);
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

/** A crew reported a question: it is not asked it again. */
export function flagQuestion(db: D1Database, crew: string, id: string) {
  const now = Date.now();
  crewOf(crew).flagged.set(id, now);
  queued.push(db.prepare("INSERT INTO crew_flags (crew, question, at) VALUES (?, ?, ?) ON CONFLICT (crew, question) DO NOTHING").bind(crew, id, now));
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
    // A batch is all or nothing: one write that cannot be made must not take the others with it.
    if (batch.length > 1) for (const one of batch) await one.run().then(metered, () => {});
  }
}
