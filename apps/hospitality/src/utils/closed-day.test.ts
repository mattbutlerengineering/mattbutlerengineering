import { describe, expect, it } from "vitest";
import { isWholeDay } from "./closed-day.js";

describe("isWholeDay", () => {
  it("takes the stored two-day span of a whole-day closure, and nothing shorter", () => {
    expect(isWholeDay({ from: 0, to: 2880 })).toBe(true);
    expect(isWholeDay({ from: 0, to: 1440 })).toBe(false);
    expect(isWholeDay({ from: 1020, to: 2880 })).toBe(false);
  });
});
