import { describe, expect, it } from "vitest";
import { slugify } from "./slug.js";

describe("slugify", () => {
  it.each([
    ["Chef's Tasting", "chefs-tasting"],
    ["New Year’s Eve", "new-years-eve"],
    ["‘Late’ Night & Bar Bites", "late-night-bar-bites"],
    ["  Crème Brûlée!  ", "creme-brulee"],
    ["&&&", ""],
  ])("turns %s into %s", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });
});
