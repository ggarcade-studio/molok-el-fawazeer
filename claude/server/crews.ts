import { isCrewId, newCrewId } from "@/lib/crew-id";
import type { CrewInfo } from "@/lib/types";
import { runtime, writer } from "../runtime";

// The Claude edition's crews: the same calls as src/lib/server/crews.ts, kept
// in the page's shared documents (crews/<id>) instead of files, so every
// friend's phone and every host sees which questions a crew has been asked.
//
// Each page keeps a copy that follows the shared documents live. When two
// pages save the same crew, what both have seen is kept (a question seen on
// either counts as seen), except what a "start over" cleared.

// A crew is known by its code alone: no screen lists the others.

interface Crew {
  id: string;
  name: string;
  seen: Map<string, number>; // question id → when it was asked
  flagged: Map<string, number>; // question id → when this crew reported it
  resetAt: number; // when the crew last started over
}

const crews = new Map<string, Crew>();
const savers = new Map<string, (body: Record<string, unknown>) => void>();

function save(crew: Crew) {
  if (!runtime.db) return;
  let saveIt = savers.get(crew.id);
  if (!saveIt) {
    const path = `crews/${crew.id}`;
    saveIt = writer(() => runtime.db?.doc(path) ?? null);
    savers.set(crew.id, saveIt);
  }
  saveIt({ name: crew.name, resetAt: crew.resetAt, seen: Object.fromEntries(crew.seen), flagged: Object.fromEntries(crew.flagged) });
}

/** Folds a crew document from the shared store into this page's copy. */
function merge(id: string, data: Record<string, unknown>) {
  const resetAt = Number(data.resetAt) || 0;
  const entries = (value: unknown) => (value && typeof value === "object" ? Object.entries(value as Record<string, unknown>) : []);
  let crew = crews.get(id);
  if (!crew) {
    crew = { id, name: "", seen: new Map(), flagged: new Map(), resetAt: 0 };
    crews.set(id, crew);
  }
  if (typeof data.name === "string" && data.name) crew.name = data.name.slice(0, 24);
  if (resetAt > crew.resetAt) {
    crew.resetAt = resetAt;
    for (const [q, at] of crew.seen) if (at <= resetAt) crew.seen.delete(q);
  }
  for (const [q, at] of entries(data.flagged)) if (!crew.flagged.has(q)) crew.flagged.set(q, Number(at) || 0);
  for (const [q, at] of entries(data.seen)) {
    const when = Number(at);
    if (when > crew.resetAt && !crew.seen.has(q)) crew.seen.set(q, when);
  }
}

/** Follows the shared crews. Resolves once they have loaded, or after 8 s without them. */
export function watchCrews(): Promise<void> {
  const db = runtime.db;
  if (!db) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(done, 8000);
    db.collection("crews").onSnapshot(
      (snap) => {
        for (const doc of snap.docs) {
          const data = doc.data();
          if (data && isCrewId(doc.id)) merge(doc.id, data);
        }
        if (!snap.metadata.fromCache) {
          clearTimeout(timer);
          done();
        }
      },
      () => {
        clearTimeout(timer);
        done();
      },
    );
  });
}

/** The crew with this code. One nobody has played as yet has seen nothing; a code that is not one gets a new crew. */
export function getCrew(id: unknown): Crew {
  const wanted = isCrewId(id) ? id : newCrewId();
  let crew = crews.get(wanted);
  if (!crew) {
    crew = { id: wanted, name: "", seen: new Map(), flagged: new Map(), resetAt: 0 };
    crews.set(wanted, crew);
  }
  return crew;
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
  const crew = getCrew(newCrewId());
  crew.name = name;
  save(crew);
  return { id: crew.id, name, seen: 0 };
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
  crew.resetAt = Date.now();
  save(crew);
  return true;
}
