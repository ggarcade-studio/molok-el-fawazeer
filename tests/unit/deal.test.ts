import { describe, expect, it } from "vitest";
import { dealHand } from "@/lib/deal";
import { library } from "@/lib/server/library";
import libraryFile from "@/data/library.json";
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
      dealt.push(...dealHand(library(), { n, from: dealt.length, used: dealt.map((q) => q.id) }, new Map()));
    }
    expect(dealt).toHaveLength(35);
    expect(dealt.map((q, i) => (q.type === "say") === (i % 5 === 4)).every(Boolean)).toBe(true);
    expect(new Set(dealt.map((q) => q.id)).size).toBe(35);
    expect(dealt.some((q) => q.type === "num")).toBe(false);
  });

  it("never repeats a show-round prompt in a long game, though it is dealt in parts", () => {
    const real = (libraryFile as unknown as { questions: Question[] }).questions;
    for (let game = 0; game < 40; game++) {
      const dealt: Question[] = [];
      for (const n of [60, 40]) dealt.push(...dealHand(real, { n, from: dealt.length, used: dealt.map((q) => q.id) }, new Map()));
      const said = dealt.filter((q) => q.type === "say").map((q) => q.big!.en);
      expect(said).toHaveLength(20);
      expect(new Set(said).size).toBe(20);
      expect(new Set(dealt.map((q) => q.id)).size).toBe(100);
    }
  });

  it("deals unseen questions first", () => {
    const seen = new Map(library().map((q, i) => [q.id, i] as const).filter(([, i]) => i % 2 === 0));
    const dealt = dealHand(library(), { n: 20, show: false }, seen);
    expect(dealt.every((q) => !seen.has(q.id))).toBe(true);
  });

  it("deals from a draw of a big library without losing its rules", () => {
    const base = library().filter((q) => q.type !== "num");
    const big = Array.from({ length: 3000 }, (_, i) => ({ ...base[i % base.length], id: `big-${i}`, cat: ["a-film", "a-food", "w-geo", "w-music", "w-science", "w-tv"][i % 6] }));
    // Nothing seen: no repeats, every five from five topics, and not the same hand twice.
    const one = dealHand(big, { n: 60, show: false }, new Map());
    const two = dealHand(big, { n: 60, show: false }, new Map());
    expect(new Set(one.map((q) => q.id)).size).toBe(60);
    for (let i = 0; i < 60; i += 5) expect(new Set(one.slice(i, i + 5).map((q) => q.cat)).size).toBe(5);
    expect(one.map((q) => q.id)).not.toEqual(two.map((q) => q.id));
    // All but forty seen: the forty come out before anything comes back, and what does is among the oldest.
    const seen = new Map(big.slice(40).map((q, i) => [q.id, i] as const));
    const dealt = dealHand(big, { n: 60, show: false }, seen);
    expect(dealt.filter((q) => !seen.has(q.id))).toHaveLength(40);
    for (const q of dealt.filter((q) => seen.has(q.id))) expect(seen.get(q.id)!).toBeLessThan(500);
    // Everything asked for a topic stays on it.
    expect(dealHand(big, { n: 60, show: false, cats: ["w-tv"] }, new Map()).every((q) => q.cat === "w-tv")).toBe(true);
  });
});
