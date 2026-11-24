import "server-only";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

// Questions the players reported as wrong or unclear. A reported question is
// never asked again, in any room; the list is kept in data/flagged.json so it
// can be fixed or dropped from its pack (scripts/drop-questions.mjs --flagged).

const file = () => path.join(process.env.MOLOK_DATA_DIR ?? path.join(process.cwd(), "data"), "flagged.json");
const store = globalThis as unknown as { __molokFlags?: { file: string; ids: Map<string, number> } };

function load(): Map<string, number> {
  if (store.__molokFlags?.file !== file()) {
    let ids = new Map<string, number>();
    try {
      ids = new Map(Object.entries(JSON.parse(readFileSync(file(), "utf8")) as Record<string, number>));
    } catch {
      // nothing reported yet
    }
    store.__molokFlags = { file: file(), ids };
  }
  return store.__molokFlags.ids;
}

export const isFlagged = (id: string) => load().has(id);
export const flaggedCount = () => load().size;

export function flagQuestion(id: string) {
  const ids = load();
  ids.set(id, Date.now());
  try {
    mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(ids), null, 1));
    renameSync(tmp, file());
  } catch (err) {
    console.error("could not save the reported question:", err);
  }
}
