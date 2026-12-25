import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { crewCookie, crewIdFrom, crewIdsIn, crewsInCookie, isCrewId, newCrewId, readCrewCode, showCrewCode } from "@/lib/crew-id";
import { addCrew, crewExists, crewsWith, flagQuestion, getCrew, markSeen, resetCrew } from "@/lib/server/crews";
import { library, libraryFor } from "@/lib/server/library";

// What the server remembers between game nights. Tests write to a throwaway
// folder (MOLOK_DATA_DIR, set in tests/setup.ts).

const CREW = "c0ffee0001";
const file = (id: string) => path.join(process.env.MOLOK_DATA_DIR!, "crews", `${id}.json`);
/** Forgets everything held in memory, as a restarted server would. */
const restart = () => {
  (globalThis as unknown as { __molokCrews?: unknown }).__molokCrews = undefined;
};

beforeEach(() => {
  resetCrew(CREW);
});

describe("crews", () => {
  it("shares no crew: a request that names none, or not a code, gets a new one", () => {
    const ids = [undefined, "main", "", "../../etc/passwd", "C0FFEE0001", 42].map((id) => getCrew(id).id);
    expect(ids.every(isCrewId)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(getCrew(CREW).id).toBe(CREW);
  });

  it("remembers seen questions on disk, through a restart", () => {
    markSeen(CREW, ["q-1", "q-2"]);
    markSeen(CREW, ["q-2", "q-3"]);
    expect(getCrew(CREW).seen.size).toBe(3);
    expect(existsSync(file(CREW))).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(file(CREW), "utf8")).seen).sort()).toEqual(["q-1", "q-2", "q-3"]);
    restart();
    expect([...getCrew(CREW).seen.keys()].sort()).toEqual(["q-1", "q-2", "q-3"]);
    expect(crewsWith([CREW])).toEqual([{ id: CREW, name: "", seen: 3 }]);
  });

  it("keeps each crew's memory apart, and tells a crew that exists from a mistyped code", () => {
    const crew = addCrew("  Friday   gang ")!;
    expect(crew.name).toBe("Friday gang");
    expect(isCrewId(crew.id)).toBe(true);
    expect(crewExists(crew.id)).toBe(true); // made, not played yet
    markSeen(crew.id, ["q-9"]);
    markSeen(CREW, ["q-1"]);
    restart();
    expect([...getCrew(crew.id).seen.keys()]).toEqual(["q-9"]);
    expect([...getCrew(CREW).seen.keys()]).toEqual(["q-1"]);
    expect(crewsWith([crew.id])).toEqual([{ id: crew.id, name: "Friday gang", seen: 1 }]);
    expect(crewExists(CREW)).toBe(true); // played, never named
    expect(crewExists(newCrewId())).toBe(false);
  });

  it("refuses a crew without a name", () => {
    expect(addCrew("   ")).toBeNull();
    expect(addCrew(42)).toBeNull();
  });

  it("starts a crew over on request, for whoever has its code", () => {
    markSeen(CREW, ["q-1"]);
    expect(resetCrew(CREW)).toBe(true);
    restart();
    expect(getCrew(CREW).seen.size).toBe(0);
    expect(resetCrew("nosuchcrew")).toBe(false);
    expect(resetCrew("../x")).toBe(false);
  });

  it("stops asking a crew the questions it reported, and only that crew", () => {
    const [one, two] = [newCrewId(), newCrewId()];
    const [bad] = library();
    flagQuestion(one, bad.id);
    restart();
    expect(libraryFor(one)).toHaveLength(library().length - 1);
    expect(libraryFor(one)).not.toContain(bad);
    expect(libraryFor(two)).toHaveLength(library().length);
    // Starting over brings back what was seen, not what was wrong.
    resetCrew(one);
    expect(libraryFor(one)).not.toContain(bad);
  });

  it("still opens a crew saved before crews could report questions", () => {
    mkdirSync(path.dirname(file("c0ffee0009")), { recursive: true });
    writeFileSync(file("c0ffee0009"), JSON.stringify({ name: "Old gang", seen: { "q-1": 5 } }));
    expect(crewsWith(["c0ffee0009"])).toEqual([{ id: "c0ffee0009", name: "Old gang", seen: 1 }]);
    expect(libraryFor("c0ffee0009")).toHaveLength(library().length);
  });
});

describe("crew codes", () => {
  it("reads a code however it is typed", () => {
    expect(showCrewCode("a3f91c2b77")).toBe("A3F91-C2B77");
    for (const typed of ["A3F91-C2B77", "a3f91c2b77", " a3f9l c2b77 ", "A3F9I–C2B77"]) expect(readCrewCode(typed), typed).toBe("a3f91c2b77");
    expect(readCrewCode("cOffeeOOO1")).toBe("c0ffee0001");
    for (const typed of ["", "A3F91", "A3F91-C2B777", "Z3F91-C2B77", "main"]) expect(readCrewCode(typed), typed).toBeNull();
    expect(crewIdFrom("a3f91c2b77")).toBe("a3f91c2b77");
  });

  it("keeps a phone's crews in a cookie, the chosen one first", () => {
    const cookie = crewCookie(["a3f91c2b77", "c0ffee0001"], true);
    expect(cookie).toContain("Secure");
    expect(crewsInCookie(`lang=ar; ${cookie.split(";")[0]}`)).toEqual(["a3f91c2b77", "c0ffee0001"]);
    expect(crewsInCookie("lang=ar")).toEqual([]);
    expect(crewsInCookie(null)).toEqual([]);
    expect(crewIdsIn("a3f91c2b77,main,a3f91c2b77,<b>,c0ffee0001", ",")).toEqual(["a3f91c2b77", "c0ffee0001"]);
  });
});
