import { describe, expect, it } from "vitest";
import { slugify } from "./slug.js";

describe("slugify", () => {
  it.each([
    ["Chef's Tasting", "chefs-tasting"],
    ["New Year’s Eve", "new-years-eve"],
    ["‘Late’ Night & Bar Bites", "late-night-bar-bites"],
    ["  Crème Brûlée!  ", "creme-brulee"],
    ["Le Bœuf", "le-boeuf"],
    ["Ægir Øl & Bjørn", "aegir-ol-bjorn"],
    ["Große STRAẞE", "grosse-strasse"],
    ["Łódź", "lodz"],
    ["Đặng", "dang"],
    ["&&&", ""],
  ])("turns %s into %s", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("keeps every Latin letter inside its word", () => {
    const letters = Array.from({ length: 0x180 - 0xc0 }, (_, i) => String.fromCodePoint(0xc0 + i));
    const split = letters.filter((c) => /\p{L}/u.test(c) && !/^a[a-z]+b$/.test(slugify(`a${c}b`)));
    expect(split).toEqual([]);
  });
});
