import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { addCrew, DEFAULT_CREW, getCrew, listCrews, markSeen, resetCrew } from "@/lib/server/crews";

// What the server remembers between game nights. Tests write to a throwaway
// folder (MOLOK_DATA_DIR, set in tests/setup.ts).

const file = (id: string) => path.join(process.env.MOLOK_DATA_DIR!, "crews", `${id}.json`);
/** Forgets everything held in memory, as a restarted server would. */
const restart = () => {
  (globalThis as unknown as { __molokCrews?: unknown }).__molokCrews = undefined;
};

beforeEach(() => {
  resetCrew(DEFAULT_CREW);
});

describe("crews", () => {
  it("always has the default crew", () => {
    expect(listCrews()[0]).toMatchObject({ id: DEFAULT_CREW, seen: 0 });
    expect(getCrew(undefined).id).toBe(DEFAULT_CREW);
    expect(getCrew("../../etc/passwd").id).toBe(DEFAULT_CREW);
    expect(getCrew("nosuchcrew").id).toBe(DEFAULT_CREW);
  });

  it("remembers seen questions on disk, through a restart", () => {
    markSeen(DEFAULT_CREW, ["q-1", "q-2"]);
    markSeen(DEFAULT_CREW, ["q-2", "q-3"]);
    expect(getCrew(DEFAULT_CREW).seen.size).toBe(3);
    expect(existsSync(file(DEFAULT_CREW))).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(file(DEFAULT_CREW), "utf8")).seen).sort()).toEqual(["q-1", "q-2", "q-3"]);
    restart();
    expect([...getCrew(DEFAULT_CREW).seen.keys()].sort()).toEqual(["q-1", "q-2", "q-3"]);
    expect(listCrews()[0].seen).toBe(3);
  });

  it("keeps each crew's memory apart", () => {
    const crew = addCrew("  Friday   gang ")!;
    expect(crew.name).toBe("Friday gang");
    expect(crew.id).toMatch(/^[a-z0-9]+$/);
    markSeen(crew.id, ["q-9"]);
    markSeen(DEFAULT_CREW, ["q-1"]);
    restart();
    expect([...getCrew(crew.id).seen.keys()]).toEqual(["q-9"]);
    expect([...getCrew(DEFAULT_CREW).seen.keys()]).toEqual(["q-1"]);
    expect(listCrews().find((c) => c.id === crew.id)).toMatchObject({ name: "Friday gang", seen: 1 });
  });

  it("refuses a crew without a name", () => {
    expect(addCrew("   ")).toBeNull();
    expect(addCrew(42)).toBeNull();
  });

  it("starts a crew over on request, and only a crew that exists", () => {
    markSeen(DEFAULT_CREW, ["q-1"]);
    expect(resetCrew(DEFAULT_CREW)).toBe(true);
    restart();
    expect(getCrew(DEFAULT_CREW).seen.size).toBe(0);
    expect(resetCrew("nosuchcrew")).toBe(false);
    expect(resetCrew("../x")).toBe(false);
  });
});
