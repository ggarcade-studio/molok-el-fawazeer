import "server-only";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isCrewId, newCrewId } from "../crew-id";
import type { CrewInfo } from "../types";

// What the server remembers between game nights: which questions each crew
// (a group of friends) has already been asked, and which ones it reported as
// wrong. One small file per crew in data/crews, so a restart forgets nothing
// and a question does not come back until the library has run dry.
//
// A crew is private: its id is a random code (crew-id.ts), and only someone who
// has the code can see it, play as it or start it over. There is no list of
// crews to ask for, and no crew that everyone shares.

interface Crew {
  id: string;
  name: string;
  seen: Map<string, number>; // question id → when it was asked
  flagged: Map<string, number>; // question id → when this crew reported it
}

const dataDir = () => process.env.MOLOK_DATA_DIR ?? path.join(process.cwd(), "data");
const crewDir = () => path.join(dataDir(), "crews");
const crewFile = (id: string) => path.join(crewDir(), `${id}.json`);
/** Crews kept in memory; the one used longest ago makes room, and is read from its file next time. */
const MAX_LOADED = 200;

// Loaded crews stay in memory; globalThis keeps one copy across Next's module reloads.
const store = globalThis as unknown as { __molokCrews?: Map<string, Crew>; __molokCrewDir?: string };

function loaded(): Map<string, Crew> {
  // A different data folder (tests use a fresh one each) starts from scratch.
  if (store.__molokCrewDir !== crewDir()) {
    store.__molokCrewDir = crewDir();
    store.__molokCrews = new Map();
  }
  return (store.__molokCrews ??= new Map());
}

function keep(crew: Crew): Crew {
  const crews = loaded();
  crews.delete(crew.id);
  crews.set(crew.id, crew);
  if (crews.size > MAX_LOADED) crews.delete(crews.keys().next().value!);
  return crew;
}

function save(crew: Crew) {
  try {
    mkdirSync(crewDir(), { recursive: true });
    // Write beside the file and swap it in, so a crash mid-write cannot lose the history.
    const tmp = `${crewFile(crew.id)}.tmp`;
    writeFileSync(tmp, JSON.stringify({ name: crew.name, seen: Object.fromEntries(crew.seen), ...(crew.flagged.size && { flagged: Object.fromEntries(crew.flagged) }) }));
    renameSync(tmp, crewFile(crew.id));
  } catch (err) {
    console.error("could not save what the crew has seen:", err);
  }
}

/** The crew with this code. One nobody has played as yet has seen nothing; a code that is not one gets a new crew. */
export function getCrew(id: unknown): Crew {
  const wanted = isCrewId(id) ? id : newCrewId();
  const hit = loaded().get(wanted);
  if (hit) return keep(hit);
  try {
    const data = JSON.parse(readFileSync(crewFile(wanted), "utf8")) as { name?: string; seen?: Record<string, number>; flagged?: Record<string, number> };
    return keep({ id: wanted, name: String(data.name ?? ""), seen: new Map(Object.entries(data.seen ?? {})), flagged: new Map(Object.entries(data.flagged ?? {})) });
  } catch {
    return keep({ id: wanted, name: "", seen: new Map(), flagged: new Map() });
  }
}

/** The crews a phone has the codes of. */
export const crewsWith = (ids: string[]): CrewInfo[] =>
  ids.map((id) => {
    const crew = getCrew(id);
    return { id: crew.id, name: crew.name, seen: crew.seen.size };
  });

/** Has anyone made, or played as, a crew with this code? A mistyped code is one nobody has. */
export function crewExists(id: string): boolean {
  const crew = getCrew(id);
  return Boolean(crew.name) || crew.seen.size > 0;
}

export function addCrew(rawName: unknown): CrewInfo | null {
  if (typeof rawName !== "string") return null;
  const name = rawName.replace(/\s+/g, " ").trim().slice(0, 24);
  if (!name) return null;
  const crew = keep({ id: newCrewId(), name, seen: new Map(), flagged: new Map() });
  save(crew);
  return { id: crew.id, name: crew.name, seen: 0 };
}

/** Remembers that a crew has been asked these questions. */
export function markSeen(crewId: string, ids: string[]) {
  const crew = getCrew(crewId);
  const now = Date.now();
  for (const id of ids) crew.seen.set(id, now);
  save(crew);
}

/** A crew reported a question as wrong or unclear: it is not asked it again. */
export function flagQuestion(crewId: string, id: string) {
  const crew = getCrew(crewId);
  crew.flagged.set(id, Date.now());
  save(crew);
}

/** Forgets everything a crew has seen, so every question can come up again (but not the ones it reported). */
export function resetCrew(crewId: unknown): boolean {
  if (!isCrewId(crewId)) return false;
  const crew = getCrew(crewId);
  crew.seen.clear();
  save(crew);
  return true;
}
