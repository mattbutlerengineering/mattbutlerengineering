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

  it("returns false when trailing non-hex characters are appended to a matching digest", () => {
    expect(secureCompareHex("deadbeefxyz", "deadbeef")).toBe(false);
    expect(secureCompareHex("deadbeef", "deadbeefxyz")).toBe(false);
    expect(secureCompareHex("xyz", "")).toBe(false);
  });

  it("returns false for odd-length hex strings or trailing odd nibbles", () => {
    expect(secureCompareHex("deadbeefa", "deadbeef")).toBe(false);
    expect(secureCompareHex("abc", "abc")).toBe(false);
  });

  it("returns false for equal-length non-hex strings that decode to the same prefix", () => {
    expect(secureCompareHex("zzzz", "yyyy")).toBe(false);
    expect(secureCompareHex("abzz", "abyy")).toBe(false);
  });
});
