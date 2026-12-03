import { describe, expect, it } from "vitest";
import { dealHand } from "@/lib/deal";
import { library } from "@/lib/server/library";
import { DEAL_PART, type Question } from "@/lib/types";

// Dealing a one-phone game (src/lib/deal.ts), with the small test library
// (tests/setup.ts). A long game is dealt in parts; together they must play as
// one deal would: no repeats, and a show-round turn in every fifth.

describe("dealing a one-phone game", () => {
  it("deals at most one part at a time, and never a question already dealt", () => {
    const first = dealHand(library(), { n: 500, show: false }, new Map());
    expect(first).toHaveLength(DEAL_PART);
    const second = dealHand(library(), { n: 20, show: false, used: first.map((q) => q.id) }, new Map());
    expect(second).toHaveLength(20);
    expect(second.some((q) => first.some((f) => f.id === q.id))).toBe(false);
  });

  it("keeps a show-round turn in every fifth across the parts, and no closest-number question", () => {
    const dealt: Question[] = [];
    for (const n of [12, 13, 10]) {
      dealt.push(...dealHand(library(), { n, from: dealt.length, used: dealt.filter((q) => q.type !== "say").map((q) => q.id) }, new Map()));
    }
    expect(dealt).toHaveLength(35);
    expect(dealt.map((q, i) => (q.type === "say") === (i % 5 === 4)).every(Boolean)).toBe(true);
    expect(new Set(dealt.map((q) => q.id)).size).toBe(35);
    expect(dealt.some((q) => q.type === "num")).toBe(false);
  });

  it("deals unseen questions first", () => {
    const seen = new Map(library().map((q, i) => [q.id, i] as const).filter(([, i]) => i % 2 === 0));
    const dealt = dealHand(library(), { n: 20, show: false }, seen);
    expect(dealt.every((q) => !seen.has(q.id))).toBe(true);
  });
});
