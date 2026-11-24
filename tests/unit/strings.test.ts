import { describe, expect, it } from "vitest";
import { DIFFICULTY_TEXT, fill, FORMAT_TEXT, LENGTH_TEXT, MIX_TEXT, STRINGS, TYPE_TEXT } from "@/lib/strings";
import { CATEGORIES, FORMATS, LENGTH_IDS, MIX_IDS, QTYPES, REACTIONS, TEAMS } from "@/lib/types";

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe("the game's text", () => {
  it("has every line in both languages", () => {
    expect(Object.keys(STRINGS.en).sort()).toEqual(Object.keys(STRINGS.ar).sort());
    for (const [key, value] of Object.entries(STRINGS.ar)) expect(value.trim().length, `ar.${key}`).toBeGreaterThan(0);
    for (const [key, value] of Object.entries(STRINGS.en)) expect(value.trim().length, `en.${key}`).toBeGreaterThan(0);
  });

  it("uses the same placeholders in both languages", () => {
    for (const key of Object.keys(STRINGS.ar) as (keyof typeof STRINGS.ar)[]) {
      expect(placeholders(STRINGS.en[key]), key).toEqual(placeholders(STRINGS.ar[key]));
    }
  });

  it("keeps the Arabic in Arabic and the English in English", () => {
    const arabic = /[؀-ۿ]/;
    for (const [key, value] of Object.entries(STRINGS.ar)) {
      if (key === "langSwitch") continue; // names the other language in its own script
      expect(arabic.test(value), `ar.${key}: "${value}"`).toBe(true);
    }
    for (const [key, value] of Object.entries(STRINGS.en)) {
      if (key === "langSwitch") continue;
      expect(arabic.test(value), `en.${key}: "${value}"`).toBe(false);
    }
  });

  it("fills placeholders", () => {
    expect(fill("Round {r}/{n}", { r: 2, n: 5 })).toBe("Round 2/5");
    expect(fill("{name} wins", {})).toBe(" wins");
  });

  it("describes both formats, every length, mix, difficulty and way of asking", () => {
    for (const lang of ["ar", "en"] as const) {
      for (const format of FORMATS) {
        expect(FORMAT_TEXT[lang][format].name).toBeTruthy();
        expect(FORMAT_TEXT[lang][format].hint.length).toBeGreaterThan(30);
      }
      for (const id of LENGTH_IDS) expect(LENGTH_TEXT[lang][id]).toBeTruthy();
      for (const id of MIX_IDS) expect(MIX_TEXT[lang][id].name).toBeTruthy();
      for (const d of [1, 2, 3] as const) expect(DIFFICULTY_TEXT[lang][d]).toBeTruthy();
      for (const type of QTYPES) {
        expect(TYPE_TEXT[lang][type].name).toBeTruthy();
        expect(TYPE_TEXT[lang][type].ask).toBeTruthy();
      }
    }
  });

  it("names every category and team in both languages", () => {
    expect(CATEGORIES.length).toBeGreaterThanOrEqual(18);
    expect(new Set(CATEGORIES.map((c) => c.id)).size).toBe(CATEGORIES.length);
    for (const item of [...CATEGORIES, ...TEAMS]) {
      expect(item.ar.trim()).toBeTruthy();
      expect(item.en.trim()).toBeTruthy();
    }
    expect(CATEGORIES.some((c) => c.group === "arab")).toBe(true);
    expect(CATEGORIES.some((c) => c.group === "world")).toBe(true);
    expect(REACTIONS.length).toBeGreaterThanOrEqual(6);
  });
});
