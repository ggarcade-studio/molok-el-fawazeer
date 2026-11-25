import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { library } from "@/lib/server/library";
import { earnedDifficulty, flushStats, MIN_ANSWERS, recordAnswers, resetStats, tallyOf } from "@/lib/server/stats";

// Learning from play: how each question has actually gone at the table.

beforeEach(() => {
  resetStats();
});

describe("question stats", () => {
  it("counts answers, right answers and the options picked, and saves them", () => {
    recordAnswers("q-1", [
      { correct: true, pick: "Cairo" },
      { correct: false, pick: "Giza" },
      { correct: false, pick: "Giza" },
    ]);
    expect(tallyOf("q-1")).toEqual({ n: 3, r: 1, picks: { Cairo: 1, Giza: 2 } });
    flushStats();
    const saved = JSON.parse(readFileSync(path.join(process.env.MOLOK_DATA_DIR!, "stats.json"), "utf8"));
    expect(saved["q-1"]).toEqual({ n: 3, r: 1, picks: { Cairo: 1, Giza: 2 } });
  });

  it("gives a question the difficulty it has earned, only once enough people have answered", () => {
    const hard = library().find((q) => q.d === 3)!;
    recordAnswers(hard.id, Array.from({ length: MIN_ANSWERS - 1 }, () => ({ correct: true })));
    expect(earnedDifficulty(hard.id)).toBeNull();
    expect(library().find((q) => q.id === hard.id)!.d).toBe(3);
    recordAnswers(hard.id, [{ correct: true }]);
    expect(earnedDifficulty(hard.id)).toBe(1);
    expect(library().find((q) => q.id === hard.id)!.d).toBe(1);
  });

  it("sorts what it has seen into easy, medium and hard", () => {
    const answers = (right: number, of: number) => Array.from({ length: of }, (_, i) => ({ correct: i < right }));
    recordAnswers("easy", answers(9, 12));
    recordAnswers("medium", answers(6, 12));
    recordAnswers("hard", answers(2, 12));
    expect([earnedDifficulty("easy"), earnedDifficulty("medium"), earnedDifficulty("hard")]).toEqual([1, 2, 3]);
  });
});
