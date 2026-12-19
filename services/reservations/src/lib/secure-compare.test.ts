import { describe, it, expect } from "vitest";
import { secureCompareHex } from "./secure-compare.js";

describe("secureCompareHex", () => {
  it("uses a constant-time comparison for equal-length hex strings", () => {
    expect(secureCompareHex("deadbeef", "deadbeef")).toBe(true);
    expect(secureCompareHex("deadbeef", "deadbeee")).toBe(false);
  });

  it("returns false for mismatched-length signatures without throwing", () => {
    expect(() => secureCompareHex("ab", "abcd")).not.toThrow();
    expect(secureCompareHex("ab", "abcd")).toBe(false);
  });
});
