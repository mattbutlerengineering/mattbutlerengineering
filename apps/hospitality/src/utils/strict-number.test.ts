import { describe, it, expect } from "vitest";
import { parseStrictNumber } from "./strict-number.js";

describe("parseStrictNumber", () => {
  it("parses a plain positive integer", () => {
    expect(parseStrictNumber("12")).toBe(12);
  });

  it("parses zero and negative plain integers", () => {
    expect(parseStrictNumber("0")).toBe(0);
    expect(parseStrictNumber("-3")).toBe(-3);
  });

  it("parses a plain decimal so a fractional-value check can still reject it", () => {
    expect(parseStrictNumber("1.5")).toBe(1.5);
  });

  it("is NaN for non-numeric text", () => {
    expect(Number.isNaN(parseStrictNumber("abc"))).toBe(true);
  });

  it("is NaN for scientific notation, not the number it evaluates to", () => {
    expect(Number.isNaN(parseStrictNumber("1e1"))).toBe(true);
    expect(Number.isNaN(parseStrictNumber("7e2"))).toBe(true);
  });

  it("is NaN for a hex literal, not the number it evaluates to", () => {
    expect(Number.isNaN(parseStrictNumber("0x10"))).toBe(true);
  });

  it("trims surrounding whitespace", () => {
    expect(parseStrictNumber(" 5 ")).toBe(5);
  });

  it("is NaN for an empty or blank string", () => {
    expect(Number.isNaN(parseStrictNumber(""))).toBe(true);
    expect(Number.isNaN(parseStrictNumber("   "))).toBe(true);
  });
});
