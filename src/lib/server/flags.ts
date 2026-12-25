import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";

// Questions whoever runs the server has taken out of play for everyone, without
// waiting for a new library: data/flagged.json, {"question id": when}. Nothing
// in the game writes to it. What a crew reports during a game is kept with the
// crew (crews.ts) and only that crew stops being asked it.

const file = () => path.join(process.env.MOLOK_DATA_DIR ?? path.join(process.cwd(), "data"), "flagged.json");
const store = globalThis as unknown as { __molokFlags?: { file: string; ids: Set<string> } };

function load(): Set<string> {
  if (store.__molokFlags?.file !== file()) {
    let ids = new Set<string>();
    try {
      ids = new Set(Object.keys(JSON.parse(readFileSync(file(), "utf8")) as Record<string, number>));
    } catch {
      // nothing taken out
    }
    store.__molokFlags = { file: file(), ids };
  }
  return store.__molokFlags.ids;
}

export const isFlagged = (id: string) => load().has(id);
export const flaggedCount = () => load().size;
