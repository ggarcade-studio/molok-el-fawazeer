import { runtime, writer } from "../runtime";

// The Claude edition's reported questions: the same calls as
// src/lib/server/flags.ts, kept in one shared document (meta/flagged) so a
// question reported in any game is not asked again in any other.

const ids = new Map<string, number>();
const save = writer(() => runtime.db?.doc("meta/flagged") ?? null);

/** Follows the shared list. Resolves once it has loaded, or after 8 s without it. */
export function watchFlags(): Promise<void> {
  const db = runtime.db;
  if (!db) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(done, 8000);
    db.doc("meta/flagged").onSnapshot(
      (snap) => {
        const shared = snap.data()?.ids;
        if (shared && typeof shared === "object") {
          for (const [id, at] of Object.entries(shared as Record<string, unknown>)) if (!ids.has(id)) ids.set(id, Number(at) || 0);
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

export const isFlagged = (id: string) => ids.has(id);
export const flaggedCount = () => ids.size;

export function flagQuestion(id: string) {
  ids.set(id, Date.now());
  save({ ids: Object.fromEntries(ids) });
}
