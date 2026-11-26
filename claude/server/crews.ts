import type { CrewInfo } from "@/lib/types";
import { runtime, writer } from "../runtime";

// The Claude edition's crews: the same calls as src/lib/server/crews.ts, kept
// in the page's shared documents (crews/<id>) instead of files, so every
// friend's phone and every host sees which questions a crew has been asked.
//
// Each page keeps a copy that follows the shared documents live. When two
// pages save the same crew, what both have seen is kept (a question seen on
// either counts as seen), except what a "start over" cleared.

export const DEFAULT_CREW = "main";
const MAX_CREWS = 30;

interface Crew {
  id: string;
  name: string;
  seen: Map<string, number>; // question id → when it was asked
  resetAt: number; // when the crew last started over
}

const crews = new Map<string, Crew>();
const savers = new Map<string, (body: Record<string, unknown>) => void>();
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{1,24}$/.test(id);

function save(crew: Crew) {
  if (!runtime.db) return;
  let saveIt = savers.get(crew.id);
  if (!saveIt) {
    const path = `crews/${crew.id}`;
    saveIt = writer(() => runtime.db?.doc(path) ?? null);
    savers.set(crew.id, saveIt);
  }
  saveIt({ name: crew.name, resetAt: crew.resetAt, seen: Object.fromEntries(crew.seen) });
}

/** Folds a crew document from the shared store into this page's copy. */
function merge(id: string, data: Record<string, unknown>) {
  const resetAt = Number(data.resetAt) || 0;
  const remote = data.seen && typeof data.seen === "object" ? (data.seen as Record<string, unknown>) : {};
  let crew = crews.get(id);
  if (!crew) {
    crew = { id, name: "", seen: new Map(), resetAt: 0 };
    crews.set(id, crew);
  }
  if (typeof data.name === "string" && data.name) crew.name = data.name.slice(0, 24);
  if (resetAt > crew.resetAt) {
    crew.resetAt = resetAt;
    for (const [q, at] of crew.seen) if (at <= resetAt) crew.seen.delete(q);
  }
  for (const [q, at] of Object.entries(remote)) {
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
          if (data && validId(doc.id)) merge(doc.id, data);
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

/** The crew with this id; an unknown or missing id means the default crew. */
export function getCrew(id: unknown): Crew {
  const wanted = validId(id) ? id : DEFAULT_CREW;
  const crew = crews.get(wanted) ?? crews.get(DEFAULT_CREW);
  if (crew) return crew;
  const fresh: Crew = { id: DEFAULT_CREW, name: "", seen: new Map(), resetAt: 0 };
  crews.set(DEFAULT_CREW, fresh);
  return fresh;
}

export function listCrews(): CrewInfo[] {
  const ids = [...crews.keys()];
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
  const id = Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, "0")).join("");
  const crew: Crew = { id, name, seen: new Map(), resetAt: 0 };
  crews.set(id, crew);
  save(crew);
  return { id, name, seen: 0 };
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
  const crew = crews.get(crewId) ?? (crewId === DEFAULT_CREW ? getCrew(crewId) : null);
  if (!crew) return false;
  crew.seen.clear();
  crew.resetAt = Date.now();
  save(crew);
  return true;
}
