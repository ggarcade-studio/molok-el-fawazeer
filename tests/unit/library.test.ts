import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// The same rules the scripts use to let a question into the library.
import { hashQuestion, readChecked, readPacks, validateQuestion } from "../../scripts/lib/schema.mjs";
import { answerText, present, solve, stage } from "@/lib/engine";
import { CATEGORY_IDS, isOptionType, QTYPES, type Bi, type Question } from "@/lib/types";

// The real library, as the game ships it: src/data/library.json, built by
// `npm run questions:build` from the packs in questions/packs. Every question
// must be in both languages, have exactly one right answer, and carry the
// source it was checked against.

const file = path.join(process.cwd(), "src", "data", "library.json");
const built = JSON.parse(readFileSync(file, "utf8")) as { count: number; questions: Question[] };
const questions = built.questions;

const ARABIC = /[؀-ۿ]/;
const bothLanguages = (text: Bi | undefined, where: string) => {
  expect(text, where).toBeDefined();
  expect(text!.ar.trim().length, `${where} (Arabic)`).toBeGreaterThan(0);
  expect(text!.en.trim().length, `${where} (English)`).toBeGreaterThan(0);
  expect(ARABIC.test(text!.en), `${where}: Arabic letters in the English`).toBe(false);
};

describe("the question library", () => {
  it("is not empty, and its count is honest", () => {
    expect(questions.length).toBeGreaterThan(100);
    expect(built.count).toBe(questions.length);
  });

  it("gives every question an id of its own", () => {
    expect(new Set(questions.map((q) => q.id)).size).toBe(questions.length);
  });

  it("files every question under a real category, type and difficulty", () => {
    for (const q of questions) {
      expect(CATEGORY_IDS, q.id).toContain(q.cat);
      expect(QTYPES, q.id).toContain(q.type);
      expect([1, 2, 3], q.id).toContain(q.d);
    }
  });

  it("has every question in both languages", () => {
    for (const q of questions) {
      if (q.type === "who") q.clues!.forEach((clue, i) => bothLanguages(clue, `${q.id} clue ${i + 1}`));
      else {
        bothLanguages(q.q, `${q.id} question`);
        expect(ARABIC.test(q.q!.ar), `${q.id}: the Arabic question has no Arabic`).toBe(true);
      }
      bothLanguages(answerText(q), `${q.id} answer`);
      if (isOptionType(q.type)) q.x!.forEach((option, i) => bothLanguages(option, `${q.id} wrong answer ${i + 1}`));
      if (q.type === "order") q.items!.forEach((item, i) => bothLanguages(item, `${q.id} item ${i + 1}`));
      if (q.note) bothLanguages(q.note, `${q.id} note`);
      if (q.type === "odd") bothLanguages(q.why, `${q.id} why`);
    }
  });

  it("has exactly one right answer to every question", () => {
    const loose = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    for (const q of questions) {
      if (isOptionType(q.type)) {
        expect(q.x, q.id).toHaveLength(3);
        for (const lang of ["ar", "en"] as const) {
          const all = [q.a as Bi, ...q.x!].map((o) => loose(o[lang]));
          expect(new Set(all).size, `${q.id}: two options read the same in ${lang}`).toBe(4);
        }
      } else if (q.type === "tf") {
        expect(typeof q.a, q.id).toBe("boolean");
        // A false statement must say what is true.
        if (q.a === false) expect(q.note, `${q.id}: a false statement with no note`).toBeDefined();
      } else if (q.type === "num") {
        expect(Number.isInteger(q.a), q.id).toBe(true);
      } else if (q.type === "order") {
        expect(q.items, q.id).toHaveLength(4);
        expect(new Set(q.items!.map((i) => i.v)).size, `${q.id}: two items share a value`).toBe(4);
      }
    }
  });

  it("records where every question was checked", () => {
    for (const q of questions) {
      expect(q.src.length, `${q.id}: no source`).toBeGreaterThan(0);
      for (const s of q.src) {
        expect(["en", "ar", "arz", "enq", "arq", "wd", "puzzle"], q.id).toContain(s.wiki);
        expect(s.title.trim().length, `${q.id}: source without a title`).toBeGreaterThan(0);
        // Wikipedia sources carry the revision that was read.
        if (s.wiki === "puzzle") expect(q.cat, `${q.id}: only a riddle is its own source`).toBe("w-riddles");
        else if (s.wiki !== "wd") expect(s.rev, `${q.id}: source without a revision`).toBeGreaterThan(0);
      }
      expect(q.at, `${q.id}: no check date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("only holds questions whose check record matches the pack as it is written now", () => {
    const inPacks = new Map<string, { q: Question; pack: string; record: { h: string } | undefined }>();
    for (const pack of readPacks()) {
      expect(pack.error, pack.name).toBeNull();
      const checked = readChecked(pack.name) as Record<string, { h: string }>;
      for (const q of pack.questions as Question[]) inPacks.set(q.id, { q, pack: pack.name, record: checked[q.id] });
    }
    for (const q of questions) {
      const source = inPacks.get(q.id);
      expect(source, `${q.id}: in the library but in no pack`).toBeDefined();
      expect(validateQuestion(source!.q, source!.pack), q.id).toEqual([]);
      expect(source!.record?.h, `${q.id}: edited since it was checked; run npm run questions:verify`).toBe(hashQuestion(source!.q));
    }
  });

  it("knows several places to start each photo from, spread apart", () => {
    for (const q of questions.filter((q) => q.img)) {
      expect(q.spots?.length ?? 0, `${q.id}: run npm run photos:fetch, photos:spots and questions:build`).toBeGreaterThanOrEqual(2);
      for (const [i, [x, y]] of q.spots!.entries()) {
        expect(x > 5 && x < 95 && y > 5 && y < 95, `${q.id}: ${x},${y}`).toBe(true);
        for (const [x2, y2] of q.spots!.slice(i + 1)) expect(Math.hypot(x - x2, y - y2), q.id).toBeGreaterThan(18);
      }
    }
  });

  it("can stage, present and solve every question without giving the answer away", () => {
    for (const q of questions) {
      const s = stage(q);
      const shown = present(s, { key: "k", mode: "all", showOptions: true, img: q.img ? "/api/img/x" : null });
      expect(JSON.stringify(shown), q.id).not.toContain('"right"');
      if (q.img) expect(JSON.stringify(shown), q.id).not.toContain("wikimedia");
      const sol = solve(s);
      expect(sol.text.ar.length, q.id).toBeGreaterThan(0);
      if (isOptionType(q.type)) expect(s.options![sol.right as number], q.id).toEqual(q.a);
    }
  });

  it("keeps its text short enough for one phone screen", () => {
    for (const q of questions) {
      for (const lang of ["ar", "en"] as const) {
        if (q.q) expect(q.q[lang].length, `${q.id} question`).toBeLessThanOrEqual(150);
        if (isOptionType(q.type)) for (const o of [q.a as Bi, ...q.x!]) expect(o[lang].length, `${q.id} option`).toBeLessThanOrEqual(42);
        q.clues?.forEach((c) => expect(c[lang].length, `${q.id} clue`).toBeLessThanOrEqual(120));
      }
    }
  });
});
