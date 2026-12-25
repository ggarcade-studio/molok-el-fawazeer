import { describe, expect, it } from "vitest";
import { bluffable, bluffPool, cleanLie, isTruth, layBluff, level, lieProblem } from "@/lib/bluff";
import { seeded } from "@/lib/engine";
import type { Bi, Question } from "@/lib/types";
import libraryFile from "@/data/library.json";

// The words of a bluff round: which questions suit it, which made-up answers
// are let through, and that nothing but the words gives the real one away.

const bi = (ar: string, en: string): Bi => ({ ar, en });
const ask = (a: Bi, x: Bi[] = []): Question => ({ id: "t", cat: "w-geo", d: 2, type: "mc", q: bi("سؤال؟", "Question?"), a, x, src: [] });
const LIBRARY = (libraryFile as unknown as { questions: Question[] }).questions;

describe("made-up answers", () => {
  it("are tidied, and written one way for all", () => {
    expect(cleanLie("  «البطريق»   الملك!! 🐧 ")).toBe("البطريق الملك");
    expect(cleanLie("\u202eabc\u200f <b>x</b>")).toBe("abc b x /b");
    expect(cleanLie("سنة ١٩٩٥.")).toBe("سنة 1995");
    expect(cleanLie("x".repeat(500))).toHaveLength(40);
    expect(cleanLie({ text: 1 })).toBe("");
    expect(level("أحمد زويلّ", "ar")).toBe(level("احمد زويل", "ar"));
    expect(level("The White Nile", "en")).toBe("WHITE NILE");
    expect(level("a false beard", "en")).toBe("FALSE BEARD");
  });

  it("may not be the real answer, however it is spelled", () => {
    const truths: [string, string, "ar" | "en"][] = [
      ["نجيب محفوظ", "نجيب محفوظ", "ar"],
      ["احمد زويل", "أحمد زويل", "ar"],
      ["القاهره", "القاهرة", "ar"],
      ["زويل", "أحمد زويل", "ar"],
      ["قلب", "القلب", "ar"],
      ["jane austin", "Jane Austen", "en"],
      ["heart", "The heart", "en"],
      ["real madrid cf", "Real Madrid", "en"],
      ["beyonce", "Beyoncé", "en"],
    ];
    for (const [lie, truth, lang] of truths) expect(isTruth(lie, truth, lang), lie).toBe(true);
    const lies: [string, string, "ar" | "en"][] = [
      ["1994", "1995", "en"],
      ["طه حسين", "نجيب محفوظ", "ar"],
      ["العراق", "إيران", "ar"],
      ["Iran", "Iraq", "en"],
      ["محمد علي", "محمد صلاح", "ar"],
      ["Atletico Madrid", "Real Madrid", "en"],
      ["Vitamin D", "Vitamin C", "en"],
      ["World War II", "World War I", "en"],
      ["المحيط الهندي", "المحيط الهادي", "ar"],
    ];
    for (const [lie, truth, lang] of lies) expect(isTruth(lie, truth, lang), lie).toBe(false);
  });

  it("must be in the round's language", () => {
    const q = ask(bi("نهر النيل", "The Nile"));
    expect(lieProblem("Amazon", q, "ar")).toBe("lang");
    expect(lieProblem("الأمازون", q, "en")).toBe("lang");
    expect(lieProblem("الأمازون", q, "ar")).toBeNull();
    expect(lieProblem("1995", q, "ar")).toBeNull();
    expect(lieProblem("", q, "ar")).toBe("empty");
    expect(lieProblem("-", q, "en")).toBe("empty");
  });
});

describe("the vote", () => {
  const q = ask(bi("طه حسين", "Taha Hussein"), [bi("نجيب محفوظ", "Naguib Mahfouz"), bi("يوسف إدريس", "Yusuf Idris"), bi("Goethe", "Goethe")]);

  it("has the real answer once, and at least four to choose from", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const lies = [{ by: "p1", text: "العقاد" }];
      const table = layBluff(q, "ar", lies, seeded(seed));
      expect(table.options).toHaveLength(4);
      expect(table.options[table.right].ar).toBe("طه حسين");
      expect(table.authors[table.right]).toEqual([]);
      expect(table.options.map((o) => o.ar)).not.toContain("Goethe");
      expect(table.authors.flat()).toEqual(["p1"]);
    }
  });

  it("keeps everyone's answer at a full table, and joins the ones that match", () => {
    const lies = Array.from({ length: 10 }, (_, i) => ({ by: `p${i}`, text: i < 2 ? ["العقّاد", "عقاد"][i] : `كاتب رقم ${i}` }));
    const table = layBluff(q, "ar", lies, seeded(4));
    expect(table.options).toHaveLength(10); // nine different ones and the real one
    expect(table.authors.flat()).toHaveLength(10);
    expect(table.authors.find((by) => by.includes("p0"))).toEqual(["p0", "p1"]);
    // Someone who happens to write one of the game's own wrong answers gets the credit for it.
    const own = layBluff(q, "ar", [{ by: "p1", text: "نجيب محفوظ" }], seeded(2));
    expect(own.options.filter((o) => o.ar === "نجيب محفوظ")).toHaveLength(1);
  });
});

describe("the questions for it", () => {
  it("has hundreds in each language, across most topics", () => {
    for (const lang of ["ar", "en"] as const) {
      const pool = bluffPool(LIBRARY, lang, { cats: [], mix: "normal" });
      expect(pool.length, lang).toBeGreaterThan(600);
      expect(new Set(pool.map((q) => q.cat)).size, lang).toBeGreaterThan(25);
      for (const q of pool) {
        expect(q.q!.en, q.id).not.toMatch(/\b(these|following)\b/i);
        const answer = level((q.a as Bi)[lang], lang);
        expect(answer.length, q.id).toBeGreaterThan(0);
        if (lang === "ar") expect(answer, q.id).not.toMatch(/[A-Za-z]/);
        // The game could always fill the table by itself.
        expect(layBluff(q, lang, [], seeded(1)).options.length, q.id).toBeGreaterThanOrEqual(3);
      }
    }
    expect(bluffPool(LIBRARY, "ar", { cats: ["w-geo"], mix: "easy" }).every((q) => q.cat === "w-geo" && q.d === 2)).toBe(true);
    expect(LIBRARY.filter((q) => q.d === 1).some((q) => bluffable(q, "ar"))).toBe(false);
  });
});
