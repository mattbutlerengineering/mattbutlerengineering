import { describe, it, expect } from "vitest";
import { secureCompareHex } from "./secure-compare.js";

describe("secureCompareHex", () => {
  it("returns true for identical hex digests", () => {
    expect(secureCompareHex("deadbeef", "deadbeef")).toBe(true);
    expect(secureCompareHex("", "")).toBe(true);
  });

  it("returns false for equal-length hex digests that differ", () => {
    expect(secureCompareHex("deadbeef", "deadbeee")).toBe(false);
  });

  it("returns false for mismatched-length hex digests without throwing", () => {
    expect(() => secureCompareHex("ab", "abcd")).not.toThrow();
    expect(secureCompareHex("ab", "abcd")).toBe(false);
  });
});
