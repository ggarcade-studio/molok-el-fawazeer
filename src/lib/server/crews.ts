import "server-only";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CrewInfo } from "../types";

// What the server remembers between game nights: which questions each crew
// (a group of friends) has already been asked. One small file per crew in
// data/crews, so a restart forgets nothing and a question does not come back
// until the library has run dry.

export const DEFAULT_CREW = "main";
const MAX_CREWS = 30;

interface Crew {
  id: string;
  name: string;
  seen: Map<string, number>; // question id → when it was asked
}

const dataDir = () => process.env.MOLOK_DATA_DIR ?? path.join(process.cwd(), "data");
const crewDir = () => path.join(dataDir(), "crews");
const crewFile = (id: string) => path.join(crewDir(), `${id}.json`);
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{1,24}$/.test(id);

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

function read(id: string): Crew | null {
  const crews = loaded();
  const hit = crews.get(id);
  if (hit) return hit;
  try {
    const data = JSON.parse(readFileSync(crewFile(id), "utf8")) as { name?: string; seen?: Record<string, number> };
    const crew: Crew = { id, name: String(data.name ?? ""), seen: new Map(Object.entries(data.seen ?? {})) };
    crews.set(id, crew);
    return crew;
  } catch {
    return null;
  }
}

function save(crew: Crew) {
  try {
    mkdirSync(crewDir(), { recursive: true });
    // Write beside the file and swap it in, so a crash mid-write cannot lose the history.
    const tmp = `${crewFile(crew.id)}.tmp`;
    writeFileSync(tmp, JSON.stringify({ name: crew.name, seen: Object.fromEntries(crew.seen) }));
    renameSync(tmp, crewFile(crew.id));
  } catch (err) {
    console.error("could not save what the crew has seen:", err);
  }
}

/** The crew with this id; an unknown or missing id means the default crew. */
export function getCrew(id: unknown): Crew {
  const wanted = validId(id) ? id : DEFAULT_CREW;
  const crew = read(wanted) ?? read(DEFAULT_CREW);
  if (crew) return crew;
  const fresh: Crew = { id: DEFAULT_CREW, name: "", seen: new Map() };
  loaded().set(DEFAULT_CREW, fresh);
  return fresh;
}

export function listCrews(): CrewInfo[] {
  let ids: string[] = [];
  try {
    ids = readdirSync(crewDir())
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .filter(validId);
  } catch {
    // nothing saved yet
  }
  if (!ids.includes(DEFAULT_CREW)) ids.unshift(DEFAULT_CREW);
  return ids
    .sort((a, b) => Number(b === DEFAULT_CREW) - Number(a === DEFAULT_CREW) || a.localeCompare(b))
    .map((id) => {
      const crew = getCrew(id);
      return { id: crew.id, name: crew.name, seen: crew.seen.size };
    });
}

export function addCrew(rawName: unknown): CrewInfo | null {
  if (typeof rawName !== "string") return null;
  const name = rawName.replace(/\s+/g, " ").trim().slice(0, 24);
  if (!name || listCrews().length >= MAX_CREWS) return null;
  const crew: Crew = { id: randomBytes(5).toString("hex"), name, seen: new Map() };
  loaded().set(crew.id, crew);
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

/** Forgets everything a crew has seen, so every question can come up again. */
export function resetCrew(crewId: unknown): boolean {
  if (!validId(crewId)) return false;
  const crew = read(crewId) ?? (crewId === DEFAULT_CREW ? getCrew(crewId) : null);
  if (!crew) return false;
  crew.seen.clear();
  save(crew);
  return true;
}
